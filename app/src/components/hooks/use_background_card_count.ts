import { useSyncExternalStore } from 'react'
import { CARD_COLLECTIONS_CHANGED_EVENT, dataService, type DataService } from '../../services/data/data_service'

/** Subscribes to background-card count without observing card contents or repository files. */
export function useBackgroundCardCount(service: DataService = dataService) {
    return useSyncExternalStore(
        (onStoreChange) => {
            service.addEventListener(CARD_COLLECTIONS_CHANGED_EVENT, onStoreChange)

            return () => service.removeEventListener(CARD_COLLECTIONS_CHANGED_EVENT, onStoreChange)
        },
        () => service.getState().snapshot?.backgroundCards.length ?? 0,
        () => service.getState().snapshot?.backgroundCards.length ?? 0,
    )
}
