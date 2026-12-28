const {
    findAgentProviderCapabilities,
    registerAgentProviderCapabilities,
    unregisterAgentProviderCapabilities,
} = require('../../../../../shared/agent_provider_capabilities.mjs');
const { antigravityAgentProvider } = require('./antigravity_agent_provider');
const { claudeAgentProvider } = require('./claude_agent_provider');
const { codexAgentProvider } = require('./codex_agent_provider');

/**
 * Implementations each declared capability needs. A path names a member of the provider object;
 * list capabilities count as declared when they contain at least one entry.
 */
const REQUIRED_IMPLEMENTATIONS = {
    accountUsage: [
        'usage.createUsagePoller',
        'usage.metricWindows',
        'usage.pollMode',
        'usage.publishRuntimeEvent',
        'usage.resetObservations',
        'usage.runtimeServiceName',
    ],
    accounts: ['accounts.buildLoginArguments', 'accounts.buildStatusArguments', 'accounts.directoryVariable'],
    compaction: ['conversation.createStreamingAdapter'],
    fork: ['sessions.buildForkCommand', 'sessions.forkProtocol', 'sessions.forkRequest', 'sessions.forkSession'],
    modelDiscovery: ['models.catalogArguments', 'models.catalogProtocol', 'models.readCatalog'],
    permissionModes: ['execution.permissionArguments'],
    resume: ['sessions.buildResumeCommand'],
    speedModes: ['execution.buildSpeedArguments', 'execution.serviceTier'],
    streaming: ['execution.buildStreamingCommand', 'conversation.createStreamingAdapter'],
    taskTracking: ['execution.buildTaskTrackingArguments'],
    thinkingLevels: ['execution.buildThinkingArguments'],
};
const ALWAYS_REQUIRED = ['execution.buildBatchCommand', 'conversation.createBatchDecoder'];

const providers = new Map();

function memberAt(provider, memberPath) {
    return memberPath.split('.').reduce((value, key) => value?.[key], provider);
}

function isDeclared(value) {
    return Array.isArray(value) ? value.length > 0 : value === true;
}

/** Fails when a declared capability has no implementation, so a provider never advertises what it cannot do. */
function validateProviderImplementation(provider, capabilities) {
    const missing = [];
    for (const memberPath of ALWAYS_REQUIRED) {
        if (memberAt(provider, memberPath) === undefined) missing.push(memberPath);
    }
    for (const [capability, memberPaths] of Object.entries(REQUIRED_IMPLEMENTATIONS)) {
        if (!isDeclared(capabilities[capability])) continue;
        for (const memberPath of memberPaths) {
            if (memberAt(provider, memberPath) === undefined) missing.push(`${memberPath} (${capability})`);
        }
    }
    if (missing.length > 0) throw new Error(`Agent provider ${provider.id} is missing implementations: ${missing.join(', ')}`);
}

/**
 * Registers a provider implementation. Built-in capabilities are already shared with the app;
 * any other provider passes its capabilities so the app and desktop see the same declaration.
 */
function registerAgentProvider(provider, capabilities = undefined) {
    if (!provider || typeof provider.id !== 'string' || provider.id.length === 0) throw new Error('Invalid agent provider');
    if (providers.has(provider.id)) throw new Error(`Duplicate agent provider: ${provider.id}`);
    const registeredCapabilities = capabilities === undefined
        ? findAgentProviderCapabilities(provider.id)
        : registerAgentProviderCapabilities({ ...capabilities, id: provider.id });
    if (!registeredCapabilities) throw new Error(`Missing agent provider capabilities: ${provider.id}`);
    try {
        validateProviderImplementation(provider, registeredCapabilities);
    } catch (error) {
        if (capabilities !== undefined) unregisterAgentProviderCapabilities(provider.id);
        throw error;
    }
    providers.set(provider.id, provider);

    return provider;
}

/** Removes a provider registered after startup together with its shared capabilities. */
function unregisterAgentProvider(id) {
    if (id === claudeAgentProvider.id || id === codexAgentProvider.id || id === antigravityAgentProvider.id) throw new Error(`Cannot unregister built-in agent provider: ${id}`);
    providers.delete(id);
    unregisterAgentProviderCapabilities(id);
}

/** Null means a custom command profile: it runs as a plain batch command. */
function findAgentProvider(agent) {
    return providers.get(agent) ?? null;
}

/** Explicit requests for an unsupported operation fail here, before any CLI process starts. */
function requireAgentProviderCapability(agent, capability) {
    const provider = findAgentProvider(agent);
    const capabilities = findAgentProviderCapabilities(agent);
    if (!provider || !capabilities || !isDeclared(capabilities[capability])) {
        const error = new Error(`Agent provider does not support ${capability}: ${agent}`);
        error.code = 'unsupported-agent-capability';
        throw error;
    }

    return provider;
}

function listAgentProviders() {
    return [...providers.values()];
}

/** Registered providers that declare the capability, in registration order. */
function agentProvidersWith(capability) {
    return listAgentProviders().filter(({ id }) => isDeclared(findAgentProviderCapabilities(id)?.[capability]));
}

// Registration order is the order account usage is polled and subscribed in.
registerAgentProvider(claudeAgentProvider);
registerAgentProvider(codexAgentProvider);
registerAgentProvider(antigravityAgentProvider);

module.exports = {
    agentProvidersWith,
    findAgentProvider,
    listAgentProviders,
    registerAgentProvider,
    requireAgentProviderCapability,
    unregisterAgentProvider,
};
