import type { ActionContext } from './action_context'
import { rehydratedPreloadBridge } from './bridge_error_rehydration'
import type { ActionSettings, CardActivityFile } from '../../../shared/card_activity.mjs'
import type { ActionScheduleTrigger, AnySchedule, ScheduleTrigger, SequenceSchedule } from './action_schedule_types'
import type { AgentConversation, AgentRunEvent } from './data_types'
import type { AgentAvailability } from './electron_data_bridge'
import type { PermissionMode, ThinkingLevel } from './agent_profiles'
import type {
    ActionForEachConfig,
    ActionCompactRequest,
    ActionCompactState,
    ActionRunEvent,
    ActionUserInputResponse,
    ActionRunTerminalStatus,
    ActionQueuedPrompt,
    ActionPromptRequest,
    ActionStartRequest,
    AgentConversationReservation,
    AgentApprovalDecision,
    AgentApprovalRequestId,
    PreparedActionPrompt,
} from './action_run_types'

export interface ActionRunRecoveryTerminalResult {
    activityPath?: string
    changedPaths: string[]
    diagramPath?: string
    failure: string | null
    runId: string
    status: ActionRunTerminalStatus
}

export interface ActionRunRecoverySnapshot {
    activeRunEvents: ActionRunEvent[]
    terminalResults: ActionRunRecoveryTerminalResult[]
}

export interface ActionRunHistoryRequest {
    actionId: string
    context: ActionContext
}

export interface CardActivityRequest {
    cardInternalId: string
}

export interface CardActionSettingsRequest {
    actionId: string
    cardInternalId: string
    settings: ActionSettings
}

export interface ReadFileAtCommitRequest {
    commit: string
    parent: boolean
    path: string
}

export interface HistoricalFileContent {
    content: string
    exists: boolean
}

export interface ActionScheduleRegistrationRequest {
    accountId?: string
    actionId: string
    conversationId?: string
    context: ActionContext
    prompt?: string
    trigger: ActionScheduleTrigger
}

export interface SequenceScheduleRegistrationRequest {
    agentSelection?: import('./agent_profiles').AgentSelection;
    worktreeBranch?: string;
    actionId: string
    cardInternalIds: string[]
    readyState: string
    trigger: ScheduleTrigger
}

/** Commit produced during an action chain and owned by its root run. */
export interface CommitReference {
    actionId: string
    actionName: string
    branch: string
    commit: string
    committedAt: string
    deletions: number
    filePaths: string[]
    filesChanged: number
    insertions: number
    repositoryRoot: string
}

interface ActionRunHistoryEntryBase {
    commits?: CommitReference[]
    completedAt: string
    startedAt: string
    status: 'cancelled' | 'completed' | 'failed' | 'okButNotAfter'
}

export interface AgentActionRunHistoryEntry extends ActionRunHistoryEntryBase {
    accountId?: string
    agent?: string | null
    model?: string
    permissionMode?: PermissionMode
    rootConversationId: string
    thinkingLevel?: ThinkingLevel
    speedMode?: SpeedMode;
    acknowledgedModel?: string;
    acknowledgedServiceTier?: string | null;
    type: 'agent'
}

export interface CommandActionRunHistoryEntry extends ActionRunHistoryEntryBase {
    command: string
    output: string
    type: 'command'
}

export type ActionRunHistoryEntry = AgentActionRunHistoryEntry | CommandActionRunHistoryEntry

/** Request to render a commit's diff through Git; `filePath` limits the patch to one repository path. */
export interface DiffRequest {
    commit: string
    filePath?: string
}

export interface CommitChangesRequest {
    commit: string
}

/** One changed file. Reconstructed values remain available for card-body Markdown diffs. */
export interface DiffFile {
    changeType?: 'added' | 'deleted' | 'modified' | 'renamed'
    newValue: string
    oldPath?: string
    oldValue: string
    path: string
}

export interface DiffResult {
    commit: string
    files: DiffFile[]
    patch: string
    repositoryRoot?: string
}

export interface WorktreeDiffRequest {
    worktree: number
    worktreeBranch: string;
}

export interface WorktreeDiffResult {
    files: DiffFile[]
    patch: string
    repositoryRoot: string
    revision: string
}

/** Changed-file metadata for one worktree path; contents are not read. */
export interface WorktreeChangedFile {
    changeType: NonNullable<DiffFile['changeType']>
    oldPath?: string
    path: string
}

export type CommitChangedFile = WorktreeChangedFile

export interface WorktreeChangesResult {
    files: WorktreeChangedFile[]
    repositoryRoot: string
    revision: string
}

export interface WorktreeFileDiffRequest extends WorktreeDiffRequest {
    path: string
}

export interface WorktreeFileDiffResult {
    file: DiffFile
    patch: string
    repositoryRoot: string
}

/** Request to open a local file in configured external editor. */
export interface OpenInEditorRequest {
    line?: number
    path: string
    repositoryRoot?: string
}

/** In-flight action run reported by the desktop runner while a release asks to start. */
export interface ActiveActionRun {
    label: string
    runId: string
}

/** One conversation's view state as the backend just wrote it; only the changed field travels. */
export interface ActionConversationViewedEvent {
    conversationId: string
    viewed: boolean
}

export interface ElectronActionBridge {
    advanceActionForEachRecord?(runId: string): Promise<void>
    compactActionConversation?(request: ActionCompactRequest): Promise<ActionCompactState>;
    answerActionInput?(runId: string, response: ActionUserInputResponse): Promise<void>
    acquireReleaseCardLocks?(cardInternalIds: string[]): Promise<string>
    answerActionApproval?(runId: string, requestId: AgentApprovalRequestId, decision: AgentApprovalDecision): Promise<void>
    answerActionQuestion?(runId: string, requestId: number | string | null, answers: Record<string, string[]>): Promise<void>
    cancelActionRun(runId: string): Promise<void>
    closeWaitingActionConversation?(reference: string, status: 'cancelled' | 'completed'): Promise<AgentConversation>
    dismissWaitingActionConversationQuestions?(reference: string): Promise<AgentConversation>
    deleteActionQueuedPrompt?(runId: string, promptId: string, revision: number): Promise<{ deleted: true }>
    deleteSchedule?(scheduleId: string): Promise<AnySchedule[]>
    dismissActionQuestions?(runId: string, requestId: number | string | null): Promise<void>
    editActionQueuedPrompt?(runId: string, promptId: string, revision: number, content: string): Promise<ActionQueuedPrompt>
    enqueueActionPrompt?(runId: string, content: string, submissionId: string): Promise<ActionQueuedPrompt>
    finishActionRun?(runId: string): Promise<void>
    generateDiff(request: DiffRequest): Promise<DiffResult>
    generateWorktreeFileDiff(request: WorktreeFileDiffRequest): Promise<WorktreeFileDiffResult>
    listActiveActionRuns?(): Promise<ActiveActionRun[]>
    listActiveSchedules?(): Promise<AnySchedule[]>
    listCommitChanges(request: CommitChangesRequest): Promise<CommitChangedFile[]>
    listWorktreeChanges(request: WorktreeDiffRequest): Promise<WorktreeChangesResult>
    loadActionRunHistory(request: ActionRunHistoryRequest): Promise<ActionRunHistoryEntry[]>
    loadActionRunRecoverySnapshot?(rendererRunIds: string[]): Promise<ActionRunRecoverySnapshot>
    loadCardActivity?(request: CardActivityRequest): Promise<CardActivityFile>
    loadAgentAvailability?(): Promise<Record<string, AgentAvailability>>
    loadAgentModelCatalog?(request: AgentModelCatalogRequest): Promise<AgentModelCatalog>;
    onAgentModelCatalogChanged?(callback: (catalog: AgentModelCatalog) => void): () => void;
    onActionConversationViewed?(callback: (event: ActionConversationViewedEvent) => void): () => void
    onActionRun(callback: (event: ActionRunEvent) => void): () => void
    openInEditor(request: OpenInEditorRequest): Promise<void>
    openLocalFileWithSystem?(request: OpenInEditorRequest): Promise<void>
    prepareActionPrompt(request: ActionPromptRequest): Promise<PreparedActionPrompt>
    readFileAtCommit?(request: ReadFileAtCommitRequest): Promise<HistoricalFileContent>
    releaseReleaseCardLocks?(leaseId: string): Promise<void>
    registerActionSchedule?(request: ActionScheduleRegistrationRequest): Promise<void>
    registerSequenceSchedule?(request: SequenceScheduleRegistrationRequest): Promise<SequenceSchedule>
    reserveActionConversation?(request: ActionStartRequest): Promise<AgentConversationReservation>
    restartActionRun?(runId: string, request: ActionStartRequest): Promise<string>
    runSearchRegexpAgent(input: string, callback?: (event: AgentRunEvent) => void): Promise<string>
    sendActionMessage?(runId: string, content: string): Promise<void>
    splitActionConversation?(reference: string, messageId: string): Promise<AgentConversation>
    startAction(request: ActionStartRequest): Promise<string>
    startUnattendedAction?(request: ActionStartRequest): Promise<string>
    updateActionConversationViewed?(reference: string, viewed: boolean): Promise<AgentConversation>
    updateActionConversationForEach?(reference: string, forEach: ActionForEachConfig | null): Promise<AgentConversation>
    viewActionForEachData?(fileName: string, value: import('./action_run_types').JsonValue): Promise<void>
    updateCardActionSettings?(request: CardActionSettingsRequest): Promise<void>
}

declare global {
    interface Window {
        md2Actions?: ElectronActionBridge
    }
}

let actionBridgeOverride: ElectronActionBridge | null = null

export function setActionBridgeOverride(bridge: ElectronActionBridge | null) {
    actionBridgeOverride = bridge
}

export function getElectronActionBridge() {
    if (actionBridgeOverride) return actionBridgeOverride

    return window.md2Actions ? rehydratedPreloadBridge(window.md2Actions) : null
}

export function hasActionRunBackend() {
    return getElectronActionBridge() !== null
}

export function hasActiveScheduleBackend() {
    const bridge = getElectronActionBridge()

    return !!bridge?.listActiveSchedules && !!bridge.deleteSchedule
}

export function hasSequenceScheduleBackend() {
    return !!getElectronActionBridge()?.registerSequenceSchedule
}
import type { AgentModelCatalog, AgentModelCatalogRequest } from './agent_model_catalog';
import type { SpeedMode } from './agent_profiles';
