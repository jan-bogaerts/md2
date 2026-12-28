import { describe, expect, it, vi } from 'vitest'
import type { CardOpenDocument, InstructionOpenDocument, OpenDocument, OpenDocumentSaveReference, OpenFilesService } from '../open_files_service'
import type { ActionService } from '../actions/action_service'
import type { DataPersistenceSnapshot, DataService } from '../data/data_service'
import { ProjectPersistenceService } from './project_persistence_service'
import { ACTION_PERSISTENCE_CHANGED_EVENT } from '../actions/action_service_events'
import { registerMarkdownEditorStage } from './markdown_editor_staging'
import type { MarkdownFile } from '../../data/data_types'
import { JsonDataDocument } from '../json/json_data_document'
import type { AgentInstructionFile, AgentInstructionSource } from '../agent_instructions/agent_instruction_file'

class TestActionService extends EventTarget {
    pendingDrafts = false
    readonly draftStore = {
        flushDrafts: vi.fn(async () => { this.pendingDrafts = false }),
        hasPendingDrafts: () => this.pendingDrafts,
    }
    publishChange() { this.dispatchEvent(new Event(ACTION_PERSISTENCE_CHANGED_EVENT)) }
}

class TestDataService extends EventTarget {
    private readonly persistenceCallbacks: (() => void)[] = []
    private readonly saveReferences: OpenDocumentSaveReference[] = []
    snapshot: DataPersistenceSnapshot = { hasPendingFileCommit: false, hasPendingPush: false, isSaving: false }
    pendingFileCommits: string[] = []
    readonly cards = {
        flushPendingCommits: vi.fn(async () => {
            this.saveReferences.splice(0).forEach(({ acknowledge }) => acknowledge())
            this.persistenceCallbacks.splice(0).forEach((onPersisted) => onPersisted())
            this.snapshot = { ...this.snapshot, hasPendingFileCommit: false }
        }),
        updateCardBody: vi.fn((_path: string, _content: string, saveReference?: OpenDocumentSaveReference) => {
            saveReference?.acknowledge()
        }),
    }
    readonly drainPendingStorageWrites = vi.fn(async () => {
        this.snapshot = { ...this.snapshot, isSaving: false }
    })
    readonly writePendingFiles = vi.fn(async () => undefined)
    readonly scheduleFileCommit = vi.fn((_file: MarkdownFile, _message: string, saveReference?: OpenDocumentSaveReference) => {
        if (saveReference) this.saveReferences.push(saveReference)
        this.snapshot = { ...this.snapshot, hasPendingFileCommit: true }
    })
    readonly scheduleAgentInstructionCommit = vi.fn((_file: AgentInstructionFile, saveReference?: OpenDocumentSaveReference) => {
        if (saveReference) this.saveReferences.push(saveReference)
        this.snapshot = { ...this.snapshot, hasPendingFileCommit: true }
    })
    readonly saveLocalJsonFile = vi.fn(async (_file: MarkdownFile, saveReference: OpenDocumentSaveReference) => {
        this.snapshot = { ...this.snapshot, isSaving: true }
        saveReference.acknowledge()
        this.snapshot = { ...this.snapshot, isSaving: false }
    })
    readonly scheduleDiagramCommit = vi.fn((
        _diagramId: string,
        _sourcePath: string,
        _file: MarkdownFile,
        _message: string,
        onPersisted: () => void,
    ) => {
        this.persistenceCallbacks.push(onPersisted)
        this.snapshot = { ...this.snapshot, hasPendingFileCommit: true }
    })
    getPersistenceSnapshot() { return this.snapshot }
    describePendingFileCommits() { return this.pendingFileCommits }
    publishPersistenceChange() { this.dispatchEvent(new Event('persistenceChanged')) }
}

class TestOpenFilesService extends EventTarget {
    documents: OpenDocument[] = []
    getRegisteredDocuments() { return this.documents }
    publishDocumentChange() { this.dispatchEvent(new Event('documentChanged')) }
}

function initService(
    actionService = new TestActionService(),
    dataService = new TestDataService(),
    openFilesService = new TestOpenFilesService(),
) {
    const service = new ProjectPersistenceService()
    service.init({
        actionService: actionService as unknown as ActionService,
        dataService: dataService as unknown as DataService,
        openFilesService: openFilesService as unknown as OpenFilesService,
    })
    return { actionService, dataService, openFilesService, service }
}

function dirtyCardDocument(): CardOpenDocument {
    const card = { content: 'Draft' }
    let dirty = true
    const document = Object.assign(new EventTarget(), {
        createSaveReference: vi.fn(() => ({ document, acknowledge: () => { dirty = false } })),
        getDraft: () => card, getObject: () => card, kind: 'card' as const,
        path: 'design/card.md', replaceDraft: vi.fn(), updateDraft: vi.fn(),
    }) as unknown as CardOpenDocument
    Object.defineProperty(document, 'dirty', { get: () => dirty })

    return document
}

function dirtyInstructionDocument(path = 'AGENTS.md', source: AgentInstructionSource = 'repository'): InstructionOpenDocument {
    const instruction = { content: 'Saved guidance', path, source }
    let dirty = true
    const document = Object.assign(new EventTarget(), {
        createSaveReference: vi.fn(() => ({ document, acknowledge: () => { dirty = false } })),
        getDraft: () => ({ content: 'Draft guidance' }), getObject: () => instruction, kind: 'instruction' as const,
        path: instruction.path, replaceDraft: vi.fn(), updateDraft: vi.fn(),
    }) as unknown as InstructionOpenDocument
    Object.defineProperty(document, 'dirty', { get: () => dirty })

    return document
}

describe('ProjectPersistenceService', () => {
    it('aggregates dirty documents, batches, action drafts, storage operations, and push state', () => {
        const { actionService, dataService, openFilesService, service } = initService()
        openFilesService.documents = [dirtyCardDocument()]
        dataService.snapshot = { hasPendingFileCommit: true, hasPendingPush: true, isSaving: false }
        actionService.pendingDrafts = true
        openFilesService.publishDocumentChange()

        expect(service.getSnapshot()).toEqual({ hasPendingPush: true, hasPendingSave: true, localSaveState: 'dirty' })

        dataService.snapshot = { ...dataService.snapshot, isSaving: true }
        dataService.publishPersistenceChange()
        expect(service.getSnapshot().localSaveState).toBe('saving')
    })

    it('emits only when public aggregate state changes', () => {
        const { actionService, service } = initService()
        const changed = vi.fn()
        service.addEventListener('changed', changed)

        actionService.publishChange()
        actionService.pendingDrafts = true
        actionService.publishChange()
        actionService.publishChange()

        expect(changed).toHaveBeenCalledOnce()
    })

    it('flushes action drafts, card drafts, then physical batches', async () => {
        const { actionService, dataService, openFilesService, service } = initService()
        const calls: string[] = []
        actionService.pendingDrafts = true
        openFilesService.documents = [dirtyCardDocument()]
        dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: true }
        actionService.draftStore.flushDrafts.mockImplementation(async () => {
            calls.push('actions')
            actionService.pendingDrafts = false
        })
        dataService.cards.updateCardBody.mockImplementation((_path, _content, saveReference) => {
            calls.push('card-draft')
            saveReference?.acknowledge()
        })
        dataService.cards.flushPendingCommits.mockImplementation(async () => {
            calls.push('batch')
            dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: false }
        })

        await service.flushPendingChanges()

        expect(calls).toEqual(['actions', 'card-draft', 'batch'])
    })

    it('prepares staged changes on disk without committing the pending batch', async () => {
        const { actionService, dataService, openFilesService, service } = initService()
        const calls: string[] = []
        actionService.pendingDrafts = true
        openFilesService.documents = [dirtyCardDocument(), dirtyInstructionDocument()]
        actionService.draftStore.flushDrafts.mockImplementation(async () => {
            calls.push('actions')
            actionService.pendingDrafts = false
        })
        dataService.cards.updateCardBody.mockImplementation(() => {
            calls.push('card')
            dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: true }
        })
        dataService.scheduleAgentInstructionCommit.mockImplementation(() => {
            calls.push('instruction')
            dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: true }
        })
        dataService.writePendingFiles.mockImplementation(async () => { calls.push('write') })
        dataService.drainPendingStorageWrites.mockImplementation(async () => { calls.push('drain') })

        await service.prepareForActionExecution()

        expect(calls).toEqual(['actions', 'card', 'instruction', 'write', 'drain'])
        expect(dataService.cards.flushPendingCommits).not.toHaveBeenCalled()
        expect(dataService.getPersistenceSnapshot().hasPendingFileCommit).toBe(true)
        expect(service.getSnapshot()).toEqual({ hasPendingPush: false, hasPendingSave: true, localSaveState: 'dirty' })
    })

    it('prevents action preparation when writing current files fails', async () => {
        const failure = new Error('disk unavailable')
        const { dataService, service } = initService()
        dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: true }
        dataService.writePendingFiles.mockRejectedValue(failure)

        await expect(service.prepareForActionExecution()).rejects.toBe(failure)

        expect(dataService.drainPendingStorageWrites).not.toHaveBeenCalled()
        expect(dataService.cards.flushPendingCommits).not.toHaveBeenCalled()
        expect(dataService.getPersistenceSnapshot().hasPendingFileCommit).toBe(true)
    })

    it('prevents action preparation before writing when editor staging fails', async () => {
        const { dataService, service } = initService()
        const unregister = registerMarkdownEditorStage(() => false)

        await expect(service.prepareForActionExecution()).rejects.toThrow('could not stage')

        expect(dataService.writePendingFiles).not.toHaveBeenCalled()
        unregister()
    })

    it('marks queued diagram copy and index changes dirty and flushes them through shared persistence', async () => {
        const { dataService, service } = initService()
        const onDiagramPersisted = vi.fn()
        const diagramPath = 'design/diagrams/edited-copy.json'
        dataService.scheduleDiagramCommit(
            'diagram-copy',
            diagramPath,
            { content: '{"nodes":[]}', path: diagramPath },
            'Save edited diagram copy',
            onDiagramPersisted,
        )
        dataService.scheduleFileCommit(
            { content: '{"diagrams":{}}', path: 'design/diagrams/diagram-view.json' },
            'Update diagram index',
        )
        dataService.publishPersistenceChange()

        expect(service.getSnapshot()).toEqual({ hasPendingPush: false, hasPendingSave: true, localSaveState: 'dirty' })

        await service.flushPendingChanges()

        expect(dataService.cards.flushPendingCommits).toHaveBeenCalledOnce()
        expect(onDiagramPersisted).toHaveBeenCalledOnce()
        expect(service.getSnapshot()).toEqual({ hasPendingPush: false, hasPendingSave: false, localSaveState: 'saved' })
    })

    it('stages dirty instruction documents with save acknowledgement', async () => {
        const { dataService, openFilesService, service } = initService()
        const document = dirtyInstructionDocument()
        openFilesService.documents = [document]

        await service.flushPendingChanges()

        expect(dataService.scheduleAgentInstructionCommit).toHaveBeenCalledWith(
            { content: 'Draft guidance', path: 'AGENTS.md', source: 'repository' },
            expect.objectContaining({ document }),
        )
        expect(document.dirty).toBe(false)
    })

    it('stages dirty Claude memory documents with their source for local-only persistence', async () => {
        const { dataService, openFilesService, service } = initService()
        const repositoryDocument = dirtyInstructionDocument('CLAUDE.md')
        const memoryDocument = dirtyInstructionDocument('CLAUDE.md', 'claudeMemory')
        openFilesService.documents = [repositoryDocument, memoryDocument]

        await service.prepareForActionExecution()

        expect(dataService.scheduleAgentInstructionCommit).toHaveBeenNthCalledWith(
            2,
            { content: 'Draft guidance', path: 'CLAUDE.md', source: 'claudeMemory' },
            expect.objectContaining({ document: memoryDocument }),
        )
        expect(dataService.writePendingFiles).toHaveBeenCalledOnce()
        expect(dataService.cards.flushPendingCommits).not.toHaveBeenCalled()
    })

    it('stages stable pretty-printed JSON and acknowledges it after persistence', async () => {
        const { dataService, openFilesService, service } = initService()
        const document = new JsonDataDocument('design/data.json', { value: 1 }, false)
        document.setCurrentChild('value', 2)
        openFilesService.documents = [document]

        await service.flushPendingChanges()

        expect(dataService.scheduleFileCommit).toHaveBeenCalledWith(
            { content: '{\n  "value": 2\n}\n', path: 'design/data.json' },
            'Update design/data.json',
            expect.objectContaining({ document }),
        )
        expect(document.dirty).toBe(false)
    })

    it('keeps JSON dirty when its persistence batch fails', async () => {
        const { dataService, openFilesService, service } = initService()
        const document = new JsonDataDocument('design/data.json', { value: 1 }, false)
        document.setCurrentChild('value', 2)
        openFilesService.documents = [document]
        dataService.cards.flushPendingCommits.mockRejectedValueOnce(new Error('disk full'))

        await expect(service.flushPendingChanges()).rejects.toThrow('disk full')

        expect(document.dirty).toBe(true)
    })

    it('saves an outside-repository JSON through tracked local persistence', async () => {
        const { dataService, openFilesService, service } = initService()
        const document = new JsonDataDocument('C:/shared/data.json', { value: 1 }, false, 'local')
        document.setCurrentChild('value', 2)
        openFilesService.documents = [document]

        await service.flushPendingChanges()

        expect(dataService.saveLocalJsonFile).toHaveBeenCalledWith(
            { content: '{\n  "value": 2\n}\n', path: 'C:/shared/data.json' },
            expect.objectContaining({ document }),
        )
        expect(dataService.scheduleFileCommit).not.toHaveBeenCalled()
        expect(dataService.drainPendingStorageWrites).toHaveBeenCalledOnce()
        expect(document.dirty).toBe(false)
    })

    it('reconciles live dependencies after a flush without relying on dependency events', async () => {
        const { actionService, dataService, openFilesService, service } = initService()
        actionService.pendingDrafts = true
        openFilesService.documents = [dirtyCardDocument()]
        dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: true }
        actionService.publishChange()

        expect(service.getSnapshot().localSaveState).toBe('dirty')

        await service.flushPendingChanges()

        expect(service.getSnapshot()).toEqual({ hasPendingPush: false, hasPendingSave: false, localSaveState: 'saved' })
    })

    it('rejects once with the unresolved blockers when a flush cannot become clean', async () => {
        const { openFilesService, service } = initService()
        const document = dirtyCardDocument()
        document.createSaveReference = vi.fn(() => ({ document, acknowledge: vi.fn() }))
        openFilesService.documents = [document]
        openFilesService.publishDocumentChange()

        await expect(service.flushPendingChanges()).rejects.toThrow(
            'Pending changes remain after flush: card document design/card.md',
        )
    })

    it('names the queued changes that remain in the commit batch after a flush', async () => {
        const { dataService, service } = initService()
        dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: true }
        dataService.cards.flushPendingCommits.mockImplementation(async () => {
            dataService.pendingFileCommits = ['card design/card.md (Update design/card.md)']
        })

        await expect(service.flushPendingChanges()).rejects.toThrow(
            'Pending changes remain after flush: file commit batch: card design/card.md (Update design/card.md)',
        )
    })

    it('commits changes queued while an earlier commit pass is active', async () => {
        const { dataService, service } = initService()
        dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: true }
        dataService.cards.flushPendingCommits.mockImplementationOnce(async () => {
            dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: true }
        })

        await service.flushPendingChanges()

        expect(dataService.cards.flushPendingCommits).toHaveBeenCalledTimes(2)
        expect(service.getSnapshot().hasPendingSave).toBe(false)
    })

    it('stages action drafts created while a commit pass is active', async () => {
        const { actionService, dataService, service } = initService()
        dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: true }
        dataService.cards.flushPendingCommits.mockImplementationOnce(async () => {
            actionService.pendingDrafts = true
            dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: false }
        })
        actionService.draftStore.flushDrafts.mockImplementationOnce(async () => {
            actionService.pendingDrafts = false
            dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: true }
        })

        await service.flushPendingChanges()

        expect(actionService.draftStore.flushDrafts).toHaveBeenCalledOnce()
        expect(dataService.cards.flushPendingCommits).toHaveBeenCalledTimes(2)
    })

    it('drains storage writes before reporting success', async () => {
        const { dataService, service } = initService()
        dataService.snapshot = { ...dataService.snapshot, isSaving: true }

        await service.flushPendingChanges()

        expect(dataService.drainPendingStorageWrites).toHaveBeenCalledOnce()
        expect(service.getSnapshot().hasPendingSave).toBe(false)
    })

    it('keeps dirty state when action validation blocks flush', async () => {
        const failure = new Error('invalid draft')
        const { actionService, dataService, service } = initService()
        actionService.pendingDrafts = true
        actionService.draftStore.flushDrafts.mockRejectedValue(failure)
        actionService.publishChange()

        await expect(service.flushPendingChanges()).rejects.toBe(failure)
        expect(service.getSnapshot().hasPendingSave).toBe(true)
        expect(dataService.cards.flushPendingCommits).not.toHaveBeenCalled()
    })

    it('aborts before drafts when a mounted editor cannot stage its buffer', async () => {
        const { actionService, service } = initService()
        actionService.pendingDrafts = true
        const unregister = registerMarkdownEditorStage(() => false)

        await expect(service.flushPendingChanges()).rejects.toThrow('could not stage')
        expect(actionService.draftStore.flushDrafts).not.toHaveBeenCalled()
        unregister()
    })

    it('keeps pending state when physical persistence fails', async () => {
        const failure = new Error('commit failed')
        const { dataService, service } = initService()
        dataService.snapshot = { ...dataService.snapshot, hasPendingFileCommit: true }
        dataService.cards.flushPendingCommits.mockRejectedValue(failure)
        dataService.publishPersistenceChange()

        await expect(service.flushPendingChanges()).rejects.toBe(failure)
        expect(service.getSnapshot().hasPendingSave).toBe(true)
    })

    it('keeps an instruction draft dirty when its physical save fails', async () => {
        const failure = new Error('instruction commit failed')
        const { dataService, openFilesService, service } = initService()
        const document = dirtyInstructionDocument()
        openFilesService.documents = [document]
        openFilesService.publishDocumentChange()
        dataService.cards.flushPendingCommits.mockRejectedValue(failure)

        await expect(service.flushPendingChanges()).rejects.toBe(failure)

        expect(document.dirty).toBe(true)
        expect(service.getSnapshot().hasPendingSave).toBe(true)
    })
})
