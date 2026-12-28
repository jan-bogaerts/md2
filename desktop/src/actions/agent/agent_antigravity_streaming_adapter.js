const { formatRequest, initializeParams, sessionParams } = require('./antigravity_acp');
const { approvalEvent, formQuestions, taskListEvent, toolRevision } = require('./antigravity_events');
const { validateAgentTokenUsage } = require('../../../../shared/agent_usage_math.mjs');

function turnUsage(result) {
    const usage = result._meta?.antigravity?.turnUsage ?? result.usage;
    if (!usage) return null;
    const cachedInputTokens = usage.cachedReadTokens ?? 0;
    const reasoningTokens = usage.thoughtTokens ?? 0;
    const tokens = {
        inputTokens: usage.inputTokens, cachedInputTokens,
        outputTokens: usage.outputTokens - reasoningTokens, reasoningTokens,
        ...(usage.cost?.currency === 'USD' ? { costUsd: usage.cost.amount } : {}),
    };

    return validateAgentTokenUsage(tokens, usage.totalTokens);
}

class AntigravityStreamingAdapter {
    constructor(options) {
        this.options = options;
        this.malformedMessage = 'Malformed Antigravity ACP response. Check the installed agy version.';
        this.sequence = 0;
        this.requests = new Map();
        this.interactions = new Map();
        this.seen = new Set();
        this.tools = new Map();
        this.messageIds = new Set();
        this.sessionId = options.providerConversationId;
        this.disposed = false;
    }

    async request(method, params) {
        const id = ++this.sequence;
        this.requests.set(id, method);
        await this.options.writeLine(formatRequest(id, method, params));
    }

    async start(prompt) {
        this.initialPrompt = prompt;
        const clientCapabilities = { elicitation: { form: {} } };
        await this.request('initialize', { ...initializeParams, clientCapabilities });
    }

    async handleMessage(message) {
        if (this.disposed) return;
        try {
            if (!message || typeof message !== 'object' || (!message.method && message.id === undefined)) throw new Error('Invalid ACP frame');
            if (message.method === 'session/update') await this.update(message.params);
            else if (message.method && message.id !== undefined) await this.interact(message);
            else if (!message.method) await this.response(message);
        } catch (error) {
            console.error('[agent:antigravity-acp]', error instanceof Error ? error.message : String(error));
            this.dispose();
            await this.options.onEvent({ type: 'fatal', content: 'Invalid Antigravity ACP response. Check agy models and agy login --status.' });
        }
    }

    async response({ id, result, error }) {
        const method = this.requests.get(id);
        if (!method) return;
        this.requests.delete(id);
        if (error) {
            if (method === 'session/resume' && error.code === -32603) {
                await this.request('session/load', { ...sessionParams(this.options.rootPath), sessionId: this.sessionId });
                return;
            }
            const missingSession = ['session/resume', 'session/load'].includes(method) && error.code === -32002;
            this.dispose();
            const content = missingSession ? 'Antigravity session not found' : `Antigravity ${method} failed. Check agy login --status and agy models.`;
            await this.options.onEvent({ type: 'sessionFailed', content, missingSession });
            return;
        }
        if (!result) throw new Error('Missing ACP response');
        if (method === 'initialize') {
            const params = sessionParams(this.options.rootPath);
            if (this.sessionId) await this.request('session/resume', { ...params, sessionId: this.sessionId });
            else await this.request('session/new', params);
            return;
        }
        if (method === 'session/prompt') {
            await this.complete(result);
            return;
        }
        if (['session/new', 'session/resume', 'session/load'].includes(method)) {
            if (this.sessionId && result.sessionId && this.sessionId !== result.sessionId) throw new Error('Antigravity session mismatch');
            this.sessionId = result.sessionId ?? this.sessionId;
            if (!this.sessionId) throw new Error('Missing Antigravity session');
            if (this.options.usageTracker) this.options.usageTracker.conversationId = this.sessionId;
            await this.options.onEvent({ type: 'sessionStarted', conversationId: this.sessionId });
            const { model, effort } = this.options.executionSettings;
            this.settings = [
                ['mode', 'default'],
                ...(model && model !== 'default' ? [['model', model]] : []),
                ...(effort ? [['thought_level', effort]] : []),
            ];
        }
        await this.configure(result.configOptions);
    }

    async configure(configOptions) {
        if (configOptions) this.configOptions = configOptions;
        for (const [configId, desired] of [...this.settings]) {
            this.settings.shift();
            const option = this.configOptions?.find(({ id }) => id === configId);
            if (configId === 'model') {
                await this.request('session/set_model', { sessionId: this.sessionId, modelId: desired });
                return;
            }
            const selected = option?.options.flatMap((group) => group.options ?? [group])
                .find(({ value, name }) => value === desired || name.toLowerCase() === desired);
            if (!selected) throw new Error('Unsupported Antigravity session setting');
            if (selected.value === option.currentValue) continue;
            await this.request('session/set_config_option', { sessionId: this.sessionId, configId, value: selected.value });
            return;
        }
        await this.options.onEvent({ type: 'sessionReady' });
        await this.sendMessage(this.initialPrompt);
        this.initialPrompt = null;
    }

    async sendMessage(text) {
        if (!this.sessionId || this.disposed || this.active) throw new Error('Antigravity session is not ready');
        this.active = true;
        this.started = false;
        this.tools.clear();
        this.messageIds.clear();
        const prompt = [{ type: 'text', text }];
        await this.request('session/prompt', { sessionId: this.sessionId, prompt });
    }

    async markStarted() {
        if (this.started) return;
        this.started = true;
        await this.options.onEvent({ type: 'turnStarted' });
    }

    async update({ sessionId, update }) {
        if (sessionId !== this.sessionId) return;
        if (update.sessionUpdate === 'usage_update') {
            if (!Number.isSafeInteger(update.size) || update.size <= 0 || !Number.isSafeInteger(update.used) || update.used < 0) return;
            const contextWindowUsage = { capacityTokens: update.size, usedTokens: update.used };
            await this.options.onEvent({ type: 'contextUsage', contextWindowUsage });
            return;
        }
        if (update.sessionUpdate === 'config_option_update') {
            this.configOptions = update.configOptions;
            return;
        }
        if (!this.active) return;
        const { sessionUpdate, content } = update;
        if (!['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan'].includes(sessionUpdate)) return;
        await this.markStarted();
        if (sessionUpdate === 'agent_message_chunk' && content.type === 'text') {
            const itemId = update.messageId;
            if (itemId && !this.messageIds.has(itemId)) {
                this.messageIds.add(itemId);
                await this.options.onEvent({ type: 'assistantStarted', itemId, providerTurnId: itemId });
            }
            await this.options.onEvent({ type: 'assistant', content: content.text, itemId });
        } else if (sessionUpdate === 'tool_call' || sessionUpdate === 'tool_call_update') {
            const event = toolRevision(update, this.tools.get(update.toolCallId), this.options.rootPath);
            this.tools.set(event.providerItemId, event);
            await this.options.onEvent({ type: 'event', event });
            if (this.options.taskTrackingEnabled && update.name === 'update_steps' && update.status === 'completed') {
                const entries = update.rawInput.steps.map(({ title, status }) => ({ content: title, status }));
                await this.options.onEvent(taskListEvent(entries));
            }
        } else if (sessionUpdate === 'plan' && this.options.taskTrackingEnabled) {
            await this.options.onEvent(taskListEvent(update.entries));
        }
    }

    async interact({ id, method, params }) {
        const requestId = id;
        if (this.seen.has(requestId)) return;
        this.seen.add(requestId);
        if (this.active && params.sessionId === this.sessionId && method === 'elicitation/create') {
            const questions = formQuestions(params);
            if (!questions.length || this.question) {
                await this.options.writeLine({ jsonrpc: '2.0', id, result: { action: 'decline' } });
                return;
            }
            await this.markStarted();
            this.question = { requestId, id, questions, properties: params.requestedSchema.properties };
            await this.options.onEvent({ type: 'question', requestId, questions });
            return;
        }
        if (!this.active || params.sessionId !== this.sessionId || method !== 'session/request_permission') {
            await this.options.writeLine({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unsupported request' } });
            return;
        }
        await this.markStarted();
        this.interactions.set(requestId, { id, options: params.options });
        await this.options.onEvent(approvalEvent(requestId, params));
    }

    async answerQuestion(requestId, answers) {
        if (this.question?.requestId !== requestId) throw new Error('Stale Antigravity question');
        const { id, questions, properties } = this.question;
        const content = Object.fromEntries(questions.map((question) => {
            const answer = answers[question.id];

            const value = Array.isArray(answer) ? answer[0] : answer;
            const selected = properties[question.id].oneOf?.find(({ title }) => title === value);

            return [question.id, selected?.const ?? value];
        }));
        await this.options.writeLine({ jsonrpc: '2.0', id, result: { action: 'accept', content } });
        this.question = null;
    }

    async dismissQuestion(requestId) {
        if (this.question?.requestId !== requestId) throw new Error('Stale Antigravity question');
        const { id } = this.question;
        await this.options.writeLine({ jsonrpc: '2.0', id, result: { action: 'cancel' } });
        this.question = null;
    }

    async answerApproval(requestId, decision) {
        const pending = this.interactions.get(requestId);
        if (!pending) throw new Error('Stale Antigravity approval');
        const kind = decision === 'accept' ? 'allow_once' : 'reject_once';
        const option = pending.options.find((item) => item.kind === kind);
        const outcome = option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' };
        await this.options.writeLine({ jsonrpc: '2.0', id: pending.id, result: { outcome } });
        this.interactions.delete(requestId);
        await this.options.onEvent({ type: 'approvalSubmitted', requestId });
        await this.options.onEvent({ type: 'approvalResolved', requestId });
    }

    async complete(result) {
        if (this.question) throw new Error('Antigravity stopped while waiting for an answer');
        await this.markStarted();
        this.active = false;
        for (const requestId of this.interactions.keys()) await this.options.onEvent({ type: 'approvalResolved', requestId });
        this.interactions.clear();
        const error = result.stopReason === 'end_turn' ? null : 'Antigravity stopped before completing the turn';
        const usage = turnUsage(result);
        if (!error) this.options.usageTracker?.recordTurn(usage);
        await this.options.onEvent({ type: 'turnCompleted', error, missingSession: false, usage });
    }

    async cancel() {
        this.dispose();
        if (!this.active || !this.sessionId) return;
        try {
            await this.options.writeLine({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: this.sessionId } });
        } catch {
            console.warn('Antigravity closed before receiving cancellation');
        }
    }

    dispose() {
        this.disposed = true;
        this.question = null;
        this.interactions.clear();
        this.requests.clear();
        this.tools.clear();
    }
}

module.exports = { AntigravityStreamingAdapter };
