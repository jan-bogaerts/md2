import type { ProjectReference } from '../../data/data_types'
import { dialogService } from '../dialog_service'
import { register } from '../service_injector'
import { applicationStorage } from '../storage/application_storage'
import { SentryApiClient, SentryApiError, sentryApiClient } from './sentry_api_client'
import {
    createDefaultSentryProjectSettings,
    isSentryConfigurationComplete,
    normalizeSentryBaseUrl,
    sentryProjectsError,
    sentryProjectsKey,
    type SentryProjectSettings,
} from './sentry_types'

export const SENTRY_CONNECTION_STORAGE_KEY = 'md2.sentry.connections'
export const SENTRY_DRAFT_CHANGED_EVENT = 'draft-changed'

export interface SentryConnectionSnapshot {
    accessError: string | null
    draftError: string | null
    importAvailable: boolean
    isValidating: boolean
    projectId: string | null
    settings: SentryProjectSettings
}

export interface SentryConnectionServiceDependencies {
    apiClient: Pick<SentryApiClient, 'validateProject'>
    storage: Pick<Storage, 'getItem' | 'setItem'>
}

type StoredConnections = Record<string, SentryProjectSettings>

const SENTRY_UNAUTHORIZED_MESSAGE = 'Sentry rejected the API token. Update the token in Config > Sentry and save.';
const SENTRY_FORBIDDEN_MESSAGE = 'Sentry denied access. Confirm token has event:read access to configured organization and project.'
const SENTRY_ACCESS_ERROR_TITLE = 'Sentry import unavailable';

function errorMessage(error: unknown) {
    if (error instanceof SentryApiError && error.status === 401) return SENTRY_UNAUTHORIZED_MESSAGE;
    if (error instanceof SentryApiError && error.status === 403) return SENTRY_FORBIDDEN_MESSAGE;

    return error instanceof Error ? error.message : 'Unexpected Sentry connection error'
}

function isAccessError(error: unknown) {
    return error instanceof SentryApiError && (error.status === 401 || error.status === 403);
}

function readConnections(storage: Pick<Storage, 'getItem' | 'setItem'>): StoredConnections {
    const stored = storage.getItem(SENTRY_CONNECTION_STORAGE_KEY)
    if (!stored) return {}

    const parsed: unknown = JSON.parse(stored)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Stored Sentry connections are invalid')

    const connections: StoredConnections = {};
    let migrated = false;
    type LegacySettings = Omit<SentryProjectSettings, 'projects'> & { project: string };
    for (const [id, settings] of Object.entries(parsed as Record<string, LegacySettings | SentryProjectSettings>)) {
        if ('project' in settings) {
            const { project, ...rest } = settings;
            connections[id] = { ...rest, projects: [project.trim()] };
            migrated = true;
        } else {
            connections[id] = settings;
        }
    }
    if (migrated) storage.setItem(SENTRY_CONNECTION_STORAGE_KEY, JSON.stringify(connections));

    return connections;
}

function normalizedSettings(settings: SentryProjectSettings): SentryProjectSettings {
    const apiToken = settings.apiToken.trim()
    const organization = settings.organization.trim()
    const projects = settings.projects.map((slug) => slug.trim());
    const projectsError = sentryProjectsError(projects);
    const environment = settings.environment.trim()
    const cardState = settings.cardState.trim();
    if (!apiToken) throw new Error('Sentry API token is required')
    if (!organization) throw new Error('Sentry organization is required')
    if (projectsError) throw new Error(projectsError);
    if (!environment) throw new Error('Sentry environment is required')
    if (!settings.cardType) throw new Error('Sentry target card type is required');
    if (!cardState) throw new Error('Sentry target card state is required');

    return {
        ...settings,
        apiBaseUrl: normalizeSentryBaseUrl(settings.apiBaseUrl),
        apiToken,
        cardState,
        environment,
        organization,
        projects,
    }
}

function selectionChanged(current: SentryProjectSettings, next: SentryProjectSettings) {
    return current.apiBaseUrl !== next.apiBaseUrl
        || current.organization !== next.organization
        || sentryProjectsKey(current.projects) !== sentryProjectsKey(next.projects);
}

/** True when a draft differs from saved settings in any field edited through the config form. */
function editableFieldsChanged(saved: SentryProjectSettings, draft: SentryProjectSettings) {
    return saved.apiBaseUrl !== draft.apiBaseUrl
        || saved.apiToken !== draft.apiToken
        || saved.organization !== draft.organization
        || JSON.stringify(saved.projects) !== JSON.stringify(draft.projects)
        || saved.environment !== draft.environment
        || saved.cardType !== draft.cardType
        || saved.cardState !== draft.cardState;
}

/** Imports run only for complete settings without a pending access or draft validation error. */
function computeImportAvailable(snapshot: SentryConnectionSnapshot) {
    return !!snapshot.projectId
        && !snapshot.accessError
        && !snapshot.draftError
        && isSentryConfigurationComplete(snapshot.settings);
}

export class SentryConnectionService extends EventTarget {
    private apiClient: Pick<SentryApiClient, 'validateProject'> | null = null
    private draft: SentryProjectSettings = createDefaultSentryProjectSettings()
    private projectId: string | null = null
    private snapshot: SentryConnectionSnapshot = {
        accessError: null,
        draftError: null,
        importAvailable: false,
        isValidating: false,
        projectId: null,
        settings: createDefaultSentryProjectSettings(),
    }
    private storage: Pick<Storage, 'getItem' | 'setItem'> | null = null

    constructor() {
        super()
        register('sentryConnectionService', this)
    }

    init(dependencies: SentryConnectionServiceDependencies) {
        this.apiClient = dependencies.apiClient
        this.storage = dependencies.storage
        this.setProject(null)
    }

    getSnapshot() {
        return this.snapshot
    }

    getDraft() {
        return this.draft;
    }

    setProject(project: ProjectReference | null) {
        const projectId = project?.id ?? null
        if (projectId === this.projectId && this.snapshot.projectId === projectId) return

        this.projectId = projectId
        const settings = projectId ? this.readProjectSettings(projectId) : createDefaultSentryProjectSettings()
        this.setDraft(settings);
        this.setSnapshot({ accessError: null, draftError: null, isValidating: false, projectId, settings })
    }

    updateDraft(changes: Partial<SentryProjectSettings>) {
        this.setDraft({ ...this.draft, ...changes });
    }

    hasDraftChanges() {
        return editableFieldsChanged(this.snapshot.settings, this.draft);
    }

    /** Drops unsaved edits and the failed-save block so imports return to their saved state. */
    discardDraft() {
        this.setDraft(this.snapshot.settings);
        if (this.snapshot.draftError) this.setSnapshot({ draftError: null });
    }

    /** Validates the draft against Sentry and saves it. Throws with a user-facing message when validation fails. */
    async saveDraft() {
        const projectId = this.requireProjectId()
        const apiClient = this.requireApiClient()
        const draft = this.draft;
        let validatingSlug = '';
        this.setSnapshot({ isValidating: true });
        try {
            const nextSettings = normalizedSettings(draft);
            for (const slug of nextSettings.projects) {
                validatingSlug = slug;
                const request = { ...nextSettings, projects: [slug] };
                await apiClient.validateProject(request);
                if (projectId !== this.projectId) return;
            }
            const current = this.snapshot.settings;
            nextSettings.automaticImport = current.automaticImport;
            nextSettings.firstImportConfirmed = !selectionChanged(current, nextSettings) && current.firstImportConfirmed;
            this.writeProjectSettings(projectId, nextSettings)
            this.setDraft(nextSettings);
            this.setSnapshot({ accessError: null, draftError: null, isValidating: false, settings: nextSettings })
        } catch (error) {
            if (projectId !== this.projectId) return
            const prefix = validatingSlug ? `Project "${validatingSlug}": ` : '';
            const message = prefix + errorMessage(error);
            this.setSnapshot({ draftError: message, isValidating: false });
            throw new Error(message);
        }
    }

    /** Saves settings that need no Sentry validation, such as the automatic import switch or first import confirmation. */
    saveSettings(settings: SentryProjectSettings) {
        const projectId = this.requireProjectId()
        this.writeProjectSettings(projectId, settings)
        this.setDraft({ ...this.draft, automaticImport: settings.automaticImport, firstImportConfirmed: settings.firstImportConfirmed });
        this.setSnapshot({ settings })
    }

    /** Blocks imports after Sentry rejects the saved token or access, until a validated save succeeds. */
    handleApiError(error: unknown) {
        if (!isAccessError(error)) return;
        const message = errorMessage(error);
        this.setSnapshot({ accessError: message });
        dialogService.displayError(message, { title: SENTRY_ACCESS_ERROR_TITLE });
    }

    private readProjectSettings(projectId: string) {
        const { storage } = this.requireDependencies()
        const stored = readConnections(storage)[projectId]

        return stored ? { ...createDefaultSentryProjectSettings(), ...stored } : createDefaultSentryProjectSettings()
    }

    private writeProjectSettings(projectId: string, settings: SentryProjectSettings) {
        const { storage } = this.requireDependencies()
        const connections = readConnections(storage)
        storage.setItem(SENTRY_CONNECTION_STORAGE_KEY, JSON.stringify({ ...connections, [projectId]: settings }))
    }

    private requireApiClient() {
        if (!this.apiClient) throw new Error('Sentry connection service API client is not initialized')

        return this.apiClient
    }

    private requireDependencies() {
        if (!this.storage) throw new Error('Sentry connection service storage is not initialized')

        return { storage: this.storage }
    }

    private requireProjectId() {
        if (!this.projectId) throw new Error('Cannot configure Sentry before a project is open')

        return this.projectId
    }

    private setDraft(draft: SentryProjectSettings) {
        this.draft = draft;
        this.dispatchEvent(new Event(SENTRY_DRAFT_CHANGED_EVENT));
    }

    private setSnapshot(snapshot: Partial<SentryConnectionSnapshot>) {
        const merged = { ...this.snapshot, ...snapshot };
        this.snapshot = { ...merged, importAvailable: computeImportAvailable(merged) };
        this.dispatchEvent(new CustomEvent<SentryConnectionSnapshot>('changed', { detail: this.snapshot }))
    }
}

export function initDefaultSentryConnectionService(service: SentryConnectionService) {
    service.init({ apiClient: sentryApiClient, storage: applicationStorage })

    return service
}

export const sentryConnectionService = new SentryConnectionService()
