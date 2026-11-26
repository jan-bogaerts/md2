import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Card } from '../../../../data/data_types'
import { setActionBridgeOverride, type ElectronActionBridge } from '../../../../data/electron_action_bridge'
import { actionService } from '../../../../services/actions/action_service'
import { dataService } from '../../../../services/data/data_service'
import { jsonDataService } from '../../../../services/json/json_data_service'
import { openFilesService } from '../../../../services/open_files_service'
import { workspaceNavigationService } from '../../../../services/project/workspace_navigation_service'
import { workspaceViewService } from '../../../../services/project/workspace_view_service'
import { worktreeService } from '../../../../services/project/worktree_service'
import {
    isLocalFileLink,
    openActionConversationLink,
    resolveActionConversationLinkPath,
    resolveActionConversationLinkTooltip,
    resolveConversationRepositoryRoot,
    routeActionConversationJsonLink,
} from './action_conversation_link_navigation'
import {
    INVALID_LOCAL_FILE_LINK_ERROR,
    LOCAL_FILE_LINK_OUTSIDE_REPOSITORY_ERROR,
    localFileLinkError,
} from '../../../../../../shared/local_file_link_errors.mjs'

const REPOSITORY_FILES = [
    'app/src/app.tsx',
    'design/F_89_links.md',
    'design/actions/review.json',
]

function mockLoadedProject() {
    vi.spyOn(dataService, 'getState').mockReturnValue({
        project: { branch: 'main', id: 'local', rootPath: 'C:/repo' },
        runningAgents: [],
        snapshot: {
            activeCards: [],
            backgroundCards: [],
            repositoryFiles: REPOSITORY_FILES,
            workingFolder: 'design',
        },
    })
    vi.spyOn(dataService, 'getConfig').mockReturnValue({
        actionsFolder: 'design/actions',
        archivedFolder: 'design/archived',
        autoCommitDelayMs: 30000,
        backgroundShade: 'blue',
        cardSeparator: '_',
        cardTypes: [],
        deleteBranchAfterIntegration: false,
        deleteBranchesAfterRelease: false,
        diagramFooter: 'Save to {{diagram-file}}.',
        diagramsFolder: 'design/diagrams',
        includeProjectFolderInGit: true,
        pinnedConversations: [],
        projectFolder: 'design',
        pushMode: 'manual',
        releasesFolder: 'design/releases',
        states: [],
        workingFolder: 'design',
    })
    vi.spyOn(worktreeService, 'getRecords').mockReturnValue([])
}

describe('action conversation link navigation', () => {
    afterEach(() => {
        setActionBridgeOverride(null)
        vi.restoreAllMocks()
    })

    it('classifies repository paths and Windows paths as local while preserving web links', () => {
        expect(isLocalFileLink('design/F_89_links.md')).toBe(true)
        expect(isLocalFileLink('C:\\repo\\design\\F_89_links.md')).toBe(true)
        expect(isLocalFileLink('C:%5Crepo%5Cdesign%5CF_89_links.md')).toBe(true)
        expect(isLocalFileLink('/C:/repo/design/F_89_links.md')).toBe(true)
        expect(isLocalFileLink('file:///C:/repo/design/F_89_links.md')).toBe(true)
        expect(isLocalFileLink('https://example.com/file.md')).toBe(false)
        expect(isLocalFileLink('mailto:test@example.com')).toBe(false)
        expect(isLocalFileLink('#details')).toBe(false)
    })

    it('normalizes relative and absolute Windows paths to canonical repository paths', () => {
        expect(resolveActionConversationLinkPath(
            '.\\design\\F_89_links.md',
            'C:\\repo',
            REPOSITORY_FILES,
        )).toBe('design/F_89_links.md')
        expect(resolveActionConversationLinkPath(
            'c:%5Crepo%5Cdesign%5CF_89_links.md',
            'C:\\repo',
            REPOSITORY_FILES,
        )).toBe('design/F_89_links.md')
        expect(resolveActionConversationLinkPath(
            '/C:/repo/design/F_89_links.md:12',
            'C:/repo',
            REPOSITORY_FILES,
        )).toBe('design/F_89_links.md')
    })

    it('leaves missing and out-of-repository targets for desktop validation', () => {
        expect(resolveActionConversationLinkPath(
            '../outside.md',
            'C:/repo',
            REPOSITORY_FILES,
        )).toBeNull()
        expect(resolveActionConversationLinkPath(
            'D:/other/file.md',
            'C:/repo',
            REPOSITORY_FILES,
        )).toBeNull()
        expect(resolveActionConversationLinkPath(
            'design/missing.md',
            'C:/repo',
            REPOSITORY_FILES,
        )).toBeNull()
    })

    it('opens project Markdown in text view', async () => {
        mockLoadedProject()
        const setViewMode = vi.spyOn(workspaceViewService, 'setViewMode')
        const open = vi.spyOn(workspaceNavigationService, 'open').mockImplementation(() => undefined)

        await openActionConversationLink('C:\\repo\\design\\F_89_links.md:12', null)

        expect(setViewMode).toHaveBeenCalledWith('text')
        expect(open).toHaveBeenCalledWith('design/F_89_links.md')
    })

    it('routes loaded project action JSON through JSON data navigation', async () => {
        mockLoadedProject()
        vi.spyOn(actionService, 'getActionByPath').mockReturnValue({ sourcePath: 'design/actions/review.json' } as never)
        vi.spyOn(workspaceViewService, 'getSnapshot').mockReturnValue({ selectedPath: null, viewMode: 'text' })
        const document = { kind: 'json', path: 'design/actions/review.json' }
        vi.spyOn(jsonDataService, 'open').mockResolvedValue(document as never)
        const openJsonDocument = vi.spyOn(openFilesService, 'openJsonDocument').mockImplementation(() => document as never)
        const open = vi.spyOn(workspaceNavigationService, 'open')
        const anchorElement = {} as HTMLElement

        expect(routeActionConversationJsonLink('design/actions/review.JSON', null, anchorElement)).toBe(true)

        await vi.waitFor(() => expect(openJsonDocument).toHaveBeenCalledWith(document))
        expect(open).not.toHaveBeenCalled()
    })

    it('routes assigned-worktree JSON as a local document', async () => {
        mockLoadedProject()
        const state = dataService.getState()
        const card: Card = {
            agentConversationErrors: [], agentConversations: [], content: '', hasFrontmatter: true, isActive: true, path: 'design/F-1.md',
            header: { affects: [], after: null, agentLogReferences: [], branch: 'card-1', changedFiles: [], author: null, id: 'F-1', internalId: 'card-1', owner: null, policy: {}, references: [], status: 'design', title: 'Card', worktree: 1 },
        }
        if (!state.snapshot) throw new Error('Missing test snapshot')
        state.snapshot.activeCards.push(card)
        vi.mocked(worktreeService.getRecords).mockReturnValue([
            { branch: 'card-1', error: null, parkingBranch: 'parking/1', path: 'C:/worktrees/1', status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false }, valid: true },
        ])
        vi.spyOn(workspaceViewService, 'getSnapshot').mockReturnValue({ selectedPath: null, viewMode: 'text' })
        const document = { kind: 'json', path: 'C:/worktrees/1/design/actions/review.json' }
        const openLocal = vi.spyOn(jsonDataService, 'openLocal').mockResolvedValue(document as never)
        vi.spyOn(openFilesService, 'openJsonDocument').mockImplementation(() => document as never)

        expect(routeActionConversationJsonLink('design/actions/review.json', 'card-1', {} as HTMLElement)).toBe(true)

        await vi.waitFor(() => expect(openLocal).toHaveBeenCalledWith('C:/worktrees/1/design/actions/review.json'))
    })

    it('opens another repository file in configured external editor', async () => {
        mockLoadedProject()
        const openInEditor = vi.fn(async () => undefined)
        setActionBridgeOverride({ openInEditor } as unknown as ElectronActionBridge)

        await openActionConversationLink('app/src/app.tsx', null)

        expect(openInEditor).toHaveBeenCalledWith({ path: 'app/src/app.tsx', repositoryRoot: 'C:/repo' })
    })

    it('removes a browser-style leading slash before opening an absolute Windows path', async () => {
        mockLoadedProject()
        const openInEditor = vi.fn(async () => undefined)
        setActionBridgeOverride({ openInEditor } as unknown as ElectronActionBridge)

        await openActionConversationLink('/C:/repo/app/src/app.tsx:33', null)

        expect(openInEditor).toHaveBeenCalledWith({ path: 'C:/repo/app/src/app.tsx:33', repositoryRoot: 'C:/repo' })
    })

    it('opens outside-repository files with the operating system when the editor path rejects them', async () => {
        mockLoadedProject()
        const openInEditor = vi.fn(async () => {
            throw localFileLinkError(LOCAL_FILE_LINK_OUTSIDE_REPOSITORY_ERROR, 'Local file link points outside active repository and registered worktrees')
        })
        const openLocalFileWithSystem = vi.fn(async () => undefined)
        setActionBridgeOverride({ openInEditor, openLocalFileWithSystem } as unknown as ElectronActionBridge)

        await openActionConversationLink('../notes/todo.txt:4', null)

        expect(openLocalFileWithSystem).toHaveBeenCalledWith({ path: '../notes/todo.txt:4', repositoryRoot: 'C:/repo' })
    })

    it('keeps other editor failures without operating system fallback', async () => {
        mockLoadedProject()
        const failure = localFileLinkError(INVALID_LOCAL_FILE_LINK_ERROR, 'Local file link target does not exist: C:/repo/missing.md')
        const openInEditor = vi.fn(async () => {
            throw failure
        })
        const openLocalFileWithSystem = vi.fn(async () => undefined)
        setActionBridgeOverride({ openInEditor, openLocalFileWithSystem } as unknown as ElectronActionBridge)

        await expect(openActionConversationLink('missing.md', null)).rejects.toBe(failure)
        expect(openLocalFileWithSystem).not.toHaveBeenCalled()
    })

    it('reports malformed links as expected link validation errors', async () => {
        mockLoadedProject()
        const openInEditor = vi.fn(async () => undefined)
        setActionBridgeOverride({ openInEditor } as unknown as ElectronActionBridge)

        await expect(openActionConversationLink('design/%E0%A4%A.md', null)).rejects.toMatchObject({ code: INVALID_LOCAL_FILE_LINK_ERROR })
        expect(openInEditor).not.toHaveBeenCalled()
    })

    it('uses current card worktree assignment on every click', async () => {
        mockLoadedProject()
        const state = dataService.getState()
        const card: Card = {
            agentConversationErrors: [], agentConversations: [], content: '', hasFrontmatter: true, isActive: true, path: 'design/F-1.md',
            header: { affects: [], after: null, agentLogReferences: [], branch: 'card-1', changedFiles: [], author: null, id: 'F-1', internalId: 'card-1', owner: null, policy: {}, references: [], status: 'design', title: 'Card', worktree: 1 },
        }
        if (!state.snapshot) throw new Error('Missing test snapshot')
        state.snapshot.activeCards.push(card)
        vi.mocked(worktreeService.getRecords).mockReturnValue([
            { branch: 'card-1', error: null, parkingBranch: 'parking/1', path: 'C:/worktrees/1', status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false }, valid: true },
            { branch: 'card-2', error: null, parkingBranch: 'parking/2', path: 'C:/worktrees/2', status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false }, valid: true },
        ])
        const openInEditor = vi.fn(async () => undefined)
        setActionBridgeOverride({ openInEditor } as unknown as ElectronActionBridge)

        await openActionConversationLink('src/only.js:12', 'card-1')
        card.header.worktree = 2
        card.header.branch = 'card-2';
        await openActionConversationLink('src/only.js:12', 'card-1')
        card.header.worktree = null
        await openActionConversationLink('src/only.js:12', 'card-1')

        expect(openInEditor).toHaveBeenNthCalledWith(1, { path: 'src/only.js:12', repositoryRoot: 'C:/worktrees/1' })
        expect(openInEditor).toHaveBeenNthCalledWith(2, { path: 'src/only.js:12', repositoryRoot: 'C:/worktrees/2' })
        expect(openInEditor).toHaveBeenNthCalledWith(3, { path: 'src/only.js:12', repositoryRoot: 'C:/repo' })
    })

    it('rejects invalid current worktree assignment without primary fallback', () => {
        const snapshot = { activeCards: [{ header: { branch: 'card-1', internalId: 'card-1', worktree: 1 } }], backgroundCards: [], repositoryFiles: [], workingFolder: 'design' };
        const worktrees = [{ branch: 'card-1', error: 'folder missing', path: 'C:/worktrees/1', valid: false }];

        expect(() => resolveConversationRepositoryRoot('card-1', 'C:/repo', snapshot as never, worktrees as never))
            .toThrow('Assigned worktree branch "card-1" is invalid');
    })

    it('keeps local links on the assigned branch when list positions change', () => {
        const snapshot = { activeCards: [{ header: { branch: 'selected', internalId: 'card-1', worktree: 2 } }], backgroundCards: [], repositoryFiles: [], workingFolder: 'design' };
        const selected = { branch: 'selected', error: null, path: 'C:/selected', valid: true };
        expect(resolveConversationRepositoryRoot('card-1', 'C:/repo', snapshot as never, [selected] as never)).toBe(selected.path);
        expect(() => resolveConversationRepositoryRoot('card-1', 'C:/repo', snapshot as never, [{ ...selected, branch: 'other' }] as never)).toThrow(/unavailable/u);
    });
})

describe('resolveActionConversationLinkTooltip', () => {
    afterEach(() => vi.restoreAllMocks())

    function assignCardWorktree() {
        const state = dataService.getState()
        const card: Card = {
            agentConversationErrors: [], agentConversations: [], content: '', hasFrontmatter: true, isActive: true, path: 'design/F-1.md',
            header: { affects: [], after: null, agentLogReferences: [], branch: 'card-1', changedFiles: [], author: null, id: 'F-1', internalId: 'card-1', owner: null, policy: {}, references: [], status: 'design', title: 'Card', worktree: 1 },
        }
        if (!state.snapshot) throw new Error('Missing test snapshot')
        state.snapshot.activeCards.push(card)
        vi.mocked(worktreeService.getRecords).mockReturnValue([
            { branch: 'card-1', error: null, parkingBranch: 'parking/1', path: 'C:/worktrees/1', status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false }, valid: true },
        ])
    }

    it('resolves a relative link against the project root', () => {
        mockLoadedProject()

        expect(resolveActionConversationLinkTooltip('app/src/app.tsx', null)).toBe('C:/repo/app/src/app.tsx')
    })

    it('resolves a relative link against the assigned card worktree', () => {
        mockLoadedProject()
        assignCardWorktree()

        expect(resolveActionConversationLinkTooltip('app/src/app.tsx', 'card-1')).toBe('C:/worktrees/1/app/src/app.tsx')
    })

    it('normalizes an absolute Windows path without joining the root', () => {
        mockLoadedProject()

        expect(resolveActionConversationLinkTooltip('D:\\other\\.\\notes.md', null)).toBe('D:/other/notes.md')
    })

    it('strips the file URL prefix', () => {
        expect(resolveActionConversationLinkTooltip('file:///C:/repo/design/F_89_links.md', null)).toBe('C:/repo/design/F_89_links.md')
    })

    it('resolves parent segments', () => {
        mockLoadedProject()

        expect(resolveActionConversationLinkTooltip('design/../app/src/app.tsx', null)).toBe('C:/repo/app/src/app.tsx')
    })

    it('keeps a numeric line suffix', () => {
        mockLoadedProject()

        expect(resolveActionConversationLinkTooltip('app/src/app.tsx:12', null)).toBe('C:/repo/app/src/app.tsx:12')
    })

    it.each(['https://example.com/file.md', '#details'])('returns %s unchanged', (href) => {
        expect(resolveActionConversationLinkTooltip(href, null)).toBe(href)
    })

    it('returns the raw href when the path cannot be resolved', () => {
        vi.spyOn(dataService, 'getState').mockReturnValue({ project: null, runningAgents: [], snapshot: null })
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        expect(resolveActionConversationLinkTooltip('app/src/app.tsx', null)).toBe('app/src/app.tsx')
        expect(resolveActionConversationLinkTooltip('design/%E0%A4%A.md', null)).toBe('design/%E0%A4%A.md')
        expect(warn).toHaveBeenCalledTimes(2)
    })
})
