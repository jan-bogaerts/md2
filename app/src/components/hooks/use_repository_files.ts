import { useSyncExternalStore } from 'react'
import {
    dataService,
    REPOSITORY_FILES_CHANGED_EVENT,
    type DataService,
} from '../../services/data/data_service'

/** Subscribes to service-owned repository paths without observing unrelated project state. */
export function useRepositoryFiles(service: DataService = dataService): string[] {
    return useSyncExternalStore(
        (onStoreChange) => {
            service.addEventListener(REPOSITORY_FILES_CHANGED_EVENT, onStoreChange)

            return () => service.removeEventListener(REPOSITORY_FILES_CHANGED_EVENT, onStoreChange)
        },
        () => service.getRepositoryFiles(),
        () => service.getRepositoryFiles(),
    )
}
