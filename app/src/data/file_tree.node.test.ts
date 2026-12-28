import { describe, expect, it } from 'vitest'
import { buildFileTree, fileLabel, type FileTreeOptions, type TreeNode } from './file_tree'
import type { Card } from './data_types'
import type { ActionDefinition } from './action_types'

function card(path: string, overrides: Partial<Card['header']> = {}): Card {
    return {
        agentConversationErrors: [],
        agentConversations: [],
        content: '',
        header: {
            affects: [],
            after: null,
            agentLogReferences: [],
            changedFiles: [],
            author: null,
            id: 'F-0',
            internalId: null,
            owner: null,
            policy: {},
            references: [],
            status: null,
            title: 'Untitled',
            ...overrides,
        },
        hasFrontmatter:true,
        isActive: false,
        path,
    }
}

function findChild(nodes: TreeNode[], label: string): TreeNode | undefined {
    return nodes.find((node) => node.label === label)
}

function treeOptions(overrides: Partial<FileTreeOptions> = {}): FileTreeOptions {
    return {
        actions: [],
        agentInstructions: [],
        hiddenFolderPaths: ['design/logs'],
        projectFolder: 'design',
        repositoryFiles: [],
        specialFolderPaths: ['design/actions', 'design/active', 'design/history'],
        ...overrides,
    }
}

describe('buildFileTree', () => {
    it('uses loaded action objects and their source metadata in the actions folder', () => {
        const action = {
            builtin: false,
            id: 'review-id',
            label: 'Review code',
            sourcePath: 'design/actions/review.json',
        } as ActionDefinition

        const tree = buildFileTree([], [], 'design/active', treeOptions({ actions: [action] }))
        const actionsFolder = findChild(tree, 'actions')

        expect(actionsFolder?.children).toContainEqual(expect.objectContaining({kind: 'file', label: 'Review code', path: 'design/actions/review.json'}))
    })

    it('groups active cards into a status node per distinct status', () => {
        const active = [
            card('design/active/F-1-a.md', { id: 'F-1', title: 'Alpha', status: 'todo' }),
            card('design/active/F-2-b.md', { id: 'F-2', title: 'Beta', status: 'done' }),
            card('design/active/F-3-c.md', { id: 'F-3', title: 'Gamma', status: 'todo' }),
        ]

        const tree = buildFileTree(active, [], 'design/active', treeOptions())

        const workingFolder = findChild(tree, 'active')
        const todo = findChild(workingFolder?.children ?? [], 'todo')
        const done = findChild(workingFolder?.children ?? [], 'done')
        expect(workingFolder?.kind).toBe('special')
        expect(todo?.kind).toBe('status')
        expect(todo?.status).toBe('todo')
        expect(todo?.directoryPath).toBe('design')
        expect(todo?.children.map((child) => child.label)).toEqual(['F-1 Alpha', 'F-3 Gamma'])
        expect(done?.children.map((child) => child.path)).toEqual(['design/active/F-2-b.md'])
        expect(done?.children[0].directoryPath).toBe('design')
    })

    it('labels a status node with no status as Unassigned', () => {
        const tree = buildFileTree(
            [card('design/active/F-9-x.md', { id: 'F-9', title: 'Nine' })],
            [],
            'design/active',
            treeOptions(),
        )
        const workingFolder = findChild(tree, 'active')

        expect(findChild(workingFolder?.children ?? [], 'Unassigned')).toMatchObject({ kind: 'status', status: '' })
    })

    it('nests background files into regular folders under the project folder', () => {
        const background = [card('design/notes/deep/thoughts.md', { title: 'Untitled' })]

        const tree = buildFileTree([], background, 'design/active', treeOptions())

        const notes = findChild(tree, 'notes')
        expect(notes?.kind).toBe('folder')
        const deep = findChild(notes?.children ?? [], 'deep')
        expect(deep?.kind).toBe('folder')
        expect(deep?.children[0]).toMatchObject({ kind: 'file', label: 'thoughts.md', path: 'design/notes/deep/thoughts.md' })
    })

    it('marks configured top-level folders as special', () => {
        const background = [
            card('design/history/rel1/F-2-old.md', { id: 'F-2', title: 'Old' }),
            card('design/actions/prompt.md', { title: 'Untitled' }),
            card('design/architecture/data.md', { title: 'Untitled' }),
            card('design/notes/plain.md', { title: 'Untitled' }),
        ]

        const tree = buildFileTree([], background, 'design/active', treeOptions())

        expect(findChild(tree, 'history')?.kind).toBe('special')
        expect(findChild(tree, 'actions')?.kind).toBe('special')
        expect(findChild(tree, 'active')?.kind).toBe('special')
        expect(findChild(tree, 'architecture')?.kind).toBe('folder')
        expect(findChild(tree, 'notes')?.kind).toBe('folder')
    })

    it('marks nested configured release and archived folders as special', () => {
        const background = [
            card('design/history/x.md'),
            card('design/records/releases/v1/y.md'),
            card('design/records/archived/z.md'),
        ]

        const tree = buildFileTree([], background, 'design/active', treeOptions({specialFolderPaths: ['design/records/releases', 'design/records/archived']}))
        const records = findChild(tree, 'records')

        expect(findChild(tree, 'history')?.kind).toBe('folder')
        expect(findChild(records?.children ?? [], 'releases')?.kind).toBe('special')
        expect(findChild(records?.children ?? [], 'archived')?.kind).toBe('special')
    })

    it('places status groups before real subfolders inside the working folder', () => {
        const tree = buildFileTree(
            [card('design/active/F-1-a.md', { id: 'F-1', title: 'Alpha', status: 'todo' })],
            [card('design/active/notes/old.md')],
            'design/active',
            treeOptions(),
        )
        const workingFolder = findChild(tree, 'active')

        expect(workingFolder?.children.map((node) => node.kind)).toEqual(['status', 'folder'])
    })

    it('includes folders represented by repository files without Markdown cards', () => {
        const tree = buildFileTree([], [], 'design/active', treeOptions({repositoryFiles: ['app/src/app.tsx', 'design/empty/.gitkeep', 'design/assets/image.png']}))

        expect(findChild(tree, 'empty')).toMatchObject({ directoryPath: 'design/empty', kind: 'folder' })
        expect(findChild(tree, 'assets')).toMatchObject({ directoryPath: 'design/assets', kind: 'folder' })
        expect(findChild(tree, 'app')).toBeUndefined()
    })

    it('excludes logs and descendants from every list-tree source', () => {
        const hiddenAction = {
            builtin: false,
            id: 'hidden',
            label: 'Hidden action',
            sourcePath: 'design/logs/action.json',
        } as ActionDefinition
        const tree = buildFileTree(
            [],
            [card('design/logs/conversation.md'), card('design/notes/visible.md')],
            'design/active',
            treeOptions({
                actions: [hiddenAction],
                repositoryFiles: ['design/logs/history__project__review.json', 'design/history/release.md'],
            }),
        )

        expect(findChild(tree, 'logs')).toBeUndefined()
        expect(findChild(tree, 'notes')).toBeDefined()
        expect(findChild(tree, 'history')?.kind).toBe('special')
    })

    it('excludes root logs when projectFolder is empty', () => {
        const tree = buildFileTree([], [], '', {
            actions: [],
            agentInstructions: [],
            hiddenFolderPaths: ['logs'],
            projectFolder: '',
            repositoryFiles: ['logs/conversation__project__one.json', 'notes/readme.md'],
            specialFolderPaths: ['notes'],
        })

        expect(findChild(tree, 'logs')).toBeUndefined()
        expect(findChild(tree, 'notes')).toBeDefined()
    })

    it('builds one flat structurally read-only instruction folder', () => {
        const agentInstructions = [
            { content: '', path: '.github/copilot-instructions.md', source: 'repository' as const },
            { content: '', path: 'docs/AGENTS.md', source: 'repository' as const },
        ]
        const tree = buildFileTree([], [], 'design/active', treeOptions({ agentInstructions }))
        const instructions = findChild(tree, 'agent instructions')

        expect(instructions).toMatchObject({ kind: 'virtual', structuralReadOnly: true })
        expect(instructions?.children).toEqual([
            expect.objectContaining({ label: '.github/copilot-instructions.md', path: '.github/copilot-instructions.md', structuralReadOnly: true }),
            expect.objectContaining({ label: 'docs/AGENTS.md', path: 'docs/AGENTS.md', structuralReadOnly: true }),
        ])
        expect(instructions?.children.every(({ children }) => children.length === 0)).toBe(true)
    })

    it('keys and labels Claude memory leaves apart from same-name repository files', () => {
        const agentInstructions = [
            { content: '', path: 'CLAUDE.md', source: 'repository' as const },
            { content: '', path: 'CLAUDE.md', source: 'claudeMemory' as const },
        ]
        const tree = buildFileTree([], [], 'design/active', treeOptions({ agentInstructions }))

        expect(findChild(tree, 'agent instructions')?.children).toEqual([
            expect.objectContaining({ id: 'CLAUDE.md', label: 'CLAUDE.md', path: 'CLAUDE.md' }),
            expect.objectContaining({
                id: 'claude-memory:CLAUDE.md',
                label: 'claude memory/CLAUDE.md',
                path: 'claude-memory:CLAUDE.md',
                structuralReadOnly: true,
            }),
        ])
    })
})

describe('fileLabel', () => {
    it('prefers id and title when both are meaningful', () => {
        expect(fileLabel(card('design/F-1-a.md', { id: 'F-1', title: 'Alpha' }))).toBe('F-1 Alpha')
    })

    it('falls back to the file name when the title is untitled', () => {
        expect(fileLabel(card('design/history/notes.md', { id: 'F-0', title: 'Untitled' }))).toBe('notes.md')
    })

    it('uses the title alone when the id is the imported default', () => {
        expect(fileLabel(card('design/architecture/data.md', { id: 'F-0', title: 'Data' }))).toBe('Data')
    })
})
