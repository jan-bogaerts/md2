import type { ActionFile } from './action_types'
import type { AnySchedule } from './action_schedule_types'
import type { ActivityStatsCalculationResult } from '../../../shared/project_stats.mjs'
import type {
    AgentConversation,
    BranchReference,
    ClaudeMemoryFile,
    ClaudeMemoryWatchNotification,
    CommitPrimaryChangesRequest,
    CommitWorktreeRequest,
    CommitResult,
    CommitRequest,
    DeleteFileRequest,
    DeleteFolderRequest,
    MarkdownFile,
    IntegrateWorktreeRequest,
    MoveFilesRequest,
    PrepareWorktreeRequest,
    ProjectAsset,
    ProjectConfig,
    ProjectReference,
    ProjectWatchNotification,
    StorageProjectFiles,
    TopLevelFolderReference,
    TrashPrimaryChangeRequest,
    WorktreeOperationRequest,
    WorktreeRemovalMode,
    WorktreeState,
    WriteFilesRequest,
} from './data_types'
import type {
    MergeConflictPathRequest,
    MergeConflictSession,
    MergeConflictSessionRequest,
    WorktreeIntegrationOutcome,
    WorktreeOperationOutcome,
} from './merge_conflict_types'
import type { DirtyPrimaryOutcome, PrimaryChange } from './primary_change_types'

export interface AgentAvailability {
    available: boolean
    error: string | null
}

export interface ShowInFileExplorerRequest {
    path: string
}

export interface ElectronDataBridge {
    abortMergeConflict?(request: MergeConflictSessionRequest): Promise<void>
    addWorktree?(project: ProjectReference, folderPath: string): Promise<void>
    checkoutBranch(project: ProjectReference, branch: string): Promise<ProjectReference>
    commit(request: CommitRequest): Promise<CommitResult>
    commitWorktree?(request: CommitWorktreeRequest): Promise<void>
    commitPrimaryChanges?(request: CommitPrimaryChangesRequest): Promise<void>
    deleteFile(request: DeleteFileRequest): Promise<void>
    deleteFolder(request: DeleteFolderRequest): Promise<void>
    discardWorktreeChanges?(request: WorktreeOperationRequest): Promise<void>
    deleteLocalBranch?(project: ProjectReference, branchName: string): Promise<void>
    hasPendingPush(project: ProjectReference): Promise<boolean>
    continueMergeConflict?(request: MergeConflictSessionRequest): Promise<WorktreeIntegrationOutcome>
    getMergeConflictSession?(): Promise<MergeConflictSession | null>
    getStartupProjectPath?(): string | null
    integrateWorktree?(request: IntegrateWorktreeRequest): Promise<WorktreeIntegrationOutcome | DirtyPrimaryOutcome>
    initializeLocalProject?(rootPath: string): Promise<ProjectReference>
    launchMergeConflictResolver?(request: MergeConflictPathRequest): Promise<void>
    loadAgentAvailability?(): Promise<Record<string, AgentAvailability>>
    loadAgentModelCatalog?(request: AgentModelCatalogRequest): Promise<AgentModelCatalog>;
    onAgentModelCatalogChanged?(callback: (catalog: AgentModelCatalog) => void): () => void;
    loadAgentConversation?(path: string): Promise<AgentConversation>
    loadActivityConversations?(path: string): Promise<AgentConversation[]>
    loadActionFiles(project: ProjectReference, actionsFolder: string): Promise<ActionFile[]>
    loadActionSchedules?(project: ProjectReference, actionsFolder: string): Promise<AnySchedule[]>
    cancelActionSchedule?(project: ProjectReference, actionsFolder: string, scheduleId: string): Promise<AnySchedule[]>
    calculateActivityStats?(project: ProjectReference, paths: string[], calculationId: string): Promise<ActivityStatsCalculationResult>
    cancelActivityStatsCalculation?(calculationId: string): Promise<void>
    loadProjectAsset?(project: ProjectReference, path: string): Promise<ProjectAsset>
    loadImageFile?(filePath: string): Promise<ProjectAsset>
    loadLocalJsonFile?(filePath: string): Promise<MarkdownFile>
    loadTextFile?(project: ProjectReference, path: string): Promise<MarkdownFile>
    loadProject(project: ProjectReference, workingFolder: string, excludedRootFolder?: string): Promise<StorageProjectFiles>
    loadProjectRoot(project: ProjectReference, workingFolder: string): Promise<StorageProjectFiles>
    loadProjectConfig(project: ProjectReference): Promise<Partial<ProjectConfig> | null>
    onWorktreesChanged?(callback: (state: WorktreeState) => void): () => void
    markMergeConflictResolved?(request: MergeConflictPathRequest): Promise<MergeConflictSession>
    onMergeConflictSessionChanged?(callback: (session: MergeConflictSession | null) => void): () => void
    listRepositoryFiles(project: ProjectReference): Promise<string[]>
    hasTrackedProjectFolderFiles?(project: ProjectReference, projectFolder: string): Promise<boolean>
    listAgentConversationReferences?(project: ProjectReference, projectFolder: string): Promise<string[]>
    listBranches(project: ProjectReference): Promise<BranchReference[]>
    listClaudeMemoryFiles?(project: ProjectReference): Promise<string[]>
    loadClaudeMemoryFile?(project: ProjectReference, name: string): Promise<ClaudeMemoryFile>
    listTopLevelFolders(project: ProjectReference): Promise<TopLevelFolderReference[]>
    moveFiles(request: MoveFilesRequest): Promise<void>
    openProjectFolder(): Promise<ProjectReference | null>
    parkWorktree?(request: WorktreeOperationRequest): Promise<void>
    prepareWorktree?(request: PrepareWorktreeRequest): Promise<void>
    pull?(project: ProjectReference): Promise<void>
    pullWorktree?(request: WorktreeOperationRequest): Promise<void>
    rebaseWorktree?(request: WorktreeOperationRequest): Promise<WorktreeOperationOutcome>
    rescanMergeConflict?(request: MergeConflictSessionRequest): Promise<MergeConflictSession>
    push(project: ProjectReference): Promise<void>
    pushWorktree?(request: WorktreeOperationRequest): Promise<void>
    refreshWorktrees?(project: ProjectReference): Promise<void>
    resolveProject(project: ProjectReference): Promise<ProjectReference>
    saveActionSchedules?(project: ProjectReference, actionsFolder: string, schedules: AnySchedule[]): Promise<AnySchedule[]>
    saveProjectConfig(project: ProjectReference, config: ProjectConfig): Promise<void>
    saveProjectFolderGitInclusion?(project: ProjectReference, config: ProjectConfig, removeTrackedFiles: boolean): Promise<void>
    selectProjectSubFolder?(rootPath: string): Promise<string | null>
    selectWorktreeFolder?(): Promise<string | null>
    showInFileExplorer?(request: ShowInFileExplorerRequest): Promise<void>
    removeWorktree?(project: ProjectReference, folderPath: string, mode: WorktreeRemovalMode): Promise<void>
    stopAgent?(runId: string): Promise<void>
    trashPrimaryChange?(request: TrashPrimaryChangeRequest): Promise<PrimaryChange[]>
    watchClaudeMemory?(project: ProjectReference, callback: (notification: ClaudeMemoryWatchNotification) => void): () => void
    watchProject(project: ProjectReference, callback: (notification: ProjectWatchNotification) => void): () => void
    loadFile(project: ProjectReference, path: string): Promise<MarkdownFile>
    writeFiles(request: WriteFilesRequest): Promise<void>
    saveLocalJsonFile?(file: MarkdownFile): Promise<void>
}

declare global {
    interface Window {
        md2Data?: ElectronDataBridge
    }
}

export function getElectronDataBridge() {
    return window.md2Data ?? null
}
import type { AgentModelCatalog, AgentModelCatalogRequest } from './agent_model_catalog';
