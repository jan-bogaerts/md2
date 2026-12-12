import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MarkdownFile, ProjectWatchEvent } from '../../data/data_types'
import { configService } from '../config/config_service'
import { createDataService, createStorage, files } from '../test_support/data_service_test_support'
import { openFilesService } from '../open_files_service'
import { cardStatusResolutionService } from './card_status_resolution_service'

const MARKDOWN_RELOAD_WAIT_MS = 100
const DRAFT_CARD: MarkdownFile = {
    content: '---\nid: F-9\ninternalId: draft-card\ntitle: Draft\nstatus: draft\n---\n\n# Draft',
    path: 'design/F-9-draft.md',
}

async function openWatchedProject(loadedFiles: MarkdownFile[]) {
    configService.init()
    const watcher: { change: (event: ProjectWatchEvent) => void } = {
        change: () => {
            throw new Error('Watcher not registered')
        },
    }
    const storage = createStorage({
        loadFile: vi.fn(async (_project, path) => {
            const file = loadedFiles.find((candidate) => candidate.path === path)
            if (!file) throw new Error(`Unexpected load: ${path}`)

            return file
        }),
        watchProject: vi.fn((_project, onChange) => {
            watcher.change = onChange

            return vi.fn()
        }),
    })
    const service = createDataService()
    service.init({ storage })
    await service.projectLoading.openProject({ branch: 'main', id: 'project' })

    return { service, watcher }
}

describe('ProjectLoading card status detection', () => {
    afterEach(() => {
        for (const document of openFilesService.getRegisteredDocuments()) openFilesService.discardDocument(document)
        vi.restoreAllMocks()
        vi.useRealTimers()
        configService.clear()
    })

    it('does not hand existing cards to the status resolution queue when opening a project', async () => {
        vi.useFakeTimers()
        const enqueue = vi.spyOn(cardStatusResolutionService, 'enqueueDetectedCards')

        await openWatchedProject([])
        await vi.advanceTimersByTimeAsync(MARKDOWN_RELOAD_WAIT_MS)

        expect(enqueue).not.toHaveBeenCalled()
    })

    it('hands a newly detected active card to the status resolution queue', async () => {
        vi.useFakeTimers()
        const enqueue = vi.spyOn(cardStatusResolutionService, 'enqueueDetectedCards')
        const { watcher } = await openWatchedProject([DRAFT_CARD])

        watcher.change({ changeKind: 'added', path: DRAFT_CARD.path })
        await vi.advanceTimersByTimeAsync(MARKDOWN_RELOAD_WAIT_MS)

        expect(enqueue).toHaveBeenCalledOnce()
        const [detectedCards] = enqueue.mock.calls[0]
        expect(detectedCards.map(({ header }) => header.internalId)).toEqual(['draft-card'])
    })

    it('does not hand a changed existing card to the status resolution queue', async () => {
        vi.useFakeTimers()
        const enqueue = vi.spyOn(cardStatusResolutionService, 'enqueueDetectedCards')
        const changedRoot = { ...files[0], content: files[0].content.replace('status: active', 'status: draft') }
        const { watcher } = await openWatchedProject([changedRoot])

        watcher.change({ changeKind: 'changed', path: changedRoot.path })
        await vi.advanceTimersByTimeAsync(MARKDOWN_RELOAD_WAIT_MS)

        expect(enqueue).not.toHaveBeenCalled()
    })
})
