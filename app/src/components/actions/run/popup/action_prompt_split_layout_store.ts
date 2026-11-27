import { applicationStorage } from '../../../../services/storage/application_storage';

const DEFAULT_START_FRACTION = 0.5;
const MAXIMUM_START_FRACTION = 0.8;
const MINIMUM_START_FRACTION = 0.2;
const RESIZE_STEP = 0.05;
const STORAGE_KEY = 'md2.actionPromptSplitRatio';

interface ActionPromptSplitLayoutSnapshot {
    maximum: number;
    minimum: number;
    resizing: boolean;
    startFraction: number;
    value: number;
}

function clampFraction(fraction: number) {
    return Math.min(Math.max(fraction, MINIMUM_START_FRACTION), MAXIMUM_START_FRACTION);
}

function readStoredFraction() {
    const stored = applicationStorage.getItem(STORAGE_KEY);
    if (stored === null) return DEFAULT_START_FRACTION;
    const fraction = Number.parseFloat(stored);

    return Number.isFinite(fraction) ? clampFraction(fraction) : DEFAULT_START_FRACTION;
}

/** Owns persisted vertical allocation between start and item prompt editors. */
export class ActionPromptSplitLayoutStore extends EventTarget {
    private container: HTMLElement | null = null;
    private pointerStart: { fraction: number; height: number; y: number } | null = null;
    private startFraction = DEFAULT_START_FRACTION;
    private snapshot = this.createSnapshot();

    readonly getSnapshot = () => this.snapshot;

    readonly subscribe = (listener: () => void) => {
        this.addEventListener('promptSplitLayout', listener);

        return () => this.removeEventListener('promptSplitLayout', listener);
    };

    attachContainer = (container: HTMLElement | null) => {
        this.container = container;
        if (!container) return;
        this.startFraction = readStoredFraction();
        this.publish();
    };

    beginResize(y: number) {
        const height = this.container?.getBoundingClientRect().height ?? 0;
        if (height <= 0) return;
        this.pointerStart = { fraction: this.startFraction, height, y };
        this.publish();
    }

    moveResize(y: number) {
        if (!this.pointerStart) return;
        this.setFraction(this.pointerStart.fraction + (y - this.pointerStart.y) / this.pointerStart.height);
    }

    finishResize() {
        if (!this.pointerStart) return;
        this.pointerStart = null;
        this.persist();
        this.publish();
    }

    resizeByKey(key: string) {
        if (key !== 'ArrowDown' && key !== 'ArrowUp') return false;
        this.setFraction(this.startFraction + (key === 'ArrowDown' ? RESIZE_STEP : -RESIZE_STEP));
        this.persist();

        return true;
    }

    private setFraction(fraction: number) {
        this.startFraction = clampFraction(fraction);
        this.publish();
    }

    private persist() {
        applicationStorage.setItem(STORAGE_KEY, String(this.startFraction));
    }

    private createSnapshot(): ActionPromptSplitLayoutSnapshot {
        return {
            maximum: MAXIMUM_START_FRACTION * 100,
            minimum: MINIMUM_START_FRACTION * 100,
            resizing: !!this.pointerStart,
            startFraction: this.startFraction,
            value: Math.round(this.startFraction * 100),
        };
    }

    private publish() {
        const next = this.createSnapshot();
        if (Object.keys(next).every((key) => (
            next[key as keyof ActionPromptSplitLayoutSnapshot]
            === this.snapshot[key as keyof ActionPromptSplitLayoutSnapshot]
        ))) return;
        this.snapshot = next;
        this.dispatchEvent(new Event('promptSplitLayout'));
    }
}
