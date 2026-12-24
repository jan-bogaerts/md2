import { describe, expect, it, vi } from 'vitest'
import type { ProjectReference } from '../../data/data_types'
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

describe('SentryConnectionService', () => {
    it('migrates saved slugs without changing credentials or confirmation', () => {
        const { dependencies, service } = createService();
        const legacy = { project: 'frontend', apiToken: 'secret', firstImportConfirmed: true, automaticImport: true };
        dependencies.storage.setItem(SENTRY_CONNECTION_STORAGE_KEY, JSON.stringify({ first: legacy, second: legacy }));
        service.setProject(project('first'));
        expect(service.getSnapshot()).toMatchObject({
            isAuthenticated: true,
            settings: { projects: ['frontend'], apiToken: 'secret', firstImportConfirmed: true, automaticImport: true },
        });
        const saved = JSON.parse(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY) as string);
        expect(saved.second.projects).toEqual(['frontend']);
        expect(saved.first).not.toHaveProperty('project');
        expect(dependencies.apiClient.validateProject).not.toHaveBeenCalled();
    });

    it('validates, normalizes, and persists project-scoped settings', async () => {
        const { dependencies, service } = createService()
        service.setProject(project('project-1'))

        await service.connect(configuredSettings())

        expect(dependencies.apiClient.validateProject).toHaveBeenCalledWith(expect.objectContaining({
            apiBaseUrl: 'https://sentry.example.com',
            apiToken: 'secret',
            environment: 'production',
            organization: 'acme',
            projects: ['frontend'],
        }))
        expect(service.getSnapshot()).toMatchObject({ errorMessage: null, isAuthenticated: true })
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).toContain('secret')
    })

    it.each([
        { projects: [], message: 'at least one' },
        { projects: ['app', ' '], message: 'blank' },
        { projects: ['app', ' app '], message: 'unique' },
    ])('prevents connection before validation for $projects', async ({ projects, message }) => {
        const { dependencies, service } = createService();
        service.setProject(project('first'));
        await service.connect(configuredSettings({ projects }));
        expect(service.getSnapshot().errorMessage).toContain(message);
        expect(dependencies.apiClient.validateProject).not.toHaveBeenCalled();
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).toBeNull();
    });

    it('keeps saved projects when a later validation fails and identifies the failing slug', async () => {
        const { dependencies, service } = createService();
        service.setProject(project('first'));
        await service.connect(configuredSettings());
        const saved = dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY);
        const validate = vi.mocked(dependencies.apiClient.validateProject);
        validate.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new SentryApiError('Forbidden', 403));
        await service.connect(configuredSettings({ projects: ['app', 'desktop'] }));
        expect(validate).toHaveBeenNthCalledWith(2, expect.objectContaining({ projects: ['app'], apiToken: 'secret' }));
        expect(validate).toHaveBeenNthCalledWith(3, expect.objectContaining({ projects: ['desktop'], apiToken: 'secret' }));
        expect(service.getSnapshot().errorMessage).toContain('desktop');
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).toBe(saved);
    });

    it('keeps confirmation across reordering and resets it on connect or save with changed projects', async () => {
        const { service } = createService();
        service.setProject(project('first'));
        await service.connect(configuredSettings({ projects: ['app', 'desktop'] }));
        service.saveSettings({ ...service.getSnapshot().settings, firstImportConfirmed: true });
        await service.connect(configuredSettings({ projects: ['desktop', 'app'] }));
        expect(service.getSnapshot().settings.firstImportConfirmed).toBe(true);
        await service.saveSettings({ ...service.getSnapshot().settings, projects: ['app'] });
        expect(service.getSnapshot().settings.firstImportConfirmed).toBe(false);
        service.saveSettings({ ...service.getSnapshot().settings, firstImportConfirmed: true });
        await service.connect(configuredSettings({ projects: ['desktop'], firstImportConfirmed: true }));
        expect(service.getSnapshot().settings.firstImportConfirmed).toBe(false);
    });

    it('restores each project settings record independently', async () => {
        const { service } = createService()
        service.setProject(project('project-1'))
        await service.connect(configuredSettings({ organization: 'first' }))
        service.setProject(project('project-2'))

        expect(service.getSnapshot().settings.organization).toBe('')

        await service.connect(configuredSettings({ organization: 'second' }))
        service.setProject(project('project-1'))

        expect(service.getSnapshot().settings.organization).toBe('first')
        expect(service.getSnapshot().isAuthenticated).toBe(true)
    })

    it('does not persist settings when validation fails', async () => {
        const apiClient = { validateProject: vi.fn(async () => { throw new Error('Project not found') }) }
        const { dependencies, service } = createService({ apiClient })
        service.setProject(project('project-1'))

        await service.connect(configuredSettings())

        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).toBeNull()
        expect(service.getSnapshot()).toMatchObject({
            errorMessage: 'Project "frontend": Project not found',
            isAuthenticated: false,
            settings: { apiToken: 'secret', organization: 'acme', projects: ['frontend'] },
        })
    })

    it('disconnects and removes token without writing project files', async () => {
        const { dependencies, service } = createService()
        service.setProject(project('project-1'))
        await service.connect(configuredSettings({ automaticImport: true }))

        service.disconnect()

        const stored = dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY) ?? ''
        expect(stored).not.toContain('secret')
        expect(service.getSnapshot()).toMatchObject({ isAuthenticated: false })
        expect(service.getSnapshot().settings.automaticImport).toBe(false)
    })

    it('disconnects and retains a clear error after unauthorized API response', async () => {
        const { service } = createService()
        service.setProject(project('project-1'))
        await service.connect(configuredSettings())

        service.handleApiError(new SentryApiError('Unauthorized', 401))

        expect(service.getSnapshot()).toMatchObject({
            errorMessage: 'Sentry authorization expired. Connect again.',
            isAuthenticated: false,
        })
        expect(service.getSnapshot().settings.apiToken).toBe('')
    })

    it('clears an existing persisted token when reconnect validation is unauthorized', async () => {
        const { dependencies, service } = createService()
        service.setProject(project('project-1'))
        await service.connect(configuredSettings())
        vi.mocked(dependencies.apiClient.validateProject).mockRejectedValue(new SentryApiError('Unauthorized', 401))

        await service.connect(configuredSettings({ apiToken: 'replacement' }))

        expect(service.getSnapshot()).toMatchObject({
            errorMessage: 'Project "frontend": Sentry authorization expired. Connect again.',
            isAuthenticated: false,
        })
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).not.toContain('secret')
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).not.toContain('replacement')
    })

    it('retains attempted settings when connection validation is forbidden', async () => {
        const apiClient = { validateProject: vi.fn(async () => { throw new SentryApiError('Forbidden', 403) }) }
        const { dependencies, service } = createService({ apiClient })
        service.setProject(project('project-1'))

        await service.connect(configuredSettings())

        expect(service.getSnapshot()).toMatchObject({
            errorMessage: 'Project "frontend": Sentry denied access. Confirm token has event:read access to configured organization and project.',
            isAuthenticated: false,
            settings: { apiToken: 'secret', organization: 'acme', projects: ['frontend'] },
        })
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).toBeNull()
    })

    it('keeps token but disables automatic import after forbidden API response', async () => {
        const { dependencies, service } = createService()
        service.setProject(project('project-1'))
        await service.connect(configuredSettings({ automaticImport: true }))

        service.handleApiError(new SentryApiError('Forbidden', 403))

        expect(service.getSnapshot()).toMatchObject({
            errorMessage: 'Sentry denied access. Confirm token has event:read access to configured organization and project.',
            isAuthenticated: false,
            settings: { apiToken: 'secret', automaticImport: false },
        })
        expect(dependencies.storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)).toContain('secret')
    })
})
