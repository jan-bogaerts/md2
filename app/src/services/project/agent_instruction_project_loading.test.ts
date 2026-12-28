import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClaudeMemoryWatchEvent, ProjectWatchEvent, WriteFilesRequest } from '../../data/data_types'
import { agentInstructionsService } from '../agent_instructions/agent_instructions_service'
import { actionService } from '../actions/action_service'
import { configService } from '../config/config_service'
import { DIALOG_SERVICE_EVENT, dialogService, type DialogServiceMessage } from '../dialog_service'
import { openFilesService } from '../open_files_service'
import { createDataService, createDeferred, createStorage, files } from '../test_support/data_service_test_support'
import { projectPersistenceService } from './project_persistence_service'

const MEMORY_KEY = 'claude-memory:CLAUDE.md'
const MEMORY_CONFLICT = 'External change ignored for claude memory/CLAUDE.md because the file has unsaved local edits.'

/** Desktop-like storage with one repository CLAUDE.md and a host memory folder held in memory. */
function createMemoryStorage(initialMemory: Record<string, string> = { 'CLAUDE.md': '# Memory' }) {
    const memory = new Map(Object.entries(initialMemory))
    const watch: { change: (event: ClaudeMemoryWatchEvent) => void, cleanups: ReturnType<typeof vi.fn>[], restore: () => void } = {
        change: () => undefined,
        cleanups: [],
        restore: () => undefined,
    }
    const writeFiles = vi.fn(async (request: WriteFilesRequest) => {
        for (const { content, name } of request.claudeMemoryFiles ?? []) memory.set(name, content)
    })
    const storage = createStorage({
        listClaudeMemoryFiles: vi.fn(async () => [...memory.keys()]),
        listRepositoryFiles: vi.fn(async () => ['CLAUDE.md']),
        loadClaudeMemoryFile: vi.fn(async (_project, name) => {
            const content = memory.get(name)
            if (content === undefined) throw Object.assign(new Error(`Missing ${name}`), { code: 'ENOENT' })

            return { content, name }
        }),
        loadProject: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
        loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
        loadTextFile: vi.fn(async (_project, path) => ({ content: '# Repository', path })),
        watchClaudeMemory: vi.fn((_project, onChange, onRestored) => {
            watch.change = onChange
            watch.restore = onRestored
            const cleanup = vi.fn()
            watch.cleanups.push(cleanup)

            return cleanup
        }),
        watchProject: vi.fn(() => vi.fn()),
        writeFiles,
    })

    return { memory, storage, watch, writeFiles }
}

async function openMemoryProject(initialMemory?: Record<string, string>) {
    configService.init()
    const setup = createMemoryStorage(initialMemory)
    const service = createDataService()
    service.init({ storage: setup.storage })
    await service.projectLoading.openProject({ branch: 'main', id: 'project' })
    await vi.waitFor(() => expect(setup.storage.watchClaudeMemory).toHaveBeenCalled())

    return { ...setup, service }
}

function openMemoryDocument() {
    const file = agentInstructionsService.getFile(MEMORY_KEY)
    if (!file) throw new Error('Missing memory instruction')
    const document = openFilesService.openDocument(file)
    if (document.kind !== 'instruction') throw new Error('Expected instruction document')

    return document
}

function collectDialogErrors() {
    const errors: string[] = []
    const handleDialog = (event: Event) => {
        const message = (event as CustomEvent<DialogServiceMessage>).detail
        if (message.severity === 'error') errors.push(message.message)
    }
    dialogService.addEventListener(DIALOG_SERVICE_EVENT, handleDialog)

    return { errors, stop: () => dialogService.removeEventListener(DIALOG_SERVICE_EVENT, handleDialog) }
}

describe('project agent instructions', () => {
    afterEach(() => {
        for (const document of openFilesService.getRegisteredDocuments()) openFilesService.discardDocument(document)
        agentInstructionsService.clear()
        actionService.clear()
        configService.clear()
        vi.restoreAllMocks()
    })

    it('loads Git-visible instructions while excluding them from cards and repository tree input', async () => {
        configService.init()
        const card = files[0]
        const instructionFiles = [
            { content: '# Root guidance', path: 'README.md' },
            { content: '# Project agents', path: 'design/AGENTS.md' },
            { content: '# Project readme', path: 'design/README.txt' },
        ]
        const allProjectFiles = [card, ...instructionFiles.slice(1)]
        const contentByPath = new Map(instructionFiles.map((file) => [file.path, file.content]))
        const storage = createStorage({
            listRepositoryFiles: vi.fn(async () => [card.path, ...instructionFiles.map(({ path }) => path)]),
            loadProject: vi.fn(async () => ({ files: allProjectFiles, workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: allProjectFiles, workingFolder: 'design' })),
            loadTextFile: vi.fn(async (_project, path) => ({ content: contentByPath.get(path) ?? '', path })),
        })
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })

        expect(service.getState().snapshot?.activeCards.map(({ path }) => path)).toEqual([card.path])
        await vi.waitFor(() => expect(agentInstructionsService.getSnapshot().files).toHaveLength(3))
        expect(agentInstructionsService.getSnapshot().files.map(({ path }) => path)).toEqual([
            'design/AGENTS.md',
            'design/README.txt',
            'README.md',
        ])
        expect(service.getState().snapshot?.repositoryFiles).toEqual([card.path])
        expect(service.getState().snapshot?.backgroundCards).toEqual([])
    })

    it('reloads clean instructions and preserves dirty drafts on external change', async () => {
        configService.init()
        let instructionContent = '# Initial'
        let watchChange: (event: ProjectWatchEvent) => void = () => undefined
        const storage = createStorage({
            listRepositoryFiles: vi.fn(async () => ['README.md']),
            loadProject: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
            loadTextFile: vi.fn(async (_project, path) => ({ content: instructionContent, path })),
            watchProject: vi.fn((_project, onChange) => {
                watchChange = onChange

                return vi.fn()
            }),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await vi.waitFor(() => expect(agentInstructionsService.getFile('README.md')).not.toBeNull())
        const file = agentInstructionsService.getFile('README.md')
        if (!file) throw new Error('Missing loaded instruction')
        const document = openFilesService.openDocument(file)
        if (document.kind !== 'instruction') throw new Error('Expected instruction document')

        instructionContent = '# External clean'
        watchChange({ changeKind: 'changed', path: 'README.md' })
        await vi.waitFor(() => expect(document.getDraft().content).toBe('# External clean'))

        document.updateDraft({ content: '# Local draft' }, 'list-instruction')
        const errors: string[] = []
        const handleDialog = (event: Event) => {
            const message = (event as CustomEvent<DialogServiceMessage>).detail
            if (message.severity === 'error') errors.push(message.message)
        }
        dialogService.addEventListener(DIALOG_SERVICE_EVENT, handleDialog)
        try {
            instructionContent = '# External conflict'
            watchChange({ changeKind: 'changed', path: 'README.md' })

            await vi.waitFor(() => expect(errors).toContain(
                'External change ignored for README.md because the file has unsaved local edits.',
            ))
            expect(document.getDraft().content).toBe('# Local draft')
        } finally {
            dialogService.removeEventListener(DIALOG_SERVICE_EVENT, handleDialog)
        }
    })

    it('removes a clean instruction document when its file disappears', async () => {
        configService.init()
        let watchChange: (event: ProjectWatchEvent) => void = () => undefined
        const storage = createStorage({
            listRepositoryFiles: vi.fn(async () => ['README.md']),
            loadProject: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
            loadTextFile: vi.fn(async (_project, path) => ({ content: '# Initial', path })),
            watchProject: vi.fn((_project, onChange) => {
                watchChange = onChange

                return vi.fn()
            }),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await vi.waitFor(() => expect(agentInstructionsService.getFile('README.md')).not.toBeNull())
        const file = agentInstructionsService.getFile('README.md')
        if (!file) throw new Error('Missing loaded instruction')
        openFilesService.openDocument(file)

        watchChange({ changeKind: 'removed', path: 'README.md' })

        await vi.waitFor(() => expect(agentInstructionsService.getFile('README.md')).toBeNull())
        expect(openFilesService.getSnapshot()).toEqual({ activeDocument: null, documents: [] })
    })

    it('defers newly added instruction discovery until project reload', async () => {
        configService.init()
        let repositoryFiles: string[] = []
        let watchChange: (event: ProjectWatchEvent) => void = () => undefined
        const storage = createStorage({
            listRepositoryFiles: vi.fn(async () => repositoryFiles),
            loadProject: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
            loadProjectRoot: vi.fn(async () => ({ files: [], workingFolder: 'design' })),
            loadTextFile: vi.fn(async (_project, path) => ({ content: '# New', path })),
            watchProject: vi.fn((_project, onChange) => {
                watchChange = onChange

                return vi.fn()
            }),
        })
        const service = createDataService()
        service.init({ storage })
        await service.projectLoading.openProject({ branch: 'main', id: 'project' })
        await vi.waitFor(() => expect(service.getState().snapshot?.repositoryFiles).toEqual([]))

        repositoryFiles = ['.github/copilot-instructions.md']
        watchChange({ changeKind: 'added', path: '.github/copilot-instructions.md' })
        expect(agentInstructionsService.getSnapshot().files).toEqual([])

        await service.projectLoading.reloadCurrentProjectSnapshot()

        expect(agentInstructionsService.getSnapshot().files).toEqual([
            { content: '# New', path: '.github/copilot-instructions.md', source: 'repository' },
        ])
    })
})

describe('project Claude memory', () => {
    afterEach(() => {
        for (const document of openFilesService.getRegisteredDocuments()) openFilesService.discardDocument(document)
        agentInstructionsService.clear()
        actionService.clear()
        configService.clear()
        vi.restoreAllMocks()
    })

    it('loads memory after repository instructions and keeps it out of repository state', async () => {
        const { service } = await openMemoryProject()

        expect(agentInstructionsService.getSnapshot().files.map(({ path, source }) => `${source}:${path}`)).toEqual([
            'repository:CLAUDE.md',
            'claudeMemory:CLAUDE.md',
        ])
        expect(service.getState().snapshot?.repositoryFiles).toEqual([])
    })

    it('finishes loading the project and warns when the memory watch cannot start', async () => {
        configService.init()
        const { storage } = createMemoryStorage()
        storage.watchClaudeMemory = () => {
            throw new Error('Watcher unavailable')
        }
        const warning = vi.spyOn(dialogService, 'warning')
        const service = createDataService()
        service.init({ storage })

        await service.projectLoading.openProject({ branch: 'main', id: 'project' })

        await vi.waitFor(() => expect(service.isFullProjectLoaded()).toBe(true))
        expect(warning).toHaveBeenCalledWith(
            'Claude memory watching could not be loaded and was skipped. Watcher unavailable',
            { title: 'Project loaded with errors' },
        )
    })

    it('stops the memory watch on branch switch and starts a new one for the new branch', async () => {
        const { service, storage, watch } = await openMemoryProject()

        await service.projectLoading.switchBranch('feature')
        await vi.waitFor(() => expect(storage.watchClaudeMemory).toHaveBeenCalledTimes(2))

        expect(watch.cleanups[0]).toHaveBeenCalledOnce()
        expect(vi.mocked(storage.watchClaudeMemory!).mock.calls[1][0]).toMatchObject({ branch: 'feature' })
    })

    it('saves memory through the batch without Git activity and acknowledges only the saved revision', async () => {
        const { storage, writeFiles } = await openMemoryProject()
        const document = openMemoryDocument()
        document.updateDraft({ content: '# Saved' }, 'list-instruction')
        const commitCount = vi.mocked(storage.commit).mock.calls.length
        const pushCount = vi.mocked(storage.push).mock.calls.length

        await projectPersistenceService.flushPendingChanges()

        expect(writeFiles).toHaveBeenCalledWith(expect.objectContaining({ claudeMemoryFiles: [{ content: '# Saved', expectedContent: '# Memory', name: 'CLAUDE.md' }], files: [] }))
        expect(storage.commit).toHaveBeenCalledTimes(commitCount)
        expect(storage.push).toHaveBeenCalledTimes(pushCount)
        expect(document.dirty).toBe(false)
        expect(agentInstructionsService.getFile('CLAUDE.md')?.content).toBe('# Repository')
    })

    it('writes pending memory during action preparation without leaving commit work', async () => {
        const { service, storage, writeFiles } = await openMemoryProject()
        const document = openMemoryDocument()
        document.updateDraft({ content: '# Prepared' }, 'list-instruction')
        const commitCount = vi.mocked(storage.commit).mock.calls.length

        await projectPersistenceService.prepareForActionExecution()

        expect(writeFiles).toHaveBeenCalledWith(expect.objectContaining({ claudeMemoryFiles: [{ content: '# Prepared', expectedContent: '# Memory', name: 'CLAUDE.md' }] }))
        expect(service.getPersistenceSnapshot().hasPendingFileCommit).toBe(false)
        expect(document.dirty).toBe(false)
        expect(storage.commit).toHaveBeenCalledTimes(commitCount)
    })

    it('keeps a draft dirty and retryable when the memory write fails', async () => {
        const { writeFiles } = await openMemoryProject()
        const document = openMemoryDocument()
        document.updateDraft({ content: '# Unsaved' }, 'list-instruction')
        writeFiles.mockRejectedValueOnce(new Error('disk full'))

        await expect(projectPersistenceService.prepareForActionExecution()).rejects.toThrow('disk full')
        expect(document.dirty).toBe(true)

        await projectPersistenceService.prepareForActionExecution()
        expect(document.dirty).toBe(false)
    })

    it('ignores the watcher echo of a local save even when the user typed again', async () => {
        const { watch } = await openMemoryProject()
        const document = openMemoryDocument()
        document.updateDraft({ content: '# Saved' }, 'list-instruction')
        await projectPersistenceService.prepareForActionExecution()
        document.updateDraft({ content: '# Typing again' }, 'list-instruction')
        const dialog = collectDialogErrors()

        try {
            watch.change({ changeKind: 'changed', name: 'CLAUDE.md' })
            await new Promise((resolve) => setTimeout(resolve, 0))

            expect(dialog.errors).toEqual([])
            expect(document.getDraft().content).toBe('# Typing again')
        } finally {
            dialog.stop()
        }
    })

    it('refreshes clean memory, adds and removes files, and preserves dirty drafts on conflict', async () => {
        const { memory, watch } = await openMemoryProject()
        const document = openMemoryDocument()
        const repositoryFile = agentInstructionsService.getFile('CLAUDE.md')

        memory.set('CLAUDE.md', '# External clean')
        watch.change({ changeKind: 'changed', name: 'CLAUDE.md' })
        await vi.waitFor(() => expect(document.getDraft().content).toBe('# External clean'))
        expect(agentInstructionsService.getFile('CLAUDE.md')).toBe(repositoryFile)

        memory.set('notes.md', '# Notes')
        watch.change({ changeKind: 'changed', name: 'notes.md' })
        await vi.waitFor(() => expect(agentInstructionsService.getFile('claude-memory:notes.md')?.content).toBe('# Notes'))

        memory.delete('notes.md')
        watch.change({ changeKind: 'removed', name: 'notes.md' })
        await vi.waitFor(() => expect(agentInstructionsService.getFile('claude-memory:notes.md')).toBeNull())

        document.updateDraft({ content: '# Local draft' }, 'list-instruction')
        const dialog = collectDialogErrors()
        try {
            memory.delete('CLAUDE.md')
            watch.change({ changeKind: 'removed', name: 'CLAUDE.md' })

            await vi.waitFor(() => expect(dialog.errors).toContain(MEMORY_CONFLICT))
            expect(document.getDraft().content).toBe('# Local draft')
            expect(agentInstructionsService.getFile(MEMORY_KEY)).not.toBeNull()
        } finally {
            dialog.stop()
        }
    })

    it('catches memory changes missed while a remote watch was disconnected', async () => {
        const { memory, watch } = await openMemoryProject({ 'CLAUDE.md': '# Memory', 'old.md': '# Old' })

        memory.set('CLAUDE.md', '# Changed offline')
        memory.delete('old.md')
        memory.set('new.md', '# New offline')
        watch.restore()

        await vi.waitFor(() => expect(agentInstructionsService.getClaudeMemoryFiles()).toEqual([
            { content: '# Changed offline', path: 'CLAUDE.md', source: 'claudeMemory' },
            { content: '# New offline', path: 'new.md', source: 'claudeMemory' },
        ]))
    })

    it('protects edits made while a watcher read is in flight', async () => {
        const { storage, watch, writeFiles } = await openMemoryProject()
        const document = openMemoryDocument()
        const read = createDeferred<{ content: string, name: string }>()
        vi.mocked(storage.loadClaudeMemoryFile!).mockReturnValueOnce(read.promise)
        const dialog = collectDialogErrors()
        try {
            watch.change({ changeKind: 'changed', name: 'CLAUDE.md' })
            document.updateDraft({ content: '# Draft' }, 'list-instruction')
            read.resolve({ content: '# External', name: 'CLAUDE.md' })
            await vi.waitFor(() => expect(dialog.errors).toContain(MEMORY_CONFLICT))
            expect(agentInstructionsService.getFile(MEMORY_KEY)?.content).toBe('# Memory')
            expect(document.getDraft().content).toBe('# Draft')
            writeFiles.mockRejectedValueOnce(new Error('changed on disk'))
            await expect(projectPersistenceService.flushPendingChanges()).rejects.toThrow('changed on disk')
            const claudeMemoryFiles = [{ content: '# Draft', expectedContent: '# Memory', name: 'CLAUDE.md' }]
            expect(writeFiles).toHaveBeenCalledWith(expect.objectContaining({ claudeMemoryFiles }))
            expect(document.dirty).toBe(true)
        } finally {
            dialog.stop()
        }
    })

    it.each(['content', 'missing'])('ignores stale watcher results after switching branch (%s)', async (result) => {
        const { memory, service, storage, watch } = await openMemoryProject()
        const staleChange = watch.change
        let releaseLoad: () => void = () => undefined
        vi.mocked(storage.loadClaudeMemoryFile!).mockImplementationOnce(async (_project, name) => {
            await new Promise<void>((resolve) => { releaseLoad = resolve })

            if (result === 'missing') throw Object.assign(new Error('Missing'), { code: 'ENOENT' })
            return { content: '# Stale', name }
        })

        memory.set('CLAUDE.md', '# Feature memory')
        staleChange({ changeKind: 'changed', name: 'CLAUDE.md' })
        await service.projectLoading.switchBranch('feature')
        await vi.waitFor(() => expect(storage.watchClaudeMemory).toHaveBeenCalledTimes(2))
        await vi.waitFor(() => expect(agentInstructionsService.getFile(MEMORY_KEY)?.content).toBe('# Feature memory'))
        releaseLoad()
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(agentInstructionsService.getFile(MEMORY_KEY)?.content).toBe('# Feature memory')
    })
})
