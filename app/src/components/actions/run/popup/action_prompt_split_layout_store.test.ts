import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionPromptSplitLayoutStore } from './action_prompt_split_layout_store';

const STORAGE_KEY = 'md2.actionPromptSplitRatio';

function attach(store: ActionPromptSplitLayoutStore, height = 200) {
    const container = document.createElement('div');
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({ height } as DOMRect);
    store.attachContainer(container);

    return container;
}

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('ActionPromptSplitLayoutStore', () => {
    it('resizes by pointer and keyboard within bounds and persists the ratio', () => {
        const store = new ActionPromptSplitLayoutStore();
        attach(store);
        store.beginResize(100);
        store.moveResize(140);
        store.finishResize();
        expect(store.getSnapshot().startFraction).toBe(0.7);
        expect(window.localStorage.getItem(STORAGE_KEY)).toBe('0.7');
        store.resizeByKey('ArrowDown');
        store.resizeByKey('ArrowDown');
        store.resizeByKey('ArrowDown');
        expect(store.getSnapshot().startFraction).toBe(0.8);
        expect(store.resizeByKey('Enter')).toBe(false);
    });

    it('restores the persisted ratio for another popup store', () => {
        window.localStorage.setItem(STORAGE_KEY, '0.65');
        const store = new ActionPromptSplitLayoutStore();

        attach(store);

        expect(store.getSnapshot().startFraction).toBe(0.65);
    });
});
