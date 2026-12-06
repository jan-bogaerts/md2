const { JsonLineBuffer } = require('./agent_event_utils');
const { ClaudeUsageTracker } = require('./claude_usage_tracker');
const { createAgentProviderProtocolParser } = require('./agent_provider_protocol');
const { createAgentStreamingAdapter } = require('./agent_streaming_adapter');
const { AgentStreamingEventPublisher } = require('./agent_streaming_event_publisher');
const { createPhaseTracker } = require('./agent_conversation_phases');
const { findProviderSession } = require('./agent_conversation');
const { createProviderEventEntryIndexes } = require('./agent_run_transcript');

/**
 * The single place agent run status is derived for consumers: every emitted event carries the status the
 * conversation holds right now. Handlers call `transitionConversationStatus` before they emit, so provider
 * traffic during a pending question or approval reports `waitingForInput` instead of `running`.
 */
function emitRunEvent(run, event) {
    if (!run.onEvent) return;

    // `agentEvent` carries the timer too so the chat log tooltip stays fresh during a long
    // uninterrupted run, when no status transition happens to publish it.
    const timer = event.type === 'state' || event.type === 'agentEvent' ? run.conversation.timer : undefined;
    run.onEvent({ ...event, ...(timer ? { timer } : {}), runId: run.id, status: run.conversation.status });
}

function hasPendingInteraction(run) {
    return run.waitingForQuestion || run.pendingApprovals.size > 0;
}

function writeJsonLine(stream, message) {
    return new Promise((resolve, reject) => {
        stream.write(`${JSON.stringify(message)}\n`, (error) => {
            if (error) {
                reject(error);
                return;
            }

            resolve();
        });
    });
}

/**
 * The mutable state for one agent turn. `AgentRunnerService` keeps these in `processes` keyed by run id,
 * and `persistCheckpoint` spreads the whole object into the persistence layer, so the field set is a contract.
 */
function createRun({
    accountId,
    agent,
    child,
    conversation,
    environment,
    executable,
    id,
    nextSequence,
    onComplete,
    onCompletionError,
    onEvent,
    reference,
    request,
    rootPath,
    startedAt,
    streaming,
}) {
    const { promise: closed, resolve: resolveClosed } = Promise.withResolvers();
    const lastEntry = request.conversation?.entries.at(-1);
    const restoredQuestions = request.compactOnly && request.conversation.status === 'waitingForInput'
        && lastEntry?.kind === 'event' && lastEntry.type === 'agentQuestion' ? lastEntry.questions : null;

    return {
        accountId,
        providerEventEntryIndexes: createProviderEventEntryIndexes(conversation.entries),
        agent,
        assistantItemIndex: 0,
        assistantItems: new Map(),
        cancelled: false,
        child,
        changedPaths: new Set(),
        closed,
        claudeUsageTracker: null,
        conversation,
        codexCacheErrorReported: false,
        claudeAuthenticationFailureEntryIndex: null,
        currentAssistantEntryIndex: null,
        currentAssistantMessageId: null,
        environment,
        executable,
        finishForced: false,
        finishTimeout: null,
        id,
        missingSession: false,
        nextSequence,
        onComplete,
        onCompletionError,
        onEvent,
        interactionWrites: Promise.resolve(),
        liveTurnUsage: null,
        pendingQuestionRequestId: restoredQuestions?.length > 0 ? `restored:${conversation.id}` : null,
        pendingQuestions: restoredQuestions ?? [],
        restoredQuestions: restoredQuestions?.length > 0,
        pendingApprovals: new Map(),
        persistence: Promise.resolve(),
        phases: createPhaseTracker(),
        providerConversationId: null,
        providerTurnId: null,
        protocolLines: null,
        protocolHandling: Promise.resolve(),
        reference,
        reportedProviderErrors: new Set(),
        resolveClosed,
        rootPath,
        secretValues: new Set(),
        request,
        stderr: '',
        stderrBuffer: '',
        stderrHandling: Promise.resolve(),
        finishing: false,
        stdout: '',
        startedAt,
        streaming,
        streamingFailure: null,
        streamingEventPublisher: null,
        turnStarted: false,
        turnIndex: 1,
        turnActive: streaming && !request.compactOnly,
        sessionReady: false,
        activeCompact: null,
        termination: null,
        suspended: false,
        turnUsage: null,
        waitingForQuestion: restoredQuestions?.length > 0,
    };
}

/**
 * Wires the run to its provider protocol: streaming runs get the adapter plus a JSONL line buffer,
 * batch runs get the one-shot protocol parser.
 */
function attachRunProtocol(run, {
    onCodexRuntimeEvent,
    onMalformedOutput,
    onProviderEvent,
    onStreamingEvent,
    onStreamingEventError,
    onStreamingLine,
    providerConversationId,
    rootPath,
}) {
    const writeLine = (message) => writeJsonLine(run.child.stdin, message);
    const providerSession = findProviderSession(run.conversation.providerSessions, run.agent, run.accountId);
    const usageBaseline = providerSession && providerSession.conversationId === providerConversationId
        ? providerSession.usageBaseline : undefined;
    run.claudeUsageTracker = run.agent === 'claude'
        ? new ClaudeUsageTracker(providerConversationId, usageBaseline)
        : null;
    run.streamingEventPublisher = run.streaming
        ? new AgentStreamingEventPublisher(onStreamingEvent, { onDeferredError: onStreamingEventError })
        : null;
    run.streamingAdapter = run.streaming
        ? createAgentStreamingAdapter(
            run.agent,
            writeLine,
            (event) => run.streamingEventPublisher.publish(event),
            rootPath,
            providerConversationId,
            onCodexRuntimeEvent,
            run.request.executionSettings,
            run.claudeUsageTracker,
            run.request.agentTaskTrackingEnabled === true,
            run.conversation.taskList,
        )
        : null;
    run.protocolLines = run.streaming ? new JsonLineBuffer(run.id, onStreamingLine) : null;
    run.parser = run.streaming
        ? null
        : createAgentProviderProtocolParser(
            run.agent,
            onProviderEvent,
            onMalformedOutput,
            rootPath,
            run.claudeUsageTracker,
            run.conversation.taskList,
        );

    return run;
}

function createRunResult(request, exitCode, run) {
    return {
        ...(run.accountId ? { accountId: run.accountId } : {}),
        command: request.command,
        conversation: run.conversation,
        exitCode,
        missingSession: run.missingSession,
        prompt: request.prompt,
        reference: run.reference,
        runId: run.id,
        stderr: run.stderr,
        stdout: run.stdout,
        changedPaths: [...run.changedPaths],
        turnStarted: run.turnStarted,
    };
}

module.exports = {
    attachRunProtocol,
    createRun,
    createRunResult,
    emitRunEvent,
    hasPendingInteraction,
    writeJsonLine,
};
