import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectReference } from '../../../data/data_types'
import { agentInstructionsService } from '../../../services/agent_instructions/agent_instructions_service'
import { ManagedOpenDocument } from '../../../services/managed_open_document'
import type { InstructionOpenDocument } from '../../../services/open_files_service'
import { projectAccessService } from '../../../services/project/project_access_service'
import { createStorage } from '../../../services/test_support/data_service_test_support'
import { agentInstructionDocumentKey, type AgentInstructionSource } from '../../../services/agent_instructions/agent_instruction_file'
import { InstructionMarkdownDataSource } from './instruction_markdown_data_source'

const PROJECT: ProjectReference = { branch: 'main', id: 'project' }

async function createSetup(path = 'AGENTS.md', source: AgentInstructionSource = 'repository') {
    const file = { content: '# Initial', path, source }
    const storage = createStorage({
        listClaudeMemoryFiles: vi.fn(async () => source === 'claudeMemory' ? [path] : []),
        loadClaudeMemoryFile: vi.fn(async (_project: ProjectReference, name: string) => ({ content: file.content, name })),
        loadTextFile: vi.fn(async () => ({ content: file.content, path })),
    })
    await agentInstructionsService.load(PROJECT, source === 'repository' ? [path] : [], storage)
    const loadedFile = agentInstructionsService.getFile(agentInstructionDocumentKey(file))
    if (!loadedFile) throw new Error('Test instruction was not loaded')
    const document = new ManagedOpenDocument('instruction', agentInstructionDocumentKey(file), loadedFile, { content: file.content }) as unknown as InstructionOpenDocument
    const owner = Object.assign(new EventTarget(), {getSnapshot: () => ({ activeDocument: document, documents: [document] })})
    const persistence = { scheduleAgentInstructionCommit: vi.fn() }
    const dataSource = new InstructionMarkdownDataSource()
    dataSource.init(persistence, owner)

    return { dataSource, document, persistence, target: { document } as const }
}

describe('InstructionMarkdownDataSource', () => {
    beforeEach(() => projectAccessService.setReadOnly(false))

    afterEach(() => {
        agentInstructionsService.clear()
        projectAccessService.setReadOnly(false)
        vi.restoreAllMocks()
    })

    it('updates owned content before document subscribers and acknowledges successful saves', async () => {
        const { dataSource, document, persistence, target } = await createSetup()
        let contentSeenByDocumentSubscriber = ''
        document.addEventListener('changed', () => {
            contentSeenByDocumentSubscriber = agentInstructionsService.getFile(agentInstructionDocumentKey(document.getObject()))?.content ?? ''
        })

        dataSource.edit('list-instruction', target, '# Local')

        expect(contentSeenByDocumentSubscriber).toBe('# Local')
        expect(document.dirty).toBe(true)
        expect(dataSource.commit('list-instruction', target, '# Local')).toBe(true)
        expect(persistence.scheduleAgentInstructionCommit).toHaveBeenCalledWith(
            { content: '# Local', path: 'AGENTS.md', source: 'repository' },
            expect.objectContaining({ document }),
        )

        const saveReference = persistence.scheduleAgentInstructionCommit.mock.calls[0]?.[1]
        saveReference?.acknowledge()
        expect(document.dirty).toBe(false)
    })

    it('rejects edits in project read-only mode', async () => {
        const { dataSource, persistence, target } = await createSetup()
        projectAccessService.setReadOnly(true)

        expect(dataSource.commit('list-instruction', target, '# Blocked')).toBe(false)
        expect(agentInstructionsService.getFile('AGENTS.md')?.content).toBe('# Initial')
        expect(persistence.scheduleAgentInstructionCommit).not.toHaveBeenCalled()
    })

    it('saves txt instructions as text at their original path', async () => {
        const { dataSource, persistence, target } = await createSetup('README.txt')

        dataSource.edit('list-instruction', target, 'Plain UTF-8 guidance')
        expect(dataSource.commit('list-instruction', target, 'Plain UTF-8 guidance')).toBe(true)

        expect(persistence.scheduleAgentInstructionCommit).toHaveBeenCalledWith(
            { content: 'Plain UTF-8 guidance', path: 'README.txt', source: 'repository' },
            expect.any(Object),
        )
    })

    it('updates and schedules Claude memory by its memory document key', async () => {
        const { dataSource, persistence, target } = await createSetup('CLAUDE.md', 'claudeMemory')

        expect(dataSource.commit('list-instruction', target, '# Memory')).toBe(true)

        expect(agentInstructionsService.getFile('claude-memory:CLAUDE.md')?.content).toBe('# Memory')
        expect(agentInstructionsService.getFile('CLAUDE.md')).toBeNull()
        expect(persistence.scheduleAgentInstructionCommit).toHaveBeenCalledWith(
            { content: '# Memory', path: 'CLAUDE.md', source: 'claudeMemory' },
            expect.any(Object),
        )
    })
})
