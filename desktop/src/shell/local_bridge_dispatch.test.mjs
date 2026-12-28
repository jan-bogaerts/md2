import { createAgentModelCatalogStub } from '../test/agent_model_catalog_stub.mjs';
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createLocalBridgeDispatch } = require('./local_bridge_dispatch');

const INITIAL_ACCOUNTS = [
    { id: 'codex-initial', agent: 'codex', kind: 'initial', name: 'Default' },
    { id: 'claude-initial', agent: 'claude', kind: 'initial', name: 'Default' },
];

function createDispatch(options = {}) {
    const agentExecutableAvailability = vi.fn(async () => ({ codex: { available: true, error: null } }));
    const actionRunnerService = {
        advanceForEachRecord: vi.fn(),
        compactConversation: vi.fn(async (request) => ({ ...request, state: 'queued' })),
        cancelCompactsForPath: vi.fn(async () => undefined),
        cancelCompactsForConversation: vi.fn(async () => undefined),
        answerInput: vi.fn(),
        answerAgentApproval: vi.fn(),
        answerAgentQuestion: vi.fn(),
        cancel: vi.fn(),
        deleteQueuedAgentPrompt: vi.fn(async () => ({ deleted: true })),
        editQueuedAgentPrompt: vi.fn(async (_runId, _promptId, _revision, content) => ({ content })),
        enqueueAgentPrompt: vi.fn(async (_runId, content) => ({ content })),
        dismissAgentQuestions: vi.fn(),
        finishAgentRun: vi.fn(),
        handleCardStateChange: vi.fn(),
        loadRunRecoverySnapshot: vi.fn((rendererRunIds) => ({
            activeRunEvents: [{ runId: 'run-1', sequence: 1 }],
            terminalResults: rendererRunIds.map((runId) => ({ failure: null, runId, status: 'completed' })),
        })),
        prepareActionPrompt: vi.fn(async () => ({ prompt: 'Prepared prompt' })),
        requireActionsFolder: vi.fn(() => 'actions'),
        requireProjectFolder: vi.fn(() => 'design'),
        restart: vi.fn(async () => 'action-2'),
        splitConversation: vi.fn(async (reference, messageId) => ({ id: 'split-1', messageId, path: `${reference}-split` })),
        start: vi.fn(async () => 'action-1'),
        subscribe: vi.fn(() => vi.fn()),
        sendAgentMessage: vi.fn(),
        startProject: vi.fn(),
    };
    const actionSchedulerService = {
        deleteSchedule: vi.fn(async () => []),
        handleCardStateChange: vi.fn(),
        handleConversationClosed: vi.fn(),
        listActiveSchedules: vi.fn(async () => []),
        registerActionSchedule: vi.fn(async () => ({ id: 'schedule-1' })),
        registerSequenceSchedule: vi.fn(async () => ({ id: 'sequence-1' })),
        startProject: vi.fn(),
        subscribeRunEvents: vi.fn(() => vi.fn()),
    };
    const agentRunnerService = {
        resolveHistoricalConversation: vi.fn((conversation) => conversation),
        run: vi.fn(async () => ({ runId: 'run-1' })),
        start: vi.fn(async () => ({ runId: 'run-2' })),
        stop: vi.fn(),
    };
    const codexRuntimeService = {
        getSnapshot: vi.fn((accountId) => ({ accountId, available: true, buckets: [], observedAt: 10, rateLimitResetCredits: null })),
        subscribe: vi.fn(() => vi.fn()),
        subscribeUpdateRequired: vi.fn(() => vi.fn()),
    };
    const claudeRuntimeService = {
        getSnapshot: vi.fn((accountId) => ({ accountId, available: true, observedAt: 11, windows: [] })),
        subscribe: vi.fn(() => vi.fn()),
    };
    const updateCodexCli = vi.fn(async () => undefined);
    const localGitService = {
        loadAgentConversation: vi.fn(async (_project, reference) => ({ id: 'conversation-1', path: reference })),
        appendAndCommitSystemActivity: vi.fn(async () => undefined),
        appendSystemActivityNow: vi.fn(async () => ({ relativePath: 'design/activity/card__card-1.json' })),
        resolveActivityPath: vi.fn(() => ({ relativePath: 'design/activity/card__card-1.json' })),
        assertGitRoot: vi.fn(),
        checkoutBranch: vi.fn(async (project, branch) => ({ ...project, branch })),
        closeWaitingActivityConversation: vi.fn(async (_project, reference, status) => ({ id: 'conversation-1', path: reference, status })),
        dismissWaitingActivityConversationQuestions: vi.fn(async (_project, reference) => ({ path: reference })),
        updateActivityConversationViewed: vi.fn(async (_project, reference, viewed) => ({
            id: 'conversation-1',
            path: reference,
            viewed,
        })),
        updateCardActionSettings: vi.fn(async () => undefined),
        commit: vi.fn(async () => []),
        hasPendingPush: vi.fn(async () => false),
        listAgentConversationReferences: vi.fn(async () => ['design/activity/project.json#conversation=conversation-1']),
        loadActivityConversations: vi.fn(async () => []),
        loadFile: vi.fn(async () => ({ content: '# Root', path: 'design/F-1.md' })),
        loadActionFiles: vi.fn(async () => options.actionFiles ?? [{
            content: JSON.stringify({
                command: 'npm test {{card-file}} {{card-prompt}}',
                description: 'Run tests',
                id: 'test',
                label: 'Test',
                type: 'command',
            }),
            path: 'actions/test.json',
        }]),
        loadActionRunHistory: vi.fn(async () => []),
        loadCardActivity: vi.fn(async () => ({ actionSettings: {}, conversations: [], origin: { cardInternalId: 'card-1', kind: 'card' }, records: [], version: 4 })),
        loadProjectAsset: vi.fn(async () => ({ content: 'aWNvbg==', contentType: 'image/png', encoding: 'base64', path: 'actions/icon.png' })),
        loadImageFile: vi.fn(async (filePath) => ({ content: 'aWNvbg==', contentType: 'image/png', encoding: 'base64', path: filePath })),
        loadLocalJsonFile: vi.fn(async (filePath) => ({ content: '{"value":1}', path: filePath })),
        initializeLocalProject: vi.fn(async (rootPath) => ({ branch: 'main', id: rootPath, rootPath })),
        loadProjectConfig: vi.fn(async () => ({ projectFolder: 'design', states: [{ state: 'ready' }] })),
        loadProject: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
        loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
        loadTextFile: vi.fn(async (_project, path) => ({ content: '{"version":2}', path })),
        resolveExistingProjectEntry: vi.fn(async (_project, entryPath) => `C:/repo/${entryPath}`),
        saveProjectConfig: vi.fn(async () => undefined),
        saveLocalJsonFile: vi.fn(async () => undefined),
        resolveLocalProject: vi.fn(async () => ({ branch: 'topic', id: 'C:/repo', rootPath: 'C:/repo' })),
        readFileAtCommit: vi.fn(async () => ({ content: '# Card', exists: true })),
        resolveCommitMetadata: vi.fn(async (_rootPath, commit) => ({
            commit,
            committedAt: '2026-07-30T12:00:00.000Z',
            deletions: 1,
            filePaths: ['design/F-1.md'],
            filesChanged: 1,
            insertions: 2,
        })),
        runCommand: vi.fn(async () => ({ exitCode: 0, stderr: '', stdout: 'ok' })),
        splitActivityConversation: vi.fn(async (_project, reference, messageId) => ({ id: 'split-1', messageId, path: `${reference}-split` })),
        push: vi.fn(async () => undefined),
        listClaudeMemoryFiles: vi.fn(async () => ['MEMORY.md']),
        loadClaudeMemoryFile: vi.fn(async (_project, name) => ({ content: '# Memory', name })),
        watchClaudeMemory: vi.fn(() => vi.fn()),
        watchProject: vi.fn(() => vi.fn()),
        writeClaudeMemoryFiles: vi.fn(async () => undefined),
        writeFiles: vi.fn(async () => undefined),
    };
    const actionWorktreeRunService = {
        execute: vi.fn(async (primaryProject, _action, _context, runner) => ({
            ...await runner(primaryProject),
            branch: primaryProject.branch,
            repositoryRoot: primaryProject.rootPath,
        })),
        resolve: vi.fn(async (primaryProject) => ({ runProject: primaryProject, transferRecord: null })),
        runWithCardLock: vi.fn(async (_primaryProject, _context, operation) => operation()),
    };
    const worktreeService = {
        add: vi.fn(async () => undefined),
        commit: vi.fn(async () => undefined),
        commitReviewedPrimaryChanges: vi.fn(async () => undefined),
        deleteBranch: vi.fn(async () => undefined),
        discard: vi.fn(async () => undefined),
        getRecords: vi.fn(() => []),
        integrate: vi.fn(async () => ({ branch: 'main', commit: 'a'.repeat(40), status: 'completed' })),
        abortConflict: vi.fn(async () => undefined),
        completeConflict: vi.fn(),
        continueConflict: vi.fn(),
        deleteBranchConflict: vi.fn(async () => undefined),
        park: vi.fn(async () => undefined),
        parkConflict: vi.fn(async () => undefined),
        prepare: vi.fn(async () => undefined),
        pull: vi.fn(async () => undefined),
        pullPrimary: vi.fn(async () => undefined),
        push: vi.fn(async () => undefined),
        refreshLocal: vi.fn(async () => undefined),
        refreshRemote: vi.fn(async () => undefined),
        remove: vi.fn(async () => undefined),
        resolvePath: vi.fn(),
        startProject: vi.fn(async () => undefined),
        subscribe: vi.fn(() => vi.fn()),
        synchronize: vi.fn(async () => undefined),
        synchronizeConflict: vi.fn(async () => undefined),
        trashPrimaryChange: vi.fn(async () => []),
    };
    const mergeConflictService = {
        addEventListener: vi.fn(),
        getInternalSession: vi.fn(() => ({ id: 'session-1', projectBranch: 'main', projectId: 'local', projectRoot: 'C:/repo' })),
        getSnapshot: vi.fn(() => null),
        launchResolver: vi.fn(),
        markResolved: vi.fn(),
        removeEventListener: vi.fn(),
        rescan: vi.fn(),
        updateMetadata: vi.fn((_request, updates) => updates),
        verify: vi.fn(async () => null),
    };
    const desktopConfig = options.desktopConfig ?? {
        agentAccounts: INITIAL_ACCOUNTS,
        agentProfiles: [{ command: ['codex'], models: ['gpt-5'], name: 'codex' }],
        agentSelection: {
            activeAgent: 'codex', permissionMode: 'ask-for-approval',
            settingsByAgent: { codex: { model: 'gpt-5', thinkingLevel: 'none' } },
        },
        editorCommand: 'code -g "{{file}}:{{line}}"',
    };
    const saveDesktopConfig = vi.fn((_store, values) => values);
    const agentModelCatalogService = createAgentModelCatalogStub();
    const diffService = {
        generateDiff: vi.fn(),
        generateWorktreeFileDiff: vi.fn(),
        listCommitChanges: vi.fn(),
        listWorktreeChanges: vi.fn(),
        openInEditor: vi.fn(),
        openWithSystemApplication: vi.fn(),
    };
    const projectStatsWorkerService = {
        calculate: vi.fn(async () => ({ stats: { actions: [], conversations: [] }, warnings: [] })),
        cancel: vi.fn(async () => undefined),
    };
    const projectOperationCoordinator = options.projectOperationCoordinator
        ?? { run: vi.fn(async (_rootPath, operation) => operation()) };
    const uncommittedProjectWrites = options.uncommittedProjectWrites
        ?? {
            acknowledge: vi.fn(),
            commit: vi.fn(async () => null),
            configure: vi.fn(),
            gitPaths: vi.fn((_rootPath, paths) => paths),
            pendingPaths: vi.fn(() => []),
        };
    const usageMetricsService = options.usageMetricsService ?? { repositoryPath: vi.fn(() => null) };
    const agentAccountService = {
        addAccount: vi.fn(async (agent) => ({ id: 'account-1', agent, kind: 'directory', name: 'work', configDirectory: 'C:/accounts/work' })),
        listAccounts: vi.fn(() => [{ id: 'codex-initial', agent: 'codex', kind: 'initial', name: 'Default' }]),
        loadStatus: vi.fn(async () => 'available'),
        login: vi.fn(async () => 'loginRequired'),
        removeAccount: vi.fn(),
        renameAccount: vi.fn((id, name) => ({ id, agent: 'codex', kind: 'initial', name })),
        reselectDirectory: vi.fn(async () => null),
    };
    const agentUsagePollService = {
        consumeCodexResetCredit: vi.fn(async () => ({ outcome: 'reset' })),
        reconcileAccounts: vi.fn(),
        startProject: vi.fn(),
    };
    const dispatch = createLocalBridgeDispatch({
        agentAccountService,
        agentModelCatalogService,
        agentUsagePollService,
        actionRunnerService,
        actionSchedulerService,
        actionWorktreeRunService,
        agentExecutableAvailability,
        agentRunnerService,
        claudeRuntimeService,
        codexRuntimeService,
        desktopConfigStore: {},
        diffService,
        localGitService,
        mergeConflictService,
        openPath: options.openPath,
        openProjectFolder: options.openProjectFolder,
        openProjectSubFolder: options.openProjectSubFolder,
        openWorktreeFolder: options.openWorktreeFolder,
        projectOperationCoordinator,
        projectStatsWorkerService,
        readDesktopConfig: () => desktopConfig,
        saveDesktopConfig,
        showItemInFolder: options.showItemInFolder,
        uncommittedProjectWrites,
        updateCodexCli,
        usageMetricsService,
        worktreeService,
    });

    return {
        agentAccountService,
        agentModelCatalogService,
        agentUsagePollService,
        actionRunnerService,
        actionSchedulerService,
        agentExecutableAvailability,
        agentRunnerService,
        claudeRuntimeService,
        codexRuntimeService,
        dispatch,
        diffService,
        localGitService,
        mergeConflictService,
        projectOperationCoordinator,
        projectStatsWorkerService,
        saveDesktopConfig,
        uncommittedProjectWrites,
        updateCodexCli,
        worktreeService,
    };
}

const CARD_PATH = 'design/F-1.md';

function cardFile(internalId, status) {
    return `---\nid: F-1\ninternalId: ${internalId}\nstatus: ${status}\ntitle: Card\n---\n\n# Card\n`;
}

/** Activates a project holding one card, which seeds the backend card state tracker. */
async function activateCardProject(status = 'in progress') {
    const dispatchSetup = createDispatch();
    dispatchSetup.localGitService.loadProject.mockResolvedValue({
        files: [{ content: cardFile('card-1', status), path: CARD_PATH }],
        workingFolder: 'design',
    });
    await dispatchSetup.dispatch.invoke('loadProject', [{ branch: 'main', id: 'local', rootPath: 'C:/repo' }, 'design']);

    return dispatchSetup;
}

/** The backend registers its own project watcher during activation, ahead of any renderer. */
function backendCardWatcher(localGitService) {
    const [, onChange] = localGitService.watchProject.mock.calls[0];

    return onChange;
}

describe('createLocalBridgeDispatch', () => {
    it('reads a global catalog across both bridge surfaces', async () => {
        const { dispatch, agentModelCatalogService } = createDispatch();
        const profile = { name: 'codex', command: ['/draft/client'], models: ['gpt-6.1-sol'] };
        const request = { agent: 'codex', profile, refresh: true };

        await dispatch.dataBridge.loadAgentModelCatalog(request);
        await dispatch.actionBridge.loadAgentModelCatalog(request);

        const initialAccount = { agent: 'codex', id: 'codex-initial', kind: 'initial', name: 'Default' };
        expect(agentModelCatalogService.load).toHaveBeenNthCalledWith(1, profile, initialAccount, true);
        expect(agentModelCatalogService.load).toHaveBeenNthCalledWith(2, profile, initialAccount, true);
    });

    it('resolves requested accounts for catalog discovery and falls back from removed accounts', async () => {
        const workAccount = { id: '11111111-1111-4111-8111-111111111111', agent: 'codex', kind: 'directory', name: 'work', configDirectory: 'C:/accounts/work' };
        const desktopConfig = {
            agentAccounts: [
                { id: 'codex-initial', agent: 'codex', kind: 'initial', name: 'Default' },
                { id: 'claude-initial', agent: 'claude', kind: 'initial', name: 'Default' },
                workAccount,
            ],
            agentProfiles: [{ command: ['codex'], models: ['gpt-5'], name: 'codex' }],
            agentSelection: {
                activeAgent: 'codex', permissionMode: 'ask-for-approval',
                settingsByAgent: { codex: { accountId: workAccount.id, model: 'gpt-5', thinkingLevel: 'none' } },
            },
        };
        const { dispatch, agentModelCatalogService } = createDispatch({ desktopConfig });

        const catalog = await dispatch.dataBridge.loadAgentModelCatalog({ agent: 'codex', accountId: workAccount.id });

        expect(agentModelCatalogService.load).toHaveBeenCalledWith(desktopConfig.agentProfiles[0], workAccount, false);
        expect(catalog.accountId).toBe(workAccount.id);
        const fallbackCatalog = await dispatch.dataBridge.loadAgentModelCatalog({ agent: 'codex', accountId: 'missing' });
        expect(fallbackCatalog.accountId).toBe(workAccount.id);
    });

    it('shares refreshed model lists between subscribed bridge surfaces', () => {
        const { dispatch, agentModelCatalogService } = createDispatch();
        const local = vi.fn();
        const remote = vi.fn();
        const unsubscribe = dispatch.dataBridge.onAgentModelCatalogChanged(local);
        dispatch.actionBridge.onAgentModelCatalogChanged(remote);
        const catalog = { agent: 'codex', accountId: 'codex-initial', models: [{ id: 'shared-model', displayName: 'Shared', hidden: false }] };
        agentModelCatalogService.publish(catalog);
        expect(local).toHaveBeenCalledWith(catalog);
        expect(remote).toHaveBeenCalledWith(catalog);
        unsubscribe();
        agentModelCatalogService.publish(catalog);
        expect(local).toHaveBeenCalledOnce();
        expect(remote).toHaveBeenCalledTimes(2);
    });

    it('rejects mismatched catalog profiles and malformed refresh requests before discovery', async () => {
        const { dispatch, agentModelCatalogService } = createDispatch();

        await expect(dispatch.dataBridge.loadAgentModelCatalog({ agent: 'codex', profile: { name: 'claude' } }))
            .rejects.toThrow('does not match');
        await expect(dispatch.actionBridge.loadAgentModelCatalog({ agent: 'codex', refresh: 'yes' }))
            .rejects.toThrow('refresh');
        expect(agentModelCatalogService.load).not.toHaveBeenCalled();
    });

    it('routes captured compact requests separately from agent prompts', async () => {
        const { dispatch, actionRunnerService } = createDispatch();
        const request = { conversationId: 'conversation-1', provider: 'codex', reference: 'activity.json', requestId: 'compact-1' };
        await expect(dispatch.actionBridge.compactActionConversation(request)).resolves.toMatchObject({ ...request, state: 'queued' });
        expect(actionRunnerService.compactConversation).toHaveBeenCalledWith(request);
        expect(actionRunnerService.enqueueAgentPrompt).not.toHaveBeenCalled();
    });

    it('forwards project watcher failures to the bridge subscriber', () => {
        const { dispatch, localGitService } = createDispatch();
        const callback = vi.fn();
        const error = new Error('Native watcher unavailable');

        dispatch.invoke('watchProject', [{ branch: 'main', id: 'local', rootPath: 'C:/repo' }, callback]);
        const [, , onError] = localGitService.watchProject.mock.calls[0];
        onError(error);

        expect(callback).toHaveBeenCalledWith({ error: error.message });
    });

    it('lists, loads and watches Claude memory for the requested project', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const callback = vi.fn();

        await expect(dispatch.invoke('listClaudeMemoryFiles', [project])).resolves.toEqual(['MEMORY.md']);
        await expect(dispatch.invoke('loadClaudeMemoryFile', [project, 'MEMORY.md'])).resolves.toEqual({ content: '# Memory', name: 'MEMORY.md' });
        const cleanup = dispatch.invoke('watchClaudeMemory', [project, callback]);
        const [watchedProject, onChange, onError] = localGitService.watchClaudeMemory.mock.calls[0];
        onChange({ changeKind: 'removed', name: 'MEMORY.md' });
        onError(new Error('watch failed'));

        expect(watchedProject).toEqual(project);
        expect(cleanup).toBe(localGitService.watchClaudeMemory.mock.results[0].value);
        expect(callback).toHaveBeenNthCalledWith(1, { changeKind: 'removed', name: 'MEMORY.md' });
        expect(callback).toHaveBeenNthCalledWith(2, { error: 'watch failed' });
    });

    it('writes Claude memory files separately from repository files', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        await dispatch.dataBridge.loadProject(project, 'design');
        const claudeMemoryFiles = [{ content: '# Memory', name: 'CLAUDE.md' }];
        const request = { branch: 'main', claudeMemoryFiles, files: [{ content: '# Repo', path: 'CLAUDE.md' }] };

        localGitService.writeFiles.mockImplementationOnce(async () => {
            await dispatch.dataBridge.loadProject({ ...project, rootPath: 'C:/other' }, 'design');
        });
        await dispatch.dataBridge.writeFiles(request);

        expect(localGitService.writeFiles).toHaveBeenCalledWith(request, project);
        expect(localGitService.writeClaudeMemoryFiles).toHaveBeenCalledWith(project, claudeMemoryFiles);
        expect(localGitService.commit).not.toHaveBeenCalled();
    });

    it('loads and saves desktop config without requiring an active project', async () => {
        const desktopConfig = {
            agentProfiles: [{ command: ['custom'], models: ['model'], name: 'custom' }],
            agentSelection: {
                activeAgent: 'custom', permissionMode: 'ask-for-approval',
                settingsByAgent: { custom: { model: 'model', thinkingLevel: 'high' } },
            },
            codexSearchEnabled: true,
            editorCommand: 'code "{{file}}"',
            mergeConflictResolverCommand: '',
        };
        const { dispatch, saveDesktopConfig } = createDispatch({ desktopConfig });

        expect(dispatch.invoke('loadDesktopConfig')).toEqual(desktopConfig);
        expect(dispatch.invoke('saveDesktopConfig', [desktopConfig])).toEqual(desktopConfig);
        expect(saveDesktopConfig).toHaveBeenCalledWith(expect.any(Object), desktopConfig);
    });

    it('opens chat and diff files through shared configured editor launcher inputs', async () => {
        const editorCommand = 'notepad "{{file}}"';
        const desktopConfig = {
            agentProfiles: [],
            agentSelection: {
                activeAgent: 'codex', permissionMode: 'ask-for-approval',
                settingsByAgent: { codex: { model: '', thinkingLevel: 'none' } },
            },
            editorCommand,
        };
        const { diffService, dispatch, worktreeService } = createDispatch({ desktopConfig });
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        worktreeService.getRecords.mockReturnValue([
            { path: 'C:/worktree', valid: true },
            { path: 'C:/broken', valid: false },
        ]);
        await dispatch.dataBridge.loadProject(project, 'design');
        const request = { line: 7, path: 'src/file.js', repositoryRoot: 'C:/worktree' };

        await dispatch.actionBridge.openInEditor(request);

        expect(diffService.openInEditor).toHaveBeenCalledWith(project, request, {
            editorCommand,
            worktreeRoots: ['C:/worktree'],
        });
    });

    it('opens outside-repository chat files through the operating system open handler', async () => {
        const openPath = vi.fn();
        const { diffService, dispatch, worktreeService } = createDispatch({ openPath });
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        worktreeService.getRecords.mockReturnValue([
            { path: 'C:/worktree', valid: true },
            { path: 'C:/broken', valid: false },
        ]);
        await dispatch.dataBridge.loadProject(project, 'design');
        const request = { path: 'C:/outside/notes.txt', repositoryRoot: 'C:/repo' };

        await dispatch.actionBridge.openLocalFileWithSystem(request);

        expect(diffService.openWithSystemApplication).toHaveBeenCalledWith(project, request, {
            openPath,
            worktreeRoots: ['C:/worktree'],
        });
    });

    it('lists worktree changes only through current project and WorktreeService', async () => {
        const { diffService, dispatch, localGitService, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const result = { files: [], repositoryRoot: 'C:/worktree', revision: 'worktree-1' };
        diffService.listWorktreeChanges.mockResolvedValue(result);
        await dispatch.dataBridge.loadProject(project, 'design');

        await expect(dispatch.actionBridge.listWorktreeChanges({ worktree: 1, worktreeBranch: 'feature' })).resolves.toBe(result);

        expect(diffService.listWorktreeChanges).toHaveBeenCalledWith(project, { worktree: 1, worktreeBranch: 'feature' }, worktreeService);
        expect(localGitService.appendSystemActivityNow).not.toHaveBeenCalled();
    });

    it('lists commit changes only through current project metadata', async () => {
        const { diffService, dispatch } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const request = { commit: 'abc1234' };
        const result = [{ changeType: 'modified', path: 'app/a.ts' }];
        diffService.listCommitChanges.mockResolvedValue(result);
        await dispatch.dataBridge.loadProject(project, 'design');

        await expect(dispatch.actionBridge.listCommitChanges(request)).resolves.toBe(result);

        expect(diffService.listCommitChanges).toHaveBeenCalledWith(project, request);
    });

    it('generates one worktree file diff only through current project and WorktreeService', async () => {
        const { diffService, dispatch, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const request = { path: 'app/a.ts', worktree: 1, worktreeBranch: 'feature' };
        const result = { file: { newValue: 'b', oldValue: 'a', path: 'app/a.ts' }, patch: '', repositoryRoot: 'C:/worktree' };
        diffService.generateWorktreeFileDiff.mockResolvedValue(result);
        await dispatch.dataBridge.loadProject(project, 'design');

        await expect(dispatch.actionBridge.generateWorktreeFileDiff(request)).resolves.toBe(result);

        expect(diffService.generateWorktreeFileDiff).toHaveBeenCalledWith(project, request, worktreeService);
    });

    it('exposes the Codex runtime state of the requested account without execution context', async () => {
        const { agentUsagePollService, codexRuntimeService, dispatch, updateCodexCli } = createDispatch();
        const callback = vi.fn();
        const updateCallback = vi.fn();

        expect(dispatch.codexRuntimeBridge.getCodexRateLimits('codex-initial')).toEqual({
            accountId: 'codex-initial',
            available: true,
            buckets: [],
            observedAt: 10,
            rateLimitResetCredits: null,
        });
        dispatch.codexRuntimeBridge.onCodexRateLimits(callback);
        expect(codexRuntimeService.subscribe).toHaveBeenCalledWith(callback);
        dispatch.codexRuntimeBridge.onCodexUpdateRequired(updateCallback);
        expect(codexRuntimeService.subscribeUpdateRequired).toHaveBeenCalledWith(updateCallback);
        await dispatch.codexRuntimeBridge.updateCodexCli();
        expect(updateCodexCli).toHaveBeenCalledOnce();
        await expect(dispatch.codexRuntimeBridge.consumeCodexRateLimitResetCredit('codex-initial', 'credit-1', 'attempt-1'))
            .resolves.toEqual({ outcome: 'reset' });
        expect(agentUsagePollService.consumeCodexResetCredit)
            .toHaveBeenCalledWith('codex-initial', 'credit-1', 'attempt-1');
    });

    it('exposes the Claude runtime state of the requested account without execution context', () => {
        const { claudeRuntimeService, dispatch } = createDispatch();
        const callback = vi.fn();

        expect(dispatch.claudeRuntimeBridge.getClaudeRateLimits('claude-initial'))
            .toEqual({ accountId: 'claude-initial', available: true, observedAt: 11, windows: [] });
        dispatch.claudeRuntimeBridge.onClaudeRateLimits(callback);

        expect(claudeRuntimeService.subscribe).toHaveBeenCalledWith(callback);
    });

    it('loads executable availability from configured profiles', async () => {
        const { agentExecutableAvailability, dispatch } = createDispatch();

        await expect(dispatch.dataBridge.loadAgentAvailability()).resolves.toEqual({ codex: { available: true, error: null } });
        expect(agentExecutableAvailability).toHaveBeenCalledWith([{ command: ['codex'], models: ['gpt-5'], name: 'codex' }]);
    });

    it('forwards pending push checks to the local Git service', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await expect(dispatch.dataBridge.hasPendingPush(project)).resolves.toBe(false);
        expect(localGitService.hasPendingPush).toHaveBeenCalledWith(project);
    });

    it('adds pending activity and usage metrics to a batch commit before switching projects', async () => {
        const usageMetricsService = { repositoryPath: vi.fn(() => 'design/usage_metrics.csv') };
        const { dispatch, localGitService, uncommittedProjectWrites } = createDispatch({ usageMetricsService });
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        await dispatch.dataBridge.loadProject(project, 'design');
        uncommittedProjectWrites.pendingPaths.mockReturnValue(['design/activity/card__card-1.json']);
        const request = { branch: 'main', files: [], message: 'Update', paths: ['design/view.json'] };

        await dispatch.dataBridge.commit(request);

        expect(usageMetricsService.repositoryPath).toHaveBeenCalledWith('C:/repo');
        const expectedRequest = {
            ...request,
            paths: ['design/view.json', 'design/activity/card__card-1.json', 'design/usage_metrics.csv'],
        };
        expect(localGitService.commit).toHaveBeenCalledWith(expectedRequest, project);
        expect(uncommittedProjectWrites.acknowledge).toHaveBeenCalledWith(
            'C:/repo',
            ['design/activity/card__card-1.json'],
        );
    });

    it('writes local-only files and commits only paths permitted by project configuration', async () => {
        const uncommittedProjectWrites = {
            acknowledge: vi.fn(),
            commit: vi.fn(async () => null),
            configure: vi.fn(),
            gitPaths: vi.fn((_rootPath, paths) => paths.filter((path) => !path.startsWith('design/'))),
            pendingPaths: vi.fn(() => ['design/activity/card__card-1.json', 'README.generated.md']),
        };
        const usageMetricsService = { repositoryPath: vi.fn(() => 'design/usage_metrics.csv') };
        const { dispatch, localGitService } = createDispatch({ uncommittedProjectWrites, usageMetricsService });
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        await dispatch.dataBridge.loadProject(project, 'design');

        await dispatch.dataBridge.commit({
            branch: 'main',
            files: [
                { content: '# Card', path: 'design/active/F-1.md' },
                { content: '# Readme', path: 'README.md' },
            ],
            message: 'Save mixed batch',
        });

        expect(localGitService.writeFiles).toHaveBeenCalledWith({
            branch: 'main',
            files: [{ content: '# Card', path: 'design/active/F-1.md' }],
        }, project);
        expect(localGitService.commit).toHaveBeenCalledWith({
            branch: 'main',
            files: [{ content: '# Readme', path: 'README.md' }],
            message: 'Save mixed batch',
            paths: ['README.generated.md'],
        }, project);
    });

    it('commits the batch unchanged when there is no usage metrics path', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        await dispatch.dataBridge.loadProject(project, 'design');
        const request = { branch: 'main', files: [], message: 'Update' };

        await dispatch.dataBridge.commit(request);

        expect(localGitService.commit).toHaveBeenCalledWith(request, project);
    });

    it('selects an unconfigured repository without changing the active project', async () => {
        const openProjectFolder = vi.fn(async () => '/projects/new repository/nested');
        const { actionSchedulerService, dispatch, localGitService } = createDispatch({ openProjectFolder });
        const currentProject = { branch: 'main', id: '/projects/current', rootPath: '/projects/current' };
        await dispatch.dataBridge.loadProject(currentProject, 'design');
        localGitService.loadProjectConfig.mockResolvedValueOnce(null);
        const selectedProject = { branch: 'main', id: '/projects/new repository', rootPath: '/projects/new repository' };
        localGitService.resolveLocalProject.mockResolvedValueOnce(selectedProject);

        await expect(dispatch.dataBridge.openProjectFolder()).resolves.toEqual(selectedProject);
        await dispatch.dataBridge.commit({ branch: 'main', files: [], message: 'Save previous project' });

        expect(localGitService.resolveLocalProject).toHaveBeenCalledWith('/projects/new repository/nested');
        expect(localGitService.loadProjectConfig).toHaveBeenCalledOnce();
        expect(actionSchedulerService.startProject).toHaveBeenCalledOnce();
        expect(localGitService.commit).toHaveBeenCalledWith(expect.any(Object), currentProject);
    });

    it('initializes a selected local project through the Git service', async () => {
        const { dispatch, localGitService } = createDispatch();

        await expect(dispatch.dataBridge.initializeLocalProject('C:/new project')).resolves.toEqual({
            branch: 'main',
            id: 'C:/new project',
            rootPath: 'C:/new project',
        });
        expect(localGitService.initializeLocalProject).toHaveBeenCalledWith('C:/new project');
    });

    it('opens the project sub-folder picker at the repository root', async () => {
        const openProjectSubFolder = vi.fn(async () => 'C:/repo/design/active');
        const { dispatch } = createDispatch({ openProjectSubFolder });

        await expect(dispatch.dataBridge.selectProjectSubFolder('C:/repo')).resolves.toBe('C:/repo/design/active');
        expect(openProjectSubFolder).toHaveBeenCalledWith('C:/repo');
    });

    it('leaves the current project unchanged when folder selection is cancelled', async () => {
        const { dispatch, localGitService } = createDispatch({ openProjectFolder: vi.fn(async () => null) });
        const currentProject = { branch: 'main', id: 'current', rootPath: 'C:/current' };
        await dispatch.dataBridge.loadProject(currentProject, 'design');

        await expect(dispatch.dataBridge.openProjectFolder()).resolves.toBeNull();
        await dispatch.dataBridge.commit({ branch: 'main', files: [], message: 'Update' });

        expect(localGitService.resolveLocalProject).not.toHaveBeenCalled();
        expect(localGitService.commit).toHaveBeenCalledWith(expect.any(Object), currentProject);
    });

    it('aborts active conflict before opening another project', async () => {
        const { dispatch, mergeConflictService, worktreeService } = createDispatch();
        mergeConflictService.getInternalSession.mockReturnValue({id: 'session-1', projectBranch: 'main', projectId: 'old', projectRoot: 'C:/old'});
        const nextProject = { branch: 'main', id: 'new', rootPath: 'C:/new' };

        await dispatch.dataBridge.loadProject(nextProject, 'design');

        expect(worktreeService.startProject).toHaveBeenNthCalledWith(1, { branch: 'main', id: 'old', rootPath: 'C:/old' });
        expect(worktreeService.abortConflict).toHaveBeenCalledWith({ sessionId: 'session-1' });
        expect(worktreeService.startProject).toHaveBeenLastCalledWith(nextProject);
    });

    it('reloads current project data without restarting project services', async () => {
        const { actionSchedulerService, dispatch, localGitService, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await dispatch.dataBridge.loadProject(project, 'design');
        await dispatch.dataBridge.loadProject(project, 'design');
        await dispatch.dataBridge.loadProjectRoot(project, 'design');

        // Two renderer loads, plus the single card state seeding read that activation performs.
        expect(localGitService.loadProject).toHaveBeenCalledTimes(3);
        expect(localGitService.loadProjectRoot).toHaveBeenCalledOnce();
        expect(actionSchedulerService.startProject).toHaveBeenCalledOnce();
        expect(worktreeService.startProject).toHaveBeenCalledOnce();
        const worktreeStartupOrder = worktreeService.startProject.mock.invocationCallOrder[0];
        expect(worktreeStartupOrder).toBeLessThan(actionSchedulerService.startProject.mock.invocationCallOrder[0]);
    });

    it('retries service startup after a failed activation of the same project', async () => {
        const { actionRunnerService, actionSchedulerService, dispatch } = createDispatch();
        const project = { branch: 'main', id: '/projects/example', rootPath: '/projects/example' };
        actionRunnerService.startProject.mockRejectedValueOnce(new Error('Startup failed'));

        await expect(dispatch.dataBridge.loadProjectRoot(project, 'design')).rejects.toThrow('Startup failed');
        await expect(dispatch.dataBridge.loadProjectRoot(project, 'design')).resolves.toMatchObject({ files: [] });

        expect(actionRunnerService.startProject).toHaveBeenCalledTimes(2);
        expect(actionSchedulerService.startProject).toHaveBeenCalledOnce();
    });

    it('reloads services with saved configuration on the next project load', async () => {
        const { actionRunnerService, dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: '/projects/example', rootPath: '/projects/example' };
        await dispatch.dataBridge.loadProjectRoot(project, 'design');
        const config = { projectFolder: 'planning', states: [{ state: 'review' }] };
        localGitService.loadProjectConfig.mockResolvedValueOnce(config);

        await dispatch.dataBridge.saveProjectConfig(project, config);
        expect(actionRunnerService.startProject).toHaveBeenCalledOnce();
        await dispatch.dataBridge.loadProjectRoot(project, 'planning');

        expect(localGitService.saveProjectConfig).toHaveBeenCalledWith(project, config);
        expect(actionRunnerService.startProject).toHaveBeenLastCalledWith(
            project, expect.objectContaining({ projectFolder: 'planning' }), config.states,
        );
    });

    it('reads the project config once per activation and starts the runner before the scheduler', async () => {
        const { actionRunnerService, actionSchedulerService, dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await dispatch.dataBridge.loadProject(project, 'design');

        expect(localGitService.loadProjectConfig).toHaveBeenCalledOnce();
        expect(actionRunnerService.startProject).toHaveBeenCalledWith(
            project,
            expect.objectContaining({
                actionsFolder: 'design/actions',
                activeCardsFolder: 'design/active',
                diagramsFolder: 'design/diagrams',
                projectFolder: 'design',
                releasesFolder: 'design/history',
            }),
            [{ state: 'ready' }],
        );
        expect(actionSchedulerService.startProject).toHaveBeenCalledWith(
            project,
            expect.objectContaining({ actionsFolder: 'design/actions', activeCardsFolder: 'design/active' }),
            expect.objectContaining({ projectFolder: 'design', states: [{ state: 'ready' }] }),
        );
        // A reconciled schedule can fire immediately, and firing calls into the runner.
        expect(actionRunnerService.startProject.mock.invocationCallOrder[0])
            .toBeLessThan(actionSchedulerService.startProject.mock.invocationCallOrder[0]);
    });

    it('starts account usage polling in the activated project folder, and only then', async () => {
        const { agentUsagePollService, dispatch } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        // Creating the dispatch is the whole of app start; no project has been activated yet.
        expect(agentUsagePollService.startProject).not.toHaveBeenCalled();

        await dispatch.dataBridge.loadProject(project, 'design');

        expect(agentUsagePollService.startProject).toHaveBeenCalledExactlyOnceWith(
            project,
            [{ command: ['codex'], models: ['gpt-5'], name: 'codex' }],
            INITIAL_ACCOUNTS,
        );
    });

    it('moves account usage polling to the newly activated project', async () => {
        const { agentUsagePollService, dispatch } = createDispatch();
        const first = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const second = { branch: 'main', id: 'other', rootPath: 'C:/other' };

        await dispatch.dataBridge.loadProject(first, 'design');
        await dispatch.dataBridge.loadProject(second, 'design');

        expect(agentUsagePollService.startProject).toHaveBeenCalledTimes(2);
        expect(agentUsagePollService.startProject).toHaveBeenLastCalledWith(second, expect.any(Array), INITIAL_ACCOUNTS);
    });

    it('aligns account usage polling after an account is added, moved, or removed, but not after a rename', async () => {
        const { agentUsagePollService, dispatch } = createDispatch();

        await dispatch.invokeLocal('addAgentAccount', ['claude']);
        await dispatch.invokeLocal('reselectAgentAccountDirectory', ['account-1']);
        await dispatch.invokeLocal('removeAgentAccount', ['account-1']);
        dispatch.invokeLocal('renameAgentAccount', ['codex-initial', 'Main']);

        expect(agentUsagePollService.reconcileAccounts).toHaveBeenCalledTimes(3);
        expect(agentUsagePollService.reconcileAccounts)
            .toHaveBeenLastCalledWith([{ command: ['codex'], models: ['gpt-5'], name: 'codex' }], INITIAL_ACCOUNTS);
    });

    it('does not align usage polling when an account operation fails', async () => {
        const { agentAccountService, agentUsagePollService, dispatch } = createDispatch();
        agentAccountService.removeAccount.mockImplementation(() => { throw new Error('Agent account login is already running'); });

        await expect(dispatch.invokeLocal('removeAgentAccount', ['account-1'])).rejects.toThrow('login is already running');

        expect(agentUsagePollService.reconcileAccounts).not.toHaveBeenCalled();
    });

    it('selects a worktree folder without mutating Git', async () => {
        const openWorktreeFolder = vi.fn(async () => 'C:/feature');
        const { dispatch, worktreeService } = createDispatch({ openWorktreeFolder });

        await expect(dispatch.dataBridge.selectWorktreeFolder()).resolves.toBe('C:/feature');
        expect(worktreeService.add).not.toHaveBeenCalled();
    });

    it('returns null when worktree folder selection is cancelled', async () => {
        const openWorktreeFolder = vi.fn(async () => null);
        const { dispatch, worktreeService } = createDispatch({ openWorktreeFolder });

        await expect(dispatch.dataBridge.selectWorktreeFolder()).resolves.toBeNull();
        expect(worktreeService.add).not.toHaveBeenCalled();
    });

    it('adds a worktree at the supplied folder', async () => {
        const { dispatch, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await expect(dispatch.dataBridge.addWorktree(project, 'C:/feature')).resolves.toBeUndefined();
        expect(worktreeService.add).toHaveBeenCalledWith(project, 'C:/feature');
    });

    it('delegates linked worktree removal with its folder disposition', async () => {
        const { dispatch, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await expect(dispatch.dataBridge.removeWorktree(project, 'C:/feature', 'unregister')).resolves.toBeUndefined();
        expect(worktreeService.remove).toHaveBeenCalledWith(project, 'C:/feature', 'unregister');
    });

    it('rejects an unknown worktree removal mode without calling the worktree service', () => {
        const { dispatch, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        expect(() => dispatch.dataBridge.removeWorktree(project, 'C:/feature', 'burn'))
            .toThrow('Unknown worktree removal mode: burn');
        expect(worktreeService.remove).not.toHaveBeenCalled();
    });

    it('delegates local branch deletion', async () => {
        const { dispatch, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await expect(dispatch.dataBridge.deleteLocalBranch(project, 'f-1-card')).resolves.toBeUndefined();
        expect(worktreeService.deleteBranch).toHaveBeenCalledWith(project, 'f-1-card');
    });

    it('delegates card worktree preparation', async () => {
        const { dispatch, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const request = { branchName: 'card-title', project, worktree: 1, worktreeBranch: 'feature' };

        await expect(dispatch.dataBridge.prepareWorktree(request)).resolves.toBeUndefined();
        expect(worktreeService.prepare).toHaveBeenCalledWith(project, 'feature', 'card-title');
    });

    it('delegates card worktree lifecycle operations', async () => {
        const { dispatch, localGitService, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const request = { project, worktree: 1, worktreeBranch: 'feature' };

        await dispatch.dataBridge.commitWorktree({ ...request, message: 'F-1: Card' });
        await dispatch.dataBridge.discardWorktreeChanges(request);
        await dispatch.dataBridge.integrateWorktree(request);
        await dispatch.dataBridge.parkWorktree(request);
        await dispatch.dataBridge.pullWorktree(request);
        await dispatch.dataBridge.pushWorktree(request);
        await dispatch.dataBridge.refreshWorktrees(project);

        expect(worktreeService.commit).toHaveBeenCalledWith(project, 'feature', 'F-1: Card');
        expect(worktreeService.discard).toHaveBeenCalledWith(project, 'feature');
        expect(worktreeService.integrate).toHaveBeenCalledWith(project, 'feature', { branchName: null, deleteBranch: false });
        expect(worktreeService.synchronize).not.toHaveBeenCalled();
        expect(worktreeService.park).toHaveBeenCalledWith(project, 'feature');
        expect(worktreeService.pull).toHaveBeenCalledWith(project, 'feature');
        expect(worktreeService.push).toHaveBeenCalledWith(project, 'feature');
        expect(worktreeService.refreshRemote).toHaveBeenCalledWith(project);
        expect(localGitService.appendSystemActivityNow).not.toHaveBeenCalled();
    });

    it('tracks a card integration under its stable internal id', async () => {
        const { dispatch, localGitService, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const request = { cardInternalId: 'stable-card-id', project, projectFolder: 'design', worktree: 1, worktreeBranch: 'feature' };

        await dispatch.dataBridge.integrateWorktree(request);

        const origin = { cardInternalId: 'stable-card-id', kind: 'card' };
        expect(worktreeService.integrate).toHaveBeenCalledWith(project, 'feature', {
            branchName: null,
            cardInternalId: 'stable-card-id',
            deleteBranch: false,
            projectFolder: 'design',
        });
        expect(localGitService.resolveCommitMetadata).toHaveBeenCalledWith(project.rootPath, 'a'.repeat(40));
        expect(localGitService.appendSystemActivityNow).toHaveBeenCalledWith(
            project,
            'design',
            origin,
            {
                commits: [{
                    branch: 'main',
                    commit: 'a'.repeat(40),
                    committedAt: '2026-07-30T12:00:00.000Z',
                    deletions: 1,
                    filePaths: ['design/F-1.md'],
                    filesChanged: 1,
                    insertions: 2,
                }],
                completedAt: '2026-07-30T12:00:00.000Z',
                label: 'Integrate into project',
                origin,
                type: 'system',
            },
        );
        expect(worktreeService.synchronize).not.toHaveBeenCalled();
        expect(localGitService.appendAndCommitSystemActivity).not.toHaveBeenCalled();
    });

    it('commits tracked desktop writes once before integration and records history before releasing the project lock', async () => {
        const calls = [];
        const projectOperationCoordinator = {
            run: vi.fn(async (_rootPath, operation) => {
                calls.push('operation-start');
                const result = await operation();
                calls.push('operation-end');

                return result;
            }),
        };
        const uncommittedProjectWrites = { commit: vi.fn(async () => { calls.push('commit-tracked'); }) };
        const { dispatch, localGitService, worktreeService } = createDispatch({ projectOperationCoordinator, uncommittedProjectWrites });
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        worktreeService.integrate.mockImplementation(async () => {
            calls.push('integrate');

            return { branch: 'main', commit: 'a'.repeat(40), status: 'completed' };
        });
        localGitService.appendSystemActivityNow.mockImplementation(async () => {
            calls.push('activity');

            return { relativePath: 'design/activity/card__card-1.json' };
        });

        await dispatch.dataBridge.integrateWorktree({
            cardInternalId: 'card-1',
            project,
            projectFolder: 'design',
            worktree: 1,
            worktreeBranch: 'feature',
        });

        expect(calls).toEqual([
            'operation-start',
            'commit-tracked',
            'integrate',
            'activity',
            'operation-end',
        ]);
        expect(uncommittedProjectWrites.commit).toHaveBeenCalledOnce();
        expect(uncommittedProjectWrites.commit).toHaveBeenCalledWith('C:/repo');
    });

    it('reports history persistence failure after successful card integration', async () => {
        const { dispatch, localGitService, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        localGitService.appendSystemActivityNow.mockRejectedValueOnce(new Error('activity write failed'));

        await expect(dispatch.dataBridge.integrateWorktree({
            cardInternalId: 'card-1',
            project,
            projectFolder: 'design',
            worktree: 1, worktreeBranch: 'feature',
        })).rejects.toThrow('Worktree integrated, but card history tracking failed: activity write failed');

        expect(worktreeService.integrate).toHaveBeenCalledOnce();
        expect(worktreeService.synchronize).not.toHaveBeenCalled();
    });

    it('does not synchronize the linked worktree again after integration', async () => {
        const { dispatch, localGitService, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await dispatch.dataBridge.integrateWorktree({
            cardInternalId: 'card-1',
            project,
            projectFolder: 'design',
            worktree: 1, worktreeBranch: 'feature',
        });

        expect(localGitService.appendSystemActivityNow).toHaveBeenCalledOnce();
        expect(worktreeService.synchronize).not.toHaveBeenCalled();
        expect(worktreeService.park).not.toHaveBeenCalled();
    });

    it('writes no activity when card integration fails', async () => {
        const { dispatch, localGitService, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        worktreeService.integrate.mockRejectedValueOnce(new Error('squash failed'));

        await expect(dispatch.dataBridge.integrateWorktree({
            cardInternalId: 'card-1',
            project,
            projectFolder: 'design',
            worktree: 1, worktreeBranch: 'feature',
        })).rejects.toThrow('squash failed');

        expect(localGitService.appendSystemActivityNow).not.toHaveBeenCalled();
        expect(worktreeService.synchronize).not.toHaveBeenCalled();
    });

    it('returns paused conflict without writing integration activity', async () => {
        const { dispatch, localGitService, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const session = { conflictedPaths: ['src/file.js'], id: 'session-1', operation: 'integrate', phase: 'squash', repositoryRoot: 'C:/repo', worktree: 1, worktreeBranch: 'feature' };
        worktreeService.integrate.mockResolvedValueOnce({ session, status: 'conflict' });

        await expect(dispatch.dataBridge.integrateWorktree({
            cardInternalId: 'card-1',
            project,
            projectFolder: 'design',
            worktree: 1, worktreeBranch: 'feature',
        })).resolves.toEqual({ session, status: 'conflict' });

        expect(localGitService.appendSystemActivityNow).not.toHaveBeenCalled();
    });

    it('skips branch cleanup and activity when integration has no net changes', async () => {
        const { dispatch, localGitService, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const request = {
            branchName: 'feature', cardInternalId: 'card-1', deleteBranch: true, project, projectFolder: 'design',
            worktree: 1, worktreeBranch: 'feature',
        };
        worktreeService.integrate.mockResolvedValueOnce({ status: 'noChanges' });

        await expect(dispatch.dataBridge.integrateWorktree(request)).resolves.toEqual({ status: 'noChanges' });
        expect(worktreeService.park).not.toHaveBeenCalled();
        expect(worktreeService.deleteBranch).not.toHaveBeenCalled();
        expect(localGitService.appendSystemActivityNow).not.toHaveBeenCalled();
    });

    it('clears an empty resolved session without branch cleanup or activity', async () => {
        const { dispatch, localGitService, worktreeService } = createDispatch();
        const request = { sessionId: 'session-1' };
        worktreeService.continueConflict.mockResolvedValueOnce({ status: 'noChanges' });

        await expect(dispatch.dataBridge.continueMergeConflict(request)).resolves.toEqual({ status: 'noChanges' });
        expect(worktreeService.completeConflict).toHaveBeenCalledWith(request);
        expect(worktreeService.parkConflict).not.toHaveBeenCalled();
        expect(worktreeService.deleteBranchConflict).not.toHaveBeenCalled();
        expect(localGitService.appendSystemActivityNow).not.toHaveBeenCalled();
    });

    it('returns dirty primary changes without branch cleanup or integration activity', async () => {
        const { dispatch, localGitService, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const changes = [{ path: 'later.txt', tracked: false, onDisk: true, kind: 'untracked' }];
        worktreeService.integrate.mockResolvedValueOnce({ changes, status: 'dirtyPrimary' });

        await expect(dispatch.dataBridge.integrateWorktree({
            branchName: 'feature',
            cardInternalId: 'card-1',
            deleteBranch: true,
            project,
            projectFolder: 'design',
            worktree: 1, worktreeBranch: 'feature',
        })).resolves.toEqual({ changes, status: 'dirtyPrimary' });

        expect(worktreeService.park).not.toHaveBeenCalled();
        expect(worktreeService.deleteBranch).not.toHaveBeenCalled();
        expect(localGitService.appendSystemActivityNow).not.toHaveBeenCalled();
    });

    it('commits reviewed primary changes inside the project lock', async () => {
        const calls = [];
        const projectOperationCoordinator = {
            run: vi.fn(async (_rootPath, operation) => {
                calls.push('lock');
                const result = await operation();
                calls.push('unlock');

                return result;
            }),
        };
        const { dispatch, worktreeService } = createDispatch({ projectOperationCoordinator });
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        worktreeService.commitReviewedPrimaryChanges.mockImplementation(async () => { calls.push('commit'); });

        await dispatch.dataBridge.commitPrimaryChanges({ message: 'Save', paths: ['later.txt'], project });

        expect(calls).toEqual(['lock', 'commit', 'unlock']);
        expect(projectOperationCoordinator.run).toHaveBeenCalledWith('C:/repo', expect.any(Function));
        expect(worktreeService.commitReviewedPrimaryChanges).toHaveBeenCalledWith(project, ['later.txt'], 'Save');
    });

    it('trashes a primary change inside the project lock and returns the refreshed list', async () => {
        const calls = [];
        const projectOperationCoordinator = {
            run: vi.fn(async (_rootPath, operation) => {
                calls.push('lock');
                const result = await operation();
                calls.push('unlock');

                return result;
            }),
        };
        const { dispatch, worktreeService } = createDispatch({ projectOperationCoordinator });
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const changes = [{ path: 'base.txt', tracked: true, onDisk: false, kind: 'deleted' }];
        worktreeService.trashPrimaryChange.mockImplementation(async () => {
            calls.push('trash');

            return changes;
        });

        await expect(dispatch.dataBridge.trashPrimaryChange({ path: 'base.txt', project })).resolves.toBe(changes);

        expect(calls).toEqual(['lock', 'trash', 'unlock']);
        expect(worktreeService.trashPrimaryChange).toHaveBeenCalledWith(project, 'base.txt');
    });

    it('keeps final conflict session until integration finalization succeeds', async () => {
        const { dispatch, localGitService, mergeConflictService, worktreeService } = createDispatch();
        const session = {
            id: 'session-1',
            metadata: { cardInternalId: 'card-1', deleteBranch: false, projectFolder: 'design' },
            projectBranch: 'main',
            projectId: 'local',
            projectRoot: 'C:/repo',
            worktree: 1, worktreeBranch: 'feature',
        };
        worktreeService.continueConflict.mockResolvedValueOnce({ branch: 'main', commit: 'a'.repeat(40), session, status: 'completed' });
        localGitService.appendSystemActivityNow.mockRejectedValueOnce(new Error('disk full'));

        await expect(dispatch.dataBridge.continueMergeConflict({ sessionId: 'session-1' }))
            .rejects.toThrow('card history tracking failed: disk full');
        expect(worktreeService.completeConflict).not.toHaveBeenCalled();

        worktreeService.continueConflict.mockResolvedValueOnce({ branch: 'main', commit: 'a'.repeat(40), session, status: 'completed' });
        await expect(dispatch.dataBridge.continueMergeConflict({ sessionId: 'session-1' }))
            .resolves.toEqual({ activityPath: 'design/activity/card__card-1.json', cardInternalId: 'card-1', status: 'completed' });
        expect(worktreeService.completeConflict).toHaveBeenCalledWith({ sessionId: 'session-1' });
        expect(mergeConflictService.updateMetadata).toHaveBeenCalledWith({ sessionId: 'session-1' }, { activityTracked: true });
    });

    it('does not synchronize the linked worktree again after conflict integration', async () => {
        const { dispatch, localGitService, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const session = {
            id: 'session-1',
            metadata: { cardInternalId: 'card-1', deleteBranch: false, projectFolder: 'design' },
            projectBranch: project.branch,
            projectId: project.id,
            projectRoot: project.rootPath,
            worktree: 1, worktreeBranch: 'feature',
        };
        worktreeService.continueConflict.mockResolvedValueOnce({ branch: 'main', commit: 'a'.repeat(40), session, status: 'completed' });

        await expect(dispatch.dataBridge.continueMergeConflict({ sessionId: 'session-1' }))
            .resolves.toMatchObject({ activityPath: 'design/activity/card__card-1.json', cardInternalId: 'card-1', status: 'completed' });

        expect(localGitService.appendSystemActivityNow).toHaveBeenCalledOnce();
        expect(worktreeService.synchronizeConflict).not.toHaveBeenCalled();
    });

    it('does not repeat branch deletion when history write is retried', async () => {
        const { dispatch, localGitService, mergeConflictService, worktreeService } = createDispatch();
        const session = {
            id: 'session-1', metadata: { branchName: 'feature', cardInternalId: 'card-1', deleteBranch: true, projectFolder: 'design' },
            projectBranch: 'main', projectId: 'local', projectRoot: 'C:/repo', worktree: 1, worktreeBranch: 'feature',
        };
        mergeConflictService.updateMetadata.mockImplementation((_request, updates) => {
            session.metadata = { ...session.metadata, ...updates };

            return session.metadata;
        });
        worktreeService.continueConflict.mockImplementation(async () => ({ branch: 'main', commit: 'a'.repeat(40), session, status: 'completed' }));
        localGitService.appendSystemActivityNow.mockRejectedValueOnce(new Error('disk full'));

        await expect(dispatch.dataBridge.continueMergeConflict({ sessionId: 'session-1' })).rejects.toThrow('disk full');
        expect(worktreeService.completeConflict).not.toHaveBeenCalled();
        await expect(dispatch.dataBridge.continueMergeConflict({ sessionId: 'session-1' })).resolves.toMatchObject({ branchDeleted: true });

        expect(worktreeService.deleteBranchConflict).toHaveBeenCalledOnce();
        expect(localGitService.appendSystemActivityNow).toHaveBeenCalledTimes(2);
    });

    it('delegates primary pull and refreshes monitored state after push', async () => {
        const { dispatch, localGitService, worktreeService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await dispatch.dataBridge.pull(project);
        await dispatch.dataBridge.push(project);

        expect(worktreeService.pullPrimary).toHaveBeenCalledWith(project);
        expect(localGitService.push).toHaveBeenCalledWith(project);
        expect(worktreeService.refreshLocal).toHaveBeenCalledOnce();
    });

    it('normalizes a stored local project without starting services before setup', async () => {
        const { actionSchedulerService, dispatch, localGitService } = createDispatch();
        const storedProject = { branch: 'main', id: 'C:/repo/nested', rootPath: 'C:/repo/nested' };
        localGitService.loadProjectConfig.mockResolvedValueOnce(null);

        await expect(dispatch.dataBridge.resolveProject(storedProject)).resolves.toEqual({ branch: 'topic', id: 'C:/repo', rootPath: 'C:/repo' });

        expect(localGitService.resolveLocalProject).toHaveBeenCalledWith(storedProject.rootPath);
        expect(localGitService.loadProjectConfig).not.toHaveBeenCalled();
        expect(actionSchedulerService.startProject).not.toHaveBeenCalled();
        expect(dispatch.dataBridge.getActiveProject()).toBeNull();
    });

    it('delegates safe action start requests to the shared runner', async () => {
        const { actionRunnerService, dispatch } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const request = {
            actionId: 'test', context: { file: 'design/F-1.md', kind: 'card' },
            runInput: { extraPrompt: 'focus', permissionMode: 'approve-for-me' },
        };

        await dispatch.dataBridge.loadProject(project, 'design');
        await expect(dispatch.actionBridge.startAction(request)).resolves.toBe('action-1');

        expect(actionRunnerService.start).toHaveBeenCalledWith(request);
    });

    it('delegates prompt preparation to the shared runner', async () => {
        const { actionRunnerService, dispatch } = createDispatch();
        const request = { actionId: 'test', context: { file: 'design/F-1.md', kind: 'card' } };

        await expect(dispatch.actionBridge.prepareActionPrompt(request)).resolves.toEqual({ prompt: 'Prepared prompt' });
        expect(actionRunnerService.prepareActionPrompt).toHaveBeenCalledWith(request);
    });

    it('delegates cancellation and streaming interaction by run ID', async () => {
        const { actionRunnerService, dispatch } = createDispatch();

        await dispatch.actionBridge.cancelActionRun('action-1');
        await dispatch.actionBridge.answerActionInput('action-1', { type: 'version', value: 'candidate 2' });
        await dispatch.actionBridge.sendActionMessage('action-1', 'approved');
        await dispatch.actionBridge.enqueueActionPrompt('action-1', 'next');
        await dispatch.actionBridge.editActionQueuedPrompt('action-1', 'prompt-1', 0, 'edited');
        await dispatch.actionBridge.deleteActionQueuedPrompt('action-1', 'prompt-1', 1);
        await dispatch.actionBridge.answerActionApproval('action-1', 41, 'accept');
        await dispatch.actionBridge.answerActionQuestion('action-1', 7, { confirm: ['Yes'] });
        await dispatch.actionBridge.dismissActionQuestions('action-1', 7);
        await dispatch.actionBridge.advanceActionForEachRecord('action-1');
        await dispatch.actionBridge.finishActionRun('action-1');

        expect(actionRunnerService.cancel).toHaveBeenCalledWith('action-1');
        expect(actionRunnerService.answerInput).toHaveBeenCalledWith('action-1', { type: 'version', value: 'candidate 2' });
        expect(actionRunnerService.sendAgentMessage).toHaveBeenCalledWith('action-1', 'approved');
        expect(actionRunnerService.enqueueAgentPrompt).toHaveBeenCalledWith('action-1', 'next');
        expect(actionRunnerService.editQueuedAgentPrompt).toHaveBeenCalledWith('action-1', 'prompt-1', 0, 'edited');
        expect(actionRunnerService.deleteQueuedAgentPrompt).toHaveBeenCalledWith('action-1', 'prompt-1', 1);
        expect(actionRunnerService.answerAgentApproval).toHaveBeenCalledWith('action-1', 41, 'accept');
        expect(actionRunnerService.answerAgentQuestion).toHaveBeenCalledWith('action-1', 7, { confirm: ['Yes'] });
        expect(actionRunnerService.dismissAgentQuestions).toHaveBeenCalledWith('action-1', 7);
        expect(actionRunnerService.advanceForEachRecord).toHaveBeenCalledWith('action-1');
        expect(actionRunnerService.finishAgentRun).toHaveBeenCalledWith('action-1');
    });

    it('delegates persisted waiting conversation closure through current project', async () => {
        const { actionSchedulerService, dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const reference = 'design/activity/project.json#conversation=conversation-1';
        await dispatch.dataBridge.loadProject(project, 'design');

        await expect(dispatch.actionBridge.closeWaitingActionConversation(reference, 'cancelled'))
            .resolves.toEqual({ id: 'conversation-1', path: reference, status: 'cancelled' });
        expect(localGitService.closeWaitingActivityConversation).toHaveBeenCalledWith(project, reference, 'cancelled');
        expect(actionSchedulerService.handleConversationClosed).toHaveBeenCalledWith('conversation-1', 'cancelled');
    });

    it('delegates persisted question dismissal through current project', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const reference = 'design/activity/project.json#conversation=conversation-1';
        await dispatch.dataBridge.loadProject(project, 'design');

        await expect(dispatch.actionBridge.dismissWaitingActionConversationQuestions(reference))
            .resolves.toEqual({ path: reference });
        expect(localGitService.dismissWaitingActivityConversationQuestions).toHaveBeenCalledWith(project, reference);
    });

    it('delegates targeted conversation view updates through current project', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const reference = 'design/activity/card__card-1.json#conversation=conversation-1';
        await dispatch.dataBridge.loadProject(project, 'design');

        await expect(dispatch.actionBridge.updateActionConversationViewed(reference, false))
            .resolves.toEqual({ id: 'conversation-1', path: reference, viewed: false });
        expect(localGitService.updateActivityConversationViewed).toHaveBeenCalledWith(project, reference, false);
    });

    it('announces a completed view-state write to every subscribed window', async () => {
        const { dispatch } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const reference = 'design/activity/card__card-1.json#conversation=conversation-1';
        await dispatch.dataBridge.loadProject(project, 'design');
        const firstWindow = vi.fn();
        const secondWindow = vi.fn();
        dispatch.actionBridge.onActionConversationViewed(firstWindow);
        dispatch.actionBridge.onActionConversationViewed(secondWindow);

        await dispatch.actionBridge.updateActionConversationViewed(reference, false);

        expect(firstWindow).toHaveBeenCalledWith({ conversationId: 'conversation-1', viewed: false });
        expect(secondWindow).toHaveBeenCalledWith({ conversationId: 'conversation-1', viewed: false });
    });

    it('announces nothing when the view-state write fails', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const reference = 'design/activity/card__card-1.json#conversation=conversation-1';
        await dispatch.dataBridge.loadProject(project, 'design');
        localGitService.updateActivityConversationViewed.mockRejectedValueOnce(new Error('disk failed'));
        const listener = vi.fn();
        dispatch.actionBridge.onActionConversationViewed(listener);

        await expect(dispatch.actionBridge.updateActionConversationViewed(reference, true)).rejects.toThrow('disk failed');
        expect(listener).not.toHaveBeenCalled();
    });

    it('stops announcing view-state writes to a window that unsubscribed', async () => {
        const { dispatch } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const reference = 'design/activity/card__card-1.json#conversation=conversation-1';
        await dispatch.dataBridge.loadProject(project, 'design');
        const listener = vi.fn();
        const stop = dispatch.actionBridge.onActionConversationViewed(listener);

        stop();
        await dispatch.actionBridge.updateActionConversationViewed(reference, true);

        expect(listener).not.toHaveBeenCalled();
    });

    it('delegates conversation splits through current project', async () => {
        const { actionRunnerService, dispatch } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const reference = 'design/activity/card__card-1.json#conversation=conversation-1';
        await dispatch.dataBridge.loadProject(project, 'design');

        await expect(dispatch.actionBridge.splitActionConversation(reference, 'message-2'))
            .resolves.toEqual({ id: 'split-1', messageId: 'message-2', path: `${reference}-split` });
        expect(actionRunnerService.splitConversation).toHaveBeenCalledWith(reference, 'message-2');
    });

    it('delegates atomic action restart with old run and new request', async () => {
        const { actionRunnerService, dispatch } = createDispatch();
        const request = { actionId: 'test', context: { kind: 'project' }, runInput: { continueFrom: 'conversation.json' } };

        await expect(dispatch.actionBridge.restartActionRun('action-1', request)).resolves.toBe('action-2');
        expect(actionRunnerService.restart).toHaveBeenCalledWith('action-1', request);
    });

    it('no longer exposes card-state notification to the renderer', () => {
        const { dispatch } = createDispatch();

        expect(dispatch.actionBridge.notifyActionCardStateChange).toBeUndefined();
    });

    it('detects a card state transition from the card file and reports it once, with no renderer attached', async () => {
        const { actionRunnerService, actionSchedulerService, localGitService } = await activateCardProject();
        const onCardChange = backendCardWatcher(localGitService);

        localGitService.loadFile.mockResolvedValue({ content: cardFile('card-1', 'ready'), path: CARD_PATH });
        await onCardChange({ changeKind: 'changed', path: CARD_PATH });

        expect(actionSchedulerService.handleCardStateChange).toHaveBeenCalledTimes(1);
        expect(actionSchedulerService.handleCardStateChange).toHaveBeenCalledWith('card-1', 'ready');
        expect(actionRunnerService.handleCardStateChange).toHaveBeenCalledTimes(1);
        expect(actionRunnerService.handleCardStateChange).toHaveBeenCalledWith('card-1', 'ready');
    });

    it('reports one transition for repeated writes of the same status', async () => {
        const { actionRunnerService, actionSchedulerService, localGitService } = await activateCardProject();
        const onCardChange = backendCardWatcher(localGitService);

        localGitService.loadFile.mockResolvedValue({ content: cardFile('card-1', 'ready'), path: CARD_PATH });
        await onCardChange({ changeKind: 'changed', path: CARD_PATH });
        await onCardChange({ changeKind: 'changed', path: CARD_PATH });

        expect(actionSchedulerService.handleCardStateChange).toHaveBeenCalledTimes(1);
        expect(actionRunnerService.handleCardStateChange).toHaveBeenCalledTimes(1);
    });

    it('reports no transition when a card is renamed with an unchanged status', async () => {
        const { actionRunnerService, actionSchedulerService, localGitService } = await activateCardProject();
        const onCardChange = backendCardWatcher(localGitService);

        localGitService.loadFile.mockResolvedValue({ content: cardFile('card-1', 'in progress'), path: 'design/F-1-renamed.md' });
        await onCardChange({ changeKind: 'changed', path: 'design/F-1-renamed.md' });
        await onCardChange({ changeKind: 'removed', path: CARD_PATH });

        expect(actionSchedulerService.handleCardStateChange).not.toHaveBeenCalled();
        expect(actionRunnerService.handleCardStateChange).not.toHaveBeenCalled();
    });

    it('marks unattended starts before delegating to the runner', async () => {
        const { actionRunnerService, dispatch } = createDispatch();
        const request = { actionId: 'test', context: { kind: 'project' }, runInput: {} };

        await dispatch.actionBridge.startUnattendedAction(request);

        expect(actionRunnerService.start).toHaveBeenCalledWith(request, { interactive: false });
    });

    it('owns search-agent command and prompt construction without reading models', async () => {
        const { agentModelCatalogService, agentRunnerService, dispatch } = createDispatch();
        agentModelCatalogService.load.mockRejectedValue(new Error('Model catalog unavailable'));
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        await dispatch.dataBridge.loadProject(project, 'design');

        await dispatch.actionBridge.runSearchRegexpAgent('find beta cards', vi.fn());

        expect(agentModelCatalogService.load).not.toHaveBeenCalled();

        expect(agentRunnerService.run).toHaveBeenCalledWith(project, expect.objectContaining({
            account: { agent: 'codex', id: 'codex-initial', kind: 'initial', name: 'Default' },
            agentTaskTrackingEnabled: false,
            activityOrigin: { kind: 'project' },
            command: [
                'codex', '--sandbox', 'workspace-write', '--ask-for-approval', 'on-request',
                '-c', 'tools.update_plan.enabled=false', '--search', 'exec', '--json',
            ],
            prompt: expect.stringContaining('find beta cards'),
        }), expect.any(Function));
    });

    it('routes agent account operations to the account service for the local renderer only', async () => {
        const { agentAccountService, dispatch } = createDispatch();

        expect(dispatch.invokeLocal('listAgentAccounts')).toEqual([{ id: 'codex-initial', agent: 'codex', kind: 'initial', name: 'Default' }]);
        await expect(dispatch.invokeLocal('addAgentAccount', ['claude'])).resolves.toMatchObject({ agent: 'claude', id: 'account-1' });
        await expect(dispatch.invokeLocal('loginAgentAccount', ['account-1'])).resolves.toBe('loginRequired');
        await expect(dispatch.invokeLocal('loadAgentAccountStatus', ['account-1'])).resolves.toBe('available');
        expect(dispatch.invokeLocal('renameAgentAccount', ['codex-initial', 'Main'])).toMatchObject({ name: 'Main' });
        await expect(dispatch.invokeLocal('reselectAgentAccountDirectory', ['account-1'])).resolves.toBeNull();
        await dispatch.invokeLocal('removeAgentAccount', ['account-1']);

        expect(agentAccountService.addAccount).toHaveBeenCalledWith('claude');
        expect(agentAccountService.login).toHaveBeenCalledWith('account-1');
        expect(agentAccountService.renameAccount).toHaveBeenCalledWith('codex-initial', 'Main');
        expect(agentAccountService.reselectDirectory).toHaveBeenCalledWith('account-1');
        expect(agentAccountService.removeAccount).toHaveBeenCalledWith('account-1');
        expect(() => dispatch.invoke('loginAgentAccount', ['account-1'])).toThrow('Unknown remote-control method: loginAgentAccount');
        expect(() => dispatch.invoke('addAgentAccount', ['codex'])).toThrow('Unknown remote-control method');
    });

    it('keeps the shared method table available to the local renderer', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await dispatch.invokeLocal('loadProjectRoot', [project, 'design']);

        expect(localGitService.loadProjectRoot).toHaveBeenCalledWith(project, 'design');
    });

    it('invokes shared method table for remote control', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await dispatch.invoke('loadProjectRoot', [project, 'design']);

        expect(localGitService.loadProjectRoot).toHaveBeenCalledWith(project, 'design');
    });

    it('forwards project root exclusion through the shared method table', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await dispatch.invoke('loadProject', [project, 'design', 'design/active']);

        expect(localGitService.loadProject).toHaveBeenCalledWith(project, 'design', 'design/active');
    });

    it('forwards single file reads through the data bridge', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await dispatch.dataBridge.loadFile(project, 'design/F-1.md');

        expect(localGitService.loadFile).toHaveBeenCalledWith(project, 'design/F-1.md');
    });

    it('forwards repository text file reads through the data bridge', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await dispatch.dataBridge.loadTextFile(project, 'design/activity/card__card-1.json');

        expect(localGitService.loadTextFile).toHaveBeenCalledWith(project, 'design/activity/card__card-1.json');
    });

    it('reveals a resolved project entry in the file explorer', async () => {
        const showItemInFolder = vi.fn();
        const { dispatch, localGitService } = createDispatch({ showItemInFolder });
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        await dispatch.dataBridge.loadProject(project, 'design');

        await dispatch.dataBridge.showInFileExplorer({ path: 'design/F-1.md' });

        expect(localGitService.resolveExistingProjectEntry).toHaveBeenCalledWith(project, 'design/F-1.md');
        expect(showItemInFolder).toHaveBeenCalledWith('C:/repo/design/F-1.md');
    });

    it('does not reveal an entry that fails to resolve', async () => {
        const showItemInFolder = vi.fn();
        const { dispatch, localGitService } = createDispatch({ showItemInFolder });
        localGitService.resolveExistingProjectEntry.mockRejectedValueOnce(new Error('Project entry does not exist: design/gone.md'));

        await expect(dispatch.dataBridge.showInFileExplorer({ path: 'design/gone.md' }))
            .rejects.toThrow('Project entry does not exist: design/gone.md');
        expect(showItemInFolder).not.toHaveBeenCalled();
    });

    it('runs and cancels stats calculations through worker service for active project', async () => {
        const { dispatch, projectStatsWorkerService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        await dispatch.dataBridge.loadProjectRoot(project, 'design');

        await dispatch.dataBridge.calculateActivityStats(project, ['design/activity/project.json'], 'stats-1');
        await dispatch.dataBridge.cancelActivityStatsCalculation('stats-1');

        expect(projectStatsWorkerService.calculate).toHaveBeenCalledWith(
            project.rootPath,
            ['design/activity/project.json'],
            'stats-1',
        );
        expect(projectStatsWorkerService.cancel).toHaveBeenCalledWith('stats-1');
    });

    it('forwards agent conversation reference listing through the data bridge', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await expect(dispatch.dataBridge.listAgentConversationReferences(project, 'design')).resolves.toEqual([
            'design/activity/project.json#conversation=conversation-1',
        ]);
        expect(localGitService.listAgentConversationReferences).toHaveBeenCalledWith(project, 'design');
    });

    it('forwards activity-file conversation loading through the data bridge', async () => {
        const { dispatch, localGitService } = createDispatch();
        const path = 'design/activity/card__card-1.json';

        await expect(dispatch.dataBridge.loadActivityConversations(path)).resolves.toEqual([]);
        expect(localGitService.loadActivityConversations).toHaveBeenCalledWith(null, path);
    });

    it('resolves tool liveness for both single and activity history loads', async () => {
        const { dispatch, localGitService, agentRunnerService } = createDispatch();
        const stored = { id: 'conversation-1', entries: [{ status: 'running' }] };
        const resolved = { ...stored, entries: [{ status: 'cancelled' }] };
        localGitService.loadAgentConversation.mockResolvedValue(stored);
        localGitService.loadActivityConversations.mockResolvedValue([stored]);
        agentRunnerService.resolveHistoricalConversation.mockReturnValue(resolved);

        await expect(dispatch.dataBridge.loadAgentConversation('activity.json#conversation=conversation-1')).resolves.toEqual(resolved);
        await expect(dispatch.dataBridge.loadActivityConversations('activity.json')).resolves.toEqual([resolved]);
        expect(agentRunnerService.resolveHistoricalConversation).toHaveBeenCalledTimes(2);
        expect(agentRunnerService.resolveHistoricalConversation).toHaveBeenCalledWith(stored);
    });

    it('forwards project asset reads through the data bridge', async () => {
        const { dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };

        await dispatch.dataBridge.loadProjectAsset(project, 'actions/icon.png');

        expect(localGitService.loadProjectAsset).toHaveBeenCalledWith(project, 'actions/icon.png');
    });

    it('forwards absolute image file reads through the data bridge', async () => {
        const { dispatch, localGitService } = createDispatch();

        await dispatch.dataBridge.loadImageFile('C:/images/photo.png');

        expect(localGitService.loadImageFile).toHaveBeenCalledWith('C:/images/photo.png');
    });

    it('forwards absolute JSON reads and writes through the data bridge', async () => {
        const { dispatch, localGitService } = createDispatch();
        const file = { content: '{"value":2}', path: 'C:/shared/data.json' };

        await dispatch.dataBridge.loadLocalJsonFile(file.path);
        await dispatch.dataBridge.saveLocalJsonFile(file);

        expect(localGitService.loadLocalJsonFile).toHaveBeenCalledWith(file.path);
        expect(localGitService.saveLocalJsonFile).toHaveBeenCalledWith(file);
    });

    it('exposes shared action run subscriptions through the action bridge', () => {
        const { actionRunnerService, dispatch } = createDispatch();
        const callback = vi.fn();

        dispatch.actionBridge.onActionRun(callback);

        expect(actionRunnerService.subscribe).toHaveBeenCalledWith(callback);
    });

    it('loads authoritative action run recovery through the action bridge', () => {
        const { actionRunnerService, dispatch } = createDispatch();

        const snapshot = dispatch.actionBridge.loadActionRunRecoverySnapshot(['run-ended']);

        expect(snapshot).toEqual({
            activeRunEvents: [{ runId: 'run-1', sequence: 1 }],
            terminalResults: [{ failure: null, runId: 'run-ended', status: 'completed' }],
        });
        expect(actionRunnerService.loadRunRecoverySnapshot).toHaveBeenCalledWith(['run-ended']);
    });

    it('forwards schedule management through the action bridge', async () => {
        const { actionSchedulerService, dispatch } = createDispatch();

        await expect(dispatch.actionBridge.listActiveSchedules()).resolves.toEqual([]);
        await expect(dispatch.actionBridge.deleteSchedule('schedule-1')).resolves.toEqual([]);
        const actionRequest = {
            actionId: 'implement', context: { cardInternalId: 'card-1', kind: 'card' },
            trigger: { timestamp: '2099-07-07T10:30:00.000Z', type: 'at' },
        };
        await expect(dispatch.actionBridge.registerActionSchedule(actionRequest)).resolves.toEqual({ id: 'schedule-1' });
        const request = { actionId: 'implement', cardInternalIds: ['card-1'], readyState: 'ready', trigger: { type: 'now' } };
        await expect(dispatch.actionBridge.registerSequenceSchedule(request)).resolves.toEqual({ id: 'sequence-1' });

        expect(actionSchedulerService.listActiveSchedules).toHaveBeenCalledOnce();
        expect(actionSchedulerService.deleteSchedule).toHaveBeenCalledWith('schedule-1');
        expect(actionSchedulerService.registerActionSchedule).toHaveBeenCalledWith(actionRequest);
        expect(actionSchedulerService.registerSequenceSchedule).toHaveBeenCalledWith(request);
    });

    it('exposes worktree state subscriptions through the data bridge', () => {
        const { dispatch, worktreeService } = createDispatch();
        const callback = vi.fn();

        dispatch.dataBridge.onWorktreesChanged(callback);

        expect(worktreeService.subscribe).toHaveBeenCalledWith(callback);
    });

    it('loads history with the runner-owned actions folder and shared definition resolver', async () => {
        const { actionRunnerService, dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const request = { actionId: 'test', context: { file: 'design/F-1.md', kind: 'card' } };
        await dispatch.dataBridge.loadProject(project, 'design');

        await dispatch.actionBridge.loadActionRunHistory(request);

        expect(actionRunnerService.requireProjectFolder).toHaveBeenCalled();
        expect(localGitService.loadActionRunHistory).toHaveBeenCalledWith(project, { ...request, projectFolder: 'design' });
    });

    it('loads card activity and historical files through the primary checkout', async () => {
        const { actionRunnerService, dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const fileRequest = { commit: 'a'.repeat(40), parent: false, path: 'design/F-1.md' };
        await dispatch.dataBridge.loadProject(project, 'design');

        await dispatch.actionBridge.loadCardActivity({ cardInternalId: 'card-1' });
        await dispatch.actionBridge.readFileAtCommit(fileRequest);

        expect(actionRunnerService.requireProjectFolder).toHaveBeenCalled();
        expect(localGitService.loadCardActivity).toHaveBeenCalledWith(project, 'design', 'card-1', []);
        expect(localGitService.readFileAtCommit).toHaveBeenCalledWith(project, fileRequest);
    });

    it('updates complete card action settings through the primary checkout', async () => {
        const { actionRunnerService, dispatch, localGitService } = createDispatch();
        const project = { branch: 'main', id: 'local', rootPath: 'C:/repo' };
        const request = {
            actionId: 'review',
            cardInternalId: 'card-1',
            settings: { agent: 'codex', model: 'gpt-5', permissionMode: 'ask-for-approval', thinkingLevel: 'high' },
        };
        await dispatch.dataBridge.loadProject(project, 'design');

        await dispatch.actionBridge.updateCardActionSettings(request);

        expect(actionRunnerService.requireProjectFolder).toHaveBeenCalled();
        expect(localGitService.updateCardActionSettings).toHaveBeenCalledWith(
            project,
            'design',
            request.cardInternalId,
            request.actionId,
            request.settings,
        );
    });

});
