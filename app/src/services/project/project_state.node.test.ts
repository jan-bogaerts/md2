import { describe, expect, it, vi } from 'vitest'
import type { MarkdownFile, Card, ProjectReference } from '../../data/data_types'
import { markdownParsingService } from '../data/markdown_parsing_service'
import { ProjectState } from './project_state'

const WORKING_FOLDER = 'design'
const project: ProjectReference = { branch: 'main', id: 'project' }

function createState() {
    return new ProjectState((card) => card, () => undefined)
}

function createFile(path: string, title: string): MarkdownFile {
    return { content: `---\ntitle: ${title}\n---\n\n# ${title}\n\nBody`, path, sha: `${path}-sha` }
}

function createIdentifiedFile(path: string, title: string, internalId: string): MarkdownFile {
    return { content: `---\ninternalId: ${internalId}\ntitle: ${title}\n---\n\n# ${title}\n\nBody`, path, sha: `${path}-sha` }
}

describe('ProjectState', () => {
    it('inserts a created active card without replacing existing cards', () => {
        const state = createState()
        const originalFile = createFile('design/F-1-first.md', 'First')
        const createdFile = createIdentifiedFile('design/F-2-second.md', 'Second', 'card-2')
        state.replaceProjectFiles([originalFile], WORKING_FOLDER, [originalFile.path])
        const originalCard = state.snapshot?.activeCards[0]

        const createdCard = state.addCreatedCardFile(createdFile, WORKING_FOLDER)

        expect(state.files.map(({ path }) => path)).toEqual([originalFile.path, createdFile.path])
        expect(state.snapshot?.activeCards).toEqual([originalCard, createdCard])
        expect(state.snapshot?.activeCards[0]).toBe(originalCard)
        expect(state.snapshot?.backgroundCards).toEqual([])
        expect(state.matchesCurrentContent(createdFile.path, createdFile.content)).toBe(true)
        expect(() => state.addCreatedCardFile(createdFile, WORKING_FOLDER)).toThrow('Card path already exists')
    })

    it('acknowledges a created card SHA without replacing the card', () => {
        const state = createState()
        const createdFile = createIdentifiedFile('design/F-1-first.md', 'First', 'card-1')
        state.replaceProjectFiles([], WORKING_FOLDER, [])
        const createdCard = state.addCreatedCardFile(createdFile, WORKING_FOLDER)
        const snapshot = state.snapshot

        state.acknowledgeCreatedCardFiles([{ ...createdFile, sha: 'committed-sha' }])

        expect(state.snapshot).toBe(snapshot)
        expect(state.snapshot?.activeCards[0]).toBe(createdCard)
        expect(createdCard.sha).toBe('committed-sha')
        expect(state.files[0].sha).toBe('committed-sha')
    })

    it('rebuilds the snapshot when project files are replaced', () => {
        const state = createState()
        const file = createFile('design/F-1-first.md', 'First')

        state.replaceProject(project)
        state.replaceProjectFiles([file], WORKING_FOLDER, ['design/F-1-first.md'])

        expect(state.files).toEqual([file])
        expect(state.snapshot?.activeCards.map((card) => card.path)).toEqual(['design/F-1-first.md'])
        expect(state.snapshot?.repositoryFiles).toEqual(['design/F-1-first.md'])
    })

    it('replaces only a changed repository file list', () => {
        const state = createState()
        const file = createFile('design/F-1-first.md', 'First')
        state.replaceProjectFiles([file], WORKING_FOLDER, [file.path])
        const initialSnapshot = state.snapshot
        const initialCards = initialSnapshot?.activeCards

        expect(state.replaceRepositoryFiles([file.path])).toBe(false)
        expect(state.snapshot).toBe(initialSnapshot)

        expect(state.replaceRepositoryFiles(['README.md', file.path])).toBe(true)
        expect(state.snapshot).not.toBe(initialSnapshot)
        expect(state.snapshot?.activeCards).toBe(initialCards)
        expect(state.snapshot?.repositoryFiles).toEqual(['README.md', file.path])
    })

    it('keeps files and snapshot together when committed files merge', () => {
        const state = createState()
        const originalFile = createFile('design/F-1-first.md', 'First')
        const updatedFile = { ...originalFile, content: originalFile.content.replace('Body', 'Updated'), sha: 'updated-sha' }
        const newFile = createFile('design/F-2-second.md', 'Second')

        state.replaceProject(project)
        state.replaceProjectFiles([originalFile], WORKING_FOLDER, [])
        const originalCard = state.snapshot?.activeCards[0]
        state.mergeCommittedFiles([updatedFile, newFile], WORKING_FOLDER)

        expect(state.files.map((file) => file.path)).toEqual(['design/F-1-first.md', 'design/F-2-second.md'])
        expect(state.files[0]).toEqual(updatedFile)
        expect(state.snapshot?.activeCards.map((card) => card.path)).toEqual(['design/F-1-first.md', 'design/F-2-second.md'])
        expect(state.snapshot?.activeCards[0]).toBe(originalCard)
        expect(state.snapshot?.repositoryFiles).toEqual([originalFile.path, newFile.path])
    })

    it('merges a pending serialized write into the cache before acknowledging its card source', () => {
        const state = createState()
        const firstFile = createIdentifiedFile('design/F-1-first.md', 'First', 'card-1')
        const secondFile = createIdentifiedFile('design/F-2-second.md', 'Second', 'card-2')
        state.replaceProjectFiles([firstFile, secondFile], WORKING_FOLDER, [firstFile.path, secondFile.path])
        const firstCard = state.snapshot?.activeCards[0]
        const secondCard = state.snapshot?.activeCards[1]
        if (!firstCard) throw new Error('Expected first card')
        firstCard.header.worktree = 2
        const writtenFile = markdownParsingService.serializeCard(firstCard)

        state.mergeWrittenFiles([writtenFile], WORKING_FOLDER)

        expect(state.files.find(({ path }) => path === firstFile.path)).toEqual(writtenFile)
        expect(state.snapshot?.activeCards[0]).toBe(firstCard)
        expect(state.snapshot?.activeCards[1]).toBe(secondCard)
        expect(firstCard.header.worktree).toBe(2)
        expect(markdownParsingService.hasSourceContent(firstCard, writtenFile.content)).toBe(true)
    })

    it('tracks the latest loaded content after an external replacement', () => {
        const state = createState()
        const originalFile = createFile('design/F-1-first.md', 'First')
        const externalFile = { ...originalFile, content: originalFile.content.replace('Body', 'External') }

        state.replaceProjectFiles([originalFile], WORKING_FOLDER, [originalFile.path])
        state.replaceProjectFiles([externalFile], WORKING_FOLDER, [externalFile.path])

        expect(state.matchesCurrentContent(externalFile.path, externalFile.content)).toBe(true)
        expect(state.matchesCurrentContent(originalFile.path, originalFile.content)).toBe(false)
    })

    it('merges companion writes and removes a deleted file from loaded and repository state', () => {
        const state = createState()
        const firstFile = createFile('design/F-1-first.md', 'First')
        const secondFile = createFile('design/F-2-second.md', 'Second')
        const updatedSecondFile = { ...secondFile, content: secondFile.content.replace('Body', 'Updated'), sha: 'updated-sha' }

        state.replaceProjectFiles([firstFile, secondFile], WORKING_FOLDER, [firstFile.path, secondFile.path])
        const secondCard = state.snapshot?.activeCards[1]
        state.deleteFile(firstFile.path, [updatedSecondFile], WORKING_FOLDER)

        expect(state.files).toEqual([updatedSecondFile])
        expect(state.snapshot?.activeCards.map((card) => card.path)).toEqual([secondFile.path])
        expect(state.snapshot?.activeCards[0]).toBe(secondCard)
        expect(state.snapshot?.repositoryFiles).toEqual([secondFile.path])
    })

    it('drops an old card path returned by a background load after the card was renamed', () => {
        const state = createState()
        const originalFile = createIdentifiedFile('design/F-1-first.md', 'First', 'card-1')
        const renamedPath = 'design/F-1-renamed.md'
        state.replaceProjectFiles([originalFile], WORKING_FOLDER, [originalFile.path])
        state.renameFile(originalFile.path, renamedPath, WORKING_FOLDER)
        const renamedFile = state.files[0]

        state.mergeBackgroundProjectFiles(
            [originalFile, renamedFile],
            WORKING_FOLDER,
            [originalFile.path],
        )

        expect(state.files.map(({ path }) => path)).toEqual([renamedPath])
        expect(state.snapshot?.activeCards.map(({ path }) => path)).toEqual([renamedPath])
        expect(state.snapshot?.repositoryFiles).toEqual([renamedPath])
    })

    it('parses and attaches conversations only for the externally changed card', () => {
        const attachAgentConversations = vi.fn((card: Card) => card)
        const state = new ProjectState(attachAgentConversations, () => undefined)
        const firstFile = createFile('design/F-1-first.md', 'First')
        const secondFile = createFile('design/F-2-second.md', 'Second')
        state.replaceProjectFiles([firstFile, secondFile], WORKING_FOLDER, [firstFile.path, secondFile.path])
        attachAgentConversations.mockClear()
        const previousSecondCard = state.snapshot?.activeCards.find(({ path }) => path === secondFile.path)

        state.updateFiles([{ ...firstFile, content: firstFile.content.replace('Body', 'External') }], [], WORKING_FOLDER)

        expect(attachAgentConversations).toHaveBeenCalledOnce()
        expect(attachAgentConversations.mock.calls[0][0].path).toBe(firstFile.path)
        expect(state.snapshot?.activeCards.find(({ path }) => path === secondFile.path)).toBe(previousSecondCard)
    })

    it('applies moves and folder deletion without rebuilding the loaded project', () => {
        const state = createState()
        const firstFile = createFile('design/F-1-first.md', 'First')
        const secondFile = createFile('design/notes/F-2-second.md', 'Second')
        state.replaceProjectFiles([firstFile, secondFile], WORKING_FOLDER, [firstFile.path, secondFile.path])
        const firstCard = state.snapshot?.activeCards[0]

        state.applyMoves([{ ...firstFile, fromPath: firstFile.path, toPath: 'design/releases/v1/F-1-first.md' }], WORKING_FOLDER)
        state.removeFolder('design/notes', WORKING_FOLDER)

        expect(state.files.map(({ path }) => path)).toEqual(['design/releases/v1/F-1-first.md'])
        expect(state.snapshot?.activeCards).toEqual([])
        expect(state.snapshot?.backgroundCards.map(({ path }) => path)).toEqual(['design/releases/v1/F-1-first.md'])
        expect(state.snapshot?.backgroundCards[0]).toBe(firstCard)
        expect(state.snapshot?.repositoryFiles).toEqual(['design/releases/v1/F-1-first.md'])
    })

    it('reports active card transitions after snapshot changes', () => {
        const activeCardsChanged = vi.fn()
        const state = new ProjectState((cards) => cards, activeCardsChanged)
        const originalFile = createFile('design/F-1-first.md', 'First')
        const updatedFile = { ...originalFile, content: originalFile.content.replace('First', 'Renamed') }
        const newFile = createFile('design/F-2-second.md', 'Second')

        state.replaceProjectFiles([originalFile], WORKING_FOLDER, [])
        state.replaceProjectFiles([updatedFile, newFile], WORKING_FOLDER, [])
        state.resetLoadedProject()

        expect(activeCardsChanged).toHaveBeenCalledTimes(3)
        expect(activeCardsChanged.mock.calls[0][0]).toEqual([])
        expect(activeCardsChanged.mock.calls[0][1].map((card: Card) => card.path)).toEqual(['design/F-1-first.md'])
        expect(activeCardsChanged.mock.calls[1][0][0].header.title).toBe('First')
        expect(activeCardsChanged.mock.calls[1][1].map((card: Card) => card.path)).toEqual([
            'design/F-1-first.md',
            'design/F-2-second.md',
        ])
        expect(activeCardsChanged.mock.calls[2][1]).toEqual([])
    })

    it('detects stale project loads', () => {
        const state = createState()
        state.replaceProject(project)
        const firstProjectToken = state.beginProjectLoad()

        expect(state.isCurrentLoad(project, firstProjectToken)).toBe(true)

        state.beginProjectLoad()

        expect(state.isCurrentLoad(project, firstProjectToken)).toBe(false)
    })

    it('clears expected persistence outcomes when project or branch scope changes', () => {
        const state = createState()
        state.replaceProject(project)
        state.expectedPersistenceOutcomes.registerOperation([
            { content: 'main content', kind: 'present', path: 'design/F-1-first.md' },
        ])

        state.replaceProject({ ...project, branch: 'other' })
        expect(state.expectedPersistenceOutcomes.retainedOutcomeCount).toBe(0)

        state.expectedPersistenceOutcomes.registerOperation([
            { content: 'other project', kind: 'present', path: 'design/F-2-second.md' },
        ])
        state.replaceProject({ branch: 'other', id: 'next-project' })
        expect(state.expectedPersistenceOutcomes.retainedOutcomeCount).toBe(0)
    })
})
