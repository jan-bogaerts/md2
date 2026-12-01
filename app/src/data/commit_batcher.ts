import { AUTO_COMMIT_DELAY_MS, type CommitRequest, type MarkdownFile, type MoveFile, type WriteFilesRequest } from './data_types'

import { markdownParsingService } from '../services/data/markdown_parsing_service'
import type { OpenDocumentSaveReference } from '../services/open_files_service'
import type { Card } from './data_types'
import { normalizePath } from '../../../shared/path_utils.mjs'

type DelayId = number

interface CommitBatcherOperations {
    commitFiles(request: CommitRequest): Promise<unknown>
    isLocalOnlyPath(path: string): boolean
    pushCommittedFiles(request: CommitRequest): Promise<unknown>
    requireCardByInternalId(internalId: string): Card
    writeFiles(request: WriteFilesRequest): Promise<unknown>
}

export const COMMIT_BATCHER_FLUSH_FAILED_EVENT = 'flushFailed'
export const COMMIT_BATCHER_PENDING_CHANGED_EVENT = 'pendingChanged'

interface CommitChangeBase {
    onPersisted?: () => void
    saveReference?: OpenDocumentSaveReference
}

export interface CommitFileChange extends MarkdownFile, CommitChangeBase {
    kind: 'file'
}

export interface CommitCardChange extends CommitChangeBase {
    cardInternalId: string
    kind: 'card'
    path: string
    targetPath?: string
}

export interface CommitActionChange extends MarkdownFile, CommitChangeBase {
    actionId: string
    kind: 'action'
    onPathCommitted?: (fromPath: string, toPath: string) => void
    sourcePath: string
}

export interface CommitDiagramChange extends MarkdownFile, CommitChangeBase {
    diagramId: string
    kind: 'diagram'
    sourcePath: string
}

/** Repository path committed as it exists on disk at flush time; the renderer writes no content. */
export interface CommitPathChange extends CommitChangeBase {
    kind: 'path'
    path: string
}

export type CommitChange = CommitActionChange | CommitCardChange | CommitDiagramChange | CommitFileChange | CommitPathChange
type ContentChange = Exclude<CommitChange, CommitPathChange>

interface PendingChange {
    change: CommitChange
    messages: string[]
    onPathCommitted?: (fromPath: string, toPath: string) => void
}

interface SerializedChange {
    card: Card | null
    file: MarkdownFile
    sourcePath: string
}

function changeKey(change: CommitChange) {
    if (change.kind === 'card') return `card:${change.cardInternalId}`
    if (change.kind === 'action') return `action:${change.actionId}`
    if (change.kind === 'diagram') return `diagram:${change.diagramId}`
    if (change.kind === 'path') return `path:${change.path}`

    return `file:${change.path}`
}

function changeSourcePath(change: CommitChange) {
    if (change.kind === 'action' || change.kind === 'diagram') return change.sourcePath

    return change.path
}

function changeTargetPath(change: CommitChange) {
    return change.kind === 'card' ? change.targetPath ?? change.path : change.path
}

function serializeChange(change: ContentChange, cardOperations: CommitBatcherOperations): SerializedChange {
    const sourcePath = changeSourcePath(change)
    if (change.kind !== 'card') {
        const file = {
            content: change.content,
            ...(change.encoding ? { encoding: change.encoding } : {}),
            path: change.path,
            ...(change.sha ? { sha: change.sha } : {}),
        }

        return { card: null, file, sourcePath }
    }

    const card = cardOperations.requireCardByInternalId(change.cardInternalId)
    const file = { ...markdownParsingService.serializeCard(card), path: changeTargetPath(change) }

    return { card, file, sourcePath }
}

function rebaseChangeSource(change: CommitChange, sourcePath: string): CommitChange {
    if (change.kind === 'action' || change.kind === 'diagram') return { ...change, sourcePath }
    if (change.kind === 'card') return { ...change, path: sourcePath }

    return change
}

/** Rejects ambiguous storage order before any batch writes begin. */
function requireUniqueTargetPaths(serializedChanges: Map<string, SerializedChange>) {
    const targetPaths = new Set<string>()
    for (const { file } of serializedChanges.values()) {
        const targetPath = normalizePath(file.path)
        if (targetPaths.has(targetPath)) throw new Error(`Duplicate persistence target path: ${targetPath}`)
        targetPaths.add(targetPath)
    }
}

/** Serializes a batch and splits it into in-place files and moves for one storage request. */
function buildBatchRequest(branch: string, batch: Map<string, PendingChange>, cardOperations: CommitBatcherOperations) {
    const serializedChanges = new Map<string, SerializedChange>()
    const paths: string[] = []
    for (const [key, { change }] of batch) {
        if (change.kind === 'path') paths.push(change.path)
        else serializedChanges.set(key, serializeChange(change, cardOperations))
    }
    requireUniqueTargetPaths(serializedChanges)
    const files: MarkdownFile[] = []
    const moves: MoveFile[] = []
    for (const { file, sourcePath } of serializedChanges.values()) {
        if (sourcePath === file.path) files.push(file)
        else {
            moves.push({
                content: file.content,
                ...(file.encoding ? { encoding: file.encoding } : {}),
                fromPath: sourcePath,
                ...(file.sha ? { sha: file.sha } : {}),
                toPath: file.path,
            })
        }
    }
    const request: WriteFilesRequest = { branch, files, ...(moves.length > 0 ? { moves } : {}), ...(paths.length > 0 ? { paths } : {}) }

    return { request, serializedChanges }
}

/** Splits changes kept entirely in the local-only project folder from changes Git may persist. */
function partitionBatch(batch: Map<string, PendingChange>, cardOperations: CommitBatcherOperations) {
    const gitBatch = new Map<string, PendingChange>()
    const localOnlyBatch = new Map<string, PendingChange>()
    for (const [key, pendingChange] of batch) {
        const { change } = pendingChange
        const localOnly = cardOperations.isLocalOnlyPath(changeSourcePath(change))
            && cardOperations.isLocalOnlyPath(changeTargetPath(change))
        const targetBatch = localOnly ? localOnlyBatch : gitBatch
        targetBatch.set(key, pendingChange)
    }

    return { gitBatch, localOnlyBatch }
}

function createCommitMessage(changes: Map<string, PendingChange>) {
    const messages = [...changes.values()].flatMap(({ messages: entryMessages }) => entryMessages)
    const distinctMessages = [...new Set(messages)]
    if (distinctMessages.length === 1) return distinctMessages[0]

    const body = distinctMessages.map((message) => `- ${message}`).join('\n')

    return `Update ${changes.size} files\n\n${body}`
}

/** Builds local-only and Git requests and validates the complete batch before persistence begins. */
function buildPartitionedBatchRequests(
    branch: string,
    batch: Map<string, PendingChange>,
    cardOperations: CommitBatcherOperations,
) {
    const { gitBatch, localOnlyBatch } = partitionBatch(batch, cardOperations)
    const localOnlyBuild = buildBatchRequest(branch, localOnlyBatch, cardOperations)
    const gitBuild = buildBatchRequest(branch, gitBatch, cardOperations)
    const serializedChanges = new Map([...localOnlyBuild.serializedChanges, ...gitBuild.serializedChanges])
    requireUniqueTargetPaths(serializedChanges)
    const gitRequest: CommitRequest = { ...gitBuild.request, message: createCommitMessage(gitBatch) }

    return { gitBatch, gitRequest, localOnlyBatch, localOnlyRequest: localOnlyBuild.request, serializedChanges }
}

export class CommitBatcher extends EventTarget {
    private activeFlush: Promise<void> | null
    private activeWrite: Promise<unknown> | null
    private automaticFlushDeferrals: number
    private readonly cardOperations: CommitBatcherOperations
    private readonly delayMsProvider: () => number
    private pendingBranch: string | null
    private pendingChanges: Map<string, PendingChange>
    private scheduledDelayId: DelayId | null

    constructor(cardOperations: CommitBatcherOperations, delayMsProvider: () => number = () => AUTO_COMMIT_DELAY_MS) {
        super()
        this.activeFlush = null
        this.activeWrite = null
        this.automaticFlushDeferrals = 0
        this.cardOperations = cardOperations
        this.delayMsProvider = delayMsProvider
        this.pendingBranch = null
        this.pendingChanges = new Map()
        this.scheduledDelayId = null
    }

    schedule(branch: string, changes: CommitChange[], message: string) {
        this.pendingBranch = branch
        changes.forEach((change) => this.addPendingChange(change, message))
        this.scheduleFlush()
    }

    schedulePathChange(
        branch: string,
        change: CommitCardChange,
        message: string,
        onPathCommitted: (fromPath: string, toPath: string) => void,
    ) {
        this.pendingBranch = branch
        this.addPendingChange(change, message, onPathCommitted)
        this.scheduleFlush()
    }

    private addPendingChange(
        change: CommitChange,
        message: string,
        onPathCommitted = change.kind === 'action' ? change.onPathCommitted : undefined,
    ) {
        const key = changeKey(change)
        const existingMessages = this.pendingChanges.get(key)?.messages ?? []
        const messages = existingMessages.includes(message) ? existingMessages : [...existingMessages, message]
        this.pendingChanges.set(key, { change, messages, onPathCommitted })
    }

    private scheduleFlush() {
        this.clearScheduledDelay()
        if (this.automaticFlushDeferrals > 0) {
            this.dispatchEvent(new Event(COMMIT_BATCHER_PENDING_CHANGED_EVENT))
            return
        }
        this.scheduledDelayId = window.setTimeout(this.createFlushCallback(), this.delayMsProvider())
        this.dispatchEvent(new Event(COMMIT_BATCHER_PENDING_CHANGED_EVENT))
    }

    /** Pauses timer-driven flushes while one caller adds fields that must share a card version. */
    deferAutomaticFlush() {
        this.automaticFlushDeferrals += 1
        this.clearScheduledDelay()
        let released = false

        return () => {
            if (released) return

            released = true
            this.automaticFlushDeferrals -= 1
            if (this.automaticFlushDeferrals === 0 && this.hasPending()) this.scheduleFlush()
        }
    }

    hasPending() {
        return this.pendingChanges.size > 0 && this.pendingBranch !== null
    }

    hasPendingFile(path: string) {
        return [...this.pendingChanges.values()].some(({ change }) => (
            changeSourcePath(change) === path || changeTargetPath(change) === path
        ))
    }

    /** Whether a path is queued commit-only: its working-tree content is staged without a renderer write. */
    hasPendingRepositoryPath(path: string) {
        return [...this.pendingChanges.values()].some(({ change }) => change.kind === 'path' && change.path === path)
    }

    discardPendingFile(path: string) {
        const entry = [...this.pendingChanges.entries()].find(([, { change }]) => (
            changeSourcePath(change) === path || changeTargetPath(change) === path
        ))
        if (!entry) return

        this.pendingChanges.delete(entry[0])
        if (this.pendingChanges.size === 0) {
            this.pendingBranch = null
            this.clearScheduledDelay()
        }
        this.dispatchEvent(new Event(COMMIT_BATCHER_PENDING_CHANGED_EVENT))
    }

    /** Lists each queued change as kind, target path and commit messages, for diagnostics. */
    describePendingChanges() {
        return [...this.pendingChanges.values()].map(({ change, messages }) => (
            `${change.kind} ${changeTargetPath(change)} (${messages.join('; ')})`
        ))
    }

    hasPendingAction(actionId: string) {
        return this.pendingChanges.has(`action:${actionId}`)
    }

    discardPendingAction(actionId: string) {
        if (!this.pendingChanges.delete(`action:${actionId}`)) return
        if (this.pendingChanges.size === 0) {
            this.pendingBranch = null
            this.clearScheduledDelay()
        }
        this.dispatchEvent(new Event(COMMIT_BATCHER_PENDING_CHANGED_EVENT))
    }

    /** Waits for an in-flight write; deletion then checks whether it persisted or returned to pending. */
    async settleActiveFlush() {
        try {
            if (this.activeFlush) await this.activeFlush
        } catch {
            // Failed writes return to pending; a failed push leaves the write persisted.
        }
    }

    /**
     * Writes all pending changes to disk without committing; they stay pending for the timed commit.
     * Successfully written in-place changes become commit-only so later preparations do not rewrite them.
     */
    async writePending() {
        await this.settleActiveFlush()
        if (!this.hasPending()) return

        const writtenEntries = new Map(this.pendingChanges)
        const { request, serializedChanges } = buildBatchRequest(this.pendingBranch as string, writtenEntries, this.cardOperations)
        const write = this.cardOperations.writeFiles(request)
        this.activeWrite = write
        try {
            await write
        } finally {
            if (this.activeWrite === write) this.activeWrite = null
        }
        this.markWrittenChangesCommitOnly(writtenEntries, serializedChanges)
    }

    /** Replaces unchanged in-place entries with commit-only path changes and acknowledges their written revision. */
    private markWrittenChangesCommitOnly(
        writtenEntries: Map<string, PendingChange>,
        serializedChanges: Map<string, SerializedChange>,
    ) {
        for (const [key, serializedChange] of serializedChanges) {
            const writtenEntry = writtenEntries.get(key) as PendingChange
            const { card, file, sourcePath } = serializedChange
            if (sourcePath !== file.path || this.pendingChanges.get(key) !== writtenEntry) continue

            const { change } = writtenEntry
            const commitOnlyChange: CommitPathChange = { kind: 'path', onPersisted: change.onPersisted, path: file.path }
            this.pendingChanges.set(key, { ...writtenEntry, change: commitOnlyChange })
            if (card) markdownParsingService.acknowledgeSerializedCard(card, file)
            change.saveReference?.acknowledge()
        }
    }

    private async settleActiveWrite() {
        try {
            if (this.activeWrite) await this.activeWrite
        } catch {
            // The caller of writePending reports the failure; the batch is still pending and gets committed here.
        }
    }

    async flush() {
        if (this.activeWrite) await this.settleActiveWrite()
        const currentFlush = this.activeFlush
        if (currentFlush) await currentFlush
        if (!this.hasPending()) return
        if (this.activeFlush) {
            await this.activeFlush
            return
        }

        this.clearScheduledDelay()
        const branch = this.pendingBranch as string
        const activeBatch = this.pendingChanges
        const builtBatch = buildPartitionedBatchRequests(branch, activeBatch, this.cardOperations)
        this.pendingChanges = new Map()
        this.pendingBranch = null
        this.dispatchEvent(new Event(COMMIT_BATCHER_PENDING_CHANGED_EVENT))
        this.activeFlush = this.commitActiveBatch(branch, activeBatch, builtBatch)
        try {
            await this.activeFlush
        } finally {
            this.activeFlush = null
        }
    }

    private async commitActiveBatch(
        branch: string,
        activeBatch: Map<string, PendingChange>,
        builtBatch: ReturnType<typeof buildPartitionedBatchRequests>,
    ) {
        const { gitBatch, gitRequest, localOnlyBatch, localOnlyRequest, serializedChanges } = builtBatch

        try {
            if (localOnlyBatch.size > 0) await this.cardOperations.writeFiles(localOnlyRequest)
            if (gitBatch.size > 0) await this.cardOperations.commitFiles(gitRequest)
        } catch (error) {
            this.restoreFailedBatch(branch, activeBatch)
            throw error
        }

        for (const [key, { change, onPathCommitted }] of activeBatch) {
            const serializedChange = serializedChanges.get(key)
            if (change.kind === 'path') {
                change.onPersisted?.()
                onPathCommitted?.(change.path, change.path)
            }
            if (!serializedChange) continue

            const { card, file, sourcePath } = serializedChange
            const newerPendingChange = this.pendingChanges.get(key)
            if (newerPendingChange && sourcePath !== file.path) {
                this.pendingChanges.set(key, {
                    ...newerPendingChange,
                    change: rebaseChangeSource(newerPendingChange.change, file.path),
                })
            }
            if (card) markdownParsingService.acknowledgeSerializedCard(card, file)
            change.saveReference?.acknowledge()
            change.onPersisted?.()
            onPathCommitted?.(sourcePath, file.path)
        }
        this.dispatchEvent(new Event(COMMIT_BATCHER_PENDING_CHANGED_EVENT))
        if (gitBatch.size > 0) await this.cardOperations.pushCommittedFiles(gitRequest)
    }

    private restoreFailedBatch(branch: string, activeBatch: Map<string, PendingChange>) {
        for (const [key, entry] of activeBatch) {
            if (!this.pendingChanges.has(key)) this.pendingChanges.set(key, entry)
        }
        if (this.pendingChanges.size > 0 && this.pendingBranch === null) this.pendingBranch = branch
        this.dispatchEvent(new Event(COMMIT_BATCHER_PENDING_CHANGED_EVENT))
    }

    private createFlushCallback() {
        return () => {
            void this.flush().catch((error: unknown) => {
                this.dispatchEvent(new CustomEvent(COMMIT_BATCHER_FLUSH_FAILED_EVENT, { detail: error }))
            })
        }
    }

    private clearScheduledDelay() {
        if (this.scheduledDelayId === null) return

        window.clearTimeout(this.scheduledDelayId)
        this.scheduledDelayId = null
    }
}
