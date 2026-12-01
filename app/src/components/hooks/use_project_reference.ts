import { useSyncExternalStore } from 'react'
import type { ProjectReference } from '../../data/data_types'
import { dataService, PROJECT_REFERENCE_CHANGED_EVENT, type DataService } from '../../services/data/data_service'

/** Subscribe only to current project reference. */
export function useProjectReference(service: DataService = dataService): ProjectReference | null {
    return useSyncExternalStore(
        (onStoreChange) => {
            service.addEventListener(PROJECT_REFERENCE_CHANGED_EVENT, onStoreChange)

            return () => service.removeEventListener(PROJECT_REFERENCE_CHANGED_EVENT, onStoreChange)
        },
        () => service.getState().project,
        () => service.getState().project,
    )
}
