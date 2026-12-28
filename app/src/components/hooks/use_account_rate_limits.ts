import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { AgentAccount } from '../../data/agent_accounts'
import type { AccountRateLimitState } from '../../services/agents/account_usage_provider'
import { findAccountUsageProvider } from '../../services/agents/account_usage_providers'

function unsubscribeNothing() {
    return undefined
}

/** Subscribes to the live rate limits of one account; null when no account is selected or its provider reports no usage. */
export function useAccountRateLimits(account: AgentAccount | null): AccountRateLimitState | null {
    const provider = account ? findAccountUsageProvider(account.agent) : null
    const accountId = account?.id ?? null
    const subscribe = useCallback((listener: () => void) => {
        if (!provider || !accountId) return unsubscribeNothing
        const eventName = provider.changedEvent(accountId)
        provider.source.addEventListener(eventName, listener)

        return () => provider.source.removeEventListener(eventName, listener)
    }, [accountId, provider])
    const getSnapshot = useCallback(() => (provider && accountId ? provider.source.getState(accountId) : null), [accountId, provider])
    useEffect(() => {
        if (provider && accountId) provider.source.requestSnapshot(accountId)
    }, [accountId, provider])

    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
