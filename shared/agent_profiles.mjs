import { supportsAgentAccounts } from './agent_accounts.mjs';
import { agentPermissionModes, agentSupports, agentThinkingLevels } from './agent_provider_capabilities.mjs';

export const MODEL_PLACEHOLDER = '{{model}}'
export const SESSION_ID_PLACEHOLDER = '{{sessionId}}'
export const THINKING_LEVELS = ['none', 'low', 'medium', 'high', 'max']
export const DEFAULT_AGENT_PROFILE_NAME = 'codex'
export const PERMISSION_MODES = ['ask-for-approval', 'approve-for-me', 'full-access']
export const DEFAULT_PERMISSION_MODE = 'ask-for-approval'
export const PERMISSION_MODE_OPTIONS = [
    {
        description: 'Ask before commands or file changes cross the normal approval boundary.',
        label: 'Ask for approval',
        value: 'ask-for-approval',
    },
    {
        description: 'Let the provider safety reviewer approve changes automatically.',
        label: 'Approve for me',
        value: 'approve-for-me',
    },
    {
        description: 'Disable the normal approval boundary and allow unrestricted access.',
        label: 'Full access — disables approvals',
        value: 'full-access',
    },
]

export const BUILTIN_AGENT_PROFILES = [
    {
        command: ['codex'],
        defaultModel: 'gpt-6-sol',
        defaultThinkingLevel: 'medium',
        modelArgument: '--model',
        models: ['gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5'],
        name: 'codex',
    },
    {
        command: ['claude'],
        defaultModel: 'default',
        defaultThinkingLevel: 'medium',
        modelArgument: '--model',
        models: ['default', 'sonnet', 'fable', 'opus', 'haiku'],
        name: 'claude',
    },
    {
        command: ['agy'],
        defaultModel: 'default',
        defaultThinkingLevel: 'none',
        models: ['default'],
        name: 'antigravity',
    },
]

function requireString(value, fieldName) {
    if (typeof value !== 'string' || value.length === 0) throw new Error(`Missing agent profile field: ${fieldName}`)

    return value
}

function readOptionalString(value, fieldName) {
    if (value === undefined) return undefined
    if (typeof value !== 'string') throw new Error(`Invalid agent profile field: ${fieldName}`)

    return value
}

function readOptionalPositiveNumber(value, fieldName) {
    if (value === undefined) return undefined
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        throw new Error(`Invalid agent profile field: ${fieldName}`)
    }

    return value
}

function readCommand(value, fieldName) {
    if (!Array.isArray(value)) throw new Error(`Invalid agent profile field: ${fieldName}`)
    if (value.length === 0) throw new Error(`Empty agent profile field: ${fieldName}`)

    return value.map((argument, index) => requireString(argument, `${fieldName}[${index}]`))
}

function validateAgentProfile(profile, index, names) {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new Error(`Invalid agent profile: ${index}`)
    const name = requireString(profile.name, `desktop.agentProfiles[${index}].name`)
    if (names.has(name)) throw new Error(`Duplicate agent profile: ${name}`)

    const defaultModel = readOptionalString(profile.defaultModel, `desktop.agentProfiles[${index}].defaultModel`)
    const monthlySubscriptionCostUsd = readOptionalPositiveNumber(
        profile.monthlySubscriptionCostUsd,
        `desktop.agentProfiles[${index}].monthlySubscriptionCostUsd`,
    )
    const defaultThinkingLevel = validateThinkingLevel(
        profile.defaultThinkingLevel,
        `desktop.agentProfiles[${index}].defaultThinkingLevel`,
    )
    if (!supportsThinkingLevel({ name }, defaultThinkingLevel)) {
        throw new Error(`Agent profile does not support default thinking level ${defaultThinkingLevel}: ${name}`)
    }

    const validated = {
        command: readCommand(profile.command, `desktop.agentProfiles[${index}].command`),
        ...(defaultModel !== undefined ? { defaultModel } : {}),
        defaultThinkingLevel,
        ...(profile.modelArgument !== undefined ? { modelArgument: requireString(profile.modelArgument, `desktop.agentProfiles[${index}].modelArgument`) } : {}),
        ...(monthlySubscriptionCostUsd !== undefined ? { monthlySubscriptionCostUsd } : {}),
        models: profile.models ?? [],
        name,
        ...(profile.resumeCommand !== undefined ? { resumeCommand: readCommand(profile.resumeCommand, `desktop.agentProfiles[${index}].resumeCommand`) } : {}),
    }
    names.add(name)

    return validated
}

export function validateAgentProfiles(value) {
    if (!Array.isArray(value)) throw new Error('Missing config field: desktop.agentProfiles')

    const names = new Set()

    return value.map((profile, index) => validateAgentProfile(profile, index, names))
}

/** Adds required fields introduced after legacy desktop profiles were persisted. */
export function migrateAgentProfiles(value) {
    if (!Array.isArray(value)) return value

    return value.map((profile) => profile && typeof profile === 'object' && !Array.isArray(profile)
        && profile.defaultThinkingLevel === undefined
        ? { ...profile, defaultThinkingLevel: 'none' }
        : profile)
}

// Tolerant variant for reading persisted config: invalid entries are dropped instead of
// failing app startup, and built-in profiles missing from the saved list are appended, so a
// newly added provider appears while saved overrides and their order stay intact.
export function normalizeAgentProfiles(value) {
    if (!Array.isArray(value)) return structuredClone(BUILTIN_AGENT_PROFILES)

    const names = new Set()
    const profiles = []
    for (const [index, profile] of migrateAgentProfiles(value).entries()) {
        try {
            profiles.push(validateAgentProfile(profile, index, names))
        } catch {
            // drop the invalid profile
        }
    }

    const missingBuiltInProfiles = BUILTIN_AGENT_PROFILES.filter(({ name }) => !names.has(name))

    return [...profiles, ...structuredClone(missingBuiltInProfiles)]
}

export function mergeAgentProfiles(profiles) {
    const byName = new Map()
    for (const profile of BUILTIN_AGENT_PROFILES) byName.set(profile.name, profile)
    for (const profile of profiles) byName.set(profile.name, profile)

    return [...byName.values()]
}

export function findAgentProfile(profiles, name) {
    return mergeAgentProfiles(profiles).find((profile) => profile.name === name) ?? null
}

export function validateAgentSelection(profiles, selection, source) {
    const profile = findAgentProfile(profiles, selection.agent)
    if (!profile) {
        // Tag with a routing code so callers map the failure to a control without inspecting text.
        const error = new Error(`Unknown agent profile in ${source}: ${selection.agent}`)
        error.code = 'unknown-agent'
        throw error
    }
    if (selection.thinkingLevel !== undefined) {
        const thinkingLevel = validateThinkingLevel(selection.thinkingLevel, source)
        if (!supportsThinkingLevel(profile, thinkingLevel)) {
            const error = new Error(`Agent profile does not support thinking level ${thinkingLevel}: ${profile.name}`)
            error.code = 'unsupported-thinking-level'
            throw error
        }
    }
    if (selection.permissionMode !== undefined) {
        validatePermissionMode(selection.permissionMode, source)
        if (!agentPermissionModes(profile.name).includes(selection.permissionMode)) {
            const error = new Error(`Agent profile does not support permission modes: ${profile.name}`)
            error.code = 'unsupported-permission-mode'
            throw error
        }
    }
    if (selection.speedMode !== undefined) {
        const speedMode = validateSpeedMode(selection.speedMode, source);
        if (speedMode !== 'default' && !supportsSpeedMode(profile)) {
            const error = new Error(`Agent profile does not support speed settings: ${profile.name}`);
            error.code = 'unsupported-speed-mode';
            throw error;
        }
    }
    if (selection.accountId !== undefined && !supportsAgentAccounts(profile.name)) {
        const error = new Error(`Agent profile does not support accounts: ${profile.name}`);
        error.code = 'unsupported-account';
        throw error;
    }
}

export const SPEED_MODES = ['default', 'standard', 'fast'];
export const SPEED_MODE_OPTIONS = [
    { value: 'default', label: 'Provider default' },
    { value: 'standard', label: 'Standard' },
    { value: 'fast', label: 'Fast' },
];

export function validateSpeedMode(value, source) {
    if (!SPEED_MODES.includes(value)) {
        const error = new Error(`Invalid speed mode in ${source}: ${String(value)}`);
        error.code = 'invalid-speed-mode';
        throw error;
    }

    return value;
}

export function supportsModelDiscovery(profile) {
    return agentSupports(profile.name, 'modelDiscovery');
}

/** Explicit speed modes other than `default` need a provider that declares speed support. */
export function supportsSpeedMode(profile) {
    return agentSupports(profile.name, 'speedModes');
}

export function supportsPermissionMode(profile) {
    return agentPermissionModes(profile.name).length > 0;
}

/** `none` is always supported because it adds no provider arguments. */
export function supportsThinkingLevel(profile, thinkingLevel) {
    const validatedThinkingLevel = validateThinkingLevel(thinkingLevel, `agent profile ${profile.name}`)

    return validatedThinkingLevel === 'none' || agentThinkingLevels(profile.name).includes(validatedThinkingLevel)
}

/** Streaming needs a provider conversation protocol; custom command profiles run as batch commands. */
export function supportsAgentStreaming(profile) {
    return agentSupports(profile.name, 'streaming')
}

export function validatePermissionMode(value, source) {
    if (typeof value !== 'string' || !PERMISSION_MODES.includes(value)) {
        const error = new Error(`Invalid permission mode in ${source}: ${String(value)}`)
        error.code = 'invalid-permission-mode'
        throw error
    }

    return value
}

export function validateThinkingLevel(value, source) {
    if (typeof value !== 'string' || !THINKING_LEVELS.includes(value)) {
        const error = new Error(`Invalid thinking level in ${source}: ${String(value)}`)
        error.code = 'invalid-thinking-level'
        throw error
    }

    return value
}

export function defaultModelForProfile(profile) {
    if (profile.defaultModel !== undefined) return profile.defaultModel

    return profile.models?.[0] ?? ''
}

export function defaultThinkingLevelForProfile(profile) {
    return validateThinkingLevel(profile.defaultThinkingLevel, `agent profile ${profile.name}.defaultThinkingLevel`)
}

export function buildAgentCommand(profile, model) {
    if (model.length === 0) return [...profile.command]
    if (profile.command.some((argument) => argument.includes(MODEL_PLACEHOLDER))) {
        return profile.command.map((argument) => argument.replaceAll(MODEL_PLACEHOLDER, model))
    }
    if (profile.modelArgument && profile.modelArgument.length > 0) return [...profile.command, profile.modelArgument, model]

    return [...profile.command]
}

