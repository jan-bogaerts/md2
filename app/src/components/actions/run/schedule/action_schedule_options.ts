import type { Card, StateConfig } from '../../../../data/data_types'
import type { AgentAccount } from '../../../../data/agent_accounts'
import type { AccountRateLimitState, AccountUsageTracker } from '../../../../services/agents/account_usage_provider'
import { findAccountUsageProvider } from '../../../../services/agents/account_usage_providers'

export type ActionScheduleAccountTracker = AccountUsageTracker

export interface ActionScheduleCardOption {
    cardInternalId: string
    label: string
    registrationState: string | null
}

/** Projects the live usage snapshot of the selected account into exact selectable limit windows. */
export function accountTrackerOptions(
    account: AgentAccount | null,
    state: AccountRateLimitState | null,
): ActionScheduleAccountTracker[] {
    if (!account || !state) return []

    return findAccountUsageProvider(account.agent)?.trackerOptions(account, state) ?? []
}

/** Projects active cards into identity-safe schedule choices. Paths remain labels only. */
export function cardScheduleOptions(cards: Card[], currentCardInternalId: string | undefined): ActionScheduleCardOption[] {
    return cards
        .filter(({ header }) => !!header.internalId && header.internalId !== currentCardInternalId)
        .map(({ header, path }) => ({
            cardInternalId: header.internalId!,
            label: `${header.title} · ${path}`,
            registrationState: header.status,
        }))
}

export function scheduleTargetStates(states: StateConfig[] | undefined) {
    return states?.map(({ state }) => state) ?? []
}
