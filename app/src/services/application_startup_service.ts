import { actionMarkdownDataSource } from '../components/editor/data_sources/action_markdown_data_source'
import { cardMarkdownDataSource } from '../components/editor/data_sources/card_markdown_data_source'
import { instructionMarkdownDataSource } from '../components/editor/data_sources/instruction_markdown_data_source'
import { readDesktopConfigFromBridge } from './config/config_persistence'
import { configService } from './config/config_service'
import { actionRunRegistry } from './actions/action_run_registry'
import { actionRunSettingsService } from './actions/action_run_settings_service'
import { actionService } from './actions/action_service'
import { activeScheduleService } from './actions/active_schedule_service'
import { agentCapabilitiesService } from './agents/agent_capabilities_service'
import { mergeAgentProfiles } from '../data/agent_profiles'
import { codexCliUpdateService } from './agents/codex_cli_update_service'
import { codexRateLimitService } from './agents/codex_rate_limit_service'
import { claudeRateLimitService } from './agents/claude_rate_limit_service'
import { antigravityRateLimitService } from './agents/antigravity_rate_limit_service'
import { dataService } from './data/data_service'
import { githubAuthService, initDefaultGithubAuthService } from './github/github_auth_service'
import { openFilesService } from './open_files_service'
import { getElectronDataBridge } from '../data/electron_data_bridge'
import { isProjectLoadErrorReported } from './project/project_loading'
import { projectOpenFlowService } from './project/project_open_flow_service'
import { projectPersistenceService } from './project/project_persistence_service'
import { projectSessionService, type ProjectOpenResolution } from './project/project_session_service'
import { register } from './service_injector'
import { initDefaultSentryConnectionService, sentryConnectionService } from './sentry/sentry_connection_service'
import { sentryImportService } from './sentry/sentry_import_service'
import { agentInstructionsService } from './agent_instructions/agent_instructions_service'
import { keyboardShortcutService } from './shortcuts/keyboard_shortcut_service'
import { isRemoteControlConnectionError } from './data/remote_control_connection_error'
import { cardPopupService } from './card_popup_service'
import { initDefaultJsonDataService, jsonDataService } from './json/json_data_service'
import type { JsonDataDocument } from './json/json_data_document'

export type ApplicationStartupPhase = 'ready' | 'starting'

export interface ApplicationStartupSnapshot {
    error: string | null
    phase: ApplicationStartupPhase
    projectOpenResolution: ProjectOpenResolution | null
}

export interface ApplicationStartupDependencies {
    getGithubAccessToken(): string | null
    initializeAgentCapabilities(): Promise<void>
    refreshStartupModelCatalogs(): Promise<void>
    initializeServices(): void
    openStartupProject(rootPath: string): Promise<void>
    readStartupProjectPath(): string | null
    restoreGithubSession(): Promise<void>
    restoreLastProject(accessToken: string | null): Promise<ProjectOpenResolution | null>
}

const INITIAL_SNAPSHOT: ApplicationStartupSnapshot = { error: null, phase: 'starting', projectOpenResolution: null }

function closeInvalidatedJsonPopup(event: Event) {
    const { document } = (event as CustomEvent<{ document: JsonDataDocument }>).detail
    cardPopupService.closeJsonDataDocument(document)
}

function initializeServices() {
    const desktopConfig = readDesktopConfigFromBridge()
    configService.init({ desktopConfig })
    initDefaultGithubAuthService(githubAuthService)
    initDefaultSentryConnectionService(sentryConnectionService)
    openFilesService.init({ actionService, agentInstructionsService, dataService })
    initDefaultJsonDataService()
    jsonDataService.removeEventListener('invalidated', closeInvalidatedJsonPopup)
    jsonDataService.addEventListener('invalidated', closeInvalidatedJsonPopup)
    projectPersistenceService.init({ actionService, dataService, openFilesService })
    cardMarkdownDataSource.init(dataService)
    instructionMarkdownDataSource.init(dataService)
    actionMarkdownDataSource.init(actionService)
    actionRunRegistry.start()
    actionRunSettingsService.init(dataService)
    activeScheduleService.start()
    codexCliUpdateService.start()
    claudeRateLimitService.start()
    antigravityRateLimitService.start()
    codexRateLimitService.start()
    sentryImportService.start()
    keyboardShortcutService.start()
}

/** The account each agent remembers in the desktop selection; a missing one means the initial account. */
function selectedAgentAccountIds() {
    const { settingsByAgent } = configService.get('desktop.agentSelection')

    return Object.fromEntries(Object.entries(settingsByAgent).map(([agent, { accountId }]) => [agent, accountId]))
}

const DEFAULT_DEPENDENCIES: ApplicationStartupDependencies = {
    getGithubAccessToken: () => githubAuthService.getAccessToken(),
    initializeAgentCapabilities: () => agentCapabilitiesService.initialize(),
    refreshStartupModelCatalogs: () => agentCapabilitiesService.refreshStartupCatalogs(
        mergeAgentProfiles(configService.get('desktop.agentProfiles')),
        selectedAgentAccountIds(),
    ),
    initializeServices,
    openStartupProject: (rootPath) => projectOpenFlowService.openStartupProject(rootPath),
    readStartupProjectPath: () => getElectronDataBridge()?.getStartupProjectPath?.() ?? null,
    restoreGithubSession: () => githubAuthService.restoreSession(),
    restoreLastProject: (accessToken) => projectSessionService.restoreLastProject(accessToken),
}

/** Initializes renderer services and restores root project data once per application run. */
export class ApplicationStartupService extends EventTarget {
    private readonly dependencies: ApplicationStartupDependencies
    private snapshot = INITIAL_SNAPSHOT
    private startupPromise: Promise<void> | null = null

    constructor(dependencies: ApplicationStartupDependencies = DEFAULT_DEPENDENCIES) {
        super()
        this.dependencies = dependencies
        register('applicationStartupService', this)
    }

    getSnapshot() {
        return this.snapshot
    }

    start() {
        if (!this.startupPromise) this.startupPromise = this.runStartup()

        return this.startupPromise
    }

    private async runStartup() {
        try {
            this.dependencies.initializeServices()
            await Promise.all([
                this.dependencies.restoreGithubSession(),
                this.dependencies.initializeAgentCapabilities(),
            ])
            const resolution = await this.openInitialProject()
            await this.dependencies.refreshStartupModelCatalogs()
            this.setSnapshot({ error: null, phase: 'ready', projectOpenResolution: resolution })
        } catch (error) {
            const message = isProjectLoadErrorReported(error)
                ? null
                : error instanceof Error ? error.message : 'Startup failed'
            this.setSnapshot({ error: message, phase: 'ready', projectOpenResolution: null })
        }
    }

    /** The command-line folder wins over the last project; the open flow service shows its own dialogs. */
    private async openInitialProject() {
        const startupProjectPath = this.dependencies.readStartupProjectPath()
        if (!startupProjectPath) {
            try {
                return await this.dependencies.restoreLastProject(this.dependencies.getGithubAccessToken())
            } catch (error) {
                if (isRemoteControlConnectionError(error)) return null

                throw error
            }
        }

        await this.dependencies.openStartupProject(startupProjectPath)

        return null
    }

    private setSnapshot(snapshot: ApplicationStartupSnapshot) {
        this.snapshot = snapshot
        this.dispatchEvent(new CustomEvent<ApplicationStartupSnapshot>('changed', { detail: snapshot }))
    }
}

export const applicationStartupService = new ApplicationStartupService()
