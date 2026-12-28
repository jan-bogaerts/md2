const { validateAgentTokenUsage } = require('../../../../../shared/agent_usage_math.mjs');
const { codexTranscriptEvents } = require('../agent_codex_events');
const { diagnosticEvent, normalizeCodexEvent } = require('../agent_codex_event');
const { isMissingSessionFailure, nestedErrorMessage } = require('../agent_provider_errors');

const CODEX_TURN_EVENT_TYPES = new Set(['turn.started', 'item.started', 'item.updated', 'item.completed']);
const CODEX_UNREPORTED_ITEM_TYPES = new Set(['agent_message', 'error', 'user_message']);

// Codex exec reports one `turn.completed` per turn whose counters already cover every model request
// in that turn, so this needs no accumulation of its own (the streaming app-server protocol does;
// see `codexTurnCounters`). Cached tokens are a subset of input_tokens and reasoning a subset of
// output_tokens; subtracting here makes the buckets disjoint and inputTokens fresh-only, matching
// how claude reports them.
function codexUsage(event) {
    const usage = event.usage;
    if (event.type !== 'turn.completed' || !usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
    const cachedInputTokens = usage.cached_input_tokens;

    const inputTokens = usage.input_tokens;
    const outputTokens = usage.output_tokens;
    const reasoningTokens = usage.reasoning_output_tokens ?? 0;

    return validateAgentTokenUsage({
        cachedInputTokens: cachedInputTokens ?? 0,
        inputTokens: inputTokens - (cachedInputTokens ?? 0),
        outputTokens: outputTokens - reasoningTokens,
        reasoningTokens,
    }, usage.total_tokens);
}

/** Translate codex exec item fields into the shared provider-event shape. */
function normalizeCodexExecItem(item) {
    if (!item || item.type !== 'command_execution') return item;

    return {
        ...item,
        aggregatedOutput: item.aggregated_output,
        exitCode: item.exit_code,
        status: item.status === 'in_progress' ? 'inProgress' : item.status,
        type: 'commandExecution',
    };
}

function codexTaskListEvent(event) {
    const isTaskListLifecycle = event.type === 'item.started'
        || event.type === 'item.updated'
        || event.type === 'item.completed';
    if (!isTaskListLifecycle || event.item?.type !== 'todo_list' || !Array.isArray(event.item.items)) return null;
    const tasks = event.item.items.map(({ completed, text }, index) => ({
        id: String(index),
        status: completed ? 'completed' : 'pending',
        subject: text,
    }));

    return { taskList: { tasks, updatedAt: new Date().toISOString() }, type: 'taskList' };
}

function codexAssistantText(event) {
    if (event.type !== 'item.completed' || event.item?.type !== 'agent_message') return '';

    return typeof event.item.text === 'string' ? event.item.text : '';
}

function codexErrorText(event) {
    if (event.type === 'error') return nestedErrorMessage(event.message ?? event.error);
    if (event.type === 'turn.failed') return nestedErrorMessage(event.error);
    if (event.type === 'item.completed' && event.item?.type === 'error') {
        return nestedErrorMessage(event.item.message ?? event.item.error);
    }

    return '';
}

function codexConversationId(event) {
    if (event.type === 'thread.started') return event.thread_id ?? event.thread?.thread_id ?? null;

    return null;
}

function codexProviderEvents(event, rootPath) {
    const isItemEvent = (event.type === 'item.started' || event.type === 'item.completed') && !!event.item;
    if (!isItemEvent) return [];
    const lifecycleStatus = event.type === 'item.started' ? 'inProgress' : 'completed';
    const normalizedEvent = normalizeCodexEvent(normalizeCodexExecItem(event.item), lifecycleStatus, rootPath);

    return normalizedEvent ? [normalizedEvent] : [];
}

function codexTranscript(event, providerEvents, taskListEvent) {
    if (taskListEvent) return [];
    if (event.type !== 'item.completed' || !event.item || providerEvents.length > 0) return [];

    return codexTranscriptEvents(event.item);
}

/** Decodes `codex exec --json` output, one JSON event at a time. */
class CodexBatchDecoder {
    constructor(rootPath) {
        this.rootPath = rootPath;
    }

    decode(event, turnStarted) {
        const providerEvents = codexProviderEvents(event, this.rootPath);
        const taskListEvent = codexTaskListEvent(event);
        const transcriptEvents = codexTranscript(event, providerEvents, taskListEvent);
        const isUnreportedItem = event.type === 'item.completed' && !!event.item && providerEvents.length === 0
            && transcriptEvents.length === 0 && !taskListEvent && !CODEX_UNREPORTED_ITEM_TYPES.has(event.item.type);
        if (isUnreportedItem) providerEvents.push(diagnosticEvent('item.completed', event.item.type, event.item.id, 0));

        return {
            assistantText: codexAssistantText(event),
            conversationId: codexConversationId(event),
            errorText: codexErrorText(event),
            missingSession: isMissingSessionFailure(event, event.type === 'error', turnStarted),
            providerEvents,
            taskListEvents: taskListEvent ? [taskListEvent] : [],
            transcriptEvents,
            turnEvent: CODEX_TURN_EVENT_TYPES.has(event.type),
            usage: codexUsage(event),
        };
    }
}

module.exports = { CodexBatchDecoder };
