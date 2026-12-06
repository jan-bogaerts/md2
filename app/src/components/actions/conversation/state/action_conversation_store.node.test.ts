import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ActionContext } from '../../../../data/action_context'
import type { ActionRunEvent } from '../../../../data/action_run_types'
import type { AgentConversation } from '../../../../data/data_types'
import { setActionBridgeOverride, type ElectronActionBridge } from '../../../../data/electron_action_bridge'
import { actionPromptDraftService } from '../../../../services/actions/action_prompt_draft_service'
import { actionRunRegistry } from '../../../../services/actions/action_run_registry'
import { dataService } from '../../../../services/data/data_service'
import { dialogService } from '../../../../services/dialog_service'
import { ActionRunBindingStore } from '../../run/state/action_run_binding_store'
import {
    ActionConversationStore,
    isBrowsingHistoricalConversation,
    resolveDisplayedConversation,
} from './action_conversation_store'

const context: ActionContext = { cardInternalId: 'card-1', file: 'design/F-1.md', kind: 'card' }
const mergeConflictContext: ActionContext = { conflictSessionId: 'session-1', kind: 'merge-conflict' }
const diagramContext: ActionContext = { diagramId: 'diagram-1', kind: 'diagram', type: 'root' }

function createDeferred<T>() {
    let resolve: (value: T) => void = () => undefined
    const promise = new Promise<T>((resolvePromise) => {
        resolve = resolvePromise
    })

    return { promise, resolve }
}

function projectConversation(path: string): AgentConversation {
    return { ...conversation(path), actionId: 'resolve-conflict', cardInternalId: null, cardPath: null }
}

function conversation(path: string): AgentConversation {
    return {
        actionId: 'implement',
        cardInternalId: 'card-1',
        cardPath: 'design/F-1.md',
        completedAt: '2026-01-01T00:01:00.000Z',
        entries: [],
        hasExplicitTitle: true,
        id: path,
        path,
        providerSessions: [],
        startedAt: '2026-01-01T00:00:00.000Z',
        status: 'completed',
        title: 'Implementation',
        viewed: true,
    }
}

function createConversationStore(actionId = 'implement', storeContext: ActionContext = context) {
    const runId = actionRunRegistry.getActionRunStore(actionId, storeContext)?.getSnapshot().runId ?? null
    const bindingStore = new ActionRunBindingStore(runId)

    return { bindingStore, store: new ActionConversationStore(actionId, storeContext, bindingStore) }
}

describe('ActionConversationStore', () => {
    afterEach(() => {
        actionRunRegistry.stop()
        actionPromptDraftService.clearAll()
        setActionBridgeOverride(null)
        vi.restoreAllMocks()
    })

    it('updates context without losing selected conversation or its continuation', async () => {
        const persisted = conversation('conversation-1.json');
        vi.spyOn(dataService, 'listAgentConversations').mockResolvedValue([persisted]);
        vi.spyOn(dataService, 'loadAgentConversation').mockResolvedValue(persisted);
        const { store, bindingStore } = createConversationStore();
        await store.load();
        await store.select(persisted.id);
        const selected = store.getSnapshot().selectedConversation;
        const updatedContext = { ...context, worktree: '2', worktreeBranch: 'new-branch' };

        store.setContext(updatedContext);

        expect(store.context).toBe(updatedContext);
        expect(store.getSnapshot().selectedConversation).toBe(selected);
        expect(store.continuationPath(null)).toBe(persisted.path);
        expect(bindingStore.getSnapshot()).toBeNull();
    });

    it('binds accepted provider work only when it targets selected conversation', async () => {
        const persisted = conversation('conversation-1.json')
        vi.spyOn(dataService, 'listAgentConversations').mockResolvedValue([persisted])
        vi.spyOn(dataService, 'loadAgentConversation').mockResolvedValue(persisted)
        const { store, bindingStore } = createConversationStore()
        await store.load()
        await store.select(persisted.id)

        store.bindRun('other-run', 'other-conversation')
        expect(bindingStore.getSnapshot()).toBeNull()
        expect(store.getSnapshot().selectedConversation).toBe(persisted)

        store.bindRun('compact-run', persisted.id)
        expect(bindingStore.getSnapshot()).toBe('compact-run')
        expect(store.getSnapshot().selectedConversation).toBeNull()
    })

    it('continues split after switching to source, stopping source, and switching back', () => {
        const source = { ...conversation('source.json'), id: 'source-conversation' }
        const split = { ...conversation('split.json'), id: 'split-conversation', status: 'waitingForInput' as const }
        const bindingStore = new ActionRunBindingStore(null)
        const store = new ActionConversationStore('implement', context, bindingStore)
        store.updateConversation(source)
        store.addAndSelectConversation(split)
        bindingStore.setRunId('source-run')
        store.addAndSelectConversation(split)
        // Source terminal event can arrive after split selection and restore stale run binding.
        bindingStore.setRunId('source-run')
        vi.spyOn(actionRunRegistry, 'getRunStore').mockReturnValue({getSnapshot: () => ({ conversation: source, status: 'completed' })} as unknown as ReturnType<typeof actionRunRegistry.getRunStore>)

        expect(store.continuationConversation(source)).toBe(split)
        expect(store.continuationPath(source)).toBe(split.path)
        expect(bindingStore.getSnapshot()).toBeNull()
    })

    it('resolves explicit history while retaining matching live snapshots', () => {
        const liveConversation = conversation('conversation-live.json')
        const persistedLiveConversation = { ...liveConversation, path: 'moved-conversation-live.json', title: 'Persisted live' }
        const historicalConversation = conversation('conversation-history.json')

        expect(resolveDisplayedConversation(liveConversation, null)).toBe(liveConversation)
        expect(resolveDisplayedConversation(liveConversation, persistedLiveConversation)).toBe(liveConversation)
        expect(resolveDisplayedConversation(liveConversation, historicalConversation)).toBe(historicalConversation)
        expect(isBrowsingHistoricalConversation(liveConversation, historicalConversation, true)).toBe(true)
        expect(isBrowsingHistoricalConversation(liveConversation, persistedLiveConversation, true)).toBe(false)
        expect(isBrowsingHistoricalConversation(null, historicalConversation, true)).toBe(true)
        expect(isBrowsingHistoricalConversation(liveConversation, historicalConversation, false)).toBe(false)
    })

    it.each(['queued', 'running', 'waitingForInput'] as const)(
        'preserves active prompt draft when selecting and clearing history during %s run',
        async (status) => {
            let listener: ((event: ActionRunEvent) => void) | null = null
            setActionBridgeOverride({
                onActionRun: vi.fn((nextListener) => {
                    listener = nextListener

                    return vi.fn()
                }),
            } as unknown as ElectronActionBridge)
            actionRunRegistry.start()
            if (!listener) throw new Error('Missing action run listener')
            const emit = listener as (event: ActionRunEvent) => void
            const eventBase = {
                actionId: 'implement', actionType: 'agent' as const, autoFinish: null, context,
                interactionReady: true, phase: 'main' as const, rootActionId: 'implement', runId: 'run-1', streaming: true,
            }
            emit({ ...eventBase, status: status === 'waitingForInput' ? 'running' : status, type: 'run' })
            if (status === 'waitingForInput') emit({ ...eventBase, status, type: 'agentState' })
            const draft = actionPromptDraftService.getDraft('implement', context, 'run-1', { prepare: false })
            draft.edit('Keep active prompt')
            const historicalConversation = conversation('conversation-history.json')
            vi.spyOn(dataService, 'loadAgentConversation').mockResolvedValue(historicalConversation)
            const { store } = createConversationStore()

            await store.select(historicalConversation.id)
            draft.edit('Edited while browsing')
            await store.select('')

            expect(draft.getSnapshot()).toBe('Edited while browsing')
        },
    )

    it('loads configured unseen conversation during initial history load', async () => {
        const unseenConversation = conversation('conversation-newest.json')
        vi.spyOn(dataService, 'listAgentConversations').mockResolvedValue([unseenConversation])
        const loadConversation = vi.spyOn(dataService, 'loadAgentConversation').mockResolvedValue(unseenConversation)
        const { store } = createConversationStore()
        store.configureInitialSelection(unseenConversation.path)

        await store.load()

        expect(loadConversation).toHaveBeenCalledWith(unseenConversation.path)
        expect(store.getSnapshot().selectedConversation).toBe(unseenConversation)
    })

    it('opens a configured historical conversation instead of a different waiting conversation', async () => {
        const requestedConversation = conversation('conversation-requested.json')
        const waitingConversation = {
            ...conversation('conversation-waiting.json'),
            actionId: 'implement',
            cardInternalId: 'card-1',
            status: 'waitingForInput' as const,
        }
        vi.spyOn(dataService, 'listAgentConversations').mockResolvedValue([waitingConversation, requestedConversation])
        vi.spyOn(dataService, 'loadAgentConversation').mockResolvedValue(requestedConversation)
        const { store } = createConversationStore()
        store.configureInitialSelection(requestedConversation.path)

        await store.load()

        expect(store.getSnapshot().selectedConversation).toBe(requestedConversation)
    })

    it('keeps unseen conversation unselected and reports its load failure', async () => {
        const unseenConversation = conversation('conversation-newest.json')
        const loadError = new Error('conversation unavailable')
        vi.spyOn(dataService, 'listAgentConversations').mockResolvedValue([unseenConversation])
        vi.spyOn(dataService, 'loadAgentConversation').mockRejectedValue(loadError)
        const reportError = vi.spyOn(dialogService, 'error')
        const { store } = createConversationStore()
        store.configureInitialSelection(unseenConversation.path)

        await store.load()

        expect(store.getSnapshot().selectedConversation).toBeNull()
        expect(reportError).toHaveBeenCalledWith(loadError, { fallbackMessage: 'Could not load agent conversation' })
    })

    it('keeps empty state without unseen results and after explicit reset', async () => {
        const historicalConversation = conversation('conversation-old.json')
        vi.spyOn(dataService, 'listAgentConversations').mockResolvedValue([historicalConversation])
        const loadConversation = vi.spyOn(dataService, 'loadAgentConversation').mockResolvedValue(historicalConversation)
        const { store } = createConversationStore()
        store.configureInitialSelection(null)

        await store.load()
        expect(store.getSnapshot().selectedConversation).toBeNull()

        await store.select(historicalConversation.id)
        await store.select('')

        expect(loadConversation).toHaveBeenCalledOnce()
        expect(store.getSnapshot().selectedConversation).toBeNull()
    })

    it('refreshes selected conversation from persistence after a continued turn', async () => {
        const originalConversation = conversation('conversation.json')
        const continuedConversation = {
            ...originalConversation,
            path: 'moved-conversation.json',
            entries: [{
                content: 'New answer',
                id: 'assistant-2',
                kind: 'message' as const,
                role: 'assistant' as const,
                timestamp: '2026-01-01T00:02:00.000Z',
            }],
        }
        vi.spyOn(dataService, 'listAgentConversations')
            .mockResolvedValueOnce([originalConversation])
            .mockResolvedValueOnce([continuedConversation])
        vi.spyOn(dataService, 'loadAgentConversation').mockResolvedValue(originalConversation)
        const { store } = createConversationStore()
        store.configureInitialSelection(originalConversation.path)
        await store.load()

        await store.load()

        expect(store.getSnapshot().selectedConversation).toBe(continuedConversation)
    })

    it('selects a live conversation by ID while another run on the same action remains active', async () => {
        let listener: ((event: ActionRunEvent) => void) | null = null
        setActionBridgeOverride({
            onActionRun: vi.fn((nextListener) => {
                listener = nextListener

                return vi.fn()
            }),
        } as unknown as ElectronActionBridge)
        actionRunRegistry.start()
        if (!listener) throw new Error('Missing action run listener')
        const emit = listener as (event: ActionRunEvent) => void
        const eventBase = {
            actionId: 'implement', actionType: 'agent' as const, autoFinish: null, context,
            interactionReady: true, phase: 'main' as const, rootActionId: 'implement', streaming: true,
        }
        const firstConversation = { ...conversation('first.json'), id: 'first-conversation', status: 'waitingForInput' as const }
        const secondConversation = { ...conversation('second.json'), id: 'second-conversation', status: 'running' as const }
        emit({ ...eventBase, runId: 'run-1', status: 'running', type: 'run' })
        emit({...eventBase, runId: 'run-1', status: 'waitingForInput', type: 'update', update: {continued: false, conversation: firstConversation, kind: 'agentStarted'}})
        emit({ ...eventBase, runId: 'run-2', status: 'running', type: 'run' })
        emit({...eventBase, runId: 'run-2', status: 'running', type: 'update', update: {continued: false, conversation: secondConversation, kind: 'agentStarted'}})
        const { bindingStore, store } = createConversationStore()

        await store.select(firstConversation.id)

        expect(bindingStore.getSnapshot()).toBe('run-1')
        expect(actionRunRegistry.getRunStore('run-2')?.getSnapshot().status).toBe('running')
        expect(store.continuationPath(actionRunRegistry.getRunStore('run-1')?.getSnapshot().conversation ?? null))
            .toBe(firstConversation.path)
    })

    it('keeps user-edited prompt text when a finished run reconciles history', async () => {
        const waitingConversation = { ...conversation('conversation-waiting.json'), status: 'waitingForInput' as const }
        vi.spyOn(dataService, 'listAgentConversations').mockResolvedValue([waitingConversation])
        const draft = actionPromptDraftService.getDraft('implement', context, null, { prepare: false })
        draft.edit('Typed while the agent was finishing')
        const { store } = createConversationStore()

        await store.load()

        expect(store.getSnapshot().selectedConversation).toBe(waitingConversation)
        expect(draft.getSnapshot()).toBe('Typed while the agent was finishing')
    })

    it('keeps an untouched prepared draft when a finished run reconciles history', async () => {
        const waitingConversation = { ...conversation('conversation-waiting.json'), status: 'waitingForInput' as const }
        vi.spyOn(dataService, 'listAgentConversations').mockResolvedValue([waitingConversation])
        const draft = actionPromptDraftService.getDraft('implement', context, null, { prepare: true })
        await draft.prepare(context, async () => ({ prompt: 'Prepared default' }))
        const { store } = createConversationStore()

        await store.load()

        expect(draft.getSnapshot()).toBe('Prepared default')
    })

    it('reconciles a loaded list without publishing a loading state', async () => {
        const listed = conversation('conversation.json')
        vi.spyOn(dataService, 'listAgentConversations').mockResolvedValue([listed])
        const { store } = createConversationStore()
        await store.load()
        const loadingStates: boolean[] = []
        store.subscribe(() => loadingStates.push(store.getSnapshot().loading))

        await store.load()

        expect(loadingStates).not.toContain(true)
    })

    it('treats a project-origin conversation as belonging to a diagram context', async () => {
        const projectOrigin = projectConversation('conversation-diagram.json')
        vi.spyOn(dataService, 'listAgentConversations').mockResolvedValue([projectOrigin])
        vi.spyOn(dataService, 'loadAgentConversation').mockResolvedValue(projectOrigin)
        const reportError = vi.spyOn(dialogService, 'error')
        const { store } = createConversationStore('resolve-conflict', diagramContext)

        await store.load()

        expect(store.conversationOptions([])).toEqual([projectOrigin])

        await store.select(projectOrigin.id)

        expect(store.getSnapshot().selectedConversation).toBe(projectOrigin)
        expect(reportError).not.toHaveBeenCalled()
    })

    it('keeps a card context from adopting a conversation of another card', async () => {
        const otherCard = { ...conversation('conversation-other-card.json'), cardInternalId: 'card-2' }
        vi.spyOn(dataService, 'listAgentConversations').mockResolvedValue([otherCard])
        vi.spyOn(dataService, 'loadAgentConversation').mockResolvedValue(otherCard)
        const reportError = vi.spyOn(dialogService, 'error')
        const { store } = createConversationStore()

        await store.load()

        expect(store.conversationOptions([])).toEqual([])

        await store.select(otherCard.id)

        expect(store.getSnapshot().selectedConversation).toBeNull()
        expect(reportError).toHaveBeenCalled()
    })

    it('treats a project-origin conversation as belonging to a merge-conflict context', async () => {
        const projectOrigin = projectConversation('conversation-conflict.json')
        vi.spyOn(dataService, 'listAgentConversations').mockResolvedValue([projectOrigin])
        vi.spyOn(dataService, 'loadAgentConversation').mockResolvedValue(projectOrigin)
        const reportError = vi.spyOn(dialogService, 'error')
        const { store } = createConversationStore('resolve-conflict', mergeConflictContext)

        await store.load()

        expect(store.conversationOptions([])).toEqual([projectOrigin])

        await store.select(projectOrigin.id)

        expect(store.getSnapshot().selectedConversation).toBe(projectOrigin)
        expect(reportError).not.toHaveBeenCalled()
    })

    it('adds and selects a backend-created conversation by ID without loading its path', () => {
        const { bindingStore, store } = createConversationStore()
        bindingStore.setRunId('active-run')
        const split = {
            ...conversation('design/activity/card__card-1.json#conversation=split-1'),
            id: 'split-1',
        }
        const loadConversation = vi.spyOn(dataService, 'loadAgentConversation')

        store.addAndSelectConversation(split)

        expect(bindingStore.getSnapshot()).toBeNull()
        expect(store.getSnapshot().selectedConversation).toBe(split)
        expect(store.getSnapshot().conversations).toContain(split)
        expect(loadConversation).not.toHaveBeenCalled()
    })

    it('keeps the pin control busy until project pin persistence is confirmed', async () => {
        const source = conversation('conversation.json')
        const deferred = createDeferred<void>()
        vi.spyOn(dataService.conversationPins, 'isPinned').mockReturnValue(false)
        const setPinned = vi.spyOn(dataService.conversationPins, 'setPinned').mockReturnValue(deferred.promise)
        const { store } = createConversationStore()

        const pending = store.togglePinned(source)
        expect(store.getSnapshot().pinningConversationId).toBe(source.id)
        expect(setPinned).toHaveBeenCalledWith({
            cardInternalId: 'card-1',
            contextKind: 'card',
            conversationId: source.id,
        }, true)

        deferred.resolve()
        await pending

        expect(store.getSnapshot().pinningConversationId).toBeNull()
    })

    it('stores the activity file path when pinning a project conversation', async () => {
        const path = 'design/releases/v1/project.json'
        const source = projectConversation(`${path}#conversation=project-1`)
        vi.spyOn(dataService.conversationPins, 'isPinned').mockReturnValue(false)
        const setPinned = vi.spyOn(dataService.conversationPins, 'setPinned').mockResolvedValue()
        const { store } = createConversationStore('implement', { kind: 'project' })

        await store.togglePinned(source)

        expect(setPinned).toHaveBeenCalledWith({
            activityPath: path,
            contextKind: 'project',
            conversationId: source.id,
        }, true)
    })

    it('reports a project pin write failure', async () => {
        const source = conversation('conversation.json')
        const error = new Error('pin write failed')
        vi.spyOn(dataService.conversationPins, 'isPinned').mockReturnValue(false)
        vi.spyOn(dataService.conversationPins, 'setPinned').mockRejectedValue(error)
        const reportError = vi.spyOn(dialogService, 'error')
        const { store } = createConversationStore()

        await store.togglePinned(source)

        expect(store.getSnapshot().pinningConversationId).toBeNull()
        expect(reportError).toHaveBeenCalledWith(error, { fallbackMessage: 'Could not update conversation pin' })
    })
})
