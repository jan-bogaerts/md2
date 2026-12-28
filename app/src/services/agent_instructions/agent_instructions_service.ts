import type { ProjectReference, StorageService } from '../../data/data_types'
import { dialogService } from '../dialog_service'
import { register } from '../service_injector'
import {
    agentInstructionDocumentKey,
    claudeMemoryLabel,
    type AgentInstructionFile,
} from './agent_instruction_file'
import { findAgentInstructionPaths } from './agent_instruction_paths'

export const AGENT_INSTRUCTION_FILES_CHANGED_EVENT = 'filesChanged'

export interface AgentInstructionLoadError {
    message: string
    path: string | null
}

export interface AgentInstructionsSnapshot {
    errors: readonly AgentInstructionLoadError[]
    files: readonly AgentInstructionFile[]
    projectKey: string | null
}

export interface AgentInstructionFileChangedDetail {
    file: AgentInstructionFile
    previousFile: AgentInstructionFile
}

interface LoadedInstructions {
    errors: AgentInstructionLoadError[]
    files: AgentInstructionFile[]
}

const EMPTY_SNAPSHOT: AgentInstructionsSnapshot = { errors: [], files: [], projectKey: null }
const NO_INSTRUCTIONS: LoadedInstructions = { errors: [], files: [] }
const LOAD_WARNING_TITLE = 'Project loaded with errors'
const SOURCE_ORDER = { claudeMemory: 1, repository: 0 }

function projectKey(project: ProjectReference) {
    return `${project.id}:${project.branch}`
}

function errorMessage(error: unknown) {
    return error instanceof Error && error.message.length > 0 ? error.message : 'Unknown error'
}

/** Scoped event name of one instruction document key. */
export function agentInstructionFileEvent(key: string) {
    return `file:${key.toLowerCase()}`
}

function compareInstructionFiles(left: AgentInstructionFile, right: AgentInstructionFile) {
    return SOURCE_ORDER[left.source] - SOURCE_ORDER[right.source] || left.path.localeCompare(right.path)
}

function loadWarningMessage(error: AgentInstructionLoadError) {
    if (error.path === null) return `Claude memory could not be listed and was skipped. ${error.message}`

    return `Agent instruction ${error.path} could not be loaded and was skipped. ${error.message}`
}

async function loadRepositoryInstructions(project: ProjectReference, paths: string[], storage: StorageService) {
    const results = await Promise.all(paths.map(async (path) => {
        try {
            const loadedFile = await storage.loadTextFile?.(project, path)
            if (!loadedFile) throw new Error(`No content returned for ${path}`)
            const file: AgentInstructionFile = { content: loadedFile.content, path, source: 'repository' }

            return { file, error: null }
        } catch (error) {
            const loadError = { message: errorMessage(error), path }

            return { error: loadError, file: null }
        }
    }))

    return {
        errors: results.flatMap(({ error }) => error ? [error] : []),
        files: results.flatMap(({ file }) => file ? [file] : []),
    }
}

/** Loads Claude memory files after repository instructions; storage without memory support adds nothing. */
async function loadClaudeMemoryInstructions(project: ProjectReference, storage: StorageService): Promise<LoadedInstructions> {
    const { listClaudeMemoryFiles, loadClaudeMemoryFile } = storage
    if (!listClaudeMemoryFiles || !loadClaudeMemoryFile) return NO_INSTRUCTIONS

    let names: string[] = []
    try {
        names = await listClaudeMemoryFiles.call(storage, project)
    } catch (error) {
        return { errors: [{ message: errorMessage(error), path: null }], files: [] }
    }
    const results = await Promise.all(names.map(async (name) => {
        try {
            const { content } = await loadClaudeMemoryFile.call(storage, project, name)
            const file: AgentInstructionFile = { content, path: name, source: 'claudeMemory' }

            return { error: null, file }
        } catch (error) {
            return { error: { message: errorMessage(error), path: claudeMemoryLabel(name) }, file: null }
        }
    }))

    return {
        errors: results.flatMap(({ error }) => error ? [error] : []),
        files: results.flatMap(({ file }) => file ? [file] : []),
    }
}

/** Owns loaded agent-instruction content independently from card state. */
export class AgentInstructionsService extends EventTarget {
    private readonly memoryBaselines = new Map<string, { content: string }>()

    /** Queued edits share the last disk revision, including saves completed while typing. */
    memoryBaseline(name: string) {
        const baseline = this.memoryBaselines.get(name.toLowerCase())
        if (!baseline) throw new Error(`Missing saved Claude memory: ${name}`)

        return baseline
    }

    private loadRevision = 0
    private snapshot = EMPTY_SNAPSHOT

    constructor() {
        super()
        register('agentInstructionsService', this)
    }

    getSnapshot() {
        return this.snapshot
    }

    /** Finds a file by document key: a repository path or `claude-memory:<name>`. */
    getFile(key: string) {
        const lowerKey = key.toLowerCase()

        return this.snapshot.files.find((file) => agentInstructionDocumentKey(file).toLowerCase() === lowerKey) ?? null
    }

    hasFile(key: string) {
        return this.getFile(key) !== null
    }

    getClaudeMemoryFiles() {
        return this.snapshot.files.filter(({ source }) => source === 'claudeMemory')
    }

    setProject(project: ProjectReference) {
        const nextProjectKey = projectKey(project)
        if (this.snapshot.projectKey === nextProjectKey) return

        this.loadRevision += 1
        this.setSnapshot({ errors: [], files: [], projectKey: nextProjectKey })
    }

    clear() {
        this.loadRevision += 1
        if (this.snapshot === EMPTY_SNAPSHOT) return

        this.setSnapshot(EMPTY_SNAPSHOT)
    }

    async load(project: ProjectReference, repositoryPaths: readonly string[], storage: StorageService) {
        const nextProjectKey = projectKey(project)
        this.setProject(project)
        const loadRevision = this.loadRevision + 1
        this.loadRevision = loadRevision

        if (!storage.loadTextFile) {
            const error = { message: 'Storage does not support text-file loading', path: null }
            if (this.isCurrentLoad(nextProjectKey, loadRevision)) this.publishLoadResult(nextProjectKey, [], [error])
            dialogService.warning(`Agent instructions could not be loaded. ${error.message}`, { title: LOAD_WARNING_TITLE })
            return
        }

        const paths = findAgentInstructionPaths(repositoryPaths)
        const repositoryInstructions = await loadRepositoryInstructions(project, paths, storage)
        const memoryInstructions = await loadClaudeMemoryInstructions(project, storage)
        if (!this.isCurrentLoad(nextProjectKey, loadRevision)) return

        const files = [...repositoryInstructions.files, ...memoryInstructions.files]
        const errors = [...repositoryInstructions.errors, ...memoryInstructions.errors]
        for (const error of errors) dialogService.warning(loadWarningMessage(error), { title: LOAD_WARNING_TITLE })
        this.publishLoadResult(nextProjectKey, files, errors)
    }

    updateContent(key: string, content: string, beforeNotify?: (file: AgentInstructionFile) => void) {
        const previousFile = this.getFile(key)
        if (!previousFile) throw new Error(`Cannot update unknown agent instruction: ${key}`)
        if (previousFile.content === content) return previousFile

        const file = { ...previousFile, content }
        const files = this.snapshot.files.map((candidate) => candidate === previousFile ? file : candidate)
        this.snapshot = { ...this.snapshot, files }
        beforeNotify?.(file)
        const detail: AgentInstructionFileChangedDetail = { file, previousFile }
        this.dispatchEvent(new CustomEvent(agentInstructionFileEvent(agentInstructionDocumentKey(file)), { detail }))

        return file
    }

    /** Adds a file discovered after loading, keeping repository files first and each source sorted. */
    add(file: AgentInstructionFile) {
        if (this.hasFile(agentInstructionDocumentKey(file))) throw new Error(`Agent instruction already loaded: ${file.path}`)

        if (file.source === 'claudeMemory') this.memoryBaselines.set(file.path.toLowerCase(), { content: file.content })
        const files = [...this.snapshot.files, file].sort(compareInstructionFiles)
        this.setSnapshot({ ...this.snapshot, files })
    }

    remove(key: string) {
        const file = this.getFile(key)
        if (!file) return

        if (file.source === 'claudeMemory') this.memoryBaselines.delete(file.path.toLowerCase())
        const files = this.snapshot.files.filter((candidate) => candidate !== file)
        this.snapshot = { ...this.snapshot, files }
        this.dispatchEvent(new CustomEvent(AGENT_INSTRUCTION_FILES_CHANGED_EVENT, { detail: { file } }))
    }

    private isCurrentLoad(expectedProjectKey: string, loadRevision: number) {
        return this.snapshot.projectKey === expectedProjectKey && this.loadRevision === loadRevision
    }

    private publishLoadResult(projectKeyValue: string, files: AgentInstructionFile[], errors: AgentInstructionLoadError[]) {
        this.memoryBaselines.clear()
        for (const { source, path, content } of files) {
            if (source === 'claudeMemory') this.memoryBaselines.set(path.toLowerCase(), { content })
        }
        files.sort(compareInstructionFiles)
        this.setSnapshot({ errors, files, projectKey: projectKeyValue })
    }

    private setSnapshot(snapshot: AgentInstructionsSnapshot) {
        if (this.snapshot === snapshot) return

        if (snapshot.projectKey !== this.snapshot.projectKey) this.memoryBaselines.clear()
        this.snapshot = snapshot
        this.dispatchEvent(new CustomEvent<AgentInstructionsSnapshot>(AGENT_INSTRUCTION_FILES_CHANGED_EVENT, { detail: snapshot }))
    }
}

export const agentInstructionsService = new AgentInstructionsService()
