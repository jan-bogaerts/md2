const {
    SESSION_ID_PLACEHOLDER,
    buildAgentCommand,
    validatePermissionMode,
    validateSpeedMode,
    validateThinkingLevel,
} = require('../../../../shared/agent_profiles.mjs');
const { agentPermissionModes, agentSupports, agentThinkingLevels } = require('../../../../shared/agent_provider_capabilities.mjs');
const { findAgentProvider } = require('./providers/agent_provider_registry');

function unsupportedError(message, code) {
    const error = new Error(message);
    error.code = code;

    return error;
}

function applyThinkingLevel(command, profile, provider, thinkingLevel) {
    const validatedThinkingLevel = validateThinkingLevel(thinkingLevel, `agent profile ${profile.name}`);
    if (validatedThinkingLevel === 'none') return command;
    if (!provider || !agentThinkingLevels(profile.name).includes(validatedThinkingLevel)) {
        throw unsupportedError(`Agent profile does not support thinking levels: ${profile.name}`, 'unsupported-thinking-level');
    }

    return provider.execution.buildThinkingArguments(command, validatedThinkingLevel);
}

function applyPermissionMode(command, profile, provider, permissionMode) {
    if (permissionMode === undefined) return command;
    const validatedPermissionMode = validatePermissionMode(permissionMode, `agent profile ${profile.name}`);
    if (!provider || !agentPermissionModes(profile.name).includes(validatedPermissionMode)) {
        throw unsupportedError(`Agent profile does not support permission modes: ${profile.name}`, 'unsupported-permission-mode');
    }

    return [...command, ...provider.execution.permissionArguments(validatedPermissionMode)];
}

function applySpeedMode(command, profile, provider, speedSettings) {
    const speedMode = speedSettings.speedMode === undefined ? 'default' : validateSpeedMode(speedSettings.speedMode, 'agent command');
    if (speedMode === 'default') return command;
    if (!provider || !agentSupports(profile.name, 'speedModes')) {
        throw unsupportedError(`Speed settings are unsupported for ${profile.name}`, 'unsupported-speed-mode');
    }

    return [...command, ...provider.execution.buildSpeedArguments(speedMode, speedSettings.serviceTier)];
}

function applyTaskTracking(command, profile, provider, taskTrackingEnabled) {
    if (!provider || !agentSupports(profile.name, 'taskTracking')) return command;

    return [...command, ...provider.execution.buildTaskTrackingArguments(taskTrackingEnabled)];
}

/** Model, thinking, permission, speed and task-tracking arguments, in that order, before the output mode. */
function buildProviderOptionCommand(profile, provider, model, thinkingLevel, permissionMode, speedSettings, taskTrackingEnabled) {
    const withThinking = applyThinkingLevel(buildAgentCommand(profile, model), profile, provider, thinkingLevel);
    const withPermission = applyPermissionMode(withThinking, profile, provider, permissionMode);
    const withSpeed = applySpeedMode(withPermission, profile, provider, speedSettings);

    return applyTaskTracking(withSpeed, profile, provider, taskTrackingEnabled);
}

/** Batch command; a custom command profile only receives its configured command and model. */
function buildAgentExecutionCommand(
    profile, model, thinkingLevel, searchEnabled = true, permissionMode = undefined, speedSettings = {},
    agentTaskTrackingEnabled = true,
) {
    const provider = findAgentProvider(profile.name);
    const command = buildProviderOptionCommand(
        profile, provider, model, thinkingLevel, permissionMode, speedSettings, agentTaskTrackingEnabled,
    );
    const outputOptions = { model, searchEnabled, thinkingLevel };

    return provider ? provider.execution.buildBatchCommand(command, outputOptions) : command;
}

function supportsAgentStreaming(profile) {
    return agentSupports(profile.name, 'streaming');
}

function buildAgentStreamingCommand(
    profile, model, thinkingLevel, permissionMode = undefined, speedSettings = {}, agentTaskTrackingEnabled = true,
) {
    const provider = findAgentProvider(profile.name);
    if (!provider || !supportsAgentStreaming(profile)) {
        throw unsupportedError(`Agent profile does not support streaming: ${profile.name}`, 'unsupported-streaming');
    }
    const command = buildProviderOptionCommand(
        profile, provider, model, thinkingLevel, permissionMode, speedSettings, agentTaskTrackingEnabled,
    );

    return provider.execution.buildStreamingCommand(command);
}

/**
 * Resume command of a provider session. A provider may resume a streaming session inside its
 * protocol instead, and then keeps the command unchanged. Custom profiles use their resume template.
 */
function buildResumeAgentCommand(profile, sessionId, executionCommand = undefined, streaming = false) {
    const provider = findAgentProvider(profile.name);
    if (provider && agentSupports(profile.name, 'resume')) {
        const command = executionCommand ?? buildAgentExecutionCommand(profile, '', 'none', false);

        return provider.sessions.buildResumeCommand(command, sessionId, streaming);
    }
    if (!profile.resumeCommand) {
        throw unsupportedError(`Agent profile does not support native resume: ${profile.name}`, 'unsupported-resume');
    }

    return profile.resumeCommand.map((argument) => argument.replaceAll(SESSION_ID_PLACEHOLDER, sessionId));
}

module.exports = {
    buildAgentExecutionCommand,
    buildAgentStreamingCommand,
    buildResumeAgentCommand,
    supportsAgentStreaming,
};
