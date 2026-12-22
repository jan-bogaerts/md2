import {
    agentTokenUsageFilePath,
    createAgentTokenUsageSummary,
    parseAgentTokenUsageSummary,
    serializeAgentTokenUsageSummary,
    type AgentTokenUsageSummary,
} from '../../../../shared/agent_token_usage_summary.mjs'
import type { ProjectConfig, ProjectReference, ProjectWatchEvent, StorageService } from '../../data/data_types'
import { dialogService } from '../dialog_service'

interface LoadedProjectUsage {
    config: ProjectConfig
    project: ProjectReference
    reportFailure: (error: unknown) => void
    storage: StorageService
}

export function createProjectAgentTokenUsageFile(projectFolder: string) {
    return {
        content: serializeAgentTokenUsageSummary(createAgentTokenUsageSummary()),
        path: agentTokenUsageFilePath(projectFolder),
    }
}

export class ProjectAgentTokenUsageService extends EventTarget {
    private loadedProject: LoadedProjectUsage | null = null
    private operationPromise: Promise<void> | null = null
    private pendingRepositoryChange: ProjectWatchEvent['changeKind'] | null = null
    private repositoryChangeInProgress: ProjectWatchEvent['changeKind'] | null = null
    private repositoryRefreshProject: LoadedProjectUsage | null = null
    private repositoryRefreshPromise: Promise<void> | null = null
    private summary: AgentTokenUsageSummary | null = null

    getSnapshot = () => this.summary

    subscribe = (listener: () => void) => {
        this.addEventListener('changed', listener)

        return () => this.removeEventListener('changed', listener)
    }

    clear() {
        this.loadedProject = null
        this.pendingRepositoryChange = null
        this.setSummary(null)
    }

    async load(
        project: ProjectReference,
        config: ProjectConfig,
        storage: StorageService,
        reportFailure: (error: unknown) => void,
    ) {
        const loadedProject = { config, project, reportFailure, storage }
        this.loadedProject = loadedProject
        this.pendingRepositoryChange = null

        await this.enqueueOperation(loadedProject, () => this.loadOrCreateSummary(loadedProject))
    }

    async refresh(): Promise<void> {
        const loadedProject = this.loadedProject
        if (!loadedProject) return

        await this.enqueueOperation(loadedProject, () => this.loadOrCreateSummary(loadedProject))
    }

    handleRepositoryChange(event: ProjectWatchEvent) {
        if (!this.loadedProject) return
        const summaryPath = agentTokenUsageFilePath(this.loadedProject.config.projectFolder)
        if (event.path.replace(/\\/gu, '/') !== summaryPath) return
        if (event.changeKind === 'removed'
            && this.repositoryChangeInProgress === 'removed'
            && this.repositoryRefreshProject === this.loadedProject) return

        this.pendingRepositoryChange = event.changeKind
        if (this.repositoryRefreshPromise && this.repositoryRefreshProject === this.loadedProject) return

        const loadedProject = this.loadedProject
        const refreshPromise = this.refreshFromRepositoryChanges(loadedProject)
        this.repositoryRefreshProject = loadedProject
        this.repositoryRefreshPromise = refreshPromise
        void this.handleRepositoryRefreshResult(loadedProject, refreshPromise)
    }

    private async handleRepositoryRefreshResult(
        loadedProject: LoadedProjectUsage,
        refreshPromise: Promise<void>,
    ) {
        try {
            await refreshPromise
        } catch (error) {
            if (this.isCurrentProject(loadedProject)) this.pendingRepositoryChange = null
            loadedProject.reportFailure(error)
        } finally {
            if (this.repositoryRefreshPromise === refreshPromise) {
                this.repositoryRefreshProject = null
                this.repositoryRefreshPromise = null
            }
        }
    }

    private async loadOrCreateSummary(loadedProject: LoadedProjectUsage) {
        const { config, project, storage } = loadedProject
        const summaryPath = agentTokenUsageFilePath(config.projectFolder)
        if (config.includeProjectFolderInGit) {
            const files = await storage.listRepositoryFiles(project)
            if (!this.isCurrentProject(loadedProject)) return
            if (!files.includes(summaryPath)) return this.createMissingSummary(loadedProject)
        }

        // Local-only project files are excluded from Git's repository listing.
        if (!storage.loadTextFile) throw new Error('Repository text file loading is not available')
        let summaryFile
        try {
            summaryFile = await storage.loadTextFile(project, summaryPath)
        } catch (error) {
            if (!this.isCurrentProject(loadedProject)) return
            if (config.includeProjectFolderInGit) {
                const files = await storage.listRepositoryFiles(project)
                if (files.includes(summaryPath)) throw error
            } else {
                const missing = error instanceof Error && ('code' in error ? error.code === 'ENOENT' : /\bENOENT\b/u.test(error.message))
                if (!missing) throw error
            }
            return this.createMissingSummary(loadedProject)
        }
        if (this.isCurrentProject(loadedProject)) this.setSummary(parseAgentTokenUsageSummary(summaryFile.content))
    }

    private async createMissingSummary(loadedProject: LoadedProjectUsage) {
        if (!this.isCurrentProject(loadedProject)) return
        const { config, project, storage } = loadedProject
        const file = createProjectAgentTokenUsageFile(config.projectFolder)
        dialogService.warning(`${file.path} is missing. It will be recreated with empty usage totals.`)
        const request = { branch: project.branch, files: [file] }
        if (config.includeProjectFolderInGit) {
            await storage.commit({ ...request, message: 'Add project agent token usage summary' })
            if (config.pushMode === 'auto') await storage.push(project)
        } else {
            if (!storage.writeFiles) throw new Error('Local project file writing is not available')
            await storage.writeFiles(request)
        }
        if (!this.isCurrentProject(loadedProject)) return

        this.setSummary(createAgentTokenUsageSummary())
    }

    private async enqueueOperation(loadedProject: LoadedProjectUsage, operation: () => Promise<void>) {
        while (this.operationPromise) {
            const activeOperation = this.operationPromise
            try {
                await activeOperation
            } catch {
                // A queued operation reports through its own caller. Continue with current work.
            }
            if (this.operationPromise === activeOperation) this.operationPromise = null
        }
        if (!this.isCurrentProject(loadedProject)) return

        const operationPromise = operation()
        this.operationPromise = operationPromise
        try {
            await operationPromise
        } finally {
            if (this.operationPromise === operationPromise) this.operationPromise = null
        }
    }

    private isCurrentProject(loadedProject: LoadedProjectUsage) {
        return this.loadedProject === loadedProject
    }

    private async refreshFromRepositoryChanges(loadedProject: LoadedProjectUsage) {
        while (this.isCurrentProject(loadedProject) && this.pendingRepositoryChange) {
            const changeKind = this.pendingRepositoryChange
            this.pendingRepositoryChange = null
            this.repositoryChangeInProgress = changeKind
            try {
                await this.enqueueOperation(loadedProject, () => this.loadOrCreateSummary(loadedProject))
            } finally {
                this.repositoryChangeInProgress = null
            }
        }
    }

    private setSummary(summary: AgentTokenUsageSummary | null) {
        if (this.summary === summary) return
        this.summary = summary
        this.dispatchEvent(new Event('changed'))
    }
}

export const projectAgentTokenUsageService = new ProjectAgentTokenUsageService()
