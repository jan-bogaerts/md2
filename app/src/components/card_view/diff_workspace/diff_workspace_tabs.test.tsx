import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiffWorkspaceService } from './diff_workspace_service';
import { DiffWorkspaceTabs } from './diff_workspace_tabs';
import type { DiffWorkspaceEntry, DiffWorkspaceSource } from './diff_workspace_types';

const SCROLLER_WIDTH = 300;
const OVERFLOWING_WIDTH = 800;
const WHEEL_DELTA = 120;
const ENTRIES: DiffWorkspaceEntry[] = [
    { changeType: 'modified', path: 'app/first.ts' },
    { changeType: 'modified', path: 'app/second.ts' },
    { changeType: 'modified', path: 'app/third.ts' },
];

interface WorkspaceHarness {
    loadFile: ReturnType<typeof vi.fn>;
    scroller: HTMLElement;
    workspace: DiffWorkspaceService;
}

interface ObserverRecord {
    callback: IntersectionObserverCallback;
    target: Element | null;
}

const observerRecords: ObserverRecord[] = [];

class IntersectionObserverStub {
    private readonly record: ObserverRecord;

    constructor(callback: IntersectionObserverCallback) {
        this.record = { callback, target: null };
        observerRecords.push(this.record);
    }

    disconnect() {
        this.record.target = null;
    }

    observe(target: Element) {
        this.record.target = target;
    }

    takeRecords() {
        void this.record;
        return [];
    }

    unobserve() {
        this.record.target = null;
    }
}

async function settle() {
    await Promise.resolve();
    await Promise.resolve();
}

async function renderWorkspaceTabs(): Promise<WorkspaceHarness> {
    const workspace = new DiffWorkspaceService();
    const loadFile = vi.fn(async (entry: DiffWorkspaceEntry) => ({
        kind: 'patch' as const,
        result: { commit: 'abc', files: [], patch: `patch ${entry.path}` },
    }));
    const source: DiffWorkspaceSource = { key: 'commit:abc', loadFile, loadManifest: vi.fn(async () => ENTRIES) };

    workspace.setSource(source);
    await settle();
    for (const { path } of ENTRIES) workspace.openFile(path);
    await settle();

    const { container } = render(<DiffWorkspaceTabs workspace={workspace} />);
    const scroller = container.querySelector<HTMLElement>('.MuiTabs-scroller');
    if (!scroller) throw new Error('Expected MUI Tabs scroller');

    return { loadFile, scroller, workspace };
}

function setScrollerLayout(scroller: HTMLElement, scrollWidth: number, scrollLeft = 0) {
    const layout = { scrollLeft };
    Object.defineProperties(scroller, {
        clientWidth: { configurable: true, get: () => SCROLLER_WIDTH },
        scrollLeft: {
            configurable: true,
            get: () => layout.scrollLeft,
            set: (value: number) => { layout.scrollLeft = value; },
        },
        scrollWidth: { configurable: true, get: () => scrollWidth },
    });

    return layout;
}

function reportIntersection(tabName: string, isIntersecting: boolean) {
    const record = observerRecords.find(({ target }) => target?.getAttribute('aria-label') === tabName || target?.textContent === tabName);
    if (!record?.target) throw new Error(`Expected intersection observer for ${tabName}`);
    const entry = { isIntersecting, target: record.target } as IntersectionObserverEntry;
    act(() => record.callback([entry], {} as IntersectionObserver));
}

function scrollButtons() {
    return [...document.querySelectorAll<HTMLElement>('.MuiTabScrollButton-root')];
}

function expectButtonStates(startDisabled: boolean, endDisabled: boolean) {
    const [startButton, endButton] = scrollButtons();
    expect(startButton).toHaveClass('MuiTabScrollButton-root');
    expect(startButton.classList.contains('Mui-disabled')).toBe(startDisabled);
    expect(endButton).toHaveClass('MuiTabScrollButton-root');
    expect(endButton.classList.contains('Mui-disabled')).toBe(endDisabled);
}

describe('DiffWorkspaceTabs', () => {
    beforeEach(() => {
        observerRecords.length = 0;
        vi.stubGlobal('IntersectionObserver', IntersectionObserverStub);
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('shows every available scroll direction without the mobile-hiding class', async () => {
        await renderWorkspaceTabs();

        reportIntersection('Files', true);
        reportIntersection('app/third.ts', false);
        expectButtonStates(true, false);
        expect(scrollButtons().every(button => !button.classList.contains('MuiTabs-scrollButtonsHideMobile'))).toBe(true);

        reportIntersection('Files', false);
        expectButtonStates(false, false);

        reportIntersection('app/third.ts', true);
        expectButtonStates(false, true);
    });

    it('shows no scroll buttons when all tabs fit', async () => {
        await renderWorkspaceTabs();

        reportIntersection('Files', true);
        reportIntersection('app/third.ts', true);

        expect(scrollButtons()).toHaveLength(0);
    });

    it('converts dominant vertical wheel input into horizontal scrolling while overflowing', async () => {
        const { scroller } = await renderWorkspaceTabs();
        const layout = setScrollerLayout(scroller, OVERFLOWING_WIDTH);
        const wheelEvent = new WheelEvent('wheel', { cancelable: true, deltaY: WHEEL_DELTA });

        scroller.dispatchEvent(wheelEvent);

        expect(wheelEvent.defaultPrevented).toBe(true);
        expect(layout.scrollLeft).toBe(WHEEL_DELTA);
    });

    it('preserves native horizontal wheel input', async () => {
        const { scroller } = await renderWorkspaceTabs();
        const layout = setScrollerLayout(scroller, OVERFLOWING_WIDTH);
        const wheelEvent = new WheelEvent('wheel', { cancelable: true, deltaX: WHEEL_DELTA, deltaY: 10 });

        scroller.dispatchEvent(wheelEvent);

        expect(wheelEvent.defaultPrevented).toBe(false);
        expect(layout.scrollLeft).toBe(0);
    });

    it('does not capture wheel input when all tabs fit', async () => {
        const { scroller } = await renderWorkspaceTabs();
        const layout = setScrollerLayout(scroller, SCROLLER_WIDTH);
        const wheelEvent = new WheelEvent('wheel', { cancelable: true, deltaY: WHEEL_DELTA });

        scroller.dispatchEvent(wheelEvent);

        expect(wheelEvent.defaultPrevented).toBe(false);
        expect(layout.scrollLeft).toBe(0);
    });

    it('selects existing tabs without reopening or reloading their files', async () => {
        const user = userEvent.setup();
        const { loadFile, workspace } = await renderWorkspaceTabs();

        await user.click(screen.getByRole('tab', { name: 'app/first.ts' }));
        expect(workspace.getActivePath()).toBe('app/first.ts');
        expect(workspace.getOpenPaths()).toEqual(ENTRIES.map(({ path }) => path));
        expect(loadFile).toHaveBeenCalledTimes(ENTRIES.length);

        fireEvent.click(screen.getByRole('tab', { name: 'Files' }));
        expect(workspace.getActivePath()).toBeNull();
    });
});
