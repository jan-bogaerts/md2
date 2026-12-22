import { slugifyTitle } from '../../data/card_naming'
import type { CardSeparator } from '../../data/card_identifiers'
import {
    getElectronActionBridge,
    type WorktreeChangesResult,
    type WorktreeFileDiffResult,
} from '../../data/electron_action_bridge'
import type {
    Card,
    IntegrateWorktreeRequest,
    ProjectReference,
    ProjectSnapshot,
    StorageService,
    WorktreeAssignment,
    WorktreeRecord,
    WorktreeRemovalMode,
    WorktreeState,
    WorktreeStatus,
} from '../../data/data_types'
import type { WorktreeIntegrationOutcome } from '../../data/merge_conflict_types'
import type { CancelledIntegrationOutcome } from '../../data/primary_change_types'
import { dialogService } from '../dialog_service'
import { register } from '../service_injector'
import { primaryChangesService } from './primary_changes_service'
import { PrimaryWorktreeSelectionError } from './worktree_errors'
import { resolveWorktreeAssignment } from '../../../../shared/worktree_assignment.mjs';

interface WorktreeServiceDependencies {
    assignCardWorktree: (path: string, worktree: number, branch: string) => void
    cardSeparatorProvider: () => CardSeparator
    clearCardBranch: (path: string) => void
    flushPendingChanges: () => Promise<void>
    projectFolderProvider: () => string
    projectProvider: () => ProjectReference | null
    queueIntegratedActivity: (path: string) => Promise<void>
    snapshotProvider: () => ProjectSnapshot | null
    storageProvider: () => StorageService | null
    unassignCardWorktree: (path: string) => void
}

/** A staged removal keeps the folder disposition chosen in the confirmation dialog until Save applies it. */
export interface WorktreeDraftRemoval {
    mode: WorktreeRemovalMode
    path: string
}

export interface WorktreeDraft {
    additions: string[]
    applying: boolean
    records: WorktreeRecord[]
    removals: WorktreeDraftRemoval[]
    selecting: boolean
}

/** A linked worktree used by a pending or running sequence; `checkoutPath` is known once the sequence started. */
export interface SequenceWorktreeReservation {
    checkoutPath: string | null
    worktreeBranch: string
}

export type CardWorktreeOperationPhase = 'generic' | 'committing' | 'savingProjectChanges' | 'integrating' | 'finalizing'

/** Review rounds before integration gives up on a primary worktree that keeps getting new changes. */
const MAX_PRIMARY_REVIEW_ROUNDS = 3

export function cardWorktreeOperationEventType(cardInternalId: string) {
    return `cardOperation:${cardInternalId}`
}

function requireCardInternalId(card: Card, path: string) {
    const cardInternalId = card.header.internalId
    if (!cardInternalId) throw new Error(`Cannot run a worktree operation without a card internal ID: ${path}`)

    return cardInternalId
}

function worktreePathKey(folderPath: string) {
    return folderPath.replace(/\\/gu, '/').replace(/\/+$/u, '').toLowerCase()
}

/** Same outgoing-status condition used by worktree integration and diff controls. */
export function isWorktreeIntegratable(record: WorktreeRecord | null | undefined) {
    return !!record?.valid && (record.status.dirty || record.status.baseAhead > 0)
}

export class WorktreeService extends EventTarget {
    private assignCardWorktreeValue: ((path: string, worktree: number, branch: string) => void) | null = null
    private cardSeparatorProvider: (() => CardSeparator) | null = null
    private clearCardBranchValue: ((path: string) => void) | null = null
    private error: string | null = null
    private draft: WorktreeDraft | null = null
    private flushPendingChanges: (() => Promise<void>) | null = null
    private pendingAssignments = new Map<string, string>();
    private cardOperationPhases = new Map<string, CardWorktreeOperationPhase>()
    private preparingProjectWorktree = false
    private projectActionWorktree: number | null = null
    private projectActionWorktreeBranch: string | null = null;
    private primaryStatus: WorktreeStatus | null = null
    private projectFolderProvider: (() => string) | null = null
    private projectProvider: (() => ProjectReference | null) | null = null
    private queueIntegratedActivity: ((path: string) => Promise<void>) | null = null
    private records: WorktreeRecord[] = []
    private sequenceReservations: readonly SequenceWorktreeReservation[] = []
    private snapshotProvider: (() => ProjectSnapshot | null) | null = null
    private storageProvider: (() => StorageService | null) | null = null
    private subscriptionCleanup: (() => void) | null = null
    private unassignCardWorktreeValue: ((path: string) => void) | null = null

    constructor() {
        super()
        register('worktreeService', this)
    }

    /** Assignment values derive from live model data; status changes do not announce this event. */
    getAssignmentSnapshot() {
        return JSON.stringify([
            this.projectActionWorktree, this.projectActionWorktreeBranch,
            this.getRecords().map(({ branch, valid, error }) => [branch, valid, error]),
        ]);
    }

    getRecords() {
        return this.records
    }

    /** Derive a checkout from the card's branch without rewriting its numeric hint. */
    getAssignmentState(assignment: WorktreeAssignment) {
        if (assignment.worktreeError) return { error: assignment.worktreeError, index: null, record: null };
        if (assignment.worktree === null || assignment.worktree === undefined) return { error: null, index: null, record: null };
        if (!Number.isSafeInteger(assignment.worktree) || assignment.worktree <= 0) {
            return { error: `Invalid worktree assignment: ${String(assignment.worktree)}`, index: null, record: null };
        }

        return resolveWorktreeAssignment(this.getRecords(), assignment.branch);
    }

    getProjectActionWorktree() {
        if (this.projectActionWorktree === null) return null;

        return resolveWorktreeAssignment(this.getRecords(), this.projectActionWorktreeBranch).index ?? this.projectActionWorktree;
    }

    getProjectActionWorktreeBranch() {
        return this.projectActionWorktreeBranch;
    }

    getPrimaryStatus() {
        return this.primaryStatus
    }

    /** The branch linked worktrees are rebased onto; null before a project is open. */
    getProjectBranch() {
        return this.projectProvider?.()?.branch ?? null
    }

    getError() {
        return this.error
    }

    getDraft() {
        return this.draft
    }

    isPreparingCard(cardInternalId: string) {
        return this.getCardOperationPhase(cardInternalId) !== null
    }

    isAssigningCard(cardInternalId: string) {
        return [...this.pendingAssignments.values()].includes(cardInternalId);
    }

    getCardOperationPhase(cardInternalId: string) {
        return this.cardOperationPhases.get(cardInternalId) ?? null
    }

    isPreparingProjectWorktree() {
        return this.preparingProjectWorktree
    }

    isWorktreeAvailableForCard(branch: string, cardInternalId: string) {
        const pendingOwner = this.pendingAssignments.get(branch);
        if (pendingOwner && pendingOwner !== cardInternalId) return false;

        return !this.activeCards().some((card) => card.header.internalId !== cardInternalId
            && card.header.worktree !== null && card.header.worktree !== undefined && card.header.branch === branch);
    }

    /** Replace sequence reservations owned by the active schedule service. */
    setSequenceReservations(reservations: readonly SequenceWorktreeReservation[]) {
        if (JSON.stringify(reservations) === JSON.stringify(this.sequenceReservations)) return;

        this.sequenceReservations = reservations;
        this.dispatchEvent(new Event('assignmentChanged'));
    }

    /** Running sequences match by checkout path because their checkout moved to a sequence branch. */
    isWorktreeReservedBySequence(record: WorktreeRecord) {
        const pathKey = worktreePathKey(record.path);

        return this.sequenceReservations.some(({ checkoutPath, worktreeBranch }) => (checkoutPath === null
            ? worktreeBranch === record.branch
            : worktreePathKey(checkoutPath) === pathKey));
    }

    /** Whether a new sequence may use the worktree: not reserved by a sequence nor assigned to a card. */
    isWorktreeAvailableForSequence(record: WorktreeRecord) {
        if (this.isWorktreeReservedBySequence(record)) return false;
        if (record.branch && this.pendingAssignments.has(record.branch)) return false;

        return !this.activeCards().some(({ header }) => header.worktree !== null && header.worktree !== undefined
            && header.branch === record.branch);
    }

    /** Whether card has same valid outgoing worktree state required by integration. */
    canIntegrateCardWorktree(path: string) {
        const card = this.findCard(path)
        if (!card) return false;

        return isWorktreeIntegratable(this.getAssignmentState(card.header).record);
    }

    /** List changed files of card's assigned worktree without reading contents or changing operation state. */
    async listCardWorktreeChanges(path: string): Promise<WorktreeChangesResult> {
        const { bridge, request } = this.requireCardWorktreeDiff(path)

        return bridge.listWorktreeChanges(request)
    }

    /** Load one changed file's diff from card's assigned worktree without changing operation state. */
    async loadCardWorktreeFileDiff(path: string, filePath: string): Promise<WorktreeFileDiffResult> {
        const { bridge, request } = this.requireCardWorktreeDiff(path)
        const fileRequest = { ...request, path: filePath }

        return bridge.generateWorktreeFileDiff(fileRequest)
    }

    private requireCardWorktreeDiff(path: string) {
        const { worktree, worktreeBranch } = this.requireCardOperation(path)
        if (!this.canIntegrateCardWorktree(path)) throw new Error('Card worktree has no changes to integrate')
        const bridge = getElectronActionBridge()
        if (!bridge?.listWorktreeChanges || !bridge.generateWorktreeFileDiff) throw new Error('Worktree diff requires Electron local mode')

        return { bridge, request: { worktree, worktreeBranch } }
    }

    /** Whether the active storage backend can list worktrees (local desktop or a remote-controlled desktop). */
    isSupported() {
        return !!this.storageProvider?.()?.onWorktreesChanged
    }

    init(dependencies: WorktreeServiceDependencies) {
        this.subscriptionCleanup?.()
        this.assignCardWorktreeValue = dependencies.assignCardWorktree
        this.cardSeparatorProvider = dependencies.cardSeparatorProvider
        this.clearCardBranchValue = dependencies.clearCardBranch
        this.flushPendingChanges = dependencies.flushPendingChanges
        this.projectFolderProvider = dependencies.projectFolderProvider
        this.projectProvider = dependencies.projectProvider
        this.queueIntegratedActivity = dependencies.queueIntegratedActivity
        this.snapshotProvider = dependencies.snapshotProvider
        this.storageProvider = dependencies.storageProvider
        this.unassignCardWorktreeValue = dependencies.unassignCardWorktree
        this.clear()
        this.subscriptionCleanup = dependencies.storageProvider()?.onWorktreesChanged?.((state) => this.handleState(state)) ?? null
    }

    clear() {
        this.draft = null
        this.projectActionWorktree = null
        this.projectActionWorktreeBranch = null;
        this.primaryStatus = null
        this.error = null
        this.records = []
        this.dispatchChanged()
        this.dispatchEvent(new Event('recordsChanged'))
        this.dispatchEvent(new Event('primaryStatusChanged'))
        this.dispatchEvent(new Event('assignmentChanged'));
    }

    startDraft() {
        if (this.draft) return

        this.draft = { additions: [], applying: false, records: this.records, removals: [], selecting: false }
        this.dispatchChanged()
    }

    discardDraft() {
        if (!this.draft) return

        this.draft = null
        this.dispatchChanged()
    }

    setProjectActionWorktree(branch: string | null) {
        const resolution = branch === null ? null : resolveWorktreeAssignment(this.getRecords(), branch);
        if (resolution && resolution.error !== null) throw new Error(resolution.error);
        if (this.projectActionWorktreeBranch === branch) return;

        this.projectActionWorktree = resolution?.index ?? null;
        this.projectActionWorktreeBranch = branch;
        this.dispatchChanged()
        this.dispatchEvent(new Event('assignmentChanged'));
    }

    async setCardWorktree(path: string, selectedBranch: string | null) {
        const card = this.requireCard(path)
        const cardInternalId = requireCardInternalId(card, path)
        if (this.isPreparingCard(cardInternalId)) throw new Error(`Worktree preparation is already in progress for ${path}`)

        if (selectedBranch === null) {
            const assignment = this.getAssignmentState(card.header);
            if (!assignment.record) {
                this.requireUnassignmentWriter()(path)
                return
            }

            const { project, storage, worktree, worktreeBranch } = this.requireCardOperation(path);
            if (!storage.parkWorktree) throw new Error('Worktree parking requires Electron local mode')
            this.startCardOperation(cardInternalId, path, 'generic')
            try {
                await storage.parkWorktree({ project, worktree, worktreeBranch });
                this.requireUnassignmentWriter()(path)
            } finally {
                this.finishCardOperation(cardInternalId)
            }

            return
        }

        const resolution = resolveWorktreeAssignment(this.getRecords(), selectedBranch);
        if (resolution.error !== null) throw new Error(resolution.error);
        if (!this.isWorktreeAvailableForCard(selectedBranch, cardInternalId)) throw new Error(`Worktree branch ${selectedBranch} is already assigned to another active card`);
        if (this.isWorktreeReservedBySequence(resolution.record)) throw new Error(`Worktree branch ${selectedBranch} is assigned to a sequence`);
        if (card.header.worktree && card.header.branch === selectedBranch && !card.header.worktreeError) return;

        const storage = this.requireStorage()
        if (!storage.prepareWorktree) throw new Error('Worktree preparation requires Electron local mode')
        const project = this.requireProject()
        const branchName = card.header.worktree && card.header.branch
            ? card.header.branch
            : slugifyTitle(`${card.header.id}-${card.header.title}`, this.requireCardSeparator());
        if (!this.isWorktreeAvailableForCard(branchName, cardInternalId)) throw new Error(`Worktree branch ${branchName} is already assigned to another active card`);
        const worktree = resolution.index;
        const request = { branchName, project, worktree, worktreeBranch: selectedBranch };
        this.pendingAssignments.set(selectedBranch, cardInternalId);
        this.pendingAssignments.set(branchName, cardInternalId);
        let assignmentError: string | null = null;
        this.startCardOperation(cardInternalId, path, 'generic')
        try {
            await storage.prepareWorktree(request)
            if (this.requireProject() !== project) throw new Error('Opened project changed during worktree preparation')

            this.requireAssignmentWriter()(path, worktree, branchName)
        } catch (error) {
            assignmentError = error instanceof Error && error.message ? error.message : 'Could not update worktree assignment';
            throw error;
        } finally {
            this.pendingAssignments.delete(selectedBranch);
            this.pendingAssignments.delete(branchName);
            this.finishCardOperation(cardInternalId, assignmentError);
        }
    }

    async refresh() {
        const storage = this.requireStorage()
        const project = this.requireProject()
        if (!storage.refreshWorktrees) throw new Error('Refreshing worktrees requires Electron local mode')
        await storage.refreshWorktrees(project)
    }

    getCardCommitMessage(path: string) {
        const card = this.requireCard(path)

        return `${card.header.id}: ${card.header.title}`
    }

    async commitCardWorktree(path: string, message: string) {
        const { cardInternalId, project, storage, worktree, worktreeBranch } = this.requireCardOperation(path)
        if (!storage.commitWorktree) throw new Error('Worktree commits require Electron local mode')

        this.startCardOperation(cardInternalId, path, 'committing')
        try {
            await storage.commitWorktree({ message, project, worktree, worktreeBranch })
        } finally {
            this.finishCardOperation(cardInternalId)
        }
    }

    async integrateCardWorktree(path: string, deleteBranch: boolean): Promise<WorktreeIntegrationOutcome | CancelledIntegrationOutcome> {
        const { card, cardInternalId, project, storage, worktree, worktreeBranch } = this.requireCardOperation(path)
        if (!storage.integrateWorktree) throw new Error('Worktree integration requires Electron local mode')
        if (!card.header.internalId) throw new Error(`Cannot integrate card without an internal ID: ${path}`)
        const branch = card.header.branch
        if (deleteBranch && !branch) throw new Error(`Cannot delete branch without stored branch identity: ${path}`)
        const projectFolder = this.requireProjectFolder()

        this.startCardOperation(cardInternalId, path, 'savingProjectChanges')
        try {
            await this.requirePendingChangesFlusher()()
            this.setCardOperationPhase(cardInternalId, 'integrating')
            const request = {
                ...(branch ? { branchName: branch } : {}),
                cardInternalId: card.header.internalId,
                deleteBranch,
                project,
                projectFolder,
                worktree,
                worktreeBranch,
            }
            const outcome = await this.integrateWithPrimaryReview(project, request)
            if (outcome.status === 'completed') {
                this.setCardOperationPhase(cardInternalId, 'finalizing')
                if (outcome.activityPath) await this.requireActivityQueue()(outcome.activityPath)
                if (deleteBranch) {
                    this.requireUnassignmentWriter()(path)
                    this.requireBranchClearer()(path)
                }
            }

            return outcome
        } finally {
            this.finishCardOperation(cardInternalId)
        }
    }

    async updateCardWorktree(path: string) {
        const { cardInternalId, project, storage, worktree, worktreeBranch } = this.requireCardOperation(path)
        if (!storage.rebaseWorktree) throw new Error('Worktree updates require Electron local mode')

        this.startCardOperation(cardInternalId, path, 'generic')
        try {
            await this.requirePendingChangesFlusher()()
            const outcome = await storage.rebaseWorktree({ project, worktree, worktreeBranch })

            return outcome
        } finally {
            this.finishCardOperation(cardInternalId)
        }
    }

    getProjectCommitMessage() {
        return `Update ${this.getProjectBranch() ?? 'worktree'}`
    }

    async commitProjectWorktree(message: string) {
        const { project, storage, worktree, worktreeBranch } = this.requireProjectOperation();
        if (!storage.commitWorktree) throw new Error('Worktree commits require Electron local mode')

        this.startProjectOperation()
        try {
            await storage.commitWorktree({ message, project, worktree, worktreeBranch });
        } finally {
            this.finishProjectOperation()
        }
    }

    async integrateProjectWorktree(): Promise<WorktreeIntegrationOutcome | CancelledIntegrationOutcome> {
        const { project, storage, worktree, worktreeBranch } = this.requireProjectOperation();
        if (!storage.integrateWorktree) throw new Error('Worktree integration requires Electron local mode')

        this.startProjectOperation()
        try {
            await this.requirePendingChangesFlusher()()
            const outcome = await this.integrateWithPrimaryReview(project, { project, worktree, worktreeBranch });

            return outcome
        } finally {
            this.finishProjectOperation()
        }
    }

    async updateProjectWorktree() {
        const { project, storage, worktree, worktreeBranch } = this.requireProjectOperation();
        if (!storage.rebaseWorktree) throw new Error('Worktree updates require Electron local mode')

        this.startProjectOperation()
        try {
            await this.requirePendingChangesFlusher()()
            const outcome = await storage.rebaseWorktree({ project, worktree, worktreeBranch });

            return outcome
        } finally {
            this.finishProjectOperation()
        }
    }

    async discardAndUnassignCardWorktree(path: string) {
        const { cardInternalId, project, storage, worktree, worktreeBranch } = this.requireCardOperation(path)
        if (!storage.discardWorktreeChanges) throw new Error('Discarding worktree changes requires Electron local mode')
        if (!storage.parkWorktree) throw new Error('Worktree parking requires Electron local mode')

        this.startCardOperation(cardInternalId, path, 'generic')
        try {
            await storage.discardWorktreeChanges({ project, worktree, worktreeBranch })
            await storage.parkWorktree({ project, worktree, worktreeBranch })
            this.requireUnassignmentWriter()(path)
        } finally {
            this.finishCardOperation(cardInternalId)
        }
    }

    async selectDraftAddition() {
        const storage = this.requireStorage()
        const project = this.requireProject()
        const draft = this.requireDraft()
        if (!storage.selectWorktreeFolder) throw new Error('Worktree folder selection requires Electron local mode')
        if (draft.selecting) throw new Error('Worktree folder selection is already in progress')
        if (draft.applying) throw new Error('Worktree draft is being applied')

        this.replaceDraft({ ...draft, selecting: true })
        try {
            const folderPath = await storage.selectWorktreeFolder()
            if (folderPath === null) return null
            if (folderPath.length === 0) throw new Error('Missing linked worktree folder')

            const pathKey = worktreePathKey(folderPath)
            const currentDraft = this.requireDraft()
            if (typeof project.rootPath !== 'string' || project.rootPath.length === 0) throw new Error('Missing primary project rootPath')
            if (pathKey === worktreePathKey(project.rootPath)) throw new PrimaryWorktreeSelectionError()
            if (currentDraft.records.some(({ path }) => worktreePathKey(path) === pathKey)) throw new Error('Folder is already a linked worktree')
            if (currentDraft.additions.some((path) => worktreePathKey(path) === pathKey)) throw new Error('Folder is already pending addition')

            this.replaceDraft({ ...currentDraft, additions: [...currentDraft.additions, folderPath] })

            return folderPath
        } finally {
            const currentDraft = this.draft
            if (currentDraft) this.replaceDraft({ ...currentDraft, selecting: false })
        }
    }

    stageDraftRemoval(folderPath: string, mode: WorktreeRemovalMode = 'folder') {
        const draft = this.requireEditableDraft()
        const pathKey = worktreePathKey(folderPath)
        const pendingAddition = draft.additions.find((path) => worktreePathKey(path) === pathKey)
        if (pendingAddition) {
            this.replaceDraft({ ...draft, additions: draft.additions.filter((path) => path !== pendingAddition) })
            return
        }

        const record = draft.records.find(({ path }) => worktreePathKey(path) === pathKey)
        if (!record) throw new Error('Worktree removal target no longer exists')
        if (draft.removals.some((removal) => worktreePathKey(removal.path) === pathKey)) return

        this.replaceDraft({ ...draft, removals: [...draft.removals, { mode, path: record.path }] })
    }

    async applyDraft() {
        const storage = this.requireStorage()
        const project = this.requireProject()
        const draft = this.requireEditableDraft()
        if (!storage.addWorktree) throw new Error('Worktree creation requires Electron local mode')
        if (!storage.removeWorktree) throw new Error('Worktree removal requires Electron local mode')
        if (!storage.refreshWorktrees) throw new Error('Worktree refresh requires Electron local mode')

        this.replaceDraft({ ...draft, applying: true })
        try {
            for (const removal of draft.removals) {
                await storage.removeWorktree(project, removal.path, removal.mode)
                this.dispatchEvent(new Event('assignmentChanged'));
                const currentDraft = this.draft
                if (currentDraft) {
                    this.replaceDraft({
                        ...currentDraft,
                        removals: currentDraft.removals.filter((candidate) => candidate.path !== removal.path),
                    })
                }
            }
            for (const folderPath of draft.additions) {
                await storage.addWorktree(project, folderPath)
                this.dispatchEvent(new Event('assignmentChanged'));
                const currentDraft = this.draft
                if (currentDraft) {
                    this.replaceDraft({
                        ...currentDraft,
                        additions: currentDraft.additions.filter((path) => path !== folderPath),
                    })
                }
            }
        } catch (error) {
            await storage.refreshWorktrees(project)
            throw error
        } finally {
            const currentDraft = this.draft
            if (currentDraft) this.replaceDraft({ ...currentDraft, applying: false })
            this.dispatchEvent(new Event('assignmentChanged'));
        }
    }

    private requireDraft() {
        if (!this.draft) throw new Error('Worktree draft is not initialized')

        return this.draft
    }

    private requireEditableDraft() {
        const draft = this.requireDraft()
        if (draft.applying) throw new Error('Worktree draft is being applied')

        return draft
    }

    private replaceDraft(draft: WorktreeDraft) {
        this.draft = draft
        this.dispatchChanged()
    }

    private requireProject() {
        const project = this.projectProvider?.()
        if (!project) throw new Error('Cannot save worktrees before a project is open')

        return project
    }

    private handleState(state: WorktreeState) {
        const project = this.projectProvider?.()
        if (!project || !state.project || project.id !== state.project.id || project.branch !== state.project.branch) return
        const membershipChanged = this.records.length !== state.records.length
            || this.records.some((record, index) => record.branch !== state.records[index]?.branch
                || worktreePathKey(record.path) !== worktreePathKey(state.records[index]?.path ?? ''))
        const primaryStatusChanged = JSON.stringify(this.primaryStatus) !== JSON.stringify(state.primaryStatus)
        const errorChanged = this.error !== state.error
        if (membershipChanged) {
            this.records = state.records.map((record) => {
                const previous = this.records.find((candidate) => candidate.branch === record.branch
                    && worktreePathKey(candidate.path) === worktreePathKey(record.path))
                return previous && JSON.stringify(previous) === JSON.stringify(record) ? previous : record
            })
            if (this.draft) this.draft = { ...this.draft, records: this.records }
            this.dispatchEvent(new Event('recordsChanged'))
            this.dispatchEvent(new Event('assignmentChanged'))
        } else {
            state.records.forEach((record, index) => {
                const previous = this.records[index]
                if (JSON.stringify(previous) === JSON.stringify(record)) return
                this.records[index] = record
                this.dispatchEvent(new CustomEvent('recordChanged', { detail: { branch: record.branch, record } }))
                if (previous.valid !== record.valid || previous.error !== record.error) {
                    this.dispatchEvent(new Event('assignmentChanged'))
                }
            })
        }
        if (primaryStatusChanged) {
            this.primaryStatus = state.primaryStatus
            this.dispatchEvent(new Event('primaryStatusChanged'))
        }
        this.error = state.error
        if (errorChanged) this.dispatchChanged()
    }

    private activeCards() {
        return this.snapshotProvider?.()?.activeCards ?? []
    }

    private startCardOperation(cardInternalId: string, path: string, phase: CardWorktreeOperationPhase) {
        if (this.isPreparingCard(cardInternalId)) throw new Error(`Worktree operation is already in progress for ${path}`)

        this.cardOperationPhases.set(cardInternalId, phase)
        this.dispatchEvent(new Event(cardWorktreeOperationEventType(cardInternalId)))
    }

    private setCardOperationPhase(cardInternalId: string, phase: CardWorktreeOperationPhase) {
        if (!this.isPreparingCard(cardInternalId)) throw new Error(`Cannot update inactive card operation: ${cardInternalId}`)

        this.cardOperationPhases.set(cardInternalId, phase)
        this.dispatchEvent(new Event(cardWorktreeOperationEventType(cardInternalId)))
    }

    private finishCardOperation(cardInternalId: string, assignmentError: string | null = null) {
        this.cardOperationPhases.delete(cardInternalId)
        this.dispatchEvent(new CustomEvent(cardWorktreeOperationEventType(cardInternalId), { detail: { assignmentError } }));
    }

    private requireCardOperation(path: string) {
        const card = this.requireCard(path)
        const snapshot = this.snapshotProvider?.()
        if (!snapshot) throw new Error('Worktree project snapshot is not initialized')
        const assignment = this.getAssignmentState(card.header);
        if (!assignment.record || assignment.index === null) throw new Error(assignment.error ?? `Card has no worktree assignment: ${path}`);
        const worktreeBranch = assignment.record.branch;
        if (!worktreeBranch) throw new Error(`Card worktree has no branch: ${path}`);

        const cardInternalId = requireCardInternalId(card, path)
        const project = this.requireProject()
        const storage = this.requireStorage()

        return { card, cardInternalId, project, storage, worktree: assignment.index, worktreeBranch }
    }

    private startProjectOperation() {
        if (this.preparingProjectWorktree) throw new Error('Worktree operation is already in progress for the project')

        this.preparingProjectWorktree = true
        this.dispatchChanged()
    }

    private finishProjectOperation() {
        this.preparingProjectWorktree = false
        this.dispatchChanged()
    }

    private requireProjectOperation() {
        if (this.projectActionWorktree === null) throw new Error('No worktree is assigned to the project');
        const resolution = resolveWorktreeAssignment(this.getRecords(), this.projectActionWorktreeBranch);
        if (resolution.error !== null) throw new Error(resolution.error);
        const worktreeBranch = this.projectActionWorktreeBranch;
        if (!worktreeBranch) throw new Error('Project worktree has no stored branch');

        return { project: this.requireProject(), storage: this.requireStorage(), worktree: resolution.index, worktreeBranch };
    }

    private requireAssignmentWriter() {
        if (!this.assignCardWorktreeValue) throw new Error('Worktree card assignment is not initialized')

        return this.assignCardWorktreeValue
    }

    private requireBranchClearer() {
        if (!this.clearCardBranchValue) throw new Error('Worktree card branch cleanup is not initialized')

        return this.clearCardBranchValue
    }

    private requireUnassignmentWriter() {
        if (!this.unassignCardWorktreeValue) throw new Error('Worktree card unassignment is not initialized')

        return this.unassignCardWorktreeValue
    }

    private requireProjectFolder() {
        const projectFolder = this.projectFolderProvider?.()
        if (typeof projectFolder !== 'string') throw new Error('Worktree project folder is not initialized')

        return projectFolder
    }

    private requireCard(path: string): Card {
        const card = this.findCard(path)
        if (!card) throw new Error(`Cannot assign a worktree to an unknown card: ${path}`)

        return card
    }

    private findCard(path: string) {
        const snapshot = this.snapshotProvider?.()
        const cards = [...(snapshot?.activeCards ?? []), ...(snapshot?.backgroundCards ?? [])]

        return cards.find((candidate) => candidate.path === path)
    }

    private requireCardSeparator() {
        const cardSeparator = this.cardSeparatorProvider?.()
        if (!cardSeparator) throw new Error('Worktree card separator is not initialized')

        return cardSeparator
    }

    /** Integrates, letting the user commit blocking primary worktree changes and retrying a bounded number of times. */
    private async integrateWithPrimaryReview(
        project: ProjectReference,
        request: IntegrateWorktreeRequest,
    ): Promise<WorktreeIntegrationOutcome | CancelledIntegrationOutcome> {
        const storage = this.requireStorage()
        if (!storage.integrateWorktree) throw new Error('Worktree integration requires Electron local mode')

        let outcome = await storage.integrateWorktree(request)
        for (let round = 0; round < MAX_PRIMARY_REVIEW_ROUNDS && outcome.status === 'dirtyPrimary'; round += 1) {
            const confirmed = await primaryChangesService.review(project, outcome.changes)
            if (!confirmed) return { status: 'cancelled' }
            outcome = await storage.integrateWorktree(request)
        }
        if (outcome.status === 'dirtyPrimary') throw new Error('Primary worktree still has uncommitted changes after review')
        if (outcome.status === 'noChanges') dialogService.info('There are no changes to integrate.')

        return outcome
    }

    private requireStorage() {
        const storage = this.storageProvider?.()
        if (!storage) throw new Error('Worktree service storage is not initialized')

        return storage
    }

    private requirePendingChangesFlusher() {
        if (!this.flushPendingChanges) throw new Error('Worktree pending-change flusher is not initialized')

        return this.flushPendingChanges
    }

    private requireActivityQueue() {
        if (!this.queueIntegratedActivity) throw new Error('Worktree integration activity queue is not initialized')

        return this.queueIntegratedActivity
    }

    private dispatchChanged() {
        this.dispatchEvent(new CustomEvent('changed'))
    }
}

export const worktreeService = new WorktreeService()
