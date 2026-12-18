import { ACTION_SCHEDULES_FILE, type AnySchedule } from '../../data/action_schedule_types'
import { getElectronActionBridge, type ElectronActionBridge } from '../../data/electron_action_bridge'
import { resolveProjectConfigPaths, type ProjectReference, type ProjectWatchEvent } from '../../data/data_types'
import { normalizePath } from '../../../../shared/path_utils.mjs'
import { actionService, ACTIONS_CHANGED_EVENT, type ActionService } from './action_service'
import {
    claudeRateLimitService,
    claudeRateLimitsChangedEvent,
    type ClaudeRateLimitService,
} from '../agents/claude_rate_limit_service'
import {
    codexRateLimitService,
    codexRateLimitsChangedEvent,
    type CodexRateLimitService,
} from '../agents/codex_rate_limit_service'
import {
    DEFAULT_AGENT_ACCOUNTS,
    initialAgentAccountId,
    resolveAgentAccount,
    type AgentAccount,
} from '../../data/agent_accounts'
import { selectedAgentAccountId } from '../../data/agent_selection'
import { configService } from '../config/config_service'
import { dataService, type DataService } from '../data/data_service'
import { projectAccessService } from '../project/project_access_service'
import { remoteConnectionService } from '../data/remote_connection_service';
import { worktreeService, type SequenceWorktreeReservation } from '../project/worktree_service'
import { register } from '../service_injector'
import { projectActiveSchedules, type ActiveScheduleItem } from './active_schedule_projection'

export interface ActiveScheduleSnapshot {
    deletingScheduleIds: readonly string[]
    error: string | null
    expandedScheduleIds: readonly string[]
    items: readonly ActiveScheduleItem[]
    loading: boolean
    selectedScheduleId: string | null
}

export interface SequenceCardWorktree {
    checkoutPath: string
    expectedBranch: string
}

interface ActiveScheduleServiceDependencies {
    actionService: ActionService
    claudeRateLimitService: ClaudeRateLimitService
    codexRateLimitService: CodexRateLimitService
    dataService: DataService
    getActionsFolder(): string
    getBridge(): ElectronActionBridge | null
    getProject(): ProjectReference | null
    getAgentAccounts?(): AgentAccount[]
    getDefaultAccountId?(agent: string): string
    /** Announces `changed` when configured accounts may have changed. */
    selectionEvents: EventTarget
}

type RateLimitAgent = 'claude' | 'codex'

interface RateLimitAccount { accountId: string; agent: RateLimitAgent }

type ScheduledPrompt = { content: string; id: string };
const EMPTY_PROMPTS: readonly ScheduledPrompt[] = [];
const EMPTY_ITEMS: readonly ActiveScheduleItem[] = []
const INITIAL_SNAPSHOT: ActiveScheduleSnapshot = {
    deletingScheduleIds: [],
    error: null,
    expandedScheduleIds: [],
    items: EMPTY_ITEMS,
    loading: false,
    selectedScheduleId: null,
}

function errorMessage(error: unknown) {
    return error instanceof Error ? error.message : 'Active schedules could not be loaded'
}

function projectKey(project: ProjectReference | null) {
    return project ? `${project.id}:${project.branch}` : null
}

function defaultDependencies(): ActiveScheduleServiceDependencies {
    return {
        actionService,
        claudeRateLimitService,
        codexRateLimitService,
        dataService,
        getActionsFolder: () => resolveProjectConfigPaths(configService.getProjectConfig()).actionsFolder,
        getBridge: getElectronActionBridge,
        getProject: () => dataService.getState().project,
        getAgentAccounts: () => configService.isInitialized()
            ? configService.get('desktop.agentAccounts')
            : DEFAULT_AGENT_ACCOUNTS,
        getDefaultAccountId: (agent) => configService.isInitialized()
            ? selectedAgentAccountId(configService.get('desktop.agentSelection'), agent)
            : initialAgentAccountId(agent),
        selectionEvents: configService,
    }
}

/** Owns read-only renderer view data for schedules whose canonical state lives in Electron. */
export class ActiveScheduleService extends EventTarget {
    private readonly dependencies: ActiveScheduleServiceDependencies
    private projectKey: string | null = null
    private rateLimitAccounts = new Map<string, RateLimitAccount>()
    private refreshRevision = 0
    private schedules: readonly AnySchedule[] = []
    private pendingPrompts = new Map<string, ScheduledPrompt[]>();
    private pendingCardIds = new Set<string>()
    private pendingCardActions = new Set<string>()
    private sequenceCardWorktrees = new Map<string, SequenceCardWorktree>()
    private snapshot = INITIAL_SNAPSHOT
    private started = false

    constructor(dependencies: ActiveScheduleServiceDependencies = defaultDependencies()) {
        super()
        this.dependencies = dependencies
        register('activeScheduleService', this)
    }

    getSnapshot = () => this.snapshot

    getPendingPrompts = (conversationId: string): readonly ScheduledPrompt[] => this.pendingPrompts.get(conversationId) ?? EMPTY_PROMPTS;

    subscribeConversation = (conversationId: string, listener: () => void) => {
        const eventName = `pending-conversation:${conversationId}`;
        this.addEventListener(eventName, listener);

        return () => this.removeEventListener(eventName, listener);
    };

    subscribe = (onStoreChange: () => void) => {
        this.addEventListener('changed', onStoreChange)

        return () => this.removeEventListener('changed', onStoreChange)
    }

    hasPendingActionForCard = (cardInternalId: string) => this.pendingCardIds.has(cardInternalId)

    hasPendingActionForCardAndAction = (cardInternalId: string, actionId: string) =>
        this.pendingCardActions.has(JSON.stringify([cardInternalId, actionId]))

    getSequenceWorktreeForCard = (cardInternalId: string) => this.sequenceCardWorktrees.get(cardInternalId) ?? null

    subscribeSequenceCard = (cardInternalId: string, onStoreChange: () => void) => {
        const eventName = `sequence-card:${cardInternalId}`
        this.addEventListener(eventName, onStoreChange)

        return () => this.removeEventListener(eventName, onStoreChange)
    }

    subscribeCard = (cardInternalId: string, onStoreChange: () => void) => {
        const eventName = `pending-card:${cardInternalId}`
        this.addEventListener(eventName, onStoreChange)

        return () => this.removeEventListener(eventName, onStoreChange)
    }

    subscribeCardAction = (cardInternalId: string, actionId: string, onStoreChange: () => void) => {
        const eventName = `pending-card-action:${JSON.stringify([cardInternalId, actionId])}`
        this.addEventListener(eventName, onStoreChange)

        return () => this.removeEventListener(eventName, onStoreChange)
    }

    start() {
        if (this.started) return

        this.started = true
        remoteConnectionService.addEventListener('changed', this.handleConnectionChanged);
        this.dependencies.dataService.addEventListener('changed', this.handleProjectChanged)
        this.dependencies.dataService.addEventListener('repositoryChanged', this.handleRepositoryChanged)
        this.dependencies.actionService.addEventListener(ACTIONS_CHANGED_EVENT, this.handleProjectionSourceChanged)
        this.dependencies.selectionEvents.addEventListener('changed', this.handleSelectionChanged)
        this.bindRateLimitAccounts()
        this.handleProjectChanged()
    }

    stop() {
        if (!this.started) return

        this.started = false
        remoteConnectionService.removeEventListener('changed', this.handleConnectionChanged);
        this.dependencies.dataService.removeEventListener('changed', this.handleProjectChanged)
        this.dependencies.dataService.removeEventListener('repositoryChanged', this.handleRepositoryChanged)
        this.dependencies.actionService.removeEventListener(ACTIONS_CHANGED_EVENT, this.handleProjectionSourceChanged)
        this.dependencies.selectionEvents.removeEventListener('changed', this.handleSelectionChanged)
        this.unbindRateLimitAccounts()
        this.projectKey = null
        this.refreshRevision += 1
        this.setSchedules([])
        this.publish(INITIAL_SNAPSHOT)
    }

    async refresh() {
        const project = this.dependencies.getProject()
        if (!project) {
            this.setSchedules([])
            this.publish(INITIAL_SNAPSHOT)
            return
        }
        const bridge = this.dependencies.getBridge()
        if (!bridge?.listActiveSchedules) {
            this.setSchedules([])
            this.publish({ ...this.snapshot, error: 'Active schedules require Electron local mode', items: EMPTY_ITEMS, loading: false })
            return
        }

        const revision = ++this.refreshRevision
        const expectedProjectKey = projectKey(project)
        this.publish({ ...this.snapshot, error: null, loading: true })
        try {
            const schedules = await bridge.listActiveSchedules()
            if (revision !== this.refreshRevision || expectedProjectKey !== this.projectKey) return

            this.setSchedules(schedules)
            this.publishProjection({ error: null, loading: false })
        } catch (error) {
            if (revision !== this.refreshRevision || expectedProjectKey !== this.projectKey) return

            this.publish({ ...this.snapshot, error: errorMessage(error), loading: false })
        }
    }

    /** Applies a schedule returned by Electron so its view updates without waiting for a schedule reload. */
    applySchedule(schedule: AnySchedule) {
        const known = this.schedules.some(({ id }) => id === schedule.id)
        const schedules = known
            ? this.schedules.map((current) => current.id === schedule.id ? schedule : current)
            : [...this.schedules, schedule]
        this.setSchedules(schedules)
        this.publishProjection()
    }

    async deleteSchedule(scheduleId: string) {
        if (this.snapshot.deletingScheduleIds.includes(scheduleId)) return
        projectAccessService.requireWritable()
        const bridge = this.dependencies.getBridge()
        if (!bridge?.deleteSchedule) throw new Error('Schedule deletion requires Electron local mode')

        this.publish({
            ...this.snapshot,
            deletingScheduleIds: [...this.snapshot.deletingScheduleIds, scheduleId],
            error: null,
        })
        try {
            await bridge.deleteSchedule(scheduleId);
            this.setSchedules(this.schedules.filter(({ id }) => id !== scheduleId));
            this.publishProjection();
            await this.refresh()
        } catch (error) {
            this.publish({ ...this.snapshot, error: errorMessage(error) })
            throw error
        } finally {
            this.publish({
                ...this.snapshot,
                deletingScheduleIds: this.snapshot.deletingScheduleIds.filter((id) => id !== scheduleId),
            })
        }
    }

    selectSchedule(scheduleId: string | null) {
        if (scheduleId !== null && !this.schedules.some(({ id }) => id === scheduleId)) return

        this.publish({ ...this.snapshot, selectedScheduleId: scheduleId })
    }

    toggleExpanded(scheduleId: string) {
        if (!this.schedules.some(({ id }) => id === scheduleId)) return
        const expanded = this.snapshot.expandedScheduleIds.includes(scheduleId)
        const expandedScheduleIds = expanded
            ? this.snapshot.expandedScheduleIds.filter((id) => id !== scheduleId)
            : [...this.snapshot.expandedScheduleIds, scheduleId]
        this.publish({ ...this.snapshot, expandedScheduleIds })
    }

    private readonly handleConnectionChanged = () => {
        if (this.projectKey && remoteConnectionService.getSnapshot().status === 'ready') void this.refresh();
    };

    private readonly handleProjectChanged = () => {
        const nextProjectKey = projectKey(this.dependencies.getProject())
        if (nextProjectKey === this.projectKey) {
            if (nextProjectKey) this.publishProjection()
            return
        }

        this.projectKey = nextProjectKey
        this.refreshRevision += 1
        this.setSchedules([])
        this.publish(INITIAL_SNAPSHOT)
        if (nextProjectKey) void this.refresh()
    }

    private readonly handleRepositoryChanged = (event: Event) => {
        const { path } = (event as CustomEvent<ProjectWatchEvent>).detail
        const schedulePath = normalizePath(`${this.dependencies.getActionsFolder()}/${ACTION_SCHEDULES_FILE}`)
        if (normalizePath(path) === schedulePath) void this.refresh()
    }

    private readonly handleProjectionSourceChanged = () => this.publishProjection()

    private readonly handleSelectionChanged = () => {
        this.bindRateLimitAccounts()
        this.publishProjection()
    }

    /** Binds runtime snapshots for the exact accounts named by active reset schedules. */
    private bindRateLimitAccounts() {
        const next = new Map<string, RateLimitAccount>()
        for (const schedule of this.schedules) {
            if (schedule.trigger.type !== 'account-reset') continue
            const { agent } = schedule.trigger
            if (agent !== 'claude' && agent !== 'codex') continue
            const accountId = this.resolveRateLimitAccountId(agent, schedule.trigger.accountId)
            next.set(`${agent}\u0000${accountId}`, { accountId, agent })
        }
        const unchanged = next.size === this.rateLimitAccounts.size
            && [...next.keys()].every((key) => this.rateLimitAccounts.has(key))
        if (unchanged) return false
        this.unbindRateLimitAccounts()
        const { claudeRateLimitService: claudeLimits, codexRateLimitService: codexLimits } = this.dependencies
        this.rateLimitAccounts = next
        for (const { accountId, agent } of next.values()) {
            const service = agent === 'claude' ? claudeLimits : codexLimits
            const eventName = agent === 'claude'
                ? claudeRateLimitsChangedEvent(accountId)
                : codexRateLimitsChangedEvent(accountId)
            service.addEventListener(eventName, this.handleProjectionSourceChanged)
            service.requestSnapshot(accountId)
        }

        return true
    }

    private resolveRateLimitAccountId(agent: RateLimitAgent, accountId: string | undefined) {
        if (accountId === undefined) return initialAgentAccountId(agent)
        const accounts = this.dependencies.getAgentAccounts?.() ?? DEFAULT_AGENT_ACCOUNTS
        const defaultAccountId = this.dependencies.getDefaultAccountId?.(agent) ?? initialAgentAccountId(agent)

        return resolveAgentAccount(accounts, agent, accountId, defaultAccountId)?.id ?? initialAgentAccountId(agent)
    }

    private unbindRateLimitAccounts() {
        const { claudeRateLimitService: claudeLimits, codexRateLimitService: codexLimits } = this.dependencies
        for (const { accountId, agent } of this.rateLimitAccounts.values()) {
            const service = agent === 'claude' ? claudeLimits : codexLimits
            const eventName = agent === 'claude'
                ? claudeRateLimitsChangedEvent(accountId)
                : codexRateLimitsChangedEvent(accountId)
            service.removeEventListener(eventName, this.handleProjectionSourceChanged)
        }
        this.rateLimitAccounts = new Map()
    }

    private setSchedules(schedules: readonly AnySchedule[]) {
        const pendingPrompts = new Map<string, ScheduledPrompt[]>();
        const pendingCardIds = new Set<string>()
        const pendingCardActions = new Set<string>()
        const sequenceCardWorktrees = new Map<string, SequenceCardWorktree>()
        const sequenceReservations: SequenceWorktreeReservation[] = []
        for (const schedule of schedules) {
            if (schedule.kind === 'sequence') {
                const { worktreeBranch } = schedule
                if (worktreeBranch && (schedule.status === 'pending' || schedule.status === 'running')) {
                    sequenceReservations.push({ checkoutPath: schedule.branchProgress?.checkoutPath ?? null, worktreeBranch })
                }
                if (schedule.status !== 'running' || !schedule.branchProgress) continue
                const cardInternalId = schedule.cardInternalIds[schedule.currentIndex]
                const { checkoutPath, expectedBranch } = schedule.branchProgress
                const previous = this.sequenceCardWorktrees.get(cardInternalId)
                const worktree = previous?.checkoutPath === checkoutPath && previous.expectedBranch === expectedBranch
                    ? previous : { checkoutPath, expectedBranch }
                sequenceCardWorktrees.set(cardInternalId, worktree)
                continue
            }
            if (schedule.status !== 'pending') continue;
            const { conversationId, id, prompt } = schedule;
            if (conversationId && prompt) {
                const prompts = pendingPrompts.get(conversationId) ?? [];
                prompts.push({ content: prompt, id });
                pendingPrompts.set(conversationId, prompts);
            }
            if (!schedule.context.cardInternalId) continue;
            const { actionId } = schedule
            const cardInternalId = schedule.context.cardInternalId
            pendingCardIds.add(cardInternalId)
            pendingCardActions.add(JSON.stringify([cardInternalId, actionId]))
        }

        const previousCardIds = this.pendingCardIds
        const previousCardActions = this.pendingCardActions
        const previousSequenceCardWorktrees = this.sequenceCardWorktrees
        const changedCardIds = new Set([...previousCardIds, ...pendingCardIds])
        const changedCardActions = new Set([...previousCardActions, ...pendingCardActions])
        this.schedules = schedules
        this.bindRateLimitAccounts()
        this.pendingCardIds = pendingCardIds
        this.pendingCardActions = pendingCardActions
        this.sequenceCardWorktrees = sequenceCardWorktrees
        worktreeService.setSequenceReservations(sequenceReservations)
        const previousPrompts = this.pendingPrompts;
        this.pendingPrompts = pendingPrompts;
        for (const conversationId of new Set([...previousPrompts.keys(), ...pendingPrompts.keys()])) {
            const previous = previousPrompts.get(conversationId) ?? [];
            const current = this.getPendingPrompts(conversationId);
            if (previous.length === current.length && previous.every(({ id, content }, index) =>
                id === current[index].id && content === current[index].content)) {
                if (previous.length) pendingPrompts.set(conversationId, previous);
                continue;
            }
            this.dispatchEvent(new Event(`pending-conversation:${conversationId}`));
        }
        for (const cardInternalId of changedCardIds) {
            if (previousCardIds.has(cardInternalId) !== pendingCardIds.has(cardInternalId)) {
                this.dispatchEvent(new Event(`pending-card:${cardInternalId}`))
            }
        }
        for (const key of changedCardActions) {
            if (previousCardActions.has(key) !== pendingCardActions.has(key)) {
                this.dispatchEvent(new Event(`pending-card-action:${key}`))
            }
        }
        for (const cardInternalId of new Set([...previousSequenceCardWorktrees.keys(), ...sequenceCardWorktrees.keys()])) {
            if (previousSequenceCardWorktrees.get(cardInternalId) !== sequenceCardWorktrees.get(cardInternalId)) {
                this.dispatchEvent(new Event(`sequence-card:${cardInternalId}`))
            }
        }
    }

    private publishProjection(overrides: Partial<Pick<ActiveScheduleSnapshot, 'error' | 'loading'>> = {}) {
        const { snapshot } = this.dependencies.dataService.getState()
        const cards = [...(snapshot?.activeCards ?? []), ...(snapshot?.backgroundCards ?? [])]
        const claudeSnapshots = new Map<string, ReturnType<ClaudeRateLimitService['getState']>['snapshot']>()
        const codexSnapshots = new Map<string, ReturnType<CodexRateLimitService['getState']>['snapshot']>()
        for (const { accountId, agent } of this.rateLimitAccounts.values()) {
            if (agent === 'claude') claudeSnapshots.set(accountId, this.dependencies.claudeRateLimitService.getState(accountId).snapshot)
            else codexSnapshots.set(accountId, this.dependencies.codexRateLimitService.getState(accountId).snapshot)
        }
        const items = projectActiveSchedules(this.schedules, {
            actions: this.dependencies.actionService.getActions(),
            agentAccounts: this.dependencies.getAgentAccounts?.() ?? DEFAULT_AGENT_ACCOUNTS,
            cards,
            claudeSnapshots,
            codexSnapshots,
            defaultAccountId: (agent) => this.dependencies.getDefaultAccountId?.(agent) ?? initialAgentAccountId(agent),
        })
        const scheduleIds = new Set(this.schedules.map(({ id }) => id))
        this.publish({
            ...this.snapshot,
            ...overrides,
            expandedScheduleIds: this.snapshot.expandedScheduleIds.filter((id) => scheduleIds.has(id)),
            items,
            selectedScheduleId: this.snapshot.selectedScheduleId && scheduleIds.has(this.snapshot.selectedScheduleId)
                ? this.snapshot.selectedScheduleId
                : null,
        })
    }

    private publish(snapshot: ActiveScheduleSnapshot) {
        if (snapshot === this.snapshot) return

        this.snapshot = snapshot
        this.dispatchEvent(new Event('changed'))
    }
}

export const activeScheduleService = new ActiveScheduleService()
