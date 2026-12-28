import type { CodexRateLimitSnapshot } from '../../data/electron_codex_runtime_bridge'
import type { AgentAccount } from '../../data/agent_accounts'
import { agentProviderLabel } from '../../data/agent_provider_capabilities'
import {
    hasCurrentSnapshot,
    type AccountRateLimitSource,
    type AccountRateLimitState,
    type AccountUsageProvider,
    type AccountUsageTracker,
} from './account_usage_provider'
import { codexRateLimitsChangedEvent } from './codex_rate_limit_service'

const CODEX_AGENT = 'codex'
const CODEX_WINDOW_IDS = ['primary', 'secondary'] as const
// Codex reports reset times in Unix seconds; anything below this is not a millisecond timestamp.
const UNIX_MILLISECONDS_THRESHOLD = 1_000_000_000_000
const MILLISECONDS_PER_SECOND = 1000

function resetTimestamp(resetsAt: number | null) {
    if (resetsAt === null || !Number.isFinite(resetsAt)) return null
    const milliseconds = resetsAt < UNIX_MILLISECONDS_THRESHOLD ? resetsAt * MILLISECONDS_PER_SECOND : resetsAt

    return new Date(milliseconds).toISOString()
}

function codexTrackerOptions(account: AgentAccount, state: AccountRateLimitState) {
    const snapshot = state.snapshot as CodexRateLimitSnapshot | null
    if (!hasCurrentSnapshot(state) || !snapshot?.available) return []
    const trackers: AccountUsageTracker[] = []
    for (const bucket of snapshot.buckets) {
        const limitLabel = bucket.limitName?.trim() || bucket.limitId
        for (const windowId of CODEX_WINDOW_IDS) {
            const window = bucket[windowId]
            if (!window) continue
            trackers.push({
                accountId: account.id,
                accountName: account.name,
                agent: CODEX_AGENT,
                agentLabel: agentProviderLabel(CODEX_AGENT),
                expectedResetAt: resetTimestamp(window.resetsAt),
                label: `${limitLabel} · ${windowId} · ${Math.round(window.usedPercent)}% used`,
                limitId: bucket.limitId,
                usedPercent: window.usedPercent,
                windowId,
            })
        }
    }

    return trackers
}

function describeCodexWindow(snapshotValue: unknown, accountLabel: string, limitId: string, windowId: string) {
    const snapshot = snapshotValue as CodexRateLimitSnapshot | null
    const bucket = snapshot?.available ? snapshot.buckets.find((candidate) => candidate.limitId === limitId) : null
    const window = windowId === 'primary' || windowId === 'secondary' ? bucket?.[windowId] : null
    const limitLabel = bucket?.limitName ?? limitId

    return { available: !!window, label: `${agentProviderLabel(CODEX_AGENT)} / ${accountLabel} / ${limitLabel} / ${windowId}` }
}

/** Codex account usage: named limit buckets with a primary and a secondary window. */
export function createCodexAccountUsageProvider(source: AccountRateLimitSource): AccountUsageProvider {
    return {
        agent: CODEX_AGENT,
        changedEvent: codexRateLimitsChangedEvent,
        describeWindow: describeCodexWindow,
        source,
        trackerOptions: codexTrackerOptions,
    }
}
