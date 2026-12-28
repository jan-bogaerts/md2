import * as agentProfiles from '../../../../shared/agent_profiles.mjs';
import agentCommands from './agent_commands.js';
import {
    resolveAgentSelectionState,
    selectAgent,
    resolveAgentSettings,
} from '../../../../shared/agent_selection.mjs';
import { resolveAgentAccount, resolveAgentAccounts } from '../../../../shared/agent_accounts.mjs';

export const {
    BUILTIN_AGENT_PROFILES,
    DEFAULT_AGENT_PROFILE_NAME,
    DEFAULT_PERMISSION_MODE,
    MODEL_PLACEHOLDER,
    SESSION_ID_PLACEHOLDER,
    THINKING_LEVELS,
    PERMISSION_MODES,
    PERMISSION_MODE_OPTIONS,
    buildAgentCommand,
    defaultModelForProfile,
    defaultThinkingLevelForProfile,
    findAgentProfile,
    mergeAgentProfiles,
    migrateAgentProfiles,
    normalizeAgentProfiles,
    supportsPermissionMode,
    supportsThinkingLevel,
    supportsSpeedMode,
    validateAgentProfiles,
    validateAgentSelection,
    validatePermissionMode,
    validateThinkingLevel,
} = agentProfiles;

export const {
    buildAgentExecutionCommand,
    buildAgentStreamingCommand,
    buildResumeAgentCommand,
    supportsAgentStreaming,
} = agentCommands;

export function resolveAgentConfiguration(config, selection = {}) {
    const profiles = config.agentProfiles ?? [];
    if (!config.agentSelection) throw new Error('Missing desktop agent selection');
    const configuredSelection = resolveAgentSelectionState(config.agentSelection, profiles);
    const agent = selection.agent ?? configuredSelection.activeAgent;
    const profile = findAgentProfile(profiles, agent);
    if (!profile) throw new Error(`Unknown agent profile: ${agent}`);
    const remembered = resolveAgentSettings(agent, profiles, [configuredSelection]);
    const model = (selection.model ?? remembered.model) || defaultModelForProfile(profile);
    const thinkingLevel = selection.thinkingLevel ?? remembered.thinkingLevel;
    const speedMode = selection.speedMode === undefined ? remembered.speedMode : selection.speedMode;
    const permissionMode = selection.permissionMode !== undefined
        ? selection.permissionMode
        : supportsPermissionMode(profile)
            ? selectAgent(configuredSelection, agent, profiles).permissionMode
            : undefined;
    validateAgentSelection(profiles, {
        agent,
        ...(selection.accountId !== undefined ? { accountId: selection.accountId } : {}),
        model,
        ...(permissionMode !== undefined ? { permissionMode } : {}),
        thinkingLevel,
        ...(speedMode !== undefined ? { speedMode } : {}),
    }, 'desktop config');
    const account = resolveAgentAccount(
        resolveAgentAccounts(config.agentAccounts, 'desktop config'),
        agent,
        selection.accountId,
        remembered.accountId,
    );

    return {
        ...(account ? { account, accountId: account.id } : {}),
        agent,
        model,
        ...(permissionMode !== undefined ? { permissionMode } : {}),
        profile,
        thinkingLevel,
        ...(speedMode !== undefined ? { speedMode } : {}),
    };
}
