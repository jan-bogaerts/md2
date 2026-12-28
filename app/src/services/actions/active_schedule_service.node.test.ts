import { describe, expect, it, vi } from 'vitest'
import type { ActionService } from './action_service'
import type { ActionSchedule, AnySchedule, SequenceSchedule } from '../../data/action_schedule_types'
import { setActionBridgeOverride, type ElectronActionBridge } from '../../data/electron_action_bridge'
import type { DataService } from '../data/data_service'
import { DEFAULT_PROJECT_CONFIG, type Card, type ProjectSnapshot } from '../../data/data_types'
import type { ClaudeRateLimitService } from '../agents/claude_rate_limit_service'
import type { CodexRateLimitService } from '../agents/codex_rate_limit_service'
import { configService } from '../config/config_service'
import { dataService } from '../data/data_service'
import { remoteConnectionService } from '../data/remote_connection_service';
import { worktreeService } from '../project/worktree_service'
import { ActiveScheduleService } from './active_schedule_service'
import { DEFAULT_AGENT_ACCOUNTS } from '../../data/agent_accounts'
import { createClaudeAccountUsageProvider } from '../agents/claude_account_usage_provider'
import { createCodexAccountUsageProvider } from '../agents/codex_account_usage_provider'

function schedule(): ActionSchedule {
    return {
        actionId: 'implement',
        context: { cardInternalId: 'card-1', kind: 'card' },
        createdAt: '2026-09-18T10:00:00.000Z',
        id: 'schedule-1',
        kind: 'action',
        status: 'pending',
        trigger: { timestamp: '2026-09-19T10:00:00.000Z', type: 'at' },
    }
}

function sequenceSchedule(): SequenceSchedule {
    return {
        actionCompleted: false, actionId: 'implement', cardInternalIds: ['card-1', 'card-2'],
        currentIndex: 0, currentRunId: 'run-1', failure: null, id: 'sequence-1', kind: 'sequence',
        readyState: 'ready', readyStateMet: false, status: 'running', worktreeBranch: 'parking',
        createdAt: '2026-09-18T10:00:00.000Z', trigger: { type: 'now' },
        branchProgress: {
            baseCommit: 'base', checkoutPath: 'C:/checkout', childBranch: 'child-1', childBranches: ['child-1'],
            childCommits: {}, expectedBranch: 'child-1', integrationCommit: null, phase: 'running',
            runId: 'run-1', sequenceBranch: 'sequence', sourceCommit: null, sourceTree: null, targetCommit: 'base',
        },
    }
}

function pendingSequenceSchedule(id: string): SequenceSchedule {
    return {
        actionCompleted: false, actionId: 'implement', cardInternalIds: ['card-1'],
        currentIndex: 0, currentRunId: null, failure: null, id, kind: 'sequence',
        readyState: 'ready', readyStateMet: false, status: 'pending',
        createdAt: '2026-09-18T10:00:00.000Z', trigger: { type: 'now' },
    }
}

function createHarness() {
    const actionEvents = new EventTarget()
    const dataEvents = new EventTarget()
    const claudeEvents = new EventTarget()
    const codexEvents = new EventTarget()
    const bridge = {
        deleteSchedule: vi.fn(async () => []),
        listActiveSchedules: vi.fn(async (): Promise<AnySchedule[]> => [schedule()]),
    }
    let project = { branch: 'main', id: 'project', rootPath: 'C:/project' }
    let cards = [{ header: { id: 'F-1', internalId: 'card-1', title: 'First' }, path: 'design/F-1.md' } as Card]
    const rateLimitState = { receivedAt: null, snapshot: null, stale: false }
    const actionService = Object.assign(actionEvents, { getActions: () => [] }) as unknown as ActionService
    const claudeRateLimits = Object.assign(
        claudeEvents,
        { getState: vi.fn(() => rateLimitState), requestSnapshot: vi.fn() },
    ) as unknown as ClaudeRateLimitService
    const codexRateLimits = Object.assign(
        codexEvents,
        { getState: vi.fn(() => rateLimitState), requestSnapshot: vi.fn() },
    ) as unknown as CodexRateLimitService
    const selectionEvents = new EventTarget()
    const selectedAccountIds = { claude: 'claude-initial', codex: 'codex-initial' }
    const serviceData = Object.assign(
        dataEvents,
        {
            getState: () => ({
                project,
                runningAgents: [],
                snapshot: { activeCards: cards, backgroundCards: [] } as unknown as ProjectSnapshot,
            }),
        },
    ) as unknown as DataService
    const service = new ActiveScheduleService({
        actionService,
        accountUsageProviders: [
            createClaudeAccountUsageProvider(claudeRateLimits),
            createCodexAccountUsageProvider(codexRateLimits),
        ],
        dataService: serviceData,
        getActionsFolder: () => 'design/actions',
        getBridge: () => bridge as never,
        getAgentAccounts: () => [
            ...DEFAULT_AGENT_ACCOUNTS,
            { agent: 'codex', configDirectory: 'C:/accounts/other', id: 'other-account', kind: 'directory', name: 'Other' },
        ],
        getDefaultAccountId: (agent) => selectedAccountIds[agent as keyof typeof selectedAccountIds],
        getProject: () => project,
        selectionEvents,
    })

    return {
        bridge,
        claudeRateLimits,
        codexEvents,
        codexRateLimits,
        dataEvents,
        selectedAccountIds,
        selectionEvents,
        service,
        setCards: (nextCards: Card[]) => { cards = nextCards },
        setProject: (nextProject: typeof project) => { project = nextProject },
    }
}

describe('ActiveScheduleService', () => {
    it('restores pending prompts on reconnect and notifies only the changed conversation', async () => {
        const { bridge, service } = createHarness();
        const first = { ...schedule(), conversationId: 'first', prompt: 'Continue' };
        const second = { ...first, id: 'schedule-2', conversationId: 'second' };
        const changed = vi.fn();
        const connection = vi.spyOn(remoteConnectionService, 'getSnapshot').mockReturnValue({endpoint: 'remote', errorMessage: null, status: 'ready'});
        service.start();
        try {
            await vi.waitFor(() => expect(service.getSnapshot().loading).toBe(false));
            service.subscribeConversation('first', changed);
            bridge.listActiveSchedules.mockResolvedValue([first, second]);
            remoteConnectionService.dispatchEvent(new Event('changed'));
            await vi.waitFor(() => expect(service.getPendingPrompts('first')).toEqual([{ content: 'Continue', id: first.id }]));
            const prompts = service.getPendingPrompts('first');
            service.applySchedule({ ...second, status: 'failed' });
            expect(service.getPendingPrompts('second')).toEqual([]);
            expect(service.getPendingPrompts('first')).toBe(prompts);
            expect(changed).toHaveBeenCalledOnce();
            bridge.listActiveSchedules.mockRejectedValueOnce(new Error('Offline'));
            await service.deleteSchedule(first.id);
            expect(service.getPendingPrompts('first')).toEqual([]);
            expect(changed).toHaveBeenCalledTimes(2);
        } finally {
            service.stop();
            connection.mockRestore();
        }
    });

    it('reports only the current running sequence card and clears it when the sequence ends', async () => {
        const { bridge, service } = createHarness()
        const firstCardChanged = vi.fn()
        const secondCardChanged = vi.fn()
        service.subscribeSequenceCard('card-1', firstCardChanged)
        service.subscribeSequenceCard('card-2', secondCardChanged)
        bridge.listActiveSchedules.mockResolvedValueOnce([sequenceSchedule()])
        service.start()
        await vi.waitFor(() => expect(service.getSequenceWorktreeForCard('card-1')).toEqual({ checkoutPath: 'C:/checkout', expectedBranch: 'child-1' }))
        expect(service.getSequenceWorktreeForCard('card-2')).toBeNull()
        expect(firstCardChanged).toHaveBeenCalledTimes(1)

        bridge.listActiveSchedules.mockResolvedValueOnce([sequenceSchedule()])
        await service.refresh()
        expect(firstCardChanged).toHaveBeenCalledTimes(1)

        const next = sequenceSchedule()
        const nextCard = { ...next, currentIndex: 1, branchProgress: { ...next.branchProgress!, expectedBranch: 'child-2' } }
        bridge.listActiveSchedules.mockResolvedValueOnce([nextCard])
        await service.refresh()
        expect(service.getSequenceWorktreeForCard('card-1')).toBeNull()
        expect(service.getSequenceWorktreeForCard('card-2')).toEqual({ checkoutPath: 'C:/checkout', expectedBranch: 'child-2' })
        expect(firstCardChanged).toHaveBeenCalledTimes(2)
        expect(secondCardChanged).toHaveBeenCalledTimes(1)

        bridge.listActiveSchedules.mockResolvedValueOnce([])
        await service.refresh()
        expect(service.getSequenceWorktreeForCard('card-2')).toBeNull()
        expect(secondCardChanged).toHaveBeenCalledTimes(2)
        service.stop()
    })

    it('reserves worktrees for pending and running sequences only and clears them on stop', async () => {
        const { bridge, service } = createHarness()
        const setSequenceReservations = vi.spyOn(worktreeService, 'setSequenceReservations')
        const running = sequenceSchedule()
        const pending: SequenceSchedule = { ...pendingSequenceSchedule('sequence-2'), worktreeBranch: 'pending-branch' }
        const completed: SequenceSchedule = { ...sequenceSchedule(), id: 'sequence-3', status: 'completed', worktreeBranch: 'done' }
        const unassigned = pendingSequenceSchedule('sequence-4')
        bridge.listActiveSchedules.mockResolvedValueOnce([running, pending, completed, unassigned])
        service.start()

        await vi.waitFor(() => expect(setSequenceReservations).toHaveBeenLastCalledWith([
            { checkoutPath: 'C:/checkout', worktreeBranch: 'parking' },
            { checkoutPath: null, worktreeBranch: 'pending-branch' },
        ]))
        service.stop()

        expect(setSequenceReservations).toHaveBeenLastCalledWith([])
        setSequenceReservations.mockRestore()
    })

    it('loads backend-filtered schedules when project becomes active', async () => {
        const { bridge, service } = createHarness()
        service.start()

        await vi.waitFor(() => expect(service.getSnapshot().loading).toBe(false))

        expect(bridge.listActiveSchedules).toHaveBeenCalledOnce()
        expect(service.getSnapshot().items.map(({ schedule: item }) => item.id)).toEqual(['schedule-1'])
        service.stop()
    })

    it('reloads through backend API when schedule file changes', async () => {
        const { bridge, dataEvents, service } = createHarness()
        service.start()
        await vi.waitFor(() => expect(bridge.listActiveSchedules).toHaveBeenCalledOnce())

        dataEvents.dispatchEvent(new CustomEvent('repositoryChanged', {detail: { changeKind: 'changed', path: 'design/actions/.md2-schedules.json' }}))
        await vi.waitFor(() => expect(bridge.listActiveSchedules).toHaveBeenCalledTimes(2))

        service.stop()
    })

    it('reloads sequence progress when the resolved schedule file changes', async () => {
        const firstCard = sequenceSchedule()
        const secondCard = {
            ...firstCard,
            branchProgress: { ...firstCard.branchProgress!, expectedBranch: 'child-2' },
            currentIndex: 1,
        }
        const bridge = {
            deleteSchedule: vi.fn(async () => []),
            listActiveSchedules: vi.fn()
                .mockResolvedValueOnce([firstCard])
                .mockResolvedValueOnce([secondCard]),
        }
        const project = { branch: 'main', id: 'project', rootPath: 'C:/project' }
        const cards = [
            { header: { id: 'F-1', internalId: 'card-1', title: 'First' }, path: 'design/F-1.md' } as Card,
            { header: { id: 'F-2', internalId: 'card-2', title: 'Second' }, path: 'design/F-2.md' } as Card,
        ]
        vi.spyOn(configService, 'getProjectConfig').mockReturnValue({
            ...DEFAULT_PROJECT_CONFIG,
            actionsFolder: 'actions',
            projectFolder: 'design',
        })
        vi.spyOn(dataService, 'getState').mockReturnValue({
            project,
            runningAgents: [],
            snapshot: { activeCards: cards, backgroundCards: [] } as unknown as ProjectSnapshot,
        })
        setActionBridgeOverride(bridge as unknown as ElectronActionBridge)
        const service = new ActiveScheduleService()

        try {
            service.start()
            await vi.waitFor(() => expect(service.getSequenceWorktreeForCard('card-1')).toEqual({ checkoutPath: 'C:/checkout', expectedBranch: 'child-1' }))

            dataService.dispatchEvent(new CustomEvent('repositoryChanged', {detail: { changeKind: 'changed', path: 'design/actions/.md2-schedules.json' }}))

            await vi.waitFor(() => expect(bridge.listActiveSchedules).toHaveBeenCalledTimes(2))
            expect(service.getSequenceWorktreeForCard('card-1')).toBeNull()
            expect(service.getSequenceWorktreeForCard('card-2')).toEqual({ checkoutPath: 'C:/checkout', expectedBranch: 'child-2' })
            expect(service.getSnapshot().items[0].schedule).toMatchObject({ currentIndex: 1 })
        } finally {
            service.stop()
            setActionBridgeOverride(null)
            vi.restoreAllMocks()
        }
    })

    it('asks backend to delete once and reloads canonical active list', async () => {
        const { bridge, service } = createHarness()
        bridge.listActiveSchedules.mockResolvedValueOnce([schedule()]).mockResolvedValueOnce([])
        service.start()
        await vi.waitFor(() => expect(service.getSnapshot().items).toHaveLength(1))

        const firstDelete = service.deleteSchedule('schedule-1')
        const repeatedDelete = service.deleteSchedule('schedule-1')
        await Promise.all([firstDelete, repeatedDelete])

        expect(bridge.deleteSchedule).toHaveBeenCalledOnce()
        expect(bridge.listActiveSchedules).toHaveBeenCalledTimes(2)
        expect(service.getSnapshot().items).toEqual([])
        expect(service.getSnapshot().deletingScheduleIds).toEqual([])
        service.stop()
    })

    it('keeps schedule visible and reports backend deletion failure', async () => {
        const { bridge, service } = createHarness()
        service.start()
        await vi.waitFor(() => expect(service.getSnapshot().items).toHaveLength(1))
        bridge.deleteSchedule.mockRejectedValueOnce(new Error('Scheduler unavailable'))

        await expect(service.deleteSchedule('schedule-1')).rejects.toThrow('Scheduler unavailable')

        expect(bridge.listActiveSchedules).toHaveBeenCalledOnce()
        expect(service.getSnapshot().items).toHaveLength(1)
        expect(service.getSnapshot().error).toBe('Scheduler unavailable')
        expect(service.getSnapshot().deletingScheduleIds).toEqual([])
        service.stop()
    })

    it('reprojects current card path after same-project card data changes', async () => {
        const { dataEvents, service, setCards } = createHarness()
        service.start()
        await vi.waitFor(() => expect(service.getSnapshot().items).toHaveLength(1))

        setCards([{ header: { id: 'F-1', internalId: 'card-1', title: 'Renamed' }, path: 'design/F-1-renamed.md' } as Card])
        dataEvents.dispatchEvent(new Event('changed'))

        expect(service.getSnapshot().items[0].target?.path).toBe('design/F-1-renamed.md')
        service.stop()
    })

    it('selects only pending actions for target card and action, and not trigger cards', async () => {
        const { bridge, service } = createHarness()
        const pending = schedule()
        bridge.listActiveSchedules.mockResolvedValueOnce([
            pending,
            { ...pending, id: 'schedule-2' },
            { ...pending, id: 'schedule-3', status: 'running' },
            {...pending, context: { cardInternalId: 'card-2', kind: 'card' }, id: 'schedule-4', trigger: {cardInternalId: 'card-3', registrationState: 'todo', targetState: 'done', type: 'card-state'}},
            { ...pending, context: { cardInternalId: 'card-4', kind: 'card' }, id: 'schedule-5', status: 'running' },
            {
                actionCompleted: false, actionId: 'implement', cardInternalIds: ['card-5'], createdAt: pending.createdAt,
                currentIndex: 0, currentRunId: null, failure: null, id: 'schedule-6', kind: 'sequence', readyState: 'todo',
                readyStateMet: false, status: 'pending', trigger: { type: 'now' },
            },
        ])
        service.start()
        await vi.waitFor(() => expect(service.getSnapshot().loading).toBe(false))

        expect(service.hasPendingActionForCard('card-1')).toBe(true)
        expect(service.hasPendingActionForCardAndAction('card-1', 'implement')).toBe(true)
        expect(service.hasPendingActionForCardAndAction('card-1', 'other')).toBe(false)
        expect(service.hasPendingActionForCardAndAction('card-2', 'implement')).toBe(true)
        expect(service.hasPendingActionForCard('card-3')).toBe(false)
        expect(service.hasPendingActionForCard('card-4')).toBe(false)
        expect(service.hasPendingActionForCard('card-5')).toBe(false)
        service.stop()
    })

    it('notifies scoped subscribers only when last matching pending schedule changes', async () => {
        const { bridge, service } = createHarness()
        const changedCard = vi.fn()
        const changedAction = vi.fn()
        const unrelatedAction = vi.fn()
        service.subscribeCard('card-1', changedCard)
        service.subscribeCardAction('card-1', 'implement', changedAction)
        service.subscribeCardAction('card-1', 'other', unrelatedAction)
        bridge.listActiveSchedules.mockResolvedValueOnce([schedule(), { ...schedule(), id: 'schedule-2' }])
        service.start()
        await vi.waitFor(() => expect(service.getSnapshot().loading).toBe(false))
        expect(changedCard).toHaveBeenCalledTimes(1)
        expect(changedAction).toHaveBeenCalledTimes(1)

        bridge.listActiveSchedules.mockResolvedValueOnce([{ ...schedule(), id: 'schedule-2' }])
        await service.refresh()
        expect(changedCard).toHaveBeenCalledTimes(1)
        expect(changedAction).toHaveBeenCalledTimes(1)

        bridge.listActiveSchedules.mockResolvedValueOnce([])
        await service.refresh()
        expect(changedCard).toHaveBeenCalledTimes(2)
        expect(changedAction).toHaveBeenCalledTimes(2)
        expect(unrelatedAction).not.toHaveBeenCalled()
        expect(service.hasPendingActionForCard('card-1')).toBe(false)
        service.stop()
    })

    it('applies a registered schedule without reloading and replaces it on later updates', async () => {
        const { bridge, service } = createHarness()
        service.start()
        await vi.waitFor(() => expect(service.getSnapshot().loading).toBe(false))
        bridge.listActiveSchedules.mockClear()
        const pending: SequenceSchedule = { ...pendingSequenceSchedule('sequence-1'), worktreeBranch: 'parking' }

        service.applySchedule(pending)

        expect(bridge.listActiveSchedules).not.toHaveBeenCalled()
        expect(service.getSnapshot().items.map(({ schedule: item }) => item.id)).toEqual(['schedule-1', 'sequence-1'])
        expect(service.getSequenceWorktreeForCard('card-1')).toBeNull()

        service.applySchedule(sequenceSchedule())

        expect(service.getSnapshot().items.map(({ schedule: item }) => item.id)).toEqual(['schedule-1', 'sequence-1'])
        expect(service.getSequenceWorktreeForCard('card-1')).toEqual({ checkoutPath: 'C:/checkout', expectedBranch: 'child-1' })
        service.stop()
    })

    it('clears pending indicators before loading another project', async () => {
        const { bridge, dataEvents, service, setProject } = createHarness()
        service.start()
        await vi.waitFor(() => expect(service.hasPendingActionForCard('card-1')).toBe(true))

        bridge.listActiveSchedules.mockResolvedValueOnce([])
        setProject({ branch: 'other', id: 'project', rootPath: 'C:/project' })
        dataEvents.dispatchEvent(new Event('changed'))
        expect(service.hasPendingActionForCard('card-1')).toBe(false)
        await vi.waitFor(() => expect(service.getSnapshot().loading).toBe(false))
        expect(service.hasPendingActionForCard('card-1')).toBe(false)
        service.stop()
    })

    it('projects account resets from the persisted account and ignores later default changes', async () => {
        const { bridge, codexEvents, codexRateLimits, selectedAccountIds, selectionEvents, service } = createHarness()
        bridge.listActiveSchedules.mockResolvedValueOnce([{
            ...schedule(),
            trigger: {
                accountId: 'other-account', agent: 'codex', expectedResetAt: '2026-09-19T10:00:00.000Z',
                limitId: 'codex,pro', type: 'account-reset', windowId: 'primary',
            },
        }])
        const published = vi.fn()
        service.start()
        await vi.waitFor(() => expect(service.getSnapshot().items).toHaveLength(1))
        service.subscribe(published)

        expect(codexRateLimits.requestSnapshot).toHaveBeenCalledWith('other-account')
        codexEvents.dispatchEvent(new Event('changed:codex-initial'))
        expect(codexRateLimits.getState).not.toHaveBeenCalledWith('codex-initial')

        selectedAccountIds.codex = 'other-account'
        selectionEvents.dispatchEvent(new Event('changed'))
        expect(codexRateLimits.getState).toHaveBeenLastCalledWith('other-account')
        vi.mocked(codexRateLimits.getState).mockClear()
        codexEvents.dispatchEvent(new Event('changed:other-account'))
        expect(codexRateLimits.getState).toHaveBeenCalledWith('other-account')

        service.stop()
    })
})
