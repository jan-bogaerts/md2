import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProjectReference } from '../../data/data_types'
import { dialogService } from '../dialog_service'
import { SentryApiError } from './sentry_api_client'
import {
    SENTRY_CONNECTION_STORAGE_KEY,
    SentryConnectionService,
    type SentryConnectionServiceDependencies,
} from './sentry_connection_service'
import { createDefaultSentryProjectSettings, type SentryProjectSettings } from './sentry_types'

function createMemoryStorage() {
    const values = new Map<string, string>()

    return {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
    }
}

function project(id: string): ProjectReference {
    return { branch: 'main', id }
}

function configuredSettings(overrides: Partial<SentryProjectSettings> = {}): SentryProjectSettings {
    return {
        ...createDefaultSentryProjectSettings(),
        apiBaseUrl: 'https://sentry.example.com/',
        apiToken: ' secret ',
        cardState: 'to fix',
        cardType: 'bug',
        environment: ' production ',
        organization: ' acme ',
        projects: [' frontend '],
        ...overrides,
    }
}

function createService(overrides: Partial<SentryConnectionServiceDependencies> = {}) {
    const dependencies = {
        apiClient: { validateProject: vi.fn(async () => undefined) },
        storage: createMemoryStorage(),
        ...overrides,
    }
    const service = new SentryConnectionService()
    service.init(dependencies)

    return { dependencies, service }
}

async function saveConfigured(service: SentryConnectionService, overrides: Partial<SentryProjectSettings> = {}) {
    service.updateDraft(configuredSettings(overrides));
    await service.saveDraft();
}

describe('SentryConnectionService', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('migrates saved slugs without changing credentials or confirmation', () => {
        const { dependencies, service } = createService();
        const legacyOverrides = { project: 'frontend', projects: undefined, apiToken: 'secret', firstImportConfirmed: true, automaticImport: true };
        const legacy = { ...configuredSettings(), ...legacyOverrides };
        dependencies.storage.setItem(SENTRY_CONNECTION_STORAGE_KEY, JSON.stringify({ first: legacy, second: legacy }));
        service.setProject(project('first'));
        expect(service.getSnapshot()).toMatchObject({
            importAvailable: true,
            settings: { projects: ['frontend'], apiToken: 'secret', firstImportConfirmed: true, automaticImport: true },
        });
        const saved = JSON.parse(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY) as string);
        expect(saved.second.projects).toEqual(['frontend']);
        expect(saved.first).not.toHaveProperty('project');
        expect(dependencies.apiClient.validateProject).not.toHaveBeenCalled();
    });

    it('validates, normalizes, and persists project-scoped draft settings', async () => {
        const { dependencies, service } = createService()
        service.setProject(project('project-1'))

        await saveConfigured(service)

        expect(dependencies.apiClient.validateProject).toHaveBeenCalledWith(expect.objectContaining({
            apiBaseUrl: 'https://sentry.example.com',
            apiToken: 'secret',
            environment: 'production',
            organization: 'acme',
            projects: ['frontend'],
        }))
        expect(service.getSnapshot()).toMatchObject({ draftError: null, importAvailable: true })
        expect(service.hasDraftChanges()).toBe(false)
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).toContain('secret')
    })

    it('validates and saves a token-only replacement so imports use it without reconnecting', async () => {
        const { dependencies, service } = createService();
        service.setProject(project('project-1'));
        await saveConfigured(service);

        service.updateDraft({ apiToken: 'replacement' });
        expect(service.hasDraftChanges()).toBe(true);
        await service.saveDraft();

        expect(dependencies.apiClient.validateProject).toHaveBeenLastCalledWith(expect.objectContaining({ apiToken: 'replacement' }));
        expect(service.getSnapshot()).toMatchObject({ importAvailable: true, settings: { apiToken: 'replacement' } });
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).toContain('replacement');
    });

    it.each([
        { overrides: { projects: [] }, message: 'at least one' },
        { overrides: { projects: ['app', ' '] }, message: 'blank' },
        { overrides: { projects: ['app', ' app '] }, message: 'unique' },
        { overrides: { apiToken: ' ' }, message: 'API token is required' },
        { overrides: { cardType: '' as const }, message: 'card type is required' },
    ])('rejects incomplete settings before calling Sentry ($message)', async ({ overrides, message }) => {
        const { dependencies, service } = createService();
        service.setProject(project('first'));
        service.updateDraft(configuredSettings(overrides));

        await expect(service.saveDraft()).rejects.toThrow(message);

        expect(service.getSnapshot()).toMatchObject({ importAvailable: false, isValidating: false });
        expect(service.getSnapshot().draftError).toContain(message);
        expect(dependencies.apiClient.validateProject).not.toHaveBeenCalled();
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).toBeNull();
    });

    it('keeps saved settings, blocks imports and names the failing slug when validation fails', async () => {
        const { dependencies, service } = createService();
        service.setProject(project('first'));
        await saveConfigured(service);
        const saved = dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY);
        const validate = vi.mocked(dependencies.apiClient.validateProject);
        validate.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new SentryApiError('Forbidden', 403));
        service.updateDraft({ projects: ['app', 'desktop'] });

        await expect(service.saveDraft()).rejects.toThrow('Project "desktop": Sentry denied access');

        expect(validate).toHaveBeenNthCalledWith(2, expect.objectContaining({ projects: ['app'], apiToken: 'secret' }));
        expect(validate).toHaveBeenNthCalledWith(3, expect.objectContaining({ projects: ['desktop'], apiToken: 'secret' }));
        expect(service.getSnapshot()).toMatchObject({ importAvailable: false, settings: { projects: ['frontend'] } });
        expect(service.getDraft().projects).toEqual(['app', 'desktop']);
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).toBe(saved);
    });

    it('rejects an invalid replacement token without clearing the saved token', async () => {
        const { dependencies, service } = createService();
        service.setProject(project('project-1'));
        await saveConfigured(service);
        vi.mocked(dependencies.apiClient.validateProject).mockRejectedValue(new SentryApiError('Unauthorized', 401));
        service.updateDraft({ apiToken: 'replacement' });

        await expect(service.saveDraft()).rejects.toThrow('Project "frontend": Sentry rejected the API token');

        expect(service.getSnapshot()).toMatchObject({ importAvailable: false, settings: { apiToken: 'secret' } });
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).toContain('secret');
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).not.toContain('replacement');
    });

    it('discards a failed draft and restores the previous import state', async () => {
        const { dependencies, service } = createService();
        service.setProject(project('project-1'));
        await saveConfigured(service);
        vi.mocked(dependencies.apiClient.validateProject).mockRejectedValue(new Error('Project not found'));
        service.updateDraft({ apiToken: 'replacement' });
        await expect(service.saveDraft()).rejects.toThrow('Project not found');

        service.discardDraft();

        expect(service.getDraft().apiToken).toBe('secret');
        expect(service.hasDraftChanges()).toBe(false);
        expect(service.getSnapshot()).toMatchObject({ draftError: null, importAvailable: true });
    });

    it('keeps confirmation across reordering and resets it when projects change', async () => {
        const { service } = createService();
        service.setProject(project('first'));
        await saveConfigured(service, { projects: ['app', 'desktop'] });
        service.saveSettings({ ...service.getSnapshot().settings, firstImportConfirmed: true });
        service.updateDraft({ projects: ['desktop', 'app'] });
        await service.saveDraft();
        expect(service.getSnapshot().settings.firstImportConfirmed).toBe(true);
        service.updateDraft({ projects: ['desktop'] });
        await service.saveDraft();
        expect(service.getSnapshot().settings.firstImportConfirmed).toBe(false);
    });

    it('keeps the saved automatic import choice when saving a draft', async () => {
        const { service } = createService();
        service.setProject(project('first'));
        await saveConfigured(service);
        service.saveSettings({ ...service.getSnapshot().settings, automaticImport: true });

        service.updateDraft({ apiToken: 'replacement' });
        await service.saveDraft();

        expect(service.getSnapshot().settings.automaticImport).toBe(true);
    });

    it('restores each project settings record independently', async () => {
        const { service } = createService()
        service.setProject(project('project-1'))
        await saveConfigured(service, { organization: 'first' })
        service.setProject(project('project-2'))

        expect(service.getSnapshot().settings.organization).toBe('')
        expect(service.getDraft().organization).toBe('')

        await saveConfigured(service, { organization: 'second' })
        service.setProject(project('project-1'))

        expect(service.getSnapshot().settings.organization).toBe('first')
        expect(service.getSnapshot().importAvailable).toBe(true)
    })

    it.each([
        { status: 401, message: 'Sentry rejected the API token. Update the token in Config > Sentry and save.' },
        { status: 403, message: 'Sentry denied access. Confirm token has event:read access to configured organization and project.' },
    ])('reports access error $status, blocks imports and keeps the token', async ({ status, message }) => {
        const displayError = vi.spyOn(dialogService, 'displayError').mockReturnValue(undefined as never);
        const { dependencies, service } = createService();
        service.setProject(project('project-1'));
        await saveConfigured(service, { automaticImport: true });

        service.handleApiError(new SentryApiError('Denied', status));

        expect(service.getSnapshot()).toMatchObject({
            accessError: message,
            importAvailable: false,
            settings: { apiToken: 'secret' },
        });
        expect(displayError).toHaveBeenCalledWith(message, expect.objectContaining({ title: 'Sentry import unavailable' }));
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).toContain('secret');
    });

    it('keeps imports blocked after discarding and re-enables them after a successful save', async () => {
        vi.spyOn(dialogService, 'displayError').mockReturnValue(undefined as never);
        const { service } = createService();
        service.setProject(project('project-1'));
        await saveConfigured(service);
        service.handleApiError(new SentryApiError('Unauthorized', 401));

        service.discardDraft();
        expect(service.getSnapshot().importAvailable).toBe(false);

        service.updateDraft({ apiToken: 'replacement' });
        await service.saveDraft();
        expect(service.getSnapshot()).toMatchObject({ accessError: null, importAvailable: true });
    });

    it('ignores non-access API errors', async () => {
        const displayError = vi.spyOn(dialogService, 'displayError');
        const { service } = createService();
        service.setProject(project('project-1'));
        await saveConfigured(service);

        service.handleApiError(new SentryApiError('Server error', 500));

        expect(service.getSnapshot().importAvailable).toBe(true);
        expect(displayError).not.toHaveBeenCalled();
    });
})
