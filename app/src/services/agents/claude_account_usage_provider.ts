import type { ClaudeRateLimitSnapshot } from '../../data/electron_claude_runtime_bridge'
import type { AgentAccount } from '../../data/agent_accounts'
import { agentProviderLabel } from '../../data/agent_provider_capabilities'
import { hasCurrentSnapshot, type AccountRateLimitSource, type AccountRateLimitState, type AccountUsageProvider } from './account_usage_provider'
import { claudeRateLimitsChangedEvent } from './claude_rate_limit_service'

const CLAUDE_AGENT = 'claude'
const CLAUDE_LIMIT_ID = 'default'

function resetTimestamp(resetsAt: number | null) {
    if (resetsAt === null || !Number.isFinite(resetsAt)) return null

    return new Date(resetsAt).toISOString()
}

function claudeTrackerOptions(account: AgentAccount, state: AccountRateLimitState) {
    const snapshot = state.snapshot as ClaudeRateLimitSnapshot | null
    if (!hasCurrentSnapshot(state) || !snapshot?.available) return []

    return snapshot.windows.map((window) => ({
        accountId: account.id,
        accountName: account.name,
        agent: CLAUDE_AGENT,
        agentLabel: agentProviderLabel(CLAUDE_AGENT),
        expectedResetAt: resetTimestamp(window.resetsAt),
        label: `${window.id} · ${Math.round(window.usedPercent)}% used`,
        limitId: CLAUDE_LIMIT_ID,
        usedPercent: window.usedPercent,
        windowId: window.id,
    }))
}

function describeClaudeWindow(snapshotValue: unknown, accountLabel: string, limitId: string, windowId: string) {
    const snapshot = snapshotValue as ClaudeRateLimitSnapshot | null
    const window = snapshot?.available && limitId === CLAUDE_LIMIT_ID
        ? snapshot.windows.find(({ id }) => id === windowId)
        : null

    return { available: !!window, label: `${agentProviderLabel(CLAUDE_AGENT)} / ${accountLabel} / ${limitId} / ${windowId}` }
}

/** Claude account usage: one default limit with a session and a weekly window. */
export function createClaudeAccountUsageProvider(source: AccountRateLimitSource): AccountUsageProvider {
    return {
        agent: CLAUDE_AGENT,
        changedEvent: claudeRateLimitsChangedEvent,
        describeWindow: describeClaudeWindow,
        source,
        trackerOptions: claudeTrackerOptions,
    }
}
