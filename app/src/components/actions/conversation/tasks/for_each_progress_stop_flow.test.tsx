import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ActionRunEvent } from '../../../../data/action_run_types'
import type { AgentConversation } from '../../../../data/data_types'
import { actionRunRegistry } from '../../../../services/actions/action_run_registry'
import { configService } from '../../../../services/config/config_service'
import { dataService } from '../../../../services/data/data_service'
import { conversation, createDataService, createStorage } from '../../../../services/test_support/data_service_test_support'
import { AppThemeProvider } from '../../../../theme/theme_provider'
import { ActionRunBindingStore } from '../../run/state/action_run_binding_store'
import { ActionConversationStore } from '../state/action_conversation_store'
import { ForEachProgressIndicator } from './for_each_progress_indicator'

const ACTION_ID = 'implement'
const REFERENCE = 'design/activity/card__root-card.json#conversation=agent-1'
const OTHER_REFERENCE = 'design/activity/card__root-card.json#conversation=agent-2'
const CARD_FILE = {
    content: `---\nid: F-1\ninternalId: root-card\ntitle: Root\nstatus: active\nagents:\n  - ${REFERENCE}\n---\n\n# Root`,
    path: 'design/F-1-root.md',
}
const context = { cardInternalId: 'root-card', file: CARD_FILE.path, kind: 'card' as const }
const eventBase = { actionId: ACTION_ID, context, phase: 'main' as const, rootActionId: ACTION_ID, runId: 'run-1' }
const bindingStores: ActionRunBindingStore[] = []

function storedConversation(path: string, id: string): AgentConversation {
    return { ...conversation(path), actionId: ACTION_ID, id, status: 'waitingForInput' }
}

/** Opens a project whose card conversation cache is the source the popup store reloads from. */
async function openProject(emitListeners: Array<(event: ActionRunEvent) => void>) {
    configService.init()
    window.md2Actions = {
        onActionRun: (callback: (event: ActionRunEvent) => void) => {
            emitListeners.push(callback)

            return vi.fn()
        },
    } as unknown as typeof window.md2Actions
    const resumed = storedConversation(REFERENCE, 'agent-1')
    const other = storedConversation(OTHER_REFERENCE, 'agent-2')
    const storage = createStorage({
        loadActivityConversations: vi.fn(async () => [resumed, other]),
        loadProject: vi.fn(async () => ({ files: [CARD_FILE], workingFolder: 'design' })),
        loadProjectRoot: vi.fn(async () => ({ files: [CARD_FILE], workingFolder: 'design' })),
    })
    const service = createDataService()
    service.init({ storage })
    await service.projectLoading.openProject({ branch: 'main', id: 'project' })
    await service.listAgentConversations(context)
    vi.spyOn(dataService, 'listAgentConversations').mockImplementation((listContext) => service.listAgentConversations(listContext))
    vi.spyOn(dataService, 'loadAgentConversation').mockResolvedValue(resumed)

    return resumed
}

/** Replays one for-each run up to its terminal event: the agent closes before the backend persists progress. */
function replayStoppedRun(emit: (event: ActionRunEvent) => void, resumed: AgentConversation, status: 'cancelled' | 'completed' | 'failed') {
    const running = { ...resumed, completedAt: null, status: 'running' as const }
    const closed = { ...running, completedAt: '2026-01-01T00:02:00.000Z', status }
    act(() => {
        emit({ ...eventBase, status: 'running', type: 'run' })
        emit({ ...eventBase, status: 'running', type: 'update', update: { conversation: running, kind: 'agentStarted' } })
        emit({ ...eventBase, status: 'running', type: 'update', update: { kind: 'forEachProgress', processedCount: 3, totalCount: 7 } })
        emit({ ...eventBase, status: 'running', type: 'update', update: { kind: 'forEachProgress', processedCount: 4, totalCount: 7 } })
        emit({ ...eventBase, status, type: 'update', update: { conversation: closed, kind: 'agentClosed', persisted: true } })
        emit({ ...eventBase, status, type: 'run' })
    })
}

async function renderSelectedConversation() {
    const bindingStore = new ActionRunBindingStore(null)
    bindingStores.push(bindingStore)
    const store = new ActionConversationStore(ACTION_ID, context, bindingStore)
    await store.load()
    await store.select('agent-1')
    render(<ForEachProgressIndicator bindingStore={bindingStore} store={store} />, { wrapper: AppThemeProvider })

    return store
}

describe('ForEachProgressIndicator stop flow', () => {
    afterEach(() => {
        cleanup()
        bindingStores.splice(0).forEach((bindingStore) => bindingStore.dispose())
        actionRunRegistry.stop()
        delete window.md2Actions
        configService.clear()
        vi.restoreAllMocks()
    })

    it('keeps the last completed record count after stopping a resumed for-each without a reload', async () => {
        const listeners: Array<(event: ActionRunEvent) => void> = []
        const resumed = await openProject(listeners)
        const store = await renderSelectedConversation()
        const emit = listeners[0]
        if (!emit) throw new Error('Missing action run listener')
        expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()

        replayStoppedRun(emit, resumed, 'cancelled')
        await act(() => store.load())

        expect(screen.getByRole('progressbar')).toHaveAccessibleName('For-each progress: 4 of 7 processed')
        const otherConversation = store.getSnapshot().conversations.find(({ id }) => id === 'agent-2')
        expect(otherConversation?.forEachProgress).toBeUndefined()
    })

    it.each(['completed', 'failed'] as const)('shows no progress after a %s for-each run', async (status) => {
        const listeners: Array<(event: ActionRunEvent) => void> = []
        const resumed = await openProject(listeners)
        const store = await renderSelectedConversation()
        const emit = listeners[0]
        if (!emit) throw new Error('Missing action run listener')

        replayStoppedRun(emit, resumed, status)
        await act(() => store.load())

        expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    })
})
