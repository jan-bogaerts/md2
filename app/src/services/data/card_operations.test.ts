import { afterEach, describe, expect, it, vi } from 'vitest'
import { orderByAfter } from '../../data/card_ordering'
import type { CommitRequest, MarkdownFile, ProjectSnapshot, StorageService } from '../../data/data_types'
import { searchProject } from '../search/search_project';
import { configService } from '../config/config_service'
import { projectPersistenceService } from '../project/project_persistence_service'
import { DIALOG_SERVICE_EVENT, dialogService, type DialogServiceMessage, type DialogSeverity } from '../dialog_service'
import { telemetryService } from '../telemetry/telemetry_service'
import { activeCardFile, createDataService, createDeferred, createStorage, files } from '../test_support/data_service_test_support'
import { openFilesService } from '../open_files_service'
import { actionService } from '../actions/action_service'
import {
    CARD_ADDED_EVENT,
    CARD_CHANGED_EVENT,
    CARD_PATH_CHANGED_EVENT,
    CARD_REMOVED_EVENT,
    cardCollectionFieldChangedEvent,
    cardFieldChangedEvent,
    type CardAddedEventDetail,
    type CardChangedEventDetail,
    type CardRemovedEventDetail,
} from './data_service'
import { markdownParsingService } from './markdown_parsing_service'
import type { SentryIssueImport } from '../sentry/sentry_types'

function sentryIssue(id: string, title = `Issue ${id}`): SentryIssueImport {
    return {
        event: {
            environment: 'production',
            eventId: `event-${id}`,
            message: `Message ${id}`,
            release: '1.0.0',
            stackFrames: [{ columnNumber: 4, fileName: 'app.ts', functionName: 'run', lineNumber: 12 }],
        },
        issue: {
            count: '3',
            culprit: 'run',
            firstSeen: '2026-01-01T00:00:00Z',
            id,
            lastSeen: '2026-01-02T00:00:00Z',
            link: `https://sentry.example.com/issues/${id}`,
            title,
        },
    }
}

function recordDialogMessages(severity: DialogSeverity) {
    const messages: string[] = []
    const handleDialogMessage = (event: Event) => {
        const message = (event as CustomEvent<DialogServiceMessage>).detail
        if (message.severity === severity) messages.push(message.message)
    }
    dialogService.addEventListener(DIALOG_SERVICE_EVENT, handleDialogMessage)

    return {
        messages,
        stop: () => dialogService.removeEventListener(DIALOG_SERVICE_EVENT, handleDialogMessage),
    }
}

function createMovePersistenceStorage(initialFiles: MarkdownFile[]) {
    let persistedFiles = initialFiles
    const commit = vi.fn<StorageService['commit']>(async (request) => {
        const committedFilesByPath = new Map(request.files.map((file) => [file.path, file]))
        persistedFiles = persistedFiles.map((file) => committedFilesByPath.get(file.path) ?? file)

        return request.files
    })
    const loadPersistedFiles = async () => ({ files: persistedFiles, workingFolder: 'design' })
    const storage = createStorage({
        commit,
        loadProject: vi.fn(loadPersistedFiles),
        loadProjectRoot: vi.fn(loadPersistedFiles),
    })

    return { commit, storage }
}

function orderedInternalIds(snapshot: ProjectSnapshot | null, status: string) {
    const cards = snapshot?.activeCards.filter((card) => card.header.status === status) ?? []

    return orderByAfter(cards).map((card) => card.header.internalId)
}

describe('CardOperations', () => {
    afterEach(() => {
        for (const document of openFilesService.getRegisteredDocuments()) openFilesService.discardDocument(document)
        vi.useRealTimers()
        delete window.md2Actions
        configService.clear()
    })

    it('stores branch identity with assignment and retains it after ordinary unassignment', async () => {
        configService.init()
        const service = createDataService()
        service.init({ storage: createStorage() })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })

        service.cards.assignCardWorktree(files[0].path, 1, 'f-1-root')
        service.cards.updateCardWorktree(files[0].path, null)

        const card = service.getState().snapshot?.activeCards.find(({ path }) => path === files[0].path)
        if (!card) throw new Error('Expected assigned card')

        const serializedCard = markdownParsingService.serializeCard(card)
        expect(card.header).toMatchObject({ branch: 'f-1-root', worktree: null })
        expect(serializedCard.content).toContain('branch: f-1-root')
        expect(serializedCard.content).not.toContain('worktree:')
    })

    it('keeps a worktree assignment after pending preparation and a later internal save', async () => {
        configService.init()
        const cardFile = activeCardFile('a')
        const noteFile = { content: '# Original note', path: 'design/note.md' }
        const loadedFiles = [cardFile, noteFile]
        const commit = vi.fn<StorageService['commit']>(async (request) => request.files)
        const writeFiles = vi.fn<NonNullable<StorageService['writeFiles']>>(async () => undefined)
        const loadProjectFiles = vi.fn(async () => ({ files: loadedFiles, workingFolder: 'design' }))
        const storage = createStorage({
            commit,
            listRepositoryFiles: vi.fn(async () => loadedFiles.map(({ path }) => path)),
            loadProject: loadProjectFiles,
            loadProjectRoot: loadProjectFiles,
            writeFiles,
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const assignedCard = service.getState().snapshot?.activeCards[0]
        if (!assignedCard) throw new Error('Expected loaded card')

        service.cards.updateCardWorktree(cardFile.path, 2)
        await service.writePendingFiles()
        await service.cards.saveProjectFile({ ...noteFile, content: '# Updated note' }, 'Update note')
        await service.cards.flushPendingCommits()

        const currentCard = service.getState().snapshot?.activeCards[0]
        expect(writeFiles).toHaveBeenCalledWith({
            branch: 'main',
            files: [expect.objectContaining({ content: expect.stringContaining('worktree: 2'), path: cardFile.path })],
        })
        expect(currentCard).toBe(assignedCard)
        expect(currentCard?.header.worktree).toBe(2)
    })

    it('adds and persists a missing card internal ID during project load', async () => {
        configService.init()
        const legacyFile = {
            content: '---\nid: F-1\ntitle: Legacy\nstatus: todo\n---\n\n# Legacy',
            path: 'design/F-1-legacy.md',
        }
        const storage = createStorage({loadProjectRoot: vi.fn(async () => ({ files: [legacyFile], workingFolder: 'design' }))})
        const service = createDataService()
        service.init({ storage })

        const snapshot = await service.projectLoading.openProject({ branch: 'main', id: 'project' })

        expect(snapshot.activeCards[0].header.internalId).toEqual(expect.any(String))
        expect(service.getPersistenceSnapshot().hasPendingFileCommit).toBe(false)
        expect(service.getState().snapshot?.activeCards[0].header.internalId).toBe(snapshot.activeCards[0].header.internalId)
        expect(storage.commit).toHaveBeenCalledWith({
            branch: 'main',
            files: [expect.objectContaining({ content: expect.stringContaining('internalId:'), path: legacyFile.path })],
            message: 'Add missing card internal IDs',
        })
    })

    it('keeps a BOM-prefixed card internal ID during project loading and reloading', async () => {
        configService.init()
        const existingInternalId = 'c164f4d4-eb82-4332-aa5d-f88eb62ff5b2'
        const cardFile = {
            content: `\uFEFF---\nid: F-376\ninternalId: ${existingInternalId}\ntitle: Existing\nstatus: ready\n---\n\n# Existing`,
            path: 'design/F-376-existing.md',
        }
        const loadProjectFiles = vi.fn(async () => ({ files: [cardFile], workingFolder: 'design' }))
        const storage = createStorage({
            listRepositoryFiles: vi.fn(async () => [cardFile.path]),
            loadProject: loadProjectFiles,
            loadProjectRoot: loadProjectFiles,
        })
        const service = createDataService()
        service.init({ storage })

        const openedSnapshot = await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const reloadedSnapshot = await service.projectLoading.reloadCurrentProjectSnapshot()

        expect(openedSnapshot.activeCards[0].header.internalId).toBe(existingInternalId)
        expect(reloadedSnapshot?.activeCards[0].header.internalId).toBe(existingInternalId)
        const commitMessages = vi.mocked(storage.commit).mock.calls.map(([request]) => request.message)
        expect(commitMessages).not.toContain('Add missing card internal IDs')
    })

    it('generates and persists a fresh internal ID whenever storage still lacks one', async () => {
        configService.init()
        const legacyFile = {
            content: '---\nid: F-1\ntitle: Legacy\nstatus: todo\n---\n\n# Legacy',
            path: 'design/F-1-legacy.md',
        }
        const storage = createStorage({
            listRepositoryFiles: vi.fn(async () => [legacyFile.path]),
            loadProject: vi.fn(async () => ({ files: [legacyFile], workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: [legacyFile], workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        const firstSnapshot = await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const firstInternalId = firstSnapshot.activeCards[0].header.internalId
        vi.mocked(storage.commit).mockClear()
        const secondSnapshot = await service.projectLoading.reloadCurrentProjectSnapshot()

        expect(secondSnapshot?.activeCards[0].header.internalId).toEqual(expect.any(String))
        expect(secondSnapshot?.activeCards[0].header.internalId).not.toBe(firstInternalId)
        expect(storage.commit).toHaveBeenCalledOnce()
        expect(storage.commit).toHaveBeenLastCalledWith({
            branch: 'main',
            files: [expect.objectContaining({ content: expect.stringContaining('internalId:'), path: legacyFile.path })],
            message: 'Add missing card internal IDs',
        })
    })

    it('adds internal IDs to archived and released cards but leaves regular markdown untouched', async () => {
        configService.init()
        const plainFiles = [
            { content: '# Notes', path: 'design/architecture/notes.md' },
            { content: '---\ntitle: Archived\n---\n\n# Archived', path: 'design/archived/F-2-archived.md' },
            { content: '---\ntitle: Released\n---\n\n# Released', path: 'design/history/v1/F-3-released.md' },
        ]
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: plainFiles, workingFolder: 'design/active' })),
            loadProjectConfig: vi.fn(async () => ({
                archivedFolder: 'archived',
                projectFolder: 'design',
                releasesFolder: 'history',
                workingFolder: 'active',
            })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design/active' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await vi.waitFor(() => expect(service.getState().snapshot?.backgroundCards).toHaveLength(3))

        const cards = service.getState().snapshot?.backgroundCards ?? []
        expect(cards.find(({ path }) => path === 'design/architecture/notes.md')?.header.internalId).toBeNull()
        expect(cards.find(({ path }) => path === 'design/archived/F-2-archived.md')?.header.internalId).toEqual(expect.any(String))
        expect(cards.find(({ path }) => path === 'design/history/v1/F-3-released.md')?.header.internalId).toEqual(expect.any(String))
        expect(storage.commit).toHaveBeenCalledWith(expect.objectContaining({
            files: expect.arrayContaining([
                expect.objectContaining({ path: 'design/archived/F-2-archived.md' }),
                expect.objectContaining({ path: 'design/history/v1/F-3-released.md' }),
            ]),
            message: 'Add missing card internal IDs',
        }))
        const committedPaths = vi.mocked(storage.commit).mock.calls.flatMap(([request]) => request.files.map(({ path }) => path))
        expect(committedPaths).not.toContain('design/architecture/notes.md')
    })

    it('queues a created card for the shared commit batch and auto-pushes after flush', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await service.cards.createCard({ body: 'Body', title: 'New Card', type: 'feature' }, 'new')

        expect(storage.commit).not.toHaveBeenCalled()
        expect(service.hasPendingFile('design/F-4-new-card.md')).toBe(true)
        await service.cards.flushPendingCommits()
        expect(storage.commit).toHaveBeenCalledWith(expect.objectContaining({ message: 'Create design/F-4-new-card.md' }) as CommitRequest)
        expect(storage.push).toHaveBeenCalledWith({ branch: 'main', id: 'project' })
    })

    it('writes a created card to disk before the timed commit and keeps it pending', async () => {
        configService.init()
        const writeFiles = vi.fn<NonNullable<StorageService['writeFiles']>>(async () => undefined)
        const storage = createStorage({ writeFiles })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })

        const file = await service.cards.createCard({ body: 'Body', title: 'New Card', type: 'feature' }, 'new')
        await service.writePendingFiles()

        expect(writeFiles).toHaveBeenCalledOnce()
        expect(writeFiles.mock.calls[0][0]).toMatchObject({ branch: 'main', files: [{ path: file.path }] })
        expect(writeFiles.mock.calls[0][0].files[0].content).toContain('Body')
        expect(storage.commit).not.toHaveBeenCalled()
        expect(service.hasPendingFile(file.path)).toBe(true)
    })

    it('rejects a pending file write when storage cannot write without committing', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })

        const file = await service.cards.createCard({ body: 'Body', title: 'New Card', type: 'feature' }, 'new')

        await expect(service.writePendingFiles()).rejects.toThrow('Current storage cannot write files without committing')
        expect(service.hasPendingFile(file.path)).toBe(true)
    })

    it('includes edits made before the first flush in the created card commit', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })

        const file = await service.cards.createCard({ body: 'Initial body', title: 'New Card', type: 'feature' }, 'new')
        service.cards.updateCardBody(file.path, 'Edited body')
        await service.cards.flushPendingCommits()

        expect(storage.commit).toHaveBeenCalledOnce()
        expect(vi.mocked(storage.commit).mock.calls[0][0].files[0].content).toContain('Edited body')
        expect(service.hasPendingFile(file.path)).toBe(false)
    })

    it('imports unseen Sentry issues with sequential IDs in one commit and one local batch', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const added = vi.fn()
        service.addEventListener(CARD_ADDED_EVENT, added)
        vi.mocked(storage.commit).mockClear()

        const importedFiles = await service.cards.importSentryIssues({
            apiBaseUrl: 'https://sentry.example.com/',
            cardState: 'to fix',
            cardType: 'bug',
            issues: [sentryIssue('100'), sentryIssue('101'), sentryIssue('100')],
            organization: 'acme',
            projectId: 'project',
        })

        expect(importedFiles.map(({ path }) => path)).toEqual([
            'design/B-1-issue-100.md',
            'design/B-2-issue-101.md',
        ])
        expect(storage.commit).toHaveBeenCalledOnce()
        expect(storage.commit).toHaveBeenCalledWith(expect.objectContaining({
            branch: 'main',
            files: importedFiles,
            message: 'Import 2 Sentry issues',
        }))
        expect(added).toHaveBeenCalledTimes(2)
        const importedCards = service.getState().snapshot?.activeCards.filter(({ header }) => !!header.sentryIssueId) ?? []
        expect(new Set(importedCards.map(({ header }) => header.internalId)).size).toBe(2)
        expect(importedCards.map(({ header }) => header.status)).toEqual(['to fix', 'to fix'])
        expect(importedCards[0].header).toMatchObject({
            sentryBaseUrl: 'https://sentry.example.com',
            sentryIssueId: '100',
            sentryOrganization: 'acme',
        })
        expect(importedFiles[0].content).toContain('**Event ID:** event-100')
        expect(importedFiles[0].content).not.toContain('# Goal')
        expect(importedFiles[0].content).toContain('`app.ts:12:4` — run')
        await vi.waitFor(() => expect(storage.push).toHaveBeenCalledWith({ branch: 'main', id: 'project' }))
    })

    it('uses compact Sentry title for header and configured-separator filename while retaining full body title', async () => {
        configService.init();
        const storage = createStorage({loadProjectConfig: vi.fn(async () => ({ cardSeparator: '_' as const, projectFolder: '', workingFolder: 'design' }))});
        const service = createDataService();
        service.init({ storage });
        await service.projectLoading.openProject({ branch: 'main', id: 'project' });
        const fullTitle = `  Checkout   failed: ${'x'.repeat(60)} 😀  `;
        const compactTitle = `Checkout failed: ${'x'.repeat(33)}`;

        const [importedFile] = await service.cards.importSentryIssues({
            apiBaseUrl: 'https://sentry.example.com',
            cardState: 'to fix',
            cardType: 'bug',
            issues: [sentryIssue('100', fullTitle)],
            organization: 'acme',
            projectId: 'project',
        });

        expect(importedFile.path).toBe(`design/B_1_checkout_failed_${'x'.repeat(33)}.md`);
        const importedCard = service.getState().snapshot?.activeCards.find(({ header }) => header.sentryIssueId === '100');
        expect(importedCard?.header.title).toBe(compactTitle);
        expect(importedFile.content).toContain(`**Title:** ${fullTitle}`);
    });

    it('deduplicates repeated imports from current loaded card identities', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const request = {
            apiBaseUrl: 'https://sentry.example.com',
            cardState: 'to fix',
            cardType: 'bug',
            issues: [sentryIssue('100')],
            organization: 'acme',
            projectId: 'project',
        }
        vi.mocked(storage.commit).mockClear()

        await service.cards.importSentryIssues(request)
        const secondImport = await service.cards.importSentryIssues(request)

        expect(secondImport).toEqual([])
        expect(storage.commit).toHaveBeenCalledOnce()
    })

    it('uses normalized base URL and organization as part of Sentry identity scope', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        vi.mocked(storage.commit).mockClear()

        await service.cards.importSentryIssues({ apiBaseUrl: 'https://one.example.com', cardState: 'to fix', cardType: 'bug', issues: [sentryIssue('100')], organization: 'acme', projectId: 'project' })
        await service.cards.importSentryIssues({ apiBaseUrl: 'https://two.example.com', cardState: 'to fix', cardType: 'bug', issues: [sentryIssue('100')], organization: 'acme', projectId: 'project' })

        expect(storage.commit).toHaveBeenCalledTimes(2)
        expect(service.getState().snapshot?.activeCards.filter(({ header }) => header.sentryIssueId === '100')).toHaveLength(2)
    })

    it('fails missing Sentry card configuration before changing local state', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const originalCount = service.getState().snapshot?.activeCards.length
        vi.mocked(storage.commit).mockClear()

        await expect(service.cards.importSentryIssues({
            apiBaseUrl: 'https://sentry.example.com',
            cardState: 'missing',
            cardType: 'bug',
            issues: [sentryIssue('100')],
            organization: 'acme',
            projectId: 'project',
        })).rejects.toThrow('Configured Sentry card state no longer exists: missing')

        expect(service.getState().snapshot?.activeCards).toHaveLength(originalCount ?? 0)
        expect(storage.commit).not.toHaveBeenCalled()
    })

    it('leaves no partial in-memory cards when preparation fails', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const originalCount = service.getState().snapshot?.activeCards.length
        vi.mocked(storage.commit).mockClear()

        await expect(service.cards.importSentryIssues({
            apiBaseUrl: 'https://sentry.example.com',
            cardState: 'to fix',
            cardType: 'bug',
            issues: [sentryIssue('100'), sentryIssue('101', ' \t\r\n ')],
            organization: 'acme',
            projectId: 'project',
        })).rejects.toThrow('Cannot import a Sentry issue without a title')

        expect(service.getState().snapshot?.activeCards).toHaveLength(originalCount ?? 0)
        expect(storage.commit).not.toHaveBeenCalled()
    })

    it('adds one card incrementally without waiting for automatic push', async () => {
        configService.init()
        const pendingPush = createDeferred<void>()
        const pushFinished = vi.fn()
        const storage = createStorage({
            push: vi.fn(async () => {
                await pendingPush.promise
                pushFinished()
            }),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const parseCard = vi.spyOn(markdownParsingService, 'parseCard')
        const added = vi.fn()
        service.addEventListener(CARD_ADDED_EVENT, added)

        const file = await service.cards.createCard({ body: 'Body', title: 'New Card', type: 'feature' }, 'new')

        expect(file.path).toBe('design/F-4-new-card.md')
        expect(parseCard).toHaveBeenCalledOnce()
        expect(added).toHaveBeenCalledOnce()
        expect(storage.push).not.toHaveBeenCalled()
        const flush = service.cards.flushPendingCommits()
        await vi.waitFor(() => expect(storage.push).toHaveBeenCalledWith({ branch: 'main', id: 'project' }))
        pendingPush.resolve()
        await flush
        expect(pushFinished).toHaveBeenCalledOnce()
    })

    it('keeps the created card stable when storage returns its SHA', async () => {
        configService.init()
        const storage = createStorage({ commit: vi.fn(async (request: CommitRequest) => request.files.map((file) => ({ ...file, sha: 'committed-sha' }))) })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const added = vi.fn()
        const changed = vi.fn()
        let createdCardAtAddition: ProjectSnapshot['activeCards'][number] | undefined
        service.addEventListener(CARD_ADDED_EVENT, (event) => {
            const { card } = (event as CustomEvent<CardAddedEventDetail>).detail
            createdCardAtAddition = service.getState().snapshot?.activeCards.find(({ path }) => path === card.path)
        })
        service.addEventListener(CARD_ADDED_EVENT, added)
        service.addEventListener(CARD_CHANGED_EVENT, changed)

        const file = await service.cards.createCard({ body: 'Body', title: 'New Card', type: 'feature' }, 'new')
        await service.cards.flushPendingCommits()

        expect(added).toHaveBeenCalledOnce()
        const changedPaths = changed.mock.calls.map(([event]) => (
            event as CustomEvent<CardChangedEventDetail>
        ).detail.card.path)
        expect(changedPaths).not.toContain(file.path)
        const createdCard = service.getState().snapshot?.activeCards.find((card) => card.path === file.path)
        expect(createdCard).toBe(createdCardAtAddition)
        expect(createdCard?.sha).toBe('committed-sha')
    })

    it('emits card lifecycle events for create, update, and delete actions', async () => {
        configService.init()
        const service = createDataService()
        service.init({ storage: createStorage() })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const added = vi.fn()
        const changed = vi.fn()
        const removed = vi.fn()
        service.addEventListener(CARD_ADDED_EVENT, added)
        service.addEventListener(CARD_CHANGED_EVENT, changed)
        service.addEventListener(CARD_REMOVED_EVENT, removed)

        const file = await service.cards.createCard({ body: 'Body', title: 'New Card', type: 'feature' }, 'new')
        const renamedFile = await service.cards.updateCardTitle(file.path, 'Renamed Card')
        await service.cards.deleteCard(renamedFile.path)

        const addedDetails = added.mock.calls.map(([event]) => (event as CustomEvent<CardAddedEventDetail>).detail)
        const changedDetails = changed.mock.calls.map(([event]) => (event as CustomEvent<CardChangedEventDetail>).detail)
        const removedDetails = removed.mock.calls.map(([event]) => (event as CustomEvent<CardRemovedEventDetail>).detail)
        expect(addedDetails.some(({ card }) => card.path === file.path)).toBe(true)
        expect(changedDetails.some(({ card }) => card.path === file.path && card.header.title === 'Renamed Card')).toBe(true)
        expect(removedDetails.some(({ card }) => card.path === file.path)).toBe(true)
    })

    it('creates a Markdown file in the requested project-tree folder', async () => {
        configService.init()
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
            loadProjectConfig: vi.fn(async () => ({ projectFolder: 'design', pushMode: 'auto' as const, workingFolder: 'active' })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design/active' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const file = await service.cards.createMarkdownFile('design/notes', 'meeting-notes')

        expect(file).toEqual({ content: '', path: 'design/notes/meeting-notes.md' })
        expect(storage.commit).toHaveBeenCalledWith({
            branch: 'main',
            files: [file],
            message: 'Create design/notes/meeting-notes.md',
        })
        expect(service.getState().snapshot?.backgroundCards.some((card) => card.path === file.path)).toBe(true)
        expect(storage.push).toHaveBeenCalledWith({ branch: 'main', id: 'project' })
    })

    it('creates a physical folder through a committed placeholder and reloads repository paths', async () => {
        configService.init()
        let folderCreated = false
        const commit = vi.fn<StorageService['commit']>(async () => {
            folderCreated = true
            return []
        })
        const storage = createStorage({
            commit,
            listRepositoryFiles: vi.fn(async () => (
                folderCreated ? ['design/notes/.gitkeep'] : ['design/active/F-1-root.md']
            )),
            loadProject: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
            loadProjectConfig: vi.fn(async () => ({ projectFolder: 'design', pushMode: 'auto' as const, workingFolder: 'active' })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design/active' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const folderPath = await service.cards.createFolder('design', 'notes')

        expect(folderPath).toBe('design/notes')
        expect(commit).toHaveBeenCalledWith({
            branch: 'main',
            files: [{ content: '', path: 'design/notes/.gitkeep' }],
            message: 'Create design/notes',
        })
        expect(service.getState().snapshot?.repositoryFiles).toContain('design/notes/.gitkeep')
        expect(storage.push).toHaveBeenCalledWith({ branch: 'main', id: 'project' })
    })

    it('deletes a folder recursively and removes its repository paths incrementally', async () => {
        configService.init()
        let folderDeleted = false
        const deleteFolder = vi.fn<StorageService['deleteFolder']>(async () => {
            folderDeleted = true
        })
        const storage = createStorage({
            deleteFolder,
            listRepositoryFiles: vi.fn(async () => (
                folderDeleted
                    ? ['design/active/F-1-root.md']
                    : ['design/active/F-1-root.md', 'design/notes/.gitkeep', 'design/notes/nested/info.txt']
            )),
            loadProject: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
            loadProjectConfig: vi.fn(async () => ({ projectFolder: 'design', pushMode: 'auto' as const, workingFolder: 'active' })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design/active' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await service.projectLoading.reloadCurrentProjectSnapshot()
        const loadProjectCallsBeforeDelete = vi.mocked(storage.loadProject).mock.calls.length
        const repositoryListCallsBeforeDelete = vi.mocked(storage.listRepositoryFiles).mock.calls.length
        await service.cards.deleteFolder('design/notes')

        expect(deleteFolder).toHaveBeenCalledWith({
            branch: 'main',
            message: 'Delete design/notes',
            path: 'design/notes',
        })
        expect(service.getState().snapshot?.repositoryFiles).toEqual(['design/active/F-1-root.md'])
        expect(storage.push).toHaveBeenCalledWith({ branch: 'main', id: 'project' })
        expect(storage.loadProject).toHaveBeenCalledTimes(loadProjectCallsBeforeDelete)
        expect(storage.listRepositoryFiles).toHaveBeenCalledTimes(repositoryListCallsBeforeDelete)
    })

    it('keeps a created card when batched auto-push fails after the commit succeeds', async () => {
        configService.init()
        const pushError = new Error('GitHub denied write access')
        const storage = createStorage({
            push: vi.fn(async () => {
                throw pushError
            }),
        })
        const service = createDataService()
        const errors = recordDialogMessages('error')
        const captureError = vi.spyOn(telemetryService, 'captureError').mockImplementation(() => undefined)
        const trackEvent = vi.spyOn(telemetryService, 'trackEvent').mockImplementation(() => undefined)

        try {
            service.init({ storage })
            await service.projectLoading.openProject({ branch: 'main', id: 'project' })
            const file = await service.cards.createCard({ body: 'Body', title: 'New Card', type: 'feature' }, 'new')
            await expect(service.cards.flushPendingCommits()).rejects.toThrow('GitHub denied write access')

            expect(file.path).toBe('design/F-4-new-card.md')
            expect(service.getState().snapshot?.activeCards.some((card) => card.path === file.path)).toBe(true)
            expect(errors.messages).toContain('GitHub denied write access')
            expect(service.hasPendingFile(file.path)).toBe(false)
            expect(captureError).toHaveBeenCalledWith(pushError)
            expect(trackEvent).toHaveBeenCalledWith('create_card')
        } finally {
            captureError.mockRestore()
            trackEvent.mockRestore()
            errors.stop()
        }
    })

    it('creates job and bug cards with the type-specific id prefix', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await service.cards.createCard({ body: '', title: 'New Job', type: 'job' }, 'new')
        await service.cards.createCard({ body: '', title: 'New Bug', type: 'bug' }, 'new')
        await service.cards.flushPendingCommits()

        expect(storage.commit).toHaveBeenCalledWith(expect.objectContaining({
            files: expect.arrayContaining([
                expect.objectContaining({ path: 'design/J-1-new-job.md' }),
                expect.objectContaining({ path: 'design/B-1-new-bug.md' }),
            ]),
        }) as CommitRequest)
    })

    it('creates a card in the requested initial state', async () => {
        configService.init()
        const service = createDataService()
        service.init({ storage: createStorage() })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const file = await service.cards.createCard({ body: '', title: 'Designed', type: 'feature' }, 'design')

        expect(file.content).toContain('status: design')
        expect(service.getState().snapshot?.activeCards.find((card) => card.path === file.path)?.header.status).toBe('design')
    })

    it('emits usage events after project and card operations succeed', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        const trackEvent = vi.spyOn(telemetryService, 'trackEvent').mockImplementation(() => undefined)

        service.init({ storage })
        await service.projectLoading.createProject({ branch: 'main', id: 'project' })
        await service.cards.createCard({ body: 'Body', title: 'New Card', type: 'feature' }, 'new')

        expect(trackEvent).toHaveBeenCalledWith('create_project')
        expect(trackEvent).toHaveBeenCalledWith('open_project')
        expect(trackEvent).toHaveBeenCalledWith('create_card')

        trackEvent.mockRestore()
    })

    it('retains a created card in the pending batch when persistence fails', async () => {
        configService.init()
        const storage = createStorage({
            commit: vi.fn(async () => {
                throw new Error('commit failed')
            }),
        })
        const service = createDataService()
        const trackEvent = vi.spyOn(telemetryService, 'trackEvent').mockImplementation(() => undefined)

        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        trackEvent.mockClear()

        const file = await service.cards.createCard({ body: 'Body', title: 'New Card', type: 'feature' }, 'new')
        await expect(service.cards.flushPendingCommits()).rejects.toThrow('commit failed')
        expect(service.hasPendingFile(file.path)).toBe(true)
        expect(trackEvent).toHaveBeenCalledWith('create_card')

        trackEvent.mockRestore()
    })

    it('leaves commits unpushed in manual mode', async () => {
        configService.init()
        const storage = createStorage({loadProjectConfig: vi.fn(async () => ({ backgroundShade: 'blue' as const, projectFolder: '', pushMode: 'manual' as const, workingFolder: 'design' }))})
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await service.cards.createCard({ body: 'Body', title: 'New Card', type: 'feature' }, 'new')
        await service.cards.flushPendingCommits()

        expect(storage.commit).toHaveBeenCalledTimes(1)
        expect(storage.push).not.toHaveBeenCalled()
    })

    it('toggles a card policy flag and persists the change', async () => {
        configService.init()
        const policyFiles: MarkdownFile[] = [
            { content: '---\nid: F-1\ntitle: Root\nstatus: active\npolicy:\n  checkLinting: true\n---\n\n# Root', path: 'design/F-1-root.md' },
        ]
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: policyFiles, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: policyFiles, workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        service.cards.toggleCardPolicy('design/F-1-root.md', 'checkLinting')
        await service.cards.flushPendingCommits()

        const committed = (storage.commit as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as CommitRequest
        expect(committed.files[0].content).toContain('checkLinting: false')
    })

    it('toggles a legacy-cased policy flag as enabled and persists canonical false', async () => {
        configService.init()
        const policyFiles: MarkdownFile[] = [
            { content: '---\nid: F-1\ntitle: Root\nstatus: active\npolicy:\n  checkLinting: True\n---\n\n# Root', path: 'design/F-1-root.md' },
        ]
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: policyFiles, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: policyFiles, workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        service.cards.toggleCardPolicy('design/F-1-root.md', 'checkLinting')
        await service.cards.flushPendingCommits()

        const committed = (storage.commit as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as CommitRequest
        expect(committed.files[0].content).toContain('checkLinting: false')
        expect(committed.files[0].content).not.toContain('checkLinting: True')
    })

    it('moves a card across columns writing only the affected cards', async () => {
        configService.init()
        const moveFiles: MarkdownFile[] = [
            { content: '---\nid: A\ninternalId: a\ntitle: A\nstatus: todo\n---\n\n# A', path: 'design/A-1-a.md' },
            { content: '---\nid: B\ninternalId: b\ntitle: B\nstatus: todo\nafter: a\n---\n\n# B', path: 'design/B-1-b.md' },
            { content: '---\nid: P\ninternalId: p\ntitle: P\nstatus: done\n---\n\n# P', path: 'design/P-1-p.md' },
        ]
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: moveFiles, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: moveFiles, workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const broadChanged = vi.fn()
        const cardChanged = vi.fn()
        service.addEventListener('changed', broadChanged)
        service.addEventListener(CARD_CHANGED_EVENT, cardChanged)
        const updates = await service.cards.moveCard('design/B-1-b.md', 'done', 1)

        expect(broadChanged).not.toHaveBeenCalled()
        expect(cardChanged).toHaveBeenCalled()
        await service.cards.flushPendingCommits()
        expect(updates).toContainEqual({ after: 'p', path: 'design/B-1-b.md', status: 'done' })
        const committed = (storage.commit as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as CommitRequest
        const committedPaths = committed.files.map((file) => file.path)
        expect(committedPaths).toEqual(['design/B-1-b.md'])
        const movedContent = committed.files[0].content
        expect(movedContent).toContain('status: done')
        expect(movedContent).toContain('after: p')
    })

    it('persists a same-column move to first place as one valid chain', async () => {
        configService.init()
        const moveFiles = [
            activeCardFile('a'),
            activeCardFile('b', { after: 'a' }),
            activeCardFile('c', { after: 'b' }),
            activeCardFile('d', { after: 'c' }),
        ]
        const { commit, storage } = createMovePersistenceStorage(moveFiles)
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await service.cards.moveCard('design/C-1-c.md', 'todo', 0)
        await service.cards.flushPendingCommits()
        const reloadedSnapshot = await service.projectLoading.reloadCurrentProjectSnapshot()

        expect(commit).toHaveBeenCalledTimes(1)
        const request = commit.mock.calls[0][0]
        expect(request.files.map((file) => file.path)).toEqual([
            'design/C-1-c.md',
            'design/A-1-a.md',
            'design/D-1-d.md',
        ])
        expect(orderedInternalIds(reloadedSnapshot, 'todo')).toEqual(['c', 'a', 'b', 'd'])
        const todoCards = reloadedSnapshot?.activeCards.filter((card) => card.header.status === 'todo') ?? []
        expect(todoCards.filter((card) => card.header.after === null)).toHaveLength(1)
        expect(todoCards.find((card) => card.header.internalId === 'c')?.header.after).toBeNull()
        expect(todoCards.find((card) => card.header.internalId === 'a')?.header.after).toBe('c')
        expect(todoCards.find((card) => card.header.internalId === 'd')?.header.after).toBe('b')
    })

    it('persists dirty body, worktree, ordering, and unknown frontmatter together', async () => {
        configService.init()
        const firstFile = activeCardFile('a')
        firstFile.content = firstFile.content.replace('title: A', 'title: A\ncustom: keep')
        const files = [firstFile, activeCardFile('b', { after: 'a' })]
        const { commit, storage } = createMovePersistenceStorage(files)
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const card = service.getState().snapshot?.activeCards.find(({ path }) => path === firstFile.path)
        if (!card) throw new Error('Expected loaded card')
        const document = openFilesService.openDocument(card)
        if (document.kind !== 'card') throw new Error('Expected card document')
        const body = '# A\n\nDirty body'
        document.updateDraft({ content: body }, 'test')
        service.cards.updateCardWorktree(card.path, 3)
        await service.cards.moveCard(card.path, 'todo', 1)
        await service.cards.flushPendingCommits()

        const persistedCard = commit.mock.calls[0][0].files.find(({ path }) => path === card.path)
        expect(persistedCard?.content).toContain('custom: keep')
        expect(persistedCard?.content).toContain('worktree: 3')
        expect(persistedCard?.content).toContain('after: b')
        expect(persistedCard?.content).toContain('Dirty body')
        expect(document.dirty).toBe(false)
    })

    it('persists a status move and reserved agent reference in one card version', async () => {
        configService.init()
        const files = [activeCardFile('a')]
        const { commit, storage } = createMovePersistenceStorage(files)
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const reference = 'design/activity/card__a.json#conversation=agent-1'

        await service.cards.moveCard(files[0].path, 'doing', 0)
        service.cards.addAgentLogReference(files[0].path, reference)
        await service.cards.flushPendingCommits()

        expect(commit).toHaveBeenCalledOnce()
        const persisted = commit.mock.calls[0][0].files[0].content
        expect(persisted).toContain('status: doing')
        expect(persisted).toContain('  - design/activity/card__a.json')
        expect(persisted).not.toContain('#conversation=')
    })

    it('serializes combined latest card state after a change during an in-flight commit', async () => {
        configService.init()
        const firstCommit = createDeferred<MarkdownFile[]>()
        const commit = vi.fn<StorageService['commit']>()
            .mockImplementationOnce(async () => firstCommit.promise)
            .mockImplementationOnce(async (request) => request.files)
        const files = [activeCardFile('a'), activeCardFile('b', { after: 'a' })]
        const storage = createStorage({
            commit,
            loadProject: vi.fn(async () => ({ files, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files, workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const path = files[0].path
        service.cards.updateCardWorktree(path, 4)
        const flush = service.cards.flushPendingCommits()
        await vi.waitFor(() => expect(commit).toHaveBeenCalledOnce())

        service.cards.updateCardBody(path, '# A\n\nLatest body')
        await service.cards.moveCard(path, 'todo', 1)
        const latestFlush = service.cards.flushPendingCommits()
        firstCommit.resolve(commit.mock.calls[0][0].files)
        await flush
        await latestFlush

        expect(commit).toHaveBeenCalledTimes(2)
        const latestFile = commit.mock.calls[1][0].files.find((file) => file.path === path)
        expect(latestFile?.content).toContain('worktree: 4')
        expect(latestFile?.content).toContain('after: b')
        expect(latestFile?.content).toContain('Latest body')
    })

    it('persists a cross-column move to first place and repairs both chains', async () => {
        configService.init()
        const moveFiles = [
            activeCardFile('a'),
            activeCardFile('b', { after: 'a' }),
            activeCardFile('c', { after: 'b' }),
            activeCardFile('p', { status: 'done' }),
            activeCardFile('q', { after: 'p', status: 'done' }),
        ]
        const { commit, storage } = createMovePersistenceStorage(moveFiles)
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await service.cards.moveCard('design/B-1-b.md', 'done', 0)
        await service.cards.flushPendingCommits()
        const reloadedSnapshot = await service.projectLoading.reloadCurrentProjectSnapshot()

        expect(commit).toHaveBeenCalledTimes(1)
        const request = commit.mock.calls[0][0]
        expect(request.files.map((file) => file.path)).toEqual([
            'design/B-1-b.md',
            'design/P-1-p.md',
            'design/C-1-c.md',
        ])
        expect(orderedInternalIds(reloadedSnapshot, 'todo')).toEqual(['a', 'c'])
        expect(orderedInternalIds(reloadedSnapshot, 'done')).toEqual(['b', 'p', 'q'])
        const cardsByInternalId = new Map(reloadedSnapshot?.activeCards.map((card) => [card.header.internalId, card]))
        expect(cardsByInternalId.get('b')?.header).toMatchObject({ after: null, status: 'done' })
        expect(cardsByInternalId.get('p')?.header.after).toBe('b')
        expect(cardsByInternalId.get('c')?.header.after).toBe('a')
        expect(cardsByInternalId.get('q')?.header.after).toBe('p')
    })

    it('keeps the window receiver when scheduling a card move', async () => {
        configService.init()
        const setTimeoutSpy = vi.spyOn(window, 'setTimeout').mockImplementation(function mockSetTimeout(this: Window) {
            if (this !== window) throw new TypeError('Illegal invocation')

            return 1 as unknown as ReturnType<typeof window.setTimeout>
        })
        const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout').mockImplementation(function mockClearTimeout(this: Window) {
            if (this !== window) throw new TypeError('Illegal invocation')
        })
        const moveFiles: MarkdownFile[] = [
            { content: '---\nid: A\ninternalId: a\ntitle: A\nstatus: todo\n---\n\n# A', path: 'design/A-1-a.md' },
            { content: '---\nid: B\ninternalId: b\ntitle: B\nstatus: todo\nafter: a\n---\n\n# B', path: 'design/B-1-b.md' },
        ]
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: moveFiles, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: moveFiles, workingFolder: 'design' })),
        })
        const service = createDataService()

        try {
            service.init({ storage })
            await service.projectLoading.openProject({ branch: 'main', id: 'project' })

            await expect(service.cards.moveCard('design/B-1-b.md', 'todo', 0)).resolves.toBeDefined()
            await service.cards.flushPendingCommits()
        } finally {
            setTimeoutSpy.mockRestore()
            clearTimeoutSpy.mockRestore()
        }
    })

    it('archives a card, its asset, and ordering repair in one commit', async () => {
        configService.init()
        const activeFiles: MarkdownFile[] = [
            { content: '---\nid: A\ninternalId: a\ntitle: A\nstatus: todo\n---\n\n# A', path: 'design/active/A-1-a.md' },
            {
                content: '---\nid: B\ninternalId: b\ntitle: B\nstatus: todo\nafter: a\nreferences:\n  - design/active/manual.pdf\n---\n\n# B\n\n![note](note.png)',
                path: 'design/active/B-1-b.md',
                sha: 'sha-b',
            },
            { content: '---\nid: C\ninternalId: c\ntitle: C\nstatus: todo\nafter: b\n---\n\n# C', path: 'design/active/C-1-c.md' },
        ]
        const storage = createStorage({
            listRepositoryFiles: vi.fn(async () => [
                'design/agent_token_usage.json',
                ...activeFiles.map(({ path }) => path),
                'design/active/manual.pdf',
                'design/active/note.png',
            ]),
            loadProject: vi.fn(async () => ({ files: activeFiles, workingFolder: 'design' })),
            loadProjectAsset: vi.fn(async (_project, path) => ({
                content: path.endsWith('.pdf') ? 'AAECAw==' : 'aW1hZ2U=',
                contentType: path.endsWith('.pdf') ? 'application/pdf' : 'image/png',
                encoding: 'base64' as const,
                path,
            })),
            loadProjectConfig: vi.fn(async () => ({
                archivedFolder: 'vault/archived',
                backgroundShade: 'blue' as const,
                projectFolder: 'design',
                pushMode: 'auto' as const,
                releasesFolder: 'releases',
                workingFolder: 'active',
            })),
            loadProjectRoot: vi.fn(async () => ({ files: activeFiles, workingFolder: 'design/active' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const cardsBeforeArchive = service.getState().snapshot?.activeCards ?? []
        const firstCard = cardsBeforeArchive.find(({ header }) => header.internalId === 'a')
        const archivedCard = cardsBeforeArchive.find(({ header }) => header.internalId === 'b')
        const repairedCard = cardsBeforeArchive.find(({ header }) => header.internalId === 'c')
        await service.cards.moveCard('design/active/B-1-b.md', 'archived', 0)

        expect(storage.commit).toHaveBeenCalledWith({
            branch: 'main',
            files: [expect.objectContaining({
                content: expect.stringContaining('after: a'),
                path: 'design/active/C-1-c.md',
            })],
            message: 'Archive design/active/B-1-b.md',
            moves: [
                expect.objectContaining({
                    content: expect.stringContaining('  - design/vault/archived/manual.pdf'),
                    fromPath: 'design/active/B-1-b.md',
                    toPath: 'design/vault/archived/B-1-b.md',
                }),
                {
                    content: 'aW1hZ2U=',
                    encoding: 'base64',
                    fromPath: 'design/active/note.png',
                    sha: undefined,
                    toPath: 'design/vault/archived/note.png',
                },
                {
                    content: 'AAECAw==',
                    encoding: 'base64',
                    fromPath: 'design/active/manual.pdf',
                    sha: undefined,
                    toPath: 'design/vault/archived/manual.pdf',
                },
            ],
        })
        expect(storage.push).toHaveBeenCalledWith({ branch: 'main', id: 'project' })
        expect(service.getState().snapshot?.activeCards.map(({ path }) => path)).toEqual([
            'design/active/A-1-a.md',
            'design/active/C-1-c.md',
        ])
        expect(service.getState().snapshot?.backgroundCards.map(({ path }) => path)).toContain('design/vault/archived/B-1-b.md')
        expect(service.getState().snapshot?.activeCards[0]).toBe(firstCard)
        expect(service.getState().snapshot?.activeCards[1]).toBe(repairedCard)
        expect(service.getState().snapshot?.backgroundCards[0]).toBe(archivedCard)
        expect(storage.loadProject).toHaveBeenCalledOnce()
        expect(storage.listRepositoryFiles).toHaveBeenCalledTimes(3)
    })

    it('rejects an existing archived-card target before committing', async () => {
        configService.init()
        const activeFile = activeCardFile('a')
        const storage = createStorage({
            listRepositoryFiles: vi.fn(async () => ['agent_token_usage.json', activeFile.path, 'archived/A-1-a.md']),
            loadProject: vi.fn(async () => ({ files: [activeFile], workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: [activeFile], workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })

        await expect(service.cards.moveCard(activeFile.path, 'archived', 0)).rejects.toThrow('Archive target already exists')
        expect(storage.commit).not.toHaveBeenCalled()
        expect(service.getState().snapshot?.activeCards.find(({ path }) => path === activeFile.path)?.header.status).toBe('todo')
    })

    it('repairs ordering after deleting a middle card', async () => {
        configService.init()
        const deletionFiles = [
            activeCardFile('a', { sha: 'sha-a' }),
            activeCardFile('b', { after: 'a', sha: 'sha-b' }),
            activeCardFile('c', { after: 'b', sha: 'sha-c' }),
        ]
        const commit = vi.fn<StorageService['commit']>(async (request) => (
            request.files.map((file) => ({ ...file, sha: 'sha-c-next' }))
        ))
        const storage = createStorage({
            commit,
            listRepositoryFiles: vi.fn(async () => ['agent_token_usage.json', ...deletionFiles.map(({ path }) => path)]),
            loadProject: vi.fn(async () => ({ files: deletionFiles, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: deletionFiles, workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const reloadCurrentProjectSnapshot = vi.spyOn(service.projectLoading, 'reloadCurrentProjectSnapshot')
        const loadProjectCalls = vi.mocked(storage.loadProject).mock.calls.length
        const listRepositoryFilesCalls = vi.mocked(storage.listRepositoryFiles).mock.calls.length
        const snapshot = await service.cards.deleteCard('design/B-1-b.md')

        const repairCommit = commit.mock.calls[0][0]
        expect(repairCommit).toMatchObject({ branch: 'main', message: 'Repair ordering after deleting design/B-1-b.md' })
        expect(repairCommit.files.map((file) => file.path)).toEqual(['design/C-1-c.md'])
        expect(repairCommit.files[0].content).toContain('after: a')
        expect(storage.deleteFile).toHaveBeenCalledWith({
            branch: 'main',
            message: 'Delete design/B-1-b.md',
            path: 'design/B-1-b.md',
            sha: 'sha-b',
        })
        expect(vi.mocked(storage.commit).mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(storage.deleteFile).mock.invocationCallOrder[0],
        )
        expect(snapshot?.activeCards.map((card) => card.path)).toEqual(['design/A-1-a.md', 'design/C-1-c.md'])
        expect(snapshot?.activeCards.find((card) => card.path === 'design/C-1-c.md')).toMatchObject({
            header: expect.objectContaining({ after: 'a' }),
            sha: 'sha-c-next',
        })
        expect(snapshot?.repositoryFiles).toEqual(['agent_token_usage.json', 'design/A-1-a.md', 'design/C-1-c.md'])
        expect(reloadCurrentProjectSnapshot).not.toHaveBeenCalled()
        expect(storage.loadProject).toHaveBeenCalledTimes(loadProjectCalls)
        expect(storage.listRepositoryFiles).toHaveBeenCalledTimes(listRepositoryFilesCalls)
    })

    it('does not repair ordering after deleting a tail card', async () => {
        configService.init()
        const deletionFiles = [
            activeCardFile('a', { sha: 'sha-a' }),
            activeCardFile('b', { after: 'a', sha: 'sha-b' }),
        ]
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: deletionFiles, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: deletionFiles, workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await service.cards.deleteCard('design/B-1-b.md')

        expect(storage.commit).not.toHaveBeenCalled()
        expect(storage.deleteFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'design/B-1-b.md', sha: 'sha-b' }))
    })

    it('deletes an action file that is indexed in the repository but not loaded as a card', async () => {
        configService.init()
        const actionPath = 'design/actions/test.json'
        const deleteFile = vi.fn()
        const storage = createStorage({
            deleteFile,
            listRepositoryFiles: vi.fn(async () => [actionPath]),
            loadProject: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await vi.waitFor(() => expect(service.getState().snapshot?.repositoryFiles).toContain(actionPath))
        const listRepositoryFilesCalls = vi.mocked(storage.listRepositoryFiles).mock.calls.length
        await service.cards.deleteFile(actionPath)

        expect(deleteFile).toHaveBeenCalledWith({
            branch: 'main',
            message: `Delete ${actionPath}`,
            path: actionPath,
        })
        expect(service.getState().snapshot?.repositoryFiles).not.toContain(actionPath)
        expect(storage.listRepositoryFiles).toHaveBeenCalledTimes(listRepositoryFilesCalls)
    })

    it('cancels a new action before its first commit without deleting storage', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const { definition, path } = actionService.createDefinition('actions')
        await actionService.saveDefinition(path, definition)
        actionService.draftStore.getDraft(definition.id)
        service.scheduleFileCommit({ content: 'other', path: 'other.md' }, 'Save other')

        await service.cards.deleteFile(path)

        expect(actionService.getActionById(definition.id)).toBeNull()
        expect(actionService.getFiles().some((file) => file.path === path)).toBe(false)
        expect(actionService.draftStore.actionIds()).not.toContain(definition.id)
        expect(service.hasPendingFile(path)).toBe(false)
        expect(service.hasPendingFile('other.md')).toBe(true)
        expect(storage.deleteFile).not.toHaveBeenCalled()
        expect(storage.commit).not.toHaveBeenCalled()
        await service.cards.flushPendingCommits()
        expect(vi.mocked(storage.commit).mock.calls[0][0].files).toEqual([{ content: 'other', path: 'other.md' }])
    })

    it.each(['succeeds', 'fails'])('deletes an action after an active initial write %s', async (outcome) => {
        configService.init()
        const activeCommit = createDeferred<MarkdownFile[]>()
        const actionPath = 'actions/new.json'
        const storage = createStorage({
            commit: vi.fn(async (request: CommitRequest) => {
                if (request.files.some((file) => file.path === actionPath)) return activeCommit.promise
                return request.files
            }),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const { definition } = actionService.createDefinition('actions')
        await actionService.saveDefinition(actionPath, definition)
        const pendingFlush = service.cards.flushPendingCommits()
        await vi.waitFor(() => expect(storage.commit).toHaveBeenCalledOnce())
        if (outcome === 'fails') service.scheduleFileCommit({ content: 'other', path: 'other.md' }, 'Save other')
        const deletion = service.cards.deleteFile(actionPath)
        if (outcome === 'succeeds') activeCommit.resolve([{ content: JSON.stringify(definition), path: actionPath }])
        else activeCommit.reject(new Error('write failed'))
        if (outcome === 'succeeds') await pendingFlush
        else await expect(pendingFlush).rejects.toThrow('write failed')
        await deletion

        expect(actionService.getActionById(definition.id)).toBeNull()
        expect(service.hasPendingFile(actionPath)).toBe(false)
        expect(storage.deleteFile).toHaveBeenCalledTimes(outcome === 'succeeds' ? 1 : 0)
        if (outcome === 'fails') expect(service.hasPendingFile('other.md')).toBe(true)
    })

    it('keeps a persisted action available when storage deletion fails', async () => {
        configService.init()
        const actionPath = 'actions/new.json'
        const storage = createStorage({ deleteFile: vi.fn(async () => { throw new Error('delete failed') }) })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const { definition } = actionService.createDefinition('actions')
        await actionService.saveDefinition(actionPath, definition)
        await service.cards.flushPendingCommits()

        await expect(service.cards.deleteFile(actionPath)).rejects.toThrow('delete failed')

        expect(actionService.getActionById(definition.id)).not.toBeNull()
        expect(actionService.getFiles().some((file) => file.path === actionPath)).toBe(true)
    })

    it('rejects a missing path without a matching action', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })

        await expect(service.cards.deleteFile('actions/missing.json')).rejects.toThrow('not loaded')
        expect(storage.deleteFile).not.toHaveBeenCalled()
    })

    it('leaves deleted files unpushed in manual mode', async () => {
        configService.init()
        const deletionFiles = [
            activeCardFile('a', { sha: 'sha-a' }),
            activeCardFile('b', { after: 'a', sha: 'sha-b' }),
        ]
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: deletionFiles, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: deletionFiles, workingFolder: 'design' })),
            loadProjectConfig: vi.fn(async () => ({ backgroundShade: 'blue' as const, projectFolder: '', pushMode: 'manual' as const, workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await service.cards.deleteCard('design/B-1-b.md')

        expect(storage.deleteFile).toHaveBeenCalledTimes(1)
        expect(storage.push).not.toHaveBeenCalled()
    })

    it('leaves the snapshot unchanged when storage delete fails', async () => {
        configService.init()
        const deletionFiles = [
            activeCardFile('a', { sha: 'sha-a' }),
            activeCardFile('b', { after: 'a', sha: 'sha-b' }),
        ]
        const storage = createStorage({
            deleteFile: vi.fn(async () => {
                throw new Error('delete failed')
            }),
            loadProject: vi.fn(async () => ({ files: deletionFiles, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: deletionFiles, workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const beforePaths = service.getState().snapshot?.activeCards.map((card) => card.path)

        await expect(service.cards.deleteCard('design/B-1-b.md')).rejects.toThrow('delete failed')

        expect(service.getState().snapshot?.activeCards.map((card) => card.path)).toEqual(beforePaths)
        expect(storage.push).not.toHaveBeenCalled()
        expect(storage.loadProject).toHaveBeenCalledTimes(1)
    })

    it('flushes a pending body update before deleting a card', async () => {
        configService.init()
        const deletionFiles = [
            activeCardFile('a', { sha: 'sha-a' }),
            activeCardFile('b', { after: 'a', sha: 'sha-b' }),
        ]
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: deletionFiles, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: deletionFiles, workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        service.cards.updateCardBody('design/B-1-b.md', '# B\n\nEdited body')
        await service.cards.deleteCard('design/B-1-b.md')

        const updateCommit = vi.mocked(storage.commit).mock.calls[0][0]
        expect(updateCommit.files[0].path).toBe('design/B-1-b.md')
        expect(updateCommit.files[0].content).toContain('Edited body')
        expect(vi.mocked(storage.commit).mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(storage.deleteFile).mock.invocationCallOrder[0],
        )
    })

    it('edits a card title inline and persists it through the header', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await service.cards.updateCardTitle('design/F-1-root.md', 'Renamed Root')

        const committed = (storage.commit as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as CommitRequest
        const move = committed.moves?.[0]
        expect(move?.content).toContain('title: Renamed Root')
        expect(move?.content).toContain('# Renamed Root')
    })

    it('renames the card file when the title changes and follows the card afterwards', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const renamedFile = await service.cards.updateCardTitle('design/F-1-root.md', 'Renamed Root')

        expect(renamedFile.path).toBe('design/F-1-renamed-root.md')
        const committed = vi.mocked(storage.commit).mock.calls.at(-1)?.[0] as CommitRequest
        expect(committed.message).toBe('Rename design/F-1-root.md to design/F-1-renamed-root.md')
        expect(committed.files).toEqual([])
        expect(committed.moves).toEqual([expect.objectContaining({
            fromPath: 'design/F-1-root.md',
            toPath: 'design/F-1-renamed-root.md',
        })])
        const cards = service.getState().snapshot?.activeCards ?? []
        expect(cards.filter((card) => card.header.internalId === 'root-card').map(({ path }) => path))
            .toEqual(['design/F-1-renamed-root.md'])
        expect(service.getState().snapshot?.repositoryFiles).toContain('design/F-1-renamed-root.md')
        expect(service.getState().snapshot?.repositoryFiles).not.toContain('design/F-1-root.md')
    })

    it('does not rename the card file when the title keeps the same file name', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await service.cards.updateCardTitle('design/F-1-root.md', 'root!')
        await service.cards.flushPendingCommits()

        const committed = vi.mocked(storage.commit).mock.calls.at(-1)?.[0] as CommitRequest
        expect(committed.moves).toBeUndefined()
        expect(committed.files[0].path).toBe('design/F-1-root.md')
        expect(committed.files[0].content).toContain('title: root!')
    })

    it('commits queued card edits before renaming when storage cannot write without committing', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        service.cards.updateCardBody('design/F-1-root.md', '# Root\n\nEdited body')
        await service.cards.updateCardTitle('design/F-1-root.md', 'Renamed Root')

        const requests = vi.mocked(storage.commit).mock.calls.map(([request]) => request)
        const bodyCommit = requests.find((request) => request.files.some((file) => file.content.includes('Edited body')))
        const renameCommit = requests.find((request) => (request.moves ?? []).length > 0)
        expect(bodyCommit?.moves ?? []).toEqual([])
        expect(renameCommit?.files).toEqual([])
        expect(renameCommit?.moves?.[0].content).toContain('Edited body')
        expect(requests.indexOf(bodyCommit as CommitRequest)).toBeLessThan(requests.indexOf(renameCommit as CommitRequest))
    })

    it('writes buffered edits before changing the title and commits them with the filename move', async () => {
        vi.useFakeTimers()
        configService.init()
        const pendingWrite = createDeferred<void>()
        const pendingRenameCommit = createDeferred<MarkdownFile[]>()
        const operationOrder: string[] = []
        const writeFiles = vi.fn<NonNullable<StorageService['writeFiles']>>(async () => {
            operationOrder.push('write')
            await pendingWrite.promise
        })
        const commit = vi.fn<StorageService['commit']>(async (request) => {
            if ((request.moves ?? []).length === 0) {
                operationOrder.push('later commit')

                return request.files
            }

            operationOrder.push('rename commit')

            return pendingRenameCommit.promise
        })
        const storage = createStorage({ commit, writeFiles })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        configService.set('project.autoCommitDelayMs', 1000)
        service.addEventListener(cardFieldChangedEvent('design/F-1-root.md', 'title'), () => {
            operationOrder.push('title')
        })
        service.addEventListener(CARD_PATH_CHANGED_EVENT, () => {
            operationOrder.push('path')
        })

        service.cards.updateCardBody('design/F-1-root.md', '# Root\n\nEdited body')
        const rename = service.cards.updateCardTitle('design/F-1-root.md', 'Renamed Root')
        await vi.waitFor(() => expect(writeFiles).toHaveBeenCalledOnce())

        expect(service.getState().snapshot?.activeCards[0].header.title).toBe('Root')
        expect(writeFiles.mock.calls[0][0].files[0].content).toContain('Edited body')
        expect(writeFiles.mock.calls[0][0].files[0].content).toContain('title: Root')
        await vi.advanceTimersByTimeAsync(1000)
        expect(commit).not.toHaveBeenCalled()

        pendingWrite.resolve()
        await vi.waitFor(() => expect(commit).toHaveBeenCalledOnce())

        const renameRequest = commit.mock.calls[0][0]
        expect(operationOrder).toEqual(['write', 'title', 'rename commit'])
        expect(renameRequest.files).toEqual([])
        expect(renameRequest.moves).toEqual([expect.objectContaining({
            content: expect.stringContaining('Edited body'),
            fromPath: 'design/F-1-root.md',
            toPath: 'design/F-1-renamed-root.md',
        })])
        expect(renameRequest.moves?.[0].content).toContain('title: Renamed Root')
        expect(service.getState().snapshot?.activeCards[0].path).toBe('design/F-1-root.md')

        service.scheduleFileCommit({ content: 'Queued later', path: 'notes.md' }, 'Update notes')
        await vi.advanceTimersByTimeAsync(1000)
        expect(commit).toHaveBeenCalledOnce()

        pendingRenameCommit.resolve([])
        await rename

        expect(operationOrder).toEqual(['write', 'title', 'rename commit', 'path'])
        expect(service.getState().snapshot?.activeCards[0].path).toBe('design/F-1-renamed-root.md')
        await vi.advanceTimersByTimeAsync(999)
        expect(commit).toHaveBeenCalledOnce()
        await vi.advanceTimersByTimeAsync(1)
        expect(commit).toHaveBeenCalledTimes(2)
        expect(operationOrder).toEqual(['write', 'title', 'rename commit', 'path', 'later commit'])
    })

    it('keeps the card at its current path when the rename commit fails', async () => {
        configService.init()
        const storage = createStorage({
            commit: vi.fn(async (request: CommitRequest) => {
                if ((request.moves ?? []).length > 0) throw new Error('Commit rejected')

                return []
            }),
        })
        const service = createDataService()
        service.init({ storage })
        const errors = recordDialogMessages('error')

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await expect(service.cards.updateCardTitle('design/F-1-root.md', 'Renamed Root')).rejects.toThrow('Commit rejected')
        errors.stop()

        const cards = service.getState().snapshot?.activeCards ?? []
        const card = cards.find((candidate) => candidate.header.internalId === 'root-card')
        expect(card?.path).toBe('design/F-1-root.md')
        expect(card?.header.title).toBe('Renamed Root')
        expect(service.getState().snapshot?.repositoryFiles).toContain('design/F-1-root.md')
        expect(errors.messages.join('\n')).toContain('Commit rejected')
    })

    it('serializes consecutive title changes onto the latest card path', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const [, second] = await Promise.all([
            service.cards.updateCardTitle('design/F-1-root.md', 'First Rename'),
            service.cards.updateCardTitle('design/F-1-root.md', 'Second Rename'),
        ])

        expect(second.path).toBe('design/F-1-second-rename.md')
        const moves = vi.mocked(storage.commit).mock.calls.flatMap(([request]) => request.moves ?? [])
        expect(moves.map(({ fromPath, toPath }) => `${fromPath}->${toPath}`)).toEqual([
            'design/F-1-root.md->design/F-1-first-rename.md',
            'design/F-1-first-rename.md->design/F-1-second-rename.md',
        ])
        const cards = service.getState().snapshot?.activeCards ?? []
        expect(cards.filter((card) => card.header.internalId === 'root-card').map(({ path }) => path))
            .toEqual(['design/F-1-second-rename.md'])
    })

    it('clears stale rename tracking when switching projects whose cards already have internal IDs', async () => {
        configService.init()
        const firstProjectFile: MarkdownFile = {
            content: '---\nid: F-1\ninternalId: first-card\ntitle: First\nstatus: active\n---\n',
            path: 'design/F-1-first.md',
        }
        const secondProjectFile: MarkdownFile = {
            content: '---\nid: F-1\ninternalId: second-card\ntitle: Second\nstatus: active\n---\n',
            path: firstProjectFile.path,
        }
        const loadProjectFiles = async (project: { id: string }) => ({
            files: project.id === 'first' ? [firstProjectFile] : [secondProjectFile],
            workingFolder: 'design',
        })
        const storage = createStorage({
            loadProject: vi.fn(loadProjectFiles),
            loadProjectRoot: vi.fn(loadProjectFiles),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'first' })
        await service.cards.updateCardTitle(firstProjectFile.path, 'Renamed First')
        await service.projectLoading.openProject({ branch: 'main', id: 'second' })

        const renamedFile = await service.cards.updateCardTitle(secondProjectFile.path, 'Renamed Second')

        expect(renamedFile.path).toBe('design/F-1-renamed-second.md')
        const latestMove = vi.mocked(storage.commit).mock.calls.at(-1)?.[0].moves?.[0]
        expect(latestMove).toMatchObject({
            fromPath: secondProjectFile.path,
            toPath: 'design/F-1-renamed-second.md',
        })
    })

    it('changes card type with the next configured ID and keeps the open document attached', async () => {
        configService.init()
        const typeFiles: MarkdownFile[] = [
            { content: '---\nid: F-1\ninternalId: root-card\ntitle: Root\nstatus: active\naffects:\n  - app/src/app.tsx\n---\n\n# Root\n\nBody', path: 'design/F-1-root.md' },
            { content: '---\nid: B-4\ninternalId: bug-card\ntitle: Bug\nstatus: active\n---\n\n# Bug', path: 'design/B-4-bug.md' },
        ]
        const storage = createStorage({
            listRepositoryFiles: vi.fn(async () => typeFiles.map(({ path }) => path)),
            loadProject: vi.fn(async () => ({ files: typeFiles, workingFolder: 'design' })),
            loadProjectConfig: vi.fn(async () => ({
                cardSeparator: '_' as const,
                cardTypes: [
                    { color: '#111111', idPrefix: 'F', label: 'Feature', type: 'feature' },
                    { color: '#222222', idPrefix: 'B', label: 'Bug', type: 'bug' },
                ],
                projectFolder: '',
                workingFolder: 'design',
            })),
            loadProjectRoot: vi.fn(async () => ({ files: typeFiles, workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })
        const snapshot = await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const rootCard = snapshot.activeCards.find(({ header }) => header.internalId === 'root-card')
        if (!rootCard) throw new Error('Missing root card')
        const document = openFilesService.openDocument(rootCard)
        if (document.kind !== 'card') throw new Error('Expected card document')

        const renamedFile = await service.cards.updateCardType(rootCard.path, 'bug')

        expect(renamedFile.path).toBe('design/B_5_root.md')
        expect(renamedFile.content).toContain('id: B_5')
        expect(renamedFile.content).toContain('internalId: root-card')
        expect(renamedFile.content).toContain('status: active')
        expect(renamedFile.content).toContain('affects:\n  - app/src/app.tsx')
        expect(renamedFile.content).toContain('# Root\n\nBody')
        expect(document.path).toBe('design/B_5_root.md')
        expect(document.getObject().header.id).toBe('B_5')
        expect(document.getObject().header.internalId).toBe('root-card')
        const committed = vi.mocked(storage.commit).mock.calls.at(-1)?.[0] as CommitRequest
        expect(committed.moves).toEqual([expect.objectContaining({
            fromPath: 'design/F-1-root.md',
            toPath: 'design/B_5_root.md',
        })])
    })

    it('does not persist when the selected card type is current', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        vi.mocked(storage.commit).mockClear()

        await service.cards.updateCardType('design/F-1-root.md', 'feature')

        expect(storage.commit).not.toHaveBeenCalled()
    })

    it('rejects unknown types and occupied rename targets without changing the card path', async () => {
        configService.init()
        const storage = createStorage({
            listRepositoryFiles: vi.fn(async () => ['design/F-1-root.md', 'design/B_1_root.md']),
            loadProjectConfig: vi.fn(async () => ({ cardSeparator: '_' as const, projectFolder: '', workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        vi.mocked(storage.commit).mockClear()

        await expect(service.cards.updateCardType('design/F-1-root.md', 'unknown')).rejects.toThrow('Unknown card type: unknown')
        await expect(service.cards.updateCardType('design/F-1-root.md', 'bug')).rejects.toThrow(
            'A project item already exists at design/B_1_root.md',
        )

        expect(service.getState().snapshot?.activeCards[0].path).toBe('design/F-1-root.md')
        expect(storage.commit).not.toHaveBeenCalled()
    })

    it('keeps the current path when a card type rename commit fails', async () => {
        configService.init()
        const storage = createStorage({
            commit: vi.fn(async (request: CommitRequest) => {
                if ((request.moves ?? []).length > 0) throw new Error('Type commit rejected')

                return []
            }),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })

        await expect(service.cards.updateCardType('design/F-1-root.md', 'bug')).rejects.toThrow('Type commit rejected')

        const rootCard = service.getState().snapshot?.activeCards.find(({ header }) => header.internalId === 'root-card')
        expect(rootCard?.path).toBe('design/F-1-root.md')
        expect(service.getState().snapshot?.repositoryFiles).toContain('design/F-1-root.md')
    })

    it('edits a header field while preserving unknown header fields unchanged', async () => {
        configService.init()
        const headerFiles: MarkdownFile[] = [{
            content: '---\ncustomField: keep me\nid: F-1\ninternalId: card-1\ntitle: Root\nstatus: active\n---\n\n# Root',
            path: 'design/F-1-root.md',
        }]
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: headerFiles, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: headerFiles, workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        service.cards.updateCardHeaderFields('design/F-1-root.md', { status: 'ready' })
        await service.cards.flushPendingCommits()

        const committed = (storage.commit as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as CommitRequest
        expect(committed.files[0].content).toBe('---\ncustomField: keep me\nid: F-1\ninternalId: card-1\ntitle: Root\nstatus: ready\n---\n\n# Root')
    })

    it('accumulates normalized changed files without self references or no-op writes', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        openFilesService.init({ actionService, dataService: service })
        const card = service.getState().snapshot?.activeCards[0]
        if (!card) throw new Error('Expected loaded card')
        const document = openFilesService.openDocument(card)
        if (document.kind !== 'card') throw new Error('Expected card document')
        document.updateDraft({ content: '# Root\n\nUnflushed body' }, 'list-card')
        const changedFilesEvent = vi.fn()
        const titleEvent = vi.fn()
        const changedDetails: CardChangedEventDetail[] = []
        const captureChanged = (event: Event) => changedDetails.push((event as CustomEvent<CardChangedEventDetail>).detail)
        service.addEventListener(cardFieldChangedEvent(card.path, 'changedFiles'), changedFilesEvent)
        service.addEventListener(cardFieldChangedEvent(card.path, 'title'), titleEvent)
        service.addEventListener(CARD_CHANGED_EVENT, captureChanged)

        service.cards.addCardChangedFiles('root-card', card.path, [
            'desktop\\z.js', 'app/a.ts', card.path, 'app/a.ts',
        ])
        service.cards.addCardChangedFiles('root-card', card.path, ['desktop/a.js', 'app\\a.ts'])
        await service.cards.flushPendingCommits()

        expect(service.getState().snapshot?.activeCards[0].header.changedFiles).toEqual([
            'app/a.ts', 'desktop/a.js', 'desktop/z.js',
        ])
        const request = vi.mocked(storage.commit).mock.calls.at(-1)?.[0] as CommitRequest
        expect(request.files).toHaveLength(1)
        expect(request.files[0].content).toContain(
            'changedFiles:\n  - app/a.ts\n  - desktop/a.js\n  - desktop/z.js',
        )
        expect(request.files[0].content).toContain('Unflushed body')
        expect(changedFilesEvent).toHaveBeenCalledTimes(2)
        expect(titleEvent).not.toHaveBeenCalled()
        const eventChangedFiles = changedDetails.at(-1)?.card.header.changedFiles
        const ownedChangedFiles = service.getState().snapshot?.activeCards[0].header.changedFiles
        expect(eventChangedFiles).not.toBe(ownedChangedFiles)
        eventChangedFiles?.push('event-only.ts')
        expect(ownedChangedFiles).not.toContain('event-only.ts')

        vi.mocked(storage.commit).mockClear()
        changedFilesEvent.mockClear()
        service.cards.addCardChangedFiles('root-card', card.path, ['app/a.ts', card.path])
        await service.cards.flushPendingCommits()

        expect(storage.commit).not.toHaveBeenCalled()
        expect(changedFilesEvent).not.toHaveBeenCalled()
    })

    it('preserves the frontmatter header when a card body is edited', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        service.cards.updateCardBody('design/F-1-root.md', '\n# Root\n\nEdited body')
        await service.cards.flushPendingCommits()

        const committed = (storage.commit as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as CommitRequest
        expect(committed.files[0].content.startsWith('---\nid: F-1')).toBe(true)
        expect(committed.files[0].content).toContain('Edited body')
    })

    it('automatically persists a direct editor save for headerless regular Markdown', async () => {
        configService.init()
        const file = { content: '# Notes\n\nOriginal body', path: 'design/architecture/notes.md' }
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: [file], workingFolder: 'design/active' })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design/active' })),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await vi.waitFor(() => expect(service.getState().snapshot?.backgroundCards).toHaveLength(1))
        const card = service.getState().snapshot?.backgroundCards[0]
        if (!card) throw new Error('Expected regular Markdown record')
        const document = openFilesService.openDocument(card)
        if (document.kind !== 'card') throw new Error('Expected card-shaped document')
        vi.useFakeTimers()
        configService.set('project.autoCommitDelayMs', 1000)
        const content = '# Notes\n\nEdited body'
        document.updateDraft({ content }, 'list-card')

        service.cards.updateCardBody(file.path, content, document.createSaveReference())
        await vi.advanceTimersByTimeAsync(1000)

        expect(storage.commit).toHaveBeenCalledWith({
            branch: 'main',
            files: [{ content, path: file.path }],
            message: `Update ${file.path}`,
        })
        expect(document.dirty).toBe(false)
        expect(content).not.toContain('internalId:')
        expect(content).not.toContain('---')
    })

    it('preserves regular Markdown frontmatter and CRLF line endings during manual flush', async () => {
        configService.init()
        const path = 'design/architecture/details.md'
        const file = { content: '---\r\ntitle: Details\r\ncustom: keep\r\n---\r\n\r\n# Details\r\n\r\nOriginal', path }
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: [file], workingFolder: 'design/active' })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design/active' })),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await vi.waitFor(() => expect(service.getState().snapshot?.backgroundCards).toHaveLength(1))

        service.cards.updateCardBody(path, '\r\n# Details\r\n\r\nEdited')
        await service.cards.flushPendingCommits()

        const request = vi.mocked(storage.commit).mock.calls[0][0]
        expect(request.files).toEqual([{
            content: '---\r\ntitle: Details\r\ncustom: keep\r\n---\r\n\r\n# Details\r\n\r\nEdited',
            path,
        }])
        expect(request.files[0].content).not.toContain('internalId:')
    })

    it('flushes a dirty regular Markdown document through the file commit path', async () => {
        configService.init()
        const file = { content: '# Notes\n\nOriginal body', path: 'design/architecture/notes.md' }
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: [file], workingFolder: 'design/active' })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design/active' })),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await vi.waitFor(() => expect(service.getState().snapshot?.backgroundCards).toHaveLength(1))
        const card = service.getState().snapshot?.backgroundCards[0]
        if (!card) throw new Error('Expected regular Markdown record')
        const document = openFilesService.openDocument(card)
        if (document.kind !== 'card') throw new Error('Expected card-shaped document')
        const content = '# Notes\n\nFlushed body'
        document.updateDraft({ content }, 'list-card')

        await projectPersistenceService.flushPendingChanges()

        expect(storage.commit).toHaveBeenCalledWith({
            branch: 'main',
            files: [{ content, path: file.path }],
            message: `Update ${file.path}`,
        })
        expect(document.dirty).toBe(false)
        expect(projectPersistenceService.getSnapshot().hasPendingSave).toBe(false)
    })

    it('keeps a failed regular Markdown save dirty and pending for retry', async () => {
        configService.init()
        const failure = new Error('commit failed')
        const file = { content: '# Notes', path: 'design/architecture/notes.md' }
        const storage = createStorage({
            commit: vi.fn(async () => { throw failure }),
            loadProject: vi.fn(async () => ({ files: [file], workingFolder: 'design/active' })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design/active' })),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await vi.waitFor(() => expect(service.getState().snapshot?.backgroundCards).toHaveLength(1))
        const card = service.getState().snapshot?.backgroundCards[0]
        if (!card) throw new Error('Expected regular Markdown record')
        const document = openFilesService.openDocument(card)
        if (document.kind !== 'card') throw new Error('Expected card-shaped document')
        document.updateDraft({ content: '# Edited notes' }, 'list-card')
        service.cards.updateCardBody(file.path, '# Edited notes', document.createSaveReference())

        await expect(service.cards.flushPendingCommits()).rejects.toBe(failure)

        expect(document.dirty).toBe(true)
        expect(service.hasPendingFile(file.path)).toBe(true)
    })

    it('rejects a card-only save for regular Markdown before mutating memory', async () => {
        configService.init()
        const file = { content: '---\ntitle: Notes\n---\n\n# Notes', path: 'design/architecture/notes.md' }
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: [file], workingFolder: 'design/active' })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design/active' })),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await vi.waitFor(() => expect(service.getState().snapshot?.backgroundCards).toHaveLength(1))
        const originalCard = service.getState().snapshot?.backgroundCards[0]
        if (!originalCard) throw new Error('Expected regular Markdown record')

        expect(() => service.cards.updateCardHeaderFields(file.path, { author: 'JB' }))
            .toThrow(`Cannot save a card without an internal ID: ${file.path}`)

        const currentCard = service.getState().snapshot?.backgroundCards[0]
        expect(currentCard).toBe(originalCard)
        expect(currentCard?.header.author).toBeNull()
        expect(service.hasPendingFile(file.path)).toBe(false)
        expect(storage.commit).not.toHaveBeenCalled()
    })

    it('preserves a canonical dirty body when card metadata is saved', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        openFilesService.init({ actionService, dataService: service })
        const projectCard = service.getState().snapshot?.activeCards[0]
        if (!projectCard) throw new Error('Expected loaded card')
        const document = openFilesService.openDocument(projectCard)
        if (document.kind !== 'card') throw new Error('Expected card document')
        document.updateDraft({ content: '# Root\n\nUnflushed body' }, 'list-card')

        await service.cards.updateCardTitle(projectCard.path, 'Renamed')

        const committed = vi.mocked(storage.commit).mock.calls.at(-1)?.[0] as CommitRequest
        const move = committed.moves?.[0]
        expect(move?.content).toContain('title: Renamed')
        expect(move?.content).toContain('Unflushed body')
        expect(document.dirty).toBe(false)
    })

    it('serializes one card once when several fields change in one debounce window', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        vi.mocked(storage.commit).mockClear()
        const serializeCard = vi.spyOn(markdownParsingService, 'serializeCard')

        service.cards.updateCardHeaderFields('design/F-1-root.md', { status: 'ready' })
        service.cards.updateCardAffects('design/F-1-root.md', ['app/src/data/data_types.ts'])
        service.cards.toggleCardPolicy('design/F-1-root.md', 'requireTests')
        await service.cards.flushPendingCommits()

        const request = vi.mocked(storage.commit).mock.calls[0][0]
        expect(serializeCard).toHaveBeenCalledOnce()
        expect(request.files).toHaveLength(1)
        expect(request.files[0].content).toContain('status: ready')
        expect(request.files[0].content).toContain('  - app/src/data/data_types.ts')
        expect(request.files[0].content).toContain('  requireTests: true')
        serializeCard.mockRestore()
    })

    it('queues unique links and replaces a copied diagram in order with scoped notifications', async () => {
        configService.init();
        const storage = createStorage();
        const service = createDataService();
        service.init({ storage });
        await service.projectLoading.openProject({ branch: 'main', id: 'project' });
        const card = service.getState().snapshot!.activeCards[0];
        const id = card.header.internalId!;
        const changed = vi.fn();
        const body = vi.fn();
        service.addEventListener(cardFieldChangedEvent(card.path, 'diagrams'), changed);
        service.addEventListener(cardFieldChangedEvent(card.path, 'body'), body);
        service.cards.linkDiagram(id, 'a.json');
        service.cards.linkDiagram(id, 'a.json');
        service.cards.linkDiagram(id, 'b.json');
        service.cards.linkDiagram(id, 'copy.json', 'a.json');
        await service.cards.flushPendingCommits();
        expect(changed).toHaveBeenCalledTimes(3);
        expect(body).not.toHaveBeenCalled();
        expect(vi.mocked(storage.commit).mock.calls.at(-1)?.[0].files[0].content).toContain('metadata:\n  diagrams:\n    - copy.json\n    - b.json');
    });

    it('deduplicates card references and dispatches only reference field events', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const referenceChanged = vi.fn()
        const referenceCollectionChanged = vi.fn()
        const titleChanged = vi.fn()
        service.addEventListener(cardFieldChangedEvent('design/F-1-root.md', 'references'), referenceChanged)
        service.addEventListener(cardCollectionFieldChangedEvent('references'), referenceCollectionChanged)
        service.addEventListener(cardFieldChangedEvent('design/F-1-root.md', 'title'), titleChanged)

        service.cards.addCardReferences('design/F-1-root.md', ['design/one.pdf', 'design/one.pdf', 'C:\\source\\two.zip'])
        await service.cards.flushPendingCommits()

        expect(service.getState().snapshot?.activeCards[0].header.references).toEqual([
            'design/one.pdf',
            'C:\\source\\two.zip',
        ])
        expect(referenceChanged).toHaveBeenCalledOnce()
        expect(referenceCollectionChanged).toHaveBeenCalledOnce()
        expect(titleChanged).not.toHaveBeenCalled()
        expect(vi.mocked(storage.commit).mock.calls.at(-1)?.[0].files[0].content).toContain(
            'references:\n  - design/one.pdf\n  - C:\\source\\two.zip',
        )
    })

    it('does not rebuild, dispatch, or commit when saved content is unchanged', async () => {
        configService.init()
        const stableFile: MarkdownFile = {
            content: '---\nid: F-1\ninternalId: card-1\ntitle: Root\nstatus: active\n---\n\n# Root',
            path: 'design/F-1-root.md',
        }
        const storage = createStorage({
            loadProject: vi.fn(async () => ({ files: [stableFile], workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: [stableFile], workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await vi.waitFor(() => expect(service.getState().snapshot?.repositoryFiles).toHaveLength(4))
        const snapshot = service.getState().snapshot
        const handleChanged = vi.fn()
        service.addEventListener('changed', handleChanged)

        service.cards.saveFile(stableFile)
        await service.cards.flushPendingCommits()

        expect(service.getState().snapshot).toBe(snapshot)
        expect(handleChanged).not.toHaveBeenCalled()
        expect(storage.commit).not.toHaveBeenCalled()
    })

    it('uses the committed sha from the first body update for the next body update', async () => {
        configService.init()
        const staleShaFiles: MarkdownFile[] = [{
            content: '---\nid: F-1\ninternalId: card-1\ntitle: Root\nstatus: active\n---\n\n# Root',
            path: 'design/F-1-root.md',
            sha: 'sha-1',
        }]
        const commit = vi.fn(async (request: CommitRequest) => {
            const [file] = request.files
            if (!file) throw new Error('Expected commit file')

            return [{ ...file, sha: 'sha-2' }]
        })
        const storage = createStorage({
            commit,
            loadProject: vi.fn(async () => ({ files: staleShaFiles, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: staleShaFiles, workingFolder: 'design' })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        service.cards.updateCardBody('design/F-1-root.md', '# Root\n\nFirst edit')
        await service.cards.flushPendingCommits()

        const snapshotCard = service.getState().snapshot?.activeCards[0]
        expect(snapshotCard?.sha).toBe('sha-2')

        service.cards.updateCardBody('design/F-1-root.md', '# Root\n\nSecond edit')
        await service.cards.flushPendingCommits()

        expect(commit).toHaveBeenCalledTimes(2)
        expect(commit.mock.calls[1][0].files[0].sha).toBe('sha-2')
    })

    it('clears the saved document revision before automatic push completes', async () => {
        configService.init()
        const push = createDeferred<void>()
        const storage = createStorage({
            commit: vi.fn(async (request) => request.files),
            push: vi.fn(() => push.promise),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        const card = service.getState().snapshot?.activeCards[0]
        if (!card) throw new Error('Expected loaded card')
        const document = openFilesService.openDocument(card)
        if (document.kind !== 'card') throw new Error('Expected card document')
        const content = '# Root\n\nLocal edit'
        document.updateDraft({ content }, 'test')
        service.cards.updateCardBody(card.path, content, document.createSaveReference())

        const flush = service.cards.flushPendingCommits()
        await vi.waitFor(() => expect(storage.push).toHaveBeenCalledOnce())

        expect(document.dirty).toBe(false)
        expect(service.hasPendingFile(card.path)).toBe(false)

        push.resolve()
        await flush
    })

    it('updates card affects through the shared header rewrite and save flow', async () => {
        configService.init()
        const storage = createStorage()
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        service.cards.updateCardAffects('design/F-1-root.md', ['app/src/card.tsx'])
        await service.cards.flushPendingCommits()

        const committed = (storage.commit as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as CommitRequest
        expect(committed.files[0].content).toContain('affects:\n  - app/src/card.tsx')
        expect(committed.files[0].content).not.toContain('app/src/app.tsx')
        expect(committed.files[0].content.endsWith('\n\n# Root')).toBe(true)
    })

    it('reopens manual Affects separately from action changes and searches only current entries', async () => {
        configService.init();
        const { storage } = createMovePersistenceStorage(files);
        const service = createDataService();
        service.init({ storage });
        const project = { branch: 'main', id: 'project' };
        await service.projectLoading.openProject(project);
        const path = 'design/F-1-root.md';
        service.cards.addCardChangedFiles('root-card', path, ['automatic.ts']);
        service.cards.updateCardAffects(path, ['manual.ts']);
        service.cards.addCardChangedFiles('root-card', path, ['later.ts']);
        await service.cards.flushPendingCommits();

        const reopened = createDataService();
        reopened.init({ storage });
        await reopened.projectLoading.openProject(project);
        const { snapshot } = reopened.getState();
        if (!snapshot) throw new Error('Expected reopened project');
        const card = snapshot.activeCards.find(({ header }) => header.internalId === 'root-card');
        expect(card?.header.affects).toEqual(['manual.ts']);
        expect(card?.header.changedFiles).toEqual(['automatic.ts', 'later.ts']);
        const options = { includeActions: false, includeBackgroundBody: false, mode: 'text' as const };
        expect(searchProject(snapshot, 'manual.ts', options).active).toMatchObject([{ field: 'affects' }]);
        expect(searchProject(snapshot, 'app/src/app.tsx', options).active).toHaveLength(0);
    });

    it('reports commit flush failures and keeps pending edits for retry', async () => {
        configService.init()
        const error = new Error('network down')
        const commit = vi.fn<StorageService['commit']>(async () => {
            throw error
        })
        const storage = createStorage({ commit })
        const service = createDataService()
        const errors = recordDialogMessages('error')
        const captureError = vi.spyOn(telemetryService, 'captureError').mockImplementation(() => undefined)

        try {
            service.init({ storage })
            await service.projectLoading.openProject({ branch: 'main', id: 'project' })
            service.cards.updateCardBody('design/F-1-root.md', '# Root\n\nLocal draft')

            await expect(service.cards.flushPendingCommits()).rejects.toThrow('network down')

            expect(errors.messages).toContain('network down')
            expect(captureError).toHaveBeenCalledWith(error)
            expect(projectPersistenceService.getSnapshot().hasPendingSave).toBe(true)

            commit.mockImplementation(async (request) => request.files)
            await service.cards.flushPendingCommits()

            expect(projectPersistenceService.getSnapshot().hasPendingSave).toBe(false)
            expect(commit).toHaveBeenCalledTimes(2)
        } finally {
            errors.stop()
        }
    })
})
