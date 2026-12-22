import { afterEach, describe, expect, it, vi } from 'vitest'
import { dialogService } from '../dialog_service'
import type { Card, ProjectReference, ProjectSnapshot, StorageService, WorktreeRecord, WorktreeState } from '../../data/data_types'
import { setActionBridgeOverride, type ElectronActionBridge } from '../../data/electron_action_bridge'
import { createDeferred } from '../test_support/data_service_test_support'
import type { DirtyPrimaryOutcome } from '../../data/primary_change_types'
import { primaryChangesService } from './primary_changes_service'
import { PrimaryWorktreeSelectionError } from './worktree_errors'
import { cardWorktreeOperationEventType, WorktreeService } from './worktree_service'

const project: ProjectReference = { branch: 'main', id: 'project', rootPath: 'C:\\project' }
const first: WorktreeRecord = {
    branch: 'feature', error: null, parkingBranch: 'md2/parking/feature', path: 'C:\\feature',
    status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false }, valid: true,
}
const second: WorktreeRecord = {
    branch: 'second', error: null, parkingBranch: 'md2/parking/second', path: 'C:\\second',
    status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false }, valid: true,
}

function card(path: string, title: string, worktree: number | null): Card {
    return {
        agentConversationErrors: [], agentConversations: [], content: '', header: {
            affects: [], after: null, agentLogReferences: [], branch: worktree === 1 ? first.branch : worktree === 2 ? second.branch : null,
            changedFiles: [], author: null, id: path, internalId: path,
            owner: null, policy: {}, references: [], status: 'ready', title, worktree, worktreeError: null, worktreeValue: worktree ? String(worktree) : null,
        }, hasFrontmatter: true, isActive: true, path,
    }
}

const dirtyPrimary: DirtyPrimaryOutcome = {
    changes: [{ path: 'later.txt', tracked: false, onDisk: true, kind: 'untracked' }],
    status: 'dirtyPrimary',
}

function snapshot(activeCards: Card[] = [], backgroundCards: Card[] = []): ProjectSnapshot {
    return { activeCards, backgroundCards, repositoryFiles: [], workingFolder: 'design' }
}

function createStorage() {
    let listener: ((state: WorktreeState) => void) | null = null
    const cleanup = vi.fn()
    const storage = {
        addWorktree: vi.fn(async () => undefined),
        commitWorktree: vi.fn(async () => undefined),
        deleteLocalBranch: vi.fn(async () => undefined),
        discardWorktreeChanges: vi.fn(async () => undefined),
        integrateWorktree: vi.fn(async () => ({ status: 'completed' as const })),
        onWorktreesChanged: vi.fn((callback: (state: WorktreeState) => void) => {
            listener = callback
            return cleanup
        }),
        parkWorktree: vi.fn(async () => undefined),
        prepareWorktree: vi.fn(async () => undefined),
        pullWorktree: vi.fn(async () => undefined),
        pushWorktree: vi.fn(async () => undefined),
        rebaseWorktree: vi.fn(async () => ({ status: 'completed' as const })),
        refreshWorktrees: vi.fn(async () => undefined),
        removeWorktree: vi.fn(async () => undefined),
        selectWorktreeFolder: vi.fn(async () => 'C:\\new'),
    } as unknown as StorageService
    const emit = (
        stateProject: ProjectReference | null,
        records: WorktreeRecord[],
        error: string | null = null,
        primaryStatus: WorktreeRecord['status'] | null = null,
    ) => {
        if (!listener) throw new Error('Missing worktree subscription')
        listener({ error, primaryStatus, project: stateProject, records })
    }

    return { cleanup, emit, storage }
}

function initService(
    service: WorktreeService,
    storage: StorageService,
    projectSnapshot = snapshot(),
    flushPendingChanges: () => Promise<void> = vi.fn(async () => undefined),
    projectFolder = 'design',
) {
    const assignCardWorktree = vi.fn()
    const clearCardBranch = vi.fn()
    const unassignCardWorktree = vi.fn()
    const queueIntegratedActivity = vi.fn<() => Promise<void>>(async () => undefined)
    service.init({
        assignCardWorktree,
        cardSeparatorProvider: () => '-',
        clearCardBranch,
        flushPendingChanges,
        projectFolderProvider: () => projectFolder,
        projectProvider: () => project,
        queueIntegratedActivity,
        snapshotProvider: () => projectSnapshot,
        storageProvider: () => storage,
        unassignCardWorktree,
    })

    return { assignCardWorktree, clearCardBranch, queueIntegratedActivity, unassignCardWorktree }
}

describe('WorktreeService', () => {
    afterEach(() => {
        setActionBridgeOverride(null)
        vi.restoreAllMocks()
    })

    it('derives the same checkout after another registration is removed without rewriting the card', () => {
        const { emit, storage } = createStorage();
        const service = new WorktreeService();
        const assignedCard = card('design/F-1.md', 'Selected feature', 2);
        assignedCard.header.branch = second.branch;
        initService(service, storage, snapshot([assignedCard]));
        emit(project, [first, second]);
        expect(service.getAssignmentState(assignedCard.header)).toMatchObject({ error: null, index: 2, record: second });
        emit(project, [second]);
        expect(service.getAssignmentState(assignedCard.header)).toMatchObject({ error: null, index: 1, record: second });
        expect(assignedCard.header.worktree).toBe(2);
        expect(storage.prepareWorktree).not.toHaveBeenCalled();
    });

    it('does not substitute a healthy checkout at a removed assignment position', () => {
        const { emit, storage } = createStorage();
        const service = new WorktreeService();
        initService(service, storage);
        emit(project, [first]);
        const assignment = { branch: second.branch, worktree: 1 };
        expect(service.getAssignmentState(assignment)).toMatchObject({ error: expect.stringMatching(/unavailable/u), record: null });
    });

    it('sends the same branch for card operations after list renumbering without saving metadata', async () => {
        const { emit, storage } = createStorage();
        const service = new WorktreeService();
        const assignedCard = card('design/F-1.md', 'Selected feature', 2);
        const { assignCardWorktree } = initService(service, storage, snapshot([assignedCard]));
        emit(project, [first, second]);
        emit(project, [second]);
        await service.commitCardWorktree(assignedCard.path, 'Selected feature');
        await service.setCardWorktree(assignedCard.path, second.branch);
        expect(storage.commitWorktree).toHaveBeenCalledWith({ message: 'Selected feature', project, worktree: 1, worktreeBranch: second.branch });
        expect(storage.prepareWorktree).not.toHaveBeenCalled();
        expect(assignCardWorktree).not.toHaveBeenCalled();
        expect(assignedCard.header.worktree).toBe(2);
    });

    it('blocks an assignment with no stored branch and permits explicit clearing without touching Git', async () => {
        const { emit, storage } = createStorage();
        const service = new WorktreeService();
        const assignedCard = card('design/F-1.md', 'Legacy assignment', 1);
        assignedCard.header.branch = null;
        const { unassignCardWorktree } = initService(service, storage, snapshot([assignedCard]));
        emit(project, [first]);
        await expect(service.commitCardWorktree(assignedCard.path, 'Change')).rejects.toThrow(/no stored branch/u);
        expect(storage.commitWorktree).not.toHaveBeenCalled();
        await service.setCardWorktree(assignedCard.path, null);
        expect(storage.parkWorktree).not.toHaveBeenCalled();
        expect(unassignCardWorktree).toHaveBeenCalledWith(assignedCard.path);
    });

    it('keeps ownership bound to branch and card internal ID after list changes or card moves', () => {
        const { emit, storage } = createStorage();
        const service = new WorktreeService();
        const assignedCard = card('design/renamed.md', 'Assigned', 2);
        assignedCard.header.internalId = 'stable-card';
        initService(service, storage, snapshot([assignedCard]));
        emit(project, [second]);
        expect(service.isWorktreeAvailableForCard(second.branch!, 'stable-card')).toBe(true);
        expect(service.isWorktreeAvailableForCard(second.branch!, 'another-card')).toBe(false);
        expect(service.isWorktreeAvailableForCard(first.branch!, 'another-card')).toBe(true);
    });

    it('captures project branch selection and blocks a removed selection instead of using its old slot', async () => {
        const { emit, storage } = createStorage();
        const service = new WorktreeService();
        initService(service, storage);
        emit(project, [first, second]);
        service.setProjectActionWorktree(second.branch);
        emit(project, [second]);
        expect(service.getProjectActionWorktree()).toBe(1);
        await service.commitProjectWorktree('Selected project change');
        expect(storage.commitWorktree).toHaveBeenCalledWith({ message: 'Selected project change', project, worktree: 1, worktreeBranch: second.branch });
        emit(project, [first]);
        await expect(service.updateProjectWorktree()).rejects.toThrow(/unavailable/u);
        expect(storage.rebaseWorktree).not.toHaveBeenCalled();
    });

    it('preserves record identity and emits no events for equivalent pushed state', () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        initService(service, storage)
        emit(project, [first])
        const records = service.getRecords()
        const record = records[0]
        const changed = vi.fn()
        const recordChanged = vi.fn()
        const recordsChanged = vi.fn()
        const primaryStatusChanged = vi.fn()
        service.addEventListener('changed', changed)
        service.addEventListener('recordChanged', recordChanged)
        service.addEventListener('recordsChanged', recordsChanged)
        service.addEventListener('primaryStatusChanged', primaryStatusChanged)

        emit(project, [{ ...first, status: { ...first.status } }])

        expect(service.getRecords()).toBe(records)
        expect(service.getRecords()[0]).toBe(record)
        expect(changed).not.toHaveBeenCalled()
        expect(recordChanged).not.toHaveBeenCalled()
        expect(recordsChanged).not.toHaveBeenCalled()
        expect(primaryStatusChanged).not.toHaveBeenCalled()
    })

    it('replaces the old subscription when initialized again', () => {
        const firstStorage = createStorage()
        const secondStorage = createStorage()
        const service = new WorktreeService()
        initService(service, firstStorage.storage)

        initService(service, secondStorage.storage)

        expect(firstStorage.cleanup).toHaveBeenCalledOnce()
    })

    it('ignores state for a foreign project', () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        initService(service, storage)

        emit({ ...project, id: 'other' }, [first])

        expect(service.getRecords()).toEqual([])
    })

    it('stages additions and removals without changing live records or Git', async () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        initService(service, storage)
        emit(project, [first])
        service.startDraft()

        await service.selectDraftAddition()
        service.stageDraftRemoval(first.path, 'unregister')
        service.stageDraftRemoval(first.path, 'files')

        expect(service.getDraft()).toMatchObject({
            additions: ['C:\\new'],
            removals: [{ mode: 'unregister', path: first.path }],
        })
        expect(service.getRecords()).toEqual([first])
        expect(storage.addWorktree).not.toHaveBeenCalled()
        expect(storage.removeWorktree).not.toHaveBeenCalled()

        service.discardDraft()
        expect(service.getDraft()).toBeNull()
    })

    it('leaves draft unchanged when folder selection is cancelled', async () => {
        const { emit, storage } = createStorage()
        storage.selectWorktreeFolder = vi.fn(async () => null)
        const service = new WorktreeService()
        initService(service, storage)
        emit(project, [first])
        service.startDraft()

        await expect(service.selectDraftAddition()).resolves.toBeNull()

        expect(service.getDraft()).toMatchObject({ additions: [], records: [first], removals: [] })
    })

    it('rejects primary project folder as expected user input without changing draft', async () => {
        const { emit, storage } = createStorage()
        storage.selectWorktreeFolder = vi.fn(async () => 'c:/PROJECT/')
        const service = new WorktreeService()
        initService(service, storage)
        emit(project, [first])
        service.startDraft()

        await expect(service.selectDraftAddition()).rejects.toBeInstanceOf(PrimaryWorktreeSelectionError)

        expect(service.getDraft()).toMatchObject({ additions: [], selecting: false })
    })

    it('rejects existing and pending worktree paths', async () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        initService(service, storage)
        emit(project, [first])
        service.startDraft()

        storage.selectWorktreeFolder = vi.fn(async () => 'c:/FEATURE')
        await expect(service.selectDraftAddition()).rejects.toThrow('Folder is already a linked worktree')
        storage.selectWorktreeFolder = vi.fn(async () => 'C:\\new')
        await service.selectDraftAddition()
        storage.selectWorktreeFolder = vi.fn(async () => 'c:/NEW/')
        await expect(service.selectDraftAddition()).rejects.toThrow('Folder is already pending addition')
    })

    it('keeps assignment snapshot stable during Git status polling without assignment notifications', () => {
        const { emit, storage } = createStorage();
        const service = new WorktreeService();
        initService(service, storage);
        emit(project, [first]);
        const assignment = service.getAssignmentSnapshot();
        const assignmentChanged = vi.fn();
        const changed = vi.fn();
        const primaryStatusChanged = vi.fn();
        const recordsChanged = vi.fn();
        const statusChanged = vi.fn();
        service.addEventListener('assignmentChanged', assignmentChanged);
        service.addEventListener('changed', changed);
        service.addEventListener('primaryStatusChanged', primaryStatusChanged);
        service.addEventListener('recordsChanged', recordsChanged);
        service.addEventListener('recordChanged', statusChanged);

        emit(project, [{ ...first, status: { ...first.status, dirty: true, baseAhead: 2 } }]);

        expect(service.getAssignmentSnapshot()).toBe(assignment);
        expect(assignmentChanged).not.toHaveBeenCalled();
        expect(changed).not.toHaveBeenCalled();
        expect(primaryStatusChanged).not.toHaveBeenCalled();
        expect(recordsChanged).not.toHaveBeenCalled();
        expect(statusChanged).toHaveBeenCalledOnce();
        expect((statusChanged.mock.calls[0][0] as CustomEvent).detail.branch).toBe(first.branch);
        expect(service.getRecords()[0].status).toMatchObject({ dirty: true, baseAhead: 2 });
    });

    it('keeps unrelated records and list stable when one status changes', () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        initService(service, storage)
        emit(project, [first, second])
        const records = service.getRecords()
        const secondRecord = records[1]
        const recordChanged = vi.fn()
        const recordsChanged = vi.fn()
        service.addEventListener('recordChanged', recordChanged)
        service.addEventListener('recordsChanged', recordsChanged)

        emit(project, [{ ...first, status: { ...first.status, dirty: true } }, { ...second }])

        expect(service.getRecords()).toBe(records)
        expect(service.getRecords()[1]).toBe(secondRecord)
        expect(recordChanged).toHaveBeenCalledOnce()
        expect(recordsChanged).not.toHaveBeenCalled()
    })

    it('announces additions, removals, and reordering as membership changes', () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        initService(service, storage)
        const recordsChanged = vi.fn()
        const changed = vi.fn()
        const recordChanged = vi.fn()
        const primaryStatusChanged = vi.fn()
        service.addEventListener('changed', changed)
        service.addEventListener('recordChanged', recordChanged)
        service.addEventListener('recordsChanged', recordsChanged)
        service.addEventListener('primaryStatusChanged', primaryStatusChanged)

        emit(project, [first])
        emit(project, [first, second])
        emit(project, [second, first])
        emit(project, [second])

        expect(recordsChanged).toHaveBeenCalledTimes(4)
        expect(changed).not.toHaveBeenCalled()
        expect(recordChanged).not.toHaveBeenCalled()
        expect(primaryStatusChanged).not.toHaveBeenCalled()
        expect(service.getAssignmentState({ branch: second.branch, worktree: 2 })).toMatchObject({ index: 1, record: second })
    })

    it('announces primary status without replacing linked records', () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        initService(service, storage)
        emit(project, [first])
        const records = service.getRecords()
        const changed = vi.fn()
        const recordChanged = vi.fn()
        const recordsChanged = vi.fn()
        const primaryStatusChanged = vi.fn()
        service.addEventListener('changed', changed)
        service.addEventListener('recordChanged', recordChanged)
        service.addEventListener('recordsChanged', recordsChanged)
        service.addEventListener('primaryStatusChanged', primaryStatusChanged)

        emit(project, [{ ...first }], null, { ...first.status, dirty: true })

        expect(service.getRecords()).toBe(records)
        expect(changed).not.toHaveBeenCalled()
        expect(recordChanged).not.toHaveBeenCalled()
        expect(recordsChanged).not.toHaveBeenCalled()
        expect(primaryStatusChanged).toHaveBeenCalledOnce()
        expect(service.getPrimaryStatus()?.dirty).toBe(true)
    })

    it('announces actual assignment changes before a later configuration operation fails', async () => {
        const { emit, storage } = createStorage();
        const service = new WorktreeService();
        initService(service, storage);
        emit(project, [first, second]);
        service.startDraft();
        service.stageDraftRemoval(first.path);
        service.stageDraftRemoval(second.path);
        const assignments: string[] = [];
        const initialAssignment = service.getAssignmentSnapshot();
        service.addEventListener('assignmentChanged', () => assignments.push(service.getAssignmentSnapshot()));
        storage.removeWorktree = vi.fn(async (_project, path) => {
            if (path === second.path) throw new Error('second removal failed');
            emit(project, [second]);
        });

        await expect(service.applyDraft()).rejects.toThrow('second removal failed');

        expect(assignments.length).toBeGreaterThan(0);
        expect(assignments[0]).not.toBe(initialAssignment);
        expect(service.getAssignmentState({ branch: second.branch, worktree: 2 }).index).toBe(1);
        expect(service.getAssignmentState({ branch: first.branch, worktree: 1 }).error).not.toBeNull();
    });

    it('applies removals before additions and clears completed draft items', async () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        initService(service, storage)
        emit(project, [first])
        service.startDraft()
        service.stageDraftRemoval(first.path, 'files')
        await service.selectDraftAddition()

        await service.applyDraft()

        expect(storage.removeWorktree).toHaveBeenCalledWith(project, first.path, 'files')
        expect(storage.addWorktree).toHaveBeenCalledWith(project, 'C:\\new')
        expect(vi.mocked(storage.removeWorktree!).mock.invocationCallOrder[0])
            .toBeLessThan(vi.mocked(storage.addWorktree!).mock.invocationCallOrder[0])
        expect(service.getDraft()).toMatchObject({ additions: [], applying: false, removals: [] })
    })

    it('refreshes live records and retains unapplied items after partial failure', async () => {
        const { emit, storage } = createStorage()
        const failure = new Error('second removal failed')
        storage.removeWorktree = vi.fn()
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(failure)
        const service = new WorktreeService()
        initService(service, storage)
        emit(project, [first, second])
        service.startDraft()
        service.stageDraftRemoval(first.path)
        service.stageDraftRemoval(second.path, 'unregister')

        await expect(service.applyDraft()).rejects.toBe(failure)

        expect(storage.refreshWorktrees).toHaveBeenCalledWith(project)
        expect(storage.removeWorktree).toHaveBeenCalledWith(project, first.path, 'folder')
        expect(service.getDraft()).toMatchObject({
            applying: false,
            removals: [{ mode: 'unregister', path: second.path }],
        })
    })

    it('prepares an available worktree before assigning it', async () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        const activeCard = card('design/F-1.md', 'Prepare This Card!', null)
        const { assignCardWorktree } = initService(service, storage, snapshot([activeCard]))
        emit(project, [first])

        await service.setCardWorktree(activeCard.path, first.branch)

        expect(storage.prepareWorktree).toHaveBeenCalledWith({ branchName: 'design-f-1-md-prepare-this-card', project, worktree: 1, worktreeBranch: first.branch })
        expect(assignCardWorktree).toHaveBeenCalledWith(activeCard.path, 1, 'design-f-1-md-prepare-this-card')
    })

    it('reserves a worktree while preparation is pending', async () => {
        const pendingPreparation = createDeferred<void>()
        const { emit, storage } = createStorage()
        storage.prepareWorktree = vi.fn(() => pendingPreparation.promise)
        const service = new WorktreeService()
        const firstCard = card('design/F-1.md', 'First', null)
        const secondCard = card('design/F-2.md', 'Second', null)
        const { assignCardWorktree } = initService(service, storage, snapshot([firstCard, secondCard]))
        emit(project, [first])

        const firstAssignment = service.setCardWorktree(firstCard.path, first.branch)
        expect(service.isWorktreeAvailableForCard(first.branch!, secondCard.header.internalId!)).toBe(false)
        pendingPreparation.resolve()
        await firstAssignment

        expect(assignCardWorktree).toHaveBeenCalledWith(firstCard.path, 1, 'design-f-1-md-first')
    })

    it('scopes pending assignment state and notifications by card internal ID', async () => {
        const pendingPreparation = createDeferred<void>()
        const { emit, storage } = createStorage()
        storage.prepareWorktree = vi.fn(() => pendingPreparation.promise)
        const service = new WorktreeService()
        const firstCard = card('design/F-1.md', 'First', null)
        const secondCard = card('design/F-2.md', 'Second', null)
        firstCard.header.internalId = 'card-1'
        secondCard.header.internalId = 'card-2'
        initService(service, storage, snapshot([firstCard, secondCard]))
        emit(project, [first])
        const firstNotifications = vi.fn()
        const secondNotifications = vi.fn()
        service.addEventListener(cardWorktreeOperationEventType('card-1'), firstNotifications)
        service.addEventListener(cardWorktreeOperationEventType('card-2'), secondNotifications)

        const assignment = service.setCardWorktree(firstCard.path, first.branch)
        expect(service.isPreparingCard('card-1')).toBe(true)
        expect(service.isPreparingCard('card-2')).toBe(false)
        expect(service.isAssigningCard('card-1')).toBe(true);
        expect(service.isAssigningCard('card-2')).toBe(false);
        expect(firstNotifications).toHaveBeenCalledOnce()
        expect(secondNotifications).not.toHaveBeenCalled()
        pendingPreparation.resolve()
        await assignment

        expect(service.isAssigningCard('card-1')).toBe(false);
        expect(service.isPreparingCard('card-1')).toBe(false)
        expect(firstNotifications).toHaveBeenCalledTimes(2)
        expect(secondNotifications).not.toHaveBeenCalled()
    })

    it('publishes a card-scoped committing phase and clears it after failure', async () => {
        const pendingCommit = createDeferred<void>()
        const { emit, storage } = createStorage()
        storage.commitWorktree = vi.fn(() => pendingCommit.promise)
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        const cardInternalId = assignedCard.header.internalId!
        initService(service, storage, snapshot([assignedCard]))
        emit(project, [first])
        const firstNotifications = vi.fn()
        const secondNotifications = vi.fn()
        service.addEventListener(cardWorktreeOperationEventType(cardInternalId), firstNotifications)
        service.addEventListener(cardWorktreeOperationEventType('card-2'), secondNotifications)

        const commit = service.commitCardWorktree(assignedCard.path, 'Commit card')
        expect(service.getCardOperationPhase(cardInternalId)).toBe('committing')
        expect(service.isAssigningCard(cardInternalId)).toBe(false);
        expect(service.getCardOperationPhase('card-2')).toBeNull()
        expect(firstNotifications).toHaveBeenCalledOnce()
        expect(secondNotifications).not.toHaveBeenCalled()

        const failure = new Error('commit failed')
        pendingCommit.reject(failure)
        await expect(commit).rejects.toBe(failure)
        expect(service.getCardOperationPhase(cardInternalId)).toBeNull()
        expect(firstNotifications).toHaveBeenCalledTimes(2)
        expect(secondNotifications).not.toHaveBeenCalled()
    })

    it('publishes saving, integrating, and finalizing phases for card integration', async () => {
        const pendingFlush = createDeferred<void>()
        const pendingIntegration = createDeferred<{ activityPath: string; status: 'completed' }>()
        const pendingActivity = createDeferred<void>()
        const { emit, storage } = createStorage()
        storage.integrateWorktree = vi.fn(() => pendingIntegration.promise)
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        const cardInternalId = assignedCard.header.internalId!
        const flushPendingChanges = vi.fn(() => pendingFlush.promise)
        const { queueIntegratedActivity } = initService(service, storage, snapshot([assignedCard]), flushPendingChanges)
        queueIntegratedActivity.mockImplementation(() => pendingActivity.promise)
        emit(project, [first])
        const notifications = vi.fn()
        service.addEventListener(cardWorktreeOperationEventType(cardInternalId), notifications)

        const integration = service.integrateCardWorktree(assignedCard.path, false)
        expect(service.getCardOperationPhase(cardInternalId)).toBe('savingProjectChanges')
        expect(notifications).toHaveBeenCalledOnce()

        pendingFlush.resolve()
        await vi.waitFor(() => expect(service.getCardOperationPhase(cardInternalId)).toBe('integrating'))
        expect(notifications).toHaveBeenCalledTimes(2)

        pendingIntegration.resolve({ activityPath: 'design/activity/card__card-1.json', status: 'completed' })
        await vi.waitFor(() => expect(service.getCardOperationPhase(cardInternalId)).toBe('finalizing'))
        expect(notifications).toHaveBeenCalledTimes(3)

        pendingActivity.resolve()
        await integration
        expect(service.getCardOperationPhase(cardInternalId)).toBeNull()
        expect(notifications).toHaveBeenCalledTimes(4)
    })

    it('keeps update pending through save flush and clears scoped state after failure', async () => {
        const pendingFlush = createDeferred<void>()
        const { emit, storage } = createStorage()
        const failure = new Error('save failed')
        const flushPendingChanges = vi.fn(() => pendingFlush.promise)
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        assignedCard.header.internalId = 'card-1'
        initService(service, storage, snapshot([assignedCard]), flushPendingChanges)
        emit(project, [first])
        const notifications = vi.fn()
        service.addEventListener(cardWorktreeOperationEventType('card-1'), notifications)

        const update = service.updateCardWorktree(assignedCard.path)
        expect(service.isPreparingCard('card-1')).toBe(true)
        expect(storage.rebaseWorktree).not.toHaveBeenCalled()
        pendingFlush.reject(failure)
        await expect(update).rejects.toBe(failure)

        expect(service.isPreparingCard('card-1')).toBe(false)
        expect(notifications).toHaveBeenCalledTimes(2)
        expect(storage.rebaseWorktree).not.toHaveBeenCalled()
    })

    it('keeps the card assigned when backend parking rejects newly dirty state', async () => {
        const { emit, storage } = createStorage()
        storage.parkWorktree = vi.fn(async () => {
            emit(project, [{ ...first, status: { ...first.status, dirty: true } }])
            throw new Error('Linked worktree has uncommitted changes')
        })
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        const { assignCardWorktree } = initService(service, storage, snapshot([assignedCard]))
        emit(project, [first])

        await expect(service.setCardWorktree(assignedCard.path, null)).rejects.toThrow('uncommitted changes')

        expect(assignCardWorktree).not.toHaveBeenCalled()
        expect(service.getRecords()[0].status.dirty).toBe(true)
    })

    it('commits worktree changes without combining later lifecycle operations', async () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        const { assignCardWorktree } = initService(service, storage, snapshot([assignedCard]))
        emit(project, [first])

        await service.commitCardWorktree(assignedCard.path, 'F-1: Assigned')

        expect(storage.commitWorktree).toHaveBeenCalledWith({ message: 'F-1: Assigned', project, worktree: 1, worktreeBranch: first.branch })
        expect(storage.pushWorktree).not.toHaveBeenCalled()
        expect(storage.parkWorktree).not.toHaveBeenCalled()
        expect(assignCardWorktree).not.toHaveBeenCalled()
    })

    it('uses one outgoing-status rule for integration availability and worktree diff loading', async () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        initService(service, storage, snapshot([assignedCard]))
        const manifest = { files: [], repositoryRoot: first.path, revision: 'worktree-1' }
        const fileResult = { file: { newValue: 'b', oldValue: 'a', path: 'app/a.ts' }, patch: '', repositoryRoot: first.path }
        const listWorktreeChanges = vi.fn(async () => manifest)
        const generateWorktreeFileDiff = vi.fn(async () => fileResult)
        setActionBridgeOverride({ generateWorktreeFileDiff, listWorktreeChanges } as unknown as ElectronActionBridge)

        emit(project, [first])
        expect(service.canIntegrateCardWorktree(assignedCard.path)).toBe(false)
        await expect(service.listCardWorktreeChanges(assignedCard.path)).rejects.toThrow('no changes to integrate')

        emit(project, [{ ...first, status: { ...first.status, dirty: true } }])
        expect(service.canIntegrateCardWorktree(assignedCard.path)).toBe(true)
        await expect(service.listCardWorktreeChanges(assignedCard.path)).resolves.toEqual(manifest)
        await expect(service.loadCardWorktreeFileDiff(assignedCard.path, 'app/a.ts')).resolves.toEqual(fileResult)
        expect(listWorktreeChanges).toHaveBeenCalledWith({ worktree: 1, worktreeBranch: first.branch })
        expect(generateWorktreeFileDiff).toHaveBeenCalledWith({ path: 'app/a.ts', worktree: 1, worktreeBranch: first.branch })

        emit(project, [{ ...first, status: { ...first.status, baseAhead: 1, dirty: false } }])
        expect(service.canIntegrateCardWorktree(assignedCard.path)).toBe(true)
    })

    it('flushes project changes before updating a card worktree', async () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        const flushPendingChanges = vi.fn(async () => undefined)
        initService(service, storage, snapshot([assignedCard]), flushPendingChanges)
        emit(project, [first])

        await service.updateCardWorktree(assignedCard.path)

        expect(flushPendingChanges.mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(storage.rebaseWorktree!).mock.invocationCallOrder[0],
        )
    })

    it('flushes project changes before integrating a card worktree', async () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        const assignedCard = card('design/feature_descriptions/F-1.md', 'Assigned', 1)
        const flushPendingChanges = vi.fn(async () => undefined)
        const projectSnapshot = { ...snapshot([assignedCard]), workingFolder: 'design/feature_descriptions' }
        initService(service, storage, projectSnapshot, flushPendingChanges)
        emit(project, [first])

        await service.integrateCardWorktree(assignedCard.path, false)

        expect(flushPendingChanges.mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(storage.integrateWorktree!).mock.invocationCallOrder[0],
        )
        expect(storage.integrateWorktree).toHaveBeenCalledWith({
            branchName: assignedCard.header.branch,
            cardInternalId: assignedCard.header.internalId,
            deleteBranch: false,
            project,
            projectFolder: 'design',
            worktree: 1,
            worktreeBranch: assignedCard.header.branch,
        })
    })

    it('informs once and retains the card assignment and branch when integration has no changes', async () => {
        const info = vi.spyOn(dialogService, 'info')
        const { emit, storage } = createStorage()
        storage.integrateWorktree = vi.fn(async () => ({ status: 'noChanges' as const }))
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        const { clearCardBranch, queueIntegratedActivity, unassignCardWorktree } = initService(service, storage, snapshot([assignedCard]))
        emit(project, [first])

        await expect(service.integrateCardWorktree(assignedCard.path, true)).resolves.toEqual({ status: 'noChanges' })
        expect(info).toHaveBeenCalledExactlyOnceWith('There are no changes to integrate.')
        expect(queueIntegratedActivity).not.toHaveBeenCalled()
        expect(unassignCardWorktree).not.toHaveBeenCalled()
        expect(clearCardBranch).not.toHaveBeenCalled()
    })

    it('informs once when project integration has no changes', async () => {
        const info = vi.spyOn(dialogService, 'info')
        const { emit, storage } = createStorage()
        storage.integrateWorktree = vi.fn(async () => ({ status: 'noChanges' as const }))
        const service = new WorktreeService()
        initService(service, storage)
        emit(project, [first])
        service.setProjectActionWorktree(first.branch)

        await expect(service.integrateProjectWorktree()).resolves.toEqual({ status: 'noChanges' })
        expect(info).toHaveBeenCalledExactlyOnceWith('There are no changes to integrate.')
    })

    it('asks desktop to clean branch, then clears renderer assignment after successful integration', async () => {
        const { emit, storage } = createStorage()
        storage.integrateWorktree = vi.fn(async () => ({ activityPath: 'design/activity/card__card-1.json', status: 'completed' as const }))
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        const { clearCardBranch, queueIntegratedActivity, unassignCardWorktree } = initService(service, storage, snapshot([assignedCard]))
        emit(project, [first])

        await service.integrateCardWorktree(assignedCard.path, true)

        expect(storage.integrateWorktree).toHaveBeenCalledWith({
            branchName: assignedCard.header.branch,
            cardInternalId: assignedCard.header.internalId,
            deleteBranch: true,
            project,
            projectFolder: 'design',
            worktree: 1,
            worktreeBranch: assignedCard.header.branch,
        })
        expect(storage.parkWorktree).not.toHaveBeenCalled()
        expect(storage.deleteLocalBranch).not.toHaveBeenCalled()
        expect(queueIntegratedActivity).toHaveBeenCalledWith('design/activity/card__card-1.json')
        expect(queueIntegratedActivity.mock.invocationCallOrder[0]).toBeLessThan(unassignCardWorktree.mock.invocationCallOrder[0])
        expect(unassignCardWorktree).toHaveBeenCalledWith(assignedCard.path)
        expect(clearCardBranch).toHaveBeenCalledWith(assignedCard.path)
    })

    it('keeps card assignment when integration activity cannot enter normal save', async () => {
        const { emit, storage } = createStorage()
        storage.integrateWorktree = vi.fn(async () => ({ activityPath: 'design/activity/card__card-1.json', status: 'completed' as const }))
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        const { clearCardBranch, queueIntegratedActivity, unassignCardWorktree } = initService(service, storage, snapshot([assignedCard]))
        queueIntegratedActivity.mockRejectedValueOnce(new Error('activity load failed'))
        emit(project, [first])

        await expect(service.integrateCardWorktree(assignedCard.path, true)).rejects.toThrow('activity load failed')

        expect(unassignCardWorktree).not.toHaveBeenCalled()
        expect(clearCardBranch).not.toHaveBeenCalled()
    })

    it('retains branch identity while desktop integration is paused for conflicts', async () => {
        const { emit, storage } = createStorage()
        storage.integrateWorktree = vi.fn(async () => ({
            session: {
                branch: 'feature',
                conflictedPaths: ['src/file.ts'], externalResolverConfigured: false, id: 'session-1',
                operation: 'integrate' as const, phase: 'rebase' as const, repositoryRoot: 'C:/feature', worktree: 1,
            },
            status: 'conflict' as const,
        }))
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        const { clearCardBranch, unassignCardWorktree } = initService(service, storage, snapshot([assignedCard]))
        emit(project, [first])

        await expect(service.integrateCardWorktree(assignedCard.path, true)).resolves.toMatchObject({ status: 'conflict' })

        expect(unassignCardWorktree).not.toHaveBeenCalled()
        expect(clearCardBranch).not.toHaveBeenCalled()
        expect(assignedCard.header.branch).toBe(first.branch)
    })

    it('reviews dirty primary changes and retries integration until it completes', async () => {
        const { emit, storage } = createStorage()
        storage.integrateWorktree = vi.fn()
            .mockResolvedValueOnce(dirtyPrimary)
            .mockResolvedValueOnce({ activityPath: 'design/activity/card__card-1.json', status: 'completed' as const })
        const review = vi.spyOn(primaryChangesService, 'review').mockResolvedValue(true)
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        const { queueIntegratedActivity, unassignCardWorktree } = initService(service, storage, snapshot([assignedCard]))
        emit(project, [first])

        await expect(service.integrateCardWorktree(assignedCard.path, true)).resolves.toMatchObject({ status: 'completed' })

        expect(review).toHaveBeenCalledWith(project, dirtyPrimary.changes)
        expect(storage.integrateWorktree).toHaveBeenCalledTimes(2)
        expect(queueIntegratedActivity).toHaveBeenCalledWith('design/activity/card__card-1.json')
        expect(unassignCardWorktree).toHaveBeenCalledWith(assignedCard.path)
    })

    it('returns cancelled without activity or unassignment when the review is cancelled', async () => {
        const { emit, storage } = createStorage()
        storage.integrateWorktree = vi.fn(async () => dirtyPrimary)
        vi.spyOn(primaryChangesService, 'review').mockResolvedValue(false)
        const service = new WorktreeService()
        const assignedCard = card('design/F-1.md', 'Assigned', 1)
        const { clearCardBranch, queueIntegratedActivity, unassignCardWorktree } = initService(service, storage, snapshot([assignedCard]))
        emit(project, [first])

        await expect(service.integrateCardWorktree(assignedCard.path, true)).resolves.toEqual({ status: 'cancelled' })

        expect(storage.integrateWorktree).toHaveBeenCalledOnce()
        expect(queueIntegratedActivity).not.toHaveBeenCalled()
        expect(unassignCardWorktree).not.toHaveBeenCalled()
        expect(clearCardBranch).not.toHaveBeenCalled()
    })

    it('stops with an error when the primary worktree stays dirty after every review round', async () => {
        const { emit, storage } = createStorage()
        storage.integrateWorktree = vi.fn(async () => dirtyPrimary)
        const review = vi.spyOn(primaryChangesService, 'review').mockResolvedValue(true)
        const service = new WorktreeService()
        initService(service, storage)
        emit(project, [first])
        service.setProjectActionWorktree(first.branch)

        await expect(service.integrateProjectWorktree()).rejects.toThrow('Primary worktree still has uncommitted changes after review')

        expect(review).toHaveBeenCalledTimes(3)
        expect(storage.integrateWorktree).toHaveBeenCalledTimes(4)
    })

    it('reserves a worktree for a pending sequence by branch and a running sequence by checkout path', () => {
        const { emit, storage } = createStorage();
        const service = new WorktreeService();
        initService(service, storage);
        const runningCheckout = { ...second, branch: 'md2/sequence/sequence-1' };
        emit(project, [first, runningCheckout]);

        service.setSequenceReservations([
            { checkoutPath: null, worktreeBranch: first.branch! },
            { checkoutPath: 'c:/SECOND/', worktreeBranch: second.branch! },
        ]);

        expect(service.isWorktreeReservedBySequence(first)).toBe(true);
        expect(service.isWorktreeReservedBySequence(runningCheckout)).toBe(true);
        service.setSequenceReservations([]);
        expect(service.isWorktreeReservedBySequence(first)).toBe(false);
        expect(service.isWorktreeReservedBySequence(runningCheckout)).toBe(false);
    });

    it('announces sequence reservations only when they change', () => {
        const service = new WorktreeService();
        const assignmentChanged = vi.fn();
        service.addEventListener('assignmentChanged', assignmentChanged);
        const reservation = { checkoutPath: null, worktreeBranch: first.branch! };

        service.setSequenceReservations([reservation]);
        service.setSequenceReservations([{ ...reservation }]);

        expect(assignmentChanged).toHaveBeenCalledOnce();
    });

    it('rejects assigning a sequence-reserved worktree to a card without a desktop call', async () => {
        const { emit, storage } = createStorage();
        const service = new WorktreeService();
        const activeCard = card('design/F-1.md', 'Card', null);
        const { assignCardWorktree } = initService(service, storage, snapshot([activeCard]));
        emit(project, [first]);
        service.setSequenceReservations([{ checkoutPath: null, worktreeBranch: first.branch! }]);

        await expect(service.setCardWorktree(activeCard.path, first.branch)).rejects.toThrow(`Worktree branch ${first.branch} is assigned to a sequence`);

        expect(storage.prepareWorktree).not.toHaveBeenCalled();
        expect(assignCardWorktree).not.toHaveBeenCalled();
    });

    it('marks card-assigned and sequence-reserved worktrees unavailable for a new sequence', () => {
        const { emit, storage } = createStorage();
        const service = new WorktreeService();
        const third = { ...second, branch: 'third', path: 'C:\\third' };
        initService(service, storage, snapshot([card('design/F-1.md', 'Assigned', 1)]));
        emit(project, [first, second, third]);
        service.setSequenceReservations([{ checkoutPath: null, worktreeBranch: second.branch! }]);

        expect(service.isWorktreeAvailableForSequence(first)).toBe(false);
        expect(service.isWorktreeAvailableForSequence(second)).toBe(false);
        expect(service.isWorktreeAvailableForSequence(third)).toBe(true);
    });

    it('integrates a project worktree without card tracking fields', async () => {
        const { emit, storage } = createStorage()
        const service = new WorktreeService()
        initService(service, storage)
        emit(project, [first])
        service.setProjectActionWorktree(first.branch)

        await service.integrateProjectWorktree()

        expect(storage.integrateWorktree).toHaveBeenCalledWith({ project, worktree: 1, worktreeBranch: first.branch })
    })
})
