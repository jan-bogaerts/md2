import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { DataService } from '../../services/data/data_service'
import { REPOSITORY_FILES_CHANGED_EVENT } from '../../services/data/data_service'
import { useRepositoryFiles } from './use_repository_files'

class TestRepositoryFilesService extends EventTarget {
    private repositoryFiles: string[] = []

    getRepositoryFiles() {
        return this.repositoryFiles
    }

    setRepositoryFiles(repositoryFiles: string[]) {
        this.repositoryFiles = repositoryFiles
        this.dispatchEvent(new Event(REPOSITORY_FILES_CHANGED_EVENT))
    }

    publishBroadChange() {
        this.dispatchEvent(new Event('changed'))
    }
}

describe('useRepositoryFiles', () => {
    afterEach(cleanup)

    it('returns service-owned array and updates only for repository-file events', () => {
        const service = new TestRepositoryFilesService()
        let renderCount = 0
        const { result } = renderHook(() => {
            renderCount += 1

            return useRepositoryFiles(service as unknown as DataService)
        })
        const repositoryFiles = ['app/src/app.tsx']

        act(() => service.publishBroadChange())
        expect(renderCount).toBe(1)

        act(() => service.setRepositoryFiles(repositoryFiles))
        expect(result.current).toBe(repositoryFiles)
        expect(renderCount).toBe(2)
    })
})
