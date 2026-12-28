const { ClaudeStreamingAdapter } = require('../agent_claude_streaming_adapter');
const { ClaudeUsageTracker } = require('../claude_usage_tracker');
const { ClaudeUsagePoller } = require('../claude_usage_poller');
const { CLAUDE_CATALOG_ARGUMENTS, claudeCatalogProtocol, readClaudeModelCatalog } = require('../claude_model_catalog');
const { buildClaudeForkCommand, claudeForkProtocol, forkClaudeProviderSession } = require('../agent_provider_fork');
const { publishClaudeRuntimeEvent } = require('../agent_runtime_usage');
const { ClaudeBatchDecoder } = require('./claude_batch_decoder');
const { claudeMetricWindows, claudeResetObservations } = require('./claude_account_usage');

const CLAUDE_FORWARD_SUBAGENT_TEXT_VARIABLE = 'CLAUDE_CODE_FORWARD_SUBAGENT_TEXT';
const CLAUDE_TODO_TOOLS_VARIABLE = 'CLAUDE_CODE_ENABLE_TODO_TOOLS';
const CLAUDE_LOGIN_PROMPT = '/login';
const CLAUDE_AUTHENTICATION_FAILURE = 'Failed to authenticate: OAuth session expired and could not be refreshed';
// Claude reports no patch for files edited through its Bash tool unless this setting is enabled.
const CLAUDE_OUTPUT_SETTINGS = JSON.stringify({ bashEditDiffEnabled: true });
const CLAUDE_PERMISSION_ARGUMENTS = new Map([
    ['ask-for-approval', ['--permission-mode', 'acceptEdits']],
    ['approve-for-me', ['--permission-mode', 'auto']],
    ['full-access', ['--permission-mode', 'bypassPermissions']],
]);

function buildClaudeBatchCommand(command) {
    return [...command, '--print', '--verbose', '--output-format', 'stream-json', '--settings', CLAUDE_OUTPUT_SETTINGS];
}

function buildClaudeStreamingCommand(command) {
    return [
        ...buildClaudeBatchCommand(command),
        '--include-partial-messages',
        '--input-format',
        'stream-json',
        '--permission-prompt-tool',
        'stdio',
    ];
}

/** Claude resumes streaming and batch sessions alike through its command line. */
function buildClaudeResumeCommand(command, sessionId) {
    return [...command, '--resume', sessionId];
}

/**
 * Claude only forwards sub-agent text and exposes task tools when asked to. These requests travel
 * as environment variables rather than command-line flags because an older CLI exits on an unknown
 * flag but silently ignores an unknown variable.
 */
function claudeEnvironmentVariables(taskTrackingEnabled) {
    return {
        [CLAUDE_FORWARD_SUBAGENT_TEXT_VARIABLE]: '1',
        ...(taskTrackingEnabled ? { [CLAUDE_TODO_TOOLS_VARIABLE]: '1' } : {}),
    };
}

function createClaudeStreamingAdapter(options) {
    const { initialTaskList, onEvent, providerConversationId, rootPath, usageTracker, writeLine } = options;

    return new ClaudeStreamingAdapter(writeLine, onEvent, rootPath, providerConversationId, usageTracker, initialTaskList);
}

function createClaudeBatchDecoder({ initialTaskList, rootPath, usageTracker }) {
    return new ClaudeBatchDecoder(rootPath, usageTracker, initialTaskList);
}

/** A native fork continues the source session when it is synchronized through the split message; otherwise context is replayed. */
function claudeForkRequest({ messageId, providerSession }) {
    return { nativeFork: providerSession.synchronizedThroughMessageId === messageId };
}

function buildClaudeProviderForkCommand(command, request) {
    return buildClaudeForkCommand(command, request.nativeFork ? request.sourceConversationId : null);
}

function forkClaudeSession(forkProcess, request) {
    const contextInput = request.nativeFork ? '' : request.contextInput;
    if (!request.nativeFork && (typeof contextInput !== 'string' || contextInput.length === 0)) {
        throw new Error('Missing agent provider fork context');
    }

    return forkClaudeProviderSession(forkProcess, request.nativeFork ? request.sourceConversationId : null, contextInput);
}

function createClaudeUsagePoller({ onRuntimeEvent }) {
    return new ClaudeUsagePoller({ onRuntimeEvent });
}

const claudeAgentProvider = {
    id: 'claude',
    accounts: {
        buildLoginArguments: () => [CLAUDE_LOGIN_PROMPT],
        buildStatusArguments: () => ['auth', 'status'],
        directoryVariable: 'CLAUDE_CONFIG_DIR',
    },
    conversation: {
        authenticationFailure: {
            failureText: CLAUDE_AUTHENTICATION_FAILURE,
            label: 'Claude sign-in required',
            message: 'Claude sign-in expired. Log in again, then rerun the action.',
        },
        capturesTurnIds: false,
        createBatchDecoder: createClaudeBatchDecoder,
        createStreamingAdapter: createClaudeStreamingAdapter,
        createUsageTracker: (providerConversationId, usageBaseline) => new ClaudeUsageTracker(providerConversationId, usageBaseline),
        requiresAssistantItemIds: false,
    },
    execution: {
        buildBatchCommand: buildClaudeBatchCommand,
        buildStreamingCommand: buildClaudeStreamingCommand,
        buildTaskTrackingArguments: () => [],
        buildThinkingArguments: (command, thinkingLevel) => [...command, '--effort', thinkingLevel],
        environmentVariables: claudeEnvironmentVariables,
        permissionArguments: (permissionMode) => CLAUDE_PERMISSION_ARGUMENTS.get(permissionMode),
        providerThinkingLevel: (thinkingLevel) => thinkingLevel,
    },
    models: {
        catalogProtocol: claudeCatalogProtocol,
        catalogArguments: CLAUDE_CATALOG_ARGUMENTS,
        readCatalog: readClaudeModelCatalog,
    },
    sessions: {
        forkProtocol: claudeForkProtocol,
        buildForkCommand: buildClaudeProviderForkCommand,
        buildResumeCommand: buildClaudeResumeCommand,
        forkRequest: claudeForkRequest,
        forkSession: forkClaudeSession,
    },
    usage: {
        createUsagePoller: createClaudeUsagePoller,
        metricWindows: claudeMetricWindows,
        // Claude polls repeat while work happens and after each run, so their results are recorded.
        pollMode: 'repeating',
        publishRuntimeEvent: publishClaudeRuntimeEvent,
        resetObservations: claudeResetObservations,
        runtimeServiceName: 'claudeRuntimeService',
    },
};

module.exports = { claudeAgentProvider };
