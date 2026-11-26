import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActionContext } from '../data/action_context'
import { DEFAULT_CARD_TYPES, type AgentConversation, type Card } from '../data/data_types'
import type { DataService } from './data/data_service'
import { actionService } from './actions/action_service'
import { cardSequenceDraftService } from '../components/actions/run/sequence/card_sequence_draft_service';
import { CardPopupService } from './card_popup_service'
import { dialogService } from './dialog_service'
import { MobileBackDismissService } from './mobile_back_dismiss_service'
import { JsonDataDocument } from './json/json_data_document'

class PopupDataService extends EventTarget {
    cards: Card[] = []
    config = { cardTypes: DEFAULT_CARD_TYPES }
    project: { branch: string, id: string } | null = { branch: 'main', id: 'project-1' }

    getConfig = () => {
        return this.config
    }

    getState() {
        return {
            project: this.project,
            snapshot: { activeCards: this.cards, backgroundCards: [] },
        }
    }
}

const services: CardPopupService[] = []
const originalWindow = window
let testWindow: ReturnType<typeof installTestWindow>

interface TestHistory {
    go: ReturnType<typeof vi.fn>
    pushState: ReturnType<typeof vi.fn>
}

function installTestWindow() {
    const popStateHandlers: Array<() => void> = []
    const history: TestHistory = {
        go: vi.fn(() => queueMicrotask(() => popStateHandlers.forEach((handler) => handler()))),
        pushState: vi.fn(),
    }
    const testWindow = {
        addEventListener: (type: string, handler: () => void) => {
            if (type === 'popstate') popStateHandlers.push(handler)
        },
        history,
    }
    Object.defineProperty(globalThis, 'window', { configurable: true, value: testWindow, writable: true })

    return {
        history,
        pressBack: () => popStateHandlers.forEach((handler) => handler()),
    }
}

async function flushMicrotasks() {
    await Promise.resolve()
    await Promise.resolve()
}

function createService() {
    const owner = new PopupDataService()
    const mobileBackDismissService = new MobileBackDismissService()
    const service = new CardPopupService(owner as unknown as DataService, mobileBackDismissService)
    services.push(service)

    return { mobileBackDismissService, owner, service }
}

function actionContext(cardInternalId: string): ActionContext {
    return { cardInternalId, file: `design/${cardInternalId}.md`, kind: 'card' }
}

function projectActionContext(): ActionContext {
    return { kind: 'project' }
}

function anchor() {
    return document.createElement('button')
}

function card(id: string, internalId: string, title: string, path: string): Card {
    return {
        agentConversationErrors: [], agentConversations: [], content: '', hasFrontmatter: true, isActive: true, path,
        header: {
            affects: [], after: null, agentLogReferences: [], author: null, changedFiles: [], id, internalId,
            owner: null, policy: {}, references: [], status: 'ready', title,
        },
    }
}

function conversation(overrides: Partial<AgentConversation> = {}): AgentConversation {
    return {
        actionId: 'review', cardInternalId: 'card-1', cardPath: 'design/old-card.md', completedAt: '2026-09-19T10:01:00.000Z',
        entries: [], hasExplicitTitle: true, id: 'conversation-1', path: 'design/activity/card__card-1.json#conversation=conversation-1',
        providerSessions: [], startedAt: '2026-09-19T10:00:00.000Z', status: 'completed', title: 'Review', viewed: true,
        ...overrides,
    }
}

beforeEach(() => {
    testWindow = installTestWindow()
})

afterEach(async () => {
    services.forEach((service) => service.setMobileBackDismissEnabled(false))
    services.forEach((service) => service.clear())
    await flushMicrotasks()
    services.length = 0
    actionService.clear()
    vi.restoreAllMocks()
    Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow, writable: true })
})

describe('CardPopupService', () => {
    it('opens separate JSON popups for different documents with the same path', () => {
        const { service } = createService()
        const projectDocument = new JsonDataDocument('records.json', { value: 1 }, false)
        const transientDocument = new JsonDataDocument('records.json', [2], true)
        const projectEntry = service.openJsonData(projectDocument, anchor())

        const transientEntry = service.openJsonData(transientDocument, anchor())

        expect(transientEntry).not.toBe(projectEntry)
        expect(service.getSnapshot().map((entry) => entry.kind === 'json-data' ? entry.document : null))
            .toEqual([projectDocument, transientDocument])
    })

    it('reuses and activates one JSON popup per document instance', () => {
        const { service } = createService()
        const document = new JsonDataDocument('design/data.json', { value: 1 }, false)
        service.openJsonData(document, anchor())
        service.toggleCardDetails('card-1', anchor())
        const jsonEntry = service.getSnapshot()[0]

        const reopened = service.openJsonData(document, anchor())

        expect(reopened).toBe(jsonEntry)
        expect(service.getSnapshot()).toHaveLength(2)
        expect(service.getSnapshot().at(-1)).toBe(jsonEntry)
    })

    it('closes JSON popups for an invalidated document', () => {
        const { service } = createService()
        const document = new JsonDataDocument('design/data.json', { value: 1 }, false)
        service.openJsonData(document, anchor())
        service.toggleCardDetails('card-1', anchor())

        service.closeJsonDataDocument(document)

        expect(service.getSnapshot()).toHaveLength(1)
        expect(service.getSnapshot()[0].kind).toBe('card-details')
    })

    it('keeps mixed popup kinds in one activation order without replacing entries', () => {
        const { service } = createService()
        service.toggleAction(actionContext('card-1'), anchor())
        service.toggleCardDetails('card-1', anchor())
        service.toggleCardDetails('card-2', anchor())
        const [actionEntry, firstDetailsEntry, secondDetailsEntry] = service.getSnapshot()

        service.activate(actionEntry.id)

        expect(service.getSnapshot()).toEqual([firstDetailsEntry, secondDetailsEntry, actionEntry])
        expect(service.getSnapshot()[2]).toBe(actionEntry)
    })

    it('uses independent toggle identities for action and card-details popups', () => {
        const { service } = createService()
        service.toggleAction(actionContext('card-1'), anchor())
        service.toggleCardDetails('card-1', anchor())
        service.toggleCardDetails('card-2', anchor())

        service.toggleCardDetails('card-1', anchor())

        expect(service.getSnapshot().map(({ kind }) => kind)).toEqual(['action', 'card-details'])
        expect(service.getSnapshot()[1]).toMatchObject({ cardInternalId: 'card-2' })
    })

    it('keeps toggle action entries without a requested action run', () => {
        const { service } = createService()

        service.toggleAction(actionContext('card-1'), anchor())

        expect(service.getSnapshot()[0]).toMatchObject({
            kind: 'action',
            requestedActionId: null,
            requestedRunId: null,
        })
    })

    it('opens a requested card action independently from its menu lifetime', () => {
        const { service } = createService()

        service.openAction(actionContext('card-1'), 'review', anchor())

        expect(service.getSnapshot()[0]).toMatchObject({
            context: { cardInternalId: 'card-1' },
            kind: 'action',
            requestedActionId: 'review',
            requestedRunId: null,
        })
    })

    it('replaces and reactivates an existing card action popup for a requested run', () => {
        const { service } = createService()
        service.toggleAction(actionContext('card-1'), anchor())
        const replacedEntry = service.getSnapshot()[0]
        service.toggleAction(actionContext('card-2'), anchor())

        service.openActionRun(actionContext('card-1'), 'review', 'run-7', anchor())

        expect(replacedEntry.fallbackAnchorElement.isConnected).toBe(false)
        expect(service.getSnapshot()).toHaveLength(2)
        expect(service.getSnapshot().at(-1)).toMatchObject({
            context: { cardInternalId: 'card-1' },
            kind: 'action',
            requestedActionId: 'review',
            requestedRunId: 'run-7',
        })
        expect(service.getSnapshot().at(-1)?.id).not.toBe(replacedEntry.id)
    })

    it('opens exact persisted conversation against current renamed card data', () => {
        actionService.loadFromFiles([{
            content: JSON.stringify({ description: 'Review', id: 'review', label: 'Review', prompt: 'Review', type: 'agent' }),
            path: 'actions/review.json',
        }])
        const { owner, service } = createService()
        owner.cards = [card('F-2', 'card-1', 'Renamed card', 'design/renamed-card.md')]
        const persistedConversation = conversation({
            cardInternalId: 'card-1',
            cardPath: 'design/old-card.md',
            path: 'design/activity/card__card-1.json#conversation=conversation-1',
        })

        expect(service.openPersistedConversation(persistedConversation, anchor())).toBe(true)
        expect(service.getSnapshot()[0]).toMatchObject({
            context: { cardInternalId: 'card-1', file: 'design/renamed-card.md', title: 'Renamed card' },
            requestedActionId: 'review',
            requestedConversationPath: persistedConversation.path,
            requestedRunId: null,
        })
    })

    it('opens project-origin persisted conversation in project context', () => {
        actionService.loadFromFiles([{
            content: JSON.stringify({ appliesTo: { kind: 'project' }, description: 'Review', id: 'review', label: 'Review', prompt: 'Review', type: 'agent' }),
            path: 'actions/review.json',
        }])
        const { service } = createService()
        const persistedConversation = conversation({ cardInternalId: null, cardPath: null })

        expect(service.openPersistedConversation(persistedConversation, anchor())).toBe(true)
        expect(service.getSnapshot()[0]).toMatchObject({
            context: { kind: 'project' },
            requestedConversationPath: persistedConversation.path,
        })
    })

    it.each([
        ['missing action', conversation({ actionId: 'missing' }), 'Action no longer exists'],
        ['missing card', conversation({ cardInternalId: 'missing-card' }), 'Card no longer exists'],
    ])('keeps popup closed and reports %s', (_label, persistedConversation, expectedMessage) => {
        if (persistedConversation.actionId === 'review') {
            actionService.loadFromFiles([{
                content: JSON.stringify({ description: 'Review', id: 'review', label: 'Review', prompt: 'Review', type: 'agent' }),
                path: 'actions/review.json',
            }])
        }
        const reportWarning = vi.spyOn(dialogService, 'warning')
        const { service } = createService()

        expect(service.openPersistedConversation(persistedConversation, anchor())).toBe(false)
        expect(service.getSnapshot()).toEqual([])
        expect(reportWarning).toHaveBeenCalledWith(expect.stringContaining(expectedMessage), {title: 'Pinned conversation unavailable'})
    })

    it('selects worktree diff and activates an existing card-details entry', () => {
        const { service } = createService()
        service.toggleCardDetails('card-1', anchor())
        const firstEntry = service.getSnapshot()[0]
        service.toggleAction(actionContext('card-2'), anchor())

        service.openWorktreeDiff('card-1', anchor())

        expect(service.getSnapshot()).toHaveLength(2)
        expect(service.getSnapshot().at(-1)).toMatchObject({
            diffSelection: { kind: 'worktree' },
            id: firstEntry.id,
            kind: 'card-details',
        })
    })

    it('shows existing card details without toggling them closed', () => {
        const { service } = createService()
        const firstAnchor = anchor()
        service.showCardDetails('card-1', firstAnchor)
        const firstEntry = service.getSnapshot()[0]
        service.toggleAction(actionContext('card-2'), anchor())

        service.showCardDetails('card-1', anchor())

        expect(service.getSnapshot()).toHaveLength(2)
        expect(service.getSnapshot().at(-1)).toMatchObject({ id: firstEntry.id, kind: 'card-details' })
    })

    it('closes only matching card details by stable identity', () => {
        const { service } = createService()
        service.toggleAction(actionContext('card-1'), anchor())
        service.toggleCardDetails('card-1', anchor())
        service.toggleCardDetails('card-2', anchor())

        service.closeCardDetailsByInternalId('card-1')

        expect(service.getSnapshot().map(({ kind }) => kind)).toEqual(['action', 'card-details'])
        expect(service.getSnapshot()[1]).toMatchObject({ cardInternalId: 'card-2' })
    })

    it('closes card details on board exit while preserving action popups', () => {
        const { service } = createService()
        service.toggleAction(actionContext('card-1'), anchor())
        service.toggleCardDetails('card-1', anchor())

        service.closeCardDetails()

        expect(service.getSnapshot()).toHaveLength(1)
        expect(service.getSnapshot()[0]).toMatchObject({ kind: 'action' })
    })

    it('clears all popup kinds when project identity changes', () => {
        const { owner, service } = createService()
        const changed = vi.fn()
        service.addEventListener('changed', changed)
        service.toggleAction(actionContext('card-1'), anchor())
        service.toggleCardDetails('card-1', anchor())
        owner.project = { branch: 'feature', id: 'project-1' }

        owner.dispatchEvent(new Event('changed'))

        expect(service.getSnapshot()).toEqual([])
        expect(changed).toHaveBeenCalledTimes(3)
    })

    it('toggles a project popup open and closed without duplicating its entry', () => {
        const { service } = createService()

        service.toggleAction(projectActionContext(), anchor())

        expect(service.getSnapshot()).toHaveLength(1)
        expect(service.getSnapshot()[0]).toMatchObject({ context: { kind: 'project' }, kind: 'action' })

        service.toggleAction(projectActionContext(), anchor())

        expect(service.getSnapshot()).toEqual([])
    })

    it('closes a project popup by context and stays a no-op when none is open', () => {
        const { service } = createService()

        service.closeAction(projectActionContext())

        expect(service.getSnapshot()).toEqual([])

        service.toggleAction(projectActionContext(), anchor())
        service.toggleAction(actionContext('card-1'), anchor())
        service.closeAction(projectActionContext())

        expect(service.getSnapshot()).toHaveLength(1)
        expect(service.getSnapshot()[0]).toMatchObject({ context: { cardInternalId: 'card-1' } })

        service.closeAction(projectActionContext())

        expect(service.getSnapshot()).toHaveLength(1)
    })

    it('still rejects a card action popup without a card internal ID', () => {
        const { service } = createService()

        expect(() => service.toggleAction({ kind: 'card' }, anchor()))
            .toThrow('Cannot open a card action popup without a card internal ID')
    })

    it('raises a project popup above card popups on activation', () => {
        const { service } = createService()
        service.toggleAction(projectActionContext(), anchor())
        const projectEntry = service.getSnapshot()[0]
        service.toggleAction(actionContext('card-1'), anchor())

        service.activate(projectEntry.id)

        expect(service.getSnapshot().at(-1)).toBe(projectEntry)
    })

    it('clears a project popup when project identity changes', () => {
        const { owner, service } = createService()
        service.toggleAction(projectActionContext(), anchor())
        owner.project = { branch: 'feature', id: 'project-1' }

        owner.dispatchEvent(new Event('changed'))

        expect(service.getSnapshot()).toEqual([])
    })

    it('registers only while mobile back dismissal is enabled', async () => {
        const { mobileBackDismissService, service } = createService()
        service.toggleCardDetails('card-1', anchor())

        expect(mobileBackDismissService.getRegistrationCount()).toBe(0)

        service.setMobileBackDismissEnabled(true)
        expect(mobileBackDismissService.getRegistrationCount()).toBe(1)

        service.setMobileBackDismissEnabled(false)
        await flushMicrotasks()
        expect(mobileBackDismissService.getRegistrationCount()).toBe(0)

        service.setMobileBackDismissEnabled(true)
        expect(mobileBackDismissService.getRegistrationCount()).toBe(1)
    })

    it('closes the current top popup after activation on each back press', async () => {
        const { mobileBackDismissService, service } = createService()
        service.setMobileBackDismissEnabled(true)
        service.toggleCardDetails('card-1', anchor())
        service.toggleCardDetails('card-2', anchor())
        const [firstEntry, secondEntry] = service.getSnapshot()
        service.activate(firstEntry.id)

        testWindow.pressBack()
        await flushMicrotasks()

        expect(service.getSnapshot()).toEqual([secondEntry])
        expect(mobileBackDismissService.getRegistrationCount()).toBe(1)

        testWindow.pressBack()
        await flushMicrotasks()

        expect(service.getSnapshot()).toEqual([])
        expect(mobileBackDismissService.getRegistrationCount()).toBe(0)
    })

    it('returns several registrations in one history move when popups clear', async () => {
        const { mobileBackDismissService, service } = createService()
        service.setMobileBackDismissEnabled(true)
        service.toggleCardDetails('card-1', anchor())
        service.toggleCardDetails('card-2', anchor())

        service.clear()
        await flushMicrotasks()

        expect(mobileBackDismissService.getRegistrationCount()).toBe(0)
        expect(testWindow.history.go).toHaveBeenCalledExactlyOnceWith(-2)
    })

    it('returns popup registrations when project identity changes', async () => {
        const { owner, service, mobileBackDismissService } = createService()
        service.setMobileBackDismissEnabled(true)
        service.toggleCardDetails('card-1', anchor())
        owner.project = { branch: 'feature', id: 'project-1' }

        owner.dispatchEvent(new Event('changed'))
        await flushMicrotasks()

        expect(service.getSnapshot()).toEqual([])
        expect(mobileBackDismissService.getRegistrationCount()).toBe(0)
    })
})

describe('CardPopupService cycle', () => {
    function createThreePopups() {
        const context = createService()
        context.service.toggleAction(actionContext('card-1'), anchor())
        context.service.toggleCardDetails('card-2', anchor())
        context.service.openSequence(anchor())

        return { ...context, entries: context.service.getSnapshot() }
    }

    it('moves the bottom popup to the top when cycling forward', () => {
        const { entries, service } = createThreePopups()
        const [actionEntry, detailsEntry, sequenceEntry] = entries

        expect(service.cycle(1)).toBe(true)
        expect(service.getSnapshot()).toEqual([detailsEntry, sequenceEntry, actionEntry])

        service.cycle(1)
        service.cycle(1)
        expect(service.getSnapshot()).toEqual(entries)
    })

    it('moves the top popup to the bottom when cycling backward', () => {
        const { entries, service } = createThreePopups()
        const [actionEntry, detailsEntry, sequenceEntry] = entries

        expect(service.cycle(-1)).toBe(true)
        expect(service.getSnapshot()).toEqual([sequenceEntry, actionEntry, detailsEntry])
    })

    it('requests focus for the new top popup only, after announcing the reorder', () => {
        const { entries, service } = createThreePopups()
        const events: string[] = []
        const recordChanged = () => events.push('changed')
        service.addEventListener('changed', recordChanged)
        entries.forEach(({ id }) => service.addEventListener(`focusRequested:${id}`, () => events.push(id)))

        service.cycle(1)

        expect(events).toEqual(['changed', entries[0].id])
    })

    it('does nothing with fewer than two popups', () => {
        const { service } = createService()
        const listener = vi.fn()
        service.addEventListener('changed', listener)

        expect(service.cycle(1)).toBe(false)

        service.toggleCardDetails('card-1', anchor())
        const [entry] = service.getSnapshot()
        listener.mockClear()
        service.addEventListener(`focusRequested:${entry.id}`, listener)

        expect(service.cycle(-1)).toBe(false)
        expect(listener).not.toHaveBeenCalled()
    })
})

describe('sequence popup stack', () => {
    it('preserves draft across activation and clears it on dismissal and project change', () => {
        const { owner, service } = createService();
        service.openSequence(anchor());
        const sequenceEntry = service.getSnapshot()[0];
        cardSequenceDraftService.addCard('sequence-card');
        service.toggleCardDetails('other-card', anchor());
        service.activate(sequenceEntry.id);
        expect(cardSequenceDraftService.getSnapshot().cardInternalIds).toEqual(['sequence-card']);
        expect(service.getSnapshot().at(-1)?.kind).toBe('sequence');
        service.close(sequenceEntry.id);
        expect(cardSequenceDraftService.getSnapshot().open).toBe(false);
        expect(service.getSnapshot().map(({ kind }) => kind)).toEqual(['card-details']);
        service.openSequence(anchor());
        owner.project = { branch: 'next', id: 'project-1' };
        owner.dispatchEvent(new Event('changed'));
        expect(service.getSnapshot()).toEqual([]);
        expect(cardSequenceDraftService.getSnapshot().open).toBe(false);
    });
});
