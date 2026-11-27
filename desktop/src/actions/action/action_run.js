const crypto = require('node:crypto');
const { ActionCancellationError } = require('./action_cancellation_error');
const { executeCommandAction } = require('./action_command_executor');
const { ActionPhaseError } = require('./action_phase_error');
const { ActionPromptQueueClosedError } = require('./action_prompt_queue_closed_error');
const { runWithGitOperationContext } = require('../../git/git_operation_context');
const { resolveDiagramFile } = require('./action_diagram_output');
const { ActionDiagramOutputWatcher } = require('./action_diagram_output_watcher');
const { resolvePopupPrompt } = require('./action_text');
const { validateVersion } = require('./action_run_request');
const { forEachRecords } = require('../../../../shared/action_for_each.mjs');
const { agentTokenUsageFilePath } = require('../../../../shared/agent_token_usage_summary.mjs');
const { uncommittedProjectWrites } = require('../../project/uncommitted_project_writes');
const {
    captureCommitReferences,
    combineOutput,
    createAgentDetails,
    createCommandDetails,
} = require('./action_run_history');

function errorMessage(error, fallback) {
    return error instanceof Error ? error.message : fallback;
}

class ActionRun {
    constructor(snapshot, dependencies) {
        this.actionsFolder = snapshot.actionsFolder;
        this.activeCardsFolder = snapshot.activeCardsFolder;
        this.activityOrigin = snapshot.activityOrigin;
        this.context = snapshot.context;
        this.conversationReservation = snapshot.conversationReservation;
        this.diagramFooter = snapshot.diagramFooter;
        this.diagramsFolder = snapshot.diagramsFolder;
        this.diagramPath = snapshot.diagramPath;
        this.runId = snapshot.runId;
        this.project = snapshot.project;
        this.projectFolder = snapshot.projectFolder;
        this.releasesFolder = snapshot.releasesFolder;
        this.rootAction = snapshot.rootAction;
        this.runInput = snapshot.runInput;
        this.requestedInput = snapshot.requestedInput;
        this.version = snapshot.runInput.version;
        this.startedAt = snapshot.startedAt;
        this.actionWorktreeRunService = dependencies.actionWorktreeRunService;
        this.agentExecutor = dependencies.agentExecutor;
        this.agentRunnerService = dependencies.agentRunnerService;
        this.commandRunner = dependencies.commandRunner;
        this.commandWindowRunner = dependencies.commandWindowRunner ?? dependencies.commandRunner;
        this.diagramOutputWatcherFactory = dependencies.diagramOutputWatcherFactory
            ?? ((input) => new ActionDiagramOutputWatcher(input));
        this.localGitService = dependencies.localGitService;
        this.publisher = dependencies.publisher;
        this.activeAction = null;
        this.activeActionPhase = null;
        this.activeAgentProject = null;
        this.activeAgentRunId = null;
        // Pending interaction itself lives once, in the agent run state; only the question request id is
        // mirrored here, because the queued-prompt dispatcher must know which question just cleared.
        this.activeAgentQuestionRequestId = null;
        this.autoFinishPending = false;
        this.diagramWatcherFailure = null;
        this.commitReferenceKeys = new Set();
        this.commitReferences = [];
        this.changedPaths = new Set();
        this.conversationIds = [];
        this.completion = null;
        this.conversationStartup = Promise.withResolvers();
        this.controller = new AbortController();
        this.rootDetails = null;
        this.rootConversationId = null;
        this.nextEventSequence = 1;
        this.promptQueue = [];
        this.promptQueueClosed = false;
        this.promptQueueOperations = Promise.resolve();
        this.pendingInput = null;
        this.compactOnly = snapshot.compactOnly === true;
        this.compactQueue = [];
        this.activeCompact = null;
        this.compactSettlements = new Map();
        this.nextWorkOrder = 1;
        this.compactTarget = snapshot.compactTarget ?? null;
        this.activeConversationId = this.compactTarget?.conversationId
            ?? snapshot.runInput.conversationId ?? snapshot.conversationReservation?.conversationId ?? null;
        this.activeConversationReference = this.compactTarget?.reference ?? snapshot.runInput.continueFrom ?? null;
        this.activeAgentProvider = null;
        this.forEachProgress = null;
        this.rootAgentConversationId = null;
        // A successor run's first prompt was submitted to its predecessor; it is published as queued until dispatched.
        this.continuationPrompt = snapshot.continuationPrompt ?? null;
    }

    start(finalize) {
        const runCompletion = this.run();
        this.completion = finalize(runCompletion);
    }

    async waitForConversationStartup() {
        const completedBeforeStartup = this.completion.then((result) => {
            throw new Error(result.failure ?? 'Agent run ended before its conversation was saved');
        });
        await Promise.race([this.conversationStartup.promise, completedBeforeStartup]);
    }

    markConversationStartupComplete() {
        this.conversationStartup.resolve();
    }

    cancel() {
        this.discardQueuedPrompts();
        this.controller.abort();
        this.pendingInput?.reject(new ActionCancellationError('Action cancelled'));
        this.pendingInput = null;
        if (this.activeAgentRunId) this.agentRunnerService.stop(this.activeAgentRunId);
    }

    suspend() {
        this.discardQueuedPrompts();
        this.controller.abort();
        this.pendingInput?.reject(new ActionCancellationError('Action cancelled'));
        this.pendingInput = null;
        if (this.activeAgentRunId) this.agentRunnerService.suspend(this.activeAgentRunId);
    }

    sendAgentMessage(content) {
        if (!this.activeAgentRunId) throw new Error(`Action run has no active streaming agent: ${this.runId}`);
        if (this.agentInteractionPending()) {
            throw new Error('Answer pending agent question or approval before sending queued prompt');
        }
        if (this.activeCompact || this.compactQueue.length > 0) return this.enqueueAgentPrompt(content);
        const prompt = this.resolveActiveAgentPrompt(content);

        return this.agentRunnerService.sendMessage(this.activeAgentRunId, prompt);
    }

    enqueueAgentPrompt(content, submissionId) {
        if (typeof content !== 'string' || content.trim().length === 0) throw new Error('Queued agent prompt is empty');

        const operation = this.queuePromptOperation(() => {
            this.requirePromptQueueOpen();
            this.resolveActiveAgentPrompt(content);
            const entry = {
                content,
                dispatchState: 'queued',
                id: submissionId ?? `prompt-${crypto.randomUUID()}`,
                revision: 0,
                order: this.nextWorkOrder++,
            };
            this.promptQueue.push(entry);
            this.publishPromptQueueUpdate('agentPromptQueued', { entry: { ...entry } });

            return { ...entry };
        });
        void this.dispatchAcceptedWork(operation);

        return operation;
    }

    editQueuedAgentPrompt(id, revision, content) {
        if (typeof content !== 'string' || content.trim().length === 0) throw new Error('Queued agent prompt cannot be empty');

        return this.queuePromptOperation(() => {
            this.requirePromptQueueOpen();
            const entry = this.requireQueuedPrompt(id, revision);
            this.resolveActiveAgentPrompt(content);
            entry.content = content;
            entry.revision += 1;
            this.publishPromptQueueUpdate('agentPromptEdited', { entry: { ...entry } });

            return { ...entry };
        });
    }

    deleteQueuedAgentPrompt(id, revision) {
        return this.queuePromptOperation(() => {
            this.requirePromptQueueOpen();
            const entry = this.requireQueuedPrompt(id, revision);
            this.promptQueue = this.promptQueue.filter(({ id: entryId }) => entryId !== id);
            this.publishPromptQueueUpdate('agentPromptDeleted', { promptId: entry.id, revision: entry.revision });

            return { deleted: true };
        });
    }

    async answerAgentQuestion(requestId, answers) {
        if (!this.activeAgentRunId) throw new Error(`Action run has no active streaming agent: ${this.runId}`);
        await this.agentRunnerService.answerQuestion(this.activeAgentRunId, requestId, answers);
        if (this.activeAgentQuestionRequestId === requestId) this.activeAgentQuestionRequestId = null;
    }

    async dismissAgentQuestions(requestId) {
        if (!this.activeAgentRunId) throw new Error(`Action run has no active streaming agent: ${this.runId}`);
        await this.agentRunnerService.dismissQuestions(this.activeAgentRunId, requestId);
        if (this.activeAgentQuestionRequestId === requestId) this.activeAgentQuestionRequestId = null;
    }

    answerAgentApproval(requestId, decision) {
        if (!this.activeAgentRunId) throw new Error(`Action run has no active streaming agent: ${this.runId}`);

        return this.agentRunnerService.answerApproval(this.activeAgentRunId, requestId, decision);
    }

    /** Asks the agent run state whether a question or approval is still unanswered; no local copy of that state. */
    agentInteractionPending() {
        if (!this.activeAgentRunId) return false;

        return this.agentRunnerService.hasPendingInteraction(this.activeAgentRunId);
    }

    finishAgent() {
        if (!this.activeAgentRunId) throw new Error(`Action run has no active streaming agent: ${this.runId}`);
        this.discardQueuedPrompts();
        this.agentRunnerService.finish(this.activeAgentRunId);
    }

    advanceForEachRecord() {
        if (!this.runInput.forEach?.stepByStep) throw new Error('Action run is not using step-by-step for-each');
        if (!this.activeAgentRunId) throw new Error(`Action run has no active streaming agent: ${this.runId}`);
        if (!this.agentRunnerService.isWaitingForInput(this.activeAgentRunId)) {
            throw new Error('Action run is not waiting for input');
        }
        if (this.agentInteractionPending()) throw new Error('Answer pending agent question or approval before advancing');
        this.discardQueuedPrompts();
        this.agentRunnerService.finish(this.activeAgentRunId);
    }

    queuePromptOperation(operation) {
        const queuedOperation = this.promptQueueOperations.then(operation);
        this.promptQueueOperations = queuedOperation.catch(() => undefined);

        return queuedOperation;
    }

    requirePromptQueueOpen() {
        if (this.controller.signal.aborted) throw new Error(`Action run no longer accepts queued prompts: ${this.runId}`);
        if (this.promptQueueClosed) throw new ActionPromptQueueClosedError(this.runId);
        if (this.activeAction?.type !== 'agent') throw new Error(`Action run has no active agent: ${this.runId}`);
    }

    requireQueuedPrompt(id, revision) {
        if (typeof id !== 'string' || id.length === 0) throw new Error('Missing queued agent prompt id');
        if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Invalid queued agent prompt revision');
        const entry = this.promptQueue.find(({ id: entryId }) => entryId === id);
        if (!entry || entry.dispatchState !== 'queued') throw new Error(`Queued agent prompt was already sent or removed: ${id}`);
        if (entry.revision !== revision) throw new Error(`Queued agent prompt changed before operation: ${id}`);

        return entry;
    }

    publishPromptQueueUpdate(kind, details) {
        if (!this.activeAction || !this.activeActionPhase) return;
        this.publish(this.activeAction, this.activeActionPhase, 'running', {
            type: 'update',
            update: { kind, ...details },
        });
    }

    discardQueuedPrompts() {
        this.promptQueueClosed = true;
        const entries = this.promptQueue.filter(({ dispatchState }) => dispatchState === 'queued');
        this.promptQueue = [];
        for (const entry of entries) {
            this.publishPromptQueueUpdate('agentPromptDiscarded', { promptId: entry.id, revision: entry.revision });
        }
        this.failCompactRequests('Compaction cancelled');
    }

    async dispatchAcceptedWork(operation) {
        try {
            await operation;
            await this.dispatchStreamingPrompt();
        } catch {
            // Submission errors are returned to their caller; dispatch failures publish scoped state.
        }
    }

    enqueueCompact(request) {
        const operation = this.queuePromptOperation(() => {
            this.requirePromptQueueOpen();
            const entry = { ...request, state: 'queued', order: this.nextWorkOrder++ };
            this.compactSettlements.set(request.requestId, Promise.withResolvers());
            this.compactQueue.push(entry);
            this.publishCompact(entry);
            return entry;
        });
        void this.dispatchAcceptedWork(operation);
        return operation;
    }

    waitForCompactSettlement(requestId) {
        const settlement = this.compactSettlements.get(requestId);
        if (!settlement) throw new Error(`Compact request is not queued: ${requestId}`);

        return settlement.promise;
    }

    resolveCompactSettlement(request) {
        const settlement = this.compactSettlements.get(request.requestId);
        if (!settlement) return;
        this.compactSettlements.delete(request.requestId);
        settlement.resolve(request);
    }

    publishCompact(request) {
        const snapshot = Object.fromEntries(Object.entries(request).filter(([field]) => field !== 'order'));
        snapshot.runId = this.runId;
        this.publishPromptQueueUpdate('agentCompact', { request: snapshot });
    }

    failCompactRequests(message) {
        const requests = [...(this.activeCompact ? [this.activeCompact] : []), ...this.compactQueue];
        this.activeCompact = null;
        this.compactQueue = [];
        for (const request of requests) {
            const failedRequest = { ...request, state: 'failed', message };
            this.publishCompact(failedRequest);
            this.resolveCompactSettlement(failedRequest);
        }
    }

    settleCompact(agentEvent) {
        const request = this.activeCompact;
        if (!request || request.requestId !== agentEvent.requestId) return;
        this.activeCompact = null;
        const settledRequest = {
            ...request,
            state: agentEvent.error ? 'failed' : 'completed',
            message: agentEvent.error ?? agentEvent.explanation ?? 'Context compacted',
        };
        this.publishCompact(settledRequest);
        this.resolveCompactSettlement(settledRequest);
        void this.dispatchStreamingPrompt().catch(() => undefined);
    }

    dispatchStreamingPrompt() {
        return this.queuePromptOperation(async () => {
            if (
                !this.activeAgentRunId
                || !this.activeAction?.streaming
                || this.agentInteractionPending()
                || this.activeCompact
                || this.controller.signal.aborted
                || this.promptQueueClosed
            ) return false;
            const workLimit = this.promptQueue.length + this.compactQueue.length;
            for (let index = 0; index < workLimit; index += 1) {
                if (!this.activeAgentRunId || this.agentInteractionPending() || this.controller.signal.aborted) return false;
                const entry = this.promptQueue.find(({ dispatchState }) => dispatchState === 'queued');
                const compact = this.compactQueue[0];
                if (compact && (!entry || compact.order < entry.order)) {
                    if (!this.agentRunnerService.canCompact(this.activeAgentRunId)) return false;
                    this.compactQueue.shift();
                    this.activeCompact = compact;
                    this.publishCompact({ ...compact, state: 'running' });
                    try {
                        await this.agentRunnerService.compact(this.activeAgentRunId, compact);
                    } catch (error) {
                        this.failCompactRequests(errorMessage(error, 'Compaction failed'));
                    }
                    return false;
                }
                if (!entry) return false;
                entry.dispatchState = 'dispatching';
                this.promptQueue = this.promptQueue.filter(({ id }) => id !== entry.id);
                this.publishPromptQueueUpdate('agentPromptDispatched', { promptId: entry.id, revision: entry.revision });
                const prompt = this.resolveActiveAgentPrompt(entry.content);
                await this.agentRunnerService.sendMessage(this.activeAgentRunId, prompt, entry.id);
            }
            return false;
        });
    }

    claimNextQueuedPromptOrCloseQueue() {
        return this.queuePromptOperation(() => {
            const entry = this.promptQueue.find(({ dispatchState }) => dispatchState === 'queued');
            if (!entry) {
                this.promptQueueClosed = true;

                return null;
            }

            entry.dispatchState = 'dispatching';
            this.promptQueue = this.promptQueue.filter(({ id }) => id !== entry.id);
            this.publishPromptQueueUpdate('agentPromptDispatched', { promptId: entry.id, revision: entry.revision });

            return entry;
        });
    }

    handleCardStateChange(cardInternalId, state) {
        if (this.compactOnly) return;
        if (this.context.cardInternalId !== cardInternalId) return;
        if (
            this.activeAction?.type !== 'agent'
            || !this.activeAction.streaming
            || this.activeAction.autoFinish?.when !== 'card-state'
            || this.activeAction.autoFinish?.state !== state
        ) return;
        this.requestAutoFinish();
    }

    requestAutoFinish() {
        if (!this.activeAgentRunId) {
            this.autoFinishPending = true;
            return;
        }
        this.discardQueuedPrompts();
        this.agentRunnerService.finish(this.activeAgentRunId);
    }

    async run() {
        return runWithGitOperationContext({ runId: this.runId, checkoutOwnerId: this.context.sequenceId }, () => this.runWithContext());
    }

    async runWithContext() {
        if (this.compactOnly) {
            return this.actionWorktreeRunService.runWithCardLock(
                this.project, this.context, () => this.runCompactOnly(), { signal: this.controller.signal },
            );
        }
        this.publish(this.rootAction, 'main', 'running', { type: 'run' });
        if (this.continuationPrompt) {
            const update = { entry: { ...this.continuationPrompt }, kind: 'agentPromptQueued' };
            this.publish(this.rootAction, 'main', 'running', { type: 'update', update });
        }
        let result;
        try {
            if (this.requestedInput && this.runInput[this.requestedInput.type] === undefined) {
                const value = await this.waitForInput();
                if (this.requestedInput.type === 'version') this.version = value;
                else throw new Error(`Unsupported action input type: ${this.requestedInput.type}`);
            }
            const lockOptions = { signal: this.controller.signal };
            result = await this.actionWorktreeRunService.runWithCardLock(
                this.project,
                this.context,
                () => this.executeRunWithActivity(),
                lockOptions,
            );
        } catch (error) {
            result = await this.finishRunWithActivity(error);
        }

        this.publish(this.rootAction, 'main', result.status, {
            ...(result.activityPath ? { activityPath: result.activityPath } : {}),
            changedPaths: result.changedPaths,
            ...(this.rootAction.output?.kind === 'diagram' && this.diagramPath ? { diagramPath: this.diagramPath } : {}),
            message: result.failure,
            type: 'run',
        });

        return result;
    }

    /** Keeps the resumed provider alive for further input, without executing an action chain. */
    async runCompactOnly() {
        this.activeAction = this.rootAction;
        this.activeActionPhase = 'main';
        this.publish(this.rootAction, 'main', 'running', { type: 'run' });
        let failure = null;
        try {
            const resolution = await this.actionWorktreeRunService.resolve(this.project, this.rootAction, this.context);
            this.throwIfCancelled();
            await this.enqueueCompact(this.compactTarget);
            const result = await this.executeAgentAction(this.rootAction, 'main', true, resolution.runProject);
            if (result.exitCode !== 0) failure = new Error(result.stderr || 'Compact session failed');
        } catch (error) {
            failure = error;
        }
        this.discardQueuedPrompts();
        const status = this.controller.signal.aborted ? 'cancelled' : failure ? 'failed' : 'completed';
        const activityPath = this.compactTarget?.reference.split('#')[0];
        const result = {
            ...(activityPath ? { activityPath } : {}),
            changedPaths: [],
            failure: failure ? errorMessage(failure, 'Compact session failed') : null,
            runId: this.runId,
            status,
        };
        this.publish(this.rootAction, 'main', status, { ...(activityPath ? { activityPath } : {}), message: result.failure, type: 'run' });
        return result;
    }

    async waitForInput() {
        this.throwIfCancelled();
        const value = await new Promise((resolve, reject) => {
            this.pendingInput = { reject, resolve, type: this.requestedInput.type };
            this.publish(this.rootAction, 'main', 'waitingForInput', {
                inputType: this.requestedInput.type,
                prompt: this.requestedInput.prompt ?? 'Version',
                type: 'inputRequest',
            });
        });
        this.throwIfCancelled();

        return value;
    }

    answerInput(response) {
        if (!this.pendingInput || this.controller.signal.aborted) throw new Error(`No pending input request for run ${this.runId}`);
        if (!response || typeof response !== 'object' || Array.isArray(response)) throw new Error('Invalid action input response');
        if (response.type !== this.pendingInput.type) throw new Error(`Unexpected action input type: ${response.type}`);
        if (response.type !== 'version') throw new Error(`Unsupported action input type: ${response.type}`);
        const value = validateVersion(response.value);
        const pending = this.pendingInput;
        this.pendingInput = null;
        pending.resolve(value);
    }

    async executeRunWithActivity() {
        let failure = null;
        try {
            await this.runAction(this.rootAction, 'main', true);
        } catch (error) {
            failure = error;
        }

        return this.finishRunWithActivity(failure);
    }

    async finishRunWithActivity(failure) {
        let status = 'completed';
        if (failure instanceof ActionCancellationError || this.controller.signal.aborted) status = 'cancelled';
        else if (failure) status = failure instanceof ActionPhaseError && failure.rootPhase === 'after' ? 'okButNotAfter' : 'failed';
        this.discardQueuedPrompts();

        let changedPaths = [];
        let activityPath = null;
        try {
            if (status === 'cancelled') await this.persistCancelledForEachProgress();
            activityPath = await this.persistRootActivity(status, failure);
            changedPaths = [...this.changedPaths];
        } catch (error) {
            failure = error;
            status = 'failed';
            const message = errorMessage(error, `${this.rootAction.label} history recording failed`);
            this.publish(this.rootAction, 'main', 'failed', { message, type: 'action' });
        }

        const result = {
            ...(activityPath ? { activityPath } : {}),
            changedPaths,
            ...(this.rootAction.output?.kind === 'diagram' && this.diagramPath ? { diagramPath: this.diagramPath } : {}),
            runId: this.runId,
            failure: failure ? errorMessage(failure, 'Action failed') : null,
            status,
        };
        return result;
    }

    async runAction(action, phase, isRoot = false, rootPhase = phase) {
        this.throwIfCancelled();
        const command = action.type === 'command' && isRoot ? this.runInput.command ?? action.command : action.command;
        if (action.type === 'command' && command.trim().length === 0) {
            throw new Error(`Command text is required for action "${action.label}"`);
        }
        for (const beforeAction of action.onBefore) {
            await this.runAction(beforeAction, 'before', false, isRoot ? 'before' : rootPhase);
        }

        const output = await this.runMain(action, phase, isRoot, rootPhase);
        const matches = action.on.filter((rule) => new RegExp(rule.condition, 'u').test(output));
        for (const rule of matches) await this.runAction(rule.action, 'on', false, isRoot ? 'on' : rootPhase);

        for (const afterAction of action.onAfter) {
            await this.runAction(afterAction, 'after', false, isRoot ? 'after' : rootPhase);
        }

        return output;
    }

    async runMain(action, phase, isRoot, rootPhase) {
        this.throwIfCancelled();
        this.activeAction = action;
        this.activeActionPhase = phase;
        this.autoFinishPending = false;
        this.diagramWatcherFailure = null;

        try {
            const result = await this.executeAction(action, phase, isRoot);
            const acknowledgedSettings = result.acknowledgedSettings;
            if (this.controller.signal.aborted) {
                this.publish(action, phase, 'cancelled', {
                    ...(result.accountId !== undefined ? { accountId: result.accountId } : {}),
                    command: Array.isArray(result.command) ? result.command.join(' ') : result.command,
                    runWorktree: result.runWorktree,
                    message: 'Action cancelled',
                    permissionMode: result.permissionMode,
                    reference: result.reference,
                    conversationId: result.conversationId,
                    thinkingLevel: result.thinkingLevel,
                    ...(result.speedMode !== undefined ? { speedMode: result.speedMode } : {}),
                    ...(acknowledgedSettings?.model !== undefined ? { acknowledgedModel: acknowledgedSettings.model } : {}),
                    ...(acknowledgedSettings?.serviceTier !== undefined
                        ? { acknowledgedServiceTier: acknowledgedSettings.serviceTier }
                        : {}),
                    type: 'action',
                });
                const cancellationError = new ActionCancellationError('Action cancelled');
                cancellationError.terminalEventEmitted = true;
                throw cancellationError;
            }

            const status = result.exitCode === 0 ? 'completed' : 'failed';
            const output = combineOutput(result);
            this.publish(action, phase, status, {
                ...(result.accountId !== undefined ? { accountId: result.accountId } : {}),
                command: Array.isArray(result.command) ? result.command.join(' ') : result.command,
                runWorktree: result.runWorktree,
                message: status === 'completed' ? `${action.label} completed` : `${action.label} failed with exit code ${result.exitCode}`,
                permissionMode: result.permissionMode,
                reference: result.reference,
                conversationId: result.conversationId,
                thinkingLevel: result.thinkingLevel,
                ...(result.speedMode !== undefined ? { speedMode: result.speedMode } : {}),
                ...(acknowledgedSettings?.model !== undefined ? { acknowledgedModel: acknowledgedSettings.model } : {}),
                ...(acknowledgedSettings?.serviceTier !== undefined ? { acknowledgedServiceTier: acknowledgedSettings.serviceTier } : {}),
                type: 'action',
            });
            this.clearActiveAction(action);
            if (result.exitCode !== 0) throw new ActionPhaseError(`${action.label} failed with exit code ${result.exitCode}`, phase, rootPhase);

            return output;
        } catch (error) {
            this.clearActiveAction(action);
            if (error instanceof ActionCancellationError || this.controller.signal.aborted) {
                if (!error?.terminalEventEmitted) this.publish(action, phase, 'cancelled', { message: 'Action cancelled', type: 'action' });
                throw new ActionCancellationError('Action cancelled');
            }
            if (error instanceof ActionPhaseError) throw error;

            const message = errorMessage(error, `${action.label} failed`);
            this.publish(action, phase, 'failed', { message, type: 'action' });
            throw new ActionPhaseError(message, phase, rootPhase, error);
        }
    }

    clearActiveAction(action) {
        if (this.activeAction !== action) return;
        if (action.type === 'agent') this.discardQueuedPrompts();
        this.activeAction = null;
        this.activeActionPhase = null;
        this.activeAgentProject = null;
        this.autoFinishPending = false;
    }

    async executeAction(action, phase, isRoot) {
        if (action.type === 'command' && isRoot && this.runInput.continueFrom) {
            throw new Error('Conversation continuation requires an agent action');
        }
        if (action.autoFinish?.when === 'card-state' && (
            this.context.kind !== 'card'
            || typeof this.context.cardInternalId !== 'string'
            || this.context.cardInternalId.length === 0
        )) {
            throw new Error(`Action "${action.label}" requires card context for autoFinish`);
        }

        return this.actionWorktreeRunService.execute(this.project, action, this.context, async (project) => {
            this.publish(action, phase, 'running', { type: 'action' });
            const result = action.type === 'agent'
                ? await this.executeAgentAction(action, phase, isRoot, project)
                : await this.executeCommandAction(action, phase, isRoot, project);
            if (action.type === 'agent') {
                for (const changedPath of result.changedPaths ?? []) this.changedPaths.add(changedPath);
            }
            const committedResult = await this.commitTrackedAgentChanges(project, action, result);
            const runProject = {
                ...project,
                branch: committedResult.branch ?? project.branch,
                rootPath: committedResult.repositoryRoot ?? project.rootPath,
            };
            const historyInput = {
                action,
                context: this.context,
                project: runProject,
                projectFolder: this.projectFolder,
                result: committedResult,
            };
            const details = action.type === 'agent'
                ? createAgentDetails(historyInput)
                : createCommandDetails(historyInput);
            const commitReferences = await captureCommitReferences(this.localGitService, historyInput);
            this.collectCommitReferences(commitReferences);
            if (isRoot) {
                if (action.type !== 'agent' || typeof committedResult.conversationId === 'string') this.rootDetails = details;
                if (action.type === 'agent') this.rootConversationId = committedResult.conversationId;
            }
            if (action.type === 'agent') {
                for (const conversationId of committedResult.conversationIds ?? [committedResult.conversationId]) {
                    if (typeof conversationId === 'string') this.conversationIds.push(conversationId);
                }
            }

            return committedResult;
        });
    }

    collectCommitReferences(references) {
        for (const reference of references) {
            const key = `${reference.repositoryRoot}\0${reference.commit}`;
            if (this.commitReferenceKeys.has(key)) continue;
            this.commitReferenceKeys.add(key);
            this.commitReferences.push(reference);
        }
    }

    async persistRootActivity(status, failure) {
        const completedAt = new Date().toISOString();
        const commits = this.commitReferences.map((reference) => {
            const persisted = Object.fromEntries(Object.entries(reference).filter(([fieldName]) => fieldName !== 'repositoryRoot'));
            if (reference.actionId === this.rootAction.id) {
                delete persisted.actionId;
                delete persisted.actionName;
            }

            return persisted;
        });
        // An agent root that failed before a conversation existed still gets a record: command-shaped
        // details carry the failure cause, because agent details require a root conversation id.
        const details = this.rootDetails ?? {
            command: this.rootAction.command ?? '',
            output: failure ? errorMessage(failure, 'Action failed') : '',
            type: 'command',
        };
        const record = {
            commits,
            completedAt,
            conversationIds: [...new Set(this.conversationIds)],
            details,
            runId: this.runId,
            origin: this.activityOrigin,
            rootActionId: this.rootAction.id,
            rootActionLabel: this.rootAction.label,
            ...(this.rootConversationId ? { rootConversationId: this.rootConversationId } : {}),
            startedAt: this.startedAt,
            status,
        };
        const { relativePath } = await this.localGitService.appendActionActivity(
            this.project,
            this.projectFolder,
            this.activityOrigin,
            record,
        );
        if (this.runInput.forEach) {
            const deferredPaths = [agentTokenUsageFilePath(this.projectFolder)];
            if (typeof this.context.file === 'string' && this.context.file.length > 0) deferredPaths.push(this.context.file);
            uncommittedProjectWrites.mark(this.project.rootPath, deferredPaths);
        }

        return relativePath;
    }

    async commitTrackedAgentChanges(project, action, result) {
        if (action.type !== 'agent' || !action.trackFileChanges) return result;
        if (result.exitCode !== 0 || this.controller.signal.aborted) return result;
        const changedPaths = result.changedPaths ?? [];
        const gitPaths = uncommittedProjectWrites.gitPaths(project.rootPath, changedPaths);
        if (gitPaths.length === 0) return result;
        const trackedCommit = await this.localGitService.commitTrackedPaths(
            project.rootPath,
            gitPaths,
            action.label,
            this.controller.signal,
        );

        return { ...result, trackedCommit };
    }

    executeCommandAction(action, phase, isRoot, project) {
        const onOutput = ({ command, stderr, stdout }) => {
            if (stdout.length > 0) this.publish(action, phase, 'running', { type: 'update', update: { command, content: stdout, kind: 'output' } });
            if (stderr.length > 0) this.publish(action, phase, 'running', { type: 'update', update: { command, content: stderr, kind: 'error' } });
        };

        return executeCommandAction({
            action,
            actionsFolder: this.actionsFolder,
            activeCardsFolder: this.activeCardsFolder,
            command: isRoot ? this.runInput.command ?? action.command : action.command,
            commandRunner: this.commandRunner,
            commandWindowRunner: this.commandWindowRunner,
            context: this.context,
            diagramFile: action.output?.kind === 'diagram' && this.diagramPath
                ? resolveDiagramFile(project, this.diagramsFolder, this.diagramPath)
                : null,
            onOutput,
            primaryProject: this.project,
            project,
            projectFolder: this.projectFolder,
            releasesFolder: this.releasesFolder,
            signal: this.controller.signal,
            version: this.version,
        });
    }

    async executeAgentAction(action, phase, isRoot, project) {
        if (!isRoot || !this.runInput.forEach || this.compactOnly) {
            return this.executeAgentActionOnce(action, phase, isRoot, project);
        }

        return this.executeAgentForEach(action, phase, project);
    }

    async executeAgentForEach(action, phase, project) {
        const config = this.runInput.forEach;
        const records = forEachRecords(config.value, config.dataPath);
        const recordsPerBatch = config.recordsPerBatch ?? 1;
        const startIndex = config.startIndex ?? 0;
        const recordsToProcess = records.slice(startIndex);
        if (recordsToProcess.length === 0) {
            this.markConversationStartupComplete();
            return { changedPaths: [], command: '', conversationId: null, conversationIds: [], exitCode: 0, stderr: '', stdout: '' };
        }

        this.publishForEachProgress(action, phase, startIndex, records.length);
        const changedPaths = new Set();
        const conversationIds = [];
        let firstConversationId = null;
        let firstFailure = null;
        let previousResult = null;
        let stderr = '';
        let stdout = '';
        for (const [recordOffset, record] of recordsToProcess.entries()) {
            const index = startIndex + recordOffset;
            this.throwIfCancelled();
            const startsLaterBatch = config.mode === 'newConversation'
                && recordOffset > 0
                && recordOffset % recordsPerBatch === 0;
            const startsConversation = (recordOffset === 0 && !this.runInput.continueFrom) || startsLaterBatch;
            const prompt = startsConversation && this.runInput.startPrompt?.length > 0
                ? this.runInput.startPrompt : this.runInput.prompt;
            const continueConversation = !startsLaterBatch && previousResult?.reference;
            const runInput = {
                ...this.runInput,
                prompt,
                ...(continueConversation ? { continueFrom: previousResult.reference, conversationId: previousResult.conversationId } : {}),
                ...(!continueConversation && recordOffset > 0 ? { conversationId: `agent-${crypto.randomUUID()}` } : {}),
            };
            if (startsLaterBatch) delete runInput.continueFrom;
            // Only the first record owns the submitted message ID; later turns need generated IDs.
            if (recordOffset > 0) delete runInput.submissionId;
            try {
                const result = await this.executeAgentActionOnce(
                    action,
                    phase,
                    true,
                    project,
                    runInput,
                    record,
                    recordOffset === 0 ? this.conversationReservation : null,
                );
                this.throwIfCancelled();
                if (!firstConversationId && result.conversationId) firstConversationId = result.conversationId;
                if (result.conversationId) conversationIds.push(result.conversationId);
                for (const changedPath of result.changedPaths ?? []) changedPaths.add(changedPath);
                stderr += result.stderr ?? '';
                stdout += result.stdout ?? '';
                previousResult = result;
                if (result.exitCode !== 0) {
                    await this.recordLoopFailure(result.reference, index, result.stderr || 'Agent turn failed');
                    this.publishForEachProgress(action, phase, index + 1, records.length);
                    if (config.failurePolicy === 'stopOnFirstFailure') {
                        return { ...result, changedPaths: [...changedPaths], conversationIds, stderr, stdout };
                    }
                    continue;
                }
                this.publishForEachProgress(action, phase, index + 1, records.length);
                const completedBatch = (recordOffset + 1) % recordsPerBatch === 0;
                if (config.mode === 'compact' && completedBatch && recordOffset < recordsToProcess.length - 1) {
                    await this.executeForEachCompact(action, phase, project, result);
                }
            } catch (error) {
                this.throwIfCancelled();
                firstFailure ??= error;
                const message = errorMessage(error, 'For-each record failed');
                await this.recordLoopFailure(previousResult?.reference, index, message);
                stderr += `${message}\n`;
                if (this.forEachProgress?.processedCount !== index + 1) {
                    this.publishForEachProgress(action, phase, index + 1, records.length);
                }
                if (config.failurePolicy === 'stopOnFirstFailure') throw error;
            }
        }

        if (!previousResult && firstFailure) throw firstFailure;

        const result = previousResult ?? { command: '', exitCode: 0, reference: null };
        return {
            ...result,
            changedPaths: [...changedPaths],
            conversationId: firstConversationId ?? result.conversationId,
            conversationIds,
            exitCode: 0,
            stderr,
            stdout,
        };
    }

    async executeForEachCompact(action, phase, project, result) {
        const request = {
            actionId: action.id,
            context: { ...this.context },
            conversationId: result.conversationId,
            provider: result.agent,
            reference: result.reference,
            requestId: crypto.randomUUID(),
        };
        this.promptQueueClosed = false;
        await this.enqueueCompact(request);
        const settlementPromise = this.waitForCompactSettlement(request.requestId);
        this.throwIfCancelled();
        const compactInput = {
            agent: result.agent,
            conversationId: result.conversationId,
            continueFrom: result.reference,
            deferProjectWriteQueue: true,
            extraPrompt: '',
        };
        const processPromise = this.executeAgentActionOnce(
            action, phase, true, project, compactInput, undefined, null, true,
        );
        const processOutcomePromise = processPromise.then(
            (processResult) => ({ processResult, type: 'closed' }),
            (error) => ({ error, type: 'closed' }),
        );
        const outcome = await Promise.race([
            settlementPromise.then((settlement) => ({ settlement, type: 'settled' })),
            processOutcomePromise,
        ]);
        if (outcome.type === 'closed') {
            this.failCompactRequests('Compact session ended before compaction was confirmed');
            if (outcome.error) throw outcome.error;
            throw new Error(outcome.processResult.stderr || 'Compact session ended before compaction was confirmed');
        }
        if (!this.controller.signal.aborted && this.activeAgentRunId) this.agentRunnerService.finish(this.activeAgentRunId);
        const processResult = await processPromise;
        this.throwIfCancelled();
        if (outcome.settlement.state !== 'completed') {
            throw new Error(outcome.settlement.message || 'Loop compaction failed');
        }
        if (processResult.exitCode !== 0) throw new Error(processResult.stderr || 'Compact session failed');
    }

    publishForEachProgress(action, phase, processedCount, totalCount) {
        this.forEachProgress = { processedCount, totalCount };
        this.publish(action, phase, 'running', {
            type: 'update',
            update: { kind: 'forEachProgress', processedCount, totalCount },
        });
    }

    async persistCancelledForEachProgress() {
        if (!this.runInput.forEach || !this.forEachProgress || !this.activeConversationReference) return;

        const forEach = { ...this.runInput.forEach, startIndex: this.forEachProgress.processedCount };
        await this.localGitService.updateActivityConversationForEachCheckpoint(
            this.project,
            this.activeConversationReference,
            this.forEachProgress,
            forEach,
        );
    }

    async recordLoopFailure(reference, recordIndex, message) {
        if (!reference) return;
        await this.localGitService.appendActivityConversationEvent(this.project, reference, {
            content: `For-each record ${recordIndex + 1} failed: ${message}`,
            id: `loop-failure-${crypto.randomUUID()}`,
            kind: 'event',
            timestamp: new Date().toISOString(),
            type: 'loopFailure',
        });
    }

    async executeAgentActionOnce(
        action, phase, isRoot, project, runInputOverride = null, forEachRecord = undefined,
        conversationReservationOverride = this.conversationReservation, compactOnlyOverride = this.compactOnly,
    ) {
        this.activeAgentProject = project;
        this.promptQueueClosed = false;
        const onActiveRunChange = (runId) => {
            this.activeAgentRunId = runId;
            if (runId) {
                this.publish(action, phase, 'running', { interactionReady: true, type: 'agentState' });
                void this.dispatchStreamingPrompt().catch(() => undefined);
                if (this.autoFinishPending) {
                    this.autoFinishPending = false;
                    this.discardQueuedPrompts();
                    this.agentRunnerService.finish(runId);
                }
                if (this.diagramWatcherFailure) this.agentRunnerService.stop(runId);
            }
            else {
                this.activeAgentQuestionRequestId = null;
                this.publish(action, phase, 'running', { interactionReady: false, type: 'agentState' });
            }
        };
        const onEvent = (agentEvent) => {
            if (agentEvent.type === 'compactSettled') {
                this.settleCompact(agentEvent);
                return;
            }
            if (agentEvent.type === 'sessionReady') {
                void this.dispatchStreamingPrompt().catch(() => undefined);
                return;
            }
            if (agentEvent.type === 'turnCompleted') {
                if (forEachRecord !== undefined && !this.runInput.forEach?.stepByStep
                    && !agentEvent.error && !this.agentInteractionPending()) {
                    this.requestAutoFinish();
                }
                return;
            }
            if (agentEvent.type === 'started') {
                const { continued, conversation } = agentEvent;
                this.activeConversationId = conversation.id;
                if (typeof conversation.path === 'string' && conversation.path.length > 0) {
                    this.activeConversationReference = conversation.path;
                }
                if (isRoot) this.rootAgentConversationId = conversation.id;
                this.activeAgentProvider = agentEvent.provider;
                const update = { continued, conversation, kind: 'agentStarted', provider: agentEvent.provider };
                this.publish(action, phase, agentEvent.status, { type: 'update', update });
                return;
            }
            if (agentEvent.type === 'closed') {
                if (typeof agentEvent.conversation.path === 'string' && agentEvent.conversation.path.length > 0) {
                    this.activeConversationReference = agentEvent.conversation.path;
                }
                const update = {
                    conversation: agentEvent.conversation,
                    kind: 'agentClosed',
                    persisted: agentEvent.persisted,
                };
                this.publish(action, phase, agentEvent.status, { type: 'update', update });
                return;
            }
            if (agentEvent.type === 'state') {
                if (agentEvent.status === 'failed') this.failCompactRequests('Agent failed before compaction completed');
                this.publish(action, phase, agentEvent.status, {
                    interactionReady: true,
                    ...(agentEvent.timer ? { timer: agentEvent.timer } : {}),
                    type: 'agentState',
                });
                if (agentEvent.status === 'waitingForInput') void this.dispatchStreamingPrompt().catch(() => undefined);
                return;
            }
            if (agentEvent.type === 'question') {
                this.activeAgentQuestionRequestId = agentEvent.requestId;
                const update = {
                    kind: 'agentQuestion',
                    questions: agentEvent.questions,
                    requestId: agentEvent.requestId,
                };
                this.publish(action, phase, agentEvent.status, { type: 'update', update });
                return;
            }
            if (agentEvent.type === 'userMessage') {
                const update = { kind: 'agentUserMessage', userMessage: agentEvent.userMessage };
                this.publish(action, phase, agentEvent.status, { type: 'update', update });
                return;
            }
            if (agentEvent.type === 'questionAnswered') {
                let questionCleared = false;
                if (this.activeAgentQuestionRequestId === agentEvent.requestId) {
                    this.activeAgentQuestionRequestId = null;
                    questionCleared = true;
                }
                const update = {
                    kind: 'agentQuestionAnswer',
                    requestId: agentEvent.requestId,
                    userMessage: agentEvent.userMessage,
                };
                this.publish(action, phase, agentEvent.status, { type: 'update', update });
                if (questionCleared) void this.dispatchStreamingPrompt().catch(() => undefined);
                return;
            }
            if (agentEvent.type === 'questionDismissed') {
                if (this.activeAgentQuestionRequestId === agentEvent.requestId) this.activeAgentQuestionRequestId = null;
                const update = {
                    event: agentEvent.event,
                    kind: 'agentQuestionDismissed',
                    requestId: agentEvent.requestId,
                };
                this.publish(action, phase, agentEvent.status, { type: 'update', update });
                void this.dispatchStreamingPrompt().catch(() => undefined);
                return;
            }
            if (agentEvent.type === 'approval') {
                const update = { approval: agentEvent.approval, kind: 'agentApproval' };
                this.publish(action, phase, agentEvent.status, { type: 'update', update });
                return;
            }
            if (agentEvent.type === 'approvalSubmitted') {
                const update = { kind: 'agentApprovalSubmitted', requestId: agentEvent.requestId };
                this.publish(action, phase, agentEvent.status, { type: 'update', update });
                return;
            }
            if (agentEvent.type === 'approvalResolved') {
                const update = { kind: 'agentApprovalResolved', requestId: agentEvent.requestId };
                this.publish(action, phase, agentEvent.status, { type: 'update', update });
                void this.dispatchStreamingPrompt().catch(() => undefined);
                return;
            }
            if (agentEvent.type === 'agentEvent') {
                const update = { entryIndex: agentEvent.entryIndex, event: agentEvent.event, kind: 'agentEvent' };
                this.publish(action, phase, agentEvent.status, {
                    ...(agentEvent.timer ? { timer: agentEvent.timer } : {}),
                    type: 'update',
                    update,
                });
                return;
            }
            if (agentEvent.type === 'usage') {
                const update = {
                    ...(agentEvent.contextWindowUsage !== undefined
                        ? { contextWindowUsage: agentEvent.contextWindowUsage }
                        : {}),
                    kind: 'agentUsage',
                    usage: agentEvent.usage,
                };
                this.publish(action, phase, agentEvent.status, { type: 'update', update });
                return;
            }
            if (agentEvent.type === 'taskList') {
                const update = { kind: 'agentTaskList', taskList: agentEvent.taskList };
                this.publish(action, phase, agentEvent.status, { type: 'update', update });
                return;
            }

            const update = agentEvent.type === 'output'
                ? {
                    content: agentEvent.content,
                    entryIndex: agentEvent.entryIndex,
                    kind: 'agentOutput',
                    messageId: agentEvent.messageId,
                    ...(agentEvent.previousContent !== undefined ? { previousContent: agentEvent.previousContent } : {}),
                    ...(agentEvent.replace !== undefined ? { replace: agentEvent.replace } : {}),
                    sequence: agentEvent.sequence,
                }
                : { content: agentEvent.content, kind: 'error' };
            this.publish(action, phase, agentEvent.status, { type: 'update', update });
        };
        const runInput = isRoot ? runInputOverride ?? this.runInput : { extraPrompt: '' };
        const diagramFile = action.output?.kind === 'diagram' && this.diagramPath
            ? resolveDiagramFile(project, this.diagramsFolder, this.diagramPath)
            : null;

        const input = {
            compactOnly: compactOnlyOverride,
            action,
            actionsFolder: this.actionsFolder,
            activeCardsFolder: this.activeCardsFolder,
            activityOrigin: this.activityOrigin,
            context: this.context,
            conversationReservation: isRoot ? conversationReservationOverride : null,
            diagramFile,
            diagramFooter: this.diagramFooter,
            runId: this.runId,
            ...(forEachRecord !== undefined ? { forEachRecord } : {}),
            onActiveRunChange,
            ...(isRoot ? { onConversationSaved: this.markConversationStartupComplete.bind(this) } : {}),
            onEvent,
            project,
            projectFolder: this.projectFolder,
            primaryProject: this.project,
            releasesFolder: this.releasesFolder,
            runInput,
            signal: this.controller.signal,
            version: this.version,
        };
        const watcher = !compactOnlyOverride && action.autoFinish?.when === 'diagram-created'
            ? this.diagramOutputWatcherFactory({
                diagramFile,
                handleError: (error) => this.handleDiagramWatcherFailure(error),
                handleReady: () => this.requestAutoFinish(),
                projectRoot: project.rootPath,
            })
            : null;
        try {
            if (watcher) await watcher.start();
            this.throwDiagramWatcherFailure();
            this.dispatchContinuationPrompt(isRoot, runInput);
            let result = await this.agentExecutor.execute(input);
            if (typeof result.reference === 'string' && result.reference.length > 0) {
                this.activeConversationReference = result.reference;
            }
            this.throwDiagramWatcherFailure();
            const changedPaths = new Set(result.changedPaths ?? []);
            let stderr = result.stderr ?? '';
            let stdout = result.stdout ?? '';
            let queuedPrompt = result.exitCode === 0
                ? await this.claimNextQueuedPromptOrCloseQueue()
                : null;
            while (result.exitCode === 0 && queuedPrompt) {
                result = await this.agentExecutor.execute({
                    ...input,
                    runInput: {
                        ...runInput,
                        continueFrom: result.reference,
                        prompt: queuedPrompt.content,
                        submissionId: queuedPrompt.id,
                    },
                });
                if (typeof result.reference === 'string' && result.reference.length > 0) {
                    this.activeConversationReference = result.reference;
                }
                this.throwDiagramWatcherFailure();
                for (const changedPath of result.changedPaths ?? []) changedPaths.add(changedPath);
                stderr += result.stderr ?? '';
                stdout += result.stdout ?? '';
                queuedPrompt = result.exitCode === 0 ? await this.claimNextQueuedPromptOrCloseQueue() : null;
            }

            return { ...result, changedPaths: [...changedPaths], stderr, stdout };
        } finally {
            if (watcher) await watcher.close();
        }
    }

    /** Publishes the successor's first prompt as dispatched when its agent turn starts with it. */
    dispatchContinuationPrompt(isRoot, runInput) {
        const entry = this.continuationPrompt;
        if (!isRoot || !entry || runInput.submissionId !== entry.id) return;
        this.continuationPrompt = null;
        this.publishPromptQueueUpdate('agentPromptDispatched', { promptId: entry.id, revision: entry.revision });
    }

    handleDiagramWatcherFailure(error) {
        this.diagramWatcherFailure = error instanceof Error ? error : new Error('Diagram output watcher failed');
        if (this.activeAgentRunId) this.agentRunnerService.stop(this.activeAgentRunId);
    }

    throwDiagramWatcherFailure() {
        if (this.diagramWatcherFailure) throw this.diagramWatcherFailure;
    }

    resolveActiveAgentPrompt(content) {
        if (!this.activeAgentProject) throw new Error(`Action run has no active agent project: ${this.runId}`);

        return resolvePopupPrompt(
            content,
            this.context,
            this.activeAgentProject,
            this.project,
            this.projectFolder,
            this.releasesFolder,
            this.actionsFolder,
            this.activeCardsFolder,
            this.diagramPath ? resolveDiagramFile(this.activeAgentProject, this.diagramsFolder, this.diagramPath) : null,
            this.version,
        );
    }

    publish(action, phase, status, details) {
        const event = {
            actionId: action.id,
            actionType: action.type,
            autoFinish: action.autoFinish ?? null,
            context: this.context,
            runId: this.runId,
            interactionReady: details.interactionReady ?? false,
            phase,
            output: action.output ?? null,
            rootActionId: this.rootAction.id,
            status,
            streaming: action.type === 'agent' && action.streaming,
            ...details,
            sequence: this.nextEventSequence,
        };
        this.nextEventSequence += 1;
        this.publisher(event);
    }

    throwIfCancelled() {
        if (this.controller.signal.aborted) throw new ActionCancellationError('Action cancelled');
    }
}

module.exports = { ActionRun };
