const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const crossSpawn = require('cross-spawn');
const { cancelUnfinishedTools } = require('./cancel_unfinished_tools');

const {
    accumulateUsage,
    createConversation,
    createEventEntry,
    createMessageEntry,
    snapshotConversation,
    transitionConversationStatus,
    updateProviderSession,
} = require('./agent_conversation');
const {
    conversationReference,
    persistConversation,
    persistConversationCheckpoint,
} = require('./agent_conversation_persistence');
const { initialAgentAccountId, supportsAgentAccounts } = require('./agent_accounts.mjs');
const { AgentExecutableResolver } = require('./agent_executable_availability');
const { createAgentEnvironment } = require('./agent_environment');
const { logAgentEvent } = require('./agent_file_logger');
const { recordProviderEvent } = require('./agent_provider_event');
const { AgentProviderForkProcess } = require('./agent_provider_fork');
const { agentSupports } = require('../../../../shared/agent_provider_capabilities.mjs');
const { findAgentProvider, requireAgentProviderCapability } = require('./providers/agent_provider_registry');
const agentInteractions = require('./agent_run_interactions');
const {
    attachRunProtocol,
    createRun,
    createRunResult,
    emitRunEvent,
    hasPendingInteraction,
} = require('./agent_run_state');
const {
    appendAssistantOutput,
    completeAssistantOutput,
    lastMessageEntry,
    nextConversationSequence,
    nextRunSequence,
} = require('./agent_run_transcript');
const {
    readOptionalString,
    requireCommand,
    requireProjectFolder,
    requireString,
} = require('./agent_run_validation');
const { redactSecrets } = require('./agent_secret_redaction');
const { filterCompleteStderrLines, isHiddenStderrLine, stripAnsi } = require('./agent_stderr_filter');
const { STREAMING_EVENT_HANDLERS } = require('./agent_streaming_event_handlers');
const { terminateProcessTree } = require('../process_tree');
const { assertGitRoot, ensureInsideRoot, requireRootPath } = require('../../git/git_commands');

const AGENT_FINISH_GRACE_MS = 5_000;
const TERMINAL_PERSIST_ATTEMPTS = 3;

function logDeferredStreamingEventError(run, error) {
    console.error('[agent:streaming-event]', run.id, redactSecrets(String(error), run.secretValues));
}

/** The account whose usage a run consumes; a run without an explicit account uses the agent's initial account. */
function usageAccountId(agent, accountId) {
    if (!supportsAgentAccounts(agent)) return null;

    return accountId ?? initialAgentAccountId(agent);
}

/** The provider's description of an expired sign-in; null when the provider reports none. */
function authenticationFailure(agent) {
    return findAgentProvider(agent)?.conversation.authenticationFailure ?? null;
}

function isAuthenticationFailure(run, errorText) {
    const failure = authenticationFailure(run.agent);

    return !!failure && errorText.trim() === failure.failureText;
}

function rememberAuthenticationFailure(run, errorText, entryIndex) {
    if (isAuthenticationFailure(run, errorText)) run.authenticationFailureEntryIndex = entryIndex;
}

function authenticationRequiredEntry(run, entry, accountId) {
    const { label, message } = authenticationFailure(run.agent);

    return {
        accountId,
        agent: run.agent,
        content: message,
        errorKind: 'authenticationRequired',
        id: entry.id,
        kind: 'event',
        label,
        output: entry.content,
        providerItemId: `authentication-required:${entry.id}`,
        ...(Number.isSafeInteger(entry.sequence) ? { sequence: entry.sequence } : {}),
        status: 'failed',
        timestamp: entry.timestamp,
        type: 'error',
    };
}

function recordTaskList(run, taskList) {
    run.conversation.taskList = taskList;
    emitRunEvent(run, { taskList, type: 'taskList' });
}

class AgentRunnerService {
    constructor(dependencies = {}) {
        this.claudeRuntimeService = dependencies.claudeRuntimeService ?? null;
        this.antigravityRuntimeService = dependencies.antigravityRuntimeService ?? null;
        this.codexRuntimeService = dependencies.codexRuntimeService ?? null;
        this.agentAccountService = dependencies.agentAccountService ?? null;
        this.usageMetricsService = dependencies.usageMetricsService ?? null;
        this.persistConversation = dependencies.persistConversation
            ?? dependencies.persistTerminalConversation
            ?? persistConversation;
        this.persistConversationCheckpoint = dependencies.persistConversationCheckpoint
            ?? persistConversationCheckpoint;
        this.persistSuccessfulConversationTurn = dependencies.persistSuccessfulConversationTurn
            ?? dependencies.persistConversation
            ?? dependencies.persistConversationCheckpoint
            ?? persistConversation;
        this.spawn = dependencies.spawn ?? crossSpawn;
        this.fileSystem = dependencies.fileSystem ?? fs.promises;
        this.environment = dependencies.environment ?? process.env;
        this.executableResolver = dependencies.executableResolver ?? new AgentExecutableResolver();
        this.clearTimeout = dependencies.clearTimeout ?? clearTimeout;
        this.setTimeout = dependencies.setTimeout ?? setTimeout;
        this.terminateProcessTree = dependencies.terminateProcessTree ?? terminateProcessTree;
        this.usagePollService = dependencies.usagePollService ?? null;
        this.diagnoseStderrLine = dependencies.diagnoseStderrLine;
        this.now = dependencies.now ?? Date.now;
        this.handleFinishTimeout = this.handleFinishTimeout.bind(this);
        this.processes = new Map();
        this.runningConversationIds = new Set();
    }

    /** Returns number of provider processes still owned by this service. */
    getRunningAgentCount() {
        return this.processes.size;
    }

    /** Creates one provider-owned session without creating or persisting an md2 conversation. */
    async forkProviderSession(project, request) {
        const rootPath = requireRootPath(project);
        await assertGitRoot(rootPath);
        const agent = requireString(request.agent, 'agent');
        if (!agentSupports(agent, 'fork')) throw new Error(`Provider session fork is unsupported for ${agent}`);
        const provider = findAgentProvider(agent);
        const command = requireCommand(request.command);
        const account = await this.requireAvailableAccount(request.account, agent);
        const environment = createAgentEnvironment(this.environment, agent, false, account);
        const executable = await this.executableResolver.find(command[0], { cwd: rootPath, env: environment });
        if (!executable) throw new Error(`Executable not found for ${agent}: ${command[0]}`);
        const sourceConversationId = requireString(request.sourceConversationId, 'source provider session id');
        const forkRequest = { ...request, rootPath, nativeFork: request.nativeFork === true, sourceConversationId };
        const processCommand = provider.sessions.buildForkCommand(command, forkRequest);
        const forkProcess = new AgentProviderForkProcess(agent, provider.sessions.forkProtocol, {
            spawn: this.spawn,
            terminateProcessTree: this.terminateProcessTree,
        });
        forkProcess.start(executable, processCommand.slice(1), { cwd: rootPath, env: environment });
        try {
            return await provider.sessions.forkSession(forkProcess, forkRequest);
        } finally {
            await forkProcess.close();
        }
    }

    async run(project, request, onEvent) {
        let resolveCompletion;
        let rejectCompletion;
        const completion = new Promise((resolve, reject) => {
            resolveCompletion = resolve;
            rejectCompletion = reject;
        });
        const onComplete = (exitCode, run) => resolveCompletion(createRunResult(request, exitCode, run));
        const onCompletionError = (error) => rejectCompletion(error);

        await this.start(project, request, onEvent, onComplete, onCompletionError);

        return completion;
    }

    async start(project, requestValue, onEvent, onComplete, onCompletionError, onConversationSaved) {
        const request = {
            activityOrigin: { kind: 'project' },
            activityProject: project,
            ...requestValue,
        };
        const rootPath = requireRootPath(project);
        await assertGitRoot(rootPath);
        const command = requireCommand(request?.command);
        readOptionalString(request?.actionId, 'actionId');
        const cardPath = readOptionalString(request?.cardPath, 'cardPath');
        const compactOnly = request.compactOnly === true;
        if (compactOnly && (!request.conversation || !request.providerConversationId || !request.streaming)) {
            throw new Error('Compact-only startup requires an existing streaming provider session');
        }
        const prompt = compactOnly ? null : requireString(request?.prompt, 'prompt');
        const agent = requireString(request?.agent ?? 'generic', 'agent');
        const streaming = request.streaming === true;
        if (streaming) requireAgentProviderCapability(agent, 'streaming');
        requireProjectFolder(request?.projectFolder);
        if (cardPath) ensureInsideRoot(rootPath, path.join(rootPath, cardPath));
        const account = await this.requireAvailableAccount(request.account, agent);

        const id = `agent-turn-${crypto.randomUUID()}`;
        const startedAt = new Date().toISOString();
        const conversationId = request.conversation?.id ?? request.conversationId ?? `agent-${crypto.randomUUID()}`;
        const reference = request.reference ?? conversationReference(request, conversationId);
        const conversation = createConversation(request, conversationId, startedAt, reference);
        let nextSequence = nextConversationSequence(conversation);
        if (this.runningConversationIds.has(conversation.id)) throw new Error(`Agent conversation already has a running turn: ${conversation.id}`);
        const lastMessage = lastMessageEntry(conversation);
        const conversationBeforePrompt = request.reuseLastUserMessage ? null : snapshotConversation(conversation);
        if (compactOnly) {
            // The existing transcript remains intact; initialization is not a user message.
        } else if (request.reuseLastUserMessage) {
            if (lastMessage?.role !== 'user' || lastMessage.content !== prompt) throw new Error('Missing failed-turn user message for agent retry');
        } else {
            conversation.entries.push(createMessageEntry(request.submissionId ?? `${id}-user`, 'user', prompt, startedAt, undefined, nextSequence));
            nextSequence += 1;
        }
        const initialConversation = snapshotConversation(conversation);
        await this.persistConversationCheckpoint({ conversation: initialConversation, request });
        onConversationSaved?.();
        const [configuredExecutable, ...configuredArguments] = command;
        const environment = createAgentEnvironment(this.environment, agent, request.agentTaskTrackingEnabled === true, account);
        const executable = await this.executableResolver.find(configuredExecutable, { cwd: rootPath, env: environment });
        if (!executable) throw new Error(`Executable not found for ${agent}: ${configuredExecutable}`);
        const initialPrompt = request.contextInput ? `${request.contextInput}\n\n[User]\n\n${prompt}` : prompt;
        const batchInput = streaming ? undefined : findAgentProvider(agent)?.execution.batchInput?.(initialPrompt);
        const argumentsList = streaming || batchInput !== undefined ? configuredArguments : [...configuredArguments, prompt];
        this.requestUsagePoll({ accountId: account?.id ?? null, agent, environment, executable, rootPath });
        const child = this.spawn(executable, argumentsList, {
            cwd: rootPath,
            detached: process.platform !== 'win32',
            env: environment,
            stdio: ['pipe', 'pipe', 'pipe'],
            // windowsHide: true,
        });
        logAgentEvent('[agent:start]', {
            arguments: configuredArguments,
            cwd: rootPath,
            actionRunId: request.actionRunId ?? null,
            executable,
            pid: child.pid,
            runId: id,
            startedAt,
        });
        const run = createRun({
            accountId: account?.id ?? null,
            agent,
            child,
            conversation,
            environment,
            executable,
            id,
            nextSequence,
            onComplete,
            onCompletionError,
            onEvent,
            reference,
            request,
            rootPath,
            startedAt,
            streaming,
        });
        attachRunProtocol(run, {
            onRuntimeEvent: (event) => this.handleRuntimeEvent(run, event),
            onMalformedOutput: (line) => this.handleMalformedOutput(id, line),
            onProviderEvent: (event) => this.handleProviderEvent(id, event),
            onStreamingEvent: (event) => this.handleStreamingEvent(id, event),
            onStreamingEventError: (error) => logDeferredStreamingEventError(run, error),
            onStreamingLine: (line) => this.handleStreamingLine(id, line),
            providerConversationId: request.providerConversationId,
            rootPath,
        });
        this.processes.set(id, run);
        this.runningConversationIds.add(conversation.id);

        child.stdout.on('data', (chunk) => this.handleOutput(id, 'stdout', chunk));
        child.stderr.on('data', (chunk) => this.handleOutput(id, 'stderr', chunk));
        child.on('error', (error) => this.handleError(id, error));
        child.stdin.on('error', (error) => this.handleError(id, error));
        child.on('close', (exitCode) => {
            void this.handleClose(id, exitCode ?? 1).finally(run.resolveClosed);
        });
        if (streaming) {
            try {
                if (compactOnly) await run.streamingAdapter.startSession();
                else await run.streamingAdapter.start(initialPrompt);
            } catch (error) {
                console.error('[agent:start-session]', run.id, redactSecrets(String(error), run.secretValues));
            }
        } else {
            const input = batchInput ?? request.contextInput;
            if (typeof input === 'string' && input.length > 0) child.stdin.write(input);
            child.stdin.end();
        }
        const userMessage = lastMessageEntry(conversation);
        if (!compactOnly && (!userMessage || userMessage.role !== 'user')) throw new Error('Missing current agent user message');
        emitRunEvent(run, {
            continued: !!request.conversation,
            conversation: conversationBeforePrompt ?? initialConversation,
            provider: run.agent,
            type: 'started',
        });
        if (!compactOnly && conversationBeforePrompt) emitRunEvent(run, { type: 'userMessage', userMessage });

        return { conversation: initialConversation, reference, runId: id };
    }

    async requireAvailableAccount(account, agent) {
        if (!account) return null;
        requireAgentProviderCapability(agent, 'accounts');
        if (account.agent !== agent) throw new Error(`Agent account ${account.id} belongs to ${account.agent}, not ${agent}`);
        if (account.kind === 'initial') return account;
        if (account.kind !== 'directory') throw new Error(`Invalid agent account kind: ${String(account.kind)}`);
        try {
            const directory = path.resolve(account.configDirectory);
            const stats = await this.fileSystem.stat(directory);
            if (!stats.isDirectory()) throw new Error('not a directory');
            await this.fileSystem.access(directory, fs.constants.R_OK | fs.constants.W_OK);
        } catch (error) {
            throw new Error(`Agent account directory is unavailable: ${account.configDirectory}`, { cause: error });
        }

        return account;
    }

    /** Historical tools can only be running while this host owns their conversation process. */
    resolveHistoricalConversation(conversation) {
        if (this.runningConversationIds.has(conversation.id)) return conversation;

        return cancelUnfinishedTools(conversation);
    }

    stop(runId) {
        const run = this.requireRun(runId);
        run.cancelled = true;
        run.streamingEventPublisher?.dispose();
        transitionConversationStatus(run.conversation, 'cancelled', new Date().toISOString(), run.phases);
        this.clearFinishTimeout(run);

        return this.ensureTermination(run);
    }

    suspend(runId) {
        const run = this.requireRun(runId);
        run.suspended = true;
        run.streamingEventPublisher?.dispose();
        this.clearFinishTimeout(run);

        return this.ensureTermination(run);
    }

    /**
     * Whether the run still owes the user an answer: an unanswered structured question or an open approval.
     * The action run asks instead of mirroring the flags, so pending interaction is tracked in one place.
     */
    hasPendingInteraction(runId) {
        const run = this.processes.get(runId);

        return !!run && hasPendingInteraction(run);
    }

    isWaitingForInput(runId) {
        const run = this.processes.get(runId);

        return run?.conversation.status === 'waitingForInput';
    }

    sendMessage(runId, content, submissionId) {
        return agentInteractions.sendMessage(this, this.requireStreamingRun(runId), content, submissionId);
    }

    /** A parked status alone does not prove that provider writes are safe. */
    canCompact(runId) {
        const run = this.processes.get(runId);
        return !!run && run.sessionReady && !run.turnActive && !run.activeCompact
            && !hasPendingInteraction(run) && !run.finishing && !run.cancelled && !run.streamingFailure;
    }

    async compact(runId, request) {
        const run = this.requireStreamingRun(runId);
        await agentInteractions.queueInteractionWrite(run, async () => {
            if (request.conversationId !== run.conversation.id || request.provider !== run.agent) {
                throw new Error('Compact target does not match the initialized provider conversation');
            }
            if (!this.canCompact(runId)) throw new Error('Agent session is not at a safe compact dispatch point');
            run.activeCompact = request;
            run.turnActive = true;
            try {
                await run.streamingAdapter.compact();
            } catch (error) {
                run.turnActive = false;
                this.settleCompact(run, error.message);
                console.error('[agent:compact]', run.id, redactSecrets(String(error), run.secretValues));
                throw error;
            }
        });
    }

    settleCompact(run, error, explanation) {
        if (this.processes.get(run.id) !== run) return;
        const request = run.activeCompact;
        if (!request) return;
        run.activeCompact = null;
        emitRunEvent(run, { error, explanation, requestId: request.requestId, type: 'compactSettled' });
    }

    sendStreamingMessage(run, content) {
        return agentInteractions.sendStreamingMessage(this, run, content);
    }

    answerQuestion(runId, requestId, answers) {
        return agentInteractions.answerQuestion(this, this.requireStreamingRun(runId), requestId, answers);
    }

    dismissQuestions(runId, requestId) {
        return agentInteractions.dismissQuestions(this, this.requireStreamingRun(runId), requestId);
    }

    answerApproval(runId, requestId, decision) {
        return agentInteractions.answerApproval(this, this.requireStreamingRun(runId), requestId, decision);
    }

    finish(runId) {
        const run = this.requireStreamingRun(runId);
        run.finishing = true;
        if (!run.turnActive || hasPendingInteraction(run)) this.beginFinishShutdown(run);
    }

    beginFinishShutdown(run) {
        if (run.finishTimeout !== null && run.finishTimeout !== undefined) return;
        run.finishTimeout = this.setTimeout(this.handleFinishTimeout, AGENT_FINISH_GRACE_MS, run.id);
        run.child.stdin.end();
    }

    clearFinishTimeout(run) {
        if (run.finishTimeout === null || run.finishTimeout === undefined) return;
        this.clearTimeout(run.finishTimeout);
        run.finishTimeout = null;
    }

    async handleFinishTimeout(runId) {
        const run = this.processes.get(runId);
        if (!run) return;
        run.finishTimeout = null;
        console.warn('[agent:finish-timeout]', {
            graceMs: AGENT_FINISH_GRACE_MS,
            pid: run.child.pid,
            runId,
            timestamp: new Date().toISOString(),
        });
        try {
            run.finishForced = await this.ensureTermination(run);
        } catch (error) {
            this.handleError(runId, error);
        }
    }

    stopAll() {
        const completions = [];
        for (const run of this.processes.values()) {
            run.cancelled = true;
            run.streamingEventPublisher?.dispose();
            transitionConversationStatus(run.conversation, 'cancelled', new Date().toISOString(), run.phases);
            this.clearFinishTimeout(run);
            completions.push(Promise.all([this.ensureTermination(run), run.closed]));
        }

        return Promise.all(completions);
    }

    ensureTermination(run) {
        if (!run.termination && run.cancelled && run.streamingAdapter?.cancel) {
            void run.streamingAdapter.cancel();
            run.pendingApprovals.clear();
            run.pendingQuestionRequestId = null;
            run.pendingQuestions = [];
            run.waitingForQuestion = false;
        }
        run.termination ??= this.terminateProcessTree(run.child);

        return run.termination;
    }

    /** Runtime services by the dependency name a provider's usage interface selects. */
    runtimeServices() {
        return {
            claudeRuntimeService: this.claudeRuntimeService,
            antigravityRuntimeService: this.antigravityRuntimeService,
            codexRuntimeService: this.codexRuntimeService,
            usageMetricsService: this.usageMetricsService,
        };
    }

    /** A provider reporting account usage inside its own protocol; it belongs to the account the run uses. */
    handleRuntimeEvent(run, event) {
        if (!agentSupports(run.agent, 'accountUsage')) return undefined;
        const { usage } = findAgentProvider(run.agent);

        return usage.publishRuntimeEvent(this.runtimeServices(), usageAccountId(run.agent, run.accountId), event, true);
    }

    /** Refreshes the usage of the run's account for providers that report it out of band rather than inside their protocol. */
    requestUsagePoll(run) {
        if (!this.usagePollService || !agentSupports(run.agent, 'accountUsage')) return;
        if (findAgentProvider(run.agent).usage.pollMode !== 'repeating') return;
        const pollRequest = { cwd: run.rootPath, env: run.environment, executable: run.executable };
        this.usagePollService.requestRunPoll(run.agent, usageAccountId(run.agent, run.accountId), pollRequest);
    }

    recordTokenUsage(run, usage, recordedAt) {
        if (!this.usageMetricsService) return false;

        return this.usageMetricsService.recordTokenUsage(
            run.agent,
            usageAccountId(run.agent, run.accountId),
            usage,
            Date.parse(recordedAt),
        );
    }

    handleOutput(runId, channel, chunk) {
        const run = this.processes.get(runId);
        if (!run) return;

        const content = chunk.toString();
        if (channel === 'stdout' && run.protocolLines) {
            run.protocolLines.push(chunk);
            return;
        }
        if (channel === 'stdout' && run.parser) {
            run.parser.push(chunk);
            return;
        }
        if (channel === 'stderr') {
            run.stderrBuffer += content;
            const filtered = filterCompleteStderrLines(run.stderrBuffer);
            run.stderrBuffer = filtered.remainder;
            if (filtered.content.length === 0) return;
            this.recordStderr(run, filtered.content);
            return;
        }
        this.recordOutput(runId, channel, content);
    }

    recordStderr(run, content) {
        const parts = content.split(/(\r\n|\r|\n)/u);
        for (let index = 0; index < parts.length; index += 2) {
            const line = stripAnsi(parts[index]);
            const delimiter = parts[index + 1] ?? '';
            if (line.length === 0 && delimiter.length === 0) continue;
            const stderrDiagnostic = findAgentProvider(run.agent)?.conversation.stderrDiagnostic;
            if (!stderrDiagnostic?.matches(line)) {
                this.recordOutput(run.id, 'stderr', `${line}${delimiter}`);
                continue;
            }
            if (run.stderrDiagnosticReported) continue;
            run.stderrDiagnosticReported = true;
            const diagnostic = run.stderrHandling.then(async () => {
                const message = await stderrDiagnostic.diagnose(
                    line, run.executable, run.environment, this.runtimeServices(), this.diagnoseStderrLine,
                );
                this.recordOutput(run.id, 'stderr', `${message}\n`);
            });
            run.stderrHandling = diagnostic.catch(() => {
                this.recordOutput(run.id, 'stderr', `${line}${delimiter}`);
            });
        }
    }

    handleStreamingLine(runId, line) {
        const run = this.processes.get(runId);
        if (!run) return;

        let message;
        try {
            message = JSON.parse(line);
        } catch {
            if (run.streamingAdapter.malformedMessage) {
                this.failStreamingRun(run, new Error(run.streamingAdapter.malformedMessage));
                return;
            }
            this.handleMalformedOutput(runId, line);
            return;
        }
        run.protocolHandling = this.processStreamingMessage(run.id, message);
    }

    /** Keep later provider messages flowing after an internal handler failure. */
    async processStreamingMessage(runId, message) {
        const run = this.requireRun(runId);
        await run.protocolHandling;
        try {
            await run.streamingAdapter.handleMessage(message);
        } catch (error) {
            console.error('[agent:streaming-message]', run.id, redactSecrets(String(error), run.secretValues));
        }
    }

    recordOutput(runId, channel, content) {
        const run = this.processes.get(runId);
        if (!run) return;

        const timestamp = new Date().toISOString();
        const safeContent = redactSecrets(content, run.secretValues);
        if (channel === 'stdout') {
            const { entryIndex, message, segment } = appendAssistantOutput(run, safeContent, timestamp);
            if (segment.length === 0) return;
            emitRunEvent(run, {
                content: segment,
                entryIndex,
                messageId: message.id,
                sequence: message.sequence,
                type: 'output',
            });
            return;
        }
        run.stderr += safeContent;
        if (run.streaming) {
            emitRunEvent(run, { content: safeContent, type: 'error' });
            return;
        }
        run.conversation.entries.push(createEventEntry(
            `${runId}-error-${run.conversation.entries.length}`,
            'error',
            safeContent,
            timestamp,
            nextRunSequence(run),
        ));
        emitRunEvent(run, { content: safeContent, type: 'error' });
    }

    flushStderr(runId) {
        const run = this.processes.get(runId);
        if (!run || run.stderrBuffer.length === 0) return;

        const content = run.stderrBuffer;
        run.stderrBuffer = '';
        if (!isHiddenStderrLine(content)) this.recordStderr(run, content);
    }

    handleProviderEvent(runId, providerEvent) {
        const run = this.processes.get(runId);
        if (!run) return;
        if (providerEvent.type === 'taskList') {
            recordTaskList(run, providerEvent.taskList);
            return;
        }

        const timestamp = new Date().toISOString();
        run.turnStarted = run.turnStarted || providerEvent.turnStarted;
        run.missingSession = run.missingSession || providerEvent.missingSession;
        if (providerEvent.conversationId) run.providerConversationId = providerEvent.conversationId;
        if (providerEvent.usage) run.turnUsage = providerEvent.usage;
        for (const event of providerEvent.providerEvents) recordProviderEvent(run, event, timestamp);
        for (const transcriptEvent of providerEvent.transcriptEvents) {
            run.conversation.entries.push(createEventEntry(
                `${runId}-provider-${run.conversation.entries.length}`,
                transcriptEvent.toolType,
                transcriptEvent.content,
                timestamp,
                nextRunSequence(run),
            ));
        }
        if (providerEvent.assistantText.length > 0) {
            const { entryIndex, message, segment } = appendAssistantOutput(run, providerEvent.assistantText, timestamp);
            if (segment.length > 0) {
                emitRunEvent(run, {
                    content: segment,
                    entryIndex,
                    messageId: message.id,
                    sequence: message.sequence,
                    type: 'output',
                });
            }
        } else if (providerEvent.errorText.length > 0 && !run.reportedProviderErrors.has(providerEvent.errorText)) {
            const separator = run.stderr.length > 0 && !run.stderr.endsWith('\n') ? '\n' : '';
            run.reportedProviderErrors.add(providerEvent.errorText);
            run.stderr += `${separator}${providerEvent.errorText}`;
            const entryIndex = run.conversation.entries.length;
            run.conversation.entries.push(createEventEntry(
                `${runId}-error-${run.conversation.entries.length}`,
                'error',
                providerEvent.errorText,
                timestamp,
                nextRunSequence(run),
            ));
            rememberAuthenticationFailure(run, providerEvent.errorText, entryIndex);
            emitRunEvent(run, { content: providerEvent.errorText, type: 'error' });
        }
    }

    async handleAuthenticationFailure(run, errorText) {
        if (!isAuthenticationFailure(run, errorText)) return false;
        this.failStreamingRun(run, new Error(errorText));
        await this.confirmAuthenticationFailure(run);

        return true;
    }

    async confirmAuthenticationFailure(run) {
        const entryIndex = run.authenticationFailureEntryIndex;
        if (!Number.isSafeInteger(entryIndex) || !this.agentAccountService) return;
        const accountId = usageAccountId(run.agent, run.accountId);
        try {
            const status = await this.agentAccountService.loadStatus(accountId);
            if (status !== 'loginRequired') return;
        } catch (error) {
            console.error('[agent:auth-status]', run.id, error);
            return;
        }
        const entry = run.conversation.entries[entryIndex];
        if (!entry || entry.kind !== 'event' || entry.type !== 'error') return;
        const authenticationEntry = authenticationRequiredEntry(run, entry, accountId);
        run.conversation.entries[entryIndex] = authenticationEntry;
        emitRunEvent(run, { entryIndex, event: authenticationEntry, type: 'agentEvent' });
    }

    async handleStreamingEvent(runId, event) {
        const run = this.processes.get(runId);
        if (!run) return;
        if (event.type === 'taskList') {
            recordTaskList(run, event.taskList);
            return;
        }

        const handler = STREAMING_EVENT_HANDLERS[event.type];
        if (!handler) return;

        await handler(this, run, event, new Date().toISOString());
    }

    handleMalformedOutput(runId, line) {
        const run = this.processes.get(runId);
        if (!run) return;

        if (!run.streaming) {
            const timestamp = new Date().toISOString();
            const message = `Malformed ${run.agent} JSONL event: ${line}`;
            run.conversation.entries.push(createEventEntry(
                `${runId}-malformed-${run.conversation.entries.length}`,
                'diagnostic',
                message,
                timestamp,
                nextRunSequence(run),
            ));
            return;
        }
        console.error('[agent:malformed-output]', run.id, `Malformed ${run.agent} JSONL event`);
    }

    handleError(runId, error) {
        const run = this.processes.get(runId);
        if (!run) return;

        if (run.streaming) {
            this.failStreamingRun(run, error);
            return;
        }
        const timestamp = new Date().toISOString();
        const message = error instanceof Error ? error.message : 'Agent process failed';
        run.stderr += message;
        run.conversation.entries.push(createEventEntry(
            `${runId}-error-${run.conversation.entries.length}`,
            'error',
            message,
            timestamp,
            nextRunSequence(run),
        ));
        emitRunEvent(run, { content: message, type: 'error' });
    }

    failStreamingRun(run, errorValue) {
        if (run.streamingFailure) return run.termination;

        const error = errorValue instanceof Error ? errorValue : new Error('Streaming agent failed');
        const message = redactSecrets(error.message, run.secretValues);
        const timestamp = new Date().toISOString();
        run.streamingFailure = new Error(message);
        run.streamingAdapter?.dispose?.();
        run.streamingEventPublisher?.dispose();
        this.settleCompact(run, message);
        transitionConversationStatus(run.conversation, 'failed', timestamp, run.phases);
        run.waitingForQuestion = false;
        run.pendingQuestionRequestId = null;
        run.pendingQuestions = [];
        const separator = run.stderr.length > 0 && !run.stderr.endsWith('\n') ? '\n' : '';
        run.stderr += `${separator}${message}`;
        const entryIndex = run.conversation.entries.length;
        run.conversation.entries.push(createEventEntry(
            `${run.id}-error-${run.conversation.entries.length}`,
            'error',
            message,
            timestamp,
            nextRunSequence(run),
        ));
        rememberAuthenticationFailure(run, message, entryIndex);
        emitRunEvent(run, { content: message, type: 'error' });
        emitRunEvent(run, { state: 'failed', type: 'state' });
        try {
            run.child.stdin.end();
        } catch {
            // Process-tree termination below remains authoritative.
        }

        return this.ensureTermination(run);
    }

    async handleClose(runId, exitCode) {
        const run = this.processes.get(runId);
        if (!run) return;
        this.clearFinishTimeout(run);

        try {
            if (run.termination) await run.termination;
            const batchFailure = run.parser?.finish();
            if (batchFailure && !run.cancelled) this.recordOutput(runId, 'stderr', batchFailure);
            run.protocolLines?.finish();
            await run.protocolHandling;
            if (run.streaming) {
                run.streamingAdapter?.dispose?.();
                if (run.finishing && !run.cancelled && !run.streamingFailure && !run.suspended) {
                    await run.streamingEventPublisher?.flush();
                }
                run.streamingEventPublisher?.dispose();
            }
            this.flushStderr(runId);
            await run.stderrHandling;
            const completedAt = new Date().toISOString();
            if (run.streaming && !run.finishing && !run.cancelled && !run.streamingFailure && !run.suspended) {
                run.streamingFailure = new Error('Streaming agent process exited before Finish');
                const separator = run.stderr.length > 0 && !run.stderr.endsWith('\n') ? '\n' : '';
                run.stderr += `${separator}${run.streamingFailure.message}`;
            }
            this.settleCompact(run, run.streamingFailure?.message ?? 'Compaction cancelled before provider confirmation');
            const succeeded = (exitCode === 0 || (run.finishing && run.finishForced))
                && !batchFailure
                && !run.missingSession
                && !run.cancelled
                && !run.streamingFailure
                && (!run.streaming || run.finishing);
            if (!succeeded) await this.confirmAuthenticationFailure(run);
            completeAssistantOutput(run, completedAt);
            if (succeeded) {
                const synchronizedMessage = lastMessageEntry(run.conversation);
                updateProviderSession(run, synchronizedMessage.id, completedAt);
                if (run.turnUsage) run.conversation.usage = accumulateUsage(run.conversation.usage, run.turnUsage);
                if (!run.streaming && run.turnUsage) await this.recordTokenUsage(run, run.turnUsage, completedAt);
            }
            const preserveWaitingState = run.suspended && run.conversation.status === 'waitingForInput';
            run.conversation.completedAt = preserveWaitingState ? null : completedAt;
            const status = preserveWaitingState
                ? 'waitingForInput'
                : run.cancelled ? 'cancelled' : succeeded ? 'completed' : 'failed';
            transitionConversationStatus(run.conversation, status, completedAt, run.phases);
            run.conversation = cancelUnfinishedTools(run.conversation);
            logAgentEvent('[agent:complete]', {
                completedAt,
                durationMs: Date.parse(completedAt) - Date.parse(run.startedAt),
                actionRunId: run.request.actionRunId ?? null,
                exitCode,
                pid: run.child.pid,
                runId,
            });
            await run.persistence;
            // Every close writes the terminal conversation, continued turns that never started included:
            // the renderer already shows the terminal status, so a skipped write leaves `running` on disk.
            const persistenceError = await this.persistTerminalConversation(run);
            this.processes.delete(runId);
            this.runningConversationIds.delete(run.conversation.id);
            emitRunEvent(run, {
                conversation: run.conversation,
                persisted: !persistenceError,
                type: 'closed',
            });
            this.requestUsagePoll(run);
            if (persistenceError) {
                if (run.onCompletionError) run.onCompletionError(persistenceError);
                return;
            }
            if (run.onComplete) run.onComplete(succeeded ? 0 : exitCode || 1, run);
        } catch (error) {
            if (run.onCompletionError) run.onCompletionError(error);
        } finally {
            this.processes.delete(runId);
            this.runningConversationIds.delete(run.conversation.id);
        }
    }

    /**
     * Writes the terminal conversation, retrying a bounded number of times. Returns the last error when
     * every attempt failed so the caller can report it; the failure is never swallowed.
     */
    async persistTerminalConversation(run) {
        for (let attempt = 1; attempt <= TERMINAL_PERSIST_ATTEMPTS; attempt += 1) {
            try {
                await this.persistConversation(run);
                logAgentEvent('[agent:terminalPersist]', {
                    attempt,
                    conversationId: run.conversation.id,
                    runId: run.id,
                    status: run.conversation.status,
                    persisted: true,
                });

                return null;
            } catch (error) {
                logAgentEvent('[agent:terminalPersist]', {
                    attempt,
                    conversationId: run.conversation.id,
                    error: error instanceof Error ? error.message : String(error),
                    runId: run.id,
                    status: run.conversation.status,
                    persisted: false,
                });
                if (attempt === TERMINAL_PERSIST_ATTEMPTS) return error;
            }
        }

        return null;
    }

    requireRun(runId) {
        const run = this.processes.get(runId);
        if (!run) throw new Error(`Agent run is not active: ${runId}`);

        return run;
    }

    persistCheckpoint(run) {
        const snapshot = { ...run, conversation: snapshotConversation(run.conversation) };
        const write = run.persistence.then(() => this.persistConversationCheckpoint(snapshot));
        run.persistence = write.catch(() => undefined);

        return write;
    }

    persistSuccessfulTurn(run) {
        const snapshot = { ...run, conversation: snapshotConversation(run.conversation) };
        const write = run.persistence.then(() => this.persistSuccessfulConversationTurn(snapshot));
        run.persistence = write.catch(() => undefined);

        return write;
    }

    requireStreamingRun(runId) {
        const run = this.requireRun(runId);
        if (!run.streaming) throw new Error(`Agent run is not streaming: ${runId}`);

        return run;
    }
}

module.exports = { AGENT_FINISH_GRACE_MS, AgentRunnerService };
