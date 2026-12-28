import {
    getElectronAntigravityRuntimeBridge,
    type AntigravityRateLimitSnapshot,
    type ElectronAntigravityRuntimeBridge,
} from '../../data/electron_antigravity_runtime_bridge'
import { register } from '../service_injector'

export interface AntigravityRateLimitState {
    receivedAt: number | null
    snapshot: AntigravityRateLimitSnapshot | null
    stale: boolean
}

const INITIAL_STATE: AntigravityRateLimitState = { receivedAt: null, snapshot: null, stale: false }

/** Scoped change event of the Antigravity rate limits of one agent account. */
export function antigravityRateLimitsChangedEvent(accountId: string) {
    return `changed:${accountId}`
}

function firstResetTime(snapshot: AntigravityRateLimitSnapshot) {
    // A window Antigravity has not started carries no reset time and cannot be the next one to reset.
    const resetTimes = snapshot.windows.map(({ resetsAt }) => resetsAt).filter((resetsAt) => resetsAt !== null)

    return resetTimes.length > 0 ? Math.min(...resetTimes) : null
}

function validSnapshot(snapshot: AntigravityRateLimitSnapshot) {
    if (typeof snapshot.accountId !== 'string' || snapshot.accountId.length === 0) return false
    if (!Number.isFinite(snapshot.observedAt)) return false
    if (!snapshot.available) return snapshot.windows.length === 0
    return snapshot.windows.length > 0 && snapshot.windows.every(({ group, id, resetsAt, usedPercent }) => (
        !!group && !!id && (resetsAt === null || Number.isFinite(resetsAt))
        && (usedPercent === null || Number.isFinite(usedPercent) && usedPercent >= 0 && usedPercent <= 100)
    ))
}

/** Owns the current Antigravity rate limits of each agent account for this renderer process only. */
export class AntigravityRateLimitService extends EventTarget {
    private connection = new AbortController()
    private bridge: ElectronAntigravityRuntimeBridge | null = null
    private readonly expirationTimers = new Map<string, ReturnType<typeof setTimeout>>()
    private readonly requestedAccountIds = new Set<string>()
    private readonly states = new Map<string, AntigravityRateLimitState>()
    private unsubscribeConnection: (() => void) | null = null
    private unsubscribeRateLimits: (() => void) | null = null

    constructor() {
        super()
        register('antigravityRateLimitService', this)
    }

    getState(accountId: string) {
        return this.states.get(accountId) ?? INITIAL_STATE
    }

    /** Reads the snapshot of an account a consumer displays, unless the host already published it. */
    requestSnapshot(accountId: string) {
        this.requestedAccountIds.add(accountId)
        if (this.bridge && !this.states.has(accountId)) void this.refresh(this.bridge, accountId)
    }

    start() {
        const bridge = getElectronAntigravityRuntimeBridge()
        if (bridge === this.bridge && this.unsubscribeRateLimits) return

        this.unsubscribe()
        this.connection = new AbortController()
        this.bridge = bridge
        this.clearStates()
        if (!bridge) return

        this.unsubscribeRateLimits = bridge.onAntigravityRateLimits((snapshot) => this.acceptSnapshot(bridge, snapshot))
        this.unsubscribeConnection = bridge.onConnectionChanged?.((connected) => this.handleConnectionChange(bridge, connected)) ?? null
        this.refreshRequested(bridge)
    }

    stop() {
        this.unsubscribe()
        this.bridge = null
        this.clearStates()
    }

    private acceptSnapshot(bridge: ElectronAntigravityRuntimeBridge, snapshot: AntigravityRateLimitSnapshot) {
        if (bridge !== this.bridge || this.connection.signal.aborted || !validSnapshot(snapshot)) return
        const { accountId } = snapshot
        const currentObservedAt = this.states.get(accountId)?.snapshot?.observedAt
        if (currentObservedAt !== undefined && snapshot.observedAt < currentObservedAt) return

        const receivedAt = Date.now()
        this.setState(accountId, { receivedAt, snapshot, stale: false })
        this.scheduleExpiration(accountId, snapshot)
    }

    private refreshRequested(bridge: ElectronAntigravityRuntimeBridge) {
        for (const accountId of this.requestedAccountIds) void this.refresh(bridge, accountId)
    }

    private async refresh(bridge: ElectronAntigravityRuntimeBridge, accountId: string) {
        const { signal } = this.connection
        try {
            const snapshot = await bridge.getAntigravityRateLimits(accountId)
            if (snapshot && !signal.aborted) this.acceptSnapshot(bridge, snapshot)
        } catch {
            if (!signal.aborted && bridge === this.bridge) this.markStale(accountId)
        }
    }

    private handleConnectionChange(bridge: ElectronAntigravityRuntimeBridge, connected: boolean) {
        if (bridge !== this.bridge) return
        this.connection.abort()
        if (!connected) {
            for (const accountId of this.states.keys()) this.markStale(accountId)
            return
        }

        this.connection = new AbortController()
        this.refreshRequested(bridge)
    }

    private scheduleExpiration(accountId: string, snapshot: AntigravityRateLimitSnapshot) {
        this.clearExpiration(accountId)
        if (!snapshot.available) return
        const resetTime = firstResetTime(snapshot)
        if (resetTime === null) return
        const delay = Math.max(0, resetTime - Date.now())
        if (delay === 0) {
            this.markStale(accountId)
            return
        }
        this.expirationTimers.set(accountId, setTimeout(() => this.markStale(accountId), delay))
    }

    private clearExpiration(accountId: string) {
        const timer = this.expirationTimers.get(accountId)
        if (timer) clearTimeout(timer)
        this.expirationTimers.delete(accountId)
    }

    private markStale(accountId: string) {
        const state = this.getState(accountId)
        if (!state.snapshot || state.stale) return

        this.setState(accountId, { ...state, stale: true })
    }

    private unsubscribe() {
        this.connection.abort()
        this.unsubscribeRateLimits?.()
        this.unsubscribeConnection?.()
        this.unsubscribeRateLimits = null
        this.unsubscribeConnection = null
    }

    /** Drops every account state, announcing only accounts that had one. */
    private clearStates() {
        for (const accountId of [...this.states.keys()]) {
            this.clearExpiration(accountId)
            this.setState(accountId, INITIAL_STATE)
        }
        this.states.clear()
    }

    private setState(accountId: string, state: AntigravityRateLimitState) {
        const current = this.getState(accountId)
        if (
            state.receivedAt === current.receivedAt
            && state.snapshot === current.snapshot
            && state.stale === current.stale
        ) return

        this.states.set(accountId, state)
        this.dispatchEvent(new CustomEvent(antigravityRateLimitsChangedEvent(accountId)))
    }
}

export const antigravityRateLimitService = new AntigravityRateLimitService()
