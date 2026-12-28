import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_STATES, defaultColumnAccent } from '../../data/data_types'
import { ConfigPage } from './config_page'
import { configService } from '../../services/config/config_service'
import { BUILTIN_AGENT_PROFILES } from '../../data/agent_profiles'
import { DEFAULT_AGENT_ACCOUNTS } from '../../data/agent_accounts'
import { dataService } from '../../services/data/data_service'
import { dialogService } from '../../services/dialog_service'
import { worktreeService } from '../../services/project/worktree_service'
import { CUSTOM_MARKDOWN_STYLE_STORAGE_KEY, MARKDOWN_STYLE_STORAGE_KEY } from '../../theme/use_theme_settings'
import { MARKDOWN_STYLE_PRESETS, type MarkdownStyleConfig, type MarkdownStylePresetName } from '../../theme/theme_config'
import type { DesktopConfigValues } from '../../services/config/config_entries'
import { setDesktopConfigTransportOverride } from '../../services/config/desktop_config_transport'
import { agentCapabilitiesService } from '../../services/agents/agent_capabilities_service'
import { projectAccessService } from '../../services/project/project_access_service'
import type { ProjectReference, StorageService, WorktreeRecord } from '../../data/data_types'
import { createDeferred } from '../../services/test_support/data_service_test_support'
import { SentryApiError } from '../../services/sentry/sentry_api_client'
import { sentryConnectionService } from '../../services/sentry/sentry_connection_service'

const useAppThemeMock = vi.hoisted(() => vi.fn())
const worktreeProject: ProjectReference = { branch: 'main', id: 'project', rootPath: 'C:\\primary' }
const worktreeRecord: WorktreeRecord = {
    branch: 'one', error: null, parkingBranch: 'md2/parking/one', path: 'C:\\one',
    status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false }, valid: true,
}

function agentSelection(activeAgent: string, model = '', thinkingLevel: 'none' | 'low' | 'medium' | 'high' | 'max' = 'none') {
    return { activeAgent, permissionMode: 'ask-for-approval' as const, settingsByAgent: { [activeAgent]: { model, thinkingLevel } } }
}

const SENTRY_SETTINGS = { apiToken: 'token', cardState: 'to fix', cardType: 'bug' as const, organization: 'acme', projects: ['frontend'] }

vi.mock('../../theme/use_app_theme', () => ({ useAppTheme: useAppThemeMock }))

function renderConfigPage(hash: string, strict = false) {
    const configPage = <ConfigPage hash={hash} />

    return render(strict ? <StrictMode>{configPage}</StrictMode> : configPage)
}

function mockMatchMedia(matches: boolean) {
    window.matchMedia = ((query: string) => ({
        addEventListener: () => {},
        addListener: () => {},
        dispatchEvent: () => false,
        matches,
        media: query,
        onchange: null,
        removeEventListener: () => {},
        removeListener: () => {},
    })) as unknown as typeof window.matchMedia
}

function initConfigFromElectronBridge() {
    const desktopConfig = window.md2Config?.getDesktopConfig() ?? null
    configService.init({ desktopConfig })
}

function initWorktreeConfig(storage: StorageService, records: WorktreeRecord[] = [worktreeRecord]) {
    worktreeService.init({
        assignCardWorktree: vi.fn(),
        cardSeparatorProvider: () => '-',
        clearCardBranch: vi.fn(),
        flushPendingChanges: vi.fn(async () => undefined),
        projectFolderProvider: () => 'design',
        projectProvider: () => worktreeProject,
        queueIntegratedActivity: vi.fn(async () => undefined),
        snapshotProvider: () => null,
        storageProvider: () => storage,
        unassignCardWorktree: vi.fn(),
    })
    const subscription = vi.mocked(storage.onWorktreesChanged!).mock.calls[0]?.[0]
    if (!subscription) throw new Error('Missing worktree subscription')
    subscription({ error: null, primaryStatus: null, project: worktreeProject, records })
}

describe('ConfigPage', () => {
    beforeEach(() => {
        window.location.hash = '#/config'
        useAppThemeMock.mockReturnValue({
            markdownStyle: 'modern',
            markdownStyleConfig: MARKDOWN_STYLE_PRESETS.modern,
            setCustomMarkdownStyle: (config: MarkdownStyleConfig) => {
                window.localStorage.setItem(MARKDOWN_STYLE_STORAGE_KEY, 'custom')
                window.localStorage.setItem(CUSTOM_MARKDOWN_STYLE_STORAGE_KEY, JSON.stringify(config))
            },
            setMarkdownStyle: (preset: MarkdownStylePresetName) => {
                window.localStorage.setItem(MARKDOWN_STYLE_STORAGE_KEY, preset)
            },
        })
    })

    afterEach(() => {
        cleanup()
        vi.useRealTimers()
        configService.clear()
        worktreeService.clear()
        window.location.hash = '#/config'
        mockMatchMedia(false)
        window.localStorage.clear()
        delete window.md2Config
        delete window.md2Data
        delete window.md2RemoteControl
        setDesktopConfigTransportOverride(null)
        projectAccessService.setReadOnly(false)
    })

    it('renders typed editors with descriptions', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)

        renderConfigPage('')

        expect(screen.getByRole('switch', { name: 'Delete integrated card branch' })).toBeInTheDocument()
        expect(screen.getByRole('slider', { name: 'Auto commit delay' })).toBeInTheDocument()
        expect(screen.getByText('Delay before editor changes are committed after typing stops.')).toBeInTheDocument()
        expect(screen.getByRole('region', { name: 'Project' })).not.toHaveClass('MuiPaper-root')
        expect(screen.queryByLabelText('GitHub scopes')).toBeNull()
    })

    it('lists the config tabs without a React app tab and defaults to the project tab', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)

        renderConfigPage('#react')

        expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Project', 'Sentry', 'Markdown', 'Desktop'])
        expect(screen.queryByRole('tab', { name: 'React app' })).toBeNull()
        expect(screen.queryByRole('switch', { name: 'Startup splash' })).toBeNull()
        expect(screen.getByRole('tab', { name: 'Project' })).toHaveAttribute('aria-selected', 'true')
        expect(screen.getByRole('region', { name: 'Project' })).toBeInTheDocument()
    })

    it('holds push mode, branch cleanup and the auto commit delay in the git group without a diff command', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)

        renderConfigPage('#project')
        const gitGroup = screen.getByRole('region', { name: 'Git' })

        expect(within(gitGroup).getByText(/branch cleanup/u)).toBeInTheDocument()
        expect(within(gitGroup).getByText(/auto-commit waits/u)).toBeInTheDocument()
        expect(within(gitGroup).queryByRole('textbox', { name: 'Diff command' })).not.toBeInTheDocument()
        expect(within(gitGroup).getByRole('combobox', { name: 'Push mode' })).toBeInTheDocument()
        expect(within(gitGroup).getByRole('switch', { name: 'Delete integrated card branch' })).toBeInTheDocument()
        expect(within(gitGroup).getByRole('switch', { name: 'Delete released card branches' })).toBeInTheDocument()
        expect(within(gitGroup).getByRole('slider', { name: 'Auto commit delay' })).toBeInTheDocument()

        const groupText = gitGroup.textContent ?? ''
        const fieldOrder = [
            'Push mode',
            'Delete integrated card branch',
            'Delete released card branches',
            'Auto commit delay',
        ].map((label) => groupText.indexOf(label))

        expect(fieldOrder.every((position) => position >= 0)).toBe(true)
        expect(fieldOrder).toEqual([...fieldOrder].sort((first, second) => first - second))
    })

    it('renders only the section selected by the hash route', () => {
        mockMatchMedia(false)
        configService.init()

        renderConfigPage('#desktop')

        expect(screen.getByLabelText('Agent')).toBeInTheDocument()
        expect(screen.getByRole('switch', { name: 'Agent task tracking' })).not.toBeChecked()
        expect(screen.queryByRole('switch', { name: 'Delete integrated card branch' })).toBeNull()
        expect(screen.getByRole('tab', { name: 'Desktop' })).toHaveAttribute('href', '#/config/desktop')
    })

    it('renders global markdown settings in a dedicated tab', () => {
        mockMatchMedia(false)
        configService.init()

        renderConfigPage('#markdown')

        expect(screen.getByRole('tab', { name: 'Markdown' })).toHaveAttribute('href', '#/config/markdown')
        expect(screen.getByRole('region', { name: 'Markdown' })).toBeInTheDocument()
        expect(screen.getByLabelText('Markdown style preview')).toBeInTheDocument()
        fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Style' }))
        expect(screen.getByRole('option', { name: 'Custom' })).toBeInTheDocument()
    })

    it('switches edited presets to custom and saves the style in local storage', () => {
        mockMatchMedia(false)
        configService.init()

        renderConfigPage('#markdown')
        fireEvent.click(screen.getByLabelText('Edit Body style'))
        fireEvent.change(screen.getByRole('textbox', { name: 'Font size' }), { target: { value: '1.2rem' } })
        fireEvent.keyDown(screen.getByRole('presentation'), { key: 'Escape' })

        expect(screen.getByRole('combobox', { name: 'Style' })).toHaveTextContent('Custom')
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(window.localStorage.getItem(MARKDOWN_STYLE_STORAGE_KEY)).toBe('custom')
        expect(JSON.parse(window.localStorage.getItem(CUSTOM_MARKDOWN_STYLE_STORAGE_KEY)!).body.fontSize).toBe('1.2rem')
    })

    it('discards unsaved markdown style edits', () => {
        mockMatchMedia(false)
        configService.init()

        renderConfigPage('#markdown')
        fireEvent.click(screen.getByLabelText('Edit Body style'))
        fireEvent.change(screen.getByRole('textbox', { name: 'Font size' }), { target: { value: '1.2rem' } })
        fireEvent.keyDown(screen.getByRole('presentation'), { key: 'Escape' })
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

        expect(window.localStorage.getItem(MARKDOWN_STYLE_STORAGE_KEY)).toBeNull()
        expect(window.localStorage.getItem(CUSTOM_MARKDOWN_STYLE_STORAGE_KEY)).toBeNull()
    })

    it('keeps custom settings when replacing them is not confirmed', () => {
        mockMatchMedia(false)
        configService.init()
        const confirmReplace = vi.spyOn(window, 'confirm').mockReturnValue(false)

        renderConfigPage('#markdown')
        fireEvent.click(screen.getByLabelText('Edit Body style'))
        fireEvent.change(screen.getByRole('textbox', { name: 'Font size' }), { target: { value: '1.2rem' } })
        fireEvent.keyDown(screen.getByRole('presentation'), { key: 'Escape' })
        fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Style' }))
        fireEvent.click(screen.getByRole('option', { name: 'Serif' }))

        expect(confirmReplace).toHaveBeenCalledWith('Replace custom Markdown settings with the selected predefined style?')
        expect(screen.getByRole('combobox', { name: 'Style' })).toHaveTextContent('Custom')
        fireEvent.click(screen.getByLabelText('Edit Body style'))
        expect(screen.getByRole('textbox', { name: 'Font size' })).toHaveValue('1.2rem')
        confirmReplace.mockRestore()
    })

    it('loads the config draft once under StrictMode', () => {
        mockMatchMedia(false)
        configService.init()
        const loadDraft = vi.spyOn(configService, 'loadDraft')

        configService.loadProjectConfig(null)

        renderConfigPage('', true)

        expect(loadDraft).toHaveBeenCalledTimes(1)
        expect(screen.getByRole('switch', { name: 'Delete integrated card branch' })).toBeInTheDocument()
    })

    it('keeps the draft through StrictMode remount and discards it on real unmount', () => {
        vi.useFakeTimers()
        mockMatchMedia(false)
        configService.init()

        const { unmount } = renderConfigPage('', true)

        act(() => {
            vi.runOnlyPendingTimers()
        })

        expect(configService.getDraft()).not.toBeNull()

        unmount()
        act(() => {
            vi.runOnlyPendingTimers()
        })

        expect(configService.getDraft()).toBeNull()
        vi.useRealTimers()
    })

    it('hides the project folder Git option for storage that cannot keep the folder local', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const supportsLocalOnly = vi.spyOn(dataService.projectLoading, 'supportsLocalOnlyProjectFolder').mockReturnValue(false)

        renderConfigPage('')

        expect(screen.queryByRole('switch', { name: 'Include project folder in Git' })).toBeNull()
        supportsLocalOnly.mockRestore()
    })

    it('shows the project folder Git option on for a local project without the field', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig({ workingFolder: 'active' })
        const supportsLocalOnly = vi.spyOn(dataService.projectLoading, 'supportsLocalOnlyProjectFolder').mockReturnValue(true)

        renderConfigPage('')

        expect(screen.getByRole('switch', { name: 'Include project folder in Git' })).toBeChecked()
        supportsLocalOnly.mockRestore()
    })

    it('does not allow keeping a repository-root project folder out of Git', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig({ projectFolder: '' })
        const supportsLocalOnly = vi.spyOn(dataService.projectLoading, 'supportsLocalOnlyProjectFolder').mockReturnValue(true)

        renderConfigPage('')

        expect(screen.getByRole('switch', { name: 'Include project folder in Git' })).toBeDisabled()
        supportsLocalOnly.mockRestore()
    })

    it('saves draft edits into active config', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockResolvedValue()

        renderConfigPage('')
        fireEvent.click(screen.getByRole('switch', { name: 'Delete integrated card branch' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(configService.get('project.deleteBranchAfterIntegration')).toBe(true)
        saveProjectConfig.mockRestore()
    })

    it('reports success and closes the config page after saving', async () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockResolvedValue()
        const reportSuccess = vi.spyOn(dialogService, 'success')

        renderConfigPage('')
        fireEvent.click(screen.getByRole('switch', { name: 'Delete integrated card branch' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => {
            expect(reportSuccess).toHaveBeenCalledWith('Config saved')
            expect(window.location.hash).toBe('')
        })

        reportSuccess.mockRestore()
        saveProjectConfig.mockRestore()
    })

    it('saves slider draft edits into active config', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockResolvedValue()

        renderConfigPage('')
        fireEvent.change(screen.getByRole('slider', { name: 'Auto commit delay' }), { target: { value: '5000' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(configService.get('project.autoCommitDelayMs')).toBe(5000)
        saveProjectConfig.mockRestore()
    })

    it('does not save project config when only the markdown style changed', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockResolvedValue()

        renderConfigPage('#markdown')
        fireEvent.click(screen.getByLabelText('Edit Body style'))
        fireEvent.change(screen.getByRole('textbox', { name: 'Font size' }), { target: { value: '1.2rem' } })
        fireEvent.keyDown(screen.getByRole('presentation'), { key: 'Escape' })
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(saveProjectConfig).not.toHaveBeenCalled()
        saveProjectConfig.mockRestore()
    })

    it('saves project config when project config changed', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockResolvedValue()

        renderConfigPage('#project')
        configService.setDraftValue('project.pushMode', 'auto')
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(saveProjectConfig).toHaveBeenCalledTimes(1)
        saveProjectConfig.mockRestore()
    })

    it('shows release and archived folder project settings', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)

        renderConfigPage('#project')

        expect(screen.getByLabelText('Releases folder')).toHaveValue('history')
        expect(screen.getByLabelText('Archived folder')).toHaveValue('archived')
    })

    it('disables project configuration fields for read-only projects', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        projectAccessService.setReadOnly(true)

        renderConfigPage('#project')

        expect(screen.getByLabelText('Releases folder')).toBeDisabled()
        expect(screen.getByLabelText('Archived folder')).toBeDisabled()
    })

    it('offers the allowed background shades in the Project section', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)

        renderConfigPage('#project')
        fireEvent.mouseDown(screen.getByLabelText('Background shade'))

        expect(screen.getByRole('option', { name: 'Neutral' })).toBeInTheDocument()
        expect(screen.getByRole('option', { name: 'Blue' })).toBeInTheDocument()
        expect(screen.getByRole('option', { name: 'Green' })).toBeInTheDocument()
        expect(screen.getByRole('option', { name: 'Red' })).toBeInTheDocument()
        expect(screen.getByRole('option', { name: 'Purple' })).toBeInTheDocument()
        expect(screen.getByRole('option', { name: 'Amber' })).toBeInTheDocument()
    })

    it('warns when the card separator is changed', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig({ workingFolder: 'design' })
        const reportWarning = vi.spyOn(dialogService, 'warning')

        renderConfigPage('#project')
        fireEvent.mouseDown(screen.getByLabelText('Card separator'))
        fireEvent.click(screen.getByRole('option', { name: 'Underscore (_)' }))

        expect(reportWarning).toHaveBeenCalledWith(
            'Saving this change will rename existing card files and update their IDs.',
            { critical: true, title: 'Card files will be renamed' },
        )
        reportWarning.mockRestore()
    })

    it('renames card files before saving a changed separator', async () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig({ workingFolder: 'design' })
        const updateCardSeparator = vi.spyOn(dataService.projectLoading, 'updateCardSeparator').mockResolvedValue(2)
        const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockResolvedValue()

        renderConfigPage('#project')
        fireEvent.mouseDown(screen.getByLabelText('Card separator'))
        fireEvent.click(screen.getByRole('option', { name: 'Underscore (_)' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => {
            expect(updateCardSeparator).toHaveBeenCalledWith('-', '_')
            expect(saveProjectConfig).toHaveBeenCalledTimes(1)
        })
        expect(updateCardSeparator.mock.invocationCallOrder[0]).toBeLessThan(saveProjectConfig.mock.invocationCallOrder[0])
        expect(configService.get('project.cardSeparator')).toBe('_')

        updateCardSeparator.mockRestore()
        saveProjectConfig.mockRestore()
    })

    it('edits project columns through the column editor', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)

        renderConfigPage('#project')
        fireEvent.click(screen.getByRole('button', { name: 'new' }))
        const columnPopup = within(screen.getByRole('dialog', { name: 'Edit column' }))
        fireEvent.change(columnPopup.getByLabelText('Name'), { target: { value: 'backlog' } })
        fireEvent.click(columnPopup.getByRole('button', { name: 'Save' }))

        const states = configService.getDraft()?.['project.states']

        expect(states?.[0]).toEqual({ alwaysVisible: true, color: defaultColumnAccent(0), state: 'backlog' })
        expect(states?.slice(1)).toEqual(DEFAULT_STATES.slice(1))
    })

    it('groups the project tab into folders, cards, git, appearance and diagrams', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)

        renderConfigPage('#project')
        const groupHeadings = screen.getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent)

        expect(groupHeadings).toEqual(['Folders', 'Cards', 'Git', 'Appearance', 'Diagrams'])
    })

    it('warns once about removed card types when the draft is saved', async () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockResolvedValue()
        const reportWarning = vi.spyOn(dialogService, 'warning')

        renderConfigPage('#project')
        fireEvent.click(screen.getByRole('button', { name: 'Bug' }))
        fireEvent.click(within(screen.getByRole('dialog', { name: 'Edit card type' })).getByRole('button', { name: 'Delete' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(saveProjectConfig).toHaveBeenCalledTimes(1))
        expect(reportWarning).toHaveBeenCalledTimes(1)
        expect(reportWarning).toHaveBeenCalledWith(
            'Saving removes card types bug. Cards still using them render without a colour or ID prefix.',
            { critical: true, title: 'Project config values removed' },
        )
        expect(configService.get('project.cardTypes').map((cardType) => cardType.type)).toEqual(['feature', 'job'])

        reportWarning.mockRestore()
        saveProjectConfig.mockRestore()
    })

    it('keeps the config page visible while project config save is pending', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockReturnValue(new Promise(() => undefined))

        renderConfigPage('#project')
        configService.setDraftValue('project.pushMode', 'auto')
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(screen.getByRole('tablist', { name: 'Config sections' })).toBeInTheDocument()
        expect(screen.getByLabelText('Push mode')).toBeInTheDocument()
        saveProjectConfig.mockRestore()
    })

    it('applies worktree removals before additions and before project config persistence', async () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const pendingAddition = createDeferred<void>()
        const storage = {
            addWorktree: vi.fn(() => pendingAddition.promise),
            onWorktreesChanged: vi.fn(() => vi.fn()),
            refreshWorktrees: vi.fn(async () => undefined),
            removeWorktree: vi.fn(async () => undefined),
            selectWorktreeFolder: vi.fn(async () => 'C:\\two'),
        } as unknown as StorageService
        initWorktreeConfig(storage)
        const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockResolvedValue()

        renderConfigPage('#project')
        fireEvent.click(screen.getByRole('button', { name: 'Add linked worktree' }))
        await screen.findByText('Pending addition')
        fireEvent.click(screen.getByRole('button', { name: 'Remove worktree 1' }))
        fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remove linked worktree?' })).not.toBeInTheDocument())
        configService.setDraftValue('project.pushMode', 'auto')
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(storage.addWorktree).toHaveBeenCalledWith(worktreeProject, 'C:\\two'))
        expect(storage.removeWorktree).toHaveBeenCalledWith(worktreeProject, worktreeRecord.path, 'folder')
        expect(vi.mocked(storage.removeWorktree!).mock.invocationCallOrder[0])
            .toBeLessThan(vi.mocked(storage.addWorktree!).mock.invocationCallOrder[0])
        expect(saveProjectConfig).not.toHaveBeenCalled()
        expect(screen.getByText('Setting up worktrees with Git...')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Add linked worktree' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

        pendingAddition.resolve()
        await waitFor(() => expect(saveProjectConfig).toHaveBeenCalledOnce())
        expect(vi.mocked(storage.addWorktree!).mock.invocationCallOrder[0])
            .toBeLessThan(saveProjectConfig.mock.invocationCallOrder[0])
        saveProjectConfig.mockRestore()
    })

    it('keeps unapplied worktree and config drafts after partial Git failure', async () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const secondRecord = { ...worktreeRecord, branch: 'two', path: 'C:\\two' }
        const failure = new Error('second removal failed')
        const storage = {
            addWorktree: vi.fn(async () => undefined),
            onWorktreesChanged: vi.fn(() => vi.fn()),
            refreshWorktrees: vi.fn(async () => undefined),
            removeWorktree: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure),
            selectWorktreeFolder: vi.fn(async () => null),
        } as unknown as StorageService
        initWorktreeConfig(storage, [worktreeRecord, secondRecord])
        const reportError = vi.spyOn(dialogService, 'error')
        const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockResolvedValue()
        const previousPushMode = configService.get('project.pushMode')

        renderConfigPage('#project')
        fireEvent.click(screen.getByRole('button', { name: 'Remove worktree 1' }))
        fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remove linked worktree?' })).not.toBeInTheDocument())
        fireEvent.click(screen.getByRole('button', { name: 'Remove worktree 2' }))
        fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
        await waitFor(() => expect(screen.getAllByText('Pending removal')).toHaveLength(2))
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remove linked worktree?' })).not.toBeInTheDocument())
        configService.setDraftValue('project.pushMode', previousPushMode === 'auto' ? 'manual' : 'auto')
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(reportError).toHaveBeenCalledWith(failure, { fallbackMessage: 'Worktree setup failed' }))
        expect(storage.refreshWorktrees).toHaveBeenCalledWith(worktreeProject)
        expect(worktreeService.getDraft()?.removals).toEqual([{ mode: 'folder', path: secondRecord.path }])
        expect(configService.get('project.pushMode')).toBe(previousPushMode)
        expect(saveProjectConfig).not.toHaveBeenCalled()
        expect(window.location.hash).toBe('#/config')
        reportError.mockRestore()
        saveProjectConfig.mockRestore()
    })

    it('discards pending worktree changes on Cancel', async () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const storage = {
            addWorktree: vi.fn(async () => undefined),
            onWorktreesChanged: vi.fn(() => vi.fn()),
            refreshWorktrees: vi.fn(async () => undefined),
            removeWorktree: vi.fn(async () => undefined),
            selectWorktreeFolder: vi.fn(async () => 'C:\\two'),
        } as unknown as StorageService
        initWorktreeConfig(storage)

        renderConfigPage('#project')
        fireEvent.click(screen.getByRole('button', { name: 'Add linked worktree' }))
        await screen.findByText('Pending addition')
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

        expect(worktreeService.getDraft()).toBeNull()
        expect(storage.addWorktree).not.toHaveBeenCalled()
        expect(storage.removeWorktree).not.toHaveBeenCalled()
    })

    it('reports project config save errors through the dialog service', async () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockRejectedValue(new Error('GitHub save failed'))
        const reportError = vi.spyOn(dialogService, 'error')

        renderConfigPage('#project')
        configService.setDraftValue('project.pushMode', 'auto')
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => {
            expect(reportError).toHaveBeenCalledWith(expect.any(Error), { fallbackMessage: 'Config save failed' })
        })
        expect(window.location.hash).toBe('#/config')

        reportError.mockRestore()
        saveProjectConfig.mockRestore()
    })

    it('cancels draft edits without changing active config', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)

        renderConfigPage('')
        fireEvent.click(screen.getByRole('switch', { name: 'Delete integrated card branch' }))
        fireEvent.change(screen.getByRole('slider', { name: 'Auto commit delay' }), { target: { value: '5000' } })
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

        expect(configService.get('project.deleteBranchAfterIntegration')).toBe(false)
        expect(configService.get('project.autoCommitDelayMs')).toBe(30000)
        expect(window.location.hash).toBe('')
    })

    it('scrolls desktop section tabs separately from the active section content', () => {
        mockMatchMedia(false)
        configService.init({
            desktopConfig: {
                agentProfiles: BUILTIN_AGENT_PROFILES,
                agentSelection: { activeAgent: 'codex', permissionMode: 'ask-for-approval', settingsByAgent: { codex: { model: '', thinkingLevel: 'none' } } },
            },
        })
        configService.loadProjectConfig(null)

        renderConfigPage('#project')

        expect(screen.getByRole('dialog', { name: 'Config' })).toBeInTheDocument()
        expect(screen.getByLabelText('Config dialog body')).toHaveStyle({ overflow: 'hidden' })
        expect(screen.getByRole('navigation', { name: 'Config section navigation' })).toHaveStyle({ overflow: 'auto' })
        expect(screen.getByRole('region', { name: 'Config section content' })).toHaveStyle({ overflow: 'auto' })
        expect(screen.getByRole('tablist', { name: 'Config sections' })).toHaveAttribute('aria-orientation', 'vertical')
        expect(screen.getByRole('tab', { name: 'Project' })).toHaveAttribute('href', '#/config/project')
        expect(screen.getByRole('tab', { name: 'Sentry' })).toHaveAttribute('href', '#/config/sentry')
        expect(screen.getByRole('tab', { name: 'Desktop' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('MuiButton-outlined')
        expect(screen.getByRole('button', { name: 'Save' })).toHaveClass('MuiButton-contained')
    })

    it('uses horizontal section tabs on mobile', () => {
        mockMatchMedia(true)
        configService.init()

        renderConfigPage('#connection')

        expect(screen.getByRole('tablist', { name: 'Config sections' })).not.toHaveAttribute('aria-orientation', 'vertical')
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
    })

    it('discards edits and closes from Escape', async () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)

        renderConfigPage('')
        fireEvent.click(screen.getByRole('switch', { name: 'Delete integrated card branch' }))
        fireEvent.keyDown(screen.getByRole('dialog', { name: 'Config' }), { key: 'Escape' })

        await waitFor(() => expect(window.location.hash).toBe(''))
        expect(configService.get('project.deleteBranchAfterIntegration')).toBe(false)
    })

    it('pushes desktop config edits through the electron bridge on save', () => {
        mockMatchMedia(false)
        const setDesktopConfig = vi.fn(async (values: DesktopConfigValues) => values)
        window.md2Config = {
            getDesktopConfig: () => ({
                agentProfiles: BUILTIN_AGENT_PROFILES,
                agentSelection: agentSelection('codex'),
            }),
            setDesktopConfig,
        }
        initConfigFromElectronBridge()

        renderConfigPage('#desktop')
        configService.setDraftValue('desktop.agentSelection', agentSelection('claude'))
        fireEvent.change(screen.getByLabelText('Editor command'), { target: { value: 'notepad "{{file}}"' } })
        fireEvent.click(screen.getByRole('switch', { name: 'Agent task tracking' }))
        fireEvent.click(screen.getByRole('switch', { name: 'Codex web search' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(setDesktopConfig).toHaveBeenCalledWith({
            agentSelection: agentSelection('claude'),
            agentAccounts: DEFAULT_AGENT_ACCOUNTS,
            agentProfiles: BUILTIN_AGENT_PROFILES,
            agentTaskTrackingEnabled: true,
            codexSearchEnabled: false,
            diffViewType: 'split',
            editorCommand: 'notepad "{{file}}"',
            mergeConflictResolverCommand: '',
            remoteControlPort: 20877,
        })

        delete window.md2Config
    })


    it('closes Config before restarting an active server on changed port', async () => {
        mockMatchMedia(false)
        const setDesktopConfig = vi.fn(async (values: DesktopConfigValues) => values)
        const stop = vi.fn(async () => {
            expect(window.location.hash).toBe('')

            return { active: false, clientCount: 0, endpoint: null }
        })
        const start = vi.fn(async () => ({ active: true, clientCount: 0, endpoint: 'ws://127.0.0.1:20878' }))
        window.md2Config = { getDesktopConfig: () => ({ remoteControlPort: 20877 }), setDesktopConfig }
        window.md2RemoteControl = {
            getStatus: vi.fn(async () => ({ active: true, clientCount: 0, endpoint: 'ws://127.0.0.1:20877' })),
            onStatusChange: vi.fn(() => () => undefined),
            start,
            stop,
        }
        initConfigFromElectronBridge()
        renderConfigPage('#desktop')

        fireEvent.change(screen.getByLabelText('Remote-control port'), { target: { value: '20878' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(start).toHaveBeenCalledOnce())
        expect(stop).toHaveBeenCalledOnce()
        expect(setDesktopConfig).toHaveBeenCalledWith(expect.objectContaining({ remoteControlPort: 20878 }))
        expect(stop.mock.invocationCallOrder[0]).toBeLessThan(start.mock.invocationCallOrder[0])
    })

    it('leaves server stopped and reports a bind failure after port save', async () => {
        mockMatchMedia(false)
        const bindError = new Error('listen EADDRINUSE: address already in use')
        const error = vi.spyOn(dialogService, 'error')
        const stop = vi.fn(async () => ({ active: false, clientCount: 0, endpoint: null }))
        const start = vi.fn(async () => { throw bindError })
        window.md2Config = {
            getDesktopConfig: () => ({ remoteControlPort: 20877 }),
            setDesktopConfig: vi.fn(async (values: DesktopConfigValues) => values),
        }
        window.md2RemoteControl = {
            getStatus: vi.fn(async () => ({ active: true, clientCount: 0, endpoint: 'ws://127.0.0.1:20877' })),
            onStatusChange: vi.fn(() => () => undefined),
            start,
            stop,
        }
        initConfigFromElectronBridge()
        renderConfigPage('#desktop')

        fireEvent.change(screen.getByLabelText('Remote-control port'), { target: { value: '20878' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(error).toHaveBeenCalledWith(bindError, { fallbackMessage: 'Remote-control restart failed' }))
        expect(stop).toHaveBeenCalledOnce()
        expect(start).toHaveBeenCalledOnce()
        expect(window.location.hash).toBe('')
    })

    it('does not restart when changed port is saved while server is stopped', async () => {
        mockMatchMedia(false)
        const stop = vi.fn()
        const start = vi.fn()
        window.md2Config = {
            getDesktopConfig: () => ({ remoteControlPort: 20877 }),
            setDesktopConfig: vi.fn(async (values: DesktopConfigValues) => values),
        }
        window.md2RemoteControl = {
            getStatus: vi.fn(async () => ({ active: false, clientCount: 0, endpoint: null })),
            onStatusChange: vi.fn(() => () => undefined),
            start,
            stop,
        }
        initConfigFromElectronBridge()
        renderConfigPage('#desktop')

        fireEvent.change(screen.getByLabelText('Remote-control port'), { target: { value: '20878' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(window.location.hash).toBe(''))
        expect(stop).not.toHaveBeenCalled()
        expect(start).not.toHaveBeenCalled()
    })

    it('does not inspect or restart server when saved port is unchanged', async () => {
        mockMatchMedia(false)
        const getStatus = vi.fn()
        const stop = vi.fn()
        const start = vi.fn()
        window.md2Config = {
            getDesktopConfig: () => ({ remoteControlPort: 20877 }),
            setDesktopConfig: vi.fn(async (values: DesktopConfigValues) => values),
        }
        window.md2RemoteControl = { getStatus, onStatusChange: vi.fn(() => () => undefined), start, stop }
        initConfigFromElectronBridge()
        renderConfigPage('#desktop')

        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(window.location.hash).toBe(''))
        expect(getStatus).not.toHaveBeenCalled()
        expect(stop).not.toHaveBeenCalled()
        expect(start).not.toHaveBeenCalled()
    })

    it('does not inspect or restart server when Config is cancelled', async () => {
        mockMatchMedia(false)
        const getStatus = vi.fn()
        const stop = vi.fn()
        const start = vi.fn()
        window.md2Config = {
            getDesktopConfig: () => ({ remoteControlPort: 20877 }),
            setDesktopConfig: vi.fn(async (values: DesktopConfigValues) => values),
        }
        window.md2RemoteControl = { getStatus, onStatusChange: vi.fn(() => () => undefined), start, stop }
        initConfigFromElectronBridge()
        renderConfigPage('#desktop')

        fireEvent.change(screen.getByLabelText('Remote-control port'), { target: { value: '20878' } })
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

        await waitFor(() => expect(window.location.hash).toBe(''))
        expect(getStatus).not.toHaveBeenCalled()
        expect(stop).not.toHaveBeenCalled()
        expect(start).not.toHaveBeenCalled()
    })

    it('awaits remote persistence, applies returned config, then reloads availability', async () => {
        mockMatchMedia(false)
        const hostConfig: DesktopConfigValues = {
            agentSelection: agentSelection('custom', 'host-model', 'medium'),
            agentAccounts: DEFAULT_AGENT_ACCOUNTS,
            agentProfiles: [{ command: ['custom'], defaultThinkingLevel: 'none', models: ['host-model'], name: 'custom' }],
            agentTaskTrackingEnabled: false,
            codexSearchEnabled: true,
            diffViewType: 'split',
            editorCommand: 'code "{{file}}"',
            mergeConflictResolverCommand: '',
            remoteControlPort: 20877,
        }
        let acknowledgeSave: (value: DesktopConfigValues) => void = () => undefined
        const saveDesktopConfig = vi.fn(() => new Promise<DesktopConfigValues>((resolve) => {
            acknowledgeSave = resolve
        }))
        setDesktopConfigTransportOverride({ loadDesktopConfig: vi.fn(async () => hostConfig), saveDesktopConfig })
        vi.spyOn(agentCapabilitiesService, 'reload').mockResolvedValue()
        configService.init()
        configService.replaceDesktopConfig(hostConfig)
        renderConfigPage('#desktop')
        configService.setDraftValue('desktop.agentSelection', agentSelection('custom', 'saved-model', 'medium'))

        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(saveDesktopConfig).toHaveBeenCalledWith({ ...hostConfig, agentSelection: agentSelection('custom', 'saved-model', 'medium') })
        expect(configService.get('desktop.agentSelection')).toEqual(agentSelection('custom', 'host-model', 'medium'))
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

        acknowledgeSave({ ...hostConfig, agentSelection: agentSelection('custom', 'normalized-model', 'medium') })
        await waitFor(() => expect(configService.get('desktop.agentSelection')).toEqual(agentSelection('custom', 'normalized-model', 'medium')))
        expect(agentCapabilitiesService.reload).toHaveBeenCalledOnce()
    })

    it('keeps remote desktop edits in draft when persistence fails', async () => {
        mockMatchMedia(false)
        const hostConfig: DesktopConfigValues = {
            agentSelection: agentSelection('codex'),
            agentAccounts: DEFAULT_AGENT_ACCOUNTS,
            agentProfiles: BUILTIN_AGENT_PROFILES,
            agentTaskTrackingEnabled: false,
            codexSearchEnabled: true,
            diffViewType: 'split',
            editorCommand: 'code "{{file}}"',
            mergeConflictResolverCommand: '',
            remoteControlPort: 20877,
        }
        const saveError = new Error('Host rejected desktop config')
        setDesktopConfigTransportOverride({
            loadDesktopConfig: vi.fn(async () => hostConfig),
            saveDesktopConfig: vi.fn(async () => { throw saveError }),
        })
        const error = vi.spyOn(dialogService, 'error')
        const success = vi.spyOn(dialogService, 'success')
        configService.init()
        configService.replaceDesktopConfig(hostConfig)
        renderConfigPage('#desktop')
        configService.setDraftValue('desktop.agentSelection', agentSelection('codex', 'unsaved-model'))

        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(error).toHaveBeenCalledWith(saveError, { fallbackMessage: 'Config save failed' }))
        expect(configService.get('desktop.agentSelection')).toEqual(agentSelection('codex'))
        expect(success).not.toHaveBeenCalled()
    })

    it('adds an agent profile with fields and persists it through the desktop bridge', async () => {
        mockMatchMedia(false)
        const setDesktopConfig = vi.fn(async (values: DesktopConfigValues) => values)
        window.md2Config = {
            getDesktopConfig: () => ({
                agentProfiles: BUILTIN_AGENT_PROFILES,
                agentSelection: agentSelection('codex'),
            }),
            setDesktopConfig,
        }
        initConfigFromElectronBridge()

        renderConfigPage('#desktop')
        fireEvent.click(screen.getByRole('button', { name: 'Add profile' }))

        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
        expect(screen.queryByLabelText('Access levels')).not.toBeInTheDocument()
        expect(screen.queryByLabelText('Approval policies')).not.toBeInTheDocument()

        fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'local' } })
        fireEvent.change(screen.getByLabelText('Command'), { target: { value: '["local-agent", "{{model}}"]' } })
        fireEvent.change(screen.getByLabelText('Model argument'), { target: { value: '--model' } })
        fireEvent.change(screen.getByLabelText('Models'), { target: { value: 'gpt-5, gpt-5-mini' } })
        fireEvent.change(screen.getByLabelText('Profile default model'), { target: { value: 'gpt-5' } })
        fireEvent.change(screen.getByLabelText('Monthly subscription cost (USD)'), { target: { value: '100' } })
        fireEvent.change(screen.getByLabelText('Resume command'), { target: { value: '["local", "resume", "{{sessionId}}"]' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save profile' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(setDesktopConfig).toHaveBeenCalledWith(expect.objectContaining({
            agentProfiles: expect.arrayContaining([
                expect.objectContaining({
                    command: ['local-agent', '{{model}}'],
                    defaultModel: 'gpt-5',
                    defaultThinkingLevel: 'none',
                    modelArgument: '--model',
                    monthlySubscriptionCostUsd: 100,
                    models: ['gpt-5', 'gpt-5-mini'],
                    name: 'local',
                    resumeCommand: ['local', 'resume', '{{sessionId}}'],
                }),
            ]),
        }))
        await waitFor(() => expect(configService.get('desktop.agentProfiles')).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'local' }),
        ])))

        delete window.md2Config
    })

    it('edits and removes user agent profiles while built-ins stay non-removable', async () => {
        mockMatchMedia(false)
        const setDesktopConfig = vi.fn(async (values: DesktopConfigValues) => values)
        window.md2Config = {
            getDesktopConfig: () => ({
                agentProfiles: [...BUILTIN_AGENT_PROFILES, { command: ['local-agent'], defaultThinkingLevel: 'none', models: ['local-model'], name: 'local' }],
                agentSelection: agentSelection('codex'),
            }),
            setDesktopConfig,
        }
        initConfigFromElectronBridge()

        renderConfigPage('#desktop')

        expect(screen.getAllByText('Built-in')).toHaveLength(2)

        fireEvent.click(screen.getByRole('button', { name: 'Edit local' }))
        fireEvent.change(screen.getByLabelText('Command'), { target: { value: '["edited-agent"]' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save profile' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(setDesktopConfig).toHaveBeenLastCalledWith(expect.objectContaining({agentProfiles: expect.arrayContaining([expect.objectContaining({ command: ['edited-agent'], name: 'local' })])}))
        await waitFor(() => expect(configService.get('desktop.agentProfiles')).toEqual(expect.arrayContaining([
            expect.objectContaining({ command: ['edited-agent'], name: 'local' }),
        ])))
        renderConfigPage('#desktop')

        fireEvent.click(screen.getByRole('button', { name: 'Remove local' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => {
            const lastCall = setDesktopConfig.mock.calls.at(-1)?.[0]
            expect(lastCall).toBeDefined()
            if (!lastCall) throw new Error('Desktop config was not persisted')
            expect(lastCall.agentProfiles).not.toEqual(expect.arrayContaining([expect.objectContaining({ name: 'local' })]))
        })

        delete window.md2Config
    })

    it('overrides built-in profile models', () => {
        mockMatchMedia(false)
        const setDesktopConfig = vi.fn(async (values: DesktopConfigValues) => values)
        window.md2Config = {
            getDesktopConfig: () => ({agentProfiles: BUILTIN_AGENT_PROFILES, agentSelection: agentSelection('codex')}),
            setDesktopConfig,
        }
        initConfigFromElectronBridge()
        renderConfigPage('#desktop')

        fireEvent.click(screen.getByRole('button', { name: 'Edit codex' }))
        fireEvent.change(screen.getByLabelText('Models'), { target: { value: 'project-model, project-fast' } })
        fireEvent.change(screen.getByLabelText('Profile default model'), { target: { value: 'project-model' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save profile' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(setDesktopConfig).toHaveBeenLastCalledWith(expect.objectContaining({agentProfiles: expect.arrayContaining([expect.objectContaining({models: ['project-model', 'project-fast'], name: 'codex'})])}))

        delete window.md2Config
    })

    it('renders desktop config values initialized during bootstrap', () => {
        mockMatchMedia(false)
        window.md2Config = {
            getDesktopConfig: () => ({
                agentProfiles: BUILTIN_AGENT_PROFILES,
                agentSelection: agentSelection('claude'),
            }),
            setDesktopConfig: vi.fn(async (values: DesktopConfigValues) => values),
        }
        initConfigFromElectronBridge()

        renderConfigPage('#desktop')

        expect(configService.get('desktop.agentSelection').activeAgent).toBe('claude')
        expect(screen.getByRole('tab', { name: 'Desktop' })).toBeInTheDocument()

        delete window.md2Config
    })

    it('shows disabled desktop config entries in web mode', () => {
        mockMatchMedia(false)
        configService.init()

        renderConfigPage('#desktop')

        expect(screen.getByRole('tab', { name: 'Desktop' })).toBeInTheDocument()
        expect(screen.getByLabelText('Agent')).toHaveAttribute('aria-disabled', 'true')
        expect(screen.queryByLabelText('Project location')).not.toBeInTheDocument()
    })

    it('never touches the desktop bridge in web mode', () => {
        mockMatchMedia(false)
        configService.init()
        configService.loadProjectConfig(null)
        const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockResolvedValue()

        renderConfigPage('')
        fireEvent.click(screen.getByRole('switch', { name: 'Delete integrated card branch' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(window.md2Config).toBeUndefined()
        saveProjectConfig.mockRestore()
    })

    describe('Sentry settings', () => {
        const sentryProject: ProjectReference = { branch: 'main', id: 'sentry-project' }
        const validateProject = vi.fn(async () => undefined)

        beforeEach(async () => {
            mockMatchMedia(false)
            configService.init()
            configService.loadProjectConfig(null)
            sentryConnectionService.init({ apiClient: { validateProject }, storage: window.localStorage })
            sentryConnectionService.setProject(sentryProject)
            sentryConnectionService.updateDraft(SENTRY_SETTINGS)
            await sentryConnectionService.saveDraft()
            validateProject.mockClear()
        })

        afterEach(() => {
            vi.restoreAllMocks()
            validateProject.mockReset()
            sentryConnectionService.setProject(null)
        })

        it('validates and saves a replacement token with the config', async () => {
            const reportSuccess = vi.spyOn(dialogService, 'success')
            renderConfigPage('#sentry')
            act(() => sentryConnectionService.updateDraft({ apiToken: 'replacement' }))

            fireEvent.click(screen.getByRole('button', { name: 'Save' }))

            await waitFor(() => expect(reportSuccess).toHaveBeenCalledWith('Config saved'))
            expect(validateProject).toHaveBeenCalledWith(expect.objectContaining({ apiToken: 'replacement' }))
            expect(sentryConnectionService.getSnapshot()).toMatchObject({ importAvailable: true, settings: { apiToken: 'replacement' } })
        })

        it('reports invalid Sentry settings, keeps the config open and blocks imports', async () => {
            validateProject.mockRejectedValue(new SentryApiError('Unauthorized', 401))
            const reportSuccess = vi.spyOn(dialogService, 'success')
            const displayError = vi.spyOn(dialogService, 'displayError')
            const saveProjectConfig = vi.spyOn(configService, 'saveProjectConfig').mockResolvedValue()
            renderConfigPage('#sentry')
            act(() => sentryConnectionService.updateDraft({ apiToken: 'replacement' }))

            fireEvent.click(screen.getByRole('button', { name: 'Save' }))

            await waitFor(() => expect(displayError).toHaveBeenCalledWith(
                'Project "frontend": Sentry rejected the API token. Update the token in Config > Sentry and save.',
                expect.objectContaining({ title: 'Sentry settings not saved' }),
            ))
            expect(reportSuccess).not.toHaveBeenCalled()
            expect(saveProjectConfig).not.toHaveBeenCalled()
            expect(screen.getByRole('dialog', { name: 'Config' })).toBeInTheDocument()
            expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
            expect(sentryConnectionService.getSnapshot()).toMatchObject({ importAvailable: false, settings: { apiToken: 'token' } })
        })

        it('discards a failed Sentry draft on cancel and restores imports', async () => {
            validateProject.mockRejectedValue(new Error('Project not found'))
            vi.spyOn(dialogService, 'displayError')
            renderConfigPage('#sentry')
            act(() => sentryConnectionService.updateDraft({ apiToken: 'replacement' }))
            fireEvent.click(screen.getByRole('button', { name: 'Save' }))
            await waitFor(() => expect(sentryConnectionService.getSnapshot().importAvailable).toBe(false))

            fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

            expect(sentryConnectionService.getDraft().apiToken).toBe('token')
            expect(sentryConnectionService.getSnapshot().importAvailable).toBe(true)
        })

        it('saves unrelated settings without validating unchanged or unconfigured Sentry settings', async () => {
            sentryConnectionService.setProject({ branch: 'main', id: 'unconfigured' })
            const reportSuccess = vi.spyOn(dialogService, 'success')
            vi.spyOn(configService, 'saveProjectConfig').mockResolvedValue()
            renderConfigPage('')

            fireEvent.click(screen.getByRole('switch', { name: 'Delete integrated card branch' }))
            fireEvent.click(screen.getByRole('button', { name: 'Save' }))

            await waitFor(() => expect(reportSuccess).toHaveBeenCalledWith('Config saved'))
            expect(validateProject).not.toHaveBeenCalled()
        })
    })
})
