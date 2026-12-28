import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event';
import { version } from '../../../../package.json';
import type { UseGithubAuthResult } from '../../../auth/use_github_auth'
import type { StorageService } from '../../../data/data_types'
import type { ElectronDataBridge } from '../../../data/electron_data_bridge'
import { setActionBridgeOverride, type ElectronActionBridge } from '../../../data/electron_action_bridge'
import { actionService } from '../../../services/actions/action_service'
import { cardPopupService } from '../../../services/card_popup_service';
import { markdownParsingService } from '../../../services/data/markdown_parsing_service';
import { createEmptyDiagramData, EMPTY_DIAGRAM_CHOICES } from '../../../services/diagrams/empty_diagram_factory';
import { configService } from '../../../services/config/config_service'
import { dataService } from '../../../services/data/data_service'
import { dialogService } from '../../../services/dialog_service'
import { diagramEditSessionService } from '../../../services/diagrams/diagram_edit_session_service'
import { diagramSaveService } from '../../../services/diagrams/diagram_save_service'
import { diagramViewService } from '../../../services/diagrams/diagram_view_service'
import { workspaceNavigationService } from '../../../services/project/workspace_navigation_service'
import { workspaceViewService } from '../../../services/project/workspace_view_service'
import { projectAccessService } from '../../../services/project/project_access_service'
import { projectPersistenceService } from '../../../services/project/project_persistence_service'
import { projectSessionService, type ProjectOpenResolution } from '../../../services/project/project_session_service'
import { projectOpenFlowService } from '../../../services/project/project_open_flow_service'
import { openFilesService } from '../../../services/open_files_service'
import { SentryApiError } from '../../../services/sentry/sentry_api_client'
import { sentryConnectionService } from '../../../services/sentry/sentry_connection_service'
import { sentryImportService } from '../../../services/sentry/sentry_import_service'
import { createDefaultSentryProjectSettings } from '../../../services/sentry/sentry_types'
import { AppThemeProvider } from '../../../theme/theme_provider'
import { DialogDisplay } from '../../dialog_display'
import { AppMenu } from './app_menu'
import { createAgentTokenUsageSummary, serializeAgentTokenUsageSummary } from '../../../../../shared/agent_token_usage_summary.mjs'
import { cardSequenceDraftService } from '../../actions/run/sequence/card_sequence_draft_service'
import { keyboardShortcutService } from '../../../services/shortcuts/keyboard_shortcut_service'

const auth: UseGithubAuthResult = {
    accessToken: null,
    errorMessage: null,
    isAuthenticated: false,
    isLoadingUser: false,
    logout: vi.fn(),
    savePersonalAccessToken: vi.fn(),
    status: 'idle',
    user: null,
}

const LOCAL_PROJECT = { branch: 'main', id: 'local', rootPath: 'C:/repo' }

interface Deferred<T> {
    promise: Promise<T>
    reject: (reason?: unknown) => void
    resolve: (value: T) => void
}

function createDeferred<T>(): Deferred<T> {
    let rejectPromise: ((reason?: unknown) => void) | null = null
    let resolvePromise: ((value: T) => void) | null = null
    const promise = new Promise<T>((resolve, reject) => {
        rejectPromise = reject
        resolvePromise = resolve
    })
    if (!rejectPromise || !resolvePromise) throw new Error('Deferred promise controls were not created')

    return { promise, reject: rejectPromise, resolve: resolvePromise }
}

function createBridge(): ElectronDataBridge {
    const usageSummary = {
        content: serializeAgentTokenUsageSummary(createAgentTokenUsageSummary()),
        path: 'agent_token_usage.json',
    }

    return {
        checkoutBranch: vi.fn(async (project, branch) => ({ ...project, branch })),
        commit: vi.fn(async () => []),
        deleteFile: vi.fn(),
        deleteFolder: vi.fn(),
        getMergeConflictSession: vi.fn(async () => null),
        hasPendingPush: vi.fn(async () => false),
        listBranches: vi.fn(async () => [{ name: 'main' }]),
        listRepositoryFiles: vi.fn(async () => [usageSummary.path]),
        listTopLevelFolders: vi.fn(async () => [{ name: 'design', path: 'design' }]),
        loadActionFiles: vi.fn(async () => []),
        loadFile: vi.fn(async () => ({ content: '', path: 'design/empty.md' })),
        loadProject: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
        loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
        loadProjectConfig: vi.fn(async () => ({ backgroundShade: 'blue' as const, projectFolder: '', workingFolder: 'design' })),
        loadTextFile: vi.fn(async (_project, path) => {
            if (path !== usageSummary.path) throw new Error(`Missing file: ${path}`)

            return usageSummary
        }),
        onMergeConflictSessionChanged: vi.fn(() => vi.fn()),
        onWorktreesChanged: vi.fn(() => vi.fn()),
        moveFiles: vi.fn(),
        openProjectFolder: vi.fn(async () => ({ branch: 'main', id: 'local', rootPath: 'C:/repo' })),
        pull: vi.fn(),
        push: vi.fn(),
        resolveProject: vi.fn(async (project) => project),
        saveProjectConfig: vi.fn(),
        addWorktree: vi.fn(async () => undefined),
        removeWorktree: vi.fn(async () => undefined),
        watchProject: vi.fn(() => vi.fn()),
        writeFiles: vi.fn(async () => undefined),
    }
}

function createReleaseBridge(releaseCommit: Deferred<never[]>) {
    const bridge = createBridge()
    const releaseFile = {
        content: '---\nid: F-1\ninternalId: release-card\ntitle: Release card\nstatus: done\n---\n# Release card',
        path: 'design/F-1-release-card.md',
    }
    bridge.commit = vi.fn(async () => await releaseCommit.promise)
    bridge.listRepositoryFiles = vi.fn(async () => ['agent_token_usage.json', releaseFile.path])
    bridge.loadProject = vi.fn(async () => ({ files: [releaseFile], workingFolder: 'design' }))
    bridge.loadProjectConfig = vi.fn(async () => ({
        projectFolder: '',
        pushMode: 'manual' as const,
        releasesFolder: 'history',
        states: [
            { alwaysVisible: true, state: 'active' },
            { alwaysVisible: true, state: 'done' },
        ],
        workingFolder: 'design',
    }))
    bridge.loadProjectRoot = vi.fn(async () => ({ files: [releaseFile], workingFolder: 'design' }))

    return bridge
}

function createResetStorage(): StorageService {
    return {
        checkoutBranch: vi.fn(async (project, branch) => ({ ...project, branch })),
        commit: vi.fn(async () => []),
        deleteFile: vi.fn(),
        deleteFolder: vi.fn(),
        listBranches: vi.fn(async () => []),
        listRepositories: vi.fn(async () => []),
        listRepositoryFiles: vi.fn(async () => []),
        listTopLevelFolders: vi.fn(async () => []),
        loadActionFiles: vi.fn(async () => []),
        loadProject: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
        loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
        loadProjectConfig: vi.fn(async () => null),
        moveFiles: vi.fn(),
        push: vi.fn(),
        saveProjectConfig: vi.fn(),
    }
}

function renderMenu(isMobile = false, initialProjectOpenResolution: ProjectOpenResolution | null = null, isCompactHeader = isMobile) {
    const mediaQuery = window.matchMedia('(max-width: 479px)');
    vi.spyOn(window, 'matchMedia').mockReturnValue({ ...mediaQuery, matches: isCompactHeader });
    return render(
        <AppThemeProvider>
            <DialogDisplay />
            <AppMenu
                accessToken="token"
                auth={auth}
                extraActions={null}
                initialProjectOpenResolution={initialProjectOpenResolution}
                isGithubAuthenticated={false}
                isMobile={isMobile}
                onOpenConfig={vi.fn()}
                onOpenMobileMenu={vi.fn()}
            />
        </AppThemeProvider>,
    )
}

async function openLocalProject() {
    fireEvent.click(screen.getByRole('button', { name: 'Open folder' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Folder' }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose local repository folder' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Open folder' })).toBeNull())
}

async function activateLocalProject(bridge: ElectronDataBridge) {
    window.md2Data = bridge
    await projectSessionService.openProject('local', LOCAL_PROJECT, null)
}

function completeSentrySettings() {
    return {
        ...createDefaultSentryProjectSettings(),
        apiToken: 'token',
        cardState: 'to fix',
        cardType: 'Bug',
        organization: 'acme',
        projects: ['frontend'],
    }
}

async function saveSentrySettings() {
    sentryConnectionService.setProject(LOCAL_PROJECT)
    await act(async () => {
        sentryConnectionService.updateDraft(completeSentrySettings())
        await sentryConnectionService.saveDraft()
    })
}

async function renderProjectWithPendingChanges() {
    const bridge = createBridge()
    const files = [{ content: '---\nid: F-1\ninternalId: f-1\ntitle: Root\nstatus: active\n---\n\n# Root', path: 'design/F-1-root.md' }]
    bridge.loadProject = vi.fn(async () => ({ files, workingFolder: 'design' }))
    bridge.loadProjectRoot = vi.fn(async () => ({ files, workingFolder: 'design' }))
    await activateLocalProject(bridge)
    const renderResult = renderMenu()

    act(() => {
        dataService.cards.updateCardBody('design/F-1-root.md', 'Changed body')
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Commit' })).toBeEnabled())

    return { bridge, renderResult }
}

describe('AppMenu', () => {
    beforeEach(() => {
        projectOpenFlowService.close()
        configService.init({ desktopConfig: null })
        actionService.clear()
        openFilesService.init({ actionService, dataService })
        projectPersistenceService.init({ actionService, dataService, openFilesService })
        dataService.init({ storage: createResetStorage() })
        sentryConnectionService.init({ apiClient: { validateProject: vi.fn(async () => undefined) }, storage: window.localStorage })
        projectAccessService.setReadOnly(false)
        workspaceViewService.setViewMode('cards')
        const { selectedPath } = workspaceViewService.getSnapshot()
        if (selectedPath) workspaceViewService.clearSelectedPath(selectedPath)
        keyboardShortcutService.start()
    })

    afterEach(() => {
        cleanup()
        projectOpenFlowService.close()
        configService.clear()
        actionService.clear()
        window.localStorage.clear()
        delete window.md2Data
        setActionBridgeOverride(null)
        cardSequenceDraftService.close()
        keyboardShortcutService.stop()
        vi.restoreAllMocks()
    })

    it('renders the requested top-level menu tabs and home sections', () => {
        renderMenu()

        expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Home', 'Run', 'Diagram', 'About']);
        expect(screen.getByRole('tab', { name: 'Home', selected: true })).toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: 'Edit' })).not.toBeInTheDocument()
        expect(screen.queryByRole('tab', { name: 'Format' })).not.toBeInTheDocument()
        expect(screen.getByRole('tab', { name: 'Run' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Open folder' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Commit' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Push' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Pull' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Config' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Cards view' })).toHaveTextContent('Board')
        expect(screen.getByRole('button', { name: 'Text view' })).toHaveTextContent('List')
        expect(screen.getByRole('button', { name: 'Diagrams view' })).toHaveTextContent('Diagrams')
        expect(screen.getByRole('button', { name: 'Stats view' })).toHaveTextContent('Stats')
        expect(screen.getByRole('button', { name: 'New action' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'New diagram' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'New card' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'GitHub account' })).toBeInTheDocument()

        const settingsSection = screen.getByRole('group', { name: 'Settings' })
        const viewSection = screen.getByRole('group', { name: 'View' })
        expect(within(viewSection).getAllByRole('button').map((button) => button.textContent)).toEqual(['Board', 'List', 'Diagrams', 'Stats'])
        expect(settingsSection.compareDocumentPosition(viewSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

        expect(screen.queryByRole('button', { name: 'Complete release' })).not.toBeInTheDocument()

        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))

        const completeReleaseButton = screen.getByRole('button', { name: 'Complete release' })
        const newCardButton = screen.getByRole('button', { name: 'New card', hidden: true })
        expect(completeReleaseButton).toBeInTheDocument()
        expect(newCardButton).not.toBeVisible()
        expect(screen.getByRole('button', { name: 'New action', hidden: true })).not.toBeVisible()
        expect(screen.getByRole('button', { name: 'New diagram', hidden: true })).not.toBeVisible()
    })

    it.each(['Close', 'Escape', 'outside click'])('keeps About selected after dismissal by %s', async dismissal => {
        const user = userEvent.setup();
        renderMenu();
        await user.click(screen.getByRole('tab', { name: 'About' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        const help = screen.getByRole('link', { name: 'Help' });
        expect(help).toHaveAttribute('href', 'https://jan-bogaerts.github.io/md2/');
        expect(help).toHaveAttribute('target', '_blank');
        expect(help).toHaveAttribute('rel', 'noopener noreferrer');

        await user.click(screen.getByRole('button', { name: 'About' }));
        const dialog = screen.getByRole('dialog', { name: 'About' });
        const contents = within(dialog);
        expect(contents.getByRole('img', { name: 'MD² application icon' })).toHaveAttribute('src', `${import.meta.env.BASE_URL}favicon.svg`);
        expect(contents.getByText('MD²')).toBeInTheDocument();
        expect(contents.getByText(`Version ${version}`)).toBeInTheDocument();
        expect(contents.getByText('Copyright © 2026 Elastetic')).toBeInTheDocument();

        if (dismissal === 'Close') await user.click(contents.getByRole('button', { name: 'Close' }));
        else if (dismissal === 'Escape') await user.keyboard('{Escape}');
        else await user.click(dialog.parentElement!);

        expect(dialog).not.toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'About', selected: true })).toBeInTheDocument();
    });

    it('identifies both About tab icons on hover', async () => {
        const user = userEvent.setup();
        renderMenu();
        await user.click(screen.getByRole('tab', { name: 'About' }));
        const about = screen.getByRole('button', { name: 'About' });
        await user.hover(about);
        expect(await screen.findByRole('tooltip')).toHaveTextContent('About');
        await user.unhover(about);
        await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
        await user.hover(screen.getByRole('link', { name: 'Help' }));
        expect(await screen.findByRole('tooltip')).toHaveTextContent('Help');
    });

    it('keeps About and Help available in a read-only project', async () => {
        const user = userEvent.setup();
        await activateLocalProject(createBridge());
        projectAccessService.setReadOnly(true);
        renderMenu();
        await user.click(screen.getByRole('tab', { name: 'About' }));
        expect(screen.getByRole('link', { name: 'Help' })).toHaveAttribute('href', 'https://jan-bogaerts.github.io/md2/');
        await user.click(screen.getByRole('button', { name: 'About' }));
        expect(screen.getByRole('dialog', { name: 'About' })).toBeInTheDocument();
    });

    it('opens folder setup when restoring a project that needs folder choices', async () => {
        const resolution: ProjectOpenResolution = {
            existingFolderPaths: [],
            folders: [],
            hasProjectConfig: false,
            includeProjectFolderInGit: false,
            kind: 'project-folder-setup',
            project: LOCAL_PROJECT,
            storageType: 'local',
            values: {
                actionsFolder: 'actions', archivedFolder: 'archived', diagramsFolder: 'diagrams',
                projectFolder: 'design', releasesFolder: 'history', workingFolder: 'active',
            },
        }

        renderMenu(false, resolution)

        expect(await screen.findByRole('dialog', { name: 'Project folders' })).toBeInTheDocument()
    })

    it('opens active schedules from the Run menu when backend API is available', async () => {
        await activateLocalProject(createBridge())
        setActionBridgeOverride({
            deleteSchedule: vi.fn(async () => []),
            listActiveSchedules: vi.fn(async () => []),
            onActionRun: vi.fn(() => vi.fn()),
        } as unknown as ElectronActionBridge)
        renderMenu()

        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))
        fireEvent.click(screen.getByRole('button', { name: 'View active schedules' }))

        expect(screen.getByRole('dialog', { name: 'Active schedules' })).toBeInTheDocument()
    })

    it('keeps release dialog visible with immediate progress until completion succeeds', async () => {
        const releaseCommit = createDeferred<never[]>()
        await activateLocalProject(createReleaseBridge(releaseCommit))
        await vi.waitFor(() => expect(dataService.isFullProjectLoaded()).toBe(true))
        renderMenu()
        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))
        fireEvent.click(screen.getByRole('button', { name: 'Complete release' }))
        const releaseName = await screen.findByRole('textbox', { name: 'Release name' })
        fireEvent.change(releaseName, { target: { value: 'v1' } })

        fireEvent.click(screen.getByRole('button', { name: 'Complete release' }))

        expect(await screen.findByText('Committing release...')).toBeInTheDocument()
        expect(screen.getByRole('dialog', { name: 'Complete release' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Committing...' })).toBeDisabled()

        releaseCommit.resolve([])

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Complete release' })).toBeNull())
    })

    it('keeps release dialog input and restores controls after completion fails', async () => {
        const failure = new Error('release commit failed')
        const releaseCommit = createDeferred<never[]>()
        const reportError = vi.spyOn(dialogService, 'error')
        await activateLocalProject(createReleaseBridge(releaseCommit))
        await vi.waitFor(() => expect(dataService.isFullProjectLoaded()).toBe(true))
        renderMenu()
        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))
        fireEvent.click(screen.getByRole('button', { name: 'Complete release' }))
        const releaseName = await screen.findByRole('textbox', { name: 'Release name' })
        fireEvent.change(releaseName, { target: { value: 'v1' } })
        fireEvent.click(screen.getByRole('button', { name: 'Complete release' }))
        expect(await screen.findByText('Committing release...')).toBeInTheDocument()

        releaseCommit.reject(failure)

        await waitFor(() => expect(screen.queryByText('Committing release...')).toBeNull())
        expect(screen.getByRole('dialog', { name: 'Complete release' })).toBeInTheDocument()
        expect(screen.getByRole('textbox', { name: 'Release name' })).toHaveValue('v1')
        expect(screen.getByRole('textbox', { name: 'Release name' })).toBeEnabled()
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
        expect(screen.getByRole('button', { name: 'Complete release' })).toBeEnabled()
        expect(reportError).toHaveBeenCalledWith(failure, { fallbackMessage: 'Release completion failed' })
    })

    it('opens a sequence beside creation controls and keeps it absent from Run', async () => {
        await activateLocalProject(createBridge())
        setActionBridgeOverride({
            onActionRun: vi.fn(() => vi.fn()),
            registerSequenceSchedule: vi.fn(async () => undefined),
        } as unknown as ElectronActionBridge)
        renderMenu()

        fireEvent.click(screen.getByRole('tab', { name: 'Home' }))
        fireEvent.click(screen.getByRole('button', { name: 'New sequence' }))
        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))
        expect(screen.queryByRole('button', { name: 'New sequence' })).not.toBeInTheDocument();

        expect(cardSequenceDraftService.getSnapshot()).toMatchObject({ cardInternalIds: [], open: true })
    })

    it('shows the Commit shortcut in its tooltip without changing the accessible name or other tooltips', async () => {
        renderMenu()

        const commitButton = screen.getByRole('button', { name: 'Commit' })
        fireEvent.mouseOver(commitButton)
        expect(await screen.findByRole('tooltip')).toHaveTextContent('Commit (Ctrl+S)')
        fireEvent.mouseOut(commitButton)
        await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())

        fireEvent.mouseOver(screen.getByRole('button', { name: 'Open folder' }))
        expect(await screen.findByRole('tooltip')).toHaveTextContent('Open folder')
    })

    it('uses the Commit operation for Ctrl+S from a focused control and prevents native save', async () => {
        await renderProjectWithPendingChanges()
        const commit = vi.spyOn(projectSessionService, 'commit').mockResolvedValue()
        const searchInput = screen.getByRole('textbox', { name: 'Search project' })

        fireEvent.click(screen.getByRole('button', { name: 'Commit' }))
        searchInput.focus()
        const shortcutEvent = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, key: 's' })
        fireEvent(searchInput, shortcutEvent)

        expect(searchInput).toHaveFocus()
        expect(shortcutEvent.defaultPrevented).toBe(true)
        expect(commit).toHaveBeenCalledTimes(2)
    })

    it('enables Home Commit for queued diagram copy and index changes and flushes both', async () => {
        const bridge = createBridge()
        await activateLocalProject(bridge)
        const onDiagramPersisted = vi.fn()
        const diagramPath = 'design/diagrams/edited-copy.json'
        const indexPath = 'design/diagrams/diagram-view.json'
        renderMenu()

        act(() => {
            dataService.scheduleDiagramCommit(
                'diagram-copy',
                diagramPath,
                { content: '{"nodes":[]}', path: diagramPath },
                'Save edited diagram copy',
                onDiagramPersisted,
            )
            dataService.scheduleFileCommit(
                { content: '{"diagrams":{}}', path: indexPath },
                'Update diagram index',
            )
        })

        const commitButton = screen.getByRole('button', { name: 'Commit' })
        await waitFor(() => expect(commitButton).toBeEnabled())
        fireEvent.click(commitButton)

        await waitFor(() => expect(bridge.commit).toHaveBeenCalledOnce())
        expect(bridge.commit).toHaveBeenCalledWith(expect.objectContaining({
            branch: 'main',
            files: expect.arrayContaining([
                { content: '{"nodes":[]}', path: diagramPath },
                { content: '{"diagrams":{}}', path: indexPath },
            ]),
        }))
        expect(onDiagramPersisted).toHaveBeenCalledOnce()
        await waitFor(() => expect(commitButton).toBeDisabled())
    })

    it('prevents exact Ctrl+S without committing while Commit is disabled', async () => {
        const commit = vi.spyOn(projectSessionService, 'commit').mockResolvedValue()
        const bridge = createBridge()
        renderMenu()
        const noProjectEvent = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, key: 's' })
        fireEvent(window, noProjectEvent)
        expect(noProjectEvent.defaultPrevented).toBe(true)

        await activateLocalProject(bridge)
        await waitFor(() => expect(screen.getByRole('button', { name: 'Commit' })).toBeDisabled())
        const noChangesEvent = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, key: 's' })
        fireEvent(window, noChangesEvent)

        expect(noChangesEvent.defaultPrevented).toBe(true)
        expect(commit).not.toHaveBeenCalled()
    })

    it('does not commit during read-only or loading states', async () => {
        await renderProjectWithPendingChanges()
        const commit = vi.spyOn(projectSessionService, 'commit').mockResolvedValue()

        act(() => projectAccessService.setReadOnly(true))
        const readOnlyEvent = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, key: 's' })
        fireEvent(window, readOnlyEvent)

        const loadingSnapshot = { ...projectSessionService.getSnapshot(), isLoading: true }
        vi.spyOn(projectSessionService, 'getSnapshot').mockReturnValue(loadingSnapshot)
        act(() => {
            projectAccessService.setReadOnly(false)
            projectSessionService.dispatchEvent(new Event('changed'))
        })
        await waitFor(() => expect(screen.getByRole('button', { name: 'Commit' })).toBeDisabled())
        const loadingEvent = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, key: 's' })
        fireEvent(window, loadingEvent)

        expect(readOnlyEvent.defaultPrevented).toBe(true)
        expect(loadingEvent.defaultPrevented).toBe(true)
        expect(commit).not.toHaveBeenCalled()
    })

    it('ignores save shortcuts with Alt, Meta, or Shift modifiers', async () => {
        await renderProjectWithPendingChanges()
        const commit = vi.spyOn(projectSessionService, 'commit').mockResolvedValue()
        const events = [
            new KeyboardEvent('keydown', { altKey: true, bubbles: true, cancelable: true, ctrlKey: true, key: 's' }),
            new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 's', metaKey: true }),
            new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, key: 's', shiftKey: true }),
        ]

        events.forEach((event) => fireEvent(window, event))

        expect(events.every((event) => !event.defaultPrevented)).toBe(true)
        expect(commit).not.toHaveBeenCalled()
    })

    it('keeps app-wide Ctrl+S ownership after AppMenu unmounts', async () => {
        const { renderResult } = await renderProjectWithPendingChanges()
        const commit = vi.spyOn(projectSessionService, 'commit').mockResolvedValue()
        renderResult.unmount()
        const shortcutEvent = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, key: 's' })

        fireEvent(window, shortcutEvent)

        expect(shortcutEvent.defaultPrevented).toBe(true)
        expect(commit).toHaveBeenCalledOnce()
    })

    it('keeps search text and mobile actions at intermediate workspace widths', () => {
        renderMenu(true, null, false);

        expect(screen.getByRole('textbox', { name: 'Search project' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Open menu' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument();
    });

    it('renders mobile Home controls in responsive order and hides desktop-only actions', () => {
        renderMenu(true)

        const viewSection = screen.getByRole('group', { name: 'View' })
        const projectSection = screen.getByRole('group', { name: 'Project' })
        const openProjectButton = screen.getByRole('button', { name: 'Open folder' })
        const branchSelect = screen.getByRole('combobox', { name: 'Switch branch' })
        expect(viewSection.compareDocumentPosition(projectSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(openProjectButton.compareDocumentPosition(branchSelect) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'New action' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'New diagram' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'New card' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'GitHub account' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument()
    })

    it('keeps the mobile create menu on Home and preserves the Run toolbar', () => {
        renderMenu(true)

        fireEvent.click(screen.getByRole('button', { name: 'Create' }))
        expect(screen.getByRole('menuitem', { name: 'New action' })).toHaveAttribute('aria-disabled', 'true')
        expect(screen.getByRole('menuitem', { name: 'New card' })).toHaveAttribute('aria-disabled', 'true')
        expect(screen.getByRole('menuitem', { name: 'New diagram' })).toHaveAttribute('aria-disabled', 'true')
        fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })

        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))

        expect(screen.queryByRole('button', { name: 'Create' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Complete release' })).toBeInTheDocument()
    })

    it('opens a local project from the Home project section', async () => {
        const bridge = createBridge()
        window.md2Data = bridge

        renderMenu()
        await openLocalProject()

        expect(dataService.getState().project?.id).toBe('local')
    })

    it('closes the open-project dialog when project loading starts', async () => {
        const bridge = createBridge()
        const projectConfig = createDeferred<{ backgroundShade: 'blue'; projectFolder: string; workingFolder: string }>()
        bridge.loadProjectConfig = vi.fn(async () => await projectConfig.promise)
        window.md2Data = bridge
        renderMenu()

        fireEvent.click(screen.getByRole('button', { name: 'Open folder' }))
        fireEvent.click(await screen.findByRole('button', { name: 'Folder' }))
        fireEvent.click(screen.getByRole('button', { name: 'Choose local repository folder' }))

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Open folder' })).toBeNull())
        expect(projectSessionService.getSnapshot().isLoading).toBe(true)

        projectConfig.resolve({ backgroundShade: 'blue', projectFolder: '', workingFolder: 'design' })
        await waitFor(() => expect(projectSessionService.getSnapshot().isLoading).toBe(false))
    })

    it('updates the shared workspace view mode from the Home view toggle', () => {
        renderMenu()

        fireEvent.click(screen.getByRole('button', { name: 'Text view' }))

        expect(workspaceViewService.getSnapshot().viewMode).toBe('text')

        fireEvent.click(screen.getByRole('button', { name: 'Diagrams view' }))
        expect(workspaceViewService.getSnapshot().viewMode).toBe('diagrams')

        fireEvent.click(screen.getByRole('button', { name: 'Stats view' }))
        expect(workspaceViewService.getSnapshot().viewMode).toBe('stats')
    })

    it('keeps Diagram selected across Board and Diagrams and returns to Home in List', async () => {
        renderMenu()

        fireEvent.click(screen.getByRole('tab', { name: 'Diagram' }))
        expect(screen.getByRole('button', { name: 'Pan' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Metadata' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Adjust New font size' })).toBeDisabled();
        act(() => workspaceViewService.setViewMode('diagrams'));
        expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Home', 'Run', 'Diagram', 'About']);
        expect(screen.getByRole('tab', { name: 'Diagram' })).toHaveAttribute('aria-selected', 'true')

        act(() => workspaceViewService.setViewMode('cards'))
        expect(screen.getByRole('tab', { name: 'Diagram' })).toHaveAttribute('aria-selected', 'true');

        await act(async () => { workspaceViewService.setViewMode('text'); });
        expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Home', 'Run', 'About']);
        expect(screen.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true')
    })

    it('binds Board Diagram tools to the open card editor and keeps the tab after exit', async () => {
        const user = userEvent.setup();
        const choice = EMPTY_DIAGRAM_CHOICES[0];
        const record = { actionId: 'new', createdAt: '2026-01-01T00:00:00Z', id: 'one', label: choice.title, pendingImplementation: true, path: 'design/diagrams/one.json' };
        const diagram = createEmptyDiagramData(choice);
        const card = markdownParsingService.parseCard({ content: '---\ninternalId: first\n---\nDraft', path: 'design/card.md' }, 'design');
        diagramEditSessionService.bindProject({ branch: 'main', id: 'project' });
        vi.spyOn(diagramViewService, 'open').mockResolvedValue();
        vi.spyOn(diagramViewService, 'getSourceSnapshot').mockReturnValue({ diagram, record });
        vi.spyOn(diagramViewService, 'createEmptyDiagram').mockResolvedValue(record);
        vi.spyOn(diagramViewService, 'flushQueuedDiagrams').mockResolvedValue();
        vi.spyOn(dataService.cards, 'requireCardByInternalId').mockReturnValue(card);
        vi.spyOn(dataService.cards, 'linkDiagram').mockImplementation(() => undefined);
        vi.spyOn(dataService.cards, 'flushPendingCommits').mockResolvedValue();
        cardPopupService.showCardDetails('first', document.createElement('button'));
        const entryId = cardPopupService.getSnapshot().at(-1)!.id;
        try {
            renderMenu();
            await user.click(screen.getByRole('tab', { name: 'Diagram' }));
            await act(async () => { await cardPopupService.openDiagram(entryId, choice); });
            await user.click(screen.getByRole('button', { name: 'Pan' }));
            expect(diagramEditSessionService.read.getActiveToolSnapshot()).toBe('pan');
            expect(workspaceViewService.getSnapshot().viewMode).toBe('cards');
            await act(async () => { await cardPopupService.exitDiagram(); });
            expect(screen.getByRole('button', { name: 'Pan' })).toBeDisabled();
            expect(screen.getByRole('tab', { name: 'Diagram' })).toHaveAttribute('aria-selected', 'true');
        } finally {
            await act(async () => {
                await cardPopupService.exitDiagram();
                cardPopupService.close(entryId);
                diagramEditSessionService.clear();
            });
        }
    });

    it('shows Stats tab only in stats view and falls back to Home when leaving', async () => {
        renderMenu()

        expect(screen.queryByRole('tab', { name: 'Stats' })).not.toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: 'Diagrams view' }))
        expect(screen.queryByRole('tab', { name: 'Stats' })).not.toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: 'Stats view' }))
        expect(screen.queryByRole('tab', { name: 'Diagram' })).not.toBeInTheDocument()
        expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Home', 'Run', 'Stats', 'About']);
        fireEvent.click(screen.getByRole('tab', { name: 'Stats' }))

        expect(screen.getByRole('tab', { name: 'Stats' })).toHaveAttribute('aria-selected', 'true')
        expect(screen.getByRole('combobox', { name: 'Dataset' })).toBeInTheDocument()

        // The awaited act lets the queued microtask that resets the selection run.
        await act(async () => { workspaceViewService.setViewMode('cards') })

        expect(screen.queryByRole('tab', { name: 'Stats' })).not.toBeInTheDocument()
        expect(screen.queryByRole('combobox', { name: 'Dataset' })).toBeNull()
        expect(screen.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true')

        // Coming back offers the tab again, unselected, with the stored dataset intact.
        act(() => workspaceViewService.setViewMode('stats'))

        expect(screen.getByRole('tab', { name: 'Stats' })).toHaveAttribute('aria-selected', 'false')
        // The panel is mounted but hidden until its tab is picked again, and keeps its control values.
        expect(screen.getByRole('combobox', { hidden: true, name: 'Dataset' })).toHaveTextContent('Activity over time')
    })

    it('creates a valid action and opens its text-view tab from the Home tab', async () => {
        const bridge = createBridge()
        await activateLocalProject(bridge)
        const listener = vi.fn()
        workspaceNavigationService.addEventListener('open', listener)
        renderMenu()

        fireEvent.click(screen.getByRole('button', { name: 'New action' }))

        await waitFor(() => expect(listener).toHaveBeenCalledOnce())
        await projectPersistenceService.flushPendingChanges()
        const commitRequest = vi.mocked(bridge.commit).mock.calls.at(-1)?.[0]
        const actionFile = commitRequest?.files[0]
        if (!actionFile) throw new Error('Missing persisted action file')
        const persistedDefinition = JSON.parse(actionFile.content) as { id: string, label: string, streaming: boolean }

        expect(actionFile.content).toMatch(/\{\n {2}"description": "Describe this action\.",/u)
        expect(persistedDefinition.streaming).toBe(true)
        expect(actionService.getActionByPath(actionFile.path)).toMatchObject({
            id: persistedDefinition.id,
            label: persistedDefinition.label,
            sourcePath: actionFile.path,
        })
        expect(workspaceViewService.getSnapshot().viewMode).toBe('text')
        expect(listener).toHaveBeenCalledOnce()
        expect((listener.mock.calls[0][0] as CustomEvent<{ path: string }>).detail.path).toBe(actionFile.path)

        actionService.loadFromFiles([actionFile])
        expect(actionService.getActionByPath(actionFile.path)).toMatchObject({
            id: persistedDefinition.id,
            label: persistedDefinition.label,
            sourcePath: actionFile.path,
        })
        workspaceNavigationService.removeEventListener('open', listener)
    })

    it('creates the selected diagram, switches view, starts editing, and focuses the editor', async () => {
        await activateLocalProject(createBridge())
        const record = {
            actionId: 'user-created',
            createdAt: '2026-09-21T12:00:00.000Z',
            id: 'diagram-1',
            label: 'New sequence',
            pendingImplementation: true,
            path: 'design/diagrams/sequence-diagram-1.json',
        }
        vi.spyOn(diagramViewService, 'open').mockResolvedValue()
        const createDiagram = vi.spyOn(diagramViewService, 'createEmptyDiagram').mockResolvedValue(record)
        const startEditing = vi.spyOn(diagramEditSessionService, 'startCreation').mockImplementation(() => undefined)
        const editor = document.createElement('div')
        editor.setAttribute('data-diagram-editor', 'true')
        editor.tabIndex = -1
        document.body.append(editor)
        renderMenu()

        fireEvent.click(screen.getByRole('button', { name: 'New diagram' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Sequence' }))

        await waitFor(() => expect(createDiagram).toHaveBeenCalledWith(expect.objectContaining({ id: 'sequence' })))
        expect(workspaceViewService.getSnapshot().viewMode).toBe('diagrams')
        expect(startEditing).toHaveBeenCalledWith('diagram-1')
        await waitFor(() => expect(document.activeElement).toBe(editor))
    })

    it('saves a dirty diagram before creating the next diagram', async () => {
        await activateLocalProject(createBridge())
        const open = vi.spyOn(diagramViewService, 'open').mockResolvedValue()
        const record = { actionId: 'user-created', createdAt: '2026-09-21T12:00:00.000Z', id: 'second', label: 'Entity', pendingImplementation: true, path: 'design/diagrams/entity.json' }
        const createDiagram = vi.spyOn(diagramViewService, 'createEmptyDiagram').mockResolvedValue(record)
        vi.spyOn(diagramEditSessionService.read, 'getDirtySnapshot').mockReturnValueOnce(true).mockReturnValue(false)
        const save = vi.spyOn(diagramSaveService, 'save').mockResolvedValue(record)
        const startEditing = vi.spyOn(diagramEditSessionService, 'startCreation').mockImplementation(() => undefined)
        renderMenu()

        fireEvent.click(screen.getByRole('button', { name: 'New diagram' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Entity' }))

        await waitFor(() => expect(createDiagram).toHaveBeenCalledOnce())
        expect(save).toHaveBeenCalledOnce()
        expect(open).toHaveBeenCalledOnce()
        expect(startEditing).toHaveBeenCalledWith('second')
    })

    it('keeps the current diagram when saving before creation fails', async () => {
        await activateLocalProject(createBridge())
        const open = vi.spyOn(diagramViewService, 'open').mockResolvedValue()
        const createDiagram = vi.spyOn(diagramViewService, 'createEmptyDiagram')
        vi.spyOn(diagramEditSessionService.read, 'getDirtySnapshot').mockReturnValue(true)
        vi.spyOn(diagramSaveService, 'save').mockRejectedValue(new Error('save failed'))
        const reportError = vi.spyOn(dialogService, 'error')
        renderMenu()

        fireEvent.click(screen.getByRole('button', { name: 'New diagram' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Entity' }))

        await waitFor(() => expect(reportError).toHaveBeenCalledWith(
            expect.objectContaining({ message: 'save failed' }),
            { fallbackMessage: 'Diagram could not be created' },
        ))
        expect(open).not.toHaveBeenCalled()
        expect(createDiagram).not.toHaveBeenCalled()
    })

    it('reports persistence failure without switching view or starting editing', async () => {
        await activateLocalProject(createBridge())
        vi.spyOn(diagramViewService, 'open').mockResolvedValue()
        vi.spyOn(diagramViewService, 'createEmptyDiagram').mockRejectedValue(new Error('commit failed'))
        const startEditing = vi.spyOn(diagramEditSessionService, 'start')
        const reportError = vi.spyOn(dialogService, 'error')
        workspaceViewService.setViewMode('stats')
        renderMenu()

        fireEvent.click(screen.getByRole('button', { name: 'New diagram' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Architecture' }))

        await waitFor(() => expect(reportError).toHaveBeenCalledWith(
            expect.objectContaining({ message: 'commit failed' }),
            { fallbackMessage: 'Diagram could not be created' },
        ))
        expect(workspaceViewService.getSnapshot().viewMode).toBe('stats')
        expect(startEditing).not.toHaveBeenCalled()
    })

    it('disables new diagram for read-only projects and while creation is running', async () => {
        await activateLocalProject(createBridge())
        const record = {
            actionId: 'user-created',
            createdAt: '2026-09-21T12:00:00.000Z',
            id: 'diagram-1',
            label: 'New entity',
            pendingImplementation: true,
            path: 'design/diagrams/entity-diagram-1.json',
        }
        let finishCreation: (value: typeof record) => void = () => { throw new Error('Diagram creation did not start') }
        vi.spyOn(diagramViewService, 'open').mockResolvedValue()
        vi.spyOn(diagramViewService, 'createEmptyDiagram').mockImplementation(async () => (
            await new Promise<typeof record>((resolve) => { finishCreation = resolve })
        ))
        vi.spyOn(diagramEditSessionService, 'start').mockImplementation(() => undefined)
        renderMenu()
        const newDiagramButton = screen.getByRole('button', { name: 'New diagram' })

        expect(newDiagramButton).toBeEnabled()
        act(() => projectAccessService.setReadOnly(true))
        expect(newDiagramButton).toBeDisabled()
        act(() => projectAccessService.setReadOnly(false))

        fireEvent.click(newDiagramButton)
        fireEvent.click(screen.getByRole('menuitem', { name: 'Entity' }))
        await waitFor(() => expect(newDiagramButton).toBeDisabled())
        finishCreation(record)
        await waitFor(() => expect(newDiagramButton).toBeEnabled())
    })

    it.each([
        ['desktop', false],
        ['mobile', true],
    ])('hides explicitly project-scoped actions from the %s Run menu', async (_layout, isMobile) => {
        const bridge = createBridge()
        bridge.loadActionFiles = vi.fn(async () => [
            {
                content: JSON.stringify({
                    appliesTo: { kind: 'project' }, command: 'review', description: 'Review project',
                    id: 'project-review', label: 'Review project', type: 'command',
                }),
                path: 'design/actions/project-review.json',
            },
            {
                content: JSON.stringify({
                    appliesTo: { kind: 'project' }, description: 'Implement project',
                    id: 'project-implement', label: 'Implement project', prompt: 'Implement', type: 'agent',
                }),
                path: 'design/actions/project-implement.json',
            },
        ])
        await activateLocalProject(bridge)

        renderMenu(isMobile)
        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))

        const actions = within(screen.getByRole('group', { name: 'Actions' }))
        expect(actions.queryByRole('button', { name: 'Review project' })).not.toBeInTheDocument()
        expect(actions.queryByRole('button', { name: 'Implement project' })).not.toBeInTheDocument()
        expect(actions.getAllByRole('button')[0]).toHaveAccessibleName('View active schedules')
    })

    it('opens action defaults from the only Setup button and shows saved changes on reopen', async () => {
        configService.clear();
        configService.init({ desktopConfig: {} });
        renderMenu();
        fireEvent.click(screen.getByRole('tab', { name: 'Run' }));
        const setup = within(screen.getByRole('group', { name: 'Setup' }));
        expect(setup.getAllByRole('button')).toHaveLength(1);
        expect(setup.queryByRole('combobox')).toBeNull();
        const open = setup.getByRole('button', { name: 'Action defaults' });
        fireEvent.click(open);
        const dialog = within(screen.getByRole('dialog', { name: 'Action defaults' }));
        fireEvent.mouseDown(dialog.getByRole('combobox', { name: 'Default agent' }));
        fireEvent.click(screen.getByRole('option', { name: 'claude' }));
        fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
        expect(screen.queryByRole('dialog')).toBeNull();
        fireEvent.click(open);
        expect(await screen.findByRole('combobox', { name: 'Default agent' })).toHaveTextContent('claude');
    });

    it('commits pending changes before enabling manual push', async () => {
        const bridge = createBridge()
        const files = [{ content: '---\nid: F-1\ninternalId: f-1\ntitle: Root\nstatus: active\n---\n\n# Root', path: 'design/F-1-root.md' }]
        bridge.loadProjectConfig = vi.fn(async () => ({
            backgroundShade: 'blue' as const,
            projectFolder: '',
            pushMode: 'manual' as const,
            workingFolder: 'design',
        }))
        bridge.loadProject = vi.fn(async () => ({ files, workingFolder: 'design' }))
        bridge.loadProjectRoot = vi.fn(async () => ({ files, workingFolder: 'design' }))
        await activateLocalProject(bridge)

        renderMenu()
        const commitButton = screen.getByRole('button', { name: 'Commit' })
        const pushButton = screen.getByRole('button', { name: 'Push' })
        expect(commitButton).toBeDisabled()
        expect(pushButton).toBeDisabled()

        act(() => {
            dataService.cards.updateCardBody('design/F-1-root.md', 'Changed before push')
        })

        await waitFor(() => expect(commitButton).toBeEnabled())
        expect(pushButton).toBeDisabled()
        fireEvent.click(commitButton)

        await waitFor(() => expect(bridge.commit).toHaveBeenCalled())
        await waitFor(() => expect(pushButton).toBeEnabled())
        fireEvent.click(pushButton)

        await waitFor(() => expect(bridge.push).toHaveBeenCalledWith(expect.objectContaining({ id: 'local' })))
        expect(pushButton).toBeDisabled()
    })

    it('shows a disabled Sentry import button until valid settings are saved', async () => {
        await activateLocalProject(createBridge())
        renderMenu()
        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))
        expect(screen.getByRole('button', { name: 'Import Sentry issues' })).toBeDisabled()

        await saveSentrySettings()

        expect(screen.getByRole('button', { name: 'Import Sentry issues' })).toBeEnabled()
    })

    it('keeps the Sentry import button visible but disabled after a failed settings save', async () => {
        await activateLocalProject(createBridge())
        renderMenu()
        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))
        await saveSentrySettings()

        await act(async () => {
            sentryConnectionService.updateDraft({ cardType: '' })
            await expect(sentryConnectionService.saveDraft()).rejects.toThrow('card type is required')
        })

        expect(screen.getByRole('button', { name: 'Import Sentry issues' })).toBeDisabled()
    })

    it('keeps the Sentry import button visible but disabled after Sentry rejects access', async () => {
        vi.spyOn(dialogService, 'displayError').mockReturnValue(undefined as never)
        await activateLocalProject(createBridge())
        await saveSentrySettings()
        renderMenu()
        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))

        act(() => sentryConnectionService.handleApiError(new SentryApiError('Unauthorized', 401)))

        expect(screen.getByRole('button', { name: 'Import Sentry issues' })).toBeDisabled()
    })

    it('disables the Sentry import button while an import runs', async () => {
        await activateLocalProject(createBridge())
        await saveSentrySettings()
        vi.spyOn(sentryImportService, 'getSnapshot').mockReturnValue({
            confirmation: null,
            isPolling: true,
            lastImportCount: null,
            lastSuccessfulPollAt: null,
            latestError: null,
        })

        renderMenu()
        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))

        const importButton = screen.getByRole('button', { name: 'Import Sentry issues' })
        expect(importButton).toBeDisabled()
        fireEvent.mouseOver(importButton.parentElement as HTMLElement)
        expect(await screen.findByRole('tooltip')).toHaveTextContent('Checking Sentry...')
    })

    it('disables the Sentry import button for a read-only project', async () => {
        await activateLocalProject(createBridge())
        await saveSentrySettings()
        renderMenu()
        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))
        expect(screen.getByRole('button', { name: 'Import Sentry issues' })).toBeEnabled()

        act(() => projectAccessService.setReadOnly(true))

        expect(screen.getByRole('button', { name: 'Import Sentry issues' })).toBeDisabled()
    })

    it('runs one manual Sentry import per click from the Run menu', async () => {
        await activateLocalProject(createBridge())
        await saveSentrySettings()
        const importNow = vi.spyOn(sentryImportService, 'importNow').mockResolvedValue(0)

        renderMenu()
        fireEvent.click(screen.getByRole('tab', { name: 'Run' }))
        fireEvent.click(screen.getByRole('button', { name: 'Import Sentry issues' }))

        expect(importNow).toHaveBeenCalledTimes(1)
    })

    it('pulls only when the primary worktree monitor reports clean incoming commits', async () => {
        let onWorktreesChanged: ((state: {
            error: string | null
            primaryStatus: {
                ahead: number
                baseAhead: number
                baseBehind: number
                behind: number
                dirty: boolean
                hasUpstream: boolean
            }
            project: { branch: string, id: string, rootPath: string }
            records: []
        }) => void) | null = null
        const bridge = createBridge()
        bridge.onWorktreesChanged = vi.fn((callback) => {
            onWorktreesChanged = callback

            return vi.fn()
        })
        await activateLocalProject(bridge)
        renderMenu()
        const pullButton = screen.getByRole('button', { name: 'Pull' })
        expect(pullButton).toBeDisabled()

        act(() => {
            onWorktreesChanged?.({
                error: null,
                primaryStatus: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 1, dirty: false, hasUpstream: true },
                project: { branch: 'main', id: 'local', rootPath: 'C:/repo' },
                records: [],
            })
        })

        await waitFor(() => expect(pullButton).toBeEnabled())
        fireEvent.click(pullButton)
        await waitFor(() => expect(bridge.pull).toHaveBeenCalledWith(expect.objectContaining({ id: 'local' })))
    })
})
