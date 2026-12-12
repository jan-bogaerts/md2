import type { Card } from '../../data/data_types'
import { defaultColumnAccent } from '../../data/data_types'
import { statusOf } from '../../data/card_ordering'
import { configService } from '../config/config_service'
import { cardCollectionFieldChangedEvent } from '../data/card_events'
import { CARD_REMOVED_EVENT, dataService } from '../data/data_service'
import { dialogService } from '../dialog_service'
import { register } from '../service_injector'

const CHANGED_EVENT = 'changed'
const CARD_STATUS_CHANGED_EVENT = cardCollectionFieldChangedEvent('status')
const CARD_TITLE_CHANGED_EVENT = cardCollectionFieldChangedEvent('title')

/** The card currently waiting for a status resolution choice. */
export interface CardStatusResolutionSnapshot {
    busy: boolean
    cardId: string
    cardInternalId: string
    status: string | null
    title: string
}

function configuredStates() {
    return configService.getProjectConfig().states
}

/** Whether the card status has a configured board column. */
export function hasConfiguredStatus(status: string | null) {
    return !!status && configuredStates().some(({ state }) => state === status)
}

function findActiveCard(cardInternalId: string) {
    return dataService.getState().snapshot?.activeCards.find((card) => card.header.internalId === cardInternalId) ?? null
}

function isSameSnapshot(first: CardStatusResolutionSnapshot | null, second: CardStatusResolutionSnapshot | null) {
    if (first === second) return true
    if (!first || !second) return false

    return first.busy === second.busy
        && first.cardId === second.cardId
        && first.cardInternalId === second.cardInternalId
        && first.status === second.status
        && first.title === second.title
}

/**
 * Queues newly detected active cards whose status has no configured board column and
 * resolves them one at a time by card internal ID.
 */
export class CardStatusResolutionService extends EventTarget {
    private busy = false
    private queue: string[] = []
    private snapshot: CardStatusResolutionSnapshot | null = null
    private subscribed = false
    private readonly handleSourceChanged = () => this.refresh()

    constructor() {
        super()
        register('cardStatusResolutionService', this)
    }

    readonly getSnapshot = () => this.snapshot

    readonly subscribe = (listener: () => void) => {
        this.addEventListener(CHANGED_EVENT, listener)

        return () => this.removeEventListener(CHANGED_EVENT, listener)
    }

    /** Queues detected cards whose status is missing or not configured; ignores already queued cards. */
    enqueueDetectedCards(cards: Card[]) {
        for (const { header } of cards) {
            const { internalId, status } = header
            if (!internalId || hasConfiguredStatus(status) || this.queue.includes(internalId)) continue

            this.queue.push(internalId)
        }
        this.refresh()
    }

    /** Drops every queued card, used when the project changes. */
    clear() {
        this.queue = []
        this.busy = false
        this.refresh()
    }

    /** Keeps the current card out of the board without changing it or the project configuration. */
    ignore() {
        const current = this.requireCurrent()
        this.remove(current.cardInternalId)
    }

    /** Appends the current card status as a configured column and persists the project configuration. */
    async addStatus() {
        const { status } = this.requireCurrent()
        if (!status) throw new Error('Cannot add a missing status as a configured column')

        const states = configuredStates()
        const stateConfig = { alwaysVisible: false, color: defaultColumnAccent(states.length), state: status }
        await this.runBusy(async () => {
            await configService.setProjectPreference('project.states', [...states, stateConfig])
        }, `Status could not be added: ${status}`)
    }

    /** Moves the current card to the end of a configured status column. */
    async changeStatus(targetStatus: string) {
        const { cardInternalId } = this.requireCurrent()
        if (!hasConfiguredStatus(targetStatus)) throw new Error(`Cannot move a card to an unconfigured status: ${targetStatus}`)

        await this.runBusy(async () => {
            const card = findActiveCard(cardInternalId)
            if (!card) throw new Error(`Card is no longer available: ${cardInternalId}`)

            const activeCards = dataService.getState().snapshot?.activeCards ?? []
            const targetIndex = activeCards.filter((activeCard) => statusOf(activeCard) === targetStatus).length
            await dataService.cards.moveCard(card.path, targetStatus, targetIndex)
            this.remove(cardInternalId)
        }, `Card status could not be changed: ${cardInternalId}`)
    }

    private async runBusy(operation: () => Promise<void>, fallbackMessage: string) {
        this.busy = true
        this.refresh()
        try {
            await operation()
        } catch (error) {
            dialogService.error(error, { fallbackMessage })
        } finally {
            this.busy = false
            this.refresh()
        }
    }

    private requireCurrent() {
        if (!this.snapshot) throw new Error('No card status resolution is open')

        return this.snapshot
    }

    private remove(cardInternalId: string) {
        this.queue = this.queue.filter((queuedId) => queuedId !== cardInternalId)
        this.refresh()
    }

    /** Drops queued cards that disappeared or got a configured status, then publishes the head entry. */
    private refresh() {
        const remaining: string[] = []
        let head: Card | null = null
        for (const cardInternalId of this.queue) {
            const card = findActiveCard(cardInternalId)
            if (!card || hasConfiguredStatus(card.header.status)) continue

            remaining.push(cardInternalId)
            head ??= card
        }
        this.queue = remaining
        this.updateSubscription()

        const nextSnapshot = head ? {
            busy: this.busy,
            cardId: head.header.id,
            cardInternalId: remaining[0],
            status: head.header.status || null,
            title: head.header.title,
        } : null
        if (isSameSnapshot(this.snapshot, nextSnapshot)) return

        this.snapshot = nextSnapshot
        this.dispatchEvent(new Event(CHANGED_EVENT))
    }

    /** Listens to card and configuration changes only while cards are queued. */
    private updateSubscription() {
        const shouldSubscribe = this.queue.length > 0
        if (shouldSubscribe === this.subscribed) return

        this.subscribed = shouldSubscribe
        if (shouldSubscribe) {
            dataService.addEventListener(CARD_REMOVED_EVENT, this.handleSourceChanged)
            dataService.addEventListener(CARD_STATUS_CHANGED_EVENT, this.handleSourceChanged)
            dataService.addEventListener(CARD_TITLE_CHANGED_EVENT, this.handleSourceChanged)
            configService.addEventListener(CHANGED_EVENT, this.handleSourceChanged)
            return
        }

        dataService.removeEventListener(CARD_REMOVED_EVENT, this.handleSourceChanged)
        dataService.removeEventListener(CARD_STATUS_CHANGED_EVENT, this.handleSourceChanged)
        dataService.removeEventListener(CARD_TITLE_CHANGED_EVENT, this.handleSourceChanged)
        configService.removeEventListener(CHANGED_EVENT, this.handleSourceChanged)
    }
}

export const cardStatusResolutionService = new CardStatusResolutionService()
