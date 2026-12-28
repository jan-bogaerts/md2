import { afterEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { AgentModelCatalog } from '../../data/agent_model_catalog';
import { mergeAgentProfiles } from '../../data/agent_profiles';
import { setActionBridgeOverride, type ElectronActionBridge } from '../../data/electron_action_bridge';
import type { ElectronCodexRuntimeBridge } from '../../data/electron_codex_runtime_bridge';
import { setAntigravityRuntimeBridgeOverride } from '../../data/electron_antigravity_runtime_bridge';
import { dialogService, DialogService } from '../dialog_service';
import { agentCatalogFixture } from '../../test/agent_catalog_fixture';
import { AgentCapabilitiesService, agentCatalogChangedEvent, type AgentCapabilitiesProvider } from './agent_capabilities_service';
import { CodexCliUpdateService } from './codex_cli_update_service';

const profiles = mergeAgentProfiles([]);
const codex = profiles[0];
const claude = profiles[1];
const WORK_ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';

function provider(overrides: Partial<AgentCapabilitiesProvider> = {}): AgentCapabilitiesProvider {
    return {
        getAgentAvailability: vi.fn(async () => ({ codex: { available: true, error: null } })),
        getConnectionIdentity: () => 'host',
        getModelCatalog: vi.fn(async (profile) => agentCatalogFixture(profile)),
        ...overrides,
    };
}

function codexRuntimeBridge() {
    const updateCodexCli = vi.fn(async (): Promise<void> => undefined);
    const getCodexRateLimits = vi.fn(async () => null);
    const runtime: ElectronCodexRuntimeBridge = {
        consumeCodexRateLimitResetCredit: vi.fn(async () => ({ outcome: 'reset' as const })),
        getCodexRateLimits,
        onCodexRateLimits: vi.fn(() => vi.fn()),
        updateCodexCli,
    };

    return { runtime, updateCodexCli };
}

/** Builds a capabilities service whose Codex updater uses a fake bridge and a spied dialog service. */
function refreshFixture(overrides: Partial<AgentCapabilitiesProvider> = {}) {
    const capabilities = provider(overrides);
    const { runtime, updateCodexCli } = codexRuntimeBridge();
    const dialogs = new DialogService();
    const warning = vi.spyOn(dialogs, 'warning');
    const error = vi.spyOn(dialogs, 'error');
    const updater = new CodexCliUpdateService(() => runtime, dialogs);
    const service = new AgentCapabilitiesService(capabilities, updater);

    return { capabilities, error, service, updateCodexCli, warning };
}

function confirmUpdate(warning: MockInstance<DialogService['warning']>) {
    const action = warning.mock.calls[0]?.[1]?.action;
    if (!action) throw new Error('Expected Codex update action');

    return action.callback();
}

describe('Antigravity model refresh', () => {
    afterEach(() => {
        setAntigravityRuntimeBridgeOverride(null);
        vi.restoreAllMocks();
    });

    it('updates only after approval and preserves the prior catalog on failure', async () => {
        const { service, capabilities, updateCodexCli } = refreshFixture();
        const profile = profiles.find(({ name }) => name === 'antigravity')!;
        const updateAntigravityCli = vi.fn(async () => undefined);
        setAntigravityRuntimeBridgeOverride({getAntigravityRateLimits: vi.fn(), onAntigravityRateLimits: vi.fn(), updateAntigravityCli});
        const warning = vi.spyOn(dialogService, 'warning');
        const error = vi.spyOn(dialogService, 'error');
        await service.refreshCatalog(profile);
        expect(updateAntigravityCli).not.toHaveBeenCalled();
        expect(capabilities.getModelCatalog).not.toHaveBeenCalled();
        await confirmUpdate(warning);
        expect(updateCodexCli).not.toHaveBeenCalled();
        expect(updateAntigravityCli).toHaveBeenCalledOnce();
        expect(capabilities.getModelCatalog).toHaveBeenCalledOnce();
        const previous = service.getCatalogSnapshot(profile.name).catalog;
        expect(previous?.agent).toBe('antigravity');
        updateAntigravityCli.mockRejectedValueOnce(new Error('Update failed'));
        warning.mockClear();
        await service.refreshCatalog(profile);
        await confirmUpdate(warning);
        expect(error).toHaveBeenCalledOnce();
        expect(capabilities.getModelCatalog).toHaveBeenCalledOnce();
        expect(service.getCatalogSnapshot(profile.name).catalog).toBe(previous);
    });
});

describe('AgentCapabilitiesService refreshCatalog', () => {
    it('asks to update Codex first and changes nothing until the update is confirmed', async () => {
        const { capabilities, service, updateCodexCli, warning } = refreshFixture();

        await service.refreshCatalog(codex, WORK_ACCOUNT_ID);

        expect(warning).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ title: 'Update Codex before refresh' }));
        expect(warning.mock.calls[0][1]?.action?.label).toBe('Update Codex');
        expect(updateCodexCli).not.toHaveBeenCalled();
        expect(capabilities.getModelCatalog).not.toHaveBeenCalled();
    });

    it('updates Codex once and then discovers the selected account catalog', async () => {
        const getModelCatalog = vi.fn(async (profile: typeof codex, accountId: string | undefined) => (
            agentCatalogFixture(profile, ['gpt-6.2-sol'], accountId)
        ));
        const { service, updateCodexCli, warning } = refreshFixture({ getModelCatalog });
        await service.refreshCatalog(codex, WORK_ACCOUNT_ID);

        await confirmUpdate(warning);

        expect(updateCodexCli).toHaveBeenCalledOnce();
        expect(getModelCatalog).toHaveBeenCalledExactlyOnceWith(codex, WORK_ACCOUNT_ID, true);
        expect(service.getCatalogSnapshot('codex', WORK_ACCOUNT_ID).catalog?.models[0].id).toBe('gpt-6.2-sol');
    });

    it('keeps the previous catalog and skips discovery when the update fails', async () => {
        const { capabilities, error, service, updateCodexCli, warning } = refreshFixture();
        await service.loadCatalog(codex);
        const previous = service.getCatalogSnapshot('codex');
        updateCodexCli.mockRejectedValueOnce(new Error('permission denied'));
        await service.refreshCatalog(codex);

        await expect(confirmUpdate(warning)).rejects.toThrow('permission denied');

        expect(error).toHaveBeenCalledWith(expect.any(Error), { fallbackMessage: 'Codex update failed' });
        expect(capabilities.getModelCatalog).toHaveBeenCalledOnce();
        expect(service.getCatalogSnapshot('codex')).toBe(previous);
    });

    it('does not start a second update or probe while the workflow is active', async () => {
        let finishUpdate: () => void = () => undefined;
        const { capabilities, service, updateCodexCli, warning } = refreshFixture();
        updateCodexCli.mockImplementationOnce(() => new Promise<void>((resolve) => { finishUpdate = resolve; }));
        await service.refreshCatalog(codex);
        await service.refreshCatalog(codex);

        const first = confirmUpdate(warning);
        const duplicate = warning.mock.calls[1][1]?.action?.callback();
        finishUpdate();
        await Promise.all([first, duplicate]);

        expect(updateCodexCli).toHaveBeenCalledOnce();
        expect(capabilities.getModelCatalog).toHaveBeenCalledOnce();
    });

    it('refreshes Claude directly without a Codex update prompt', async () => {
        const { capabilities, service, updateCodexCli, warning } = refreshFixture();

        await service.refreshCatalog(claude);

        expect(warning).not.toHaveBeenCalled();
        expect(updateCodexCli).not.toHaveBeenCalled();
        expect(capabilities.getModelCatalog).toHaveBeenCalledExactlyOnceWith(claude, undefined, true);
    });
});

describe('AgentCapabilitiesService', () => {
    afterEach(() => {
        setActionBridgeOverride(null);
        delete window.md2Data;
    });

    it('allows retry after discovery fails and retains the previous list', async () => {
        const capabilities = provider();
        const service = new AgentCapabilitiesService(capabilities);
        await service.loadCatalog(codex);
        const catalog = service.getCatalogSnapshot('codex').catalog;
        vi.mocked(capabilities.getModelCatalog).mockImplementationOnce(() => { throw new Error('Client unavailable'); });
        await service.loadCatalog(codex, undefined, true);
        expect(service.getCatalogSnapshot('codex')).toEqual({ catalog, error: 'Client unavailable', loading: false });
        await service.loadCatalog(codex, undefined, true);
        expect(service.getCatalogSnapshot('codex').error).toBeNull();
    });

    it('deduplicates concurrent requests by agent without notifying availability subscribers', async () => {
        let resolveCatalog: (catalog: AgentModelCatalog) => void = () => undefined;
        const promise = new Promise<AgentModelCatalog>((resolve) => { resolveCatalog = resolve; });
        const capabilities = provider({
            getModelCatalog: vi.fn(async (profile) => profile.name === 'codex'
                ? await promise : agentCatalogFixture(profile)),
        });
        const service = new AgentCapabilitiesService(capabilities);
        const changed = vi.fn();
        service.addEventListener('changed', changed);
        const first = service.loadCatalog(codex);
        const duplicate = service.loadCatalog({ ...codex, command: ['/draft/codex'] });
        await service.loadCatalog(claude);
        resolveCatalog(agentCatalogFixture(codex));
        await Promise.all([first, duplicate]);
        expect(capabilities.getModelCatalog).toHaveBeenCalledTimes(2);
        expect(service.getCatalogSnapshot('codex').catalog?.agent).toBe('codex');
        expect(service.getCatalogSnapshot('claude').catalog?.agent).toBe('claude');
        expect(changed).not.toHaveBeenCalled();
    });

    it('reads from the host on request instead of serving a separate renderer cache', async () => {
        const capabilities = provider();
        const service = new AgentCapabilitiesService(capabilities);
        await service.loadCatalog(codex);
        await service.loadCatalog(codex);
        expect(capabilities.getModelCatalog).toHaveBeenCalledTimes(2);
        expect(capabilities.getModelCatalog).toHaveBeenLastCalledWith(codex, undefined, false);
    });

    it('discovers available built-in agents during startup', async () => {
        const capabilities = provider();
        const service = new AgentCapabilitiesService(capabilities);
        await service.refreshStartupCatalogs(profiles, { codex: WORK_ACCOUNT_ID });
        expect(capabilities.getModelCatalog).toHaveBeenCalledExactlyOnceWith(codex, WORK_ACCOUNT_ID, true);
    });

    it('keeps one shared list across connection reloads and applies host notifications', async () => {
        const events = new EventTarget();
        const capabilities = provider({
            onModelCatalogChanged: (callback) => {
                const listener = (event: Event) => callback((event as CustomEvent<AgentModelCatalog>).detail);
                events.addEventListener('catalog', listener);
                return () => events.removeEventListener('catalog', listener);
            },
        });
        const service = new AgentCapabilitiesService(capabilities);
        await service.initialize();
        await service.loadCatalog(codex);
        const original = service.getCatalogSnapshot('codex').catalog;
        await service.reload();
        expect(service.getCatalogSnapshot('codex').catalog).toBe(original);
        const changed = vi.fn();
        service.addEventListener(agentCatalogChangedEvent('codex', undefined), changed);
        const catalog = agentCatalogFixture(codex, ['shared-new-model']);
        events.dispatchEvent(new CustomEvent('catalog', { detail: catalog }));
        expect(service.getCatalogSnapshot('codex').catalog).toBe(catalog);
        expect(changed).toHaveBeenCalledOnce();
    });

    it('accepts an empty picker list and rejects malformed or cross-agent payloads', async () => {
        const capabilities = provider({ getModelCatalog: vi.fn(async (profile) => agentCatalogFixture(profile, [])) });
        const service = new AgentCapabilitiesService(capabilities);
        await service.loadCatalog(codex);
        expect(service.getCatalogSnapshot('codex').catalog?.models).toEqual([]);
        const invalidCatalogs = [{ agent: 'codex', models: null }, agentCatalogFixture(claude)];
        for (const catalog of invalidCatalogs) {
            const invalidProvider = provider({ getModelCatalog: vi.fn(async () => catalog as AgentModelCatalog) });
            const invalidService = new AgentCapabilitiesService(invalidProvider);
            await invalidService.loadCatalog(codex);
            expect(invalidService.getCatalogSnapshot('codex').error).toBeTruthy();
        }
    });

    it('requests the same global catalog through the active action bridge without project data', async () => {
        const local = vi.fn();
        window.md2Data = { loadAgentModelCatalog: local } as unknown as typeof window.md2Data;
        const remote = { loadAgentModelCatalog: vi.fn(async () => agentCatalogFixture(codex, ['shared-model'])) };
        setActionBridgeOverride(remote as unknown as ElectronActionBridge);
        const service = new AgentCapabilitiesService();
        await service.loadCatalog(codex, undefined, true);
        expect(local).not.toHaveBeenCalled();
        expect(remote.loadAgentModelCatalog).toHaveBeenCalledWith({ agent: 'codex', profile: codex, refresh: true });
        expect(service.getCatalogSnapshot('codex').catalog?.models[0].id).toBe('shared-model');
    });

    it('keeps the catalogs of two accounts of one agent separate and scopes their events', async () => {
        const capabilities = provider({
            getModelCatalog: vi.fn(async (profile, accountId) => agentCatalogFixture(
                profile,
                [accountId ? 'work-model' : 'initial-model'],
                accountId ?? 'codex-initial',
            )),
        });
        const service = new AgentCapabilitiesService(capabilities);
        const initialChanged = vi.fn();
        service.addEventListener(agentCatalogChangedEvent('codex', 'codex-initial'), initialChanged);

        await service.loadCatalog(codex);
        initialChanged.mockClear();
        await service.loadCatalog(codex, WORK_ACCOUNT_ID);

        expect(service.getCatalogSnapshot('codex').catalog?.models[0].id).toBe('initial-model');
        expect(service.getCatalogSnapshot('codex', 'codex-initial').catalog?.models[0].id).toBe('initial-model');
        expect(service.getCatalogSnapshot('codex', WORK_ACCOUNT_ID).catalog?.models[0].id).toBe('work-model');
        expect(initialChanged).not.toHaveBeenCalled();
    });

    it('marks only the failing account catalog unavailable', async () => {
        const capabilities = provider();
        const service = new AgentCapabilitiesService(capabilities);
        await service.loadCatalog(codex);
        vi.mocked(capabilities.getModelCatalog).mockRejectedValueOnce(new Error('Login required'));

        await service.loadCatalog(codex, WORK_ACCOUNT_ID);

        expect(service.getCatalogSnapshot('codex', WORK_ACCOUNT_ID).error).toBe('Login required');
        expect(service.getCatalogSnapshot('codex')).toMatchObject({ error: null, loading: false });
        expect(service.getCatalogSnapshot('codex').catalog).not.toBeNull();
    });

    it('rejects a catalog that belongs to another account', async () => {
        const capabilities = provider({ getModelCatalog: vi.fn(async (profile) => agentCatalogFixture(profile)) });
        const service = new AgentCapabilitiesService(capabilities);

        await service.loadCatalog(codex, WORK_ACCOUNT_ID);

        expect(service.getCatalogSnapshot('codex', WORK_ACCOUNT_ID).error).toBe('Model catalog belongs to a different account');
        expect(service.getCatalogSnapshot('codex').catalog).toBeNull();
    });

    it('passes the requested account through the host bridge', async () => {
        const remote = { loadAgentModelCatalog: vi.fn(async () => agentCatalogFixture(codex, ['work-model'], WORK_ACCOUNT_ID)) };
        setActionBridgeOverride(remote as unknown as ElectronActionBridge);
        const service = new AgentCapabilitiesService();

        await service.loadCatalog(codex, WORK_ACCOUNT_ID, true);

        expect(remote.loadAgentModelCatalog).toHaveBeenCalledWith({ agent: 'codex', accountId: WORK_ACCOUNT_ID, profile: codex, refresh: true });
        expect(service.getCatalogSnapshot('codex', WORK_ACCOUNT_ID).catalog?.models[0].id).toBe('work-model');
    });
});
