import type { AgentConversationEvent } from '../../../../data/data_types'
import { supportsAgentAccounts } from '../../../../data/agent_accounts'

export type AgentAuthenticationRequiredEvent = AgentConversationEvent & {
    accountId: string
    agent: string
    errorKind: 'authenticationRequired'
}

/** A provider sign-in expired for an account; only providers with accounts can offer the login flow. */
export function isAgentAuthenticationRequiredEvent(
    event: AgentConversationEvent,
): event is AgentAuthenticationRequiredEvent {
    return event.errorKind === 'authenticationRequired'
        && typeof event.agent === 'string'
        && supportsAgentAccounts(event.agent)
        && typeof event.accountId === 'string'
        && event.accountId.length > 0
}
