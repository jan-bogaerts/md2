const { buildAgentExecutionCommand, buildAgentStreamingCommand } = require('./agent_commands');
const { resolveAgentConfiguration } = require('./agent_profiles.mjs');
const { findAgentProvider } = require('./providers/agent_provider_registry');

/** Prepare launch settings without reading or refreshing the model catalog. */
function resolveAgentExecution(config, selection, streaming) {
    const resolved = resolveAgentConfiguration(config, selection);
    const agentTaskTrackingEnabled = !!streaming && (config.agentTaskTrackingEnabled ?? false);
    const provider = findAgentProvider(resolved.agent);
    const hasExplicitSpeed = resolved.speedMode !== undefined && resolved.speedMode !== 'default';
    const serviceTier = hasExplicitSpeed ? provider?.execution.serviceTier?.(resolved.speedMode) : undefined;
    const speedSettings = { speedMode: resolved.speedMode, serviceTier };
    const command = streaming
        ? buildAgentStreamingCommand(
            resolved.profile, resolved.model, resolved.thinkingLevel, resolved.permissionMode, speedSettings,
            agentTaskTrackingEnabled,
        )
        : buildAgentExecutionCommand(
            resolved.profile, resolved.model, resolved.thinkingLevel,
            config.codexSearchEnabled ?? true, resolved.permissionMode, speedSettings, agentTaskTrackingEnabled,
        );
    const reasoningEffort = provider?.execution.providerThinkingLevel?.(resolved.thinkingLevel) ?? resolved.thinkingLevel;
    const executionSettings = {
        model: provider?.execution.providerModel?.(resolved.model, resolved.thinkingLevel) ?? resolved.model,
        ...(resolved.thinkingLevel !== 'none' ? { effort: reasoningEffort } : {}),
        ...(serviceTier !== undefined ? { serviceTier } : {}),
    };

    return { ...resolved, agentTaskTrackingEnabled, command, executionSettings };
}

module.exports = { resolveAgentExecution };
