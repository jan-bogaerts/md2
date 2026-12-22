import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Card, StateConfig } from '../../data/data_types'
import { defaultColumnAccent } from '../../data/data_types'
import { cardCollectionFieldChangedEvent } from '../data/card_events'
import { dialogService } from '../dialog_service'

const testState = vi.hoisted(() => ({
    activeCards: [] as Card[],
    states: [] as StateConfig[],
}))

const fakeDataService = vi.hoisted(() => Object.assign(new EventTarget(), {
    cards: { moveCard: vi.fn() },
    getState: () => ({ snapshot: { activeCards: testState.activeCards } }),
}))

const fakeConfigService = vi.hoisted(() => Object.assign(new EventTarget(), {
    getProjectConfig: () => ({ states: testState.states }),
    setProjectPreference: vi.fn(),
}))

vi.mock('../data/data_service', () => ({ CARD_REMOVED_EVENT: 'cardRemoved', dataService: fakeDataService }))
vi.mock('../config/config_service', () => ({ configService: fakeConfigService }))

const { CardStatusResolutionService } = await import('./card_status_resolution_service')

function card(internalId: string, status: string | null, path = `design/${internalId}.md`): Card {
    return {
        agentConversationErrors: [],
        agentConversations: [],
        content: '',
        hasFrontmatter: true,
        header: { id: internalId.toUpperCase(), internalId, status, title: `Title ${internalId}` },
        isActive: true,
        path,
    } as unknown as Card
}

function state(name: string): StateConfig {
    return { alwaysVisible: false, state: name }
}

function changeCardStatus(internalId: string, status: string | null) {
    testState.activeCards = testState.activeCards.map((activeCard) => (
        activeCard.header.internalId === internalId ? { ...activeCard, header: { ...activeCard.header, status } } : activeCard
    ))
    fakeDataService.dispatchEvent(new Event(cardCollectionFieldChangedEvent('status')))
}

describe('CardStatusResolutionService', () => {
    beforeEach(() => {
        testState.states = [state('ready'), state('active')]
        testState.activeCards = []
        fakeDataService.cards.moveCard.mockReset()
        fakeConfigService.setProjectPreference.mockReset()
        fakeConfigService.setProjectPreference.mockImplementation(async (_key: string, states: StateConfig[]) => {
            testState.states = states
            fakeConfigService.dispatchEvent(new Event('changed'))
        })
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('does not queue a detected card with a configured status', () => {
        const service = new CardStatusResolutionService()
        const readyCard = card('ready-card', 'ready')
        testState.activeCards = [readyCard]

        service.enqueueDetectedCards([readyCard])

        expect(service.getSnapshot()).toBeNull()
    })

    it('queues missing and unconfigured statuses once and shows one card at a time', () => {
        const service = new CardStatusResolutionService()
        const draftCard = card('draft-card', 'draft')
        const missingCard = card('missing-card', null)
        testState.activeCards = [draftCard, missingCard]

        service.enqueueDetectedCards([draftCard, missingCard])
        service.enqueueDetectedCards([draftCard])

        expect(service.getSnapshot()).toEqual({ busy: false, cardId: 'DRAFT-CARD', cardInternalId: 'draft-card', status: 'draft', title: 'Title draft-card' })
        service.ignore()
        expect(service.getSnapshot()?.cardInternalId).toBe('missing-card')
        service.ignore()
        expect(service.getSnapshot()).toBeNull()
    })

    it('dismisses a queued card that is deleted or corrected externally without touching other cards', () => {
        const service = new CardStatusResolutionService()
        const deletedCard = card('deleted-card', 'draft')
        const correctedCard = card('corrected-card', 'draft')
        const otherCard = card('other-card', 'review')
        testState.activeCards = [deletedCard, correctedCard, otherCard]
        service.enqueueDetectedCards([deletedCard, correctedCard, otherCard])

        testState.activeCards = [correctedCard, otherCard]
        fakeDataService.dispatchEvent(new Event('cardRemoved'))
        changeCardStatus('corrected-card', 'ready')

        expect(service.getSnapshot()?.cardInternalId).toBe('other-card')
        expect(testState.activeCards.find(({ header }) => header.internalId === 'other-card')?.header.status).toBe('review')
        expect(fakeDataService.cards.moveCard).not.toHaveBeenCalled()
        expect(fakeConfigService.setProjectPreference).not.toHaveBeenCalled()
    })

    it('ignores a card without changing the card or project configuration', () => {
        const service = new CardStatusResolutionService()
        const draftCard = card('draft-card', 'draft')
        testState.activeCards = [draftCard]
        service.enqueueDetectedCards([draftCard])

        service.ignore()

        expect(service.getSnapshot()).toBeNull()
        expect(testState.activeCards[0].header.status).toBe('draft')
        expect(fakeDataService.cards.moveCard).not.toHaveBeenCalled()
        expect(fakeConfigService.setProjectPreference).not.toHaveBeenCalled()
    })

    it('adds the status as one configured column and dismisses every card it resolves', async () => {
        const service = new CardStatusResolutionService()
        const firstDraft = card('first-draft', 'draft')
        const secondDraft = card('second-draft', 'draft')
        const reviewCard = card('review-card', 'review')
        testState.activeCards = [firstDraft, secondDraft, reviewCard]
        service.enqueueDetectedCards([firstDraft, secondDraft, reviewCard])

        await service.addStatus()

        expect(fakeConfigService.setProjectPreference).toHaveBeenCalledOnce()
        expect(fakeConfigService.setProjectPreference).toHaveBeenCalledWith('project.states', [
            state('ready'),
            state('active'),
            { alwaysVisible: false, color: defaultColumnAccent(2), state: 'draft' },
        ])
        expect(service.getSnapshot()?.cardInternalId).toBe('review-card')
    })

    it('refuses to add a missing status as a configured column', async () => {
        const service = new CardStatusResolutionService()
        const missingCard = card('missing-card', null)
        testState.activeCards = [missingCard]
        service.enqueueDetectedCards([missingCard])

        await expect(service.addStatus()).rejects.toThrow('Cannot add a missing status as a configured column')
        expect(fakeConfigService.setProjectPreference).not.toHaveBeenCalled()
        expect(service.getSnapshot()?.cardInternalId).toBe('missing-card')
    })

    it('moves the card to the end of the selected column using its current path', async () => {
        const service = new CardStatusResolutionService()
        const draftCard = card('draft-card', 'draft')
        testState.activeCards = [card('ready-1', 'ready'), card('ready-2', 'ready'), draftCard]
        service.enqueueDetectedCards([draftCard])
        testState.activeCards = testState.activeCards.map((activeCard) => (
            activeCard === draftCard ? { ...draftCard, path: 'design/renamed.md' } : activeCard
        ))

        await service.changeStatus('ready')

        expect(fakeDataService.cards.moveCard).toHaveBeenCalledWith('design/renamed.md', 'ready', 2)
        expect(service.getSnapshot()).toBeNull()
    })

    it('keeps the dialog available and reports a failed configuration save', async () => {
        const service = new CardStatusResolutionService()
        const reportError = vi.spyOn(dialogService, 'error').mockImplementation(() => ({}) as never)
        const saveError = new Error('config save failed')
        fakeConfigService.setProjectPreference.mockRejectedValueOnce(saveError)
        const draftCard = card('draft-card', 'draft')
        testState.activeCards = [draftCard]
        service.enqueueDetectedCards([draftCard])

        await service.addStatus()

        expect(reportError).toHaveBeenCalledWith(saveError, expect.objectContaining({ fallbackMessage: 'Status could not be added: draft' }))
        expect(service.getSnapshot()).toMatchObject({ busy: false, cardInternalId: 'draft-card' })
    })

    it('keeps the dialog available and reports a failed card status change', async () => {
        const service = new CardStatusResolutionService()
        const reportError = vi.spyOn(dialogService, 'error').mockImplementation(() => ({}) as never)
        const moveError = new Error('card save failed')
        fakeDataService.cards.moveCard.mockRejectedValueOnce(moveError)
        const draftCard = card('draft-card', 'draft')
        testState.activeCards = [draftCard]
        service.enqueueDetectedCards([draftCard])

        await service.changeStatus('ready')

        expect(reportError).toHaveBeenCalledWith(moveError, expect.objectContaining({ fallbackMessage: 'Card status could not be changed: draft-card' }))
        expect(service.getSnapshot()).toMatchObject({ busy: false, cardInternalId: 'draft-card' })
    })

    it('drops queued cards when cleared', () => {
        const service = new CardStatusResolutionService()
        const draftCard = card('draft-card', 'draft')
        testState.activeCards = [draftCard]
        service.enqueueDetectedCards([draftCard])

        service.clear()

        expect(service.getSnapshot()).toBeNull()
    })
})
