import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const mainPath = join(currentDirectory, '..', '..', 'main.js');
const preloadPath = join(currentDirectory, 'preload.js');
const defaultDesktopConfig = {
    agentProfiles: [{ command: ['codex'], defaultThinkingLevel: 'none', models: ['gpt-5.5'], name: 'codex' }],
    agentSelection: {
        activeAgent: 'codex', permissionMode: 'ask-for-approval',
        settingsByAgent: { codex: { model: 'gpt-5.5', thinkingLevel: 'none' } },
    },
};

function createPreloadHarness(options = {}) {
    const origin = options.origin ?? 'http://localhost:5173';
    const href = options.href ?? `${origin}/`;
    const allowedOrigins = options.allowedOrigins ?? ['http://localhost:5173'];
    const trustedLocation = options.trustedLocation ?? 'http://localhost:5173';
    const desktopConfig = options.desktopConfig ?? defaultDesktopConfig;
    const body = {
        appendChild: vi.fn(),
        innerHTML: 'app',
    };
    const document = {
        body,
        createElement: vi.fn(() => ({
            setAttribute: vi.fn(),
            style: {},
            textContent: '',
        })),
    };
    const window = { addEventListener: vi.fn(), location: { href, origin } };
    const exposed = {};
    const contextBridge = {
        exposeInMainWorld: vi.fn((name, bridge) => {
            exposed[name] = bridge;
            window[name] = bridge;
        }),
    };
    const electron = {
        contextBridge,
        ipcRenderer: { invoke: vi.fn(async () => null), on: vi.fn(), removeListener: vi.fn(), send: vi.fn() },
        webUtils: { getPathForFile: vi.fn(() => 'C:\\Files\\report.pdf') },
    };
    const argv = [
        `--md2-bridge-allowed-origins=${encodeURIComponent(JSON.stringify(allowedOrigins))}`,
        `--md2-bridge-trusted-location=${encodeURIComponent(trustedLocation)}`,
        `--md2-desktop-config=${encodeURIComponent(JSON.stringify(desktopConfig))}`,
        `--md2-sentry-enabled=${options.sentryEnabled ?? false}`,
        ...(options.startupProjectPath ? [`--md2-startup-project=${encodeURIComponent(options.startupProjectPath)}`] : []),
    ];
    const mockedModules = { electron };
    const fakeRequire = (moduleName) => mockedModules[moduleName];
    const module = { exports: {} };
    const context = vm.createContext({
        document,
        module,
        exports: module.exports,
        process: { argv },
        require: fakeRequire,
        URL,
        window,
    });
    const script = new vm.Script(readFileSync(preloadPath, 'utf8'), { filename: preloadPath });

    script.runInContext(context);

    return { document, electron, exposed, window };
}

describe('preload desktop agent bridge', () => {
    it.each([true, false])('exposes main-process Sentry reporting state %s', (sentryEnabled) => {
        const { exposed } = createPreloadHarness({ sentryEnabled });
        expect(exposed.md2Sentry.reportingEnabled).toBe(sentryEnabled);
    });

    it('exposes only the named desktop bridges through contextBridge', () => {
        const { electron, exposed, window } = createPreloadHarness();

        expect(electron.contextBridge.exposeInMainWorld).toHaveBeenCalledTimes(16);
        expect(Object.keys(exposed).sort()).toEqual([
            'md2Actions',
            'md2AgentAccounts',
            'md2AntigravityRuntime',
            'md2ApplicationState',
            'md2ClaudeRuntime',
            'md2Clipboard',
            'md2CodexRuntime',
            'md2Config',
            'md2Data',
            'md2Files',
            'md2Lifecycle',
            'md2Remarkable',
            'md2RemoteControl',
            'md2Sentry',
            'md2Theme',
            'md2Updates',
        ]);
        expect(window.require).toBeUndefined();
        expect(exposed.md2Data.openProjectFolder).toEqual(expect.any(Function));
        expect(exposed.md2Data.initializeLocalProject).toEqual(expect.any(Function));
        expect(exposed.md2ApplicationState.read).toEqual(expect.any(Function));
        expect(exposed.md2Files.getPathForFile).toEqual(expect.any(Function));
        expect(exposed.md2Data.selectWorktreeFolder).toEqual(expect.any(Function));
        expect(exposed.md2Data.showInFileExplorer).toEqual(expect.any(Function));
        expect(exposed.md2Data.loadAgentAvailability).toEqual(expect.any(Function));
        expect(exposed.md2Data.loadLocalJsonFile).toEqual(expect.any(Function));
        expect(exposed.md2Data.saveLocalJsonFile).toEqual(expect.any(Function));
        expect(exposed.md2Data.prepareWorktree).toEqual(expect.any(Function));
        expect(exposed.md2Data.commitWorktree).toEqual(expect.any(Function));
        expect(exposed.md2Data.commitPrimaryChanges).toEqual(expect.any(Function));
        expect(exposed.md2Data.trashPrimaryChange).toEqual(expect.any(Function));
        expect(exposed.md2Data.discardWorktreeChanges).toEqual(expect.any(Function));
        expect(exposed.md2Data.deleteLocalBranch).toEqual(expect.any(Function));
        expect(exposed.md2Data.integrateWorktree).toEqual(expect.any(Function));
        expect(exposed.md2Data.getMergeConflictSession).toEqual(expect.any(Function));
        expect(exposed.md2Data.launchMergeConflictResolver).toEqual(expect.any(Function));
        expect(exposed.md2Data.markMergeConflictResolved).toEqual(expect.any(Function));
        expect(exposed.md2Data.continueMergeConflict).toEqual(expect.any(Function));
        expect(exposed.md2Data.abortMergeConflict).toEqual(expect.any(Function));
        expect(exposed.md2Data.rescanMergeConflict).toEqual(expect.any(Function));
        expect(exposed.md2Data.onMergeConflictSessionChanged).toEqual(expect.any(Function));
        expect(exposed.md2Data.parkWorktree).toEqual(expect.any(Function));
        expect(exposed.md2Data.pullWorktree).toEqual(expect.any(Function));
        expect(exposed.md2Data.pull).toEqual(expect.any(Function));
        expect(exposed.md2Data.pushWorktree).toEqual(expect.any(Function));
        expect(exposed.md2Data.refreshWorktrees).toEqual(expect.any(Function));
        expect(exposed.md2Data.onWorktreesChanged).toEqual(expect.any(Function));
        expect(exposed.md2Actions.prepareActionPrompt).toEqual(expect.any(Function));
        expect(exposed.md2Actions.deleteSchedule).toEqual(expect.any(Function));
        expect(exposed.md2Actions.listActiveSchedules).toEqual(expect.any(Function));
        expect(exposed.md2Actions.registerSequenceSchedule).toEqual(expect.any(Function));
        expect(exposed.md2Actions.startAction).toEqual(expect.any(Function));
        expect(exposed.md2Actions.answerActionInput).toEqual(expect.any(Function));
        expect(exposed.md2Actions.advanceActionForEachRecord).toEqual(expect.any(Function));
        expect(exposed.md2Actions.sendActionMessage).toEqual(expect.any(Function));
        expect(exposed.md2Actions.compactActionConversation).toEqual(expect.any(Function));
        expect(exposed.md2Actions.splitActionConversation).toEqual(expect.any(Function));
        expect(exposed.md2Actions.answerActionApproval).toEqual(expect.any(Function));
        expect(exposed.md2Actions.answerActionQuestion).toEqual(expect.any(Function));
        expect(exposed.md2Actions.dismissActionQuestions).toEqual(expect.any(Function));
        expect(exposed.md2Actions.closeWaitingActionConversation).toEqual(expect.any(Function));
        expect(exposed.md2Actions.dismissWaitingActionConversationQuestions).toEqual(expect.any(Function));
        expect(exposed.md2Actions.updateActionConversationViewed).toEqual(expect.any(Function));
        expect(exposed.md2Actions.updateCardActionSettings).toEqual(expect.any(Function));
        expect(exposed.md2Actions.finishActionRun).toEqual(expect.any(Function));
        expect(exposed.md2Actions.generateWorktreeFileDiff).toEqual(expect.any(Function));
        expect(exposed.md2Actions.listCommitChanges).toEqual(expect.any(Function));
        expect(exposed.md2Actions.listWorktreeChanges).toEqual(expect.any(Function));
        expect(exposed.md2Actions.generateWorktreeDiff).toBeUndefined();
        expect(exposed.md2Actions.restartActionRun).toEqual(expect.any(Function));
        expect(exposed.md2Actions.loadActionRunRecoverySnapshot).toEqual(expect.any(Function));
        expect(exposed.md2Actions.notifyActionCardStateChange).toBeUndefined();
        expect(exposed.md2Actions.runCommand).toBeUndefined();
        expect(exposed.md2Lifecycle.onFlushRequested).toEqual(expect.any(Function));
        expect(exposed.md2RemoteControl.onStatusChange).toEqual(expect.any(Function));
        expect(exposed.md2ClaudeRuntime.getClaudeRateLimits).toEqual(expect.any(Function));
        expect(exposed.md2ClaudeRuntime.onClaudeRateLimits).toEqual(expect.any(Function));
        expect(exposed.md2CodexRuntime.consumeCodexRateLimitResetCredit).toEqual(expect.any(Function));
        expect(exposed.md2CodexRuntime.getCodexRateLimits).toEqual(expect.any(Function));
        expect(exposed.md2CodexRuntime.onCodexRateLimits).toEqual(expect.any(Function));
        expect(exposed.md2CodexRuntime.onCodexUpdateRequired).toEqual(expect.any(Function));
        expect(exposed.md2CodexRuntime.updateCodexCli).toEqual(expect.any(Function));
        expect(exposed.md2Updates.dismiss).toEqual(expect.any(Function));
        expect(exposed.md2Updates.getSnapshot).toEqual(expect.any(Function));
        expect(exposed.md2Updates.install).toEqual(expect.any(Function));
        expect(exposed.md2Updates.onChanged).toEqual(expect.any(Function));
        expect(exposed.md2Sentry.request).toEqual(expect.any(Function));
    });

    it('exposes agent account operations through the local bridge invoke channel', async () => {
        const { electron, exposed } = createPreloadHarness();
        const account = { id: 'account-1', agent: 'codex', kind: 'directory', name: 'work', configDirectory: 'C:/accounts/work' };
        electron.ipcRenderer.invoke.mockResolvedValueOnce(account);

        await expect(exposed.md2AgentAccounts.addAgentAccount('codex')).resolves.toEqual(account);

        expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith('md2-local-bridge:invoke', { eventId: null, method: 'addAgentAccount', params: ['codex'] });
        expect(Object.keys(exposed.md2AgentAccounts).sort()).toEqual([
            'addAgentAccount',
            'listAgentAccounts',
            'loadAgentAccountStatus',
            'loginAgentAccount',
            'removeAgentAccount',
            'renameAgentAccount',
            'reselectAgentAccountDirectory',
        ]);
    });

    it('exposes application state only through scoped IPC methods', async () => {
        const { electron, exposed } = createPreloadHarness();
        electron.ipcRenderer.invoke
            .mockResolvedValueOnce({ 'md2.lastProject': 'stored-project' })
            .mockResolvedValueOnce('next-project')
            .mockResolvedValueOnce(undefined);

        await expect(exposed.md2ApplicationState.read()).resolves.toEqual({ 'md2.lastProject': 'stored-project' });
        await expect(exposed.md2ApplicationState.write('md2.lastProject', 'next-project')).resolves.toBe('next-project');
        await expect(exposed.md2ApplicationState.remove('md2.lastProject')).resolves.toBeUndefined();

        expect(electron.ipcRenderer.invoke).toHaveBeenNthCalledWith(1, 'md2-application-state:read', null);
        expect(electron.ipcRenderer.invoke).toHaveBeenNthCalledWith(2, 'md2-application-state:write', 'md2.lastProject', 'next-project');
        expect(electron.ipcRenderer.invoke).toHaveBeenNthCalledWith(3, 'md2-application-state:remove', 'md2.lastProject');
        expect(exposed.md2ApplicationState.ipcRenderer).toBeUndefined();
    });

    it('resolves renderer File paths only through Electron webUtils', () => {
        const { electron, exposed } = createPreloadHarness();
        const file = { name: 'report.pdf' };

        expect(exposed.md2Files.getPathForFile(file)).toBe('C:\\Files\\report.pdf');
        expect(electron.webUtils.getPathForFile).toHaveBeenCalledWith(file);
        expect(exposed.md2Files.webUtils).toBeUndefined();
    });

    it('exposes scoped update snapshot operations without renderer URL input', async () => {
        const { electron, exposed } = createPreloadHarness();
        const callback = vi.fn();
        const snapshot = { error: null, received: 0, state: 'available', total: null, version: '0.6.0' };
        electron.ipcRenderer.invoke.mockResolvedValueOnce(snapshot);
        const unsubscribe = exposed.md2Updates.onChanged(callback);
        const listenerCall = electron.ipcRenderer.on.mock.calls.find(([channel]) => channel === 'md2-update:changed');
        const listener = listenerCall[1];

        listener({ sender: 'internal' }, snapshot);
        await expect(exposed.md2Updates.getSnapshot()).resolves.toEqual(snapshot);
        await exposed.md2Updates.install('https://evil.test/installer.exe');
        await exposed.md2Updates.dismiss();
        unsubscribe();

        expect(callback).toHaveBeenCalledWith(snapshot);
        expect(electron.ipcRenderer.invoke).toHaveBeenNthCalledWith(1, 'md2-update:get-snapshot');
        expect(electron.ipcRenderer.invoke).toHaveBeenNthCalledWith(2, 'md2-update:install');
        expect(electron.ipcRenderer.invoke).toHaveBeenNthCalledWith(3, 'md2-update:dismiss');
        expect(electron.ipcRenderer.removeListener).toHaveBeenCalledWith('md2-update:changed', listener);
        expect(exposed.md2Updates.ipcRenderer).toBeUndefined();
    });

    it.each(['md2Data', 'md2Actions'])('subscribes shared model lists through %s', (surface) => {
        const { electron, exposed } = createPreloadHarness();
        const callback = vi.fn();
        const unsubscribe = exposed[surface].onAgentModelCatalogChanged(callback);
        const listener = electron.ipcRenderer.on.mock.calls.find(([channel]) => channel === 'md2-local-bridge:event')[1];
        const request = electron.ipcRenderer.send.mock.calls.find(([channel]) => channel === 'md2-local-bridge:subscribe')[1];
        const catalog = { agent: 'codex', models: [] };
        listener({}, { eventId: request.subscriptionId, payload: catalog });
        expect(request.method).toBe('onAgentModelCatalogChanged');
        expect(callback).toHaveBeenCalledWith(catalog);
        unsubscribe();
        expect(electron.ipcRenderer.send).toHaveBeenCalledWith('md2-local-bridge:unsubscribe', request.subscriptionId);
    });

    it('subscribes and unsubscribes worktree state through validated IPC channels', () => {
        const { electron, exposed } = createPreloadHarness();
        const callback = vi.fn();
        const unsubscribe = exposed.md2Data.onWorktreesChanged(callback);
        const listenerCall = electron.ipcRenderer.on.mock.calls.find(([channel]) => channel === 'md2-local-bridge:event');
        const listener = listenerCall[1];
        const subscriptionRequest = electron.ipcRenderer.send.mock.calls.find(([channel]) => channel === 'md2-local-bridge:subscribe')[1];

        listener({}, {
            eventId: subscriptionRequest.subscriptionId,
            payload: { error: null, primaryStatus: null, project: null, records: [] },
        });
        unsubscribe();

        expect(subscriptionRequest).toEqual(expect.objectContaining({ method: 'onWorktreesChanged', params: [] }));
        expect(callback).toHaveBeenCalledWith({ error: null, primaryStatus: null, project: null, records: [] });
        expect(electron.ipcRenderer.send).toHaveBeenCalledWith('md2-local-bridge:unsubscribe', subscriptionRequest.subscriptionId);
    });

    it('subscribes and unsubscribes conversation view state through validated IPC channels', () => {
        const { electron, exposed } = createPreloadHarness();
        const callback = vi.fn();
        const unsubscribe = exposed.md2Actions.onActionConversationViewed(callback);
        const listenerCall = electron.ipcRenderer.on.mock.calls.find(([channel]) => channel === 'md2-local-bridge:event');
        const listener = listenerCall[1];
        const subscriptionRequest = electron.ipcRenderer.send.mock.calls.find(([channel]) => channel === 'md2-local-bridge:subscribe')[1];
        const event = { conversationId: 'conversation-1', viewed: false };

        listener({}, { eventId: subscriptionRequest.subscriptionId, payload: event });
        unsubscribe();

        expect(subscriptionRequest).toEqual(expect.objectContaining({ method: 'onActionConversationViewed', params: [] }));
        expect(callback).toHaveBeenCalledWith(event);
        expect(electron.ipcRenderer.send).toHaveBeenCalledWith('md2-local-bridge:unsubscribe', subscriptionRequest.subscriptionId);
    });

    it('subscribes to account-wide Codex runtime updates through local IPC', () => {
        const { electron, exposed } = createPreloadHarness();
        const callback = vi.fn();
        const unsubscribe = exposed.md2CodexRuntime.onCodexRateLimits(callback);
        const listenerCall = electron.ipcRenderer.on.mock.calls.find(([channel]) => channel === 'md2-local-bridge:event');
        const listener = listenerCall[1];
        const subscriptionRequest = electron.ipcRenderer.send.mock.calls.find(([channel]) => channel === 'md2-local-bridge:subscribe')[1];
        const snapshot = { available: true, buckets: [], observedAt: 10, rateLimitResetCredits: null };

        listener({}, { eventId: subscriptionRequest.subscriptionId, payload: snapshot });
        unsubscribe();

        expect(subscriptionRequest).toEqual(expect.objectContaining({ method: 'onCodexRateLimits', params: [] }));
        expect(callback).toHaveBeenCalledWith(snapshot);
        expect(electron.ipcRenderer.send).toHaveBeenCalledWith('md2-local-bridge:unsubscribe', subscriptionRequest.subscriptionId);
    });

    it('invokes Codex reset redemption through local IPC', async () => {
        const { electron, exposed } = createPreloadHarness();
        electron.ipcRenderer.invoke.mockResolvedValueOnce({ outcome: 'reset' });

        await expect(exposed.md2CodexRuntime.consumeCodexRateLimitResetCredit('codex-initial', 'credit-1', 'attempt-1'))
            .resolves.toEqual({ outcome: 'reset' });

        expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith('md2-local-bridge:invoke', {
            eventId: null,
            method: 'consumeCodexRateLimitResetCredit',
            params: ['codex-initial', 'credit-1', 'attempt-1'],
        });
    });

    it('subscribes to account-wide Claude runtime updates through local IPC', () => {
        const { electron, exposed } = createPreloadHarness();
        const callback = vi.fn();
        const unsubscribe = exposed.md2ClaudeRuntime.onClaudeRateLimits(callback);
        const listenerCall = electron.ipcRenderer.on.mock.calls.find(([channel]) => channel === 'md2-local-bridge:event');
        const listener = listenerCall[1];
        const subscriptionRequest = electron.ipcRenderer.send.mock.calls.find(([channel]) => channel === 'md2-local-bridge:subscribe')[1];
        const snapshot = { available: true, observedAt: 10, windows: [] };

        listener({}, { eventId: subscriptionRequest.subscriptionId, payload: snapshot });
        unsubscribe();

        expect(subscriptionRequest).toEqual(expect.objectContaining({ method: 'onClaudeRateLimits', params: [] }));
        expect(callback).toHaveBeenCalledWith(snapshot);
        expect(electron.ipcRenderer.send).toHaveBeenCalledWith('md2-local-bridge:unsubscribe', subscriptionRequest.subscriptionId);
    });

    it('updates Codex without accepting renderer command input', async () => {
        const { electron, exposed } = createPreloadHarness();

        await exposed.md2CodexRuntime.updateCodexCli('malicious command');

        expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith('md2-local-bridge:invoke', {
            eventId: null,
            method: 'updateCodexCli',
            params: [],
        });
    });

    it('wraps remote-control callbacks without exposing ipcRenderer', () => {
        const { electron, exposed } = createPreloadHarness();
        const callback = vi.fn();
        const unsubscribe = exposed.md2RemoteControl.onStatusChange(callback);
        const listener = electron.ipcRenderer.on.mock.calls[0][1];

        listener({ sender: 'internal' }, { endpoint: 'ws://localhost:3555', running: true });
        unsubscribe();

        expect(electron.ipcRenderer.on).toHaveBeenCalledWith('md2-remote-control:status', expect.any(Function));
        expect(callback).toHaveBeenCalledWith({ endpoint: 'ws://localhost:3555', running: true });
        expect(electron.ipcRenderer.removeListener).toHaveBeenCalledWith('md2-remote-control:status', listener);
        expect(exposed.md2RemoteControl.ipcRenderer).toBeUndefined();
    });

    it('routes folder selection through the validated local bridge dispatcher', async () => {
        const { electron, exposed } = createPreloadHarness();

        await exposed.md2Data.openProjectFolder();

        expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith('md2-local-bridge:invoke', {
            eventId: null,
            method: 'openProjectFolder',
            params: [],
        });
        expect(electron.ipcRenderer.invoke).not.toHaveBeenCalledWith('md2-data:open-project-folder');
    });

    it('wraps lifecycle flush requests and confirmations without exposing ipcRenderer', () => {
        const { electron, exposed } = createPreloadHarness();
        const callback = vi.fn();
        const unsubscribe = exposed.md2Lifecycle.onFlushRequested(callback);
        const listener = electron.ipcRenderer.on.mock.calls[0][1];

        const request = { reason: 'app-quit', requestId: 'quit-1' };
        const result = { requestId: 'quit-1', success: true };
        listener({ sender: 'internal' }, request);
        exposed.md2Lifecycle.reportFlushResult(result);
        unsubscribe();

        expect(electron.ipcRenderer.on).toHaveBeenCalledWith('md2-lifecycle:flush-pending-commits', expect.any(Function));
        expect(callback).toHaveBeenCalledWith(request);
        expect(electron.ipcRenderer.send).toHaveBeenCalledWith('md2-lifecycle:flush-pending-commits-result', result);
        expect(electron.ipcRenderer.removeListener).toHaveBeenCalledWith('md2-lifecycle:flush-pending-commits', listener);
        expect(exposed.md2Lifecycle.ipcRenderer).toBeUndefined();
    });

    it('blocks privileged bridges and renders a warning for disallowed origins', () => {
        const { document, electron, exposed } = createPreloadHarness({
            href: 'https://evil.example/',
            origin: 'https://evil.example',
        });

        expect(electron.contextBridge.exposeInMainWorld).not.toHaveBeenCalled();
        expect(exposed.md2Data).toBeUndefined();
        expect(exposed.md2Actions).toBeUndefined();
        expect(exposed.md2Config).toBeUndefined();
        expect(document.body.innerHTML).toBe('');
        expect(document.body.appendChild).toHaveBeenCalled();
    });

    it('exposes bridges only to the exact packaged renderer file', () => {
        const trustedLocation = 'file:///C:/Program%20Files/MD2/resources/app.asar/renderer/index.html';
        const allowed = createPreloadHarness({
            allowedOrigins: [],
            href: `${trustedLocation}#board`,
            origin: 'null',
            trustedLocation,
        });
        const blocked = createPreloadHarness({
            allowedOrigins: [],
            href: 'file:///C:/Temp/untrusted.html',
            origin: 'null',
            trustedLocation,
        });

        expect(allowed.exposed.md2Data).toBeDefined();
        expect(blocked.exposed.md2Data).toBeUndefined();
    });

    it('updates cached desktop config only after persistence acknowledgement', async () => {
        const { electron, exposed } = createPreloadHarness();
        const nextConfig = {
            agentProfiles: [{ command: ['stored-agent'], defaultThinkingLevel: 'none', models: ['stored-model'], name: 'stored-agent' }],
            agentSelection: {
                activeAgent: 'stored-agent', permissionMode: 'ask-for-approval',
                settingsByAgent: { 'stored-agent': { model: 'stored-model', thinkingLevel: 'none' } },
            },
        };
        electron.ipcRenderer.invoke.mockResolvedValueOnce(nextConfig);

        expect(exposed.md2Config.getDesktopConfig()).toEqual(defaultDesktopConfig);
        const savePromise = exposed.md2Config.setDesktopConfig(nextConfig);

        expect(exposed.md2Config.getDesktopConfig()).not.toEqual(nextConfig);
        await expect(savePromise).resolves.toEqual(nextConfig);

        expect(exposed.md2Config.getDesktopConfig()).toEqual(nextConfig);
        expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith('md2-config:set-desktop', nextConfig);
    });

    it('exposes the decoded startup project path', () => {
        const { exposed } = createPreloadHarness({ startupProjectPath: 'C:\\Work Space\\répo' });

        expect(exposed.md2Data.getStartupProjectPath()).toBe('C:\\Work Space\\répo');
    });

    it('returns null when no startup project path was passed', () => {
        const { exposed } = createPreloadHarness();

        expect(exposed.md2Data.getStartupProjectPath()).toBeNull();
    });
});

describe('electron main isolation settings', () => {
    it('creates renderer windows with context isolation and without Node integration', () => {
        const source = readFileSync(mainPath, 'utf8');

        expect(source).toContain('nodeIntegration: false');
        expect(source).toContain('contextIsolation: true');
        expect(source).toContain('sandbox: true');
    });

    it('coordinates renderer flushing before remaining quit cleanup', () => {
        const source = readFileSync(mainPath, 'utf8');

        expect(source).toContain('LIFECYCLE_FLUSH_REQUEST_CHANNEL');
        expect(source).toContain('closeCoordinator.requestApplicationQuit()');
        expect(source).toContain('completeApplicationQuit: () => stopAndQuit()');
        expect(source).toContain('requestApplicationQuit: () => closeCoordinator.requestApplicationQuit()');
    });

    it('registers current update snapshot bridge before starting one update check', () => {
        const source = readFileSync(mainPath, 'utf8');
        const bridgeRegistration = source.indexOf('registerUpdateBridge({ getWindow: getPrimaryWindow, ipcMain, updateService })');
        const updateCheck = source.indexOf('void updateService.checkForUpdate()');

        expect(bridgeRegistration).toBeGreaterThan(-1);
        expect(updateCheck).toBeGreaterThan(bridgeRegistration);
    });

    it('opens renderer developer tools when Electron runs unpackaged', () => {
        const source = readFileSync(mainPath, 'utf8');

        expect(source).toContain('if (!app.isPackaged)');
        expect(source).toContain('window.webContents.openDevTools()');
    });
});
