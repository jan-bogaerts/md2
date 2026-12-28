const { normalizeFolderPath } = require('../../../../shared/project_config_defaults.mjs');
const { parseSequenceAgentSelection } = require('../../../../shared/action_schedules.mjs');
const { CUSTOM_PROMPT_ACTION_ID } = require('../../../../shared/action_definitions.mjs');
const { initialAgentAccountId, resolveAgentAccount, resolveAgentAccounts } = require('../../../../shared/agent_accounts.mjs');
const { agentProvidersWith } = require('../agent/providers/agent_provider_registry');
const {
    activeSchedules,
    appendActionSchedule,
    cancelPendingActionSchedule,
    deleteScheduleRecord,
    failActionSchedule,
    findPendingSchedule,
    findRunningScheduleForConversation,
    replaceScheduleRecord,
    updateActionScheduleStatus,
} = require('../schedule/schedule_store');
const { cancelScheduleTimer, clearScheduleTimers, reconcileScheduleTimers } = require('../schedule/schedule_timers');
const { accountResetObservations, trackerKey } = require('../schedule/schedule_account_snapshots');
const { resolveScheduledCardContext } = require('../schedule/scheduled_card_context');
const { SequenceWorktreeExecution } = require('../schedule/sequence_worktree_execution');
const { ScheduledCardSequenceEngine } = require('../schedule/scheduled_card_sequence_engine');
const { allocateActionRunId, allocateConversationId } = require('./action_runner_service');

const RESUMABLE_CONVERSATION_STATUSES = new Set(['running', 'waitingForInput']);

function createScheduleId() {
    return `schedule-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createScheduleExecutionControl() {
    let resolveStartedPromise;
    let startedResolved = false;
    const started = new Promise((resolve) => {
        resolveStartedPromise = resolve;
    });

    return {
        cancelRequested: false,
        resolveStarted: (runId) => {
            if (startedResolved) return;
            startedResolved = true;
            resolveStartedPromise(runId);
        },
        started,
    };
}

function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}

function scheduleStatusFromResult(status) {
    if (status === 'completed') return 'completed';
    if (status === 'cancelled') return 'cancelled';

    return 'failed';
}

function validateFutureTimestamp(timestamp, fieldName, now) {
    if (typeof timestamp !== 'string' || timestamp.length === 0) throw new Error(`Missing action schedule ${fieldName}`);
    const fireAt = Date.parse(timestamp);
    if (Number.isNaN(fireAt)) throw new Error(`Invalid action schedule ${fieldName}: ${timestamp}`);
    if (fireAt <= now) throw new Error(`Action schedule ${fieldName} must be in the future`);
}

function validateRegistrationRequest(request, now) {
    if (!request || typeof request !== 'object') throw new Error('Missing action schedule registration request');
    if (typeof request.actionId !== 'string' || request.actionId.length === 0) throw new Error('Missing action schedule actionId');
    if (request.accountId !== undefined && (typeof request.accountId !== 'string' || request.accountId.length === 0)) {
        throw new Error('Invalid action schedule accountId');
    }
    if (!request.context || typeof request.context !== 'object') throw new Error('Missing action schedule context');
    if (!request.trigger || typeof request.trigger !== 'object') throw new Error('Missing action schedule trigger');
    if (request.conversationId !== undefined
        && (typeof request.conversationId !== 'string' || request.conversationId.length === 0)) {
        throw new Error('Invalid action schedule conversationId');
    }
    if (request.prompt !== undefined && typeof request.prompt !== 'string') throw new Error('Invalid action schedule prompt');
    if (request.actionId === CUSTOM_PROMPT_ACTION_ID && (request.prompt === undefined || request.prompt.trim().length === 0)) {
        throw new Error('Custom prompt schedule requires a non-empty prompt');
    }
    if (request.trigger.type === 'at') {
        validateFutureTimestamp(request.trigger.timestamp, 'timestamp', now);
        return request;
    }
    if (request.trigger.type === 'account-reset') {
        if (request.trigger.accountId !== undefined
            && (typeof request.trigger.accountId !== 'string' || request.trigger.accountId.length === 0)) {
            throw new Error('Invalid action schedule trigger accountId');
        }
        validateFutureTimestamp(request.trigger.expectedResetAt, 'expectedResetAt', now);
        return request;
    }
    if (request.trigger.type === 'card-state') return request;

    throw new Error(`Unsupported action schedule trigger: ${request.trigger.type}`);
}

function validateSequenceRegistrationRequest(request) {
    if (!request || typeof request !== 'object') throw new Error('Missing sequence schedule registration request');
    if (typeof request.actionId !== 'string' || request.actionId.length === 0) throw new Error('Missing sequence schedule actionId');
    if (!Array.isArray(request.cardInternalIds) || request.cardInternalIds.length === 0) {
        throw new Error('Missing sequence schedule cardInternalIds');
    }
    if (typeof request.readyState !== 'string' || request.readyState.length === 0) {
        throw new Error('Missing sequence schedule readyState');
    }
    if (!request.trigger || typeof request.trigger !== 'object') throw new Error('Missing sequence schedule trigger');
    if (request.worktreeBranch !== undefined && (typeof request.worktreeBranch !== 'string' || !request.worktreeBranch)) {
        throw new Error('Missing sequence worktree branch');
    }

    return request;
}

function requireProject(project) {
    if (!project || typeof project.rootPath !== 'string' || project.rootPath.length === 0) throw new Error('Missing scheduler project');

    return project;
}

class ActionSchedulerService {
    constructor(dependencies) {
        this.actionRunnerService = dependencies?.actionRunnerService;
        this.confirmCardStateScheduleContinuation = dependencies?.confirmCardStateScheduleContinuation ?? null;
        this.errorReporter = dependencies?.errorReporter ?? (() => undefined);
        this.clearTimeout = dependencies?.clearTimeout ?? clearTimeout;
        this.localGitService = dependencies?.localGitService;
        this.agentAccountsProvider = dependencies?.agentAccountsProvider ?? (() => undefined);
        this.selectedAgentAccountId = dependencies?.selectedAgentAccountId ?? initialAgentAccountId;
        this.worktreeService = dependencies?.worktreeService;
        this.now = dependencies?.now ?? Date.now;
        this.setTimeout = dependencies?.setTimeout ?? setTimeout;
        this.project = null;
        this.actionsFolder = null;
        this.activeCardsFolder = null;
        this.projectFolder = null;
        this.cardTypes = [];
        this.configuredStates = [];
        this.accountResetObservations = new Map();
        this.cardObservationsByScheduleId = new Map();
        this.projectGeneration = 0;
        this.conversationIdsByRunId = new Map();
        this.runIdsByScheduleId = new Map();
        this.scheduleCompletionsByScheduleId = new Map();
        this.scheduleExecutionControls = new Map();
        this.scheduleMutation = Promise.resolve();
        this.sequenceEngine = null;
        this.runningScheduleIds = new Set();
        this.timers = new Map();
        this.accountUsageUnsubscribers = [];
        for (const { id, usage } of agentProvidersWith('accountUsage')) {
            this.subscribeToAccountUsage(id, dependencies?.[usage.runtimeServiceName]);
        }
        this.actionRunUnsubscriber = this.subscribeToActionRuns();
    }

    // The caller resolves the project config and starts the action runner; the scheduler's only
    // project-derived input is the actions folder holding its own schedules file.
    async startProject(project, paths, projectConfig) {
        if (!paths || typeof paths.actionsFolder !== 'string' || paths.actionsFolder.length === 0) {
            throw new Error('Missing scheduler actionsFolder');
        }
        if (typeof paths.activeCardsFolder !== 'string' || paths.activeCardsFolder.length === 0) {
            throw new Error('Missing scheduler activeCardsFolder');
        }
        if (!Array.isArray(projectConfig?.states)) throw new Error('Missing scheduler project states');
        if (!Array.isArray(projectConfig.cardTypes)) throw new Error('Missing scheduler project card types');
        this.clearProjectState();
        this.project = requireProject(project);
        this.actionsFolder = paths.actionsFolder;
        this.activeCardsFolder = paths.activeCardsFolder;
        this.projectFolder = paths.projectFolder;
        this.cardTypes = projectConfig.cardTypes;
        this.configuredStates = projectConfig.states.map(({ state }) => state);
        const generation = this.projectGeneration;
        const executionContext = {
            actionsFolder: this.actionsFolder,
            activeCardsFolder: this.activeCardsFolder,
            cardTypes: this.cardTypes,
            generation,
            project: this.project,
            projectFolder: this.projectFolder,
        };
        const worktreeExecution = new SequenceWorktreeExecution({
            project: this.project,
            projectFolder: paths.projectFolder,
            activeCardsFolder: this.activeCardsFolder,
            worktreeService: this.worktreeService,
            localGitService: this.localGitService,
            saveSequence: (sequence) => this.saveSequence(sequence, executionContext),
            onStateChange: (cardInternalId, state, checkoutPath) => (
                this.handleSequenceCheckoutState(cardInternalId, state, checkoutPath, generation)
            ),
            onError: (scheduleId, error) => this.sequenceEngine.failExternal(scheduleId, error),
            isCancelled: (scheduleId) => (
                generation !== this.projectGeneration || this.sequenceEngine.cancelledSchedules.has(scheduleId)
            ),
        });
        this.sequenceEngine = new ScheduledCardSequenceEngine({
            worktreeExecution,
            reportError: (error) => this.reportError(error),
            actionRunnerService: this.actionRunnerService,
            allocateConversationId,
            allocateRunId: allocateActionRunId,
            conversationResumeFailure: (cardInternalId, conversationId) => (
                this.conversationResumeFailure(cardInternalId, conversationId, executionContext)
            ),
            isCurrent: () => generation === this.projectGeneration,
            loadSchedules: () => this.loadSchedules(executionContext),
            resolveCardContext: (cardInternalId, sequence) => this.resolveSequenceCardContext(cardInternalId, sequence, executionContext),
            resolvePrimaryCardContext: (cardInternalId) => this.resolveCardContext(cardInternalId, executionContext),
            saveSequence: (sequence) => this.saveSequence(sequence, executionContext),
            states: this.configuredStates,
        });
        await this.reconcile({ startup: true });
    }

    stop() {
        this.clearProjectState();
        for (const unsubscribe of this.accountUsageUnsubscribers) unsubscribe();
        this.accountUsageUnsubscribers = [];
        this.actionRunUnsubscriber?.();
        this.actionRunUnsubscriber = null;
        this.runningScheduleIds.clear();
        this.conversationIdsByRunId.clear();
        this.runIdsByScheduleId.clear();
        this.scheduleCompletionsByScheduleId.clear();
        this.scheduleExecutionControls.clear();
        this.project = null;
        this.actionsFolder = null;
        this.activeCardsFolder = null;
        this.projectFolder = null;
        this.cardTypes = [];
        this.configuredStates = [];
        this.sequenceEngine = null;
    }

    clearProjectState() {
        this.sequenceEngine?.worktreeExecution?.stop();
        this.projectGeneration += 1;
        clearScheduleTimers(this.timers, this.clearTimeout);
        this.accountResetObservations.clear();
        this.cardObservationsByScheduleId.clear();
    }

    subscribeToAccountUsage(agent, runtimeService) {
        if (!runtimeService) return;
        const unsubscribe = runtimeService.subscribe((snapshot) => {
            void this.handleAccountUsageChange(agent, snapshot).catch((error) => this.errorReporter(error));
        });
        this.accountUsageUnsubscribers.push(unsubscribe);
    }

    subscribeToActionRuns() {
        if (!this.actionRunnerService) return null;

        return this.actionRunnerService.subscribe((event) => this.handleActionRunEvent(event));
    }

    handleActionRunEvent(event) {
        if (event.type === 'update' && event.update.kind === 'agentStarted') this.handleAgentStarted(event.runId, event.update.conversation.id);
        if (event.type === 'run' && event.status !== 'running') this.handleRunFinished(event);
    }

    /**
     * Remembers the root conversation of each run. A continued conversation starts a new action run; a schedule
     * waiting on that conversation adopts it.
     */
    handleAgentStarted(runId, conversationId) {
        if (this.actionsFolder === null) return;
        if (!this.conversationIdsByRunId.has(runId)) this.conversationIdsByRunId.set(runId, conversationId);
        void this.adoptConversationRun(conversationId, runId).catch((error) => this.reportError(error));
    }

    /** A run that finished on the conversation a sequence waits on without observing it ends that sequence step. */
    handleRunFinished(event) {
        const conversationId = this.conversationIdsByRunId.get(event.runId);
        this.conversationIdsByRunId.delete(event.runId);
        if (!conversationId || this.actionsFolder === null) return;
        const result = { failure: event.message ?? null, status: event.status };
        void this.finishWaitingSequenceStep(conversationId, result).catch((error) => this.reportError(error));
    }

    async finishWaitingSequenceStep(conversationId, result) {
        const generation = this.projectGeneration;
        const schedules = await this.loadSchedules();
        if (generation !== this.projectGeneration) return;
        const schedule = findRunningScheduleForConversation(schedules, conversationId);
        if (schedule?.kind !== 'sequence') return;
        await this.sequenceEngine.finishConversationStep(schedule.id, conversationId, result);
    }

    async adoptConversationRun(conversationId, runId) {
        const generation = this.projectGeneration;
        const schedules = await this.loadSchedules();
        if (generation !== this.projectGeneration) return;
        const schedule = findRunningScheduleForConversation(schedules, conversationId);
        if (!schedule) return;
        if (schedule.kind === 'sequence') {
            await this.sequenceEngine.adoptRun(schedule.id, conversationId, runId);
            return;
        }
        await this.adoptActionScheduleRun(schedule.id, runId, generation);
    }

    async adoptActionScheduleRun(scheduleId, runId, generation) {
        const scheduleKey = this.scheduleKey(scheduleId, generation);
        if (this.runIdsByScheduleId.has(scheduleKey)) return;
        this.runIdsByScheduleId.set(scheduleKey, runId);
        try {
            const result = await this.actionRunnerService.wait(runId);
            if (generation !== this.projectGeneration) return;
            await this.updateScheduleStatus(scheduleId, scheduleStatusFromResult(result.status));
        } finally {
            this.runIdsByScheduleId.delete(scheduleKey);
        }
    }

    /** Ends the step of a schedule waiting on a conversation the user closed as completed or cancelled. */
    async handleConversationClosed(conversationId, status) {
        if (this.actionsFolder === null) return;
        const generation = this.projectGeneration;
        const schedules = await this.loadSchedules();
        if (generation !== this.projectGeneration) return;
        const schedule = findRunningScheduleForConversation(schedules, conversationId);
        if (!schedule) return;
        if (schedule.kind === 'sequence') {
            const result = { failure: null, status };
            await this.sequenceEngine.finishConversationStep(schedule.id, conversationId, result);
            return;
        }
        if (this.runIdsByScheduleId.has(this.scheduleKey(schedule.id, generation))) return;
        await this.updateScheduleStatus(schedule.id, status);
    }

    /**
     * Returns null when the persisted conversation can still be continued by the user, otherwise a failure text
     * naming the conversation.
     */
    async conversationResumeFailure(cardInternalId, conversationId, executionContext = null) {
        const project = executionContext?.project ?? this.requireCurrentProject();
        const projectFolder = executionContext?.projectFolder ?? this.projectFolder;
        const origin = cardInternalId ? { cardInternalId, kind: 'card' } : { kind: 'project' };
        let conversation;
        try {
            const reference = this.localGitService.activityConversationReference(projectFolder, origin, conversationId);
            conversation = await this.localGitService.loadAgentConversation(project, reference);
        } catch (error) {
            return `conversation ${conversationId} could not be loaded: ${errorMessage(error)}`;
        }
        if (RESUMABLE_CONVERSATION_STATUSES.has(conversation.status)) return null;

        return `conversation ${conversationId} is ${conversation.status}`;
    }

    /** Loads and validates one action schedule's persisted continuation before its unattended run starts. */
    async actionScheduleContinuation(schedule, executionContext = null) {
        if (!schedule.conversationId) return null;
        const project = executionContext?.project ?? this.requireCurrentProject();
        const projectFolder = executionContext?.projectFolder ?? this.projectFolder;
        const expectedCardInternalId = schedule.context.cardInternalId ?? null;
        const origin = expectedCardInternalId ? { cardInternalId: expectedCardInternalId, kind: 'card' } : { kind: 'project' };
        const reference = this.localGitService.activityConversationReference(projectFolder, origin, schedule.conversationId);
        let conversation;
        try {
            conversation = await this.localGitService.loadAgentConversation(project, reference);
        } catch (error) {
            throw new Error(`conversation ${schedule.conversationId} could not be loaded: ${errorMessage(error)}`);
        }
        if (conversation.id !== schedule.conversationId) {
            throw new Error(`conversation ${schedule.conversationId} loaded conversation ${conversation.id}`);
        }
        if (conversation.actionId !== schedule.actionId) {
            throw new Error(`conversation ${schedule.conversationId} belongs to action ${conversation.actionId}, not ${schedule.actionId}`);
        }
        if ((conversation.cardInternalId ?? null) !== expectedCardInternalId) {
            throw new Error(`conversation ${schedule.conversationId} belongs to card ${conversation.cardInternalId ?? 'project'}, not ${expectedCardInternalId ?? 'project'}`);
        }
        if (!RESUMABLE_CONVERSATION_STATUSES.has(conversation.status)) {
            throw new Error(`conversation ${schedule.conversationId} is ${conversation.status}`);
        }

        return reference;
    }

    async registerActionSchedule(request) {
        const registration = validateRegistrationRequest(request, this.now());
        const schedule = {
            ...(registration.accountId === undefined ? {} : { accountId: registration.accountId }),
            actionId: registration.actionId,
            ...(registration.conversationId === undefined ? {} : { conversationId: registration.conversationId }),
            context: registration.context,
            createdAt: new Date(this.now()).toISOString(),
            failure: null,
            id: createScheduleId(),
            kind: 'action',
            ...(registration.prompt === undefined ? {} : { prompt: registration.prompt }),
            status: 'pending',
            trigger: registration.trigger,
        };
        await this.mutateSchedules(null, (schedules) => appendActionSchedule(schedules, schedule));
        await this.reconcile();

        return schedule;
    }

    /**
     * Persists a pending sequence and returns it without awaiting activation; action, agent, card, and worktree
     * resolution happen when the sequence executes, and their failures fail the persisted sequence.
     */
    async registerSequenceSchedule(request) {
        const registration = validateSequenceRegistrationRequest(request);
        const agentSelection = registration.agentSelection === undefined ? null : parseSequenceAgentSelection(registration.agentSelection);
        const schedule = {
            ...(agentSelection ? { agentSelection } : {}),
            ...(registration.worktreeBranch ? { worktreeBranch: registration.worktreeBranch } : {}),
            actionCompleted: false,
            actionId: registration.actionId,
            cardInternalIds: registration.cardInternalIds,
            createdAt: new Date(this.now()).toISOString(),
            currentIndex: 0,
            currentRunId: null,
            failure: null,
            id: createScheduleId(),
            kind: 'sequence',
            readyState: registration.readyState,
            readyStateMet: false,
            status: 'pending',
            trigger: registration.trigger,
        };
        await this.mutateSchedules(null, (schedules) => appendActionSchedule(schedules, schedule));
        const activation = schedule.trigger.type === 'now' ? this.fireSchedule(schedule.id) : this.reconcile();
        void activation.catch((error) => this.reportError(error));

        return schedule;
    }

    async listActiveSchedules() {
        return activeSchedules(await this.loadSchedules());
    }

    async deleteSchedule(scheduleId) {
        if (typeof scheduleId !== 'string' || scheduleId.length === 0) throw new Error('Missing schedule id');
        const schedules = await this.loadSchedules();
        if (!schedules.some(({ id }) => id === scheduleId)) throw new Error(`Schedule not found: ${scheduleId}`);

        cancelScheduleTimer(this.timers, scheduleId, this.clearTimeout);
        const sequence = schedules.find((schedule) => schedule.id === scheduleId && schedule.kind === 'sequence');
        if (sequence) await this.sequenceEngine.cancel(scheduleId);
        const scheduleKey = this.scheduleKey(scheduleId);
        await this.cancelRunningActionSchedule(scheduleKey);
        const completion = this.scheduleCompletionsByScheduleId.get(scheduleKey);
        if (completion) await completion;

        const nextSchedules = await this.mutateSchedules(null, (currentSchedules) => (
            deleteScheduleRecord(currentSchedules, scheduleId)
        ));
        await this.reconcile();

        return nextSchedules;
    }

    async cancelActionSchedule(scheduleId) {
        if (typeof scheduleId !== 'string' || scheduleId.length === 0) throw new Error('Missing action schedule id');

        const scheduleKey = this.scheduleKey(scheduleId);
        const cancelledRunningSchedule = await this.cancelRunningActionSchedule(scheduleKey);
        if (cancelledRunningSchedule) {
            return this.loadSchedules();
        }

        cancelScheduleTimer(this.timers, scheduleId, this.clearTimeout);

        const schedules = await this.mutateSchedules(null, (currentSchedules) => (
            cancelPendingActionSchedule(currentSchedules, scheduleId)
        ));
        await this.reconcile();

        return schedules;
    }

    async handleProjectChange(event) {
        // The bridge registers the project watcher independently of activation, so an event can
        // arrive before startProject; there is nothing to reconcile until then.
        if (this.actionsFolder === null) return;

        const normalizedActionsFolder = normalizeFolderPath(this.actionsFolder);
        if (!event || event.path !== `${normalizedActionsFolder}/.md2-schedules.json`) return;

        try {
            await this.reconcile();
        } catch {
            // Reconcile reports the failure. The project watcher must remain active for a later repair.
        }
    }

    async handleCardStateChange(cardInternalId, state) {
        if (typeof cardInternalId !== 'string' || cardInternalId.length === 0) throw new Error('Missing card-state cardInternalId');
        if (typeof state !== 'string' || state.length === 0) throw new Error('Missing card-state state');
        if (this.actionsFolder === null) return;
        const generation = this.projectGeneration;
        const schedules = await this.loadSchedules();
        if (generation !== this.projectGeneration) return;
        this.reconcileCardObservations(schedules);

        for (const schedule of schedules) {
            if (schedule.status !== 'pending' || schedule.trigger.type !== 'card-state') continue;
            if (schedule.trigger.cardInternalId !== cardInternalId) continue;
            const observation = this.cardObservationsByScheduleId.get(schedule.id);
            const enteredTargetState = observation.state !== schedule.trigger.targetState
                && state === schedule.trigger.targetState;
            observation.state = state;
            if (enteredTargetState) await this.fireSchedule(schedule.id, generation);
        }
        if (generation === this.projectGeneration) await this.sequenceEngine.handleCardStateChange(cardInternalId, state);
    }

    async handleAccountUsageChange(agent, snapshot) {
        const observations = accountResetObservations(agent, snapshot);
        if (this.actionsFolder === null) return;
        const generation = this.projectGeneration;
        for (const observation of observations) {
            this.accountResetObservations.set(
                trackerKey(observation.agent, observation.accountId, observation.limitId, observation.windowId),
                observation.resetsAt,
            );
        }
        const schedules = await this.loadSchedules();
        if (generation !== this.projectGeneration) return;

        for (const schedule of schedules) {
            if (schedule.status !== 'pending' || schedule.trigger.type !== 'account-reset') continue;
            const { agent: triggerAgent, expectedResetAt, limitId, windowId } = schedule.trigger;
            const triggerAccountId = this.resolveTriggerAccountId(triggerAgent, schedule.trigger.accountId);
            const hasMatchingObservation = observations.some((observation) => (
                observation.agent === triggerAgent
                && observation.accountId === triggerAccountId
                && observation.limitId === limitId
                && observation.windowId === windowId
            ));
            if (!hasMatchingObservation || this.now() < Date.parse(expectedResetAt)) continue;
            await this.fireSchedule(schedule.id, generation);
        }
    }

    resolveTriggerAccountId(agent, accountId) {
        if (accountId === undefined) return initialAgentAccountId(agent);
        const accounts = resolveAgentAccounts(this.agentAccountsProvider(), 'desktop config');
        const account = resolveAgentAccount(accounts, agent, accountId, this.selectedAgentAccountId(agent));

        return account.id;
    }

    async reconcile(options = {}) {
        let schedules;
        try {
            schedules = await this.loadSchedules();
        } catch (error) {
            this.reportError(error);
            throw error;
        }
        if (options.startup) schedules = await this.reconcileInterruptedActionSchedules(schedules);
        const startupCardStates = options.startup
            ? await this.reconcileStartupCardStateSchedules(schedules)
            : null;
        if (startupCardStates?.schedulesChanged) schedules = await this.loadSchedules();
        this.reconcileCardObservations(schedules, startupCardStates);
        const dependencies = this.createTimerDependencies(this.projectGeneration);

        await reconcileScheduleTimers(schedules, dependencies);
        for (const schedule of schedules) {
            if (schedule.kind !== 'sequence') continue;
            if (options.startup && schedule.status === 'failed') {
                try {
                    await this.sequenceEngine.recoverHistory(schedule.id);
                } catch (error) {
                    this.reportError(error);
                }
            }
            if (schedule.status === 'running') await this.sequenceEngine.activate(schedule.id);
            if (schedule.status === 'pending' && schedule.trigger.type === 'now') await this.fireSchedule(schedule.id);
        }
        for (const scheduleId of startupCardStates?.confirmedScheduleIds ?? []) {
            void this.fireSchedule(scheduleId).catch((error) => this.reportError(error));
        }
    }

    reconcileCardObservations(schedules, startupCardStates = null) {
        const pendingCardScheduleIds = new Set();
        for (const schedule of schedules) {
            if (schedule.status !== 'pending' || schedule.trigger.type !== 'card-state') continue;
            pendingCardScheduleIds.add(schedule.id);
            const current = this.cardObservationsByScheduleId.get(schedule.id);
            const sameTrigger = current
                && current.cardInternalId === schedule.trigger.cardInternalId
                && current.registrationState === schedule.trigger.registrationState
                && current.targetState === schedule.trigger.targetState;
            if (sameTrigger) continue;
            this.cardObservationsByScheduleId.set(schedule.id, {
                cardInternalId: schedule.trigger.cardInternalId,
                registrationState: schedule.trigger.registrationState,
                state: startupCardStates?.statesByScheduleId.get(schedule.id) ?? schedule.trigger.registrationState,
                targetState: schedule.trigger.targetState,
            });
        }
        for (const scheduleId of this.cardObservationsByScheduleId.keys()) {
            if (!pendingCardScheduleIds.has(scheduleId)) this.cardObservationsByScheduleId.delete(scheduleId);
        }
    }

    async reconcileInterruptedActionSchedules(schedules) {
        const interruptedSchedules = schedules.filter((schedule) => schedule.kind === 'action' && schedule.status === 'running');
        let schedulesChanged = false;
        for (const schedule of interruptedSchedules) {
            let failure = 'no conversation was recorded';
            if (schedule.conversationId) {
                try {
                    await this.actionScheduleContinuation(schedule);
                    failure = null;
                } catch (error) {
                    failure = errorMessage(error);
                }
            }
            if (!failure) continue;
            const error = new Error(`Action schedule ${schedule.id} could not recover its interrupted run (${failure}) and was marked failed`);
            this.reportError(error);
            await this.updateScheduleStatus(schedule.id, 'failed');
            schedulesChanged = true;
        }

        return schedulesChanged ? this.loadSchedules() : schedules;
    }

    async reconcileStartupCardStateSchedules(schedules) {
        const confirmedScheduleIds = [];
        let schedulesChanged = false;
        const statesByScheduleId = new Map();
        const pendingSchedules = schedules.filter((schedule) => (
            schedule.status === 'pending' && schedule.trigger.type === 'card-state'
        ));
        for (const schedule of pendingSchedules) {
            let context;
            try {
                context = await this.resolveCardContext(schedule.trigger.cardInternalId);
            } catch (error) {
                this.reportError(error);
                continue;
            }
            statesByScheduleId.set(schedule.id, context.state);
            const missedTargetTransition = context.state === schedule.trigger.targetState
                && schedule.trigger.registrationState !== schedule.trigger.targetState;
            if (!missedTargetTransition) continue;
            if (!this.confirmCardStateScheduleContinuation) {
                this.reportError(new Error(`Card-state schedule ${schedule.id} requires user confirmation before it can continue`));
                continue;
            }
            const shouldRun = await this.confirmCardStateScheduleContinuation(schedule, context.state);
            if (shouldRun) confirmedScheduleIds.push(schedule.id);
            else {
                await this.updateScheduleStatus(schedule.id, 'cancelled');
                schedulesChanged = true;
            }
        }

        return { confirmedScheduleIds, schedulesChanged, statesByScheduleId };
    }

    createTimerDependencies(generation) {
        return {
            clearTimeout: this.clearTimeout,
            failSchedule: (schedule, failure) => this.failSchedule(schedule, failure, generation),
            fireSchedule: (scheduleId) => this.fireSchedule(scheduleId, generation),
            now: this.now,
            setTimeout: this.setTimeout,
            timers: this.timers,
        };
    }

    async fireSchedule(scheduleId, generation = this.projectGeneration) {
        if (generation !== this.projectGeneration) return;
        const scheduleKey = this.scheduleKey(scheduleId, generation);
        if (this.runningScheduleIds.has(scheduleKey)) return this.scheduleCompletionsByScheduleId.get(scheduleKey);
        const executionContext = {
            actionsFolder: this.requireActionsFolder(),
            activeCardsFolder: this.activeCardsFolder,
            cardTypes: this.cardTypes,
            generation,
            project: this.requireCurrentProject(),
        };
        const executionControl = createScheduleExecutionControl();
        this.scheduleExecutionControls.set(scheduleKey, executionControl);

        const completion = this.executeSchedule(scheduleId, scheduleKey, executionContext, executionControl);
        this.scheduleCompletionsByScheduleId.set(scheduleKey, completion);

        try {
            await completion;
        } finally {
            this.scheduleCompletionsByScheduleId.delete(scheduleKey);
            this.scheduleExecutionControls.delete(scheduleKey);
        }
    }

    async executeSchedule(scheduleId, scheduleKey, executionContext, executionControl) {
        cancelScheduleTimer(this.timers, scheduleId, this.clearTimeout);
        this.runningScheduleIds.add(scheduleKey);

        try {
            const schedule = await this.findPendingSchedule(scheduleId, executionContext);
            if (!schedule || executionContext.generation !== this.projectGeneration) return;

            if (schedule.kind === 'sequence') {
                executionControl.resolveStarted(null);
                await this.sequenceEngine.activate(scheduleId);
                return;
            }

            if (executionControl.cancelRequested) {
                executionControl.resolveStarted(null);
                return;
            }
            let continueFrom = null;
            let submission = null;
            if (schedule.conversationId) {
                try {
                    submission = await this.actionRunnerService.submitConversationPrompt({
                        actionId: schedule.actionId,
                        cardInternalId: schedule.context.cardInternalId ?? null,
                        content: schedule.prompt,
                        conversationId: schedule.conversationId,
                        submissionId: schedule.id,
                    });
                    if (!submission) continueFrom = await this.actionScheduleContinuation(schedule, executionContext);
                } catch (error) {
                    const failure = errorMessage(error);
                    await this.mutateSchedules(executionContext, (schedules) => failActionSchedule(schedules, scheduleId, failure));
                    executionControl.resolveStarted(null);
                    return;
                }
            }
            let runId = submission ? null : allocateActionRunId();
            const conversationId = schedule.conversationId ?? allocateConversationId();
            if (runId) this.runIdsByScheduleId.set(scheduleKey, runId);
            const runningSchedule = { ...schedule, conversationId, status: 'running' };
            await this.mutateSchedules(executionContext, (schedules) => replaceScheduleRecord(schedules, runningSchedule));
            if (executionContext.generation !== this.projectGeneration) return;
            if (executionControl.cancelRequested && !submission) {
                await this.updateScheduleStatus(scheduleId, 'pending', executionContext);
                executionControl.resolveStarted(null);
                return;
            }
            if (submission) {
                runId = await submission.processingRunId;
                if (executionContext.generation !== this.projectGeneration) return;
                this.runIdsByScheduleId.set(scheduleKey, runId);
            } else {
                await this.startScheduledAction(runningSchedule, runId, executionContext, continueFrom);
            }
            executionControl.resolveStarted(runId);
            if (executionControl.cancelRequested) this.actionRunnerService.cancel(runId);
            const result = await this.actionRunnerService.wait(runId);
            const status = scheduleStatusFromResult(result.status);
            await this.updateScheduleStatus(scheduleId, status, executionContext);
        } catch (error) {
            executionControl.resolveStarted(null);
            const schedule = await this.findRunningSchedule(scheduleId, executionContext);
            if (schedule) {
                const failure = errorMessage(error);
                await this.mutateSchedules(executionContext, (schedules) => failActionSchedule(schedules, scheduleId, failure));
            }
        } finally {
            executionControl.resolveStarted(null);
            this.runIdsByScheduleId.delete(scheduleKey);
            this.runningScheduleIds.delete(scheduleKey);
        }
    }

    async findPendingSchedule(scheduleId, executionContext) {
        const schedules = await this.loadSchedules(executionContext);

        return findPendingSchedule(schedules, scheduleId);
    }

    async failSchedule(schedule, failure, generation) {
        if (generation !== this.projectGeneration) return;
        if (schedule.kind === 'sequence') {
            await this.saveSequence({ ...schedule, failure, status: 'failed' });
            return;
        }
        await this.updateScheduleStatus(schedule.id, 'failed');
    }

    async updateScheduleStatus(scheduleId, status, executionContext = null) {
        await this.mutateSchedules(executionContext, (schedules) => updateActionScheduleStatus(schedules, scheduleId, status));
    }

    async startScheduledAction(schedule, runId, executionContext, continueFrom) {
        const context = schedule.context.cardInternalId
            ? { ...await this.resolveCardContext(schedule.context.cardInternalId, executionContext), kind: schedule.context.kind }
            : schedule.context;
        const runInput = {
            ...(schedule.accountId === undefined ? {} : { accountId: schedule.accountId }),
            conversationId: schedule.conversationId,
            ...(continueFrom ? { continueFrom } : {}),
            ...(schedule.prompt === undefined ? {} : { prompt: schedule.prompt }),
        };
        const request = { actionId: schedule.actionId, context, runInput };
        await this.actionRunnerService.start(request, { interactive: false, runId });
    }

    async handleSequenceCheckoutState(cardInternalId, state, checkoutPath, generation) {
        if (generation !== this.projectGeneration) return;
        await this.sequenceEngine.handleCardStateChange(cardInternalId, state, checkoutPath);
        this.actionRunnerService.handleCardStateChange(cardInternalId, state, checkoutPath);
    }

    async resolveSequenceCardContext(cardInternalId, sequence = null, executionContext = null) {
        const primaryContext = await this.resolveCardContext(cardInternalId, executionContext);
        if (primaryContext.worktree !== undefined || primaryContext.worktreeError) throw new Error(`Sequence card already has a worktree assignment: ${cardInternalId}`);
        if (!sequence?.branchProgress) return primaryContext;
        const project = executionContext?.project ?? this.requireCurrentProject();
        const checkoutPath = sequence.branchProgress.checkoutPath;
        const checkoutProject = { ...project, rootPath: checkoutPath, id: checkoutPath, branch: sequence.branchProgress.expectedBranch };
        const activeCardsFolder = executionContext?.activeCardsFolder ?? this.activeCardsFolder;
        const { files } = await this.localGitService.loadProject(checkoutProject, activeCardsFolder);
        const cardTypes = executionContext?.cardTypes ?? this.cardTypes;
        const context = resolveScheduledCardContext(files, cardTypes, cardInternalId, []);
        if (context.worktree !== undefined || context.worktreeError) throw new Error(`Sequence checkout card already has a worktree assignment: ${cardInternalId}`);

        return this.sequenceEngine.worktreeExecution.context(sequence, context);
    }

    async resolveCardContext(cardInternalId, executionContext = null) {
        const project = executionContext?.project ?? this.requireCurrentProject();
        const activeCardsFolder = executionContext?.activeCardsFolder ?? this.activeCardsFolder;
        const cardTypes = executionContext?.cardTypes ?? this.cardTypes;
        if (!activeCardsFolder) throw new Error('Action scheduler has no activeCardsFolder');
        const { files } = await this.localGitService.loadProject(project, activeCardsFolder);

        const worktrees = this.worktreeService.getRecords(project);

        return resolveScheduledCardContext(files, cardTypes, cardInternalId, worktrees);
    }

    async saveSequence(sequence, executionContext = null) {
        const nextSchedules = await this.mutateSchedules(executionContext, (schedules) => (
            replaceScheduleRecord(schedules, sequence)
        ));

        return nextSchedules.find(({ id }) => id === sequence.id);
    }

    async cancelRunningActionSchedule(scheduleKey) {
        const executionControl = this.scheduleExecutionControls.get(scheduleKey);
        if (executionControl) executionControl.cancelRequested = true;
        const startedRunId = executionControl ? await executionControl.started : null;
        const runId = startedRunId ?? this.runIdsByScheduleId.get(scheduleKey);
        if (!runId) return false;
        try {
            this.actionRunnerService.cancel(runId);
        } catch (error) {
            if (!(error instanceof Error) || !error.message.startsWith('Unknown action run:')) throw error;
        }

        return true;
    }

    async findRunningSchedule(scheduleId, executionContext) {
        const schedules = await this.loadSchedules(executionContext);

        return schedules.find((schedule) => schedule.id === scheduleId && schedule.status === 'running') ?? null;
    }

    requireCurrentProject() {
        return requireProject(this.project);
    }

    requireActionsFolder() {
        if (!this.actionsFolder) throw new Error('Action scheduler has no project');

        return this.actionsFolder;
    }

    scheduleKey(scheduleId, generation = this.projectGeneration) {
        return `${generation}\u0000${scheduleId}`;
    }

    loadSchedules(executionContext = null) {
        const project = executionContext?.project ?? this.requireCurrentProject();
        const actionsFolder = executionContext?.actionsFolder ?? this.requireActionsFolder();

        return this.localGitService.loadActionSchedules(project, actionsFolder);
    }

    mutateSchedules(executionContext, mutation) {
        const project = executionContext?.project ?? this.requireCurrentProject();
        const actionsFolder = executionContext?.actionsFolder ?? this.requireActionsFolder();
        const operation = this.scheduleMutation.then(async () => {
            const schedules = await this.localGitService.loadActionSchedules(project, actionsFolder);
            const nextSchedules = mutation(schedules);
            await this.localGitService.saveActionSchedules(project, actionsFolder, nextSchedules);

            return nextSchedules;
        });
        this.scheduleMutation = operation.then(() => undefined, () => undefined);

        return operation;
    }

    reportError(error) {
        try {
            this.errorReporter(error);
        } catch {
            // Error reporting must not affect schedule reconciliation.
        }
    }

}

module.exports = { ActionSchedulerService };
