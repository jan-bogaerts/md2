import type { AccountUsageProvider } from './account_usage_provider'
import { createClaudeAccountUsageProvider } from './claude_account_usage_provider'
import { createAntigravityAccountUsageProvider } from './antigravity_account_usage_provider'
import { createCodexAccountUsageProvider } from './codex_account_usage_provider'
import { claudeRateLimitService } from './claude_rate_limit_service'
import { antigravityRateLimitService } from './antigravity_rate_limit_service'
import { codexRateLimitService } from './codex_rate_limit_service'

/** Usage interfaces of the built-in providers that declare account usage, bound to their live services. */
export const ACCOUNT_USAGE_PROVIDERS: readonly AccountUsageProvider[] = [
    createClaudeAccountUsageProvider(claudeRateLimitService),
    createAntigravityAccountUsageProvider(antigravityRateLimitService),
    createCodexAccountUsageProvider(codexRateLimitService),
]

/** Null when the agent reports no account usage; callers then offer no usage controls. */
export function findAccountUsageProvider(
    agent: string,
    providers: readonly AccountUsageProvider[] = ACCOUNT_USAGE_PROVIDERS,
): AccountUsageProvider | null {
    return providers.find((provider) => provider.agent === agent) ?? null
}
