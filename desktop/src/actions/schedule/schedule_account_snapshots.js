const { agentSupports } = require('../../../../shared/agent_provider_capabilities.mjs');
const { findAgentProvider } = require('../agent/providers/agent_provider_registry');

function trackerKey(agent, accountId, limitId, windowId) {
    return `${agent}\u0000${accountId}\u0000${limitId}\u0000${windowId}`;
}

/** Convert provider runtime snapshots into canonical account tracker observations; reset times are milliseconds. */
function accountResetObservations(agent, snapshot) {
    if (!agentSupports(agent, 'accountUsage')) throw new Error(`Unsupported account reset agent: ${agent}`);

    return findAgentProvider(agent).usage.resetObservations(snapshot);
}

module.exports = { accountResetObservations, trackerKey };
