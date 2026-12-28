import { PERMISSION_MODE_OPTIONS } from '../../../shared/agent_profiles.mjs';
import { agentPermissionModes } from './agent_provider_capabilities';

export function permissionModeOptions(agent?: string) {
    if (!agent) return PERMISSION_MODE_OPTIONS;
    const modes = agentPermissionModes(agent);

    return PERMISSION_MODE_OPTIONS.filter(({ value }) => modes.includes(value));
}

export {
    BUILTIN_AGENT_PROFILES,
    DEFAULT_PERMISSION_MODE,
    MODEL_PLACEHOLDER,
    SESSION_ID_PLACEHOLDER,
    THINKING_LEVELS,
    SPEED_MODES,
    SPEED_MODE_OPTIONS,
    validateSpeedMode,
    supportsModelDiscovery,
    PERMISSION_MODES,
    PERMISSION_MODE_OPTIONS,
    buildAgentCommand,
    defaultModelForProfile,
    defaultThinkingLevelForProfile,
    findAgentProfile,
    mergeAgentProfiles,
    migrateAgentProfiles,
    supportsAgentStreaming,
    supportsPermissionMode,
    supportsSpeedMode,
    supportsThinkingLevel,
    validateAgentProfiles,
    validateAgentSelection,
    validatePermissionMode,
    validateThinkingLevel,
} from '../../../shared/agent_profiles.mjs'

export type { AgentProfile, AgentSelection, PermissionMode, PermissionModeOption, ThinkingLevel, SpeedMode } from '../../../shared/agent_profiles.mjs'
