import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { ActionSchedulerService } = require('./action_scheduler_service');
const { ActionRunnerService } = require('./action_runner_service');
const { resolveProjectPaths } = require('../../project/project_paths');

const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
const context = { cardInternalId: 'card-022', file: 'design/F-022.md', kind: 'card', type: 'feature' };
const now = Date.parse('2026-07-06T10:00:00.000Z');
const MAX_TIMER_DELAY_MS = 2147483647;

function agentConfig(activeAgent = 'codex', model = 'gpt-5.5', agentProfiles = [], thinkingLevel = 'none') {
    return {
        agentProfiles,
        agentSelection: {
            activeAgent,
            permissionMode: 'ask-for-approval',
            settingsByAgent: { [activeAgent]: { model, thinkingLevel } },
        },
    };
}

function createDeferred() {
    let resolveDeferred = () => undefined;
    const promise = new Promise((resolve) => {
        resolveDeferred = resolve;
    });

    return { promise, resolve: resolveDeferred };
}

function summarizeRunEvents(runEvents) {
    return runEvents.map((event) => ({
        actionId: event.actionId,
        phase: event.phase,
        status: event.status,
        type: event.type,
    }));
}

function createAction(id = 'implement', overrides = {}) {
    return {
        content: JSON.stringify({
            command: 'echo done',
            description: `${id} description`,
            id,
            label: id,
            type: 'command',
            ...overrides,
        }),
        path: `actions/${id}.json`,
    };
}

function createAgentAction(id = 'implement', overrides = {}) {
    return {
        content: JSON.stringify({
            agent: 'codex',
            description: `${id} description`,
            id,
            label: id,
            model: 'gpt-5.5',
            prompt: `Run ${id}`,
            type: 'agent',
            ...overrides,
        }),
        path: `actions/${id}.json`,
    };
}

function successfulAgentResult(request) {
    return { command: request.command, exitCode: 0, prompt: request.prompt, stderr: '', stdout: 'done' };
}

function createSchedule(id, actionId, trigger) {
    return {
        actionId,
        context,
        createdAt: '2026-07-06T09:00:00.000Z',
        id,
        kind: 'action',
        status: 'pending',
        trigger,
    };
}

function createLocalGitService(
    initialSchedules,
    actionFiles = [createAction()],
    projectConfig = {
        actionsFolder: 'actions',
        cardTypes: [{ idPrefix: 'F', type: 'feature' }],
        states: [{ state: 'ready' }],
        workingFolder: 'feature_descriptions',
    },
) {
    let schedules = initialSchedules;
    const histories = [];

    return {
        appendActionActivity: vi.fn(async (_project, projectFolder, _origin, record) => {
            const request = { actionId: record.rootActionId, context, projectFolder };
            const entry = {
                ...record.details,
                commits: record.commits,
                completedAt: record.completedAt,
                ...(record.rootConversationId ? { rootConversationId: record.rootConversationId } : {}),
                startedAt: record.startedAt,
                status: record.status,
            };
            histories.push({ entry, request });

            return { relativePath: 'design/activity/card__card-022.json' };
        }),
        cancelActionSchedule: vi.fn(async (_project, _actionsFolder, scheduleId) => {
            schedules = schedules.map((schedule) => {
                if (schedule.id !== scheduleId) return schedule;

                return { ...schedule, status: 'cancelled' };
            });

            return schedules;
        }),
        histories,
        loadActionFile: vi.fn(async (_project, actionPath) => actionFiles.find(({ path }) => path === actionPath)),
        loadActionFiles: vi.fn(async () => actionFiles),
        loadActionSchedules: vi.fn(async () => schedules),
        loadFile: vi.fn(async () => ({ content: '# Card', path: context.file })),
        loadProject: vi.fn(async () => ({
            files: [{
                content: '---\nid: F_022\ninternalId: card-022\nstatus: ready\ntitle: Card 22\n---\n\n# Card',
                path: context.file,
            }],
        })),
        loadProjectConfig: vi.fn(async () => ({
            cardTypes: [{ idPrefix: 'F', type: 'feature' }],
            states: [{ state: 'ready' }],
            ...projectConfig,
        })),
        runCommand: vi.fn(async (_project, command) => ({ command, exitCode: 0, stderr: '', stdout: 'done' })),
        saveActionSchedules: vi.fn(async (_project, _actionsFolder, nextSchedules) => {
            schedules = nextSchedules;

            return schedules;
        }),
        setSchedules: (nextSchedules) => {
            schedules = nextSchedules;
        },
        schedules: () => schedules,
    };
}

function codexSnapshot(limitId, primaryResetsAt, secondaryResetsAt = null) {
    return {
        accountId: 'codex-initial',
        available: true,
        buckets: [{
            limitId,
            primary: { resetsAt: primaryResetsAt, usedPercent: 10, windowDurationMins: 300 },
            secondary: secondaryResetsAt === null
                ? null
                : { resetsAt: secondaryResetsAt, usedPercent: 20, windowDurationMins: 10080 },
        }],
        observedAt: now,
    };
}

function claudeSnapshot(fiveHourResetsAt, weeklyResetsAt) {
    return {
        accountId: 'claude-initial',
        available: true,
        observedAt: now,
        windows: [
            { id: 'five_hour', resetsAt: fiveHourResetsAt, usedPercent: 10 },
            { id: 'weekly', resetsAt: weeklyResetsAt, usedPercent: 20 },
        ],
    };
}

function createScheduler(localGitService, timerDependencies = {}) {
    const actionWorktreeRunService = timerDependencies.actionWorktreeRunService ?? {
        execute: vi.fn(async (primaryProject, _action, _context, runner) => ({
            ...await runner(primaryProject),
            branch: primaryProject.branch,
            repositoryRoot: primaryProject.rootPath,
        })),
        runWithCardLock: vi.fn(async (_primaryProject, _context, operation) => operation()),
    };
    const configuredAgentRunnerService = timerDependencies.agentRunnerService ?? { run: vi.fn() };
    const agentRunnerService = configuredAgentRunnerService.start ? configuredAgentRunnerService : {
        start: vi.fn(async (runProject, request, onEvent, onComplete) => {
            void configuredAgentRunnerService.run(runProject, request, onEvent).then((result) => onComplete(result.exitCode, {conversation: { id: 'agent-1' }, reference: 'design/activity/project.json#conversation=agent-1', stderr: result.stderr, stdout: result.stdout}));

            return { runId: 'agent-1' };
        }),
        stop: vi.fn(),
    };
    const agentConfigProvider = timerDependencies.agentConfigProvider ?? (() => agentConfig());
    const actionRunnerService = timerDependencies.actionRunnerService ?? new ActionRunnerService({
        actionWorktreeRunService,
        agentConfigProvider,
        agentRunnerService,
        commandRunner: (runProject, command) => localGitService.runCommand(runProject, command),
        localGitService,
    });

    return new ActionSchedulerService({
        worktreeService: { getRecords: vi.fn(() => []) },
        agentCommandProvider: () => 'agent-command',
        clearTimeout: vi.fn(),
        localGitService,
        now: () => now,
        setTimeout: vi.fn(() => 'timer'),
        ...timerDependencies,
        actionRunnerService,
        actionWorktreeRunService,
        agentConfigProvider,
        agentRunnerService,
    });
}

// Mirrors the bridge activation path: one config read, resolved paths, runner first, then scheduler.
async function startProject(scheduler, localGitService) {
    const config = await localGitService.loadProjectConfig(project);
    const paths = resolveProjectPaths(config);
    await scheduler.actionRunnerService.startProject(project, paths, config?.states);
    await scheduler.startProject(project, paths, config);
}

describe('ActionSchedulerService', () => {
    it('persists agent settings at sequence registration and applies them when the action starts', async () => {
        const localGitService = createLocalGitService([]);
        const completion = createDeferred();
        const actionRunnerService = {
            agentConfigProvider: () => agentConfig(),
            loadRootAction: vi.fn(async () => ({ type: 'agent' })),
            start: vi.fn(async () => 'sequence-run-1'),
            startProject: vi.fn(),
            subscribe: vi.fn(),
            wait: vi.fn(() => completion.promise),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);
        const base = { actionId: 'implement', cardInternalIds: ['card-022'], readyState: 'ready', trigger: { type: 'now' } };
        const agentSelection = { accountId: 'codex-initial', agent: 'codex', model: 'gpt-6-sol', permissionMode: 'ask-for-approval', speedMode: 'fast', thinkingLevel: 'high' };
        await expect(scheduler.registerSequenceSchedule({ ...base, agentSelection: { agent: 'codex' } })).rejects.toThrow('Missing sequence execution model');

        const schedule = await scheduler.registerSequenceSchedule({ ...base, agentSelection });

        expect(schedule.agentSelection).toEqual(agentSelection);
        expect(localGitService.schedules()[0].agentSelection).toEqual(agentSelection);
        await vi.waitFor(() => expect(actionRunnerService.start).toHaveBeenCalledOnce());
        expect(actionRunnerService.start.mock.calls[0][0].runInput).toMatchObject(agentSelection);
    });

    it('registers pending timers on project load', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T10:00:05.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        const setTimeout = vi.fn(() => 'timer-1');
        const scheduler = createScheduler(localGitService, { setTimeout });

        await startProject(scheduler, localGitService);

        expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), 5000);
    });

    // The bridge registers the project watcher independently of activation, so events can arrive first.
    it('ignores a watcher event that arrives before the project is started', async () => {
        const localGitService = createLocalGitService([]);
        const scheduler = createScheduler(localGitService);

        await expect(scheduler.handleProjectChange({ path: 'design/actions/.md2-schedules.json' })).resolves.toBeUndefined();
        expect(localGitService.loadActionSchedules).not.toHaveBeenCalled();
    });

    it('reconciles when the schedules file changes in the actions folder', async () => {
        const localGitService = createLocalGitService([]);
        const scheduler = createScheduler(localGitService);
        await startProject(scheduler, localGitService);
        localGitService.loadActionSchedules.mockClear();

        await scheduler.handleProjectChange({ path: 'design/actions/.md2-schedules.json' });
        await scheduler.handleProjectChange({ path: 'design/actions/other.json' });

        expect(localGitService.loadActionSchedules).toHaveBeenCalledOnce();
    });

    it('loads schedules and actions from the actions folder inside the configured project folder', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule], [createAction('implement', { command: 'echo {{releases-folder}} {{active-cards-folder}}' })], {
            actionsFolder: 'actions',
            projectFolder: 'projects/demo',
            releasesFolder: 'delivery/releases',
            workingFolder: 'feature_descriptions',
        });
        const scheduler = createScheduler(localGitService);

        await startProject(scheduler, localGitService);
        await scheduler.fireSchedule('schedule-1');

        expect(localGitService.loadActionSchedules).toHaveBeenCalledWith(project, 'projects/demo/actions');
        expect(localGitService.loadActionFiles).toHaveBeenCalledWith(project, 'projects/demo/actions');
        expect(localGitService.runCommand).toHaveBeenCalledWith(
            project,
            `echo ${path.resolve('C:/repo', 'projects/demo/delivery/releases')} ${path.resolve('C:/repo', 'projects/demo/feature_descriptions')}`,
        );
        expect(localGitService.histories).toEqual([expect.objectContaining({
            entry: expect.objectContaining({
                command: `echo ${path.resolve('C:/repo', 'projects/demo/delivery/releases')} ${path.resolve('C:/repo', 'projects/demo/feature_descriptions')}`,
                output: 'done',
                status: 'completed',
            }),
            request: expect.objectContaining({ actionId: 'implement', projectFolder: 'projects/demo' }),
        })]);
    });

    it('uses default working folder directly under repository when project folder is empty', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const localGitService = createLocalGitService(
            [schedule],
            [createAction('implement', { command: 'echo {{active-cards-folder}}' })],
            { actionsFolder: 'actions', projectFolder: '', releasesFolder: 'releases' },
        );
        const scheduler = createScheduler(localGitService);

        await startProject(scheduler, localGitService);
        await scheduler.fireSchedule('schedule-1');

        expect(localGitService.runCommand).toHaveBeenCalledWith(project, `echo ${path.resolve('C:/repo', 'active')}`);
    });

    it('fires a due schedule and marks it done', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        const scheduler = createScheduler(localGitService);

        await startProject(scheduler, localGitService);
        await scheduler.fireSchedule('schedule-1');

        expect(localGitService.runCommand).toHaveBeenCalledWith(project, 'echo done');
        expect(localGitService.schedules()).toEqual([{ ...schedule, conversationId: expect.any(String), status: 'completed' }]);
    });

    it('starts a scheduled streaming agent and completes after the session is finished', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T10:01:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule], [createAgentAction('implement', { streaming: true })]);
        let completeAgentRun;
        const agentRunnerService = {
            finish: vi.fn(() => completeAgentRun()),
            start: vi.fn(async (_project, request, _onEvent, onComplete, _onError, onConversationSaved) => {
                onConversationSaved();
                completeAgentRun = () => onComplete(0, {
                    changedPaths: [], conversation: { id: 'agent-1' }, missingSession: false,
                    reference: 'conversation.json', stderr: '', stdout: '', turnStarted: true,
                });

                return { runId: 'agent-1' };
            }),
            stop: vi.fn(),
        };
        const scheduler = createScheduler(localGitService, { agentRunnerService });
        await startProject(scheduler, localGitService);

        const firing = scheduler.fireSchedule(schedule.id);
        await vi.waitFor(() => expect(agentRunnerService.start).toHaveBeenCalledOnce());
        expect(agentRunnerService.start.mock.calls[0][1].streaming).toBe(true);
        expect(localGitService.schedules()[0].status).toBe('running');

        const runId = agentRunnerService.start.mock.calls[0][1].actionRunId;
        scheduler.actionRunnerService.finishAgentRun(runId);
        await firing;
        expect(localGitService.schedules()[0].status).toBe('completed');
    });

    it('cancels a pending timer and marks the schedule cancelled', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T10:01:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        const clearTimeout = vi.fn();
        const scheduler = createScheduler(localGitService, { clearTimeout, setTimeout: vi.fn(() => 'timer-1') });

        await startProject(scheduler, localGitService);
        await scheduler.cancelActionSchedule('schedule-1');

        expect(clearTimeout).toHaveBeenCalledWith('timer-1');
        expect(localGitService.schedules()).toEqual([{ ...schedule, status: 'cancelled' }]);
    });

    it('lists pending, running, and failed schedules', async () => {
        const pendingSchedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T10:01:00.000Z', type: 'at' });
        const runningSchedule = { ...createSchedule('schedule-2', 'implement', { timestamp: '2026-07-06T10:02:00.000Z', type: 'at' }), status: 'running' };
        const terminalSchedules = ['cancelled', 'completed', 'failed'].map((status, index) => ({
            ...createSchedule(`schedule-${index + 3}`, 'implement', { timestamp: '2026-07-06T10:03:00.000Z', type: 'at' }),
            status,
        }));
        const localGitService = createLocalGitService([pendingSchedule, ...terminalSchedules]);
        const scheduler = createScheduler(localGitService);
        await startProject(scheduler, localGitService);
        localGitService.setSchedules([pendingSchedule, runningSchedule, ...terminalSchedules]);

        await expect(scheduler.listActiveSchedules()).resolves.toEqual([
            pendingSchedule,
            runningSchedule,
            terminalSchedules[2],
        ]);
    });

    it('marks an interrupted running action schedule failed during startup', async () => {
        const runningSchedule = { ...createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T10:02:00.000Z', type: 'at' }), status: 'running' };
        const localGitService = createLocalGitService([runningSchedule]);
        const errorReporter = vi.fn();
        const scheduler = createScheduler(localGitService, { errorReporter });

        await startProject(scheduler, localGitService);

        expect(localGitService.schedules()).toEqual([{ ...runningSchedule, status: 'failed' }]);
        expect(errorReporter).toHaveBeenCalledWith(expect.objectContaining({ message: 'Action schedule schedule-1 could not recover its interrupted run (no conversation was recorded) and was marked failed' }));
    });

    it('reports and rejects malformed schedule persistence during startup', async () => {
        const localGitService = createLocalGitService([]);
        const error = new Error('Invalid schedule file');
        localGitService.loadActionSchedules.mockRejectedValue(error);
        const errorReporter = vi.fn();
        const scheduler = createScheduler(localGitService, { errorReporter });
        const config = await localGitService.loadProjectConfig(project);
        const paths = resolveProjectPaths(config);
        await scheduler.actionRunnerService.startProject(project, paths, config.states);

        await expect(scheduler.startProject(project, paths, config)).rejects.toThrow('Invalid schedule file');
        expect(errorReporter).toHaveBeenCalledWith(error);
    });

    it('preserves concurrent schedule registrations through one mutation queue', async () => {
        const localGitService = createLocalGitService([]);
        const scheduler = createScheduler(localGitService);
        await startProject(scheduler, localGitService);

        await Promise.all([
            scheduler.registerActionSchedule({ actionId: 'implement', context, trigger: { timestamp: '2026-07-06T10:01:00.000Z', type: 'at' } }),
            scheduler.registerActionSchedule({ actionId: 'implement', context, trigger: { timestamp: '2026-07-06T10:02:00.000Z', type: 'at' } }),
        ]);

        expect(localGitService.schedules()).toHaveLength(2);
    });

    it('deletes a pending schedule and its timer', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T10:01:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        const clearTimeout = vi.fn();
        const scheduler = createScheduler(localGitService, { clearTimeout });
        await startProject(scheduler, localGitService);

        await expect(scheduler.deleteSchedule(schedule.id)).resolves.toEqual([]);

        expect(clearTimeout).toHaveBeenCalledWith('timer');
        expect(localGitService.schedules()).toEqual([]);
        expect(scheduler.timers.size).toBe(0);
    });

    it('rejects deleting an unknown schedule', async () => {
        const localGitService = createLocalGitService([]);
        const scheduler = createScheduler(localGitService);
        await startProject(scheduler, localGitService);

        await expect(scheduler.deleteSchedule('missing')).rejects.toThrow('Schedule not found: missing');
    });

    it('registers a future date and time schedule', async () => {
        const localGitService = createLocalGitService([]);
        const setTimeout = vi.fn(() => 'timer-1');
        const scheduler = createScheduler(localGitService, { setTimeout });
        await startProject(scheduler, localGitService);
        const trigger = { timestamp: '2026-07-06T10:00:05.000Z', type: 'at' };

        const schedule = await scheduler.registerActionSchedule({ actionId: 'implement', context, trigger });

        expect(schedule).toMatchObject({ actionId: 'implement', context, status: 'pending', trigger });
        expect(localGitService.schedules()).toEqual([schedule]);
        expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), 5000);
    });

    it('persists a registration prompt and passes it to the scheduled run', async () => {
        const localGitService = createLocalGitService([]);
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            submitConversationPrompt: vi.fn(async () => null),
            start: vi.fn(async (_request, options) => options.runId),
            startProject: vi.fn(),
            wait: vi.fn(async (runId) => ({ failure: null, runId, status: 'completed' })),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);
        const trigger = { timestamp: '2026-07-06T10:00:05.000Z', type: 'at' };

        const schedule = await scheduler.registerActionSchedule({ accountId: 'codex-initial', actionId: 'implement', context, prompt: 'Edited prompt', trigger });
        await scheduler.fireSchedule(schedule.id);

        expect(schedule).toMatchObject({ accountId: 'codex-initial', failure: null, prompt: 'Edited prompt' });
        expect(actionRunnerService.start).toHaveBeenCalledWith({
            actionId: 'implement',
            context: expect.objectContaining({ cardInternalId: context.cardInternalId }),
            runInput: { accountId: 'codex-initial', conversationId: expect.stringMatching(/^agent-/u), prompt: 'Edited prompt' },
        }, { interactive: false, runId: expect.stringMatching(/^action-/u) });
        expect(actionRunnerService.submitConversationPrompt).not.toHaveBeenCalled();
    });

    it.each(['at', 'account-reset'])('continues the saved conversation once without a renderer on %s', async (type) => {
        const localGitService = createLocalGitService([]);
        const reference = 'design/activity/card__card-022.json#conversation=conversation-1';
        localGitService.activityConversationReference = vi.fn(() => reference);
        localGitService.loadAgentConversation = vi.fn(async () => ({
            actionId: 'implement',
            cardInternalId: 'card-022',
            id: 'conversation-1',
            status: 'waitingForInput',
        }));
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            submitConversationPrompt: vi.fn(async () => null),
            start: vi.fn(async (_request, options) => options.runId),
            startProject: vi.fn(),
            wait: vi.fn(async (runId) => ({ failure: null, runId, status: 'completed' })),
        };
        let currentTime = now;
        const scheduler = createScheduler(localGitService, { actionRunnerService, now: () => currentTime });
        await startProject(scheduler, localGitService);
        const resetTime = now + 5000;
        const timestamp = new Date(resetTime).toISOString();
        const trigger = type === 'at' ? { timestamp, type } : {agent: 'codex', expectedResetAt: timestamp, limitId: 'codex,pro', type, windowId: 'primary'};
        const request = { actionId: 'implement', conversationId: 'conversation-1', context, prompt: 'Continue work', trigger };
        const schedule = await scheduler.registerActionSchedule(request);
        if (type === 'account-reset') {
            const snapshot = codexSnapshot('codex,pro', resetTime / 1000);
            await scheduler.handleAccountUsageChange('codex', snapshot);
            expect(actionRunnerService.start).not.toHaveBeenCalled();
            currentTime = resetTime;
            await scheduler.handleAccountUsageChange('codex', snapshot);
            await scheduler.handleAccountUsageChange('codex', snapshot);
        } else {
            await scheduler.fireSchedule(schedule.id);
        }
        expect(actionRunnerService.start).toHaveBeenCalledOnce();

        expect(schedule).toMatchObject({ conversationId: 'conversation-1' });
        expect(localGitService.activityConversationReference).toHaveBeenCalledWith(
            scheduler.projectFolder,
            { cardInternalId: 'card-022', kind: 'card' },
            'conversation-1',
        );
        expect(actionRunnerService.start).toHaveBeenCalledWith({
            actionId: 'implement',
            context: expect.objectContaining({ cardInternalId: 'card-022' }),
            runInput: { conversationId: 'conversation-1', continueFrom: reference, prompt: 'Continue work' },
        }, { interactive: false, runId: expect.stringMatching(/^action-/u) });
        expect(actionRunnerService.submitConversationPrompt).toHaveBeenCalledWith({
            actionId: 'implement', cardInternalId: 'card-022', content: 'Continue work',
            conversationId: 'conversation-1', submissionId: schedule.id,
        });
        expect(localGitService.schedules()).toEqual([{ ...schedule, status: 'completed' }]);
    });

    it.each(['completed', 'cancelled', 'failed'])('submits once to an active conversation and applies its %s result', async (status) => {
        const localGitService = createLocalGitService([]);
        const completion = createDeferred();
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            submitConversationPrompt: vi.fn(async ({ content, submissionId }) => ({
                entry: { content, dispatchState: 'queued', id: submissionId, revision: 0 },
                processingRunId: Promise.resolve('active-run'),
            })),
            start: vi.fn(),
            startProject: vi.fn(),
            wait: vi.fn(() => completion.promise),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);
        const schedule = await scheduler.registerActionSchedule({
            actionId: 'implement', conversationId: 'conversation-1', context, prompt: 'Continue work',
            trigger: { timestamp: '2026-07-06T10:00:05.000Z', type: 'at' },
        });

        const firstTrigger = scheduler.fireSchedule(schedule.id);
        const duplicateTrigger = scheduler.fireSchedule(schedule.id);
        await vi.waitFor(() => expect(localGitService.schedules()).toEqual([{ ...schedule, status: 'running' }]));

        expect(actionRunnerService.submitConversationPrompt).toHaveBeenCalledWith({
            actionId: 'implement', cardInternalId: 'card-022', content: 'Continue work',
            conversationId: 'conversation-1', submissionId: schedule.id,
        });
        expect(actionRunnerService.submitConversationPrompt).toHaveBeenCalledOnce();
        expect(actionRunnerService.start).not.toHaveBeenCalled();
        expect(actionRunnerService.wait).toHaveBeenCalledWith('active-run');

        completion.resolve({ failure: status === 'failed' ? 'Agent failed' : null, runId: 'active-run', status });
        await Promise.all([firstTrigger, duplicateTrigger]);
        expect(localGitService.schedules()).toEqual([{ ...schedule, status }]);
    });

    it('stays running while a finalizing conversation waits for its successor run', async () => {
        const localGitService = createLocalGitService([]);
        const processingRun = Promise.withResolvers();
        const completion = createDeferred();
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            submitConversationPrompt: vi.fn(async ({ content, submissionId }) => ({
                entry: { content, dispatchState: 'deferred', id: submissionId, revision: 0 },
                processingRunId: processingRun.promise,
            })),
            start: vi.fn(),
            startProject: vi.fn(),
            wait: vi.fn(() => completion.promise),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);
        const schedule = await scheduler.registerActionSchedule({
            actionId: 'implement', conversationId: 'conversation-1', context, prompt: 'Continue work',
            trigger: { timestamp: '2026-07-06T10:00:05.000Z', type: 'at' },
        });

        const firing = scheduler.fireSchedule(schedule.id);
        await vi.waitFor(() => expect(localGitService.schedules()).toEqual([{ ...schedule, status: 'running' }]));
        expect(actionRunnerService.wait).not.toHaveBeenCalled();

        processingRun.resolve('successor-run');
        await vi.waitFor(() => expect(actionRunnerService.wait).toHaveBeenCalledWith('successor-run'));
        completion.resolve({ failure: null, runId: 'successor-run', status: 'completed' });
        await firing;

        expect(actionRunnerService.start).not.toHaveBeenCalled();
        expect(localGitService.schedules()).toEqual([{ ...schedule, status: 'completed' }]);
    });

    it('fails when active conversation ownership rejects the scheduled prompt', async () => {
        const localGitService = createLocalGitService([]);
        const failure = 'conversation conversation-1 belongs to action review, not implement';
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            submitConversationPrompt: vi.fn(async () => { throw new Error(failure); }),
            start: vi.fn(),
            startProject: vi.fn(),
            wait: vi.fn(),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);
        const schedule = await scheduler.registerActionSchedule({
            actionId: 'implement', conversationId: 'conversation-1', context, prompt: 'Continue work',
            trigger: { timestamp: '2026-07-06T10:00:05.000Z', type: 'at' },
        });

        await scheduler.fireSchedule(schedule.id);

        expect(localGitService.schedules()).toEqual([{ ...schedule, failure, status: 'failed' }]);
        expect(actionRunnerService.start).not.toHaveBeenCalled();
    });

    it.each([
        ['missing', null, 'conversation conversation-1 could not be loaded: Unknown agent conversation'],
        ['terminal', { actionId: 'implement', cardInternalId: 'card-022', id: 'conversation-1', status: 'completed' }, 'conversation conversation-1 is completed'],
        ['wrong action', { actionId: 'review', cardInternalId: 'card-022', id: 'conversation-1', status: 'running' }, 'conversation conversation-1 belongs to action review, not implement'],
        ['wrong card', { actionId: 'implement', cardInternalId: 'card-other', id: 'conversation-1', status: 'running' }, 'conversation conversation-1 belongs to card card-other, not card-022'],
    ])('fails a continuation schedule with %s conversation state', async (_label, conversation, failure) => {
        const localGitService = createLocalGitService([]);
        localGitService.activityConversationReference = vi.fn(() => (
            'design/activity/card__card-022.json#conversation=conversation-1'
        ));
        localGitService.loadAgentConversation = vi.fn(async () => {
            if (!conversation) throw new Error('Unknown agent conversation');

            return conversation;
        });
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            submitConversationPrompt: vi.fn(async () => null),
            start: vi.fn(),
            startProject: vi.fn(),
            wait: vi.fn(),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);
        const schedule = await scheduler.registerActionSchedule({
            actionId: 'implement',
            conversationId: 'conversation-1',
            context,
            trigger: { timestamp: '2026-07-06T10:00:05.000Z', type: 'at' },
        });

        await scheduler.fireSchedule(schedule.id);

        expect(localGitService.schedules()).toEqual([{ ...schedule, failure, status: 'failed' }]);
        expect(actionRunnerService.start).not.toHaveBeenCalled();
    });

    it('rejects a blank custom prompt schedule', async () => {
        const localGitService = createLocalGitService([]);
        const scheduler = createScheduler(localGitService);
        await startProject(scheduler, localGitService);
        const trigger = { timestamp: '2026-07-06T10:00:05.000Z', type: 'at' };

        await expect(scheduler.registerActionSchedule({
            actionId: 'md2.custom-prompt',
            context,
            prompt: '   ',
            trigger,
        })).rejects.toThrow('Custom prompt schedule requires a non-empty prompt');
        expect(localGitService.saveActionSchedules).not.toHaveBeenCalled();
    });

    it('registers account-reset and card-state schedules from the shared contract', async () => {
        const localGitService = createLocalGitService([]);
        const setTimeout = vi.fn(() => 'timer-1');
        const scheduler = createScheduler(localGitService, { setTimeout });
        await startProject(scheduler, localGitService);
        const accountTrigger = {
            agent: 'codex', expectedResetAt: '2026-07-06T10:00:05.000Z',
            limitId: 'codex,pro', type: 'account-reset', windowId: 'primary',
        };
        const cardTrigger = {cardInternalId: 'card-source', registrationState: 'todo', targetState: 'ready', type: 'card-state'};

        const accountSchedule = await scheduler.registerActionSchedule({ actionId: 'implement', context, trigger: accountTrigger });
        const cardSchedule = await scheduler.registerActionSchedule({ actionId: 'implement', context, trigger: cardTrigger });

        expect(localGitService.schedules()).toEqual([accountSchedule, cardSchedule]);
        expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), 5000);
    });

    it('registers a sequence and fires its now trigger immediately', async () => {
        const localGitService = createLocalGitService([]);
        const completion = createDeferred();
        const actionRunnerService = {
            subscribe: vi.fn(),
            allocateRunId: vi.fn(() => 'sequence-run-1'),
            cancel: vi.fn(),
            loadRootAction: vi.fn(async () => ({ type: 'command' })),
            start: vi.fn(async () => 'sequence-run-1'),
            startProject: vi.fn(),
            wait: vi.fn(() => completion.promise),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);

        const schedule = await scheduler.registerSequenceSchedule({
            actionId: 'implement',
            cardInternalIds: ['card-022'],
            readyState: 'ready',
            trigger: { type: 'now' },
        });

        expect(schedule).toMatchObject({ actionId: 'implement', cardInternalIds: ['card-022'], status: 'pending' });
        await vi.waitFor(() => expect(actionRunnerService.start).toHaveBeenCalledOnce());
        expect(actionRunnerService.start).toHaveBeenCalledWith(
            { actionId: 'implement', context: expect.objectContaining({ cardInternalId: 'card-022' }), runInput: { conversationId: expect.stringMatching(/^agent-/u) } },
            { interactive: false, runId: expect.stringMatching(/^action-/u) },
        );
        const sequenceRunId = actionRunnerService.start.mock.calls[0][1].runId;
        await vi.waitFor(() => expect(localGitService.schedules()[0].currentRunId).toBe(sequenceRunId));
        expect(localGitService.schedules()[0]).toMatchObject({
            currentRunId: sequenceRunId,
            readyStateMet: true,
            status: 'running',
        });
    });

    it('fires only when the configured card later enters its target state', async () => {
        const trigger = {cardInternalId: 'card-source', registrationState: 'todo', targetState: 'ready', type: 'card-state'};
        const schedule = createSchedule('schedule-1', 'implement', trigger);
        const localGitService = createLocalGitService([schedule]);
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            start: vi.fn(async () => 'action-1'),
            startProject: vi.fn(),
            wait: vi.fn(async () => ({ failure: null, runId: 'action-1', status: 'completed' })),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);

        await scheduler.handleCardStateChange('other-card', 'ready');
        await scheduler.handleCardStateChange('card-source', 'todo');
        await scheduler.handleCardStateChange('card-source', 'ready');
        await scheduler.handleCardStateChange('card-source', 'ready');

        expect(actionRunnerService.start).toHaveBeenCalledOnce();
        expect(localGitService.schedules()).toEqual([{ ...schedule, conversationId: expect.any(String), status: 'completed' }]);
    });

    it.each([
        [true, 'completed'],
        [false, 'cancelled'],
    ])('asks before continuing an offline card-state transition: continue=%s', async (shouldRun, expectedStatus) => {
        const trigger = { cardInternalId: 'card-source', registrationState: 'todo', targetState: 'ready', type: 'card-state' };
        const schedule = createSchedule('schedule-1', 'implement', trigger);
        const localGitService = createLocalGitService([schedule]);
        localGitService.loadProject.mockResolvedValue({
            files: [
                {
                    content: '---\nid: F_023\ninternalId: card-source\nstatus: ready\ntitle: Source\n---\n',
                    path: 'design/F-023-source.md',
                },
                {
                    content: '---\nid: F_022\ninternalId: card-022\nstatus: ready\ntitle: Card 22\n---\n',
                    path: 'design/F-022.md',
                },
            ],
        });
        const confirmCardStateScheduleContinuation = vi.fn(async () => shouldRun);
        const scheduler = createScheduler(localGitService, { confirmCardStateScheduleContinuation });

        await startProject(scheduler, localGitService);
        await vi.waitFor(() => expect(localGitService.schedules()[0].status).toBe(expectedStatus));

        expect(confirmCardStateScheduleContinuation).toHaveBeenCalledWith(schedule, 'ready');
    });

    it('waits for a later transition when the card already has target state at registration', async () => {
        const trigger = {cardInternalId: 'card-source', registrationState: 'ready', targetState: 'ready', type: 'card-state'};
        const schedule = createSchedule('schedule-1', 'implement', trigger);
        const localGitService = createLocalGitService([schedule]);
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            start: vi.fn(async () => 'action-1'),
            startProject: vi.fn(),
            wait: vi.fn(async () => ({ failure: null, runId: 'action-1', status: 'completed' })),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);

        await scheduler.handleCardStateChange('card-source', 'ready');
        expect(actionRunnerService.start).not.toHaveBeenCalled();
        await scheduler.handleCardStateChange('card-source', 'todo');
        await scheduler.handleCardStateChange('card-source', 'ready');

        expect(actionRunnerService.start).toHaveBeenCalledOnce();
    });

    it('fires an Antigravity reset once for the matching account, model group and window', async () => {
        let currentTime = now;
        const resetsAt = now + 5000;
        const trigger = {
            agent: 'antigravity', expectedResetAt: new Date(resetsAt).toISOString(),
            limitId: 'gemini-5h', type: 'account-reset', windowId: '5h',
        };
        const localGitService = createLocalGitService([createSchedule('schedule-1', 'implement', trigger)]);
        const actionRunnerService = {
            subscribe: vi.fn(), cancel: vi.fn(), start: vi.fn(async () => 'action-1'), startProject: vi.fn(),
            wait: vi.fn(async () => ({ failure: null, runId: 'action-1', status: 'completed' })),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService, now: () => currentTime });
        await startProject(scheduler, localGitService);
        const windows = [{ limitId: 'gemini-5h', id: '5h', resetsAt }];
        const snapshot = { accountId: 'antigravity-initial', available: true, observedAt: now, windows };
        await scheduler.handleAccountUsageChange('antigravity', snapshot);
        currentTime = resetsAt;
        await scheduler.handleAccountUsageChange('antigravity', { ...snapshot, accountId: 'other' });
        await scheduler.handleAccountUsageChange('antigravity', { ...snapshot, windows: [{ ...windows[0], limitId: 'other' }] });
        expect(actionRunnerService.start).not.toHaveBeenCalled();
        await scheduler.handleAccountUsageChange('antigravity', snapshot);
        await scheduler.handleAccountUsageChange('antigravity', snapshot);
        expect(actionRunnerService.start).toHaveBeenCalledOnce();
    });

    it('fires a due account reset only for the selected agent, limit, and window', async () => {
        let currentTime = now;
        const expectedResetAt = now + 5000;
        const trigger = {
            agent: 'codex', expectedResetAt: new Date(expectedResetAt).toISOString(),
            limitId: 'codex,pro', type: 'account-reset', windowId: 'primary',
        };
        const schedule = createSchedule('schedule-1', 'implement', trigger);
        const localGitService = createLocalGitService([schedule]);
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            start: vi.fn(async () => 'action-1'),
            startProject: vi.fn(),
            wait: vi.fn(async () => ({ failure: null, runId: 'action-1', status: 'completed' })),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService, now: () => currentTime });
        await startProject(scheduler, localGitService);

        await scheduler.handleAccountUsageChange('codex', codexSnapshot('codex,pro', (expectedResetAt + 60000) / 1000));
        expect(actionRunnerService.start).not.toHaveBeenCalled();
        currentTime = expectedResetAt;
        await scheduler.handleAccountUsageChange('claude', claudeSnapshot(expectedResetAt, expectedResetAt));
        await scheduler.handleAccountUsageChange('codex', codexSnapshot('other-limit', expectedResetAt / 1000));
        await scheduler.handleAccountUsageChange('codex', codexSnapshot('codex,pro', null, expectedResetAt / 1000));
        expect(actionRunnerService.start).not.toHaveBeenCalled();
        await scheduler.handleAccountUsageChange('codex', codexSnapshot('codex,pro', expectedResetAt / 1000));

        expect(actionRunnerService.start).toHaveBeenCalledOnce();
    });

    it('fires an account reset only from the account persisted on the trigger', async () => {
        const expectedResetAt = now + 5000;
        const workAccountId = '11111111-1111-4111-8111-111111111111';
        const trigger = {
            accountId: workAccountId, agent: 'codex', expectedResetAt: new Date(expectedResetAt).toISOString(),
            limitId: 'codex,pro', type: 'account-reset', windowId: 'primary',
        };
        const localGitService = createLocalGitService([createSchedule('schedule-1', 'implement', trigger)]);
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            start: vi.fn(async () => 'action-1'),
            startProject: vi.fn(),
            wait: vi.fn(async () => ({ failure: null, runId: 'action-1', status: 'completed' })),
        };
        const scheduler = createScheduler(localGitService, {
            agentAccountsProvider: () => [
                { agent: 'codex', id: 'codex-initial', kind: 'initial', name: 'Default' },
                { agent: 'claude', id: 'claude-initial', kind: 'initial', name: 'Default' },
                { agent: 'codex', configDirectory: 'C:/accounts/work', id: workAccountId, kind: 'directory', name: 'Work' },
            ],
            actionRunnerService,
            now: () => expectedResetAt,
        });
        await startProject(scheduler, localGitService);
        const dueSnapshot = codexSnapshot('codex,pro', expectedResetAt / 1000);

        await scheduler.handleAccountUsageChange('codex', { ...dueSnapshot, accountId: 'codex-initial' });
        expect(actionRunnerService.start).not.toHaveBeenCalled();
        await scheduler.handleAccountUsageChange('codex', { ...dueSnapshot, accountId: workAccountId });

        expect(actionRunnerService.start).toHaveBeenCalledOnce();
    });

    it('keeps persisted account reset deadline when later snapshots estimate another reset', async () => {
        const expectedResetAt = now + 5000;
        const trigger = {
            agent: 'codex', expectedResetAt: new Date(expectedResetAt).toISOString(),
            limitId: 'codex,pro', type: 'account-reset', windowId: 'primary',
        };
        const localGitService = createLocalGitService([createSchedule('schedule-1', 'implement', trigger)]);
        const setTimeout = vi.fn(() => 'timer-1');
        const scheduler = createScheduler(localGitService, { setTimeout });
        await startProject(scheduler, localGitService);

        await scheduler.handleAccountUsageChange('codex', codexSnapshot('codex,pro', (expectedResetAt + 60000) / 1000));

        expect(setTimeout).toHaveBeenCalledOnce();
        expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), 5000);
        expect(localGitService.schedules()[0].trigger.expectedResetAt).toBe(new Date(expectedResetAt).toISOString());
    });

    it('fires an overdue persisted account reset from its startup timer once', async () => {
        const trigger = {
            agent: 'claude', expectedResetAt: '2026-07-06T09:59:00.000Z',
            limitId: 'default', type: 'account-reset', windowId: 'weekly',
        };
        const schedule = createSchedule('schedule-1', 'implement', trigger);
        const localGitService = createLocalGitService([schedule]);
        const setTimeout = vi.fn(() => 'timer-1');
        const scheduler = createScheduler(localGitService, { setTimeout });

        await startProject(scheduler, localGitService);
        expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), 0);
        setTimeout.mock.calls[0][0]();
        setTimeout.mock.calls[0][0]();
        await vi.waitFor(() => expect(localGitService.schedules()).toEqual([{ ...schedule, conversationId: expect.any(String), status: 'completed' }]));

        expect(localGitService.runCommand).toHaveBeenCalledOnce();
    });

    it('ignores a card event whose schedule load finishes after a project switch', async () => {
        const trigger = {cardInternalId: 'card-source', registrationState: 'todo', targetState: 'ready', type: 'card-state'};
        const staleSchedule = createSchedule('schedule-old', 'implement', trigger);
        const nextSchedule = createSchedule('schedule-new', 'implement', trigger);
        const delayedSchedules = createDeferred();
        const localGitService = createLocalGitService([staleSchedule]);
        let loadCount = 0;
        localGitService.loadActionSchedules.mockImplementation(async () => {
            loadCount += 1;
            if (loadCount === 1) return [staleSchedule];
            if (loadCount === 2) return delayedSchedules.promise;

            return [nextSchedule];
        });
        const actionRunnerService = {cancel: vi.fn(), subscribe: vi.fn(), start: vi.fn(), startProject: vi.fn(), wait: vi.fn()};
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);

        const staleEvent = scheduler.handleCardStateChange('card-source', 'ready');
        const nextProject = { branch: 'next', id: 'next', rootPath: 'C:/next' };
        const nextConfig = await localGitService.loadProjectConfig(nextProject);
        await scheduler.startProject(nextProject, resolveProjectPaths(nextConfig), nextConfig);
        delayedSchedules.resolve([staleSchedule]);
        await staleEvent;

        expect(actionRunnerService.start).not.toHaveBeenCalled();
    });

    it('ignores an account event whose schedule load finishes after a project switch', async () => {
        const trigger = {
            agent: 'codex', expectedResetAt: '2026-07-06T09:59:00.000Z',
            limitId: 'codex,pro', type: 'account-reset', windowId: 'primary',
        };
        const staleSchedule = createSchedule('schedule-old', 'implement', trigger);
        const nextSchedule = createSchedule('schedule-new', 'implement', trigger);
        const delayedSchedules = createDeferred();
        const localGitService = createLocalGitService([staleSchedule]);
        let loadCount = 0;
        localGitService.loadActionSchedules.mockImplementation(async () => {
            loadCount += 1;
            if (loadCount === 1) return [staleSchedule];
            if (loadCount === 2) return delayedSchedules.promise;

            return [nextSchedule];
        });
        const actionRunnerService = {cancel: vi.fn(), subscribe: vi.fn(), start: vi.fn(), startProject: vi.fn(), wait: vi.fn()};
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);

        const staleEvent = scheduler.handleAccountUsageChange('codex', codexSnapshot('codex,pro', (now + 60000) / 1000));
        const nextProject = { branch: 'next', id: 'next', rootPath: 'C:/next' };
        const nextConfig = await localGitService.loadProjectConfig(nextProject);
        await scheduler.startProject(nextProject, resolveProjectPaths(nextConfig), nextConfig);
        delayedSchedules.resolve([staleSchedule]);
        await staleEvent;

        expect(actionRunnerService.start).not.toHaveBeenCalled();
    });

    it('shares one execution across concurrent fire attempts', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        const completion = createDeferred();
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            start: vi.fn(async (_request, options) => options.runId),
            startProject: vi.fn(),
            wait: vi.fn(async () => completion.promise),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);

        const first = scheduler.fireSchedule(schedule.id);
        const second = scheduler.fireSchedule(schedule.id);
        await vi.waitFor(() => expect(actionRunnerService.start).toHaveBeenCalledOnce());
        completion.resolve({ failure: null, runId: 'action-1', status: 'completed' });
        await Promise.all([first, second]);

        expect(actionRunnerService.start).toHaveBeenCalledOnce();
        expect(localGitService.schedules()).toEqual([{ ...schedule, conversationId: expect.any(String), status: 'completed' }]);
    });

    it.each([
        [{ timestamp: '2026-07-06T10:00:05.000Z', type: 'agentSlot' }, 'Unsupported action schedule trigger'],
        [{ timestamp: 'not-a-date', type: 'at' }, 'Invalid action schedule timestamp'],
        [{ timestamp: '2026-07-06T10:00:00.000Z', type: 'at' }, 'Action schedule timestamp must be in the future'],
    ])('rejects invalid schedule registration %#', async (trigger, message) => {
        const localGitService = createLocalGitService([]);
        const scheduler = createScheduler(localGitService);
        await startProject(scheduler, localGitService);

        await expect(scheduler.registerActionSchedule({ actionId: 'implement', context, trigger })).rejects.toThrow(message);
        expect(localGitService.saveActionSchedules).not.toHaveBeenCalled();
    });

    it('re-registers long timers until the selected time is due', async () => {
        let currentTime = now;
        const fireAt = now + MAX_TIMER_DELAY_MS + 5000;
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: new Date(fireAt).toISOString(), type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        const setTimeout = vi.fn(() => `timer-${setTimeout.mock.calls.length}`);
        const scheduler = createScheduler(localGitService, { now: () => currentTime, setTimeout });
        await startProject(scheduler, localGitService);

        expect(setTimeout).toHaveBeenNthCalledWith(1, expect.any(Function), MAX_TIMER_DELAY_MS);
        currentTime += MAX_TIMER_DELAY_MS;
        setTimeout.mock.calls[0][0]();
        expect(setTimeout).toHaveBeenNthCalledWith(2, expect.any(Function), 5000);

        currentTime = fireAt;
        setTimeout.mock.calls[1][0]();
        await vi.waitFor(() => expect(localGitService.runCommand).toHaveBeenCalledWith(project, 'echo done'));
    });

    it('emits shared action run events while firing a schedule', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        const scheduler = createScheduler(localGitService);
        const events = [];

        scheduler.actionRunnerService.subscribe((event) => events.push(event));
        await startProject(scheduler, localGitService);
        await scheduler.fireSchedule('schedule-1');

        expect(events.filter((event) => event.type === 'run').map((event) => event.status)).toEqual(['running', 'completed']);
        expect(events[0]).toMatchObject({ actionId: 'implement', rootActionId: 'implement' });
    });

    it('applies a scheduled action thinking level and records it in history', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T10:01:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule], [createAgentAction('implement', { thinkingLevel: 'high' })]);
        const agentRunner = vi.fn(async (_project, request) => successfulAgentResult(request));
        const scheduler = createScheduler(localGitService, {
            agentConfigProvider: () => agentConfig(),
            agentRunnerService: { run: agentRunner },
        });
        await startProject(scheduler, localGitService);
        await scheduler.fireSchedule('schedule-1');

        expect(agentRunner).toHaveBeenCalledWith(project, expect.objectContaining({
            command: [
                'codex', '--model', 'gpt-5.5', '-c', 'model_reasoning_effort=high', '--sandbox', 'workspace-write',
                '--ask-for-approval', 'on-request', '-c', 'tools.update_plan.enabled=false', '--search', 'exec', '--json',
            ],
        }), expect.any(Function));
        expect(localGitService.histories[0]).toMatchObject({
            entry: { agent: 'codex', model: 'gpt-5.5', permissionMode: 'ask-for-approval', thinkingLevel: 'high' },
            request: { actionId: 'implement', context, projectFolder: 'design' },
        });
    });

    it('uses none when a scheduled action has no thinking-level override', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T10:01:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule], [createAgentAction()]);
        const agentRunner = vi.fn(async (_project, request) => successfulAgentResult(request));
        const scheduler = createScheduler(localGitService, {
            agentConfigProvider: () => agentConfig(),
            agentRunnerService: { run: agentRunner },
        });

        await startProject(scheduler, localGitService);
        await scheduler.fireSchedule('schedule-1');

        expect(agentRunner).toHaveBeenCalledWith(project, expect.objectContaining({
            command: [
                'codex', '--model', 'gpt-5.5', '--sandbox', 'workspace-write', '--ask-for-approval', 'on-request',
                '-c', 'tools.update_plan.enabled=false', '--search', 'exec', '--json',
            ],
        }), expect.any(Function));
        expect(localGitService.histories[0].entry).toMatchObject({ thinkingLevel: 'none' });
    });

    it('resolves linked scheduled actions from their own thinking levels', async () => {
        const schedule = createSchedule('schedule-1', 'root', { timestamp: '2026-07-06T10:01:00.000Z', type: 'at' });
        const actionFiles = [
            createAgentAction('root', { onBefore: ['linked'], thinkingLevel: 'high' }),
            createAgentAction('linked', { thinkingLevel: 'low' }),
        ];
        const localGitService = createLocalGitService([schedule], actionFiles);
        const agentRunner = vi.fn(async (_project, request) => successfulAgentResult(request));
        const scheduler = createScheduler(localGitService, {
            agentConfigProvider: () => agentConfig(),
            agentRunnerService: { run: agentRunner },
        });

        await startProject(scheduler, localGitService);
        await scheduler.fireSchedule('schedule-1');

        expect(agentRunner.mock.calls.map((call) => call[1].command)).toEqual([
            ['codex', '--model', 'gpt-5.5', '-c', 'model_reasoning_effort=low', '--sandbox', 'workspace-write', '--ask-for-approval', 'on-request', '-c', 'tools.update_plan.enabled=false', '--search', 'exec', '--json'],
            ['codex', '--model', 'gpt-5.5', '-c', 'model_reasoning_effort=high', '--sandbox', 'workspace-write', '--ask-for-approval', 'on-request', '-c', 'tools.update_plan.enabled=false', '--search', 'exec', '--json'],
        ]);
        expect(localGitService.histories.map(({ entry }) => entry.thinkingLevel)).toEqual(['high']);
    });

    it.each([
        ['invalid', [createAgentAction('implement', { thinkingLevel: 'extreme' })], agentConfig(), 'Invalid thinking level'],
        ['unsupported', [createAgentAction('implement', { agent: undefined, model: undefined, thinkingLevel: undefined })], {
            agentProfiles: [{ command: ['custom-agent'], models: ['fast'], name: 'custom' }],
            agentSelection: {
                activeAgent: 'custom', permissionMode: 'ask-for-approval',
                settingsByAgent: { custom: { model: 'fast', thinkingLevel: 'high' } },
            },
        }, 'Agent profile does not support thinking levels: custom'],
    ])('rejects %s scheduled thinking-level resolution before process start', async (label, actionFiles, agentConfig) => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T10:01:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule], actionFiles);
        const agentRunner = vi.fn(async (_project, request) => successfulAgentResult(request));
        const scheduler = createScheduler(localGitService, {
            agentConfigProvider: () => agentConfig,
            agentRunnerService: { run: agentRunner },
        });

        await startProject(scheduler, localGitService);
        await scheduler.fireSchedule('schedule-1');

        expect(agentRunner).not.toHaveBeenCalled();
        if (label === 'invalid') expect(localGitService.histories).toEqual([]);
        else {
            expect(localGitService.histories).toEqual([expect.objectContaining({entry: expect.objectContaining({status: 'failed', type: 'command'})})]);
        }
    });

    it('rejects invalid actions without a fake run record and continues other schedules', async () => {
        const invalidSchedule = createSchedule('schedule-1', 'missing', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const validSchedule = createSchedule('schedule-2', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([invalidSchedule, validSchedule]);
        const scheduler = createScheduler(localGitService);

        await startProject(scheduler, localGitService);
        await scheduler.fireSchedule('schedule-1');
        await scheduler.fireSchedule('schedule-2');

        expect(localGitService.histories).toHaveLength(1);
        expect(localGitService.histories[0]).toMatchObject({ entry: { command: 'echo done', status: 'completed', type: 'command' } });
        expect(localGitService.runCommand).toHaveBeenCalledWith(project, 'echo done');
        expect(localGitService.schedules()).toEqual([
            { ...invalidSchedule, conversationId: expect.any(String), failure: 'Unknown action: missing', status: 'failed' },
            { ...validSchedule, conversationId: expect.any(String), status: 'completed' },
        ]);
    });

    it('persists a scheduled start failure reason', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            start: vi.fn(async () => { throw new Error('Scheduled start failed'); }),
            startProject: vi.fn(),
            wait: vi.fn(),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);

        await scheduler.fireSchedule(schedule.id);

        expect(localGitService.schedules()).toEqual([{
            ...schedule,
            conversationId: expect.any(String),
            failure: 'Scheduled start failed',
            status: 'failed',
        }]);
        expect(actionRunnerService.wait).not.toHaveBeenCalled();
    });

    it('resolves current card fields by internal ID before running a scheduled action', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        localGitService.loadProject.mockResolvedValue({
            files: [{
                content: '---\nid: F_022\ninternalId: card-022\nstatus: in progress\ntitle: Renamed card\nworktree: 2\nbranch: feature\n---\n',
                path: 'design/renamed/F-022-renamed.md',
            }],
        });
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            start: vi.fn(async (_request, options) => options.runId),
            startProject: vi.fn(),
            wait: vi.fn(async (runId) => ({ failure: null, runId, status: 'completed' })),
        };
        const worktreeService = {
            getRecords: vi.fn(() => [
                { branch: 'feature', error: null, path: 'C:/feature', valid: true },
                { branch: 'other', error: null, path: 'C:/other', valid: true },
            ]),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService, worktreeService });
        await startProject(scheduler, localGitService);

        await scheduler.fireSchedule(schedule.id);

        expect(actionRunnerService.start).toHaveBeenCalledWith({
            actionId: 'implement',
            context: {
                cardInternalId: 'card-022',
                file: 'design/renamed/F-022-renamed.md',
                kind: 'card',
                state: 'in progress',
                title: 'Renamed card',
                type: 'feature',
                worktree: '1',
                worktreeBranch: 'feature',
            },
            runInput: { conversationId: expect.stringMatching(/^agent-/u) },
        }, { interactive: false, runId: expect.stringMatching(/^action-/u) });
    });

    it.each([
        ['completed', 'completed'],
        ['failed', 'failed'],
        ['okButNotAfter', 'failed'],
        ['cancelled', 'cancelled'],
    ])('maps runner %s result to %s schedule state', async (runnerStatus, scheduleStatus) => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            start: vi.fn(async () => 'action-1'),
            startProject: vi.fn(),
            wait: vi.fn(async () => ({ runId: 'action-1', failure: runnerStatus === 'completed' ? null : 'runner result', status: runnerStatus })),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });

        await startProject(scheduler, localGitService);
        await scheduler.fireSchedule(schedule.id);

        expect(localGitService.schedules()).toEqual([{ ...schedule, conversationId: expect.any(String), status: scheduleStatus }]);
    });

    it('delegates running schedule cancellation through shared run id', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        const completion = createDeferred();
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            start: vi.fn(async () => 'action-1'),
            startProject: vi.fn(),
            wait: vi.fn(async () => completion.promise),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);
        const firing = scheduler.fireSchedule(schedule.id);
        await vi.waitFor(() => expect(actionRunnerService.wait).toHaveBeenCalledOnce());
        const runId = actionRunnerService.wait.mock.calls[0][0];

        await scheduler.cancelActionSchedule(schedule.id);
        expect(actionRunnerService.cancel).toHaveBeenCalledWith(runId);

        completion.resolve({ runId, failure: 'Action cancelled', status: 'cancelled' });
        await firing;
        expect(localGitService.schedules()).toEqual([{ ...schedule, conversationId: expect.any(String), status: 'cancelled' }]);
    });

    it('cancels and awaits a running schedule before deleting it', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        const completion = createDeferred();
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            start: vi.fn(async (_request, options) => options.runId),
            startProject: vi.fn(),
            wait: vi.fn(async () => completion.promise),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);
        const firing = scheduler.fireSchedule(schedule.id);
        await vi.waitFor(() => expect(actionRunnerService.wait).toHaveBeenCalledOnce());
        const runId = actionRunnerService.wait.mock.calls[0][0];

        const deletion = scheduler.deleteSchedule(schedule.id);
        await vi.waitFor(() => expect(actionRunnerService.cancel).toHaveBeenCalledWith(runId));
        expect(localGitService.schedules()).toEqual([{ ...schedule, conversationId: expect.any(String), status: 'running' }]);

        completion.resolve({ runId, failure: 'Action cancelled', status: 'cancelled' });
        await firing;
        await expect(deletion).resolves.toEqual([]);
        expect(localGitService.schedules()).toEqual([]);
        expect(scheduler.runIdsByScheduleId.size).toBe(0);
        expect(scheduler.scheduleCompletionsByScheduleId.size).toBe(0);
        expect(scheduler.timers.size).toBe(0);
    });

    it('waits for an in-flight action start and then cancels it before deletion', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const localGitService = createLocalGitService([schedule]);
        const startCompletion = createDeferred();
        const runCompletion = createDeferred();
        const actionRunnerService = {
            subscribe: vi.fn(),
            cancel: vi.fn(),
            start: vi.fn(async () => startCompletion.promise),
            startProject: vi.fn(),
            wait: vi.fn(async () => runCompletion.promise),
        };
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);
        const firing = scheduler.fireSchedule(schedule.id);
        await vi.waitFor(() => expect(actionRunnerService.start).toHaveBeenCalledOnce());
        const runId = actionRunnerService.start.mock.calls[0][1].runId;

        const deletion = scheduler.deleteSchedule(schedule.id);
        expect(actionRunnerService.cancel).not.toHaveBeenCalled();
        startCompletion.resolve(runId);
        await vi.waitFor(() => expect(actionRunnerService.cancel).toHaveBeenCalledWith(runId));
        runCompletion.resolve({ failure: 'Action cancelled', runId, status: 'cancelled' });

        await firing;
        await expect(deletion).resolves.toEqual([]);
    });

    it('produces same phase ordering and result for direct and scheduled entry points', async () => {
        const schedule = createSchedule('schedule-1', 'main', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const actionFiles = [
            createAction('before'),
            {
                content: JSON.stringify({
                    command: 'main', description: 'main description', id: 'main', label: 'main',
                    on: [{ actionId: 'matched', condition: 'done' }], onAfter: ['after'], onBefore: ['before'], type: 'command',
                }),
                path: 'actions/main.json',
            },
            createAction('matched'),
            createAction('after'),
        ];
        const localGitService = createLocalGitService([schedule], actionFiles);
        const scheduler = createScheduler(localGitService);
        await startProject(scheduler, localGitService);
        const events = [];
        scheduler.actionRunnerService.subscribe((event) => events.push(event));
        const request = { actionId: 'main', context, runInput: {} };

        const directRunId = await scheduler.actionRunnerService.start(request);
        const directResult = await scheduler.actionRunnerService.wait(directRunId);
        const directEvents = events.splice(0);
        await scheduler.fireSchedule(schedule.id);
        const scheduledEvents = events.splice(0);

        expect(summarizeRunEvents(scheduledEvents)).toEqual(summarizeRunEvents(directEvents));
        expect(directResult.status).toBe('completed');
        expect(localGitService.schedules()).toEqual([{ ...schedule, conversationId: expect.any(String), status: 'completed' }]);
    });
});

describe('sequence registration', () => {
    const nowRequest = { actionId: 'implement', cardInternalIds: ['card-022'], readyState: 'ready', trigger: { type: 'now' } };

    function createSequenceRunner(start = vi.fn(async () => 'sequence-run-1')) {
        return {
            agentConfigProvider: () => agentConfig(),
            cancel: vi.fn(),
            loadRootAction: vi.fn(async () => ({ type: 'command' })),
            start,
            startProject: vi.fn(),
            subscribe: vi.fn(),
            wait: vi.fn(() => createDeferred().promise),
        };
    }

    it('returns the persisted pending sequence while its activation is still running', async () => {
        const localGitService = createLocalGitService([]);
        const actionStarted = createDeferred();
        const actionRunnerService = createSequenceRunner(vi.fn(() => actionStarted.promise));
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);
        localGitService.loadProject.mockClear();

        const schedule = await scheduler.registerSequenceSchedule(nowRequest);

        expect(schedule).toMatchObject({ id: expect.any(String), status: 'pending' });
        expect(localGitService.schedules()[0].id).toBe(schedule.id);
        expect(actionRunnerService.loadRootAction).not.toHaveBeenCalled();
        expect(localGitService.loadProject).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(actionRunnerService.start).toHaveBeenCalledOnce());
        expect(localGitService.schedules()[0].status).toBe('running');
        actionStarted.resolve('sequence-run-1');
    });

    it('rejects a malformed request without persisting it', async () => {
        const localGitService = createLocalGitService([]);
        const scheduler = createScheduler(localGitService, { actionRunnerService: createSequenceRunner() });
        await startProject(scheduler, localGitService);

        await expect(scheduler.registerSequenceSchedule({ ...nowRequest, cardInternalIds: [] })).rejects.toThrow('Missing sequence schedule cardInternalIds');
        await expect(scheduler.registerSequenceSchedule({ ...nowRequest, worktreeBranch: '' })).rejects.toThrow('Missing sequence worktree branch');
        expect(localGitService.saveActionSchedules).not.toHaveBeenCalled();
    });

    it('fails the persisted sequence when activation fails after registration', async () => {
        const localGitService = createLocalGitService([]);
        const actionRunnerService = createSequenceRunner();
        actionRunnerService.loadRootAction.mockRejectedValue(new Error('Unknown action: implement'));
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);

        const schedule = await scheduler.registerSequenceSchedule(nowRequest);

        expect(schedule.status).toBe('pending');
        await vi.waitFor(() => expect(localGitService.schedules()[0]).toMatchObject({ failure: 'Unknown action: implement', status: 'failed' }));
        expect(actionRunnerService.start).not.toHaveBeenCalled();
    });

    it.each(['2', 'invalid', '', '\n  - 2'])('fails activation for an existing card assignment %s', async (worktree) => {
        const localGitService = createLocalGitService([]);
        localGitService.loadProject.mockResolvedValue({
            files: [{
                content: `---\nid: F_022\ninternalId: card-022\nstatus: ready\ntitle: Card\nworktree: ${worktree}\n---\n`,
                path: 'cards/card.md',
            }],
        });
        const actionRunnerService = createSequenceRunner();
        const scheduler = createScheduler(localGitService, { actionRunnerService });
        await startProject(scheduler, localGitService);

        await scheduler.registerSequenceSchedule(nowRequest);

        await vi.waitFor(() => expect(localGitService.schedules()[0]).toMatchObject({
            failure: expect.stringContaining('already has a worktree assignment'),
            status: 'failed',
        }));
        expect(actionRunnerService.start).not.toHaveBeenCalled();
    });

    it('persists optional checkout assignment for a future sequence without resolving it', async () => {
        const localGitService = createLocalGitService([]);
        const worktreeService = { getRecords: vi.fn(() => []), resolveBranch: vi.fn() };
        const scheduler = createScheduler(localGitService, { worktreeService });
        await startProject(scheduler, localGitService);
        await scheduler.registerSequenceSchedule({
            actionId: 'implement', cardInternalIds: ['card-022'], readyState: 'ready',
            trigger: { timestamp: '2026-07-06T11:00:00Z', type: 'at' }, worktreeBranch: 'selected',
        });
        expect(localGitService.schedules()[0]).toMatchObject({ status: 'pending', worktreeBranch: 'selected' });
        expect(worktreeService.resolveBranch).not.toHaveBeenCalled();
    });
});

function createWaitingSchedule(conversationId = 'agent-waiting') {
    const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });

    return { ...schedule, conversationId, status: 'running' };
}

function createRecoveryHarness(schedule, conversationStatus) {
    const localGitService = createLocalGitService([schedule]);
    localGitService.activityConversationReference = vi.fn((_projectFolder, _origin, conversationId) => (
        `design/activity/card__card-022.json#conversation=${conversationId}`
    ));
    localGitService.loadAgentConversation = vi.fn(async () => {
        if (!conversationStatus) throw new Error('Unknown agent conversation');

        return {
            actionId: schedule.actionId,
            cardInternalId: schedule.context?.cardInternalId ?? schedule.cardInternalIds?.[schedule.currentIndex] ?? null,
            id: schedule.conversationId,
            status: conversationStatus,
        };
    });
    const runCompletions = new Map();
    const actionRunnerService = {
        cancel: vi.fn(),
        start: vi.fn(async (_request, options) => options.runId),
        startProject: vi.fn(),
        subscribe: vi.fn(),
        wait: vi.fn((runId) => {
            if (!runCompletions.has(runId)) runCompletions.set(runId, createDeferred());

            return runCompletions.get(runId).promise;
        }),
    };
    const errorReporter = vi.fn();
    const scheduler = createScheduler(localGitService, { actionRunnerService, errorReporter });
    const publishRunEvent = (event) => actionRunnerService.subscribe.mock.calls[0][0](event);

    return { actionRunnerService, errorReporter, localGitService, publishRunEvent, runCompletions, scheduler };
}

function agentStartedEvent(conversationId, runId) {
    return { runId, type: 'update', update: { conversation: { id: conversationId }, kind: 'agentStarted' } };
}

describe('ActionSchedulerService conversation recovery', () => {
    it('persists the conversation of a started action schedule run', async () => {
        const schedule = createSchedule('schedule-1', 'implement', { timestamp: '2026-07-06T09:59:00.000Z', type: 'at' });
        const harness = createRecoveryHarness(schedule, 'waitingForInput');
        await startProject(harness.scheduler, harness.localGitService);

        void harness.scheduler.fireSchedule(schedule.id);
        await vi.waitFor(() => expect(harness.actionRunnerService.wait).toHaveBeenCalledOnce());

        const { conversationId } = harness.actionRunnerService.start.mock.calls[0][0].runInput;
        expect(conversationId).toMatch(/^agent-/u);
        expect(harness.localGitService.schedules()).toEqual([{ ...schedule, conversationId, status: 'running' }]);
    });

    it.each(['waitingForInput', 'running'])('keeps an interrupted schedule running while its conversation is %s', async (conversationStatus) => {
        const schedule = createWaitingSchedule();
        const harness = createRecoveryHarness(schedule, conversationStatus);

        await startProject(harness.scheduler, harness.localGitService);

        expect(harness.localGitService.schedules()).toEqual([schedule]);
        expect(harness.localGitService.activityConversationReference).toHaveBeenCalledWith(
            harness.scheduler.projectFolder,
            { cardInternalId: 'card-022', kind: 'card' },
            'agent-waiting',
        );
        expect(harness.errorReporter).not.toHaveBeenCalled();
    });

    it.each([
        ['completed', 'conversation agent-waiting is completed'],
        [null, 'conversation agent-waiting could not be loaded: Unknown agent conversation'],
    ])('fails an interrupted schedule whose conversation is %s', async (conversationStatus, failure) => {
        const schedule = createWaitingSchedule();
        const harness = createRecoveryHarness(schedule, conversationStatus);

        await startProject(harness.scheduler, harness.localGitService);

        expect(harness.localGitService.schedules()).toEqual([{ ...schedule, status: 'failed' }]);
        const message = `Action schedule schedule-1 could not recover its interrupted run (${failure}) and was marked failed`;
        expect(harness.errorReporter).toHaveBeenCalledWith(expect.objectContaining({ message }));
    });

    it('adopts a continued run of its conversation and applies the run result', async () => {
        const schedule = createWaitingSchedule();
        const harness = createRecoveryHarness(schedule, 'waitingForInput');
        await startProject(harness.scheduler, harness.localGitService);

        harness.publishRunEvent(agentStartedEvent('agent-other', 'other-run'));
        harness.publishRunEvent(agentStartedEvent('agent-waiting', 'continued-run'));
        await vi.waitFor(() => expect(harness.actionRunnerService.wait).toHaveBeenCalledWith('continued-run'));
        harness.runCompletions.get('continued-run').resolve({ failure: null, runId: 'continued-run', status: 'completed' });

        await vi.waitFor(() => expect(harness.localGitService.schedules()).toEqual([{ ...schedule, status: 'completed' }]));
        expect(harness.actionRunnerService.wait).toHaveBeenCalledOnce();
    });

    it.each(['completed', 'cancelled'])('sets the schedule %s when its waiting conversation is closed', async (status) => {
        const schedule = createWaitingSchedule();
        const harness = createRecoveryHarness(schedule, 'waitingForInput');
        await startProject(harness.scheduler, harness.localGitService);

        await harness.scheduler.handleConversationClosed('agent-other', status);
        expect(harness.localGitService.schedules()).toEqual([schedule]);
        await harness.scheduler.handleConversationClosed('agent-waiting', status);

        expect(harness.localGitService.schedules()).toEqual([{ ...schedule, status }]);
    });

    it('finishes a waiting sequence step with the result of an unadopted run on its conversation', async () => {
        const schedule = {
            actionCompleted: false, actionId: 'implement', cardInternalIds: ['card-022'], conversationId: 'agent-waiting',
            createdAt: '2026-07-06T09:00:00.000Z', currentIndex: 0, currentRunId: 'original-run', failure: null, id: 'sequence-1',
            kind: 'sequence', readyState: 'ready', readyStateMet: true, status: 'running', trigger: { type: 'now' },
        };
        const harness = createRecoveryHarness(schedule, 'running');
        harness.actionRunnerService.listActiveRuns = vi.fn(() => []);
        harness.actionRunnerService.loadRootAction = vi.fn(async () => ({ type: 'command' }));
        let rejectWait = () => undefined;
        const waitFailure = new Promise((_resolve, reject) => {
            rejectWait = reject;
        });
        harness.actionRunnerService.wait.mockReturnValueOnce(waitFailure);
        await startProject(harness.scheduler, harness.localGitService);
        await vi.waitFor(() => expect(harness.actionRunnerService.wait).toHaveBeenCalledWith('original-run'));

        harness.publishRunEvent(agentStartedEvent('agent-waiting', 'original-run'));
        rejectWait(new Error('Unknown action run: original-run'));
        await vi.waitFor(() => expect(harness.localGitService.schedules()[0].currentRunId).toBeNull());
        harness.publishRunEvent({ message: null, runId: 'other-run', status: 'completed', type: 'run' });
        expect(harness.localGitService.schedules()[0]).toMatchObject({ actionCompleted: false, status: 'running' });
        harness.publishRunEvent({ message: null, runId: 'original-run', status: 'completed', type: 'run' });

        await vi.waitFor(() => expect(harness.localGitService.schedules()[0]).toMatchObject({ actionCompleted: true, status: 'completed' }));
        expect(harness.actionRunnerService.wait).toHaveBeenCalledOnce();
    });
});
