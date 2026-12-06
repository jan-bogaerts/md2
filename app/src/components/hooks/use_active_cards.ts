import type { Card } from '../../data/data_types'
import { useSyncExternalStore } from 'react'
import { CARD_COLLECTIONS_CHANGED_EVENT, dataService, type DataService } from '../../services/data/data_service'

const EMPTY_CARDS: Card[] = []

/** Subscribes to the active-card array; repository-file and project-reference updates do not rerender. */
export function useActiveCards(service: DataService = dataService) {
    return useSyncExternalStore(
        (onStoreChange) => {
            service.addEventListener(CARD_COLLECTIONS_CHANGED_EVENT, onStoreChange)

            return () => service.removeEventListener(CARD_COLLECTIONS_CHANGED_EVENT, onStoreChange)
        },
        () => service.getState().snapshot?.activeCards ?? EMPTY_CARDS,
        () => service.getState().snapshot?.activeCards ?? EMPTY_CARDS,
    )
}
