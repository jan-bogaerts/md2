import type { AntigravityRateLimitSnapshot } from '../../data/electron_antigravity_runtime_bridge'
import type { AgentAccount } from '../../data/agent_accounts'
import { agentProviderLabel } from '../../data/agent_provider_capabilities'
import { hasCurrentSnapshot, type AccountRateLimitSource, type AccountRateLimitState, type AccountUsageProvider } from './account_usage_provider'
import { antigravityRateLimitsChangedEvent } from './antigravity_rate_limit_service'

const ANTIGRAVITY_AGENT = 'antigravity'

function resetTimestamp(resetsAt: number | null) {
    if (resetsAt === null || !Number.isFinite(resetsAt)) return null

    return new Date(resetsAt).toISOString()
}

function antigravityTrackerOptions(account: AgentAccount, state: AccountRateLimitState) {
    const snapshot = state.snapshot as AntigravityRateLimitSnapshot | null
    if (!hasCurrentSnapshot(state) || !snapshot?.available || snapshot.accountId !== account.id) return []

    return snapshot.windows.flatMap((window) => {
        if (window.usedPercent === null || !window.resetsAt || window.resetsAt <= Date.now()) return []

        return [{
            accountId: account.id,
            accountName: account.name,
            agent: ANTIGRAVITY_AGENT,
            agentLabel: agentProviderLabel(ANTIGRAVITY_AGENT),
            expectedResetAt: resetTimestamp(window.resetsAt),
            label: `${window.group} / ${window.name} / ${window.id} · ${Math.round(window.usedPercent)}% used`,
            limitId: window.limitId,
            usedPercent: window.usedPercent,
            windowId: window.id,
        }]
    })
}

function describeAntigravityWindow(snapshotValue: unknown, accountLabel: string, limitId: string, windowId: string) {
    const snapshot = snapshotValue as AntigravityRateLimitSnapshot | null
    const window = snapshot?.available
        ? snapshot.windows.find(({ limitId: key, id }) => key === limitId && id === windowId)
        : null

    return { available: !!window, label: `${agentProviderLabel(ANTIGRAVITY_AGENT)} / ${accountLabel} / ${limitId} / ${windowId}` }
}

/** Antigravity account usage: one limit per model group. */
export function createAntigravityAccountUsageProvider(source: AccountRateLimitSource): AccountUsageProvider {
    return {
        agent: ANTIGRAVITY_AGENT,
        changedEvent: antigravityRateLimitsChangedEvent,
        describeWindow: describeAntigravityWindow,
        source,
        trackerOptions: antigravityTrackerOptions,
    }
}
