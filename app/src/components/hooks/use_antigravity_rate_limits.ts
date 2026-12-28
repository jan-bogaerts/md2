import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { antigravityRateLimitService, antigravityRateLimitsChangedEvent } from '../../services/agents/antigravity_rate_limit_service'

/** Subscribes to the Antigravity rate limits of one agent account. */
export function useAntigravityRateLimits(accountId: string) {
    const subscribe = useCallback((listener: () => void) => {
        const eventName = antigravityRateLimitsChangedEvent(accountId)
        antigravityRateLimitService.addEventListener(eventName, listener)

        return () => antigravityRateLimitService.removeEventListener(eventName, listener)
    }, [accountId])
    const getSnapshot = useCallback(() => antigravityRateLimitService.getState(accountId), [accountId])
    useEffect(() => {
        antigravityRateLimitService.requestSnapshot(accountId)
    }, [accountId])

    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
