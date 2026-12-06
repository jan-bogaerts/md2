const crossSpawn = require('cross-spawn');
const { StringDecoder } = require('node:string_decoder');
const { terminateProcessTree } = require('../process_tree');

const FORK_TIMEOUT_MS = 120_000;
const MAXIMUM_FORK_OUTPUT_BYTES = 2 * 1024 * 1024;
const CLAUDE_FORK_INITIALIZE_REQUEST_ID = 'md2-fork-initialize';

function claudeUserMessage(content) {
    return { message: { content, role: 'user' }, type: 'user' };
}

function claudeContextImportPrompt(contextInput) {
    return `${contextInput}\n\nThis transcript is imported context. Do not perform work. Reply exactly: Context imported.`;
}

function buildClaudeForkCommand(command, sourceConversationId) {
    return sourceConversationId
        ? [...command, '--resume', sourceConversationId, '--fork-session']
        : command;
}

/** Owns one bounded provider process used only to create a distinct provider session. */
class AgentProviderForkProcess {
    constructor(agent, dependencies = {}) {
        this.agent = agent;
        this.spawn = dependencies.spawn ?? crossSpawn;
        this.terminateProcessTree = dependencies.terminateProcessTree ?? terminateProcessTree;
        this.timeoutMs = dependencies.timeoutMs ?? FORK_TIMEOUT_MS;
        this.maximumOutputBytes = dependencies.maximumOutputBytes ?? MAXIMUM_FORK_OUTPUT_BYTES;
        this.child = null;
        this.closed = false;
        this.failure = null;
        this.buffer = '';
        this.decoder = new StringDecoder('utf8');
        this.outputBytes = 0;
        this.requestSequence = 0;
        this.pendingRequests = new Map();
        this.claudeSession = agent === 'claude' ? Promise.withResolvers() : null;
        this.claudeResult = agent === 'claude' ? Promise.withResolvers() : null;
        this.claudeInitialized = agent === 'claude' ? Promise.withResolvers() : null;
        this.timer = null;
        this.handleOutput = this.handleOutput.bind(this);
        this.handleError = this.handleError.bind(this);
        this.handleExit = this.handleExit.bind(this);
        this.handleTimeout = this.handleTimeout.bind(this);
    }

    start(executable, argumentsList, options) {
        this.child = this.spawn(executable, argumentsList, {
            ...options,
            detached: process.platform !== 'win32',
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
        });
        this.child.stdout.on('data', this.handleOutput);
        this.child.stderr.on('data', (chunk) => this.countOutput(chunk));
        this.child.stdin.on('error', this.handleError);
        this.child.on('error', this.handleError);
        this.child.on('exit', this.handleExit);
        this.timer = setTimeout(this.handleTimeout, this.timeoutMs);
    }

    async request(method, params) {
        if (this.agent !== 'codex') throw new Error('Only Codex supports provider fork requests');
        if (this.failure) throw this.failure;
        this.requestSequence += 1;
        const id = this.requestSequence;
        const completion = Promise.withResolvers();
        this.pendingRequests.set(id, completion);
        this.write({ id, method, params });

        return completion.promise;
    }

    write(message) {
        if (!this.child || this.closed) throw new Error('Provider fork process is closed');
        this.child.stdin.write(`${JSON.stringify(message)}\n`);
    }

    async waitForClaudeSession(waitForResult) {
        if (this.agent !== 'claude') throw new Error('Only Claude emits forked session events');
        if (waitForResult) {
            void this.claudeInitialized.promise.catch(() => undefined);
            const [sessionId] = await Promise.all([this.claudeSession.promise, this.claudeResult.promise]);

            return sessionId;
        }
        void this.claudeResult.promise.catch(() => undefined);
        const [sessionId] = await Promise.all([this.claudeSession.promise, this.claudeInitialized.promise]);

        return sessionId;
    }

    countOutput(chunk) {
        this.outputBytes += Buffer.byteLength(chunk);
        if (this.outputBytes <= this.maximumOutputBytes) return true;

        this.fail(new Error(`${this.agent} provider fork exceeded its output limit`));
        return false;
    }

    handleOutput(chunk) {
        if (this.closed || this.failure || !this.countOutput(chunk)) return;
        this.buffer += this.decoder.write(chunk);
        const lines = this.buffer.split(/\r?\n/u);
        this.buffer = lines.pop() ?? '';
        for (const line of lines) {
            if (line.trim().length === 0) continue;
            try {
                this.handleMessage(JSON.parse(line));
            } catch (error) {
                this.fail(error instanceof SyntaxError
                    ? new Error(`Malformed ${this.agent} provider fork response`)
                    : error);
                return;
            }
        }
    }

    handleMessage(message) {
        if (!message || typeof message !== 'object' || Array.isArray(message)) {
            throw new Error(`Malformed ${this.agent} provider fork response`);
        }
        if (this.agent === 'codex') {
            const completion = this.pendingRequests.get(message.id);
            if (!completion) return;
            this.pendingRequests.delete(message.id);
            if (message.error) completion.reject(new Error(message.error.message ?? 'Codex provider fork failed'));
            else if (Object.hasOwn(message, 'result')) completion.resolve(message.result);
            else completion.reject(new Error('Codex provider fork response is missing its result'));
            return;
        }
        if (message.type === 'system' && message.subtype === 'init' && typeof message.session_id === 'string') {
            this.claudeSession.resolve(message.session_id);
        }
        if (message.type === 'control_response'
            && message.response?.request_id === CLAUDE_FORK_INITIALIZE_REQUEST_ID) {
            if (message.response.subtype === 'success') this.claudeInitialized.resolve();
            else this.claudeInitialized.reject(new Error(message.response.error ?? 'Claude provider fork initialization failed'));
        }
        if (message.type !== 'result') return;
        if (message.is_error === true) {
            const details = Array.isArray(message.errors) ? message.errors.join('\n') : 'Claude provider fork failed';
            this.claudeResult.reject(new Error(details));
            return;
        }
        this.claudeResult.resolve();
    }

    fail(error) {
        if (this.failure) return;
        this.failure = error;
        for (const completion of this.pendingRequests.values()) completion.reject(error);
        this.pendingRequests.clear();
        this.claudeSession?.reject(error);
        this.claudeResult?.reject(error);
        this.claudeInitialized?.reject(error);
    }

    handleError(error) {
        this.fail(new Error(`Could not fork ${this.agent} provider session: ${error.message}`));
    }

    handleExit(code) {
        if (!this.closed) this.fail(new Error(`${this.agent} provider fork exited before completing (code ${code})`));
    }

    handleTimeout() {
        this.fail(new Error(`${this.agent} provider fork timed out`));
    }

    async close() {
        if (this.closed) return;
        this.closed = true;
        clearTimeout(this.timer);
        await this.terminateProcessTree(this.child);
    }
}

async function forkCodexProviderSession(process, sourceConversationId, providerTurnId) {
    await process.request('initialize', { clientInfo: { name: 'md2', version: '1' }, capabilities: { experimentalApi: true } });
    process.write({ method: 'initialized', params: {} });
    const result = await process.request('thread/fork', { lastTurnId: providerTurnId, threadId: sourceConversationId });
    const conversationId = result?.thread?.id ?? result?.threadId;
    if (typeof conversationId !== 'string' || conversationId.length === 0) {
        throw new Error('Codex provider fork did not return a thread ID');
    }

    return conversationId;
}

async function forkClaudeProviderSession(process, sourceConversationId, contextInput) {
    if (sourceConversationId) {
        process.write({
            request: { subtype: 'initialize' },
            request_id: CLAUDE_FORK_INITIALIZE_REQUEST_ID,
            type: 'control_request',
        });

        return process.waitForClaudeSession(false);
    }
    process.write(claudeUserMessage(claudeContextImportPrompt(contextInput)));

    return process.waitForClaudeSession(true);
}

module.exports = {
    AgentProviderForkProcess,
    buildClaudeForkCommand,
    forkClaudeProviderSession,
    forkCodexProviderSession,
};
