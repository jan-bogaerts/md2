const {
    ClaudeFileResultDecoder,
    accumulatedClaudeUsage,
    claudeAssistantText,
    claudeTranscriptEvents,
    recordClaudeAssistantUsage,
} = require('../agent_claude_events');
const { ClaudeUsageTracker } = require('../claude_usage_tracker');
const { ClaudeTaskListDecoder } = require('../claude_task_list_decoder');
const { isMissingSessionFailure, nestedErrorMessage } = require('../agent_provider_errors');

function isClaudeFailedResult(event) {
    return event.type === 'result' && event.is_error === true;
}

function claudeErrorText(event) {
    if (event.type === 'error') return nestedErrorMessage(event.message ?? event.error);
    if (isClaudeFailedResult(event)) return nestedErrorMessage(event.error ?? event.result ?? event.message);

    return '';
}

function claudeConversationId(event) {
    if (event.parent_tool_use_id) return null;
    if (event.type === 'conversation_reset') return event.new_conversation_id;
    if (typeof event.session_id === 'string') return event.session_id;

    return null;
}

/** True when a Claude stream event reports that the resumed session does not exist. */
function isClaudeMissingSession(event, turnStarted) {
    return isMissingSessionFailure(event, event.type === 'error' || isClaudeFailedResult(event), turnStarted);
}

/** Decodes `claude --print --output-format stream-json` output, one JSON event at a time. */
class ClaudeBatchDecoder {
    constructor(rootPath, usageTracker, initialTaskList) {
        this.fileResultDecoder = new ClaudeFileResultDecoder(rootPath);
        this.taskListDecoder = new ClaudeTaskListDecoder(initialTaskList);
        this.messageUsages = new Map();
        this.usageTracker = usageTracker ?? new ClaudeUsageTracker();
    }

    readUsage(event) {
        const isSubAgentResult = typeof event.parent_tool_use_id === 'string' && event.parent_tool_use_id.length > 0;
        if (event.type !== 'result' || isSubAgentResult) return null;
        const usage = this.usageTracker.read(event, accumulatedClaudeUsage(this.messageUsages));
        this.messageUsages.clear();

        return usage;
    }

    /** Null skips the event: Claude repeats a turn's result frame, and only the first one counts. */
    decode(event, turnStarted) {
        if (this.usageTracker.isDuplicateResult(event)) return null;
        this.usageTracker.observe(event);
        if (event.type === 'conversation_reset' && !event.parent_tool_use_id) this.messageUsages.clear();
        const missingSession = isClaudeMissingSession(event, turnStarted);
        recordClaudeAssistantUsage(this.messageUsages, event);
        const usage = this.readUsage(event);
        const providerEvents = this.fileResultDecoder.decode(event);
        const taskListEvents = this.taskListDecoder.decode(event);

        return {
            assistantText: claudeAssistantText(event),
            conversationId: claudeConversationId(event),
            errorText: claudeErrorText(event),
            missingSession,
            providerEvents,
            taskListEvents,
            transcriptEvents: claudeTranscriptEvents(event, this.taskListDecoder),
            turnEvent: event.type === 'assistant' || event.type === 'user',
            usage,
        };
    }
}

module.exports = { ClaudeBatchDecoder, isClaudeMissingSession };
