/**
 * Capability declarations of the registered agent providers, shared by the app and the desktop.
 * A provider ID equals the name of its built-in agent profile. A profile without a registered
 * provider is a custom command profile: it runs as a plain batch command and supports nothing else.
 *
 * The desktop provider registry validates that every capability declared here has an implementation.
 */

const ALL_THINKING_LEVELS = ['low', 'medium', 'high', 'max'];
const ALL_PERMISSION_MODES = ['ask-for-approval', 'approve-for-me', 'full-access'];

export const BUILTIN_AGENT_PROVIDER_CAPABILITIES = [
    {
        id: 'codex',
        label: 'Codex',
        accountUsage: true,
        accounts: true,
        cliUpdateBeforeCatalogRefresh: true,
        compaction: true,
        fork: true,
        modelDiscovery: true,
        permissionModes: ALL_PERMISSION_MODES,
        resume: true,
        speedModes: true,
        streaming: true,
        taskTracking: true,
        thinkingLevels: ALL_THINKING_LEVELS,
    },
    {
        id: 'claude',
        label: 'Claude',
        accountUsage: true,
        accounts: true,
        cliUpdateBeforeCatalogRefresh: false,
        compaction: true,
        fork: true,
        modelDiscovery: true,
        permissionModes: ALL_PERMISSION_MODES,
        resume: true,
        speedModes: false,
        streaming: true,
        taskTracking: true,
        thinkingLevels: ALL_THINKING_LEVELS,
    },
    {
        id: 'antigravity',
        label: 'Antigravity',
        accounts: true,
        initialAccountOnly: true,
        accountUsage: true,
        cliUpdateBeforeCatalogRefresh: true,
        modelDiscovery: true,
        permissionModes: ['ask-for-approval', 'full-access'],
        resume: true,
        streaming: true,
        fork: true,
        taskTracking: true,
        thinkingLevels: ['low', 'medium', 'high'],
    },
];

const BOOLEAN_CAPABILITIES = [
    'accountUsage',
    'accounts',
    'cliUpdateBeforeCatalogRefresh',
    'compaction',
    'fork',
    'initialAccountOnly',
    'modelDiscovery',
    'resume',
    'speedModes',
    'streaming',
    'taskTracking',
];
const LIST_CAPABILITIES = { permissionModes: ALL_PERMISSION_MODES, thinkingLevels: ALL_THINKING_LEVELS };

const providers = new Map();

function requireCapabilityString(value, fieldName) {
    if (typeof value !== 'string' || value.length === 0) throw new Error(`Invalid agent provider field: ${fieldName}`);

    return value;
}

function readBooleanCapability(capabilities, name) {
    const value = capabilities[name] ?? false;
    if (typeof value !== 'boolean') throw new Error(`Invalid agent provider capability ${name}: ${capabilities.id}`);

    return value;
}

function readListCapability(capabilities, name, allowed) {
    const value = capabilities[name] ?? [];
    if (!Array.isArray(value) || value.some((entry) => !allowed.includes(entry))) {
        throw new Error(`Invalid agent provider capability ${name}: ${capabilities.id}`);
    }

    return [...value];
}

/** Returns a frozen, complete copy: omitted capabilities are unsupported. */
function validateAgentProviderCapabilities(capabilities) {
    if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) {
        throw new Error('Invalid agent provider capabilities');
    }
    const id = requireCapabilityString(capabilities.id, 'id');
    const label = requireCapabilityString(capabilities.label, `${id}.label`);
    const booleans = Object.fromEntries(BOOLEAN_CAPABILITIES.map((name) => [name, readBooleanCapability(capabilities, name)]));
    const lists = Object.fromEntries(Object.entries(LIST_CAPABILITIES)
        .map(([name, allowed]) => [name, Object.freeze(readListCapability(capabilities, name, allowed))]));

    return Object.freeze({ id, label, ...booleans, ...lists });
}

/** Registers a provider's capabilities; IDs are unique. */
export function registerAgentProviderCapabilities(capabilities) {
    const validated = validateAgentProviderCapabilities(capabilities);
    if (providers.has(validated.id)) throw new Error(`Duplicate agent provider: ${validated.id}`);
    providers.set(validated.id, validated);

    return validated;
}

/** Removes a registered provider. Built-in providers stay registered. */
export function unregisterAgentProviderCapabilities(id) {
    if (BUILTIN_AGENT_PROVIDER_CAPABILITIES.some((capabilities) => capabilities.id === id)) {
        throw new Error(`Cannot unregister built-in agent provider: ${id}`);
    }
    providers.delete(id);
}

/** Null means the agent is a custom command profile without provider capabilities. */
export function findAgentProviderCapabilities(id) {
    return providers.get(id) ?? null;
}

export function listAgentProviderCapabilities() {
    return [...providers.values()];
}

/** True when the agent's registered provider declares the boolean capability. */
export function agentSupports(agent, capability) {
    if (!BOOLEAN_CAPABILITIES.includes(capability)) throw new Error(`Unknown agent provider capability: ${capability}`);

    return providers.get(agent)?.[capability] === true;
}

export function agentThinkingLevels(agent) {
    return providers.get(agent)?.thinkingLevels ?? [];
}

export function agentPermissionModes(agent) {
    return providers.get(agent)?.permissionModes ?? [];
}

/** Providers whose capability is declared, in registration order. */
export function agentProvidersSupporting(capability) {
    return listAgentProviderCapabilities().filter(({ id }) => agentSupports(id, capability));
}

export function agentProviderLabel(agent) {
    return providers.get(agent)?.label ?? agent;
}

for (const capabilities of BUILTIN_AGENT_PROVIDER_CAPABILITIES) registerAgentProviderCapabilities(capabilities);
