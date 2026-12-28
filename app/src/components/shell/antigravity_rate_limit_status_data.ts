import type { AntigravityRateLimitState } from '../../services/agents/antigravity_rate_limit_service'

const ANTIGRAVITY_RATE_LIMIT_WARNING_PERCENT = 80

/** Derives Antigravity usage visibility and attention state for both status surfaces. */
export function antigravityRateLimitPresentation(state: AntigravityRateLimitState) {
    const { receivedAt, snapshot, stale } = state
    if (!snapshot || receivedAt === null) return null
    const percentages = snapshot.windows.map(({ usedPercent }) => usedPercent).filter((value) => value !== null)
    const highestUsedPercent = !stale && percentages.length ? Math.max(...percentages) : null
    const reached = highestUsedPercent !== null && highestUsedPercent >= 100
    const nearLimit = highestUsedPercent !== null && !reached && highestUsedPercent >= ANTIGRAVITY_RATE_LIMIT_WARNING_PERCENT

    return {
        accessibleState: reached ? ', limit reached' : nearLimit ? ', near limit' : '',
        highestUsedPercent,
        nearLimit,
        reached,
        receivedAt,
        snapshot,
    }
}
