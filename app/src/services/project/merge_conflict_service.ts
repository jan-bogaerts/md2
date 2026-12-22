import type { ActionContext } from '../../data/action_context'
import type { StorageService } from '../../data/data_types'
import type { MergeConflictSession } from '../../data/merge_conflict_types'
import { dialogService } from '../dialog_service'
import { register } from '../service_injector'

export interface MergeConflictSnapshot {
    busy: boolean
    continuing: boolean
    session: MergeConflictSession | null
}

interface MergeConflictServiceDependencies {
    completeBranchCleanup(cardInternalId: string): void
    queueIntegratedActivity(path: string): Promise<void>
    reloadPaths(paths: string[]): Promise<void>
    reportError(error: unknown): void
    storage: StorageService
}

/** Renderer owner for active desktop conflict state and resolution operations. */
export class MergeConflictService extends EventTarget {
    private affectedPaths: Set<string> = new Set()
    private dependencies: MergeConflictServiceDependencies | null = null
    private snapshot: MergeConflictSnapshot = { busy: false, continuing: false, session: null }
    private unsubscribe: (() => void) | null = null

    constructor() {
        super()
        register('mergeConflictService', this)
    }

    init(dependencies: MergeConflictServiceDependencies) {
        this.unsubscribe?.()
        this.dependencies = dependencies
        this.affectedPaths = new Set()
        const { storage } = dependencies
        this.publish({ busy: false, continuing: false, session: null })
        if (!storage.getMergeConflictSession || !storage.onMergeConflictSessionChanged) return

        this.unsubscribe = storage.onMergeConflictSessionChanged((session) => this.handleSessionChanged(session))
        void this.loadSafely()
    }

    clear() {
        this.unsubscribe?.()
        this.unsubscribe = null
        this.dependencies = null
        this.affectedPaths.clear()
        this.publish({ busy: false, continuing: false, session: null })
    }

    getSnapshot() {
        return this.snapshot
    }

    isConflictedPath(path: string) {
        return this.snapshot.session?.conflictedPaths.includes(path) ?? false
    }

    async load() {
        const { storage } = this.requireDependencies()
        if (!storage.getMergeConflictSession) return
        if (this.snapshot.session) {
            await this.verifyCurrentSession()
            return
        }

        const session = await storage.getMergeConflictSession()
        this.handleSessionChanged(session)
    }

    async launchResolver(path: string) {
        const { storage } = this.requireDependencies()
        const session = this.requireSession()
        if (!storage.launchMergeConflictResolver) throw new Error('External merge conflict resolver requires desktop')
        this.setBusy(true)
        try {
            await storage.launchMergeConflictResolver({ path, sessionId: session.id })
            await this.verifyCurrentSession()
        } finally {
            this.setBusy(false)
        }
    }

    async verifyCurrentSession() {
        const dependencies = this.requireDependencies()
        const session = this.snapshot.session
        if (!session || !dependencies.storage.getMergeConflictSession) return

        const nextSession = await dependencies.storage.getMergeConflictSession()
        if (this.snapshot.session?.id !== session.id) return
        if (nextSession) {
            this.publish({ ...this.snapshot, session: nextSession })
            return
        }

        await this.closeSession(session.id)
    }

    async markResolved(path: string) {
        const { storage } = this.requireDependencies()
        const session = this.requireSession()
        if (!storage.markMergeConflictResolved) throw new Error('Marking merge conflicts resolved requires desktop')
        this.setBusy(true)
        try {
            const nextSession = await storage.markMergeConflictResolved({ path, sessionId: session.id })
            this.publish({ ...this.snapshot, session: nextSession })
        } finally {
            this.setBusy(false)
        }
    }

    createActionContext(path?: string): ActionContext {
        const session = this.requireSession()

        return {
            ...(path ? { conflictFile: path } : {}),
            conflictFiles: session.conflictedPaths.join('\n'),
            conflictSessionId: session.id,
            kind: 'merge-conflict',
        }
    }

    async rescanSession(sessionId: string) {
        const { storage } = this.requireDependencies()
        if (this.snapshot.session?.id !== sessionId) return
        if (!storage.rescanMergeConflict) throw new Error('Rescanning merge conflicts requires desktop')
        this.setBusy(true)
        try {
            const nextSession = await storage.rescanMergeConflict({ sessionId })
            if (this.snapshot.session?.id !== sessionId) return

            this.publish({ ...this.snapshot, session: nextSession })
        } finally {
            if (this.snapshot.session?.id === sessionId) this.setBusy(false)
        }
    }

    async continue() {
        const dependencies = this.requireDependencies()
        const session = this.requireSession()
        if (!dependencies.storage.continueMergeConflict) throw new Error('Continuing merge conflicts requires desktop')
        if (session.conflictedPaths.length > 0) throw new Error('Resolve every conflicted file before continuing')
        this.publish({ ...this.snapshot, busy: true, continuing: true })
        try {
            const outcome = await dependencies.storage.continueMergeConflict({ sessionId: session.id })
            if (outcome.status === 'conflict') {
                this.publish({ ...this.snapshot, session: outcome.session })
                return
            }
            const reload = this.closeSession(session.id)
            if (outcome.status === 'noChanges') {
                dialogService.info('There are no changes to integrate.')
            } else {
                if (outcome.activityPath) await dependencies.queueIntegratedActivity(outcome.activityPath)
                if (outcome.branchDeleted && outcome.cardInternalId) dependencies.completeBranchCleanup(outcome.cardInternalId)
            }
            await reload
        } finally {
            this.publish({ ...this.snapshot, busy: false, continuing: false })
        }
    }

    async abort() {
        const dependencies = this.requireDependencies()
        const session = this.requireSession()
        if (!dependencies.storage.abortMergeConflict) throw new Error('Aborting merge conflicts requires desktop')
        this.setBusy(true)
        try {
            await dependencies.storage.abortMergeConflict({ sessionId: session.id })
            await this.closeSession(session.id)
        } finally {
            this.setBusy(false)
        }
    }

    private handleSessionChanged(session: MergeConflictSession | null) {
        if (!session && this.snapshot.session) {
            void this.closeSession(this.snapshot.session.id)
            return
        }

        this.publish({ ...this.snapshot, session })
    }

    private async closeSession(sessionId: string) {
        const dependencies = this.requireDependencies()
        if (this.snapshot.session?.id !== sessionId) return

        const affectedPaths = [...this.affectedPaths]
        this.affectedPaths.clear()
        this.publish({ ...this.snapshot, session: null })
        try {
            await dependencies.reloadPaths(affectedPaths)
        } catch (error) {
            dependencies.reportError(error)
        }
    }

    private async loadSafely() {
        try {
            await this.load()
        } catch (error) {
            this.requireDependencies().reportError(error)
        }
    }

    private setBusy(busy: boolean) {
        this.publish({ ...this.snapshot, busy })
    }

    private publish(snapshot: MergeConflictSnapshot) {
        if (
            this.snapshot.busy === snapshot.busy
            && this.snapshot.continuing === snapshot.continuing
            && this.snapshot.session === snapshot.session
        ) return
        for (const path of snapshot.session?.conflictedPaths ?? []) this.affectedPaths.add(path)
        this.snapshot = snapshot
        this.dispatchEvent(new CustomEvent<MergeConflictSnapshot>('changed', { detail: snapshot }))
    }

    private requireDependencies() {
        if (!this.dependencies) throw new Error('Merge conflict service is not initialized')

        return this.dependencies
    }

    private requireSession() {
        const session = this.snapshot.session
        if (!session) throw new Error('No active merge conflict session')

        return session
    }
}

export const mergeConflictService = new MergeConflictService()
