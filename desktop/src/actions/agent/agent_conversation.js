const { sumAgentTokenUsage } = require('../../../../shared/agent_usage_math.mjs');
const {
    addTimerBreakdown,
    foldPhases,
    resetPhasePeriod,
    resumePhases,
    suspendPhases,
} = require('./agent_conversation_phases');
const {
    AGENT_CONVERSATION_USAGE_SCHEMA_VERSION,
    adjustAgentConversationTimer,
    boundedAgentResult,
} = require('../../../../shared/agent_conversations.mjs');
const { initialAgentAccountId, supportsAgentAccounts } = require('../../../../shared/agent_accounts.mjs');

function createMessageEntry(id, role, content, timestamp, agent, sequence, providerTurnId) {
    return {
        ...(agent ? { agent } : {}),
        content,
        id,
        kind: 'message',
        ...(providerTurnId ? { providerTurnId } : {}),
        role,
        ...(Number.isSafeInteger(sequence) ? { sequence } : {}),
        timestamp,
    };
}

function createEventEntry(id, type, content, timestamp, sequence) {
    return {
        content,
        id,
        kind: 'event',
        ...(Number.isSafeInteger(sequence) ? { sequence } : {}),
        timestamp,
        type,
    };
}

function createProviderEventEntry(providerEvent, id, timestamp, sequence) {
    const content = providerEvent.type === 'commandExecution' || providerEvent.type === 'tool.result'
        ? boundedAgentResult(providerEvent.content)
        : providerEvent.content;
    const event = {
        content,
        id,
        kind: 'event',
        label: providerEvent.label,
        providerItemId: providerEvent.providerItemId,
        sequence,
        status: providerEvent.status,
        timestamp,
        type: providerEvent.type,
    };
    if (typeof providerEvent.command === 'string') event.command = providerEvent.command;
    if (Number.isSafeInteger(providerEvent.deletions) && providerEvent.deletions >= 0) event.deletions = providerEvent.deletions;
    if (Array.isArray(providerEvent.details)) event.details = [...providerEvent.details];
    if (Number.isFinite(providerEvent.durationMs)) event.durationMs = providerEvent.durationMs;
    if (Number.isSafeInteger(providerEvent.exitCode)) event.exitCode = providerEvent.exitCode;
    if (Number.isSafeInteger(providerEvent.insertions) && providerEvent.insertions >= 0) event.insertions = providerEvent.insertions;
    if (Array.isArray(providerEvent.paths)) event.paths = [...providerEvent.paths];
    if (providerEvent.type !== 'commandExecution' && typeof providerEvent.output === 'string') {
        event.output = boundedAgentResult(providerEvent.output);
    }
    if (typeof providerEvent.parentItemId === 'string' && providerEvent.parentItemId.length > 0) {
        event.parentItemId = providerEvent.parentItemId;
    }
    if (Number.isSafeInteger(providerEvent.runningSubThreads) && providerEvent.runningSubThreads >= 0) {
        event.runningSubThreads = providerEvent.runningSubThreads;
    }
    if (Array.isArray(providerEvent.summary)) event.summary = [...providerEvent.summary];
    if (typeof providerEvent.workingDirectory === 'string') event.workingDirectory = providerEvent.workingDirectory;

    return event;
}

function accumulateUsage(current, turn) {
    return sumAgentTokenUsage([current, turn]);
}

/**
 * Updates conversation status and accumulates only completed running periods. `phases` is optional:
 * without it the timer keeps exactly its pre-breakdown behaviour, with it the running period that
 * just closed is also folded into `timer.breakdown`.
 */
function transitionConversationStatus(conversation, status, transitionedAt, phases) {
    if (!conversation.timer) {
        conversation.status = status;
        return;
    }

    const wasRunning = conversation.status === 'running';
    const isRunning = status === 'running';
    if (wasRunning === isRunning) {
        conversation.status = status;
        return;
    }
    const transitionedAtMs = Date.parse(transitionedAt);
    if (Number.isNaN(transitionedAtMs)) throw new Error('Invalid agent conversation timer transition timestamp');

    if (isRunning) {
        conversation.timer = { ...conversation.timer, runningStartedAt: transitionedAt };
        resumePhases(phases, transitionedAtMs);
    } else {
        const runningStartedAtMs = Date.parse(conversation.timer.runningStartedAt);
        if (Number.isNaN(runningStartedAtMs)) throw new Error('Missing agent conversation running start timestamp');
        if (transitionedAtMs < runningStartedAtMs) throw new Error('Agent conversation timer transition precedes running start');
        suspendPhases(phases, transitionedAtMs);
        const timer = phases
            ? addTimerBreakdown(conversation.timer, foldPhases(phases, runningStartedAtMs, transitionedAtMs))
            : conversation.timer;
        resetPhasePeriod(phases);
        const settledTimer = {
            ...timer,
            elapsedMs: conversation.timer.elapsedMs + transitionedAtMs - runningStartedAtMs,
            runningStartedAt: null,
        };
        conversation.timer = adjustAgentConversationTimer(settledTimer);
    }
    conversation.status = status;
}

function createConversation(request, id, startedAt, reference) {
    if (request.conversation) {
        const legacyUsage = request.conversation.usage && request.conversation.usageSchemaVersion === undefined
            ? {
                cachedInputTokens: 0,
                inputTokens: 0,
                legacyTotalTokens: request.conversation.usage.totalTokens,
                outputTokens: 0,
                reasoningTokens: 0,
                totalTokens: request.conversation.usage.totalTokens,
                ...(request.conversation.usage.costUsd !== undefined ? { costUsd: request.conversation.usage.costUsd } : {}),
            }
            : request.conversation.usage;
        const conversation = {
            ...request.conversation,
            completedAt: null,
            entries: [...request.conversation.entries],
            path: reference,
            providerSessions: [...request.conversation.providerSessions],
            ...(legacyUsage ? { usage: legacyUsage } : {}),
            usageSchemaVersion: AGENT_CONVERSATION_USAGE_SCHEMA_VERSION,
        };
        transitionConversationStatus(conversation, 'running', startedAt);

        return conversation;
    }

    return {
        actionId: request.actionId ?? null,
        cardInternalId: request.activityOrigin.kind === 'card' ? request.activityOrigin.cardInternalId : null,
        cardPath: request.cardPath ?? null,
        completedAt: null,
        entries: [],
        ...(request.forEach ? { forEach: request.forEach } : {}),
        hasExplicitTitle: true,
        id,
        path: reference,
        providerSessions: [],
        startedAt,
        status: 'running',
        timer: { elapsedMs: 0, runningStartedAt: startedAt },
        title: typeof request.title === 'string' && request.title.length > 0 ? request.title : 'Agent run',
        usageSchemaVersion: AGENT_CONVERSATION_USAGE_SCHEMA_VERSION,
        viewed: true,
    };
}

/** Snapshots the mutable conversation collections while reusing immutable entries. */
function snapshotConversation(conversation) {
    return {
        ...conversation,
        entries: [...conversation.entries],
        providerSessions: [...conversation.providerSessions],
    };
}

/** Resolves the account owning a provider session; a missing `accountId` means the agent's initial account. */
function providerSessionAccountId(session) {
    if (session.accountId) return session.accountId;

    return supportsAgentAccounts(session.agent) ? initialAgentAccountId(session.agent) : null;
}

/** Finds the provider session identified by agent and account inside one conversation. */
function findProviderSession(sessions, agent, accountId) {
    return sessions.find((session) => session.agent === agent && providerSessionAccountId(session) === (accountId ?? null)) ?? null;
}

function updateProviderSession(run, synchronizedThroughMessageId, completedAt) {
    const conversationId = run.providerConversationId ?? run.request.providerConversationId;
    if (!conversationId) return;

    const sessions = run.conversation.providerSessions;
    const current = findProviderSession(sessions, run.agent, run.accountId);
    const usageBaseline = run.claudeUsageTracker?.conversationId === conversationId ? run.claudeUsageTracker.usageBaseline : null;
    const nextSession = {
        ...(run.accountId ? { accountId: run.accountId } : {}),
        agent: run.agent,
        conversationId,
        createdAt: current?.createdAt ?? completedAt,
        lastUsedAt: completedAt,
        synchronizedThroughMessageId,
        ...(usageBaseline ? { usageBaseline } : {}),
    };
    run.conversation.providerSessions = current
        ? sessions.map((session) => (session === current ? nextSession : session))
        : [...sessions, nextSession];
}

module.exports = {
    accumulateUsage,
    createProviderEventEntry,
    createConversation,
    createEventEntry,
    createMessageEntry,
    findProviderSession,
    providerSessionAccountId,
    snapshotConversation,
    transitionConversationStatus,
    updateProviderSession,
};
