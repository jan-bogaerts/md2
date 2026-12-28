const DEFAULT_AGENT_TASK_TRACKING_ENABLED = false;
const DEFAULT_CODEX_SEARCH_ENABLED = true;
const DEFAULT_DIFF_VIEW_TYPE = 'split';
const DEFAULT_EDITOR_COMMAND = 'code -g "{{file}}:{{line}}"';
const DEFAULT_MERGE_CONFLICT_RESOLVER_COMMAND = '';
const DEFAULT_REMOTE_CONTROL_PORT = 20877;
const DESKTOP_CONFIG_STORE_KEY = 'desktopConfig';
const {
    BUILTIN_AGENT_PROFILES,
    migrateAgentProfiles,
    normalizeAgentProfiles,
    validateAgentProfiles,
} = require('../actions/agent/agent_profiles.mjs');
const {
    DEFAULT_AGENT_SELECTION,
    resolveAgentSelectionState,
    validateAgentSelectionState,
} = require('../actions/agent/agent_selection.mjs');
const {
    DEFAULT_AGENT_ACCOUNTS,
    normalizeAgentAccounts,
    resolveAgentAccount,
    validateAgentAccounts,
} = require('../actions/agent/agent_accounts.mjs');

const DEFAULT_DESKTOP_AGENT_SELECTION = DEFAULT_AGENT_SELECTION;
const DEFAULT_DESKTOP_AGENT = DEFAULT_AGENT_SELECTION.activeAgent;
const DEFAULT_DESKTOP_PERMISSION_MODE = DEFAULT_AGENT_SELECTION.permissionMode;
const DEFAULT_DESKTOP_MODEL = DEFAULT_AGENT_SELECTION.settingsByAgent[DEFAULT_DESKTOP_AGENT].model;
const DEFAULT_DESKTOP_THINKING_LEVEL = DEFAULT_AGENT_SELECTION.settingsByAgent[DEFAULT_DESKTOP_AGENT].thinkingLevel;

function requireString(value, fieldName, allowEmpty = false) {
    if (typeof value !== 'string' || (!allowEmpty && value.length === 0)) {
        throw new Error(`Missing config field: desktop.${fieldName}`);
    }

    return value;
}

/** Rejects remembered account selections that are unknown, cross-agent, or set on a custom profile. */
function validateSelectedAccounts(agentSelection, agentAccounts) {
    for (const [agent, { accountId }] of Object.entries(agentSelection.settingsByAgent)) {
        resolveAgentAccount(agentAccounts, agent, accountId);
    }
}

function validateDesktopConfig(values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('Missing desktop config');
    const editorCommand = requireString(values.editorCommand, 'editorCommand');
    if (!editorCommand.includes('{{file}}')) throw new Error('Config field desktop.editorCommand requires {{file}} placeholder');
    const mergeConflictResolverCommand = requireString(values.mergeConflictResolverCommand, 'mergeConflictResolverCommand', true);
    if (mergeConflictResolverCommand.length > 0 && !mergeConflictResolverCommand.includes('{{file}}')) {
        throw new Error('Config field desktop.mergeConflictResolverCommand requires {{file}} placeholder when configured');
    }
    if (typeof values.codexSearchEnabled !== 'boolean') throw new Error('Missing config field: desktop.codexSearchEnabled');
    if (values.diffViewType !== 'split' && values.diffViewType !== 'unified') {
        throw new Error('Config field desktop.diffViewType must be split or unified');
    }
    if (typeof values.agentTaskTrackingEnabled !== 'boolean') throw new Error('Missing config field: desktop.agentTaskTrackingEnabled');
    if (!Number.isInteger(values.remoteControlPort) || values.remoteControlPort < 1 || values.remoteControlPort > 65535) {
        throw new Error('Config field desktop.remoteControlPort must be an integer from 1 through 65535');
    }

    const agentSelection = validateAgentSelectionState(values.agentSelection, 'desktop.agentSelection');
    const agentAccounts = validateAgentAccounts(values.agentAccounts, 'desktop.agentAccounts');
    validateSelectedAccounts(agentSelection, agentAccounts);

    return {
        agentSelection,
        agentAccounts,
        agentProfiles: validateAgentProfiles(migrateAgentProfiles(values.agentProfiles)),
        agentTaskTrackingEnabled: values.agentTaskTrackingEnabled,
        codexSearchEnabled: values.codexSearchEnabled,
        diffViewType: values.diffViewType,
        editorCommand,
        mergeConflictResolverCommand,
        remoteControlPort: values.remoteControlPort,
    };
}

function resolveAppUrl(env = process.env) {
    if (!env.MD2_APP_URL) throw new Error('MD2_APP_URL is required for the unpackaged renderer');

    return env.MD2_APP_URL;
}

function originFromUrl(url) {
    return new URL(url).origin;
}

function resolveBridgeAllowedOrigins(config, appUrl = resolveAppUrl()) {
    if (Array.isArray(config.bridgeAllowedOrigins) && config.bridgeAllowedOrigins.length > 0) {
        return config.bridgeAllowedOrigins.map((origin) => {
            if (typeof origin !== 'string' || origin.length === 0) throw new Error('Invalid bridgeAllowedOrigins entry');

            return origin;
        });
    }

    return [originFromUrl(appUrl)];
}

function resolveDesktopConfig(env = process.env) {
    // Clone so the MD2_AGENT override below cannot mutate the shared built-in constant.
    const agentProfiles = structuredClone(BUILTIN_AGENT_PROFILES);
    if (env.MD2_AGENT) {
        const defaultProfile = agentProfiles.find((profile) => profile.name === DEFAULT_DESKTOP_AGENT);
        defaultProfile.command = [env.MD2_AGENT];
    }
    const bridgeAllowedOrigins = env.MD2_BRIDGE_ALLOWED_ORIGINS
        ? env.MD2_BRIDGE_ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()).filter((origin) => origin.length > 0)
        : null;

    return {
        agentSelection: structuredClone(DEFAULT_DESKTOP_AGENT_SELECTION),
        agentAccounts: structuredClone(DEFAULT_AGENT_ACCOUNTS),
        agentProfiles,
        agentTaskTrackingEnabled: DEFAULT_AGENT_TASK_TRACKING_ENABLED,
        codexSearchEnabled: DEFAULT_CODEX_SEARCH_ENABLED,
        diffViewType: DEFAULT_DIFF_VIEW_TYPE,
        editorCommand: DEFAULT_EDITOR_COMMAND,
        mergeConflictResolverCommand: DEFAULT_MERGE_CONFLICT_RESOLVER_COMMAND,
        ...(bridgeAllowedOrigins ? { bridgeAllowedOrigins } : {}),
        remoteControlPort: DEFAULT_REMOTE_CONTROL_PORT,
    };
}

function readStoredDesktopConfig(store) {
    return store.get(DESKTOP_CONFIG_STORE_KEY) || {};
}

function removeObsoletePermissionFields(value) {
    return Object.fromEntries(Object.entries(value).filter(([fieldName]) => (
        fieldName !== 'accessLevel'
        && fieldName !== 'agent'
        && fieldName !== 'approvalPolicy'
        && fieldName !== 'model'
        && fieldName !== 'permissionMode'
        && fieldName !== 'thinkingLevel'
    )));
}

function migrateStoredAgentSelection(stored) {
    if (stored.agentSelection !== undefined) return stored;
    const activeAgent = typeof stored.agent === 'string' && stored.agent.length > 0
        ? stored.agent
        : DEFAULT_DESKTOP_AGENT;
    const model = typeof stored.model === 'string' ? stored.model : DEFAULT_DESKTOP_MODEL;
    const permissionMode = typeof stored.permissionMode === 'string'
        ? stored.permissionMode
        : DEFAULT_DESKTOP_PERMISSION_MODE;
    const thinkingLevel = typeof stored.thinkingLevel === 'string'
        ? stored.thinkingLevel
        : DEFAULT_DESKTOP_THINKING_LEVEL;

    const hasStoredAgentSettings = stored.model !== undefined || stored.thinkingLevel !== undefined;
    const settingsByAgent = hasStoredAgentSettings ? { [activeAgent]: { model, thinkingLevel } } : {};

    return { ...removeObsoletePermissionFields(stored), agentSelection: { activeAgent, permissionMode, settingsByAgent } };
}

function applyDefaultAgentProfileModels(agentProfiles) {
    if (!Array.isArray(agentProfiles)) return agentProfiles;

    return agentProfiles.map((profile) => {
        if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return profile;

        const modelsAreMissing = profile.models === undefined || (Array.isArray(profile.models) && profile.models.length === 0);
        if (!modelsAreMissing) return profile;

        const builtInProfile = BUILTIN_AGENT_PROFILES.find(({ name }) => name === profile.name);
        if (!builtInProfile) return profile;

        return { ...profile, models: builtInProfile.models };
    });
}

function readDesktopConfig(store, env = process.env) {
    const stored = readStoredDesktopConfig(store);
    const storedValues = migrateStoredAgentSelection(stored);
    const resolved = { ...resolveDesktopConfig(env), ...storedValues };
    const profilesWithDefaultModels = applyDefaultAgentProfileModels(resolved.agentProfiles);
    const agentProfiles = normalizeAgentProfiles(profilesWithDefaultModels);
    if (env.MD2_AGENT) {
        const defaultProfile = agentProfiles.find((profile) => profile.name === DEFAULT_DESKTOP_AGENT);
        if (defaultProfile) defaultProfile.command = [env.MD2_AGENT];
    }

    const agentSelection = resolveAgentSelectionState(resolved.agentSelection, agentProfiles);
    if (JSON.stringify(storedValues) !== JSON.stringify(stored)) {
        store.set(DESKTOP_CONFIG_STORE_KEY, { ...storedValues, agentSelection });
    }
    // Saved accounts stay untouched in the store until the user saves the configuration again.
    const { accounts: agentAccounts, warnings } = normalizeAgentAccounts(resolved.agentAccounts, 'desktop.agentAccounts');

    const accountWarnings = warnings.length > 0 ? { agentAccountWarnings: warnings } : {};

    return { ...resolved, agentAccounts, ...accountWarnings, agentProfiles, agentSelection };
}

function writeDesktopConfig(store, values) {
    const storedValues = removeObsoletePermissionFields(readStoredDesktopConfig(store));
    const next = { ...storedValues, ...values };
    store.set(DESKTOP_CONFIG_STORE_KEY, next);

    return next;
}

function saveDesktopConfig(store, values, env = process.env) {
    const normalized = validateDesktopConfig(values);
    writeDesktopConfig(store, normalized);

    return validateDesktopConfig(readDesktopConfig(store, env));
}

module.exports = {
    DEFAULT_DESKTOP_AGENT,
    DEFAULT_DESKTOP_PERMISSION_MODE,
    DEFAULT_DESKTOP_MODEL,
    DEFAULT_DESKTOP_THINKING_LEVEL,
    DEFAULT_DESKTOP_AGENT_SELECTION,
    DEFAULT_AGENT_TASK_TRACKING_ENABLED,
    DEFAULT_CODEX_SEARCH_ENABLED,
    DEFAULT_DIFF_VIEW_TYPE,
    DEFAULT_EDITOR_COMMAND,
    DEFAULT_MERGE_CONFLICT_RESOLVER_COMMAND,
    DEFAULT_REMOTE_CONTROL_PORT,
    DESKTOP_CONFIG_STORE_KEY,
    readDesktopConfig,
    resolveBridgeAllowedOrigins,
    resolveDesktopConfig,
    resolveAppUrl,
    saveDesktopConfig,
    validateDesktopConfig,
    writeDesktopConfig,
};
