const { AntigravityBatchDecoder } = require('./antigravity_batch_decoder');
const { AntigravityStreamingAdapter } = require('../agent_antigravity_streaming_adapter');
const { AntigravityUsageTracker } = require('../antigravity_usage_tracker');
const { formatRequest, readCatalog, settleResponse } = require('../antigravity_acp');
const { forkProtocol, forkRequest, forkSession } = require('../antigravity_fork');
const { antigravityUsage } = require('./antigravity_account_usage');

const SIGN_IN_PATTERN = /not signed in|unauthenticated|sign-in expired|login expired|run agy login/iu;
const EFFORT_SUFFIX_PATTERN = /-(?:low|medium|high|xhigh)$/u;

/** An explicit effort replaces the effort encoded in a model variant ID, in batch and ACP sessions alike. */
function providerModel(model, thinkingLevel) {
    return thinkingLevel === 'none' ? model : model.replace(EFFORT_SUFFIX_PATTERN, '');
}

function buildBatchCommand(command, { model, thinkingLevel }) {
    const modelId = providerModel(model, thinkingLevel);
    const modelArguments = modelId && modelId !== 'default' ? ['--model', modelId] : [];
    const effortArguments = thinkingLevel !== 'none' ? ['--effort', thinkingLevel] : [];

    return [...command, ...modelArguments, ...effortArguments, '--input-format', 'stream-json', '--output-format', 'stream-json'];
}

const antigravityAgentProvider = {
    id: 'antigravity',
    accounts: {
        buildLoginArguments: () => ['login'],
        buildStatusArguments: () => ['login', '--status'],
        directoryVariable: null,
    },
    execution: {
        batchInput: (content) => `${JSON.stringify({ event: 'user', message: { content } })}\n`,
        buildBatchCommand,
        buildStreamingCommand: ([executable, ...args]) => [executable, 'acp', ...args],
        buildThinkingArguments: (command) => command,
        buildTaskTrackingArguments: () => [],
        permissionArguments: (mode) => mode === 'full-access' ? ['--dangerously-skip-permissions'] : [],
        providerModel,
    },
    conversation: {
        createBatchDecoder: (options) => new AntigravityBatchDecoder(options),
        createStreamingAdapter: (options) => new AntigravityStreamingAdapter(options),
        createUsageTracker: (id, baseline) => new AntigravityUsageTracker(id, baseline),
        stderrDiagnostic: {
            matches: (line) => SIGN_IN_PATTERN.test(line),
            diagnose: () => 'Antigravity sign-in required. Run agy login.',
        },
    },
    models: { catalogArguments: ['acp'], catalogProtocol: { formatRequest, settleResponse }, readCatalog },
    sessions: {
        buildResumeCommand: (command, id, streaming) => streaming ? command : [...command, '--conversation', id],
        buildForkCommand: (command) => command,
        forkProtocol,
        forkRequest,
        forkSession,
    },
    usage: antigravityUsage,
};

module.exports = { antigravityAgentProvider };
