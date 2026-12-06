import { useSyncExternalStore } from 'react'
import { dataService } from '../../services/data/data_service'
import {
    RELEASE_COMPLETION_PHASE_CHANGED_EVENT,
    type ReleaseCompletionPhase,
    type ReleaseOperations,
} from '../../services/release_operations'

/** Subscribes only to release-completion progress. */
export function useReleaseCompletionPhase(
    releaseOperations: ReleaseOperations = dataService.releases,
): ReleaseCompletionPhase | null {
    return useSyncExternalStore(
        (onStoreChange) => {
            releaseOperations.addEventListener(RELEASE_COMPLETION_PHASE_CHANGED_EVENT, onStoreChange)

            return () => releaseOperations.removeEventListener(RELEASE_COMPLETION_PHASE_CHANGED_EVENT, onStoreChange)
        },
        () => releaseOperations.getReleaseCompletionPhase(),
        () => releaseOperations.getReleaseCompletionPhase(),
    )
}
