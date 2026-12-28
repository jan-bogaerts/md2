import { ACTION_SCHEDULES_FILE } from '../../data/action_schedule_types'
import { deriveStatesFromCards, mergeStatesWithDefaults } from '../../data/card_ordering'
import type { CardSeparator } from '../../data/card_identifiers'
import type { CommitChange } from '../../data/commit_batcher'
import { isMissingWorkingFolderError, resolveProjectConfigPaths, type AgentConversation, type ClaudeMemoryWatchEvent, type MarkdownFile, type MoveFile, type ProjectAsset, type ProjectConfig, type ProjectReference, type ProjectSnapshot, type ProjectWatchEvent, type StorageService } from '../../data/data_types'
import { actionService, type ActionReloadChange } from '../actions/action_service'
import { configService } from '../config/config_service'
import {
    type RequiredDataServiceDependencies,
    errorMessage,
    mergeFiles,
    removeFilesByPath,
    reportWorkspaceError,
    reportWorkspaceNotice,
} from '../data/data_service_context'
import { isExternalCardImportCandidate, planExternalCardImports } from '../data/external_card_import_service'
import { markdownParsingService } from '../data/markdown_parsing_service'
import { isRemoteControlConnectionError } from '../data/remote_control_connection_error'
import { telemetryService } from '../telemetry/telemetry_service'
import { createRandomProjectBackgroundShade } from '../../theme/project_background_shade'
import { worktreeService } from './worktree_service'
import { planCardSeparatorMigration } from '../data/card_separator_migration'
import { globalProgressService } from '../global_progress_service'
import { dialogService } from '../dialog_service'
import { GithubUnauthorizedError } from '../../auth/github_api_client'
import { createDefaultActionFiles } from '../../project_template/project_template'
import { openFilesService } from '../open_files_service'
import { mergeConflictService } from './merge_conflict_service'
import { projectAccessService } from './project_access_service'
import { createProjectAgentTokenUsageFile, projectAgentTokenUsageService } from '../agents/project_agent_token_usage_service'
import { projectStatsService } from '../stats/project_stats_service'
import { diagramViewService } from '../diagrams/diagram_view_service'
import { diagramEditSessionService } from '../diagrams/diagram_edit_session_service'
import { normalizePath } from '../../../../shared/path_utils.mjs'
import {
    type ExpectedPersistenceOutcome,
    ExpectedPersistenceOutcomes,
    type ObservedPersistenceOutcome,
    type PersistenceOutcomeClassification,
} from './expected_persistence_outcomes'
import { agentInstructionsService } from '../agent_instructions/agent_instructions_service'
import {
    agentInstructionDocumentKey,
    claudeMemoryDocumentKey,
    claudeMemoryLabel,
    claudeMemoryName,
    isClaudeMemoryDocumentKey,
} from '../agent_instructions/agent_instruction_file'
import { cardStatusResolutionService } from './card_status_resolution_service'
import { loadActivityConversations } from '../agents/agent_conversation_service'
import { activityFilePath, projectActivityFileName } from '../../../../shared/activity_paths.mjs'
import {
    excludeAgentInstructionFiles,
    excludeAgentInstructionPaths,
    findAgentInstructionPaths,
} from '../agent_instructions/agent_instruction_paths'

const ACTION_RELOAD_DEBOUNCE_MS = 150
const JSON_EXTENSION = '.json'
const MERGE_CONFLICT_VERIFY_DEBOUNCE_MS = 150
const MISSING_FILE_ERROR_CODE = 'ENOENT'
const MARKDOWN_EXTENSION = '.md'
const PROJECT_CONFIG_PATH = 'md2.config.json'
// The watcher already settles each path before reporting, so this only has to group
// events for different files into a single snapshot rebuild.
const MARKDOWN_RELOAD_DEBOUNCE_MS = 50
const MARKDOWN_REMOVAL_GRACE_MS = 750
const PROJECT_LOAD_ERROR_REPORTED = Symbol('project-load-error-reported')
const REPOSITORY_FILE_UPDATE_DEBOUNCE_MS = 250

type RepositoryFileOutcome = 'absent' | 'present'

function normalizeRepositoryFiles(repositoryFiles: string[]) {
    const normalizedPaths = repositoryFiles.map(normalizePath)

    return [...new Set(excludeAgentInstructionPaths(normalizedPaths))]
        .sort((left, right) => left.localeCompare(right))
}

type ReportedProjectLoadError = object & { [PROJECT_LOAD_ERROR_REPORTED]?: boolean }

interface PendingDetectedCardImport {
    cardInternalId: string
    importedFile: MarkdownFile
    move: MoveFile
}

interface DetectedCardImportPlan {
    files: MarkdownFile[]
    imports: PendingDetectedCardImport[]
}

export function isProjectLoadErrorReported(error: unknown) {
    return typeof error === 'object' && error !== null && !!(error as ReportedProjectLoadError)[PROJECT_LOAD_ERROR_REPORTED]
}

function markProjectLoadErrorReported(error: unknown) {
    if (typeof error === 'object' && error !== null) (error as ReportedProjectLoadError)[PROJECT_LOAD_ERROR_REPORTED] = true
}

function importedNoticeMessage(count: number) {
    return `Imported ${count} external ${count === 1 ? 'file' : 'files'} as new cards.`
}

function isActionDefinitionPath(path: string, actionsFolder: string) {
    const normalizedPath = path.replace(/\\/gu, '/')
    const normalizedActionsFolder = actionsFolder.replace(/\\/gu, '/').replace(/\/$/u, '')
    const fileName = normalizedPath.split('/').pop()
    if (fileName === ACTION_SCHEDULES_FILE) return false

    return normalizedPath.startsWith(`${normalizedActionsFolder}/`) && normalizedPath.toLowerCase().endsWith(JSON_EXTENSION)
}

function isProjectMarkdownPath(path: string, projectFolder: string) {
    const normalizedPath = path.replace(/\\/gu, '/')
    const normalizedProjectFolder = projectFolder.replace(/\\/gu, '/').replace(/\/$/u, '')
    if (normalizedProjectFolder.length === 0) return normalizedPath.toLowerCase().endsWith(MARKDOWN_EXTENSION)

    return normalizedPath.startsWith(`${normalizedProjectFolder}/`) && normalizedPath.toLowerCase().endsWith(MARKDOWN_EXTENSION)
}

/** Repository instruction paths only; Claude memory never joins repository classification or the file index. */
function knownRepositoryInstructionPaths() {
    return agentInstructionsService.getSnapshot().files
        .filter(({ source }) => source === 'repository')
        .map(({ path }) => path)
}

/** Whether an unsaved instruction editor holds the document with this key. */
function hasDirtyInstructionDocument(key: string) {
    const normalizedKey = normalizePath(key).toLowerCase()

    return openFilesService.getRegisteredDocuments().some((document) => (
        document.kind === 'instruction'
        && document.dirty
        && normalizePath(agentInstructionDocumentKey(document.getObject())).toLowerCase() === normalizedKey
    ))
}

function reportMarkdownWatchConflict(path: string) {
    dialogService.displayError(`External change ignored for ${path} because the file has unsaved local edits.`)
}

function reportActionLoadIssues() {
    const message = actionService.getState().error
    if (message) dialogService.warning(message, { title: 'Some actions were not loaded' })
}

function backgroundProjectLoadFailureMessage(error: unknown) {
    const detail = errorMessage(error, 'Unknown error')

    return `Background project data failed to load - search and history may be incomplete. ${detail}`
}

function reportOptionalProjectLoadFailure(area: string, error: unknown) {
    const detail = errorMessage(error, 'Unknown error')
    dialogService.warning(`${area} could not be loaded and was skipped. ${detail}`, { title: 'Project loaded with errors' })
    telemetryService.captureError(error)
}

/** True when a storage read failed because the file no longer exists. */
function isMissingFileError(error: unknown) {
    return !!error && typeof error === 'object' && 'code' in error && error.code === MISSING_FILE_ERROR_CODE
}

function reportAgentTokenUsageFailure(error: unknown) {
    reportOptionalProjectLoadFailure('Agent token usage', error)
}

function initializeMissingProjectStates(projectConfig: Partial<ProjectConfig> | null, snapshot: ProjectSnapshot) {
    if (projectConfig?.states !== undefined) return

    const derivedStates = deriveStatesFromCards(snapshot.activeCards)
    configService.set('project.states', mergeStatesWithDefaults(derivedStates))
}

export interface ProjectLoadingDeps {
    beginProjectLoad(): number
    clearLoadedProject(): void
    expectedPersistenceOutcomes(): ExpectedPersistenceOutcomes
    dispatchChanged(): void
    dispatchPersistenceChanged(): void
    dispatchRepositoryFilesChanged(): void
    dispatchRepositoryChanged(event: ProjectWatchEvent): void
    ensureCardInternalIds(deferredPersistencePaths?: string[]): Promise<void>
    files(): MarkdownFile[]
    flushPendingChanges(): Promise<void>
    hydrateActiveCardConversations(): Promise<void>
    hydrateProjectConversations(): Promise<AgentConversation[]>
    matchesCurrentContent(path: string, content: string): boolean
    isCurrentLoad(project: ProjectReference, projectLoadToken: number): boolean
    isFullProjectLoaded(): boolean
    mergeBackgroundProjectFiles(files: MarkdownFile[], workingFolder: string, repositoryFiles: string[]): void
    migrateAgentLogReferences(): Promise<void>
    markFullProjectLoaded(): void
    project(): ProjectReference | null
    projectToken(): number
    replaceFiles(files: MarkdownFile[], workingFolder: string): void
    replaceProject(project: ProjectReference | null): void
    replaceProjectFiles(files: MarkdownFile[], workingFolder: string, repositoryFiles: string[]): void
    replaceRepositoryFiles(repositoryFiles: string[]): boolean
    updateFiles(updatedFiles: MarkdownFile[], removedPaths: string[], workingFolder: string): void
    requireDependencies(): RequiredDataServiceDependencies
    resetAgentConversations(): void
    snapshot(): ProjectSnapshot | null
    storage(): StorageService | null
}

export class ProjectLoading {
    private backgroundProjectLoad: Promise<void> | null = null
    private pendingBackgroundLoad: { projectLoadToken: number, initialFiles: MarkdownFile[] } | null = null
    private readonly dependencies: ProjectLoadingDeps
    private readonly prepareAgentConversationLoading: (projectLoadToken: number) => void
    private actionReloadChangesByPath: Map<string, ActionReloadChange> = new Map()
    private actionReloadTimeout: number | null = null
    private markdownReloadEventsByPath: Map<string, ProjectWatchEvent> = new Map()
    private markdownRemovalTimeoutsByPath: Map<string, number> = new Map()
    private markdownReloadTimeout: number | null = null
    private mergeConflictVerifyTimeout: number | null = null
    private pendingDetectedCardImportsBySourcePath: Map<string, PendingDetectedCardImport> = new Map()
    private pendingRepositoryFileOutcomes = new Map<string, RepositoryFileOutcome>()
    private repositoryFileUpdateTimeout: number | null = null
    private repositoryRecoveryInProgress = false
    private repositoryRecoveryRevision = 0
    private claudeMemoryWatchCleanup: (() => void) | null = null
    private watchCleanup: (() => void) | null = null

    constructor(
        dependencies: ProjectLoadingDeps,
        prepareAgentConversationLoading: (projectLoadToken: number) => void,
    ) {
        this.dependencies = dependencies
        this.prepareAgentConversationLoading = prepareAgentConversationLoading
    }

    private beginProjectLoad() {
        this.pendingBackgroundLoad = null
        return this.dependencies.beginProjectLoad()
    }

    reset() {
        this.stopProjectWatch()
        this.stopClaudeMemoryWatch()
        this.clearActionReloadTimeout()
        this.clearMarkdownReloadTimeout()
        this.clearMarkdownRemovalTimeouts()
        this.clearMergeConflictVerifyTimeout()
        this.actionReloadChangesByPath.clear()
        this.markdownReloadEventsByPath = new Map()
        this.pendingDetectedCardImportsBySourcePath.clear()
        cardStatusResolutionService.clear()
        this.beginProjectLoad()
        projectAgentTokenUsageService.clear()
        projectStatsService.clear()
        diagramEditSessionService.clear()
        diagramViewService.clear()
        agentInstructionsService.clear()
    }

    /** Rebind repository watching after storage transport replacement without reloading project data. */
    restartProjectWatch() {
        this.startProjectWatch()
        if (this.claudeMemoryWatchCleanup) this.startClaudeMemoryWatch()
    }

    async createProject(project: ProjectReference) {
        projectAccessService.requireWritable()
        const { config, storage } = this.dependencies.requireDependencies()
        const rawConfig = { ...configService.getProjectConfig(), backgroundShade: createRandomProjectBackgroundShade() }
        this.dependencies.replaceProject(project)
        const currentProject = this.dependencies.project()
        if (!currentProject) throw new Error('Cannot create a project without a project reference')

        await storage.commit({
            branch: currentProject.branch,
            files: [
                ...createDefaultActionFiles(config.actionsFolder),
                createProjectAgentTokenUsageFile(config.projectFolder),
            ],
            message: 'Add default MD² actions',
        })
        await storage.saveProjectConfig(currentProject, rawConfig)
        telemetryService.trackEvent('create_project')

        return this.openProject(currentProject)
    }

    async openProject(project: ProjectReference) {
        const { storage } = this.dependencies.requireDependencies()
        this.clearRepositoryFileUpdates()
        await this.dependencies.flushPendingChanges()
        this.stopClaudeMemoryWatch()
        this.clearMarkdownReloadTimeout()
        this.clearMarkdownRemovalTimeouts()
        this.clearMergeConflictVerifyTimeout()
        const projectLoadToken = this.beginProjectLoad()
        this.dependencies.resetAgentConversations()
        this.actionReloadChangesByPath.clear()
        this.markdownReloadEventsByPath = new Map()
        cardStatusResolutionService.clear()
        this.dependencies.replaceProject(project)
        agentInstructionsService.setProject(project)

        try {
            const projectConfig = await this.loadProjectConfig(project)
            if (projectConfig === null) await this.saveMissingProjectConfig(project)

            const config = resolveProjectConfigPaths(configService.getProjectConfig())
            projectStatsService.bindProject({ config, project, storage })
            diagramViewService.bindProject({ config, project, storage })
            diagramEditSessionService.bindProject(project)
            if (config.pushMode === 'manual') {
                await storage.restorePendingCommits?.(project)
                await this.loadPendingPush(project)
            }

            // Loading the root activates the desktop project before any summary write.
            const projectFiles = await storage.loadProjectRoot(project, config.workingFolder)
            try {
                await projectAgentTokenUsageService.load(project, config, storage, reportAgentTokenUsageFailure)
            } catch (error) {
                reportAgentTokenUsageFailure(error)
            }

            await this.loadActions(project, config.actionsFolder)
            const cardFiles = excludeAgentInstructionFiles(projectFiles.files, projectFiles.files.map(({ path }) => path))
            const externalImportPaths = cardFiles
                .filter((file) => isExternalCardImportCandidate(file, config.workingFolder))
                .map(({ path }) => path)
            const repositoryFiles: string[] = []
            this.dependencies.replaceProjectFiles(cardFiles, config.workingFolder, repositoryFiles)
            await this.ensureCardInternalIds(externalImportPaths)
            await this.dependencies.migrateAgentLogReferences()
            this.tryStartProjectWatch()
            const currentSnapshot = this.dependencies.snapshot()
            if (!currentSnapshot) throw new Error('Project snapshot was not created')
            initializeMissingProjectStates(projectConfig ?? null, currentSnapshot)
            this.prepareAgentConversationLoading(projectLoadToken)
            this.dependencies.dispatchChanged()
            void this.hydrateProjectConversations()
            void this.hydrateActiveCardConversations()
            reportActionLoadIssues()

            this.backgroundProjectLoad = this.loadFullProjectInBackground(
                project, config.projectFolder, config.workingFolder, projectLoadToken,
            )
            telemetryService.trackEvent('open_project')

            return currentSnapshot
        } catch (error) {
            this.clearFailedProjectLoad()
            if (isMissingWorkingFolderError(error)) throw error

            dialogService.error(error, { fallbackMessage: 'Project could not be loaded', title: 'Project load failed' })
            markProjectLoadErrorReported(error)
            throw error
        }
    }

    async saveProjectConfig(config: ProjectConfig) {
        projectAccessService.requireWritable()
        const { storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) throw new Error('Cannot save project config before a project is open')

        await storage.saveProjectConfig(currentProject, config)
        this.dependencies.dispatchPersistenceChanged()
    }

    /** Whether the active storage can keep the project folder local, which only desktop local Git storage can. */
    supportsLocalOnlyProjectFolder() {
        const storage = this.dependencies.storage()

        return !!storage?.saveProjectFolderGitInclusion && !!storage.hasTrackedProjectFolderFiles
    }

    async hasTrackedProjectFolderFiles(projectFolder: string) {
        const { storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) throw new Error('Cannot inspect the project folder before a project is open')
        if (!storage.hasTrackedProjectFolderFiles) throw new Error('Current storage cannot keep the project folder out of Git')

        return storage.hasTrackedProjectFolderFiles(currentProject, projectFolder)
    }

    async saveProjectFolderGitInclusion(config: ProjectConfig, removeTrackedFiles: boolean) {
        projectAccessService.requireWritable()
        const { storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) throw new Error('Cannot save project config before a project is open')
        if (!storage.saveProjectFolderGitInclusion) throw new Error('Current storage cannot keep the project folder out of Git')

        await storage.saveProjectFolderGitInclusion(currentProject, config, removeTrackedFiles)
        this.dependencies.dispatchPersistenceChanged()
    }

    async waitForPinnedLocations() {
        const hasLegacyProjectPins = configService.getProjectConfig().pinnedConversations.some((locator) => (
            locator.contextKind === 'project' && !locator.activityPath
        ))
        if (hasLegacyProjectPins) await this.backgroundProjectLoad
    }

    async updateCardSeparator(previousSeparator: CardSeparator, nextSeparator: CardSeparator) {
        projectAccessService.requireWritable()
        if (previousSeparator === nextSeparator) return 0

        const { config, storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) throw new Error('Cannot rename card files before a project is open')

        await this.dependencies.flushPendingChanges()
        const projectFiles = await storage.loadProject(currentProject, config.projectFolder)
        const moves = planCardSeparatorMigration(projectFiles.files, previousSeparator, nextSeparator)
        if (moves.length === 0) return 0

        globalProgressService.start('Preparing card file names', moves.length)
        try {
            for (const [index, move] of moves.entries()) {
                globalProgressService.update(index, `Renaming ${move.fromPath}`)
                await storage.moveFiles({
                    branch: currentProject.branch,
                    message: `Rename card file ${index + 1} of ${moves.length}`,
                    moves: [move],
                })
                globalProgressService.update(index + 1, `Renamed ${move.toPath}`)
            }

            if (config.pushMode === 'auto') await storage.push(currentProject)
            await this.dependencies.flushPendingChanges()
            await this.reloadCurrentProjectSnapshot()

            return moves.length
        } finally {
            globalProgressService.finish()
        }
    }

    async loadProjectAsset(path: string): Promise<ProjectAsset> {
        const { storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) throw new Error('Cannot load a project asset before a project is open')
        if (!storage.loadProjectAsset) throw new Error('Project asset loading is not available')

        return storage.loadProjectAsset(currentProject, path)
    }

    /** Loads a supported image from an absolute path on the storage host. */
    async loadImageFile(filePath: string): Promise<ProjectAsset> {
        const { storage } = this.dependencies.requireDependencies()
        if (!storage.loadImageFile) throw new Error('Image file loading is not available')

        return storage.loadImageFile(filePath)
    }

    async switchBranch(branch: string) {
        const { storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) throw new Error('Cannot switch branch before a project is open')

        await this.dependencies.flushPendingChanges()
        const project = await storage.checkoutBranch(currentProject, branch)

        return this.openProject(project)
    }

    async push() {
        projectAccessService.requireWritable()
        const { storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) throw new Error('Cannot push before a project is open')

        await storage.push(currentProject)
        this.dependencies.dispatchPersistenceChanged()
    }

    async pull() {
        projectAccessService.requireWritable()
        const { storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) throw new Error('Cannot pull before a project is open')
        if (!storage.pull) throw new Error('Pulling the primary worktree is not available')

        await storage.pull(currentProject)
    }

    async reloadCurrentProjectSnapshot() {
        const { config, storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) throw new Error('Cannot reload project snapshot before a project is open')

        this.clearRepositoryFileUpdates()
        const projectLoadToken = this.beginProjectLoad()
        this.prepareAgentConversationLoading(projectLoadToken)
        void this.hydrateProjectConversations()
        const projectFiles = await storage.loadProject(currentProject, config.projectFolder)
        const repositoryFiles = await storage.listRepositoryFiles(currentProject)
        await agentInstructionsService.load(currentProject, repositoryFiles, storage)
        if (!this.dependencies.isCurrentLoad(currentProject, projectLoadToken)) return this.dependencies.snapshot()
        this.startClaudeMemoryWatch()
        const cardFiles = excludeAgentInstructionFiles(projectFiles.files, repositoryFiles)
        const cardRepositoryFiles = excludeAgentInstructionPaths(repositoryFiles)
        this.dependencies.replaceProjectFiles(cardFiles, config.workingFolder, cardRepositoryFiles)
        await this.ensureCardInternalIds()
        await this.dependencies.migrateAgentLogReferences()
        this.dependencies.markFullProjectLoaded()
        this.dependencies.dispatchChanged()
        void this.hydrateActiveCardConversations()
        return this.dependencies.snapshot()
    }

    stopProjectWatch() {
        this.clearRepositoryFileUpdates()
        if (!this.watchCleanup) return

        this.watchCleanup()
        this.watchCleanup = null
    }

    async reloadConflictPaths(paths: string[]) {
        const { config } = this.dependencies.requireDependencies()
        for (const path of paths) {
            if (!isProjectMarkdownPath(path, config.projectFolder)) continue
            this.markdownReloadEventsByPath.set(path, { changeKind: 'unknown', path })
        }
        if (this.markdownReloadEventsByPath.size === 0) return

        await this.reloadMarkdownFilesFromWatchEvents(true)
    }

    private clearFailedProjectLoad() {
        this.stopProjectWatch()
        this.stopClaudeMemoryWatch()
        this.clearActionReloadTimeout()
        this.clearMarkdownReloadTimeout()
        this.clearMarkdownRemovalTimeouts()
        this.clearMergeConflictVerifyTimeout()
        this.beginProjectLoad()
        this.dependencies.resetAgentConversations()
        projectAgentTokenUsageService.clear()
        projectStatsService.clear()
        diagramEditSessionService.clear()
        diagramViewService.clear()
        agentInstructionsService.clear()
        this.dependencies.clearLoadedProject()
        this.actionReloadChangesByPath.clear()
        this.markdownReloadEventsByPath.clear()
        actionService.clear()
        worktreeService.clear()
        this.dependencies.dispatchChanged()
    }

    private async loadProjectConfig(project: ProjectReference) {
        const { storage } = this.dependencies.requireDependencies()

        try {
            const projectConfig = await storage.loadProjectConfig(project)
            configService.loadProjectConfig(projectConfig)

            return projectConfig
        } catch (error) {
            if (error instanceof GithubUnauthorizedError) throw error

            configService.loadProjectConfig(null)
            reportOptionalProjectLoadFailure('Project configuration', error)

            return undefined
        }
    }

    private async saveMissingProjectConfig(project: ProjectReference) {
        const { storage } = this.dependencies.requireDependencies()
        configService.set('project.backgroundShade', createRandomProjectBackgroundShade())

        try {
            await storage.saveProjectConfig(project, configService.getProjectConfig())
        } catch (error) {
            reportOptionalProjectLoadFailure('Generated project configuration', error)
        }
    }

    private async loadActions(project: ProjectReference, actionsFolder: string) {
        const { storage } = this.dependencies.requireDependencies()

        try {
            const actionFiles = await storage.loadActionFiles(project, actionsFolder)
            actionService.loadFromFiles(actionFiles)
        } catch (error) {
            actionService.clear()
            reportOptionalProjectLoadFailure('Actions', error)
        }
    }

    private async loadPendingPush(project: ProjectReference) {
        const { storage } = this.dependencies.requireDependencies()

        try {
            await storage.loadPendingPush?.(project)
        } catch (error) {
            reportOptionalProjectLoadFailure('Pending push state', error)
        }
    }

    private tryStartProjectWatch() {
        try {
            this.startProjectWatch()
        } catch (error) {
            reportOptionalProjectLoadFailure('Project file watching', error)
        }
    }

    private planDetectedCardImports(
        files: MarkdownFile[],
        workingFolder: string,
        repositoryFiles: ReadonlySet<string> | null,
    ): DetectedCardImportPlan {
        if (projectAccessService.getSnapshot()) return { files, imports: [] }

        let nextFiles = files
        for (const [sourcePath, pendingImport] of this.pendingDetectedCardImportsBySourcePath) {
            if (!nextFiles.some(({ path }) => path === sourcePath)) continue

            const hasTarget = nextFiles.some(({ path }) => path === pendingImport.importedFile.path)
            nextFiles = removeFilesByPath(nextFiles, [sourcePath])
            if (!hasTarget) nextFiles = mergeFiles(nextFiles, [pendingImport.importedFile])
        }

        const { config } = this.dependencies.requireDependencies()
        const snapshot = this.dependencies.snapshot()
        const cards = snapshot ? [...snapshot.activeCards, ...snapshot.backgroundCards] : []
        const internalIdsByPath = new Map(cards.flatMap((card) => (
            card.header.internalId ? [[card.path, card.header.internalId]] : []
        )))
        const plan = planExternalCardImports(
            nextFiles,
            workingFolder,
            config.cardSeparator,
            config.cardTypes,
            config.states[0].state,
            internalIdsByPath,
            repositoryFiles,
        )
        const imports = plan.moves.map((move, index) => {
            const importedFile = plan.importedFiles[index]
            const card = markdownParsingService.parseCard(importedFile, workingFolder)
            const cardInternalId = card.header.internalId
            if (!cardInternalId) throw new Error(`Cannot import a card without an internal ID: ${move.fromPath}`)

            const pendingImport = { cardInternalId, importedFile, move }
            this.pendingDetectedCardImportsBySourcePath.set(move.fromPath, pendingImport)

            return pendingImport
        })
        const sourcePaths = plan.moves.map(({ fromPath }) => fromPath)
        const importedFiles = mergeFiles(removeFilesByPath(nextFiles, sourcePaths), plan.importedFiles)

        return { files: importedFiles, imports }
    }

    private queueDetectedCardImports(
        conformingPaths: string[],
        imports: PendingDetectedCardImport[],
        currentProject: ProjectReference,
    ) {
        const { commitBatcher } = this.dependencies.requireDependencies()
        const changes: CommitChange[] = [
            ...conformingPaths.map((path) => ({ kind: 'path' as const, path })),
            ...imports.map(({ cardInternalId, move }) => ({
                cardInternalId,
                kind: 'card' as const,
                onPersisted: () => {
                    const pendingImport = this.pendingDetectedCardImportsBySourcePath.get(move.fromPath)
                    if (pendingImport?.cardInternalId === cardInternalId) {
                        this.pendingDetectedCardImportsBySourcePath.delete(move.fromPath)
                    }
                },
                path: move.fromPath,
                targetPath: move.toPath,
            })),
        ]
        if (changes.length === 0) return

        const message = `Import ${changes.length} external ${changes.length === 1 ? 'file' : 'files'}`
        commitBatcher.schedule(currentProject.branch, changes, message)
        if (imports.length === 0) return

        reportWorkspaceNotice(importedNoticeMessage(imports.length))
        telemetryService.trackEvent('external_file_import')
    }

    private async loadFullProjectInBackground(
        project: ProjectReference,
        projectFolder: string,
        workingFolder: string,
        projectLoadToken: number,
    ) {
        const { storage } = this.dependencies.requireDependencies()
        const initialFiles = this.dependencies.files()
        const [projectFilesResult, repositoryFilesResult] = await Promise.allSettled([
            storage.loadProject(project, projectFolder, workingFolder),
            storage.listRepositoryFiles(project),
        ])
        if (!this.shouldApplyProjectLoad(project, projectLoadToken)) return

        const filesInterrupted = projectFilesResult.status === 'rejected' && isRemoteControlConnectionError(projectFilesResult.reason)
        const indexInterrupted = repositoryFilesResult.status === 'rejected' && isRemoteControlConnectionError(repositoryFilesResult.reason)
        if (projectFilesResult.status === 'rejected' && !filesInterrupted) {
            reportWorkspaceError(backgroundProjectLoadFailureMessage(projectFilesResult.reason))
            telemetryService.captureError(projectFilesResult.reason)
        }
        if (repositoryFilesResult.status === 'rejected' && !indexInterrupted) {
            reportOptionalProjectLoadFailure('Repository file index', repositoryFilesResult.reason)
        }
        if (filesInterrupted || (indexInterrupted && projectFilesResult.status === 'fulfilled')) {
            this.pendingBackgroundLoad = { projectLoadToken, initialFiles }
            return
        }
        const files = projectFilesResult.status === 'fulfilled' ? projectFilesResult.value.files : null
        const repositoryFiles = repositoryFilesResult.status === 'fulfilled' ? repositoryFilesResult.value : null
        if (!files && !repositoryFiles) return

        await this.finishBackgroundLoad(project, projectLoadToken, workingFolder, files, repositoryFiles)
    }

    private async finishBackgroundLoad(
        project: ProjectReference,
        projectLoadToken: number,
        workingFolder: string,
        files: MarkdownFile[] | null,
        listedFiles: string[] | null,
    ) {
        if (!this.shouldApplyProjectLoad(project, projectLoadToken)) return

        const { storage } = this.dependencies.requireDependencies()
        const repositoryFiles = listedFiles ?? this.dependencies.snapshot()?.repositoryFiles ?? []
        await agentInstructionsService.load(project, repositoryFiles, storage)
        if (!this.shouldApplyProjectLoad(project, projectLoadToken)) return
        this.startClaudeMemoryWatch()
        let nextFiles = this.dependencies.files()
        let projectFilesLoaded = !!files
        let imports: PendingDetectedCardImport[] = []
        if (files) {
            try {
                const classificationPaths = listedFiles ?? files.map(({ path }) => path)
                const loadedFiles = mergeFiles(excludeAgentInstructionFiles(files, classificationPaths), nextFiles)
                const listedRepositoryFiles = listedFiles ? new Set(listedFiles.map(normalizePath)) : null
                const importPlan = this.planDetectedCardImports(loadedFiles, workingFolder, listedRepositoryFiles)
                const importedPaths = new Set(importPlan.files.map((file) => file.path))
                const removedImportedPaths = loadedFiles
                    .filter((file) => !importedPaths.has(file.path))
                    .map((file) => file.path)
                const remainingFiles = removeFilesByPath(this.dependencies.files(), removedImportedPaths)
                nextFiles = mergeFiles(importPlan.files, remainingFiles)
                imports = importPlan.imports
            } catch (error) {
                reportWorkspaceError(backgroundProjectLoadFailureMessage(error))
                telemetryService.captureError(error)
                projectFilesLoaded = false
            }
        }
        const cardRepositoryFiles = excludeAgentInstructionPaths(repositoryFiles)
        this.dependencies.mergeBackgroundProjectFiles(nextFiles, workingFolder, cardRepositoryFiles)
        this.queueDetectedCardImports([], imports, project)
        await this.ensureCardInternalIds()
        if (!this.shouldApplyProjectLoad(project, projectLoadToken)) return
        await this.dependencies.migrateAgentLogReferences()
        if (!this.shouldApplyProjectLoad(project, projectLoadToken)) return
        try {
            await this.populateLegacyProjectPinPaths(project, repositoryFiles, projectLoadToken)
        } catch (error) {
            if (!this.shouldApplyProjectLoad(project, projectLoadToken)) return
            reportOptionalProjectLoadFailure('Pinned conversation locations', error)
        }
        if (!this.shouldApplyProjectLoad(project, projectLoadToken)) return
        if (projectFilesLoaded) this.dependencies.markFullProjectLoaded()
        this.dependencies.dispatchChanged()
    }

    /** Finds legacy project pins once during project loading, before popup activity reads. */
    private async populateLegacyProjectPinPaths(project: ProjectReference, repositoryFiles: string[], projectLoadToken: number) {
        const { config, storage } = this.dependencies.requireDependencies()
        const missing = configService.getProjectConfig().pinnedConversations.filter((locator) => (
            locator.contextKind === 'project' && !locator.activityPath
        ))
        if (missing.length === 0) return

        const activePath = activityFilePath(config.projectFolder, { kind: 'project' })
        const releasePrefix = `${normalizePath(config.releasesFolder).replace(/\/+$/u, '')}/`
        const candidatePaths = [activePath, ...repositoryFiles.filter((path) => (
            normalizePath(path).startsWith(releasePrefix)
                && normalizePath(path).endsWith(`/${projectActivityFileName()}`)
        ))]
        const unresolved = new Set(missing.map(({ conversationId }) => conversationId))
        for (const activityPath of [...new Set(candidatePaths)]) {
            if (unresolved.size === 0) break
            if (!repositoryFiles.some((path) => normalizePath(path) === activityPath)) continue
            const conversations = await loadActivityConversations(storage, project, activityPath)
            for (const { id } of conversations) {
                if (!unresolved.has(id)) continue
                if (!this.shouldApplyProjectLoad(project, projectLoadToken)) return
                const locator = missing.find(({ conversationId }) => conversationId === id)
                if (!locator) continue
                await configService.setConversationPinned({ ...locator, activityPath }, true)
                unresolved.delete(id)
            }
        }
        if (unresolved.size > 0) throw new Error(`Pinned project conversations not found: ${[...unresolved].join(', ')}`)
    }

    private shouldApplyProjectLoad(project: ProjectReference, projectLoadToken: number) {
        return this.dependencies.isCurrentLoad(project, projectLoadToken)
    }

    /** Preloads project-origin conversations once conversation loading is prepared for the current project load. */
    private async hydrateProjectConversations() {
        try {
            await this.dependencies.hydrateProjectConversations()
        } catch (error) {
            dialogService.error(error, { fallbackMessage: 'Could not load project agent conversations' })
        }
    }

    private async hydrateActiveCardConversations() {
        try {
            await this.dependencies.hydrateActiveCardConversations()
        } catch (error) {
            telemetryService.captureError(error)
        }
    }

    private startProjectWatch() {
        this.stopProjectWatch()
        const currentProject = this.dependencies.project()
        const storage = this.dependencies.storage()
        if (!currentProject || !storage?.watchProject) return

        this.watchCleanup = storage.watchProject(
            currentProject,
            (event) => this.handleProjectWatchEvent(event),
            () => void this.resynchronizeProjectAfterWatchRestore(),
            (error) => reportOptionalProjectLoadFailure('Project file watching', error),
        )
    }

    private async resynchronizeProjectAfterWatchRestore() {
        const { config, storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) return
        const projectLoadToken = this.dependencies.projectToken()
        const recoveryRevision = this.beginRepositoryRecovery()

        try {
            await this.verifyExpectedPersistenceOutcomes()
            const [projectFiles, listedRepositoryFiles] = await Promise.all([
                storage.loadProject(currentProject, config.projectFolder),
                storage.listRepositoryFiles(currentProject),
            ])
            if (!this.dependencies.isCurrentLoad(currentProject, projectLoadToken)
                || recoveryRevision !== this.repositoryRecoveryRevision) return

            const repositoryFiles = normalizeRepositoryFiles(listedRepositoryFiles)
            if (this.dependencies.replaceRepositoryFiles(repositoryFiles)) {
                this.dependencies.dispatchRepositoryFilesChanged()
            }
            this.completeRepositoryRecovery(recoveryRevision, currentProject, projectLoadToken)

            const pending = this.pendingBackgroundLoad
            if (pending?.projectLoadToken === projectLoadToken) {
                this.pendingBackgroundLoad = null
                await this.finishBackgroundLoad(
                    currentProject, projectLoadToken, config.workingFolder, projectFiles.files, listedRepositoryFiles,
                )
                if (!this.dependencies.isCurrentLoad(currentProject, projectLoadToken)
                    || recoveryRevision !== this.repositoryRecoveryRevision) return
            }

            const currentFiles = this.dependencies.files().filter((file) => isProjectMarkdownPath(file.path, config.projectFolder))
            const currentFilesByPath = new Map(currentFiles.map((file) => [file.path, file]))
            // A local edit during the outage must not look like a change on disk.
            const initialContent = new Map(pending?.initialFiles.map(({ path, content }) => [path, content]))
            const loadedPaths = new Set<string>()
            for (const file of projectFiles.files) {
                if (!isProjectMarkdownPath(file.path, config.projectFolder)) continue

                loadedPaths.add(file.path)
                const currentFile = currentFilesByPath.get(file.path)
                if (currentFile?.content === file.content || initialContent.get(file.path) === file.content) continue

                this.handleProjectWatchEvent({
                    changeKind: currentFile ? 'changed' : 'added',
                    path: file.path,
                })
            }
            for (const file of currentFiles) {
                if (!loadedPaths.has(file.path)) this.handleProjectWatchEvent({ changeKind: 'removed', path: file.path })
            }
        } catch (error) {
            if (!this.dependencies.isCurrentLoad(currentProject, projectLoadToken)
                || recoveryRevision !== this.repositoryRecoveryRevision) return
            this.pendingBackgroundLoad = null
            this.completeRepositoryRecovery(recoveryRevision, currentProject, projectLoadToken)
            reportOptionalProjectLoadFailure('Project resynchronization', error)
        }
    }

    private handleProjectWatchEvent(event: ProjectWatchEvent) {
        this.scheduleRepositoryFileUpdate(event)
        if (mergeConflictService.isConflictedPath(event.path)) {
            this.scheduleMergeConflictVerification()
            return
        }

        const expectedOutcome = this.dependencies.expectedPersistenceOutcomes().getExpected(event.path)
        if (expectedOutcome) {
            void this.classifyExpectedWatchEvent(expectedOutcome)
            return
        }

        this.handleExternalProjectWatchEvent(event)
    }

    private handleExternalProjectWatchEvent(event: ProjectWatchEvent) {
        if (agentInstructionsService.hasFile(event.path)) {
            this.dependencies.dispatchRepositoryChanged(event)
            void this.reloadAgentInstructionFromWatch(event)
            return
        }

        this.dependencies.dispatchRepositoryChanged(event)
        if (event.path === PROJECT_CONFIG_PATH) {
            void this.reloadProjectConfigFromWatch()
            return
        }
        const { config } = this.dependencies.requireDependencies()
        const repositoryFiles = this.dependencies.snapshot()?.repositoryFiles ?? []
        const knownInstructionPaths = knownRepositoryInstructionPaths()
        const normalizedEventPath = normalizePath(event.path).toLowerCase()
        if (findAgentInstructionPaths([...repositoryFiles, ...knownInstructionPaths])
            .some((path) => normalizePath(path).toLowerCase() === normalizedEventPath)) return
        if (isActionDefinitionPath(event.path, config.actionsFolder)) {
            const change: ActionReloadChange = { origin: 'external', path: event.path }
            this.scheduleActionReload(change)
            return
        }

        if (!isProjectMarkdownPath(event.path, config.projectFolder)) return

        this.scheduleMarkdownReload(event)
    }

    private scheduleRepositoryFileUpdate(event: ProjectWatchEvent) {
        const project = this.dependencies.project()
        if (!project) return

        const normalizedPath = normalizePath(event.path)
        const outcome: RepositoryFileOutcome = event.changeKind === 'removed' ? 'absent' : 'present'
        this.pendingRepositoryFileOutcomes.set(normalizedPath, outcome)
        if (this.repositoryRecoveryInProgress) return

        this.clearRepositoryFileUpdateTimeout()
        const projectLoadToken = this.dependencies.projectToken()
        this.repositoryFileUpdateTimeout = window.setTimeout(() => {
            this.repositoryFileUpdateTimeout = null
            this.applyPendingRepositoryFileOutcomes(project, projectLoadToken)
        }, REPOSITORY_FILE_UPDATE_DEBOUNCE_MS)
    }

    private applyPendingRepositoryFileOutcomes(project: ProjectReference, projectLoadToken: number) {
        if (!this.dependencies.isCurrentLoad(project, projectLoadToken)) return

        const outcomes = this.pendingRepositoryFileOutcomes
        this.pendingRepositoryFileOutcomes = new Map()
        const knownInstructionPaths = knownRepositoryInstructionPaths()
        const repositoryFilesByPath = new Map(
            [...(this.dependencies.snapshot()?.repositoryFiles ?? []), ...knownInstructionPaths]
                .map((path) => [normalizePath(path), normalizePath(path)]),
        )
        for (const [path, outcome] of outcomes) {
            if (outcome === 'absent') repositoryFilesByPath.delete(path)
            else repositoryFilesByPath.set(path, path)
        }
        const repositoryFiles = normalizeRepositoryFiles([...repositoryFilesByPath.values()])
        if (this.dependencies.replaceRepositoryFiles(repositoryFiles)) {
            this.dependencies.dispatchRepositoryFilesChanged()
        }
    }

    private beginRepositoryRecovery() {
        this.repositoryRecoveryRevision += 1
        this.repositoryRecoveryInProgress = true
        this.pendingRepositoryFileOutcomes.clear()
        this.clearRepositoryFileUpdateTimeout()

        return this.repositoryRecoveryRevision
    }

    private completeRepositoryRecovery(
        recoveryRevision: number,
        project: ProjectReference,
        projectLoadToken: number,
    ) {
        if (recoveryRevision !== this.repositoryRecoveryRevision) return

        this.repositoryRecoveryInProgress = false
        this.applyPendingRepositoryFileOutcomes(project, projectLoadToken)
    }

    private clearRepositoryFileUpdateTimeout() {
        if (this.repositoryFileUpdateTimeout === null) return

        window.clearTimeout(this.repositoryFileUpdateTimeout)
        this.repositoryFileUpdateTimeout = null
    }

    private clearRepositoryFileUpdates() {
        this.repositoryRecoveryRevision += 1
        this.repositoryRecoveryInProgress = false
        this.pendingRepositoryFileOutcomes.clear()
        this.clearRepositoryFileUpdateTimeout()
    }

    private async reloadAgentInstructionFromWatch(event: ProjectWatchEvent) {
        const { commitBatcher, storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) return
        const projectLoadToken = this.dependencies.projectToken()
        if (commitBatcher.hasPendingFile(event.path) || hasDirtyInstructionDocument(event.path)) {
            reportMarkdownWatchConflict(event.path)
            return
        }
        if (event.changeKind === 'removed') {
            agentInstructionsService.remove(event.path)
            return
        }
        if (!storage.loadTextFile) {
            reportOptionalProjectLoadFailure('Agent instruction reload', new Error('Storage does not support text-file loading'))
            return
        }

        try {
            const file = await storage.loadTextFile(currentProject, event.path)
            if (!this.dependencies.isCurrentLoad(currentProject, projectLoadToken)) return
            agentInstructionsService.updateContent(event.path, file.content)
        } catch (error) {
            reportOptionalProjectLoadFailure(`Agent instruction ${event.path}`, error)
        }
    }

    private async classifyExpectedWatchEvent(expectedOutcome: ExpectedPersistenceOutcome) {
        const currentProject = this.dependencies.project()
        if (!currentProject) return
        const projectLoadToken = this.dependencies.projectToken()
        const outcomes = this.dependencies.expectedPersistenceOutcomes()
        await outcomes.waitForSettled(expectedOutcome.path)
        if (!this.dependencies.isCurrentLoad(currentProject, projectLoadToken)) return

        const latestExpectedOutcome = outcomes.getExpected(expectedOutcome.path)
        if (!latestExpectedOutcome) return
        const observedOutcome = await this.observePersistenceOutcome(latestExpectedOutcome, currentProject)
        if (!observedOutcome || !this.dependencies.isCurrentLoad(currentProject, projectLoadToken)) return

        this.applyObservedClassification(outcomes.classify(observedOutcome), observedOutcome)
    }

    /** Matched outcomes are local echoes; mismatches take the external-change path of their source. */
    private applyObservedClassification(classification: PersistenceOutcomeClassification, observedOutcome: ObservedPersistenceOutcome) {
        const isClaudeMemory = isClaudeMemoryDocumentKey(observedOutcome.path)
        if (classification === 'matched' && !isClaudeMemory) this.publishObservedRepositoryChange(observedOutcome)
        if (classification !== 'mismatched') return
        if (!isClaudeMemory) {
            this.handleExternalProjectWatchEvent(this.watchEventFromObserved(observedOutcome))
            return
        }

        const name = claudeMemoryName(observedOutcome.path)
        const knownChangeKind = agentInstructionsService.hasFile(observedOutcome.path) ? 'changed' : 'added'
        const changeKind = observedOutcome.kind === 'absent' ? 'removed' : knownChangeKind
        void this.reloadClaudeMemoryFromWatch({ changeKind, name })
    }

    async verifyExpectedPersistenceOutcomes() {
        const currentProject = this.dependencies.project()
        if (!currentProject) return
        const projectLoadToken = this.dependencies.projectToken()
        const outcomes = this.dependencies.expectedPersistenceOutcomes()
        const retainedOutcomes = outcomes.getRetainedOutcomes()

        for (const retainedOutcome of retainedOutcomes) {
            await outcomes.waitForSettled(retainedOutcome.path)
            if (!this.dependencies.isCurrentLoad(currentProject, projectLoadToken)) return

            const latestExpectedOutcome = outcomes.getExpected(retainedOutcome.path)
            if (!latestExpectedOutcome) continue
            const observedOutcome = await this.observePersistenceOutcome(latestExpectedOutcome, currentProject)
            if (!observedOutcome || !this.dependencies.isCurrentLoad(currentProject, projectLoadToken)) continue

            this.applyObservedClassification(outcomes.classify(observedOutcome), observedOutcome)
        }
    }

    private async observePersistenceOutcome(
        expectedOutcome: ExpectedPersistenceOutcome,
        currentProject: ProjectReference,
    ): Promise<ObservedPersistenceOutcome | null> {
        const { config, storage } = this.dependencies.requireDependencies()
        const normalizedPath = normalizePath(expectedOutcome.path)

        try {
            if (isClaudeMemoryDocumentKey(normalizedPath)) {
                if (!storage.loadClaudeMemoryFile) return null
                const file = await storage.loadClaudeMemoryFile(currentProject, claudeMemoryName(normalizedPath))

                return { content: file.content, kind: 'present', path: normalizedPath }
            }
            if (expectedOutcome.kind === 'absent') {
                if (!storage.loadTextFile) return null
                await storage.loadTextFile(currentProject, normalizedPath)

                return { content: '', kind: 'present', path: normalizedPath }
            }

            if (isActionDefinitionPath(normalizedPath, config.actionsFolder)) {
                const actionFiles = await storage.loadActionFiles(currentProject, config.actionsFolder)
                const actionFile = actionFiles.find(({ path }) => normalizePath(path) === normalizedPath)

                return actionFile
                    ? { content: actionFile.content, kind: 'present', path: normalizedPath }
                    : { kind: 'absent', path: normalizedPath }
            }
            if (isProjectMarkdownPath(normalizedPath, config.projectFolder) && storage.loadFile) {
                const file = await storage.loadFile(currentProject, normalizedPath)

                return { content: file.content, kind: 'present', path: normalizedPath }
            }
            if (expectedOutcome.encoding === 'base64' && storage.loadProjectAsset) {
                const asset = await storage.loadProjectAsset(currentProject, normalizedPath)

                return { content: asset.content, encoding: 'base64', kind: 'present', path: normalizedPath }
            }
            if (storage.loadTextFile) {
                const file = await storage.loadTextFile(currentProject, normalizedPath)

                return { content: file.content, kind: 'present', path: normalizedPath }
            }

            return null
        } catch (error) {
            if (isMissingFileError(error)) return { kind: 'absent', path: normalizedPath }
            reportOptionalProjectLoadFailure(`Persistence outcome verification for ${normalizedPath}`, error)

            return null
        }
    }

    private watchEventFromObserved(observedOutcome: ObservedPersistenceOutcome): ProjectWatchEvent {
        if (observedOutcome.kind === 'absent') return { changeKind: 'removed', path: observedOutcome.path }

        const repositoryFiles = this.dependencies.snapshot()?.repositoryFiles ?? []
        const pathExists = repositoryFiles.map(normalizePath).includes(observedOutcome.path)

        return { changeKind: pathExists ? 'changed' : 'added', path: observedOutcome.path }
    }

    private publishObservedRepositoryChange(observedOutcome: ObservedPersistenceOutcome) {
        const event = this.watchEventFromObserved(observedOutcome)
        this.scheduleRepositoryFileUpdate(event)
        this.dependencies.dispatchRepositoryChanged(event)
    }

    private startClaudeMemoryWatch() {
        this.stopClaudeMemoryWatch()
        const currentProject = this.dependencies.project()
        const storage = this.dependencies.storage()
        if (!currentProject || !storage?.watchClaudeMemory) return

        try {
            this.claudeMemoryWatchCleanup = storage.watchClaudeMemory(
                currentProject,
                (event) => this.handleClaudeMemoryWatchEvent(event),
                () => void this.resynchronizeClaudeMemory(),
                (error) => reportOptionalProjectLoadFailure('Claude memory watching', error),
            )
        } catch (error) {
            reportOptionalProjectLoadFailure('Claude memory watching', error)
        }
    }

    private stopClaudeMemoryWatch() {
        if (!this.claudeMemoryWatchCleanup) return

        this.claudeMemoryWatchCleanup()
        this.claudeMemoryWatchCleanup = null
    }

    private handleClaudeMemoryWatchEvent(event: ClaudeMemoryWatchEvent) {
        const expectedOutcome = this.dependencies.expectedPersistenceOutcomes().getExpected(claudeMemoryDocumentKey(event.name))
        if (expectedOutcome) {
            void this.classifyExpectedWatchEvent(expectedOutcome)
            return
        }

        void this.reloadClaudeMemoryFromWatch(event)
    }

    /** Applies an external memory change unless it would discard unsaved edits. */
    private async reloadClaudeMemoryFromWatch(event: ClaudeMemoryWatchEvent) {
        const { commitBatcher, storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject || !storage.loadClaudeMemoryFile) return
        const projectLoadToken = this.dependencies.projectToken()
        const key = claudeMemoryDocumentKey(event.name)
        let content: string | undefined
        if (event.changeKind !== 'removed') {
            try {
                const loaded = await storage.loadClaudeMemoryFile(currentProject, event.name)
                content = loaded.content
            } catch (error) {
                if (!this.dependencies.isCurrentLoad(currentProject, projectLoadToken)) return
                if (!isMissingFileError(error)) {
                    reportOptionalProjectLoadFailure(`Agent instruction ${claudeMemoryLabel(event.name)}`, error)
                    return
                }
            }
        }
        if (!this.dependencies.isCurrentLoad(currentProject, projectLoadToken)) return

        const file = agentInstructionsService.getFile(key)
        if (file && (commitBatcher.hasPendingFile(key) || hasDirtyInstructionDocument(key))) {
            const baseline = agentInstructionsService.memoryBaseline(event.name)
            if (content !== baseline.content) reportMarkdownWatchConflict(claudeMemoryLabel(event.name))
            return
        }
        if (content === undefined) agentInstructionsService.remove(key)
        else if (file) {
            agentInstructionsService.memoryBaseline(event.name).content = content
            agentInstructionsService.updateContent(key, content)
        } else agentInstructionsService.add({ content, path: event.name, source: 'claudeMemory' })
    }

    /** Catches memory changes missed while a remote watch was disconnected. */
    private async resynchronizeClaudeMemory() {
        const { storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject || !storage.listClaudeMemoryFiles || !storage.loadClaudeMemoryFile) return
        const projectLoadToken = this.dependencies.projectToken()
        const loadClaudeMemoryFile = storage.loadClaudeMemoryFile.bind(storage)

        try {
            const names = await storage.listClaudeMemoryFiles(currentProject)
            const loadedFiles = await Promise.all(names.map((name) => loadClaudeMemoryFile(currentProject, name)))
            if (!this.dependencies.isCurrentLoad(currentProject, projectLoadToken)) return

            const listedNames = new Set(names.map((name) => name.toLowerCase()))
            for (const file of agentInstructionsService.getClaudeMemoryFiles()) {
                if (!listedNames.has(file.path.toLowerCase())) this.handleClaudeMemoryWatchEvent({ changeKind: 'removed', name: file.path })
            }
            for (const { content, name } of loadedFiles) {
                const currentFile = agentInstructionsService.getFile(claudeMemoryDocumentKey(name))
                if (currentFile?.content === content) continue
                this.handleClaudeMemoryWatchEvent({ changeKind: currentFile ? 'changed' : 'added', name })
            }
        } catch (error) {
            if (!this.dependencies.isCurrentLoad(currentProject, projectLoadToken)) return
            reportOptionalProjectLoadFailure('Claude memory resynchronization', error)
        }
    }

    private async reloadProjectConfigFromWatch() {
        const { storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) return

        try {
            configService.loadProjectConfig(await storage.loadProjectConfig(currentProject))
        } catch (error) {
            reportOptionalProjectLoadFailure('Project configuration reload', error)
        }
    }

    private scheduleActionReload(change: ActionReloadChange) {
        this.actionReloadChangesByPath.set(change.path, change)
        this.clearActionReloadTimeout()
        this.actionReloadTimeout = window.setTimeout(() => {
            void this.reloadActionsFromCurrentProject()
        }, ACTION_RELOAD_DEBOUNCE_MS)
    }

    private scheduleMergeConflictVerification() {
        this.clearMergeConflictVerifyTimeout()
        this.mergeConflictVerifyTimeout = window.setTimeout(() => {
            void this.verifyMergeConflictState()
        }, MERGE_CONFLICT_VERIFY_DEBOUNCE_MS)
    }

    private clearMergeConflictVerifyTimeout() {
        if (this.mergeConflictVerifyTimeout === null) return

        window.clearTimeout(this.mergeConflictVerifyTimeout)
        this.mergeConflictVerifyTimeout = null
    }

    private async verifyMergeConflictState() {
        this.clearMergeConflictVerifyTimeout()
        try {
            await mergeConflictService.verifyCurrentSession()
        } catch (error) {
            dialogService.error(error, { fallbackMessage: 'Could not verify merge conflict state after file change' })
        }
    }

    private clearActionReloadTimeout() {
        if (this.actionReloadTimeout === null) return

        window.clearTimeout(this.actionReloadTimeout)
        this.actionReloadTimeout = null
    }

    private scheduleMarkdownReload(event: ProjectWatchEvent) {
        const pendingRemovalTimeout = this.markdownRemovalTimeoutsByPath.get(event.path)
        if (pendingRemovalTimeout !== undefined) {
            window.clearTimeout(pendingRemovalTimeout)
            this.markdownRemovalTimeoutsByPath.delete(event.path)
        }

        if (event.changeKind === 'removed') {
            const timeout = window.setTimeout(() => {
                this.markdownRemovalTimeoutsByPath.delete(event.path)
                this.markdownReloadEventsByPath.set(event.path, event)
                this.scheduleMarkdownReloadBatch()
            }, MARKDOWN_REMOVAL_GRACE_MS)
            this.markdownRemovalTimeoutsByPath.set(event.path, timeout)
            return
        }

        this.markdownReloadEventsByPath.set(event.path, event)
        this.scheduleMarkdownReloadBatch()
    }

    private scheduleMarkdownReloadBatch() {
        this.clearMarkdownReloadTimeout()
        this.markdownReloadTimeout = window.setTimeout(() => {
            void this.reloadMarkdownFilesFromWatchEvents()
        }, MARKDOWN_RELOAD_DEBOUNCE_MS)
    }

    private clearMarkdownReloadTimeout() {
        if (this.markdownReloadTimeout === null) return

        window.clearTimeout(this.markdownReloadTimeout)
        this.markdownReloadTimeout = null
    }

    private clearMarkdownRemovalTimeouts() {
        this.markdownRemovalTimeoutsByPath.forEach((timeout) => window.clearTimeout(timeout))
        this.markdownRemovalTimeoutsByPath.clear()
    }

    private async reloadMarkdownFilesFromWatchEvents(throwOnLoadFailure = false) {
        const { commitBatcher, storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject || !storage.loadFile) return

        this.clearMarkdownReloadTimeout()
        const events = [...this.markdownReloadEventsByPath.values()]
        this.markdownReloadEventsByPath.clear()
        const { config } = this.dependencies.requireDependencies()
        const conformingPaths = new Set<string>()
        const updatedFiles: MarkdownFile[] = []
        const removedPaths: string[] = []

        for (const event of events) {
            const loadedFile = event.changeKind === 'removed' ? null : await this.loadWatchedMarkdownFile(event, throwOnLoadFailure)
            if (loadedFile && this.dependencies.matchesCurrentContent(loadedFile.path, loadedFile.content)) continue
            const dirtyOpenDocument = openFilesService.getRegisteredDocuments().some((document) => (
                document.kind === 'card' && document.path === event.path && document.dirty
            ))
            const hasPendingRepositoryPath = commitBatcher.hasPendingRepositoryPath(event.path)
            const hasPendingDetectedImport = this.pendingDetectedCardImportsBySourcePath.has(event.path)
            if ((commitBatcher.hasPendingFile(event.path) && !hasPendingRepositoryPath && !hasPendingDetectedImport)
                || dirtyOpenDocument) {
                reportMarkdownWatchConflict(event.path)
                continue
            }

            if (event.changeKind === 'removed') {
                removedPaths.push(event.path)
                continue
            }

            if (!loadedFile) {
                if (event.changeKind === 'unknown') removedPaths.push(event.path)
                continue
            }

            const currentFile = this.dependencies.files().find((file) => file.path === loadedFile.path)
            if (currentFile?.content === loadedFile.content) continue
            const parsedFile = markdownParsingService.parse(loadedFile.content)
            const hasInternalId = typeof parsedFile.header.internalId === 'string'
                && parsedFile.header.internalId.trim().length > 0
            if (!currentFile
                && hasInternalId
                && markdownParsingService.isRootWorkingFolderFile(loadedFile.path, config.workingFolder)
                && markdownParsingService.followsCardNamingConvention(loadedFile.path)) {
                conformingPaths.add(loadedFile.path)
            }

            updatedFiles.push(loadedFile)
        }

        const removedPathSet = new Set(removedPaths)
        const watchedFiles = mergeFiles(
            this.dependencies.files().filter((file) => !removedPathSet.has(file.path)),
            updatedFiles,
        )
        const watchedRepositoryFiles = this.dependencies.isFullProjectLoaded()
            ? new Set([
                ...(this.dependencies.snapshot()?.repositoryFiles ?? []),
                ...events.filter(({ changeKind }) => changeKind !== 'removed').map(({ path }) => path),
            ].map(normalizePath))
            : null
        const importPlan = this.planDetectedCardImports(watchedFiles, config.workingFolder, watchedRepositoryFiles)
        const importedFiles = importPlan.files
        if (updatedFiles.length === 0 && removedPaths.length === 0 && importPlan.imports.length === 0) return

        const currentFiles = this.dependencies.files()
        const currentFilesByPath = new Map(currentFiles.map((file) => [file.path, file]))
        const importedPaths = new Set(importedFiles.map((file) => file.path))
        const changedFiles = importedFiles.filter((file) => {
            const currentFile = currentFilesByPath.get(file.path)
            return !currentFile || currentFile.content !== file.content || currentFile.sha !== file.sha
        })
        const deletedPaths = currentFiles.filter((file) => !importedPaths.has(file.path)).map((file) => file.path)
        this.dependencies.updateFiles(changedFiles, deletedPaths, config.workingFolder)
        this.queueDetectedCardImports([...conformingPaths], importPlan.imports, currentProject)
        await this.ensureCardInternalIds()
        await this.dependencies.migrateAgentLogReferences()
        this.dependencies.dispatchChanged()
        const addedPaths = new Set(changedFiles.filter(({ path }) => !currentFilesByPath.has(path)).map(({ path }) => path))
        this.enqueueDetectedCardStatuses(addedPaths)
    }

    /** Hands newly detected active cards to the status resolution queue, which keeps only unconfigured statuses. */
    private enqueueDetectedCardStatuses(addedPaths: ReadonlySet<string>) {
        if (addedPaths.size === 0) return

        const addedCards = this.dependencies.snapshot()?.activeCards.filter(({ path }) => addedPaths.has(path)) ?? []
        if (addedCards.length > 0) cardStatusResolutionService.enqueueDetectedCards(addedCards)
    }

    private async ensureCardInternalIds(deferredPersistencePaths: string[] = []) {
        if (projectAccessService.getSnapshot()) return

        await this.dependencies.ensureCardInternalIds(deferredPersistencePaths)
    }

    private async loadWatchedMarkdownFile(event: ProjectWatchEvent, throwOnLoadFailure = false) {
        const { storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject || !storage.loadFile) return null

        try {
            return await storage.loadFile(currentProject, event.path)
        } catch (error) {
            if (throwOnLoadFailure && !isMissingFileError(error)) throw error
            if (event.changeKind === 'unknown' || event.changeKind === 'removed') return null

            console.error('Failed to load watched markdown file', error)

            return null
        }
    }

    private async reloadActionsFromCurrentProject() {
        const { config, storage } = this.dependencies.requireDependencies()
        const currentProject = this.dependencies.project()
        if (!currentProject) return

        const changes = [...this.actionReloadChangesByPath.values()]
        if (changes.length === 0) return

        this.clearActionReloadTimeout()
        this.actionReloadChangesByPath.clear()
        const actionFiles = await storage.loadActionFiles(currentProject, config.actionsFolder)
        actionService.reloadFromFiles(actionFiles, changes)
        reportActionLoadIssues()
    }
}
