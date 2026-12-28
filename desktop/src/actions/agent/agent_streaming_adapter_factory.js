const { requireAgentProviderCapability } = require('./providers/agent_provider_registry');

/** Creates the provider's streaming conversation adapter; agents without streaming fail before any process starts. */
function createAgentStreamingAdapter(
    agent,
    writeLine,
    onEvent,
    rootPath,
    providerConversationId = null,
    onRuntimeEvent = async () => undefined,
    executionSettings = {},
    usageTracker = null,
    taskTrackingEnabled = false,
    initialTaskList = null,
) {
    const provider = requireAgentProviderCapability(agent, 'streaming');
    const adapterOptions = {
        executionSettings,
        initialTaskList,
        onEvent,
        onRuntimeEvent,
        providerConversationId,
        rootPath,
        taskTrackingEnabled,
        usageTracker,
        writeLine,
    };

    return provider.conversation.createStreamingAdapter(adapterOptions);
}

module.exports = { createAgentStreamingAdapter };
