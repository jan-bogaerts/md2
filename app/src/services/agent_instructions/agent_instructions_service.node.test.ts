import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProjectReference, StorageService } from '../../data/data_types'
import { DIALOG_SERVICE_EVENT, dialogService, type DialogServiceMessage } from '../dialog_service'
import { createDeferred, createStorage } from '../test_support/data_service_test_support'
import { AgentInstructionsService } from './agent_instructions_service'

const PROJECT: ProjectReference = { branch: 'main', id: 'project' }

describe('AgentInstructionsService', () => {
    afterEach(() => vi.restoreAllMocks())

    it('loads independently, sorts files, and retains per-file failures', async () => {
        const warnings: string[] = []
        const handleWarning = (event: Event) => {
            const message = (event as CustomEvent<DialogServiceMessage>).detail
            if (message.severity === 'warning') warnings.push(message.message)
        }
        dialogService.addEventListener(DIALOG_SERVICE_EVENT, handleWarning)
        const storage = createStorage({
            loadTextFile: vi.fn(async (_project, path) => {
                if (path === 'CLAUDE.md') throw new Error('read denied')

                return { content: path, path }
            }),
        })
        const service = new AgentInstructionsService()

        try {
            await service.load(PROJECT, ['docs/AGENTS.md', 'CLAUDE.md', 'README.md'], storage)

            expect(service.getSnapshot().files.map(({ path }) => path)).toEqual(['docs/AGENTS.md', 'README.md'])
            expect(service.getSnapshot().errors).toEqual([{ message: 'read denied', path: 'CLAUDE.md' }])
            expect(warnings).toEqual(['Agent instruction CLAUDE.md could not be loaded and was skipped. read denied'])
        } finally {
            dialogService.removeEventListener(DIALOG_SERVICE_EVENT, handleWarning)
        }
    })

    it('loads Claude memory after repository files, sorted by name, and keeps same-name files apart', async () => {
        const storage = createStorage({
            listClaudeMemoryFiles: vi.fn(async () => ['notes.md', 'CLAUDE.md']),
            loadClaudeMemoryFile: vi.fn(async (_project, name) => ({ content: `memory ${name}`, name })),
            loadTextFile: vi.fn(async (_project, path) => ({ content: `repository ${path}`, path })),
        })
        const service = new AgentInstructionsService()

        await service.load(PROJECT, ['README.md', 'CLAUDE.md'], storage)

        expect(service.getSnapshot().files).toEqual([
            { content: 'repository CLAUDE.md', path: 'CLAUDE.md', source: 'repository' },
            { content: 'repository README.md', path: 'README.md', source: 'repository' },
            { content: 'memory CLAUDE.md', path: 'CLAUDE.md', source: 'claudeMemory' },
            { content: 'memory notes.md', path: 'notes.md', source: 'claudeMemory' },
        ])
        expect(service.getFile('CLAUDE.md')?.source).toBe('repository')
        expect(service.getFile('claude-memory:CLAUDE.md')?.source).toBe('claudeMemory')
    })

    it('warns once for a failed memory listing and once per unreadable memory file, keeping other files', async () => {
        const warnings: string[] = []
        const handleWarning = (event: Event) => {
            const message = (event as CustomEvent<DialogServiceMessage>).detail
            if (message.severity === 'warning') warnings.push(message.message)
        }
        dialogService.addEventListener(DIALOG_SERVICE_EVENT, handleWarning)
        const service = new AgentInstructionsService()
        const failingList = createStorage({
            listClaudeMemoryFiles: vi.fn(async () => { throw new Error('list denied') }),
            loadClaudeMemoryFile: vi.fn(),
            loadTextFile: vi.fn(async (_project, path) => ({ content: path, path })),
        })
        const failingFile = createStorage({
            listClaudeMemoryFiles: vi.fn(async () => ['a.md', 'b.md']),
            loadClaudeMemoryFile: vi.fn(async (_project, name) => {
                if (name === 'a.md') throw new Error('read denied')

                return { content: name, name }
            }),
            loadTextFile: vi.fn(async (_project, path) => ({ content: path, path })),
        })

        try {
            await service.load(PROJECT, ['README.md'], failingList)
            expect(service.getSnapshot().files.map(({ path }) => path)).toEqual(['README.md'])
            await service.load({ branch: 'other', id: 'project' }, ['README.md'], failingFile)

            expect(service.getSnapshot().files.map(({ path }) => path)).toEqual(['README.md', 'b.md'])
            expect(warnings).toEqual([
                'Claude memory could not be listed and was skipped. list denied',
                'Agent instruction claude memory/a.md could not be loaded and was skipped. read denied',
            ])
        } finally {
            dialogService.removeEventListener(DIALOG_SERVICE_EVENT, handleWarning)
        }
    })

    it('skips memory silently when storage has no memory support', async () => {
        const warning = vi.spyOn(dialogService, 'warning')
        const service = new AgentInstructionsService()

        await service.load(PROJECT, ['README.md'], createStorage({ loadTextFile: vi.fn(async (_project, path) => ({ content: path, path })) }))

        expect(service.getSnapshot().files).toEqual([{ content: 'README.md', path: 'README.md', source: 'repository' }])
        expect(warning).not.toHaveBeenCalled()
    })

    it('rejects stale memory results after a branch switch', async () => {
        const deferred = createDeferred<string[]>()
        const storage = createStorage({
            listClaudeMemoryFiles: vi.fn(async () => deferred.promise),
            loadClaudeMemoryFile: vi.fn(async (_project, name) => ({ content: name, name })),
        })
        const service = new AgentInstructionsService()
        const loading = service.load(PROJECT, [], storage)

        service.setProject({ branch: 'other', id: 'project' })
        deferred.resolve(['MEMORY.md'])
        await loading

        expect(service.getClaudeMemoryFiles()).toEqual([])
    })

    it('adds, updates and removes memory files by document key with scoped events', () => {
        const service = new AgentInstructionsService()
        const filesChanged = vi.fn()
        const memoryChanged = vi.fn()
        service.addEventListener('filesChanged', filesChanged)
        service.addEventListener('file:claude-memory:memory.md', memoryChanged)

        service.add({ content: '# A', path: 'MEMORY.md', source: 'claudeMemory' })
        service.updateContent('claude-memory:MEMORY.md', '# B')
        service.remove('claude-memory:MEMORY.md')

        expect(memoryChanged).toHaveBeenCalledOnce()
        expect(filesChanged).toHaveBeenCalledTimes(2)
        expect(service.getClaudeMemoryFiles()).toEqual([])
    })

    it('rejects stale asynchronous results after project switch', async () => {
        const deferred = createDeferred<{ content: string, path: string }>()
        const storage = createStorage({ loadTextFile: vi.fn(async () => deferred.promise) })
        const service = new AgentInstructionsService()
        const loading = service.load(PROJECT, ['README.md'], storage)

        service.setProject({ branch: 'other', id: 'project' })
        deferred.resolve({ content: 'stale', path: 'README.md' })
        await loading

        expect(service.getSnapshot()).toEqual({ errors: [], files: [], projectKey: 'project:other' })
    })

    it('records a clear capability error when text loading is unavailable', async () => {
        const storage = createStorage()
        delete (storage as Partial<StorageService>).loadTextFile
        const service = new AgentInstructionsService()

        await service.load(PROJECT, ['README.md'], storage)

        expect(service.getSnapshot().errors).toEqual([
            { message: 'Storage does not support text-file loading', path: null },
        ])
    })
})
