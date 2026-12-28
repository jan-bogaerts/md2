const path = require('node:path');
const { agentSupports } = require('../../../../shared/agent_provider_capabilities.mjs');
const { findAgentProvider } = require('./providers/agent_provider_registry');

const BLOCKED_AGENT_ENVIRONMENT_VARIABLES = new Set([
    'node_options',
    'vscode_inspector_options',
]);
const DIRECTORY_ACCOUNT_KIND = 'directory';

function hasEnvironmentVariable(environment, name) {
    const wanted = name.toLowerCase();

    return Object.keys(environment).some((key) => key.toLowerCase() === wanted);
}

/** Provider variables never override a value the user set in the inherited environment. */
function withProviderVariables(environment, providerVariables) {
    const missing = Object.entries(providerVariables).filter(([name]) => !hasEnvironmentVariable(environment, name));

    return { ...environment, ...Object.fromEntries(missing) };
}

/**
 * Copy parent environment without editor debugger auto-attach settings, add the provider's own
 * variables and point a directory account at its isolated configuration folder.
 */
function createAgentEnvironment(environment, agent, agentTaskTrackingEnabled = false, account = null) {
    const copied = Object.fromEntries(
        Object.entries(environment).filter(([name]) => !BLOCKED_AGENT_ENVIRONMENT_VARIABLES.has(name.toLowerCase())),
    );
    const provider = findAgentProvider(agent);
    const providerVariables = provider?.execution.environmentVariables?.(agentTaskTrackingEnabled) ?? {};
    const providerEnvironment = withProviderVariables(copied, providerVariables);
    if (!account || account.kind !== DIRECTORY_ACCOUNT_KIND) return providerEnvironment;
    if (account.agent !== agent) throw new Error(`Agent account ${account.id} belongs to ${account.agent}, not ${agent}`);
    const variable = accountDirectoryVariable(agent);
    if (!variable) throw new Error(`Agent does not support account directories: ${agent}`);
    const withoutVariable = Object.fromEntries(
        Object.entries(providerEnvironment).filter(([name]) => name.toLowerCase() !== variable.toLowerCase()),
    );

    return { ...withoutVariable, [variable]: path.resolve(account.configDirectory) };
}

/** The variable that points the provider CLI at an account configuration folder; null without account support. */
function accountDirectoryVariable(agent) {
    if (!agentSupports(agent, 'accounts')) return null;

    return findAgentProvider(agent)?.accounts.directoryVariable ?? null;
}

module.exports = { accountDirectoryVariable, createAgentEnvironment };
