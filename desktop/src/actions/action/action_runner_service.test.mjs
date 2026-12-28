import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { ActionRunnerService, allocateActionRunId } = require('./action_runner_service');
const { ActionWorktreeRunService } = require('./action_worktree_run_service');
const { WorktreeService } = require('../../git/worktree_service');

const context = { cardInternalId: 'card-010', file: 'design/F-010.md', kind: 'card', state: 'design', type: 'feature' };
const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
const diagramFooter = 'Create diagram JSON output and save it to {{diagram-file}}.';
const agentSelection = {
    activeAgent: 'codex',
    permissionMode: 'ask-for-approval',
    settingsByAgent: { codex: { model: 'gpt-5.5', thinkingLevel: 'none' } },
};

function actionFile(id, overrides = {}) {
    return {
        content: JSON.stringify({
            command: id,
            description: `${id} description`,
            id,
            label: id,
            type: 'command',
            ...overrides,
        }),
        path: `actions/${id}.json`,
    };
}

function missingFileError(actionPath) {
    const error = new Error(`ENOENT: no such file or directory, open '${actionPath}'`);
    error.code = 'ENOENT';

    return error;
}

function createRunner(actionFiles = [actionFile('main')], overrides = {}) {
    const appendActionRunHistory = vi.fn(async () => []);
    const localGitService = {
        appendActionActivity: vi.fn(async (_project, projectFolder, _origin, record) => {
            const entry = {
                ...record.details,
                completedAt: record.completedAt,
                ...(record.rootConversationId ? { rootConversationId: record.rootConversationId } : {}),
                startedAt: record.startedAt,
                status: record.status,
            };
            await appendActionRunHistory(project, { actionId: record.rootActionId, context, projectFolder }, entry);

            return { relativePath: 'design/activity/card__card-010.json' };
        }),
        appendActionRunHistory,
        activityConversationReference: vi.fn((_projectFolder, _origin, conversationId) => `design/activity/card__card-010.json#conversation=${conversationId}`),
        loadActionFile: vi.fn(async (_project, actionPath) => {
            const file = actionFiles.find(({ path }) => path === actionPath);
            if (!file) throw missingFileError(actionPath);

            return file;
        }),
        loadActionFiles: vi.fn(async () => actionFiles),
        loadAgentConversation: vi.fn(),
        loadFile: vi.fn(async () => ({ content: '---\ntitle: Card\n---\n# Card', path: context.file })),
        loadProjectConfig: vi.fn(async () => ({ states: [{ state: 'design' }, { state: 'ready' }] })),
        splitActivityConversation: vi.fn(async (_project, reference, messageId, providerSessions) => ({id: 'split-conversation', messageId, path: `${reference}-split`, providerSessions})),
    };
    const commandRunner = vi.fn(async (_project, command) => ({ command, exitCode: 0, stderr: '', stdout: command }));
    const agentRunnerService = { forkProviderSession: vi.fn(), start: vi.fn(), stop: vi.fn() };
    const usageMetricsService = overrides.usageMetricsService ?? { startProject: vi.fn() };
    const actionWorktreeRunService = {
        execute: vi.fn(async (primaryProject, _action, _context, execute) => ({
            ...await execute(primaryProject),
            branch: primaryProject.branch,
            runWorktree: null,
            repositoryRoot: primaryProject.rootPath,
        })),
        resolve: vi.fn(async (primaryProject) => ({ runProject: primaryProject, runWorktree: null })),
        runWithCardLock: vi.fn(async (_primaryProject, _context, operation) => operation()),
    };
    const runner = new ActionRunnerService({
        actionWorktreeRunService,
        agentConfigProvider: () => ({ agentProfiles: [], agentSelection }),
        agentRunnerService,
        commandRunner,
        localGitService,
        usageMetricsService,
        ...overrides,
    });
    runner.startProject(project, { actionsFolder: 'actions', activeCardsFolder: 'design/feature_descriptions', diagramFooter, diagramsFolder: 'design/diagrams', projectFolder: 'design', releasesFolder: 'design/releases' }, [{ state: 'design' }, { state: 'ready' }]);

    return { actionWorktreeRunService, agentRunnerService, commandRunner, localGitService, runner, usageMetricsService };
}

async function runToCompletion(runner, request = { actionId: 'main', context, runInput: {} }) {
    const runId = await runner.start(request);

    return runner.wait(runId);
}

describe('ActionRunnerService', () => {
    it('forks Codex at selected turn and starts Claude from truncated context before persisting split', async () => {
        const { agentRunnerService, localGitService, runner } = createRunner();
        const reference = 'design/activity/card__card-010.json#conversation=source';
        const entries = [
            { content: 'First', id: 'message-1', kind: 'message', providerTurnId: 'turn-1', role: 'user', timestamp: 'now' },
            { agent: 'codex', content: 'Answer', id: 'message-2', kind: 'message', providerTurnId: 'turn-1', role: 'assistant', timestamp: 'now' },
            { content: 'Second', id: 'message-3', kind: 'message', providerTurnId: 'turn-2', role: 'user', timestamp: 'now' },
            { agent: 'codex', content: 'Later', id: 'message-4', kind: 'message', providerTurnId: 'turn-2', role: 'assistant', timestamp: 'now' },
        ];
        localGitService.loadAgentConversation.mockResolvedValue({
            actionId: 'main', cardInternalId: 'card-010', entries, id: 'source', path: reference,
            providerSessions: [
                { agent: 'codex', conversationId: 'codex-source', synchronizedThroughMessageId: 'message-4' },
                { agent: 'claude', conversationId: 'claude-source', synchronizedThroughMessageId: 'message-4' },
            ],
            status: 'waitingForInput',
        });
        agentRunnerService.forkProviderSession
            .mockResolvedValueOnce('codex-split')
            .mockResolvedValueOnce('claude-split');

        const split = await runner.splitConversation(reference, 'message-2');

        expect(agentRunnerService.forkProviderSession).toHaveBeenNthCalledWith(1, project, expect.objectContaining({agent: 'codex', nativeFork: false, providerTurnId: 'turn-1', sourceConversationId: 'codex-source'}));
        expect(agentRunnerService.forkProviderSession).toHaveBeenNthCalledWith(2, project, expect.objectContaining({
            agent: 'claude', contextInput: expect.stringContaining('Answer'), nativeFork: false,
            sourceConversationId: 'claude-source',
        }));
        expect(localGitService.splitActivityConversation).toHaveBeenCalledWith(
            project,
            reference,
            'message-2',
            [
                expect.objectContaining({ agent: 'codex', conversationId: 'codex-split', synchronizedThroughMessageId: 'message-2' }),
                expect.objectContaining({ agent: 'claude', conversationId: 'claude-split', synchronizedThroughMessageId: 'message-2' }),
            ],
        );
        expect(split.id).toBe('split-conversation');
    });

    it('uses native Claude fork at synchronized endpoint', async () => {
        const { agentRunnerService, localGitService, runner } = createRunner();
        const reference = 'design/activity/card__card-010.json#conversation=source';
        localGitService.loadAgentConversation.mockResolvedValue({
            entries: [{ agent: 'claude', content: 'Done', id: 'message-1', kind: 'message', role: 'assistant', timestamp: 'now' }],
            id: 'source', path: reference,
            providerSessions: [{ agent: 'claude', conversationId: 'claude-source', synchronizedThroughMessageId: 'message-1' }],
            status: 'waitingForInput',
        });
        agentRunnerService.forkProviderSession.mockResolvedValue('claude-split');

        await runner.splitConversation(reference, 'message-1');

        expect(agentRunnerService.forkProviderSession).toHaveBeenCalledWith(project, expect.objectContaining({agent: 'claude', nativeFork: true, sourceConversationId: 'claude-source'}));
    });

    it('splits without the provider session of a removed account', async () => {
        const { agentRunnerService, localGitService, runner } = createRunner();
        const reference = 'design/activity/card__card-010.json#conversation=source';
        const removedAccountId = '0f8fad5b-d9cb-469f-a165-70867728950e';
        localGitService.loadAgentConversation.mockResolvedValue({
            entries: [{ agent: 'claude', content: 'Done', id: 'message-1', kind: 'message', role: 'assistant', timestamp: 'now' }],
            id: 'source', path: reference,
            providerSessions: [
                { accountId: removedAccountId, agent: 'codex', conversationId: 'codex-source', synchronizedThroughMessageId: 'message-1' },
                { agent: 'claude', conversationId: 'claude-source', synchronizedThroughMessageId: 'message-1' },
            ],
            status: 'waitingForInput',
        });
        agentRunnerService.forkProviderSession.mockResolvedValue('claude-split');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

        try {
            await runner.splitConversation(reference, 'message-1');
        } finally {
            warn.mockRestore();
        }

        expect(agentRunnerService.forkProviderSession).toHaveBeenCalledTimes(1);
        expect(agentRunnerService.forkProviderSession).toHaveBeenCalledWith(project, expect.objectContaining({ agent: 'claude' }));
        expect(localGitService.splitActivityConversation).toHaveBeenCalledWith(
            project, reference, 'message-1', [expect.objectContaining({ agent: 'claude', conversationId: 'claude-split' })],
        );
    });

    it('does not persist split when provider fork fails', async () => {
        const { agentRunnerService, localGitService, runner } = createRunner();
        const reference = 'design/activity/card__card-010.json#conversation=source';
        localGitService.loadAgentConversation.mockResolvedValue({
            entries: [{ content: 'First', id: 'message-1', kind: 'message', providerTurnId: 'turn-1', role: 'user', timestamp: 'now' }],
            id: 'source', path: reference,
            providerSessions: [{ agent: 'codex', conversationId: 'codex-source', synchronizedThroughMessageId: 'message-1' }],
            status: 'waitingForInput',
        });
        agentRunnerService.forkProviderSession.mockRejectedValue(new Error('fork failed'));

        await expect(runner.splitConversation(reference, 'message-1')).rejects.toThrow('fork failed');
        expect(localGitService.splitActivityConversation).not.toHaveBeenCalled();
    });

    it('rejects sequence checkout ownership supplied by an ordinary action request', async () => {
        const { runner } = createRunner();
        const request = { actionId: 'main', context: { ...context, sequenceId: 'sequence', sequenceCheckoutPath: 'C:/checkout' } };
        await expect(runner.start(request)).rejects.toThrow('requires its scheduler owner');
        await expect(runner.start(request, { sequenceId: 'other' })).rejects.toThrow('requires its scheduler owner');
        const runId = await runner.start(request, { sequenceId: 'sequence' });
        await expect(runner.wait(runId)).resolves.toMatchObject({ status: 'completed' });
    });

    it('keeps version placeholder in prepared editable prompt until execution', async () => {
        const files = [actionFile('main', { command: undefined, prompt: 'Ship {{version}}', type: 'agent', userInput: { type: 'version' } })];
        const { runner } = createRunner(files);

        await expect(runner.prepareActionPrompt({ actionId: 'main', context })).resolves.toEqual({ prompt: 'Ship {{version}}' });
    });
    it('requests one version before linked commands and reuses it throughout the run', async () => {
        const files = [
            actionFile('main', { command: 'main {{version}}', onBefore: ['before'], onAfter: ['after'] }),
            actionFile('before', { command: 'before {{version}}', userInput: { type: 'version', prompt: 'Which release?' } }),
            actionFile('after', { command: 'after {{version}}', userInput: { type: 'version' } }),
        ];
        const { commandRunner, runner } = createRunner(files);
        const events = [];
        runner.subscribe((event) => events.push(event));

        const runId = await runner.start({ actionId: 'main', context, runInput: {} });
        await vi.waitFor(() => expect(events.some(({ type }) => type === 'inputRequest')).toBe(true));
        expect(commandRunner).not.toHaveBeenCalled();
        expect(events.filter(({ type }) => type === 'inputRequest')).toHaveLength(1);
        expect(events.find(({ type }) => type === 'inputRequest').prompt).toBe('Which release?');
        expect(events.find(({ type }) => type === 'inputRequest').inputType).toBe('version');

        expect(() => runner.answerInput(runId, { type: 'other', value: '1.0' })).toThrow('Unexpected action input type');
        expect(() => runner.answerInput(runId, { type: 'version', value: '   ' })).toThrow('Version must contain non-whitespace text');
        runner.answerInput(runId, { type: 'version', value: 'release candidate 2' });
        expect(() => runner.answerInput(runId, { type: 'version', value: 'late' })).toThrow('No pending input request');
        await expect(runner.wait(runId)).resolves.toMatchObject({ status: 'completed' });
        expect(commandRunner.mock.calls.map(([, command]) => command)).toEqual([
            'before release candidate 2', 'main release candidate 2', 'after release candidate 2',
        ]);
    });

    it('cancels a pending version without executing and rejects a late answer', async () => {
        const { commandRunner, runner } = createRunner([actionFile('main', { userInput: { type: 'version' } })]);
        const runId = await runner.start({ actionId: 'main', context, runInput: {} });
        await vi.waitFor(() => expect(runner.runs.get(runId)?.pendingInput).not.toBeNull());

        runner.cancel(runId);
        await expect(runner.wait(runId)).resolves.toMatchObject({ status: 'cancelled' });
        expect(commandRunner).not.toHaveBeenCalled();
        expect(() => runner.answerInput(runId, { type: 'version', value: '1.0' })).toThrow();
    });

    it('fails unattended version runs before effects unless a version is supplied', async () => {
        const { commandRunner, runner } = createRunner([actionFile('main', { command: 'ship {{version}}', userInput: { type: 'version' } })]);
        await expect(runner.start({ actionId: 'main', context, runInput: {} }, { interactive: false }))
            .rejects.toThrow('Unattended action requires a supplied version');
        expect(commandRunner).not.toHaveBeenCalled();

        const runId = await runner.start({ actionId: 'main', context, runInput: { version: '1.0 beta' } }, { interactive: false });
        await expect(runner.wait(runId)).resolves.toMatchObject({ status: 'completed' });
        expect(commandRunner).toHaveBeenCalledWith(expect.anything(), 'ship 1.0 beta', expect.anything(), expect.anything());
    });
    it('binds usage metrics to primary project before any worktree run starts', () => {
        const { usageMetricsService } = createRunner();

        expect(usageMetricsService.startProject).toHaveBeenCalledWith(project, 'design');
    });

    it('starts a run with a scheduler-reserved run ID', async () => {
        const { runner } = createRunner();
        const runId = allocateActionRunId();

        await expect(runner.start(
            { actionId: 'main', context, runInput: {} },
            { interactive: false, runId },
        )).resolves.toBe(runId);
        await expect(runner.wait(runId)).resolves.toMatchObject({ runId, status: 'completed' });
    });

    it('returns a root agent run ID only after its first conversation save', async () => {
        const files = [actionFile('main', { agent: 'codex', command: undefined, prompt: 'Run', type: 'agent' })];
        const checkpoint = Promise.withResolvers();
        const { agentRunnerService, runner } = createRunner(files);
        agentRunnerService.start.mockImplementation(async (_project, request, _onEvent, onComplete, _onError, onConversationSaved) => {
            await checkpoint.promise;
            onConversationSaved();
            onComplete(0, {
                changedPaths: [], conversation: { id: request.conversationId }, missingSession: false,
                reference: 'conversation.json', stderr: '', stdout: '', turnStarted: true,
            });

            return { runId: 'agent-turn-1' };
        });

        const starting = runner.start({ actionId: 'main', context, runInput: { conversationId: 'conversation-1' } });
        await vi.waitFor(() => expect(agentRunnerService.start).toHaveBeenCalledOnce());
        await expect(Promise.race([starting, Promise.resolve('pending')])).resolves.toBe('pending');

        checkpoint.resolve();
        const runId = await starting;
        expect(runId).toMatch(/^action-/u);
        await expect(runner.wait(runId)).resolves.toMatchObject({ status: 'completed' });
    });

    it('rejects a root agent start when its first conversation save fails', async () => {
        const files = [actionFile('main', { agent: 'codex', command: undefined, prompt: 'Run', type: 'agent' })];
        const { agentRunnerService, runner } = createRunner(files);
        agentRunnerService.start.mockRejectedValue(new Error('Conversation save failed'));

        await expect(runner.start({ actionId: 'main', context, runInput: { conversationId: 'conversation-1' } }))
            .rejects.toThrow('Conversation save failed');
    });

    it('starts an empty for-each run without waiting for a conversation save', async () => {
        const files = [actionFile('main', { agent: 'codex', command: undefined, prompt: 'Run', type: 'agent' })];
        const { runner } = createRunner(files);
        const execute = vi.fn();
        runner.agentExecutor = { execute };
        const forEach = { failurePolicy: 'logAndContinue', fileName: 'records.json', mode: 'addPrompt', value: [] };

        const runId = await runner.start({ actionId: 'main', context, runInput: { forEach } });

        await expect(runner.wait(runId)).resolves.toMatchObject({ status: 'completed' });
        expect(execute).not.toHaveBeenCalled();
    });

    it('keeps trying for-each records until one saves the initial conversation', async () => {
        const files = [actionFile('main', { agent: 'codex', command: undefined, prompt: 'Run', type: 'agent' })];
        const { runner } = createRunner(files);
        const execute = vi.fn()
            .mockRejectedValueOnce(new Error('First record failed before startup'))
            .mockImplementationOnce(async (input) => {
                input.onConversationSaved();

                return {
                    agent: 'codex', changedPaths: [], command: ['codex'], conversationId: 'conversation-2',
                    conversationIds: ['conversation-2'], exitCode: 0, model: 'gpt-5.5', permissionMode: 'ask-for-approval',
                    prompt: 'Run', reference: 'conversation.json', stderr: '', stdout: '', thinkingLevel: 'none',
                };
            });
        runner.agentExecutor = { execute };
        const forEach = { failurePolicy: 'logAndContinue', fileName: 'records.json', mode: 'addPrompt', value: [1, 2] };

        const runId = await runner.start({ actionId: 'main', context, runInput: { forEach } });

        await expect(runner.wait(runId)).resolves.toMatchObject({ status: 'completed' });
        expect(execute).toHaveBeenCalledTimes(2);
    });

    it('reports the first real error when every for-each record fails before startup', async () => {
        const files = [actionFile('main', { agent: 'codex', command: undefined, prompt: 'Run', type: 'agent' })];
        const { runner } = createRunner(files);
        const execute = vi.fn()
            .mockRejectedValueOnce(new Error('First record failed before startup'))
            .mockRejectedValueOnce(new Error('Second record failed before startup'));
        runner.agentExecutor = { execute };
        const forEach = { failurePolicy: 'logAndContinue', fileName: 'records.json', mode: 'addPrompt', value: [1, 2] };

        await expect(runner.start({ actionId: 'main', context, runInput: { forEach } }))
            .rejects.toThrow('First record failed before startup');
        expect(execute).toHaveBeenCalledTimes(2);
    });

    it('reserves a root agent conversation without creating its activity file', async () => {
        const files = [actionFile('main', { agent: 'codex', command: undefined, prompt: 'Run', type: 'agent' })];
        const { runner } = createRunner(files);

        const reservation = await runner.reserveConversation({ actionId: 'main', context, runInput: { conversationId: 'agent-client' } });

        expect(reservation.activityPath).toBe('design/activity/card__card-010.json');
        expect(reservation.conversationId).toBe('agent-client');
        expect(reservation.reference).toBe(`design/activity/card__card-010.json#conversation=${reservation.conversationId}`);
    });

    it('reserves project-origin conversations for diagram and non-card file contexts', async () => {
        const files = [actionFile('main', { agent: 'codex', command: undefined, prompt: 'Run', type: 'agent' })];
        const { localGitService, runner } = createRunner(files);

        await expect(runner.reserveConversation({ actionId: 'main', context: { diagramId: 'diagram-1', kind: 'diagram', type: 'root' }, runInput: {} }))
            .resolves.toMatchObject({ activityPath: 'design/activity/card__card-010.json' });
        await expect(runner.reserveConversation({ actionId: 'main', context: { file: 'design/notes.md', kind: 'file' }, runInput: {} }))
            .resolves.toMatchObject({ activityPath: 'design/activity/card__card-010.json' });

        expect(localGitService.activityConversationReference.mock.calls.map(([, origin]) => origin))
            .toEqual([{ kind: 'project' }, { kind: 'project' }]);
    });

    const releasedContext = {
        ...context,
        file: 'design/releases/v1/F-010.md',
    };

    it('rejects new and continued runs for released cards while archived cards remain runnable', async () => {
        const { commandRunner, runner } = createRunner();

        await expect(runner.start({ actionId: 'main', context: releasedContext, runInput: {} }))
            .rejects.toThrow('Released cards are read-only. Create a new card for more work.');
        await expect(runner.start({
            actionId: 'main',
            context: releasedContext,
            runInput: { continueFrom: 'design/releases/v1/card__card-010.json#conversation=conversation-1' },
        })).rejects.toThrow('Released cards are read-only. Create a new card for more work.');
        expect(commandRunner).not.toHaveBeenCalled();

        await expect(runToCompletion(runner, {
            actionId: 'main',
            context: { ...context, file: 'design/archived/F-010.md' },
            runInput: {},
        })).resolves.toMatchObject({ status: 'completed' });
    });

    it('rejects restart before changing the old run', async () => {
        const { runner } = createRunner();
        const oldRun = { completion: Promise.resolve({ failure: null, status: 'completed' }), finishAgent: vi.fn() };
        runner.runs.set('old-run', oldRun);

        await expect(runner.restart('old-run', {
            actionId: 'main',
            context: releasedContext,
            runInput: { prompt: 'More work' },
        })).rejects.toThrow('Released cards are read-only. Create a new card for more work.');
        expect(oldRun.finishAgent).not.toHaveBeenCalled();
    });

    it('rejects prompt preparation for released cards', async () => {
        const { actionWorktreeRunService, runner } = createRunner();

        await expect(runner.prepareActionPrompt({ actionId: 'main', context: releasedContext }))
            .rejects.toThrow('Released cards are read-only. Create a new card for more work.');
        expect(actionWorktreeRunService.resolve).not.toHaveBeenCalled();
    });

    it('finishes and persists old run before starting its replacement', async () => {
        const { promise, resolve } = Promise.withResolvers();
        const { runner } = createRunner();
        const oldRun = { completion: promise, finishAgent: vi.fn() };
        const request = { actionId: 'main', context, runInput: { continueFrom: 'conversation.json', prompt: 'next' } };
        const start = vi.spyOn(runner, 'start').mockResolvedValue('new-run');
        runner.runs.set('old-run', oldRun);

        const restarting = runner.restart('old-run', request);
        expect(oldRun.finishAgent).toHaveBeenCalledOnce();
        expect(start).not.toHaveBeenCalled();

        resolve({ failure: null, status: 'completed' });
        await expect(restarting).resolves.toBe('new-run');
        expect(start).toHaveBeenCalledWith(request);
    });

    it('restarts a completed run after wait without consuming recovery', async () => {
        const { runner } = createRunner();
        const request = { actionId: 'main', context, runInput: {} };
        const runId = await runner.start(request);
        await runner.wait(runId);
        const replacement = await runner.restart(runId, request);

        expect(replacement).not.toBe(runId);
        await expect(runner.wait(replacement)).resolves.toMatchObject({ status: 'completed' });
        expect(runner.loadRunRecoverySnapshot([runId]).terminalResults).toMatchObject([{ runId, status: 'completed' }]);
    });

    it('rejects restart after cancellation without starting a replacement', async () => {
        const { runner } = createRunner([actionFile('main', { userInput: { type: 'version' } })]);
        const request = { actionId: 'main', context, runInput: {} };
        const runId = await runner.start(request);
        runner.cancel(runId);
        await runner.wait(runId);
        const start = vi.spyOn(runner, 'start');

        await expect(runner.restart(runId, request)).rejects.toThrow('Action cancelled');
        expect(start).not.toHaveBeenCalled();
    });

    it('reports the retained status when no failure message exists', async () => {
        const { runner } = createRunner();
        const request = { actionId: 'main', context, runInput: {} };
        const result = { failure: null, runId: 'old-run', status: 'cancelled' };
        runner.recoveryRunResults.set(result.runId, { expiresAt: Infinity, result });

        await expect(runner.restart(result.runId, request)).rejects.toThrow('Action run could not be restarted after cancelled');
    });

    it('rejects restart of an unknown run', async () => {
        const { runner } = createRunner();
        const request = { actionId: 'main', context, runInput: {} };
        await expect(runner.restart('unknown', request)).rejects.toThrow('Unknown action run: unknown');
    });

    it('does not overlap or restart after old run persistence fails', async () => {
        const { promise, resolve } = Promise.withResolvers();
        const { runner } = createRunner();
        const oldRun = { completion: promise, finishAgent: vi.fn() };
        const request = { actionId: 'main', context, runInput: { continueFrom: 'conversation.json', prompt: 'next' } };
        const start = vi.spyOn(runner, 'start').mockResolvedValue('new-run');
        runner.runs.set('old-run', oldRun);

        const restarting = runner.restart('old-run', request);
        await expect(runner.restart('old-run', request)).rejects.toThrow('restart already in progress');
        resolve({ failure: 'history write failed', status: 'failed' });

        await expect(restarting).rejects.toThrow('history write failed');
        expect(start).not.toHaveBeenCalled();
    });

    it('returns ordered events for active runs only', () => {
        const { runner } = createRunner();
        const firstEvent = { runId: 'run-1', sequence: 1, type: 'run' };
        const secondEvent = { runId: 'run-1', sequence: 2, type: 'agentState' };
        runner.runEvents.set('run-1', []);

        runner.publish(firstEvent);
        runner.publish(secondEvent);
        const { activeRunEvents: events } = runner.loadRunRecoverySnapshot([]);
        events[0].sequence = 99;

        expect(events).toEqual([{ ...firstEvent, sequence: 99 }, secondEvent]);
        expect(runner.loadRunRecoverySnapshot([]).activeRunEvents).toEqual([firstEvent, secondEvent]);
    });

    it('forwards primary card-state changes to ordinary and sequence runs', () => {
        const { runner } = createRunner();
        const firstRun = { context: {}, handleCardStateChange: vi.fn() };
        const secondRun = { context: { sequenceCheckoutPath: 'C:/sequence' }, handleCardStateChange: vi.fn() };
        runner.runs.set('first', firstRun);
        runner.runs.set('second', secondRun);

        runner.handleCardStateChange('card-1', 'ready');

        expect(firstRun.handleCardStateChange).toHaveBeenCalledWith('card-1', 'ready');
        expect(secondRun.handleCardStateChange).toHaveBeenCalledWith('card-1', 'ready');
    });

    it('forwards worktree card-state changes only to runs in that checkout', () => {
        const { runner } = createRunner();
        const primaryRun = { context: {}, handleCardStateChange: vi.fn() };
        const matchingSequenceRun = { context: { sequenceCheckoutPath: 'C:/sequence' }, handleCardStateChange: vi.fn() };
        const otherSequenceRun = { context: { sequenceCheckoutPath: 'C:/other' }, handleCardStateChange: vi.fn() };
        runner.runs.set('primary', primaryRun);
        runner.runs.set('matching-sequence', matchingSequenceRun);
        runner.runs.set('other-sequence', otherSequenceRun);

        runner.handleCardStateChange('card-1', 'ready', 'C:/sequence');

        expect(primaryRun.handleCardStateChange).not.toHaveBeenCalled();
        expect(matchingSequenceRun.handleCardStateChange).toHaveBeenCalledWith('card-1', 'ready');
        expect(otherSequenceRun.handleCardStateChange).not.toHaveBeenCalled();
    });

    it('requires project and collaborators before start', async () => {
        const runner = new ActionRunnerService({});

        await expect(runner.start({ actionId: 'main', context, runInput: {} })).rejects.toThrow('Action runner has no project');
        runner.startProject(project, { actionsFolder: 'actions', activeCardsFolder: 'design/feature_descriptions', diagramFooter, diagramsFolder: 'design/diagrams', projectFolder: 'design', releasesFolder: 'design/releases' }, [{ state: 'design' }, { state: 'ready' }]);
        await expect(runner.start({ actionId: 'main', context, runInput: {} })).rejects.toThrow('Action runner has no local Git service');
    });

    it.each([
        [undefined, 'Invalid project states'],
        [[{ state: '' }], 'Invalid project state'],
    ])('rejects invalid configured states on project start %#', async (states, message) => {
        const runner = new ActionRunnerService({});
        const paths = {
            actionsFolder: 'actions',
            activeCardsFolder: 'design/feature_descriptions',
            diagramFooter,
            diagramsFolder: 'design/diagrams',
            projectFolder: 'design',
            releasesFolder: 'design/releases',
        };

        await expect(runner.startProject(project, paths, states)).rejects.toThrow(message);
    });

    it('starts an unattended streaming action in a chain and waits for it to finish', async () => {
        const files = [
            actionFile('main', { command: 'main', onAfter: ['stream'] }),
            actionFile('stream', {
                command: undefined,
                prompt: 'wait for confirmation',
                streaming: true,
                type: 'agent',
            }),
        ];
        const { agentRunnerService, commandRunner, runner } = createRunner(files);
        let completeAgentRun;
        agentRunnerService.start.mockImplementation(async (_project, request, _onEvent, onComplete, _onError, onConversationSaved) => {
            onConversationSaved?.();
            completeAgentRun = () => onComplete(0, {
                changedPaths: [], conversation: { id: 'agent-1' }, missingSession: false,
                reference: 'conversation.json', stderr: '', stdout: '', turnStarted: true,
            });

            return { runId: 'agent-1' };
        });
        agentRunnerService.finish = vi.fn(() => completeAgentRun());

        const runId = await runner.start(
            { actionId: 'main', context, runInput: {} },
            { interactive: false },
        );
        await vi.waitFor(() => expect(agentRunnerService.start).toHaveBeenCalledOnce());
        expect(agentRunnerService.start.mock.calls[0][1].streaming).toBe(true);
        expect(commandRunner).toHaveBeenCalledOnce();
        expect(runner.runs.has(runId)).toBe(true);

        runner.finishAgentRun(runId);
        await expect(runner.wait(runId)).resolves.toMatchObject({ status: 'completed' });
        expect(agentRunnerService.finish).toHaveBeenCalledWith('agent-1');
    });

    it('rejects advancing a stale action run', () => {
        const { runner } = createRunner();

        expect(() => runner.advanceForEachRecord('missing-run')).toThrow();
    });

    it('returns current actions folder and clears readiness on stop', async () => {
        const { runner } = createRunner();

        expect(runner.requireActionsFolder()).toBe('actions');
        expect(runner.requireProjectFolder()).toBe('design');
        await runner.stop();
        expect(() => runner.requireActionsFolder()).toThrow('Action runner has no actions folder');
    });

    it('reads current selected definition before every start without rescanning all actions', async () => {
        const { commandRunner, localGitService, runner } = createRunner();

        await runToCompletion(runner);
        localGitService.loadActionFile.mockResolvedValueOnce(actionFile('renamed'));

        await expect(runner.start({ actionId: 'main', context, runInput: {} })).rejects.toThrow('Unknown action: main');
        expect(commandRunner).toHaveBeenCalledTimes(1);
        expect(localGitService.loadActionFiles).toHaveBeenCalledOnce();
        expect(localGitService.loadActionFile).toHaveBeenCalledTimes(2);
    });

    it('prepares a canonical prompt against the resolved worktree without starting run', async () => {
        const files = [actionFile('main', {
            command: undefined,
            needsWorkTree: true,
            prompt: 'Review {{card-file}} in {{worktree-folder}}; repository {{repository-folder}}; active {{active-cards-folder}}; project {{project-folder}}; releases {{releases-folder}}; actions {{actions-folder}}',
            trackFileChanges: true,
            type: 'agent',
        })];
        const { actionWorktreeRunService, agentRunnerService, localGitService, runner } = createRunner(files);
        const worktreeProject = { ...project, branch: 'feature', rootPath: 'C:/worktrees/2' };
        actionWorktreeRunService.resolve.mockResolvedValueOnce({ runProject: worktreeProject, runWorktree: 2 });

        await expect(runner.prepareActionPrompt({ actionId: 'main', context })).resolves.toEqual({prompt: `Review design/F-010.md in C:/worktrees/2; repository C:/repo; active ${path.resolve('C:/repo', 'design/feature_descriptions')}; project ${path.resolve('C:/repo', 'design')}; releases ${path.resolve('C:/repo', 'design/releases')}; actions ${path.resolve('C:/repo', 'actions')}`});
        expect(actionWorktreeRunService.resolve).toHaveBeenCalledWith(project, expect.objectContaining({ id: 'main' }), context, { forPrompt: true });
        expect(actionWorktreeRunService.execute).not.toHaveBeenCalled();
        expect(agentRunnerService.start).not.toHaveBeenCalled();
        expect(localGitService.appendActionActivity).not.toHaveBeenCalled();
    });

    it('prepares during rebase and runs the same edited prompt only after live validation succeeds', async () => {
        const record = { branch: 'feature', path: 'C:/worktrees/feature', valid: true };
        const worktreeService = new WorktreeService({ runGit: vi.fn() });
        worktreeService.project = { ...project, rootPath: path.resolve(project.rootPath) };
        worktreeService.records = [record];
        const rebaseError = new Error(`Linked worktree is currently being rebased: ${record.path}`);
        const liveCheck = vi.spyOn(worktreeService, 'resolveBranch').mockRejectedValue(rebaseError);
        const actionWorktreeRunService = new ActionWorktreeRunService({ worktreeService });
        const files = [actionFile('main', { command: undefined, prompt: 'Review {{worktree-folder}}', type: 'agent' })];
        const { agentRunnerService, runner } = createRunner(files, { actionWorktreeRunService });
        const assignedContext = { ...context, worktree: '6', worktreeBranch: record.branch };
        const request = { actionId: 'main', context: assignedContext };
        const prepared = await runner.prepareActionPrompt(request);
        expect(prepared.prompt).toBe(`Review ${record.path}`);
        expect(liveCheck).not.toHaveBeenCalled();
        expect(worktreeService.executeGit).not.toHaveBeenCalled();

        const runInput = { prompt: `${prepared.prompt} for errors` };
        await expect(runner.start({ ...request, runInput })).rejects.toThrow(rebaseError.message);
        expect(liveCheck).toHaveBeenCalledWith(project, record.branch);
        expect(agentRunnerService.start).not.toHaveBeenCalled();

        liveCheck.mockResolvedValue({ index: 1, record });
        agentRunnerService.start.mockImplementation(async (_project, agentRequest, _onEvent, onComplete, _onError, onConversationSaved) => {
            onConversationSaved();
            onComplete(0, {
                changedPaths: [], conversation: { id: agentRequest.actionId }, missingSession: false,
                reference: 'main.json', stderr: '', stdout: '', turnStarted: true,
            });

            return { runId: agentRequest.actionId };
        });
        await expect(runToCompletion(runner, { ...request, runInput })).resolves.toMatchObject({ status: 'completed' });
        expect(agentRunnerService.start.mock.calls[0][1].prompt).toBe(runInput.prompt);
    });

    it('prepares one diagram path, reuses it at start, and allocates a unique next path', async () => {
        const files = [actionFile('main', {
            appliesTo: { kind: 'diagram', type: 'root' },
            command: undefined,
            label: 'Project: overview',
            output: { kind: 'diagram' },
            prompt: 'Create overview',
            type: 'agent',
        })];
        const now = vi.fn(() => Date.parse('2026-08-31T14:25:30.123Z'));
        const { agentRunnerService, runner } = createRunner(files, { now });
        agentRunnerService.start.mockImplementation(async (_project, request, _onEvent, onComplete, _onError, onConversationSaved) => {
            onConversationSaved();
            onComplete(0, {
                changedPaths: [], conversation: { id: request.actionId }, missingSession: false,
                reference: `${request.actionId}.json`, stderr: '', stdout: '', turnStarted: true,
            });

            return { runId: request.actionId };
        });
        const diagramContext = { kind: 'diagram', type: 'root' };

        const prepared = await runner.prepareActionPrompt({ actionId: 'main', context: diagramContext });
        expect(prepared).toEqual({
            diagramPath: 'design/diagrams/Project-overview-20260831T142530123Z.json',
            prompt: `Create overview\n\nCreate diagram JSON output and save it to ${path.resolve('C:/repo', 'design/diagrams/Project-overview-20260831T142530123Z.json')}.`,
        });

        const result = await runToCompletion(runner, {
            actionId: 'main',
            context: diagramContext,
            runInput: { diagramPath: prepared.diagramPath, prompt: prepared.prompt },
        });
        expect(result).toMatchObject({ diagramPath: prepared.diagramPath, status: 'completed' });
        expect(agentRunnerService.start.mock.calls[0][1].prompt).toBe(prepared.prompt);

        await expect(runner.prepareActionPrompt({ actionId: 'main', context: diagramContext }))
            .resolves.toMatchObject({ diagramPath: 'design/diagrams/Project-overview-20260831T142530124Z.json' });
    });

    it('starts with captured reviewed text after diagram context changes', async () => {
        const files = [actionFile('main', {
            appliesTo: { kind: 'diagram', type: 'root' }, command: undefined,
            prompt: 'Implement:\n{{diagram-changes}}', type: 'agent',
        })];
        const { agentRunnerService, runner } = createRunner(files);
        agentRunnerService.start.mockImplementation(async (_project, request, _onEvent, onComplete, _onError, onConversationSaved) => {
            onConversationSaved();
            onComplete(0, {
                changedPaths: [], conversation: { id: request.actionId }, missingSession: false,
                reference: `${request.actionId}.json`, stderr: '', stdout: '', turnStarted: true,
            });

            return { runId: request.actionId };
        });
        const diagramContext = {diagramChanges: 'Reviewed change text', diagramId: 'diagram-1', kind: 'diagram', type: 'root'};
        const prepared = await runner.prepareActionPrompt({ actionId: 'main', context: diagramContext });

        diagramContext.diagramChanges = 'Later edited diagram text';
        await runToCompletion(runner, {actionId: 'main', context: diagramContext, runInput: { prompt: prepared.prompt }});

        expect(prepared.prompt).toBe('Implement:\nReviewed change text');
        expect(agentRunnerService.start.mock.calls[0][1].prompt).toBe('Implement:\nReviewed change text');
    });

    it('adds configured footer only to declared diagram output actions', async () => {
        const files = [
            actionFile('main', {appliesTo: { kind: 'diagram', type: 'root' }, command: undefined, onAfter: ['child'], output: { kind: 'diagram' }, prompt: 'Root', type: 'agent'}),
            actionFile('child', { command: undefined, prompt: 'Child', type: 'agent' }),
        ];
        const { agentRunnerService, runner } = createRunner(files);
        agentRunnerService.start.mockImplementation(async (_project, request, _onEvent, onComplete, _onError, onConversationSaved) => {
            onConversationSaved();
            onComplete(0, {
                changedPaths: [], conversation: { id: request.actionId }, missingSession: false,
                reference: `${request.actionId}.json`, stderr: '', stdout: '', turnStarted: true,
            });

            return { runId: request.actionId };
        });

        const result = await runToCompletion(runner, {actionId: 'main', context: { kind: 'diagram', type: 'root' }, runInput: { prompt: 'Root override' }});
        const prompts = agentRunnerService.start.mock.calls.map((call) => call[1].prompt);

        expect(result).toMatchObject({ diagramPath: expect.stringMatching(/^design\/diagrams\/main-\d{8}T\d{9}Z\.json$/u) });
        expect(prompts).toHaveLength(2);
        expect(prompts[0].match(/Create diagram JSON output/gu)).toHaveLength(1);
        expect(prompts[1]).toBe('Child');
    });

    it('runs command diagram actions with allocated diagram-file placeholder', async () => {
        const files = [actionFile('main', {
            appliesTo: { kind: 'diagram', type: 'root' },
            command: 'write {{diagram-file}}',
            output: { kind: 'diagram' },
        })];
        const { commandRunner, runner } = createRunner(files, {now: vi.fn(() => Date.parse('2026-08-31T14:25:30.123Z'))});

        const result = await runToCompletion(runner, {actionId: 'main', context: { kind: 'diagram', type: 'root' }, runInput: {}});

        expect(result).toMatchObject({diagramPath: 'design/diagrams/main-20260831T142530123Z.json', status: 'completed'});
        expect(commandRunner.mock.calls[0][1]).toBe(
            `write ${path.resolve('C:/repo', 'design/diagrams/main-20260831T142530123Z.json')}`,
        );
    });

    it('prepares card prompt with references read from current persisted card', async () => {
        const files = [actionFile('main', { command: undefined, prompt: 'Review card', type: 'agent' })];
        const { localGitService, runner } = createRunner(files);
        localGitService.loadFile.mockResolvedValueOnce({
            content: '---\nreferences:\n  - assets/current.pdf\n  - C:\\outside\\current.txt\n---\nnot prompt content',
            path: context.file,
        });

        await expect(runner.prepareActionPrompt({ actionId: 'main', context })).resolves.toEqual({ prompt: 'Review card\n\nCard references:\n- assets/current.pdf\n- C:\\outside\\current.txt' });
        expect(localGitService.loadFile).toHaveBeenCalledWith(project, context.file);
    });

    it('adds current card references to linked agent phases but not command phases', async () => {
        const files = [
            actionFile('main', { onAfter: ['after-agent'], onBefore: ['before-agent'] }),
            actionFile('before-agent', { command: undefined, prompt: 'Before', type: 'agent' }),
            actionFile('after-agent', { command: undefined, prompt: 'After', type: 'agent' }),
        ];
        const { agentRunnerService, commandRunner, localGitService, runner } = createRunner(files);
        agentRunnerService.start.mockImplementation(async (_project, request, _onEvent, onComplete, _onError, onConversationSaved) => {
            onConversationSaved?.();
            onComplete(0, {
                changedPaths: [], conversation: { id: request.actionId }, missingSession: false,
                reference: `${request.actionId}.json`, stderr: '', stdout: request.actionId, turnStarted: true,
            });

            return { runId: request.actionId };
        });
        localGitService.loadFile.mockResolvedValue({
            content: '---\nreferences:\n  - assets/reference.bin\n---\ncontents omitted',
            path: context.file,
        });

        await expect(runToCompletion(runner)).resolves.toMatchObject({ status: 'completed' });

        expect(agentRunnerService.start.mock.calls.map((call) => call[1].prompt)).toEqual([
            'Before\n\nCard references:\n- assets/reference.bin',
            'After\n\nCard references:\n- assets/reference.bin',
        ]);
        expect(localGitService.loadFile).toHaveBeenCalledTimes(2);
        expect(commandRunner).toHaveBeenCalledOnce();
        expect(commandRunner.mock.calls[0][1]).toBe('main');
    });

    it('prepares the current prompt after the persisted action file is renamed', async () => {
        const files = [actionFile('main', {
            agent: 'codex',
            command: undefined,
            prompt: 'Old prompt',
            type: 'agent',
        })];
        const { localGitService, runner } = createRunner(files);
        await runner.actionCacheReady;
        const renamedFile = {
            ...actionFile('main', {
                agent: 'codex',
                command: undefined,
                label: 'Current label',
                prompt: 'Current prompt',
                type: 'agent',
            }),
            path: 'actions/current-label.json',
        };
        files.splice(0, 1, renamedFile);

        await expect(runner.prepareActionPrompt({ actionId: 'main', context })).resolves.toEqual({ prompt: 'Current prompt' });
        const firstPreparationReads = localGitService.loadActionFile.mock.calls.map((call) => call[1]);
        expect(firstPreparationReads).toEqual(['actions/main.json', 'actions/current-label.json']);
        expect(localGitService.loadActionFiles).toHaveBeenCalledTimes(2);

        await expect(runner.prepareActionPrompt({ actionId: 'main', context })).resolves.toEqual({ prompt: 'Current prompt' });
        expect(localGitService.loadActionFile.mock.calls.slice(firstPreparationReads.length).map((call) => call[1]))
            .toEqual(['actions/current-label.json']);
    });

    it('drops unknown persisted fields before run', async () => {
        const { commandRunner, runner } = createRunner([actionFile('main', { needsWorktree: true })]);

        await expect(runToCompletion(runner)).resolves.toMatchObject({ status: 'completed' });
        expect(commandRunner).toHaveBeenCalledOnce();
    });

    it.each([
        ['circular reference', [actionFile('main', { onBefore: ['linked'] }), actionFile('linked', { onAfter: ['main'] })], {}, 'Circular action reference'],
        ['unknown action', [actionFile('other')], {}, 'Unknown action: main'],
    ])('rejects %s before run id creation', async (_label, files, runInput, message) => {
        const { commandRunner, runner } = createRunner(files);

        await expect(runner.start({ actionId: 'main', context, runInput })).rejects.toThrow(message);
        expect(commandRunner).not.toHaveBeenCalled();
    });

    it('rejects a root agent start when its selected agent is unknown before its first save', async () => {
        const files = [actionFile('main', {agent: 'codex', command: undefined, model: 'gpt-5.5', prompt: 'Run {{card-file}}', type: 'agent'})];
        const { agentRunnerService, runner } = createRunner(files);

        await expect(runner.start({actionId: 'main', context, runInput: { agent: 'unknown-agent' }}))
            .rejects.toThrow('Unknown agent profile');
        expect(agentRunnerService.start).not.toHaveBeenCalled();
    });

    it('composes real run and command collaborators with ordered events', async () => {
        const files = [
            actionFile('before', { command: 'before {{active-cards-folder}}' }),
            actionFile('main', { on: [{ actionId: 'matched', condition: 'main' }], onAfter: ['after'], onBefore: ['before'] }),
            actionFile('matched'),
            actionFile('after'),
        ];
        const { commandRunner, localGitService, runner } = createRunner(files);
        const events = [];
        runner.subscribe((event) => events.push(event));

        await expect(runToCompletion(runner)).resolves.toMatchObject({ status: 'completed' });
        expect(commandRunner.mock.calls.map((call) => call[1])).toEqual([
            `before ${path.resolve('C:/repo', 'design/feature_descriptions')}`,
            'main',
            'matched',
            'after',
        ]);
        expect(localGitService.appendActionActivity).toHaveBeenCalledOnce();
        expect(events.filter(({ status, type }) => status === 'completed' && type === 'action').map(({ actionId, phase }) => ({actionId, phase}))).toEqual([
            { actionId: 'before', phase: 'before' },
            { actionId: 'main', phase: 'main' },
            { actionId: 'matched', phase: 'on' },
            { actionId: 'after', phase: 'after' },
        ]);
    });

    it('wait returns active completion and consumes stored completed result when retrieved', async () => {
        const { runner } = createRunner();
        const runId = await runner.start({ actionId: 'main', context, runInput: {} });

        await expect(runner.wait(runId)).resolves.toMatchObject({ runId, status: 'completed' });
        await expect(runner.wait(runId)).resolves.toMatchObject({ runId, status: 'completed' });
        await expect(runner.wait(runId)).rejects.toThrow(`Unknown action run: ${runId}`);
    });

    it('retains every unconsumed terminal result until its waiter retrieves it', async () => {
        const { runner } = createRunner();
        const runIds = [];
        const terminalIds = [];
        runner.subscribe((event) => {
            if (event.type === 'run' && event.status === 'completed') terminalIds.push(event.runId);
        });

        for (let index = 0; index < 101; index++) {
            runIds.push(await runner.start({ actionId: 'main', context, runInput: {} }));
        }
        await vi.waitFor(() => expect(terminalIds).toHaveLength(101));

        await expect(runner.wait(runIds[0])).resolves.toMatchObject({ status: 'completed' });
        await expect(runner.wait(runIds[100])).resolves.toMatchObject({ status: 'completed' });
    });

    it('returns terminal recovery results to multiple clients without consuming them', async () => {
        const { runner } = createRunner();
        const runId = await runner.start({ actionId: 'main', context, runInput: {} });
        await expect(runner.wait(runId)).resolves.toMatchObject({ status: 'completed' });

        const firstSnapshot = runner.loadRunRecoverySnapshot([runId]);
        const secondSnapshot = runner.loadRunRecoverySnapshot([runId]);

        expect(firstSnapshot).toMatchObject({
            activeRunEvents: [],
            terminalResults: [{ failure: null, runId, status: 'completed' }],
        });
        expect(secondSnapshot).toEqual(firstSnapshot);
    });

    it('expires terminal recovery results after bounded retention lifetime', async () => {
        vi.useFakeTimers();
        try {
            const { runner } = createRunner();
            const runId = await runner.start({ actionId: 'main', context, runInput: {} });
            await vi.runAllTimersAsync();

            expect(runner.loadRunRecoverySnapshot([runId]).terminalResults).toHaveLength(1);
            vi.advanceTimersByTime(5 * 60 * 1000);
            const request = { actionId: 'main', context, runInput: {} };
            await expect(runner.restart(runId, request)).rejects.toThrow(`Unknown action run: ${runId}`);
            expect(runner.loadRunRecoverySnapshot([runId]).terminalResults).toEqual([]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('cancels an active run when the project switches', async () => {
        const { promise, resolve } = Promise.withResolvers();
        const commandRunner = vi.fn(async (runProject, command) => {
            if (command === 'main') await promise;

            return { command, exitCode: 0, stderr: '', stdout: command };
        });
        const files = [actionFile('main', { onAfter: ['after'] }), actionFile('after')];
        const { localGitService, runner } = createRunner(files, { commandRunner });
        const runId = await runner.start({ actionId: 'main', context, runInput: {} });
        await vi.waitFor(() => expect(commandRunner).toHaveBeenCalledTimes(1));

        runner.startProject({ branch: 'other', id: 'other', rootPath: 'C:/other' }, { actionsFolder: 'other-actions', activeCardsFolder: 'other-design/active', diagramFooter, diagramsFolder: 'other-design/diagrams', projectFolder: 'other-design', releasesFolder: 'other-design/releases' }, [{ state: 'design' }, { state: 'ready' }]);
        resolve();
        const result = await runner.wait(runId);

        expect(result.status).toBe('cancelled');
        expect(commandRunner.mock.calls.map((call) => call[0])).toEqual([project]);
        expect(localGitService.appendActionActivity.mock.calls[0][1]).toBe('design');
    });

    it('ignores late finish and cancel without publishing events or consuming recovery', async () => {
        const { runner } = createRunner();
        const runId = await runner.start({ actionId: 'main', context, runInput: {} });
        await runner.wait(runId);
        const publish = vi.spyOn(runner, 'publish');

        runner.finishAgentRun(runId);
        runner.cancel(runId);

        expect(publish).not.toHaveBeenCalled();
        expect(runner.loadRunRecoverySnapshot([runId]).terminalResults).toMatchObject([{ runId, status: 'completed' }]);
    });

    it('distinguishes late active commands from unknown run IDs', async () => {
        const { runner } = createRunner();
        const runId = await runner.start({ actionId: 'main', context, runInput: {} });
        await runner.wait(runId);

        await expect(runner.sendAgentMessage(runId, 'late')).rejects.toMatchObject({ code: 'ACTION_RUN_ENDED' });
        expect(() => runner.advanceForEachRecord(runId)).toThrow(expect.objectContaining({ code: 'ACTION_RUN_ENDED' }));
        await expect(runner.sendAgentMessage('unknown', 'late')).rejects.toThrow('Unknown action run: unknown');
        expect(() => runner.finishAgentRun('unknown')).toThrow('Unknown action run: unknown');
    });

    it('delegates cancel and rejects unknown run id', async () => {
        const { promise, resolve } = Promise.withResolvers();
        const commandRunner = vi.fn(async (_project, command, signal) => {
            await promise;
            if (signal.aborted) throw new Error('aborted');

            return { command, exitCode: 0, stderr: '', stdout: '' };
        });
        const { runner } = createRunner(undefined, { commandRunner });
        const runId = await runner.start({ actionId: 'main', context, runInput: {} });

        expect(() => runner.cancel('unknown')).toThrow('Unknown action run: unknown');
        runner.cancel(runId);
        resolve();
        await expect(runner.wait(runId)).resolves.toMatchObject({ status: 'cancelled' });
    });

    it('registers run before running-event listener can cancel it', async () => {
        const { commandRunner, runner } = createRunner();
        runner.subscribe((event) => {
            if (event.type === 'run' && event.status === 'running') runner.cancel(event.runId);
        });

        await expect(runToCompletion(runner)).resolves.toMatchObject({ status: 'cancelled' });
        expect(commandRunner).not.toHaveBeenCalled();
    });

    it('stop cancels every active run and clears project state', async () => {
        const { promise, resolve } = Promise.withResolvers();
        const commandRunner = vi.fn(async (_project, command, signal) => {
            await promise;
            if (signal.aborted) throw new Error('aborted');

            return { command, exitCode: 0, stderr: '', stdout: '' };
        });
        const { runner } = createRunner(undefined, { commandRunner });
        const firstId = await runner.start({ actionId: 'main', context, runInput: {} });
        const secondId = await runner.start({ actionId: 'main', context, runInput: {} });

        const stopping = runner.stop();
        resolve();
        await stopping;

        await expect(runner.wait(firstId)).resolves.toMatchObject({ status: 'cancelled' });
        await expect(runner.wait(secondId)).resolves.toMatchObject({ status: 'cancelled' });
        expect(() => runner.requireActionsFolder()).toThrow('Action runner has no actions folder');
    });

    it('isolates listeners and the error reporter from the result', async () => {
        const listenerError = new Error('listener failed');
        const errorReporter = vi.fn(() => { throw new Error('reporter failed'); });
        const { runner } = createRunner(undefined, { errorReporter });
        const laterListener = vi.fn();
        runner.subscribe(() => { throw listenerError; });
        runner.subscribe(laterListener);

        await expect(runToCompletion(runner)).resolves.toMatchObject({ status: 'completed' });
        expect(laterListener).toHaveBeenCalled();
        expect(errorReporter).toHaveBeenCalledWith(listenerError);
    });
});
