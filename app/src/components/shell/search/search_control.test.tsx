import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardHeader, Card, ProjectSnapshot } from '../../../data/data_types'
import { actionService } from '../../../services/actions/action_service'
import { cardPopupService } from '../../../services/card_popup_service';
import { dataService } from '../../../services/data/data_service'
import { ACTIONS_CHANGED_EVENT } from '../../../services/actions/action_service_events'
import { workspaceNavigationService } from '../../../services/project/workspace_navigation_service'
import { workspaceViewService } from '../../../services/project/workspace_view_service'
import { searchOpenService } from '../../../services/search/search_open_service'
import { DialogDisplay } from '../../dialog_display'
import { AppThemeProvider } from '../../../theme/theme_provider'
import { SearchControl } from './search_control'

function makeHeader(overrides: Partial<CardHeader> = {}): CardHeader {
    return {
        affects: [],
        after: null,
        agentLogReferences: [],
        changedFiles: [],
        author: null,
        id: 'F-1',
        internalId: null,
        owner: null,
        policy: {},
        references: [],
        status: null,
        title: 'Untitled',
        ...overrides,
    }
}

function makeCard(path: string, content: string, header: Partial<CardHeader>, isActive: boolean): Card {
    return {
        agentConversationErrors: [], agentConversations: [], content, hasFrontmatter: true,
        header: makeHeader(header), isActive, path,
    }
}

const snapshot: ProjectSnapshot = {
    activeCards: [
        makeCard('design/F-1-alpha.md', '# Alpha\n\nBody of alpha.', { id: 'F-1', title: 'Alpha feature' }, true),
        makeCard('design/F-2-beta.md', '# Beta\n\nBody with secret keyword.', { id: 'F-2', title: 'Beta feature' }, true),
    ],
    backgroundCards: [
        makeCard(
            'design/history/note.md',
            '# Note\n\nHidden secret text.',
            { id: 'H-1', internalId: 'released-note', title: 'History note', status: 'released' },
            false,
        ),
        makeCard(
            'design/archived/old.md',
            '# Old\n\nArchived body text.',
            { id: 'A-1', internalId: 'archived-note', title: 'Archived note', status: 'archived' },
            false,
        ),
        makeCard(
            'design/history/regular.md',
            '# Regular\n\nOrdinary background body.',
            { id: 'D-1', title: 'Regular document' },
            false,
        ),
        makeCard(
            'design/history-old/prefixed.md',
            '# Prefixed\n\nSibling folder body.',
            { id: 'D-2', internalId: 'prefixed-document', title: 'Prefixed document' },
            false,
        ),
    ],
    repositoryFiles: [],
    workingFolder: 'design',
}

vi.mock('../../hooks/use_project_config', () => ({useProjectConfig: () => ({ archivedFolder: 'design/archived', releasesFolder: 'design/history' })}))

function focusSearch() {
    fireEvent.focus(screen.getByRole('textbox', { name: 'Search project' }))
}

function changeQuery(value: string) {
    focusSearch()
    fireEvent.change(screen.getByRole('textbox', { name: 'Search project' }), { target: { value } })
}

function advanceSearchDelay() {
    act(() => vi.advanceTimersByTime(800))
}

async function waitForSearchDelay() {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 800)))
}

function typeQuery(value: string) {
    vi.useFakeTimers()
    changeQuery(value)
    advanceSearchDelay()
    vi.useRealTimers()
}

function setClientPlatform(platform: string, userAgent: string) {
    Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: userAgent })
    Object.defineProperty(window.navigator, 'userAgentData', { configurable: true, value: { platform } })
}

describe('SearchControl', () => {
    beforeEach(() => {
        vi.spyOn(dataService, 'getState').mockReturnValue({ project: null, runningAgents: [], snapshot })
    })
    afterEach(cleanup)
    afterEach(() => {
        vi.mocked(dataService.getState).mockRestore()
        cardPopupService.clear();
        actionService.clear()
        workspaceViewService.setViewMode('cards')
        window.localStorage.removeItem('search-panel-results-size')
        Reflect.deleteProperty(window.navigator, 'userAgent')
        Reflect.deleteProperty(window.navigator, 'userAgentData')
    })

    it('shows the Windows shortcut in the collapsed launcher and expanded panel', () => {
        setClientPlatform('Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
        render(<SearchControl />)

        expect(screen.getByText('Ctrl+Shift+F')).toBeInTheDocument()
        focusSearch()

        expect(screen.getByText('Ctrl+Shift+F')).toBeInTheDocument()
    })

    it('shows the Apple shortcut in the collapsed launcher and expanded panel', () => {
        setClientPlatform('macOS', 'Mozilla/5.0 (Macintosh)')
        render(<SearchControl />)

        expect(screen.getByText('⌘⇧F')).toBeInTheDocument()
        focusSearch()

        expect(screen.getByText('⌘⇧F')).toBeInTheDocument()
    })

    it.each([
        ['full', 'Search cards…'], ['search', 'Search'], ['shortcut', ''],
    ] as const)('keeps the complete shortcut in the %s launcher', (presentation, placeholder) => {
        setClientPlatform('Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
        render(<SearchControl presentation={presentation} />);

        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveAttribute('placeholder', placeholder);
        expect(screen.getByText('Ctrl+Shift+F')).toBeVisible();
    });

    it.each(['full', 'search', 'shortcut'] as const)('opens editable search when clicking the keycap in the %s launcher', async (presentation) => {
        const user = userEvent.setup();
        setClientPlatform('Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
        render(<SearchControl presentation={presentation} />);

        await user.click(screen.getByText('Ctrl+Shift+F'));

        const editableField = screen.getAllByRole('textbox', { name: 'Search project' }).find((element) => !element.hasAttribute('readonly'));
        expect(editableField).toHaveFocus();
    });

    it('opens editable search from the narrow icon with a pointer', async () => {
        const user = userEvent.setup();
        render(<SearchControl presentation="icon" />);

        expect(screen.queryByRole('textbox', { name: 'Search project' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Search' }));

        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveFocus();
        expect(screen.getByRole('dialog', { name: 'Search dropdown' })).toBeInTheDocument();
    });

    it.each(['shortcut', 'icon'] as const)('opens editable search from the keyboard in the %s presentation', (presentation) => {
        render(<SearchControl presentation={presentation} />);

        act(() => searchOpenService.requestOpen());

        const editableField = screen.getAllByRole('textbox', { name: 'Search project' }).find((element) => !element.hasAttribute('readonly'));
        expect(editableField).toHaveFocus();
    });

    it('keeps the entered query when resizing from the inline field to the icon popover', async () => {
        const user = userEvent.setup();
        const { rerender } = render(<SearchControl presentation="full" />);
        await user.click(screen.getByRole('textbox', { name: 'Search project' }));
        await user.type(screen.getByRole('textbox', { name: 'Search project' }), 'Beta');
        await waitForSearchDelay();

        rerender(<SearchControl presentation="icon" />);

        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveValue('Beta');
        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveFocus();
    });

    it('keeps shortcut search closed after Escape and reopens it from the launcher', async () => {
        const user = userEvent.setup();
        render(<SearchControl presentation="shortcut" />);
        await user.click(screen.getByRole('textbox', { name: 'Search project' }));

        await user.keyboard('{Escape}');

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search dropdown' })).not.toBeInTheDocument());
        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveAttribute('readonly');
        expect(screen.getByRole('textbox', { name: 'Search project' })).not.toHaveFocus();

        await user.click(screen.getByRole('textbox', { name: 'Search project' }));

        expect(screen.getByRole('dialog', { name: 'Search dropdown' })).toBeInTheDocument();
    });

    it('keeps the query and its results when resizing between inline and popover search', async () => {
        const user = userEvent.setup();
        const { rerender } = render(<SearchControl presentation="full" />);
        await user.click(screen.getByRole('textbox', { name: 'Search project' }));
        await user.type(screen.getByRole('textbox', { name: 'Search project' }), 'Beta');
        await waitForSearchDelay();

        rerender(<SearchControl presentation="icon" />);

        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveValue('Beta');
        expect(screen.getByRole('button', { name: /Beta feature/ })).toBeInTheDocument();

        rerender(<SearchControl presentation="full" />);

        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveValue('Beta');
        expect(screen.getByRole('button', { name: /Beta feature/ })).toBeInTheDocument();
    });

    it('keeps search options and their behavior when resizing to popover search', async () => {
        const user = userEvent.setup();
        const { rerender } = render(<SearchControl presentation="full" />);
        await user.click(screen.getByRole('textbox', { name: 'Search project' }));
        await user.type(screen.getByRole('textbox', { name: 'Search project' }), 'Hidden secret');
        await waitForSearchDelay();
        await user.click(screen.getByRole('button', { name: 'RegExp mode' }));
        await user.click(screen.getByRole('button', { name: 'Search released and archived file bodies' }));
        await user.click(screen.getByRole('button', { name: 'Search actions' }));

        rerender(<SearchControl presentation="icon" />);

        expect(screen.getByRole('button', { name: 'RegExp mode' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('button', { name: 'Search released and archived file bodies' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('button', { name: 'Search actions' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('button', { name: /History note/ })).toBeInTheDocument();

        await user.type(screen.getByRole('textbox', { name: 'Search project' }), '.*text');
        await waitForSearchDelay();

        expect(screen.getByRole('button', { name: /History note/ })).toBeInTheDocument();
    });

    it('opens and focuses desktop search when requested by the search service', () => {
        render(<SearchControl />)

        act(() => searchOpenService.requestOpen())

        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveFocus()
    })

    it('opens mobile search on its icon anchor when requested by the search service', () => {
        render(<SearchControl isMobile />)

        act(() => searchOpenService.requestOpen())

        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveFocus()
        expect(screen.getByRole('dialog', { name: 'Search dropdown' })).toBeInTheDocument()
    })

    it('subscribes to project data only while search is open', () => {
        const addEventListener = vi.spyOn(actionService, 'addEventListener')
        render(<SearchControl />)

        expect(addEventListener).not.toHaveBeenCalledWith(ACTIONS_CHANGED_EVENT, expect.any(Function))

        focusSearch()

        expect(addEventListener).toHaveBeenCalledWith(ACTIONS_CHANGED_EVENT, expect.any(Function))
    })

    it('shows the search controls in a dropdown only while search is focused', () => {
        render(<SearchControl />)

        expect(screen.queryByRole('button', { name: 'RegExp mode' })).not.toBeInTheDocument()

        focusSearch()

        expect(screen.getByRole('dialog', { name: 'Search dropdown' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'RegExp mode' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Search released and archived file bodies' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Search actions' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Ask agent to build a RegExp' })).toBeInTheDocument()
    })

    it('closes the editable search from its close button and keeps the query in the launcher', async () => {
        const user = userEvent.setup()
        render(<SearchControl />)
        await user.click(screen.getByRole('textbox', { name: 'Search project' }))
        await user.type(screen.getByRole('textbox', { name: 'Search project' }), 'Beta')
        await waitForSearchDelay()

        await user.click(screen.getByRole('button', { name: 'Close search' }))

        expect(screen.queryByRole('dialog', { name: 'Search dropdown' })).not.toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Close search' })).not.toBeInTheDocument()
        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveAttribute('readonly')
        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveValue('Beta')
    })

    it('clears the query and results without closing desktop search', async () => {
        const user = userEvent.setup()
        render(<SearchControl />)
        await user.click(screen.getByRole('textbox', { name: 'Search project' }))
        await user.type(screen.getByRole('textbox', { name: 'Search project' }), 'Beta')
        await waitForSearchDelay()

        expect(screen.getByText('Beta feature')).toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'Clear search' }))

        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveValue('')
        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveFocus()
        expect(screen.getByRole('dialog', { name: 'Search dropdown' })).toBeInTheDocument()
        expect(screen.queryByText('Beta feature')).not.toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Close search' })).toBeInTheDocument()

        await user.click(screen.getByRole('button', { name: 'Close search' }))
        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveValue('')
    })

    it('clears the query without closing mobile search', async () => {
        const user = userEvent.setup()
        render(<SearchControl isMobile />)
        await user.click(screen.getByRole('button', { name: 'Search' }))
        await user.type(screen.getByRole('textbox', { name: 'Search project' }), 'Beta')
        await waitForSearchDelay()

        await user.click(screen.getByRole('button', { name: 'Clear search' }))

        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveValue('')
        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveFocus()
        expect(screen.getByRole('dialog', { name: 'Search dropdown' })).toBeInTheDocument()
    })

    it('closes the mobile search popover from its close button', async () => {
        const user = userEvent.setup()
        render(<SearchControl isMobile />)
        await user.click(screen.getByRole('button', { name: 'Search' }))

        await user.click(screen.getByRole('button', { name: 'Close search' }))

        await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Search project' })).not.toBeInTheDocument())
    })

    it('can be resized by dragging its lower-right corner handle and persists the chosen size', () => {
        render(<SearchControl />)

        focusSearch()

        const dialog = screen.getByRole('dialog', { name: 'Search dropdown' })
        const handle = screen.getByRole('separator', { name: 'Resize search results' })

        expect(dialog.style.width).toBe('460px')
        expect(dialog.style.height).toBe('420px')

        fireEvent.pointerDown(handle, { clientX: 0, clientY: 0, pointerId: 1 })
        fireEvent.pointerMove(window, { clientX: 40, clientY: 30, pointerId: 1 })
        fireEvent.pointerUp(window, { pointerId: 1 })

        expect(dialog.style.width).toBe('500px')
        expect(dialog.style.height).toBe('450px')
        expect(window.localStorage.getItem('search-panel-results-size')).toBe(JSON.stringify({ height: 450, width: 500 }))
    })

    it('shows a focused search popover from the mobile search icon', () => {
        render(<SearchControl isMobile />)

        expect(screen.queryByRole('textbox', { name: 'Search project' })).toBeNull()

        fireEvent.click(screen.getByRole('button', { name: 'Search' }))

        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveFocus()
        expect(screen.getByRole('dialog', { name: 'Search dropdown' })).toBeInTheDocument()
    })

    describe('automatic search debounce', () => {
        beforeEach(() => vi.useFakeTimers())
        afterEach(() => vi.useRealTimers())

        it('restarts the 800 ms delay and searches only the latest query', () => {
            render(<SearchControl />)

            changeQuery('Alpha')
            act(() => vi.advanceTimersByTime(799))
            expect(screen.queryByRole('button', { name: /Alpha feature/ })).not.toBeInTheDocument()

            changeQuery('Beta')
            act(() => vi.advanceTimersByTime(799))
            expect(screen.queryByRole('button', { name: /Beta feature/ })).not.toBeInTheDocument()

            act(() => vi.advanceTimersByTime(1))
            expect(screen.getByRole('button', { name: /Beta feature/ })).toBeInTheDocument()
            expect(screen.queryByRole('button', { name: /Alpha feature/ })).not.toBeInTheDocument()
        })

        it('clears immediately and cannot run the canceled query later', () => {
            render(<SearchControl />)
            changeQuery('Beta')
            advanceSearchDelay()
            expect(screen.getByRole('button', { name: /Beta feature/ })).toBeInTheDocument()

            changeQuery('Alpha')
            changeQuery('')

            expect(screen.queryByRole('button', { name: /Beta feature/ })).not.toBeInTheDocument()
            advanceSearchDelay()
            expect(screen.queryByRole('button', { name: /Alpha feature/ })).not.toBeInTheDocument()
        })

        it('runs an option change immediately and cancels pending typed search', () => {
            render(<SearchControl />)

            changeQuery('Hidden secret')
            fireEvent.click(screen.getByRole('button', { name: 'Search released and archived file bodies' }))

            expect(screen.getByRole('button', { name: /History note/ })).toBeInTheDocument()
        })

        it('cancels pending work when the panel unmounts', () => {
            render(<DialogDisplay />)
            const { unmount } = render(<SearchControl />)
            focusSearch()
            fireEvent.click(screen.getByRole('button', { name: 'RegExp mode' }))
            changeQuery('(invalid')

            unmount()
            advanceSearchDelay()

            expect(screen.queryByRole('alert')).not.toBeInTheDocument()
        })
    })

    it('highlights a case-insensitive plain text match while preserving its context', () => {
        render(<SearchControl />)

        typeQuery('FEATURE')

        expect(screen.getByText('Active cards')).toBeInTheDocument()
        const alphaResult = screen.getByRole('button', { name: /Alpha feature/ })
        const highlight = within(alphaResult).getByText('feature')
        expect(highlight.tagName).toBe('MARK')
        expect(alphaResult).toHaveTextContent('design/F-1-alpha.md — Alpha feature')
        expect(screen.getByRole('button', { name: /Beta feature/ })).toBeInTheDocument()
    })

    it('highlights a RegExp match while preserving its context', () => {
        render(<SearchControl />)

        focusSearch()
        fireEvent.click(screen.getByRole('button', { name: 'RegExp mode' }))
        typeQuery('f[a-z]+')

        const alphaResult = screen.getByRole('button', { name: /Alpha feature/ })
        const highlight = within(alphaResult).getByText('feature')
        expect(highlight.tagName).toBe('MARK')
        expect(alphaResult).toHaveTextContent('design/F-1-alpha.md — Alpha feature')
    })

    it('renders normalized context as plain text when the RegExp cannot be relocated', () => {
        render(<SearchControl />)

        focusSearch()
        fireEvent.click(screen.getByRole('button', { name: 'RegExp mode' }))
        typeQuery('# Alpha\\s{2}Body')

        const alphaResult = screen.getByRole('button', { name: /Alpha feature/ })
        expect(alphaResult.querySelector('mark')).toBeNull()
        expect(alphaResult).toHaveTextContent('design/F-1-alpha.md — # Alpha Body of alpha.')
    })

    it('searches background cards by header and groups them by folder', () => {
        render(<SearchControl />)

        typeQuery('released')

        expect(screen.getByText('history')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: /History note/ })).toBeInTheDocument()
    })

    it('includes background bodies only when the full-body toggle is on', () => {
        render(<SearchControl />)

        typeQuery('Hidden secret')
        expect(screen.queryByRole('button', { name: /History note/ })).toBeNull()

        fireEvent.click(screen.getByRole('button', { name: 'Search released and archived file bodies' }))

        expect(screen.getByRole('button', { name: /History note/ })).toBeInTheDocument()
    })

    it('includes actions only when the action toggle is on and opens the action popup', () => {
        actionService.loadFromFiles([{
            content: JSON.stringify({
                command: 'execute', description: 'Searchable action', id: 'action-search-job',
                label: 'Run search job', type: 'command',
            }),
            path: 'actions/search-job.json',
        }])
        render(<AppThemeProvider><SearchControl /></AppThemeProvider>)

        typeQuery('Searchable action')
        expect(screen.queryByText('Actions')).not.toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: 'Search actions' }))
        const actionResult = screen.getByRole('button', { name: /Run search job/ })
        expect(within(actionResult).getByText('Searchable action').tagName).toBe('MARK')
        fireEvent.click(actionResult)

        const dialog = within(screen.getByRole('dialog', { name: 'Run actions' }))
        expect(dialog.getByRole('button', { name: 'Run search job' })).toHaveAttribute('aria-pressed', 'true')
    })

    it('opens action search results in an editor tab from text view', () => {
        const listener = vi.fn()
        workspaceNavigationService.addEventListener('open', listener)
        workspaceViewService.setViewMode('text')
        actionService.loadFromFiles([{
            content: JSON.stringify({
                command: 'execute', description: 'Searchable action', id: 'action-search-job',
                label: 'Run search job', type: 'command',
            }),
            path: 'actions/search-job.json',
        }])
        render(<SearchControl />)

        typeQuery('Searchable action')
        fireEvent.click(screen.getByRole('button', { name: 'Search actions' }))
        fireEvent.click(screen.getByRole('button', { name: /Run search job/ }))

        const event = listener.mock.calls[0][0] as CustomEvent<{ path: string }>
        expect(event.detail.path).toBe('actions/search-job.json')
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        workspaceNavigationService.removeEventListener('open', listener)
    })

    it('reports an invalid RegExp without clearing the previous results', () => {
        render(
            <>
                <DialogDisplay />
                <SearchControl />
            </>,
        )

        focusSearch()
        fireEvent.click(screen.getByRole('button', { name: 'RegExp mode' }))
        typeQuery('feature')
        expect(screen.getByRole('button', { name: /Alpha feature/ })).toBeInTheDocument()

        typeQuery('(feature')

        expect(screen.getByRole('alert')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: /Alpha feature/ })).toBeInTheDocument()
    })

    it('requests active-card reveal from cards view', () => {
        const listener = vi.fn()
        workspaceNavigationService.addEventListener('revealCard', listener)
        render(<SearchControl />)

        typeQuery('Alpha')
        fireEvent.click(screen.getByRole('button', { name: /Alpha feature/ }))

        const event = listener.mock.calls[0][0] as CustomEvent<{ path: string }>
        expect(event.detail.path).toBe('design/F-1-alpha.md')
        expect(screen.queryByRole('dialog', { name: 'Search dropdown' })).not.toBeInTheDocument()
        workspaceNavigationService.removeEventListener('revealCard', listener)
    })

    it.each([['desktop', false], ['mobile', true]])('selects an active card with a pointer in %s search', async (_mode, isMobile) => {
        const user = userEvent.setup()
        const listener = vi.fn()
        workspaceNavigationService.addEventListener('revealCard', listener)
        render(<SearchControl isMobile={isMobile} />)

        if (isMobile) await user.click(screen.getByRole('button', { name: 'Search' }))
        else await user.click(screen.getByRole('textbox', { name: 'Search project' }))
        await user.type(screen.getByRole('textbox', { name: 'Search project' }), 'Alpha')
        await waitForSearchDelay()

        const result = screen.getByRole('button', { name: /Alpha feature/ })
        await user.click(result)

        expect(listener).toHaveBeenCalledTimes(1)
        expect((listener.mock.calls[0][0] as CustomEvent<{ path: string }>).detail.path).toBe('design/F-1-alpha.md')
        expect(screen.queryByRole('dialog', { name: 'Search dropdown' })).not.toBeInTheDocument()
        workspaceNavigationService.removeEventListener('revealCard', listener)
    })

    it.each([['desktop', false], ['mobile', true]])('keeps popup open on internal focus and closes on outside focus in %s search', async (_mode, isMobile) => {
        const user = userEvent.setup()
        render(<><button type="button">Outside search</button><SearchControl isMobile={isMobile} /></>)

        if (isMobile) await user.click(screen.getByRole('button', { name: 'Search' }))
        else await user.click(screen.getByRole('textbox', { name: 'Search project' }))
        await user.type(screen.getByRole('textbox', { name: 'Search project' }), 'Alpha')
        await waitForSearchDelay()

        await user.click(screen.getByRole('button', { name: 'RegExp mode' }))
        expect(screen.getByRole('dialog', { name: 'Search dropdown' })).toBeInTheDocument()

        act(() => screen.getByText('Outside search').focus())
        expect(screen.queryByRole('dialog', { name: 'Search dropdown' })).not.toBeInTheDocument()
    })

    it.each([
        ['desktop', false, 'Regular document', 'design/history/regular.md', false],
        ['mobile', true, 'History note', 'design/history/note.md', true],
        ['mobile', true, 'Archived note', 'design/archived/old.md', true],
    ])('opens %s file result %s with a pointer', async (_mode, isMobile, title, path, opensDetails) => {
        const user = userEvent.setup()
        const listener = vi.fn()
        workspaceNavigationService.addEventListener('open', listener)
        render(<SearchControl isMobile={isMobile} />)

        if (isMobile) await user.click(screen.getByRole('button', { name: 'Search' }))
        else await user.click(screen.getByRole('textbox', { name: 'Search project' }))
        await user.type(screen.getByRole('textbox', { name: 'Search project' }), title)
        await waitForSearchDelay()
        await user.click(screen.getByRole('button', { name: new RegExp(title, 'u') }))

        expect(screen.queryByRole('dialog', { name: 'Search dropdown' })).not.toBeInTheDocument();
        if (opensDetails) {
            expect(cardPopupService.getSnapshot()).toMatchObject([{ kind: 'card-details' }]);
            expect(listener).not.toHaveBeenCalled()
        } else {
            expect((listener.mock.calls[0][0] as CustomEvent<{ path: string }>).detail.path).toBe(path)
            expect(screen.queryByRole('dialog', { name: 'Search dropdown' })).not.toBeInTheDocument()
        }
        workspaceNavigationService.removeEventListener('open', listener)
    })

    it.each([['desktop', false], ['mobile', true]])('opens an action result with a pointer in %s search', async (_mode, isMobile) => {
        const user = userEvent.setup()
        const listener = vi.fn()
        if (isMobile) workspaceViewService.setViewMode('text')
        workspaceNavigationService.addEventListener('open', listener)
        actionService.loadFromFiles([{
            content: JSON.stringify({
                command: 'execute', description: 'Searchable action', id: 'action-search-job',
                label: 'Run search job', type: 'command',
            }),
            path: 'actions/search-job.json',
        }])
        render(<AppThemeProvider><SearchControl isMobile={isMobile} /></AppThemeProvider>)

        if (isMobile) await user.click(screen.getByRole('button', { name: 'Search' }))
        else await user.click(screen.getByRole('textbox', { name: 'Search project' }))
        await user.type(screen.getByRole('textbox', { name: 'Search project' }), 'Searchable action')
        await waitForSearchDelay()
        await user.click(screen.getByRole('button', { name: 'Search actions' }))
        await user.click(screen.getByRole('button', { name: /Run search job/ }))

        if (isMobile) {
            expect((listener.mock.calls[0][0] as CustomEvent<{ path: string }>).detail.path).toBe('actions/search-job.json')
        } else {
            expect(screen.getByRole('dialog', { name: 'Run actions' })).toBeInTheDocument()
            expect(listener).not.toHaveBeenCalled()
        }
        workspaceNavigationService.removeEventListener('open', listener)
    })

    it('keeps existing navigation for active results outside cards view', () => {
        const listener = vi.fn()
        workspaceNavigationService.addEventListener('open', listener)
        workspaceViewService.setViewMode('stats')
        render(<SearchControl />)

        typeQuery('Alpha')
        fireEvent.click(screen.getByRole('button', { name: /Alpha feature/ }))

        const event = listener.mock.calls[0][0] as CustomEvent<{ path: string }>
        expect(event.detail.path).toBe('design/F-1-alpha.md')
        workspaceNavigationService.removeEventListener('open', listener)
    })

    it.each([
        ['released', 'History note', 'released-note'],
        ['archived', 'Archived note', 'archived-note'],
    ])('opens and raises the same %s card popup without workspace navigation', (_kind, title, cardInternalId) => {
        const openListener = vi.fn()
        const revealListener = vi.fn()
        workspaceNavigationService.addEventListener('open', openListener)
        workspaceNavigationService.addEventListener('revealCard', revealListener)
        render(<SearchControl />)

        typeQuery(title)
        fireEvent.click(screen.getByRole('button', { name: new RegExp(title, 'u') }))

        const [details] = cardPopupService.getSnapshot();
        expect(details).toMatchObject({ cardInternalId, kind: 'card-details' });
        expect(screen.queryByRole('dialog', { name: 'Search dropdown' })).not.toBeInTheDocument();
        cardPopupService.showCardDetails('other', document.body);
        typeQuery(title);
        fireEvent.click(screen.getByRole('button', { name: new RegExp(title, 'u') }));
        expect(cardPopupService.getSnapshot()).toHaveLength(2);
        expect(cardPopupService.getSnapshot().at(-1)).toBe(details);
        expect(openListener).not.toHaveBeenCalled()
        expect(revealListener).not.toHaveBeenCalled()

        expect(screen.queryByRole('dialog', { name: 'Search dropdown' })).not.toBeInTheDocument()
        workspaceNavigationService.removeEventListener('open', openListener)
        workspaceNavigationService.removeEventListener('revealCard', revealListener)
    })

    it.each(['Regular document', 'Prefixed document'])(
        'keeps existing navigation for ordinary background result %s',
        (title) => {
            const listener = vi.fn()
            workspaceNavigationService.addEventListener('open', listener)
            render(<SearchControl />)

            typeQuery(title)
            fireEvent.click(screen.getByRole('button', { name: new RegExp(title, 'u') }))

            expect(listener).toHaveBeenCalledTimes(1)
            expect(cardPopupService.getSnapshot()).toHaveLength(0);
            workspaceNavigationService.removeEventListener('open', listener)
        },
    )

    it('reports a removed archived result without opening card details', () => {
        render(<><DialogDisplay /><SearchControl /></>);
        typeQuery('Archived note');
        vi.mocked(dataService.getState).mockReturnValue({project: null, runningAgents: [], snapshot: { ...snapshot, backgroundCards: [] }});
        fireEvent.click(screen.getByRole('button', { name: /Archived note/ }));

        expect(screen.getByText('Search result no longer exists: design/archived/old.md')).toBeInTheDocument();
        expect(cardPopupService.getSnapshot()).toHaveLength(0);
    });

    it('reports a result removed after search and does not navigate stale data', () => {
        const originalActiveCards = snapshot.activeCards
        const openListener = vi.fn()
        const revealListener = vi.fn()
        workspaceNavigationService.addEventListener('open', openListener)
        workspaceNavigationService.addEventListener('revealCard', revealListener)
        render(<><DialogDisplay /><SearchControl /></>)

        typeQuery('Alpha')
        snapshot.activeCards = snapshot.activeCards.filter(({ path }) => path !== 'design/F-1-alpha.md')
        fireEvent.click(screen.getByRole('button', { name: /Alpha feature/ }))

        expect(screen.getByText('Search result no longer exists: design/F-1-alpha.md')).toBeInTheDocument()
        expect(cardPopupService.getSnapshot()).toHaveLength(0);
        expect(openListener).not.toHaveBeenCalled()
        expect(revealListener).not.toHaveBeenCalled()
        snapshot.activeCards = originalActiveCards
        workspaceNavigationService.removeEventListener('open', openListener)
        workspaceNavigationService.removeEventListener('revealCard', revealListener)
    })

    it('populates the query from a successful agent request', async () => {
        const regexpAgent = vi.fn().mockResolvedValue('Beta')
        render(<SearchControl regexpAgent={regexpAgent} />)

        typeQuery('find the beta card')
        fireEvent.click(screen.getByRole('button', { name: 'Ask agent to build a RegExp' }))

        await waitFor(() => expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveValue('Beta'))
        expect(await screen.findByRole('button', { name: /Beta feature/ })).toBeInTheDocument()
    })

    it('surfaces an agent failure without changing the current query', async () => {
        const regexpAgent = vi.fn().mockRejectedValue(new Error('agent offline'))
        render(
            <>
                <DialogDisplay />
                <SearchControl regexpAgent={regexpAgent} />
            </>,
        )

        typeQuery('alpha only')
        fireEvent.click(screen.getByRole('button', { name: 'Ask agent to build a RegExp' }))

        await waitFor(() => expect(screen.getByText('agent offline')).toBeInTheDocument())
        expect(screen.getByRole('textbox', { name: 'Search project' })).toHaveValue('alpha only')
    })
})
