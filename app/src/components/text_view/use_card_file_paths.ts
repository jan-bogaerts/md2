import { useCallback, useSyncExternalStore } from 'react';
import type { Card } from '../../data/data_types';
import { cardFieldChangedEvent, dataService } from '../../services/data/data_service';

/** File lists change independently while the open document keeps the same card. */
export function useCardFilePaths(card: Card | null, field: 'affects' | 'changedFiles') {
    const path = card?.path;
    const subscribe = useCallback((notify: () => void) => {
        if (!path) return () => {};
        const event = cardFieldChangedEvent(path, field);
        dataService.addEventListener(event, notify);
        return () => dataService.removeEventListener(event, notify);
    }, [field, path]);
    const getSnapshot = () => card?.header[field];

    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot) ?? [];
}
