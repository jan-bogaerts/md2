import { Box } from '@mui/material';
import { useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react';
import type { ActionPromptSplitLayoutStore } from './action_prompt_split_layout_store';

/** Resizes start and item prompt editors inside their shared prompt box. */
export function ActionPromptSplitter({ store }: { store: ActionPromptSplitLayoutStore }) {
    const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
        event.preventDefault();
        store.beginResize(event.clientY);
        event.currentTarget.setPointerCapture?.(event.pointerId);
    };
    const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => store.moveResize(event.clientY);
    const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
        store.finishResize();
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    };
    const handleLostPointerCapture = () => store.finishResize();
    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (store.resizeByKey(event.key)) event.preventDefault();
    };

    return (
        <Box
            aria-label="Resize start and item prompts"
            aria-orientation="horizontal"
            aria-valuemax={snapshot.maximum}
            aria-valuemin={snapshot.minimum}
            aria-valuenow={snapshot.value}
            onKeyDown={handleKeyDown}
            onLostPointerCapture={handleLostPointerCapture}
            onPointerCancel={handlePointerUp}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            role="separator"
            sx={{
                bgcolor: snapshot.resizing ? 'primary.main' : 'divider',
                cursor: 'row-resize',
                flexShrink: 0,
                height: '3px',
                touchAction: 'none',
                width: '100%',
                '&:hover, &:focus-visible': { bgcolor: 'primary.main' },
            }}
            tabIndex={0}
        />
    );
}
