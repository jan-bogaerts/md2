import { describe, expect, it, vi } from 'vitest'
import type { CommitRequest, ProjectConfig, StorageService } from '../../data/data_types'
import {
    createAgentTokenUsageSummary,
    legacySummaryUsage,
    serializeAgentTokenUsageSummary,
} from '../../../../shared/agent_token_usage_summary.mjs'
import { ProjectAgentTokenUsageService } from './project_agent_token_usage_service'
import { DEFAULT_PROJECT_CONFIG } from '../../data/data_types'

const project = { branch: 'main', id: 'project' }
const config: ProjectConfig = {
    ...DEFAULT_PROJECT_CONFIG,
    archivedFolder: 'design/archived',
    projectFolder: 'design',
    pushMode: 'manual',
    releasesFolder: 'design/history',
    workingFolder: 'design/active',
}

function deferred<T>() {
    let resolvePromise: (value: T) => void = () => undefined
    const promise = new Promise<T>((resolve) => {
        resolvePromise = resolve
    })

    return { promise, resolve: resolvePromise }
}

function summary(totalTokens = 0) {
    return serializeAgentTokenUsageSummary(createAgentTokenUsageSummary(legacySummaryUsage(totalTokens)))
}

function storage(files: Record<string, string>) {
    const commit = vi.fn(async (request: CommitRequest) => {
        request.files.forEach((file) => {
            files[file.path] = file.content
        })

        return []
    })
    const value = {
        commit,
        listRepositoryFiles: vi.fn(async () => Object.keys(files)),
        loadTextFile: vi.fn(async (_project, path: string) => {
            const content = files[path]
            if (content === undefined) throw new Error(`Missing ${path}`)

            return { content, path }
        }),
        push: vi.fn(),
    } as unknown as StorageService

    return { commit, storage: value }
}

describe('ProjectAgentTokenUsageService', () => {
    it('creates an empty summary once without reading historical activity', async () => {
        const harness = storage({ 'design/activity/card__active.json': '{}' })
        const service = new ProjectAgentTokenUsageService()
        await service.load(project, config, harness.storage, vi.fn())

        expect(harness.storage.loadTextFile).not.toHaveBeenCalled()
        await service.refresh()
        expect(harness.commit).toHaveBeenCalledOnce()
        expect(service.getSnapshot()).toEqual(createAgentTokenUsageSummary())
    })

    it('recreates a missing local-only summary without a Git commit', async () => {
        const harness = storage({})
        harness.storage.writeFiles = vi.fn()
        vi.mocked(harness.storage.loadTextFile!).mockRejectedValueOnce(new Error('ENOENT: no such file'))
        const service = new ProjectAgentTokenUsageService()

        await service.load(project, { ...config, includeProjectFolderInGit: false }, harness.storage, vi.fn())

        expect(harness.storage.writeFiles).toHaveBeenCalledOnce()
        expect(harness.commit).not.toHaveBeenCalled()
        expect(service.getSnapshot()).toEqual(createAgentTokenUsageSummary())
    })

    it('preserves local-only usage even when Git omits the file', async () => {
        const harness = storage({ 'design/agent_token_usage.json': summary(25) })
        vi.mocked(harness.storage.listRepositoryFiles).mockResolvedValue([])
        const service = new ProjectAgentTokenUsageService()

        await service.load(project, { ...config, includeProjectFolderInGit: false }, harness.storage, vi.fn())

        expect(service.getSnapshot()?.projectUsage.totalTokens).toBe(25)
        expect(harness.commit).not.toHaveBeenCalled()
    })

    it('reports and preserves a malformed existing summary', async () => {
        const malformed = '{"schemaVersion":1,"projectUsage":{}}'
        const harness = storage({ 'design/agent_token_usage.json': malformed })
        const service = new ProjectAgentTokenUsageService()
        const reportFailure = vi.fn()

        await expect(service.load(project, config, harness.storage, reportFailure))
            .rejects.toThrow('Malformed agent token usage summary')
        expect(harness.commit).not.toHaveBeenCalled()
        expect(reportFailure).not.toHaveBeenCalled()
    })

    it('loads a valid stored summary without scanning activity or writing', async () => {
        const content = serializeAgentTokenUsageSummary(createAgentTokenUsageSummary())
        const harness = storage({ 'design/agent_token_usage.json': content })
        const service = new ProjectAgentTokenUsageService()
        const reportFailure = vi.fn()

        await service.load(project, config, harness.storage, reportFailure)

        expect(service.getSnapshot()?.projectUsage.totalTokens).toBe(0)
        expect(harness.storage.listRepositoryFiles).toHaveBeenCalledOnce()
        expect(harness.storage.loadTextFile).toHaveBeenCalledWith(project, 'design/agent_token_usage.json')
        expect(harness.commit).not.toHaveBeenCalled()
        expect(reportFailure).not.toHaveBeenCalled()
    })

    it('preserves an unreadable existing summary without overwriting it', async () => {
        const failure = new Error('Summary read failed')
        const harness = storage({ 'design/agent_token_usage.json': summary() })
        harness.storage.loadTextFile = vi.fn(async () => {
            throw failure
        })
        const service = new ProjectAgentTokenUsageService()
        const reportFailure = vi.fn()

        await expect(service.load(project, config, harness.storage, reportFailure)).rejects.toBe(failure)

        expect(harness.commit).not.toHaveBeenCalled()
        expect(reportFailure).not.toHaveBeenCalled()
    })

    it('reloads an added or changed stored summary without writing', async () => {
        const files = { 'design/agent_token_usage.json': summary(10) }
        const harness = storage(files)
        const service = new ProjectAgentTokenUsageService()
        const reportFailure = vi.fn()
        await service.load(project, config, harness.storage, reportFailure)
        files['design/agent_token_usage.json'] = summary(20)

        service.handleRepositoryChange({ changeKind: 'changed', path: 'design/agent_token_usage.json' })

        await vi.waitFor(() => expect(service.getSnapshot()?.projectUsage.totalTokens).toBe(20))
        expect(harness.commit).not.toHaveBeenCalled()
        expect(reportFailure).not.toHaveBeenCalled()
    })

    it('creates an empty summary when a listed summary disappears before reading', async () => {
        const files = { 'design/agent_token_usage.json': summary(10) }
        const harness = storage(files)
        const service = new ProjectAgentTokenUsageService()
        const reportFailure = vi.fn()
        await service.load(project, config, harness.storage, reportFailure)
        const listRepositoryFiles = vi.mocked(harness.storage.listRepositoryFiles)
        listRepositoryFiles.mockResolvedValueOnce(['design/agent_token_usage.json'])
        listRepositoryFiles.mockResolvedValueOnce([])
        vi.mocked(harness.storage.loadTextFile!).mockRejectedValueOnce(
            new Error("ENOENT: no such file or directory, open 'design/agent_token_usage.json'"),
        )

        service.handleRepositoryChange({ changeKind: 'changed', path: 'design/agent_token_usage.json' })

        await vi.waitFor(() => expect(harness.commit).toHaveBeenCalledOnce())
        expect(service.getSnapshot()?.projectUsage.totalTokens).toBe(0)
        expect(reportFailure).not.toHaveBeenCalled()
    })

    it('rebuilds a removed summary once when removal events overlap', async () => {
        const files: Record<string, string> = {
            'design/activity/card__active.json': '{}',
            'design/agent_token_usage.json': summary(5),
        }
        const harness = storage(files)
        const service = new ProjectAgentTokenUsageService()
        const reportFailure = vi.fn()
        await service.load(project, config, harness.storage, reportFailure)
        delete files['design/agent_token_usage.json']
        vi.mocked(harness.storage.loadTextFile!).mockClear()

        service.handleRepositoryChange({ changeKind: 'removed', path: 'design/agent_token_usage.json' })
        service.handleRepositoryChange({ changeKind: 'removed', path: 'design/agent_token_usage.json' })

        await vi.waitFor(() => expect(harness.commit).toHaveBeenCalledOnce())
        expect(service.getSnapshot()?.projectUsage.totalTokens).toBe(0)
        expect(harness.storage.loadTextFile).not.toHaveBeenCalledWith(project, 'design/agent_token_usage.json')
        expect(reportFailure).not.toHaveBeenCalled()
    })

    it('keeps the last valid summary and reports one malformed background refresh', async () => {
        const files = { 'design/agent_token_usage.json': summary(10) }
        const harness = storage(files)
        const service = new ProjectAgentTokenUsageService()
        const reportFailure = vi.fn()
        await service.load(project, config, harness.storage, reportFailure)
        files['design/agent_token_usage.json'] = '{broken'

        service.handleRepositoryChange({ changeKind: 'changed', path: 'design/agent_token_usage.json' })
        service.handleRepositoryChange({ changeKind: 'changed', path: 'design/agent_token_usage.json' })

        await vi.waitFor(() => expect(reportFailure).toHaveBeenCalledOnce())
        expect(service.getSnapshot()?.projectUsage.totalTokens).toBe(10)
        expect(harness.commit).not.toHaveBeenCalled()
    })

    it('does not create a summary for a superseded branch', async () => {
        const listing = deferred<string[]>()
        const firstHarness = storage({})
        vi.mocked(firstHarness.storage.listRepositoryFiles).mockReturnValue(listing.promise)
        const secondHarness = storage({ 'design/agent_token_usage.json': summary(25) })
        const service = new ProjectAgentTokenUsageService()
        const reportFailure = vi.fn()
        const firstLoad = service.load(project, config, firstHarness.storage, reportFailure)
        await vi.waitFor(() => expect(firstHarness.storage.listRepositoryFiles).toHaveBeenCalledOnce())

        const secondLoad = service.load({ ...project, branch: 'other' }, config, secondHarness.storage, reportFailure)
        listing.resolve([])
        await Promise.all([firstLoad, secondLoad])

        expect(firstHarness.commit).not.toHaveBeenCalled()
        expect(service.getSnapshot()?.projectUsage.totalTokens).toBe(25)
        expect(reportFailure).not.toHaveBeenCalled()
    })
})
