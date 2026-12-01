import { useSyncExternalStore } from 'react'
import { CARD_COLLECTIONS_CHANGED_EVENT, dataService, type DataService } from '../../services/data/data_service'

/** Subscribes to active-card count without observing card contents or background files. */
export function useActiveCardCount(service: DataService = dataService) {
    return useSyncExternalStore(
        (onStoreChange) => {
            service.addEventListener(CARD_COLLECTIONS_CHANGED_EVENT, onStoreChange)

            return () => service.removeEventListener(CARD_COLLECTIONS_CHANGED_EVENT, onStoreChange)
        },
        () => service.getState().snapshot?.activeCards.length ?? 0,
        () => service.getState().snapshot?.activeCards.length ?? 0,
    )
}
