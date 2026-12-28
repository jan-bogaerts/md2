const {
    accumulateUsage,
    createEventEntry,
    transitionConversationStatus,
    updateProviderSession,
} = require('./agent_conversation');
const { recordProviderEvent } = require('./agent_provider_event');
const { emitRunEvent, hasPendingInteraction } = require('./agent_run_state');
const { findAgentProvider } = require('./providers/agent_provider_registry');
const {
    appendAssistantOutput,
    completeAssistantOutput,
    lastMessageEntry,
    nextRunSequence,
    replaceAssistantOutput,
    startAssistantItem,
} = require('./agent_run_transcript');
const { redactSecrets } = require('./agent_secret_redaction');
const { requireString } = require('./agent_run_validation');

function handleSessionStarted(service, run, event) {
    if (run.request.compactOnly && event.conversationId !== run.request.providerConversationId) {
        throw new Error('Provider resumed another session while compacting');
    }
    run.providerConversationId = event.conversationId;
}

async function handleSessionReady(service, run) {
    run.sessionReady = true;
    if (run.restoredQuestions) {
        transitionConversationStatus(run.conversation, 'waitingForInput', new Date().toISOString(), run.phases);
        await service.persistCheckpoint(run);
        emitRunEvent(run, { questions: run.pendingQuestions, requestId: run.pendingQuestionRequestId, type: 'question' });
        emitRunEvent(run, { state: 'waitingForInput', type: 'state' });
    }
    emitRunEvent(run, { type: 'sessionReady' });
}

async function handleCompactRejected(service, run, event) {
    run.turnActive = false;
    await service.persistCheckpoint(run);
    service.settleCompact(run, event.error);
}

async function handleTurnStarted(service, run, event, timestamp) {
    run.turnActive = true;
    run.assistantItemIndex = 0;
    run.assistantItems.clear();
    run.currentAssistantEntryIndex = null;
    run.currentAssistantMessageId = null;
    run.liveTurnUsage = null;
    run.turnStarted = true;
    run.providerTurnId = findAgentProvider(run.agent)?.conversation.capturesTurnIds
        ? requireString(event.turnId, 'provider turn id') : null;
    if (run.activeCompact) return;

    requireString(run.providerConversationId, 'provider session id');
    const userMessage = lastMessageEntry(run.conversation);
    if (!userMessage || userMessage.role !== 'user') throw new Error('Missing current agent user message at turn start');
    if (run.providerTurnId) {
        const messageIndex = run.conversation.entries.indexOf(userMessage);
        run.conversation.entries[messageIndex] = { ...userMessage, providerTurnId: run.providerTurnId };
    }
    updateProviderSession(run, userMessage.id, timestamp);
    await service.persistCheckpoint(run);
}

/**
 * A mid-turn usage sample. The turn usage stays provisional in `liveTurnUsage` until
 * `handleTurnCompleted` commits the authoritative figure, but the context window usage is applied to
 * the conversation right away so a popup opened mid-turn reads the current percentage.
 */
function handleUsage(service, run, event) {
    run.liveTurnUsage = event.usage;
    if (event.contextWindowUsage !== undefined) {
        if (event.contextWindowUsage) run.conversation.contextWindowUsage = event.contextWindowUsage;
        else delete run.conversation.contextWindowUsage;
    }
    const usage = accumulateUsage(run.conversation.usage, event.usage);
    emitRunEvent(run, {
        ...(event.contextWindowUsage !== undefined ? { contextWindowUsage: event.contextWindowUsage } : {}),
        type: 'usage',
        usage,
    });
}

/** Persists a context-only provider sample without changing cumulative conversation token usage. */
async function handleContextUsage(service, run, event) {
    if (run.activeCompact) return;
    if (event.contextWindowUsage) run.conversation.contextWindowUsage = event.contextWindowUsage;
    else delete run.conversation.contextWindowUsage;
    await service.persistCheckpoint(run);
    emitRunEvent(run, {
        contextWindowUsage: event.contextWindowUsage,
        type: 'usage',
        usage: run.conversation.usage,
    });
}

function handleAssistantStarted(service, run, event, timestamp) {
    const item = startAssistantItem(run, requireString(event.itemId, 'assistant item id'), timestamp, event.providerTurnId ?? run.providerTurnId);
    emitRunEvent(run, {content: '', entryIndex: item.entryIndex, messageId: item.messageId, sequence: item.sequence, type: 'output'});
}

function handleAssistant(service, run, event, timestamp) {
    const safeContent = redactSecrets(event.content, run.secretValues);
    const itemId = findAgentProvider(run.agent)?.conversation.requiresAssistantItemIds
        ? requireString(event.itemId, 'assistant item id')
        : event.itemId;
    const { entryIndex, message, segment } = appendAssistantOutput(run, safeContent, timestamp, itemId);
    if (segment.length > 0) {
        emitRunEvent(run, { content: segment, entryIndex, messageId: message.id, sequence: message.sequence, type: 'output' });
    }
}

function handleAssistantCompleted(service, run, event, timestamp) {
    const safeContent = redactSecrets(event.content, run.secretValues);
    const itemId = requireString(event.itemId, 'assistant item id');
    const { entryIndex, message, previousContent, replaced } = replaceAssistantOutput(run, safeContent, timestamp, itemId);
    if (!replaced) return;

    emitRunEvent(run, {
        content: safeContent,
        entryIndex,
        messageId: message.id,
        previousContent,
        replace: true,
        sequence: message.sequence,
        type: 'output',
    });
}

/** Provider events are keyed by `providerItemId` so a later revision of the same item replaces its entry. */
function handleEvent(service, run, event, timestamp) {
    recordProviderEvent(run, event.event, timestamp);
}

function handleTranscript(service, run, event, timestamp) {
    const safeContent = redactSecrets(event.content, run.secretValues);
    run.conversation.entries.push(createEventEntry(
        `${run.id}-provider-${run.conversation.entries.length}`,
        event.toolType,
        safeContent,
        timestamp,
        nextRunSequence(run),
    ));
}

function handleError(service, run, event) {
    service.recordOutput(run.id, 'stderr', event.content);
}

function handleFatal(service, run, event) {
    service.failStreamingRun(run, new Error(event.content));
}

function handleSessionFailed(service, run, event) {
    run.missingSession = event.missingSession;
    service.failStreamingRun(run, new Error(event.content));
}

/**
 * Records the pending question in the transcript so a restart can restore the question box: the entry
 * is the last one exactly while the question is unresolved, because answering and dismissing both append after it.
 */
function appendQuestionEntry(run, questions, timestamp) {
    const entryIndex = run.conversation.entries.length;
    const event = {
        ...createEventEntry(
            `${run.id}-question-${entryIndex}`,
            'agentQuestion',
            '',
            timestamp,
            nextRunSequence(run),
        ),
        questions,
    };
    run.conversation.entries.push(event);
    return { entryIndex, event };
}

async function handleQuestion(service, run, event, timestamp) {
    const questionEntry = appendQuestionEntry(run, event.questions, timestamp);
    transitionConversationStatus(run.conversation, 'waitingForInput', timestamp, run.phases);
    run.waitingForQuestion = true;
    run.pendingQuestionRequestId = event.requestId;
    run.pendingQuestions = event.questions;
    await service.persistCheckpoint(run);
    emitRunEvent(run, { ...questionEntry, type: 'agentEvent' });
    emitRunEvent(run, { state: 'waitingForInput', type: 'state' });
    emitRunEvent(run, { questions: event.questions, requestId: event.requestId, state: 'waitingForInput', type: 'question' });
}

async function handleApproval(service, run, event, timestamp) {
    const requestId = event.approval.requestId;
    if (run.pendingApprovals.has(requestId)) throw new Error(`Duplicate agent approval request id: ${requestId}`);
    run.pendingApprovals.set(requestId, { ...event.approval, submitted: false });
    transitionConversationStatus(run.conversation, 'waitingForInput', timestamp, run.phases);
    await service.persistCheckpoint(run);
    emitRunEvent(run, { state: 'waitingForInput', type: 'state' });
    emitRunEvent(run, { approval: event.approval, state: 'waitingForInput', type: 'approval' });
}

function handleApprovalSubmitted(service, run, event) {
    const approval = run.pendingApprovals.get(event.requestId);
    if (!approval) return;
    approval.submitted = true;
    emitRunEvent(run, { requestId: event.requestId, type: 'approvalSubmitted' });
}

async function handleApprovalResolved(service, run, event, timestamp) {
    if (!run.pendingApprovals.delete(event.requestId)) return;
    const state = hasPendingInteraction(run) ? 'waitingForInput' : 'running';
    transitionConversationStatus(run.conversation, state, timestamp, run.phases);
    await service.persistCheckpoint(run);
    emitRunEvent(run, { requestId: event.requestId, state, type: 'approvalResolved' });
    emitRunEvent(run, { state, type: 'state' });
}

/**
 * End of a streaming turn: settle the assistant message, then either shut the process down,
 * send the message queued while the turn was running, or park the run waiting for input.
 */
async function handleTurnCompleted(service, run, event, timestamp) {
    const interactionPending = hasPendingInteraction(run);
    completeAssistantOutput(run, timestamp);
    run.turnActive = interactionPending;
    if (!interactionPending) {
        run.waitingForQuestion = false;
        run.pendingQuestionRequestId = null;
        run.pendingQuestions = [];
        run.pendingApprovals.clear();
    }
    if (event.error && await service.handleAuthenticationFailure(run, event.error)) return;
    run.missingSession = run.missingSession || event.missingSession;
    if (event.missingSession) run.finishing = true;
    const confirmedCompaction = !!run.activeCompact && event.compaction?.confirmed === true && !event.error;
    const applyContextWindowUsage = !run.activeCompact || confirmedCompaction;
    const previousCapacityTokens = run.conversation.contextWindowUsage?.capacityTokens;
    const compactContextWindowUsage = confirmedCompaction && event.contextWindowUsage === undefined
        ? Number.isSafeInteger(previousCapacityTokens) && previousCapacityTokens > 0
            ? { capacityTokens: previousCapacityTokens, usedTokens: 0 }
            : null
        : event.contextWindowUsage;
    if (applyContextWindowUsage && compactContextWindowUsage !== undefined) {
        if (compactContextWindowUsage) run.conversation.contextWindowUsage = compactContextWindowUsage;
        else delete run.conversation.contextWindowUsage;
    }
    if (!event.usage && applyContextWindowUsage && compactContextWindowUsage !== undefined) {
        emitRunEvent(run, {
            contextWindowUsage: compactContextWindowUsage,
            type: 'usage',
            usage: run.conversation.usage,
        });
    }
    if (event.error && event.missingSession) {
        service.failStreamingRun(run, new Error(event.error));
        return;
    }
    if (event.error) service.recordOutput(run.id, 'stderr', event.error);
    const synchronizedMessage = lastMessageEntry(run.conversation);
    if (!event.error && synchronizedMessage) updateProviderSession(run, synchronizedMessage.id, timestamp);
    if (!event.error && !event.missingSession && event.usage) {
        run.liveTurnUsage = event.usage;
        run.conversation.usage = accumulateUsage(run.conversation.usage, run.liveTurnUsage);
        run.liveTurnUsage = null;
        await service.persistSuccessfulTurn(run);
        await service.recordTokenUsage(run, event.usage, timestamp);
        emitRunEvent(run, {
            ...(applyContextWindowUsage && compactContextWindowUsage !== undefined
                ? { contextWindowUsage: compactContextWindowUsage }
                : {}),
            type: 'usage',
            usage: run.conversation.usage,
        });
    }
    emitRunEvent(run, { error: event.error ?? null, type: 'turnCompleted' });
    if (run.finishing) {
        service.beginFinishShutdown(run);
        return;
    }
    transitionConversationStatus(run.conversation, 'waitingForInput', timestamp, run.phases);
    run.conversation.completedAt = null;
    await service.persistCheckpoint(run);
    emitRunEvent(run, { state: 'waitingForInput', type: 'state' });
    if (run.activeCompact) {
        const confirmed = event.compaction?.confirmed === true && !event.error;
        const explanation = event.compaction?.explanation;
        service.settleCompact(run, confirmed ? null : explanation ?? 'Provider did not confirm compaction', explanation);
    }
}

/** Keyed by streaming event type; unknown types are ignored. Each handler takes `(service, run, event, timestamp)`. */
const STREAMING_EVENT_HANDLERS = {
    approval: handleApproval,
    approvalResolved: handleApprovalResolved,
    approvalSubmitted: handleApprovalSubmitted,
    assistant: handleAssistant,
    assistantCompleted: handleAssistantCompleted,
    assistantStarted: handleAssistantStarted,
    error: handleError,
    event: handleEvent,
    fatal: handleFatal,
    question: handleQuestion,
    sessionFailed: handleSessionFailed,
    sessionStarted: handleSessionStarted,
    sessionReady: handleSessionReady,
    compactRejected: handleCompactRejected,
    contextUsage: handleContextUsage,
    transcript: handleTranscript,
    turnCompleted: handleTurnCompleted,
    turnStarted: handleTurnStarted,
    usage: handleUsage,
};

module.exports = { STREAMING_EVENT_HANDLERS };
