const { CodexStreamingAdapter } = require('../agent_streaming_adapter');
const { CodexUsagePoller } = require('../codex_usage_poller');
const { codexCatalogProtocol, readCodexModelCatalog } = require('../codex_model_catalog');
const { codexForkProtocol, forkCodexProviderSession } = require('../agent_provider_fork');
const { publishCodexRuntimeEvent } = require('../agent_runtime_usage');
const { diagnoseCodexCacheError, isCodexCacheError } = require('../agent_codex_cache_diagnostic');
const { CodexBatchDecoder } = require('./codex_batch_decoder');
const { codexMetricWindows, codexResetObservations } = require('./codex_account_usage');

const DIRECTORY_ACCOUNT_KIND = 'directory';
const CODEX_MAX_THINKING_LEVEL = 'xhigh';
const CODEX_STREAMING_ARGUMENTS = ['app-server', '--stdio'];
// Codex may otherwise keep credentials in the shared OS credential store, which defeats directory isolation.
const CODEX_FILE_CREDENTIAL_STORE_ARGUMENTS = ['-c', 'cli_auth_credentials_store=file'];
const CODEX_CREDENTIAL_FILE_NAME = 'auth.json';
const CODEX_SERVICE_TIERS = new Map([
    ['fast', 'priority'],
    ['standard', 'default'],
]);
const CODEX_PERMISSION_ARGUMENTS = new Map([
    ['ask-for-approval', ['--sandbox', 'workspace-write', '--ask-for-approval', 'on-request']],
    ['approve-for-me', ['--sandbox', 'workspace-write', '--ask-for-approval', 'on-request', '-c', 'approvals_reviewer=auto_review']],
    ['full-access', ['--sandbox', 'danger-full-access', '--ask-for-approval', 'never']],
]);

function codexThinkingLevel(thinkingLevel) {
    return thinkingLevel === 'max' ? CODEX_MAX_THINKING_LEVEL : thinkingLevel;
}

function buildCodexThinkingCommand(command, thinkingLevel) {
    return [...command, '-c', `model_reasoning_effort=${codexThinkingLevel(thinkingLevel)}`];
}

function buildCodexSpeedArguments(speedMode, serviceTier) {
    if (typeof serviceTier !== 'string' || serviceTier.length === 0) {
        throw new Error('Explicit speed mode requires a validated provider service tier');
    }

    return [
        ...(speedMode === 'fast' ? ['-c', 'features.fast_mode=true'] : []),
        '-c', `service_tier=${JSON.stringify(serviceTier)}`,
    ];
}

function buildCodexBatchCommand(command, { searchEnabled }) {
    return [...command, ...(searchEnabled ? ['--search'] : []), 'exec', '--json'];
}

/** A streaming Codex session resumes inside the app-server protocol, so its command stays unchanged. */
function buildCodexResumeCommand(command, sessionId, streaming) {
    if (streaming) return command;
    const outputArguments = command.slice(-2);
    if (outputArguments[0] !== 'exec' || outputArguments[1] !== '--json') {
        throw new Error('Codex execution command is not structured JSON output');
    }

    return [...command.slice(0, -2), 'exec', 'resume', '--json', sessionId];
}

function credentialStoreArguments(account) {
    return account.kind === DIRECTORY_ACCOUNT_KIND ? CODEX_FILE_CREDENTIAL_STORE_ARGUMENTS : [];
}

function createCodexStreamingAdapter(options) {
    const { executionSettings, onEvent, onRuntimeEvent, providerConversationId, rootPath, taskTrackingEnabled, writeLine } = options;

    return new CodexStreamingAdapter(
        writeLine, onEvent, rootPath, providerConversationId, onRuntimeEvent, executionSettings, taskTrackingEnabled,
    );
}

/** Codex forks a thread at a turn, so the split message must carry the provider turn ID. */
function codexForkRequest({ messageId, selectedMessage }) {
    const providerTurnId = selectedMessage.providerTurnId;
    if (!providerTurnId) throw new Error(`Missing Codex provider turn for split message: ${messageId}`);

    return { nativeFork: false, providerTurnId };
}

function forkCodexSession(forkProcess, request) {
    if (typeof request.providerTurnId !== 'string' || request.providerTurnId.length === 0) {
        throw new Error('Missing agent provider turn id');
    }

    return forkCodexProviderSession(forkProcess, request.sourceConversationId, request.providerTurnId);
}

function createCodexUsagePoller({ onRuntimeEvent, terminateProcessTree }) {
    return new CodexUsagePoller({ onRuntimeEvent, terminateProcessTree });
}

/** Explains a stale Codex cache on stderr and tells the app that the CLI needs an update. */
async function diagnoseCodexStderrLine(line, executable, environment, runtimeServices, diagnose = diagnoseCodexCacheError) {
    const result = await diagnose(line, executable, environment);
    if (result.updateRequired) {
        runtimeServices.codexRuntimeService?.publishUpdateRequired(result.runningVersion, result.cacheVersion);
    }

    return result.message;
}

const codexAgentProvider = {
    id: 'codex',
    accounts: {
        buildLoginArguments: (account) => ['login', ...credentialStoreArguments(account)],
        buildStatusArguments: (account) => ['login', 'status', ...credentialStoreArguments(account)],
        directoryVariable: 'CODEX_HOME',
        isolationCredentialFile: CODEX_CREDENTIAL_FILE_NAME,
    },
    conversation: {
        capturesTurnIds: true,
        createBatchDecoder: ({ rootPath }) => new CodexBatchDecoder(rootPath),
        createStreamingAdapter: createCodexStreamingAdapter,
        requiresAssistantItemIds: true,
        stderrDiagnostic: { diagnose: diagnoseCodexStderrLine, matches: isCodexCacheError },
    },
    execution: {
        buildBatchCommand: buildCodexBatchCommand,
        buildSpeedArguments: buildCodexSpeedArguments,
        buildStreamingCommand: (command) => [...command, ...CODEX_STREAMING_ARGUMENTS],
        buildTaskTrackingArguments: (enabled) => ['-c', `tools.update_plan.enabled=${enabled}`],
        buildThinkingArguments: buildCodexThinkingCommand,
        environmentVariables: () => ({}),
        permissionArguments: (permissionMode) => CODEX_PERMISSION_ARGUMENTS.get(permissionMode),
        providerThinkingLevel: codexThinkingLevel,
        serviceTier: (speedMode) => CODEX_SERVICE_TIERS.get(speedMode),
    },
    models: {
        catalogProtocol: codexCatalogProtocol,
        catalogArguments: CODEX_STREAMING_ARGUMENTS,
        readCatalog: readCodexModelCatalog,
    },
    sessions: {
        forkProtocol: codexForkProtocol,
        buildForkCommand: (command) => command,
        buildResumeCommand: buildCodexResumeCommand,
        forkRequest: codexForkRequest,
        forkSession: forkCodexSession,
    },
    usage: {
        createUsagePoller: createCodexUsagePoller,
        metricWindows: codexMetricWindows,
        // The one Codex poll is an initial observation; Codex reports later usage inside its own protocol.
        pollMode: 'initial',
        publishRuntimeEvent: publishCodexRuntimeEvent,
        resetObservations: codexResetObservations,
        runtimeServiceName: 'codexRuntimeService',
    },
};

module.exports = { codexAgentProvider };
