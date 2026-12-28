import type { AgentAccount } from '../../data/agent_accounts'

/** One selectable account limit window that a reset-triggered schedule can wait for. */
export interface AccountUsageTracker {
    accountId: string
    accountName: string
    agent: string
    agentLabel: string
    expectedResetAt: string | null
    label: string
    limitId: string
    usedPercent: number
    windowId: string
}

/** Rate-limit state shared by the provider services: the latest snapshot and whether it is current. */
export interface AccountRateLimitState {
    receivedAt: number | null
    snapshot: unknown
    stale: boolean
}

/** A provider service that owns the live rate limits of each agent account. */
export interface AccountRateLimitSource extends EventTarget {
    getState(accountId: string): AccountRateLimitState
    requestSnapshot(accountId: string): void
}

export interface AccountUsageWindowDescription {
    available: boolean
    label: string
}

/**
 * App-side usage interface of a provider that declares account usage. Snapshot shapes stay provider
 * specific; this interface turns them into schedule trackers and labels.
 */
export interface AccountUsageProvider {
    readonly agent: string
    readonly source: AccountRateLimitSource
    changedEvent(accountId: string): string
    trackerOptions(account: AgentAccount, state: AccountRateLimitState): AccountUsageTracker[]
    describeWindow(snapshot: unknown, accountLabel: string, limitId: string, windowId: string): AccountUsageWindowDescription
}

/** Key of one account's usage snapshot; account IDs are only unique per agent. */
export function accountUsageKey(agent: string, accountId: string) {
    return `${agent}\u0000${accountId}`
}

/** Live snapshots are only offered while they are current. */
export function hasCurrentSnapshot(state: AccountRateLimitState) {
    return !state.stale && state.receivedAt !== null
}
