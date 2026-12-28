import { useSyncExternalStore } from 'react';
import {
    SENTRY_DRAFT_CHANGED_EVENT,
    sentryConnectionService,
    type SentryConnectionService,
} from '../../services/sentry/sentry_connection_service';
import type { SentryProjectSettings } from '../../services/sentry/sentry_types';

/** Subscribes to the unsaved Sentry settings draft owned by the connection service. */
export function useSentryDraft(service: SentryConnectionService = sentryConnectionService): SentryProjectSettings {
    return useSyncExternalStore(
        (onStoreChange) => {
            service.addEventListener(SENTRY_DRAFT_CHANGED_EVENT, onStoreChange);

            return () => service.removeEventListener(SENTRY_DRAFT_CHANGED_EVENT, onStoreChange);
        },
        () => service.getDraft(),
        () => service.getDraft(),
    );
}
