const { normalizedContent } = require('./agent_event_utils');
const { boundedAgentResult } = require('../../../../shared/agent_conversations.mjs');
const {
    ClaudeFileResultDecoder,
    accumulatedClaudeUsage,
    claudeBashEditItemId,
    recordClaudeAssistantUsage,
} = require('./agent_claude_events');
const { isClaudeMissingSession } = require('./providers/claude_batch_decoder');
const { ClaudeUsageTracker } = require('./claude_usage_tracker');
const { ClaudeTaskListDecoder, isClaudeTaskToolName } = require('./claude_task_list_decoder');

const CLAUDE_APPROVAL_DECISIONS = ['accept', 'acceptForSession', 'decline', 'cancel'];
const CLAUDE_CONTEXT_USAGE_TIMEOUT_MS = 1_000;
// The turn-boundary request withholds `turnCompleted` behind it, so it gives up after a second. A live
// sample withholds nothing; its timeout only releases the single-flight slot when Claude never answers.
const CLAUDE_LIVE_CONTEXT_USAGE_TIMEOUT_MS = 10_000;
// Claude can end a turn with a root `end_turn` assistant message and never send the `result` frame.
// The adapter waits this long for that `result` before it completes the turn itself.
const CLAUDE_TURN_END_GRACE_MS = 5_000;
const CLAUDE_TURN_ACTIVITY_STREAM_EVENTS = new Set(['message_start', 'content_block_start', 'content_block_delta']);
const CLAUDE_FILE_TOOLS = new Set(['Edit', 'MultiEdit', 'NotebookEdit', 'Write']);
const CLAUDE_QUESTION_TOOL = 'AskUserQuestion';
const CLAUDE_SUB_AGENT_TOOL = 'Agent';
const CLAUDE_SUB_AGENT_MESSAGE_TYPE = 'agentMessage';
const DEFAULT_SUB_AGENT_LABEL = 'Sub agent';

function requireMessage(content) {
    if (typeof content !== 'string' || content.trim().length === 0) throw new Error('Streaming agent message is required');

    return content;
}

/**
 * Claude stamps every frame produced by a sub agent with the id of the `Agent` tool call that
 * spawned it. That id is the stream key: the main agent owns the `null` key, each sub agent owns
 * its own, and a sub agent spawned by a sub agent owns the id of the nested `Agent` call.
 */
function claudeStreamKey(value) {
    const parentToolUseId = value?.parent_tool_use_id;

    return typeof parentToolUseId === 'string' && parentToolUseId.length > 0 ? parentToolUseId : null;
}

/** Generated ids are only unique within one stream, so the owning stream key namespaces them. */
function namespacedItemId(streamKey, itemId) {
    return streamKey ? `${streamKey}:${itemId}` : itemId;
}

function claudeSubAgentLabel(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const { description, subagent_type: subagentType } = input;
    if (typeof subagentType === 'string' && subagentType.length > 0) return subagentType;

    return typeof description === 'string' && description.length > 0 ? description : null;
}

function claudeUserMessage(content) {
    return { message: { content, role: 'user' }, type: 'user' };
}

function claudeControlResponse(requestId, response) {
    return {
        response: { request_id: requestId, response, subtype: 'success' },
        type: 'control_response',
    };
}

function claudeContextUsageRequest(requestId) {
    return {
        request: { subtype: 'get_context_usage' },
        request_id: requestId,
        type: 'control_request',
    };
}

function claudeContextWindowUsage(event) {
    const response = event.response;
    if (!response || typeof response !== 'object' || Array.isArray(response) || response.subtype !== 'success') return null;
    const contextUsage = response.response;
    if (!contextUsage || typeof contextUsage !== 'object' || Array.isArray(contextUsage)) return null;
    const { maxTokens, totalTokens } = contextUsage;
    if (!Number.isSafeInteger(totalTokens) || totalTokens < 0) return null;
    if (!Number.isSafeInteger(maxTokens) || maxTokens <= 0) return null;

    return { capacityTokens: maxTokens, usedTokens: totalTokens };
}

function claudeQuestionRequest(event) {
    if (event.type !== 'control_request' || event.request?.subtype !== 'can_use_tool') return null;
    if (event.request.tool_name !== CLAUDE_QUESTION_TOOL || !Array.isArray(event.request.input?.questions)) return null;

    const questions = event.request.input.questions.map((question, index) => ({
        ...question,
        id: question.id ?? `claude-question-${index}`,
    }));

    return {
        input: event.request.input,
        questions,
        requestId: event.request_id,
        toolUseId: event.request.tool_use_id,
    };
}

function approvalFilePaths(toolName, input) {
    if (!CLAUDE_FILE_TOOLS.has(toolName) || !input || typeof input !== 'object' || Array.isArray(input)) return [];
    const filePath = toolName === 'NotebookEdit' ? input.notebook_path : input.file_path;

    return typeof filePath === 'string' && filePath.length > 0 ? [filePath] : [];
}

/**
 * Returns `{ error }` rather than throwing for a malformed request: sub agents put frame shapes on
 * this path that md2 has never seen, and a throw here ends the whole conversation.
 */
function claudeApprovalRequest(event, subAgentLabels) {
    if (event.type !== 'control_request' || event.request?.subtype !== 'can_use_tool') return null;
    if (event.request.tool_name === CLAUDE_QUESTION_TOOL) return null;
    const { input, permission_suggestions: permissionSuggestions, tool_name: toolName, tool_use_id: toolUseId } = event.request;
    const parentItemId = claudeStreamKey(event.request) ?? claudeStreamKey(event);
    if (event.request_id === undefined || event.request_id === null) {
        return { error: 'missing Claude approval request id', streamKey: parentItemId };
    }
    if (typeof toolName !== 'string' || toolName.length === 0) {
        return { error: 'missing Claude approval tool name', streamKey: parentItemId };
    }
    if (typeof toolUseId !== 'string' || toolUseId.length === 0) {
        return { error: 'missing Claude approval tool use id', streamKey: parentItemId };
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { error: 'missing Claude approval input', streamKey: parentItemId };
    }
    if (permissionSuggestions !== undefined && !Array.isArray(permissionSuggestions)) {
        return { error: 'invalid Claude approval permission suggestions', streamKey: parentItemId };
    }
    const availableDecisions = permissionSuggestions?.length > 0
        ? CLAUDE_APPROVAL_DECISIONS
        : CLAUDE_APPROVAL_DECISIONS.filter((decision) => decision !== 'acceptForSession');
    const approval = {
        approvalId: toolUseId,
        availableDecisions,
        command: toolName === 'Bash' && typeof input.command === 'string' ? input.command : null,
        cwd: typeof input.cwd === 'string' ? input.cwd : null,
        filePaths: approvalFilePaths(toolName, input),
        input: structuredClone(input),
        itemId: toolUseId,
        kind: toolName === 'Bash' ? 'commandExecution' : CLAUDE_FILE_TOOLS.has(toolName) ? 'fileChange' : 'toolUse',
        ...(parentItemId ? { parentItemId } : {}),
        permissionSuggestions: structuredClone(permissionSuggestions ?? []),
        provider: 'claude',
        reason: event.request.decision_reason ?? event.request.reason ?? null,
        requestId: event.request_id,
        startedAtMs: Date.now(),
        ...(parentItemId ? { subAgentLabel: subAgentLabels.get(parentItemId) ?? DEFAULT_SUB_AGENT_LABEL } : {}),
        toolName,
    };

    return { approval, input, permissionSuggestions: permissionSuggestions ?? [], toolUseId };
}

function claudeApprovalResponse(pendingApproval, decision) {
    const { input, permissionSuggestions, toolUseId } = pendingApproval;
    if (decision === 'accept') return { behavior: 'allow', toolUseID: toolUseId, updatedInput: input };
    if (decision === 'acceptForSession') {
        return {
            behavior: 'allow',
            toolUseID: toolUseId,
            updatedInput: input,
            updatedPermissions: permissionSuggestions,
        };
    }
    if (decision === 'decline') {
        return { behavior: 'deny', message: 'User declined this tool request', toolUseID: toolUseId };
    }

    return { behavior: 'deny', interrupt: true, message: 'User stopped the turn', toolUseID: toolUseId };
}

function isClaudeMissingSessionResult(event, providerConversationId) {
    if (!providerConversationId || event.type !== 'result' || event.is_error !== true) return false;
    if (event.session_id !== providerConversationId || !Array.isArray(event.errors)) return false;

    return event.errors.includes(`No conversation found with session ID: ${providerConversationId}`);
}

/** Frames that prove the provider is still working on the turn, so a pending fallback must not fire. */
function isClaudeTurnActivity(event) {
    if (event.type === 'user') return true;
    if (event.type === 'control_request') return event.request?.subtype === 'can_use_tool';

    return event.type === 'stream_event' && CLAUDE_TURN_ACTIVITY_STREAM_EVENTS.has(event.event?.type);
}

function eventBase(providerItemId, type, label, status = 'inProgress') {
    return { content: '', label, providerItemId, status, type };
}

/** Sub-agent activity carries the spawning `Agent` tool-use id so the transcript can nest it. */
function ownedEvent(event, streamKey) {
    return streamKey ? { ...event, parentItemId: streamKey } : event;
}

function toolInputContent(input) {
    if (typeof input === 'string') return input;

    return JSON.stringify(input ?? {});
}

// Text blocks carry no provider id, so they are keyed by a per-message text ordinal instead of the raw
// content-block index. The ordinal is index-independent, so a leading thinking/tool block shifting the
// aggregated array does not break the streamed↔aggregated reconciliation across an `AskUserQuestion` pause.
function claudeTextItemId(messageId, textOrdinal) {
    return `${messageId}:text:${textOrdinal}`;
}

function claudeToolEvent(block, status = 'inProgress', providerItemId = block.id) {
    const base = eventBase(providerItemId, `tool.${block.name}`, block.name, status);
    if (block.name === 'Bash') {
        return {
            ...base,
            command: block.input?.command,
            content: block.input?.command ?? toolInputContent(block.input),
            label: block.input?.command ?? 'Bash',
            type: 'commandExecution',
            workingDirectory: block.input?.cwd,
        };
    }
    if (CLAUDE_FILE_TOOLS.has(block.name)) {
        const filePaths = approvalFilePaths(block.name, block.input);
        const content = typeof block.input === 'string' ? block.input : filePaths.join('\n');

        return { ...base, content, label: block.name, type: 'fileChange' };
    }

    return { ...base, content: toolInputContent(block.input) };
}

function createStreamState() {
    return { activeBlocks: new Map(), activeMessageId: null, activeTextOrdinal: 0, turnHasAssistantText: false };
}

class ClaudeStreamingAdapter {
    constructor(writeLine, onEvent, rootPath, providerConversationId, claudeUsageTracker, initialTaskList) {
        this.writeLine = writeLine;
        this.onEvent = onEvent;
        this.pendingApprovals = new Map();
        this.pendingQuestions = new Map();
        this.providerConversationId = providerConversationId;
        this.rootPath = rootPath;
        // One record per stream, so interleaved parent and sub-agent frames cannot clear each other.
        this.streamStates = new Map();
        this.subAgentLabels = new Map();
        // Tool calls outlive the message that issued them: their result can arrive after the next
        // `message_start`, and for a sub agent it arrives on a different stream entirely.
        this.toolBlocks = new Map();
        this.streamedTextItems = new Map();
        this.protocolErrorSequence = 1;
        this.contextUsageRequestSequence = 1;
        this.pendingContextUsage = null;
        this.pendingLiveContextUsage = null;
        this.fileResultDecoder = new ClaudeFileResultDecoder(rootPath);
        this.taskListDecoder = new ClaudeTaskListDecoder(initialTaskList);
        this.messageUsages = new Map();
        this.claudeUsageTracker = claudeUsageTracker ?? new ClaudeUsageTracker(providerConversationId);
        this.turnStarted = false;
        this.compaction = null;
        this.rootMessage = null;
        this.turnEndFallbackTimeout = null;
        // Set after a fallback completion until the next turn starts: a late `result` then only
        // updates the usage baseline instead of completing the turn a second time.
        this.awaitingLateResult = false;
    }

    streamState(streamKey) {
        const current = this.streamStates.get(streamKey);
        if (current) return current;
        const created = createStreamState();
        this.streamStates.set(streamKey, created);

        return created;
    }

    subAgentLabel(streamKey) {
        return this.subAgentLabels.get(streamKey) ?? DEFAULT_SUB_AGENT_LABEL;
    }

    rememberSubAgent(block) {
        if (block?.name !== CLAUDE_SUB_AGENT_TOOL || typeof block.id !== 'string') return;
        const label = claudeSubAgentLabel(block.input);
        if (label) this.subAgentLabels.set(block.id, label);
    }

    async start(prompt) {
        await this.sendMessage(prompt);
    }

    /** Initialize streaming input without submitting a prompt to the resumed session. */
    async startSession() {
        if (!this.providerConversationId) throw new Error('Missing Claude provider session for compact');
        await this.writeLine({ request: { subtype: 'initialize' }, request_id: 'compact-initialize', type: 'control_request' });
    }

    async compact() {
        if (this.turnStarted || this.compaction) throw new Error('Claude session is not ready to compact');
        this.compaction = { confirmed: false };
        await this.writeLine(claudeUserMessage('/compact'));
    }

    async sendMessage(content) {
        await this.writeLine(claudeUserMessage(requireMessage(content)));
    }

    async answerQuestion(requestId, answers) {
        const pendingQuestion = this.pendingQuestions.get(requestId);
        if (!pendingQuestion) throw new Error(`Unknown or stale Claude question request id: ${requestId}`);
        if (pendingQuestion.submitted) throw new Error(`Claude question request was already submitted: ${requestId}`);
        const mappedAnswers = Object.fromEntries(pendingQuestion.questions.map(({ id, question }) => {
            if (!Object.hasOwn(answers, id)) throw new Error(`Missing answer for Claude question: ${id}`);

            return [question, answers[id]];
        }));
        const updatedInput = { ...pendingQuestion.input, answers: mappedAnswers };
        const response = { behavior: 'allow', toolUseID: pendingQuestion.toolUseId, updatedInput };
        pendingQuestion.submitted = true;
        try {
            await this.writeLine(claudeControlResponse(requestId, response));
        } catch (error) {
            pendingQuestion.submitted = false;
            throw error;
        }
        this.pendingQuestions.delete(requestId);
    }

    async dismissQuestion(requestId) {
        const pendingQuestion = this.pendingQuestions.get(requestId);
        if (!pendingQuestion) throw new Error(`Unknown or stale Claude question request id: ${requestId}`);
        if (pendingQuestion.submitted) throw new Error(`Claude question request was already submitted: ${requestId}`);
        const response = {
            behavior: 'deny',
            message: 'User dismissed questions',
            toolUseID: pendingQuestion.toolUseId,
        };
        pendingQuestion.submitted = true;
        try {
            await this.writeLine(claudeControlResponse(requestId, response));
        } catch (error) {
            pendingQuestion.submitted = false;
            throw error;
        }
        this.pendingQuestions.delete(requestId);
    }

    async answerApproval(requestId, decision) {
        const pendingApproval = this.pendingApprovals.get(requestId);
        if (!pendingApproval) throw new Error(`Unknown or stale Claude approval request id: ${requestId}`);
        if (pendingApproval.submitted) throw new Error(`Claude approval request was already submitted: ${requestId}`);
        if (!pendingApproval.approval.availableDecisions.includes(decision)) {
            throw new Error(`Unsupported Claude approval decision for request ${requestId}`);
        }
        const response = claudeApprovalResponse(pendingApproval, decision);
        pendingApproval.submitted = true;
        try {
            await this.writeLine(claudeControlResponse(requestId, response));
        } catch (error) {
            pendingApproval.submitted = false;
            throw error;
        }
        await this.onEvent({ requestId, type: 'approvalSubmitted' });
        this.pendingApprovals.delete(requestId);
        await this.onEvent({ requestId, type: 'approvalResolved' });
    }

    async handleMessage(event) {
        if (event.type === 'control_response') {
            await this.handleContextUsageResponse(event);
            return;
        }
        if (isClaudeTurnActivity(event)) {
            this.cancelTurnEndFallback();
            if (this.rootMessage) this.rootMessage.stopReason = null;
        }
        const questionRequest = claudeQuestionRequest(event);
        if (questionRequest) {
            if (this.pendingQuestions.has(questionRequest.requestId)) {
                throw new Error(`Duplicate Claude question request id: ${questionRequest.requestId}`);
            }
            this.pendingQuestions.set(questionRequest.requestId, { ...questionRequest, submitted: false });
            await this.onEvent({
                questions: questionRequest.questions,
                requestId: questionRequest.requestId,
                type: 'question',
            });
            return;
        }
        const approvalRequest = claudeApprovalRequest(event, this.subAgentLabels);
        if (approvalRequest?.error) {
            await this.emitProtocolError(approvalRequest.error, approvalRequest.streamKey);
            return;
        }
        if (approvalRequest) {
            const { requestId } = approvalRequest.approval;
            if (this.pendingApprovals.has(requestId)) {
                await this.emitProtocolError(
                    `duplicate Claude approval request id: ${requestId}`,
                    approvalRequest.approval.parentItemId,
                );
                return;
            }
            this.pendingApprovals.set(requestId, { ...approvalRequest, submitted: false });
            await this.onEvent({ approval: approvalRequest.approval, type: 'approval' });
            return;
        }
        if (event.type === 'control_request' && event.request?.subtype === 'can_use_tool') {
            await this.emitProtocolError('invalid Claude question request');
            return;
        }
        if (this.claudeUsageTracker.isDuplicateResult(event)) return;
        this.claudeUsageTracker.observe(event);
        if (event.type === 'conversation_reset') {
            if (event.parent_tool_use_id) return;
            this.rootMessage = null;
            this.cancelTurnEndFallback();
            this.awaitingLateResult = false;
            this.messageUsages.clear();
            await this.onEvent({ conversationId: event.new_conversation_id, type: 'sessionStarted' });
            return;
        }
        if (event.type === 'system' && !event.parent_tool_use_id && typeof event.session_id === 'string') {
            await this.onEvent({ conversationId: event.session_id, type: 'sessionStarted' });
        }
        if (event.type === 'system') {
            if (event.subtype === 'init') await this.onEvent({ type: 'sessionReady' });
            if (event.subtype === 'compact_boundary') {
                if (this.compaction) this.compaction.confirmed = true;
                await this.onEvent({
                    event: {
                        content: 'Context compacted', label: 'Context compacted',
                        providerItemId: `compact:${event.session_id}:${this.contextUsageRequestSequence}`,
                        status: 'completed', type: 'contextCompaction',
                    },
                    type: 'event',
                });
                return;
            }
            if (event.subtype !== 'init') ClaudeStreamingAdapter.ignoreProtocolNoise();
            return;
        }
        const streamKey = claudeStreamKey(event);
        if (event.type === 'stream_event') {
            await this.handleStreamEvent(event.event, streamKey);
            return;
        }
        if (event.type === 'assistant') {
            const shouldSchedule = this.trackAssistantTurnEnd(event.message, streamKey);
            await this.handleAssistantCompletion(event, streamKey);
            if (shouldSchedule) this.scheduleTurnEndFallback();
            return;
        }
        if (event.type === 'user') {
            await this.ensureTurnStarted();
            await this.handleToolResults(event);
            return;
        }
        if (event.type === 'result') {
            // Only the main agent's result ends the turn; a sub agent finishing must not clear the
            // parent's pending approvals, report usage, or request context usage.
            if (streamKey) {
                this.streamStates.delete(streamKey);
                return;
            }
            await this.handleResult(event);
            return;
        }
        ClaudeStreamingAdapter.ignoreProtocolNoise();
    }

    /** A matching aggregate can add usage without changing the streamed turn deadline. */
    trackAssistantTurnEnd(message, streamKey) {
        if (streamKey !== null) {
            this.cancelTurnEndFallback();
            if (this.rootMessage) this.rootMessage.stopReason = null;
            return false;
        }
        if (this.rootMessage && message?.id !== this.rootMessage.id) this.rootMessage = null;
        const validContent = Array.isArray(message?.content);
        const hasToolUse = this.rootMessage?.hasToolUse || (validContent && message.content.some((block) => block?.type === 'tool_use'));
        if (this.rootMessage) {
            this.rootMessage.hasToolUse = hasToolUse;
            if (validContent && !hasToolUse && message.stop_reason == null) return false;
            this.rootMessage.stopReason = null;
        }
        this.cancelTurnEndFallback();

        return validContent && !hasToolUse && message.stop_reason === 'end_turn';
    }

    async ensureTurnStarted() {
        if (this.turnStarted) return;
        this.awaitingLateResult = false;
        this.turnStarted = true;
        await this.onEvent({ type: 'turnStarted' });
    }

    async handleStreamEvent(streamEvent, streamKey = null) {
        if (!streamEvent || typeof streamEvent.type !== 'string') {
            await this.emitProtocolError('invalid stream event', streamKey);
            return;
        }
        if (streamEvent.type === 'message_start') {
            await this.ensureTurnStarted();
            const state = this.streamState(streamKey);
            state.activeMessageId = streamEvent.message?.id;
            if (streamKey === null) this.rootMessage = null;
            state.activeBlocks.clear();
            state.activeTextOrdinal = 0;
            if (typeof state.activeMessageId !== 'string' || state.activeMessageId.length === 0) {
                await this.emitProtocolError('message_start missing message id', streamKey);
            } else if (streamKey === null) {
                this.rootMessage = { hasToolUse: false, id: state.activeMessageId, stopReason: null };
            }
            return;
        }
        if (streamEvent.type === 'content_block_start') {
            await this.handleContentBlockStart(streamEvent, streamKey);
            return;
        }
        if (streamEvent.type === 'content_block_delta') {
            await this.handleContentBlockDelta(streamEvent, streamKey);
            return;
        }
        if (streamEvent.type === 'content_block_stop') {
            const activeBlocks = this.streamStates.get(streamKey)?.activeBlocks;
            const trackedBlock = activeBlocks?.get(streamEvent.index);
            if (trackedBlock?.block.type !== 'thinking') return;
            activeBlocks.delete(streamEvent.index);
            await this.completeReasoning(trackedBlock.providerItemId, trackedBlock.text, streamKey);
            return;
        }
        if (streamKey === null && this.rootMessage) {
            const stopReason = streamEvent.delta?.stop_reason;
            if (streamEvent.type === 'message_delta' && stopReason != null) {
                this.rootMessage.stopReason = stopReason;
                if (stopReason !== 'end_turn') this.cancelTurnEndFallback();
                return;
            }
            if (streamEvent.type === 'message_stop') {
                const { hasToolUse, stopReason: reason } = this.rootMessage;
                this.rootMessage.stopReason = null;
                if (reason === 'end_turn' && !hasToolUse) this.scheduleTurnEndFallback();
                return;
            }
        }
        ClaudeStreamingAdapter.ignoreProtocolNoise();
    }

    async completeReasoning(providerItemId, content, streamKey) {
        const event = {
            ...eventBase(providerItemId, 'reasoning', 'Thinking', 'completed'),
            content,
            details: [content],
            summary: [],
        };
        await this.onEvent({ event: ownedEvent(event, streamKey), type: 'event' });
    }

    async handleContentBlockStart(streamEvent, streamKey) {
        const state = this.streamState(streamKey);
        const validBlock = !!streamEvent.content_block
            && typeof streamEvent.content_block === 'object'
            && !Array.isArray(streamEvent.content_block);
        const { activeMessageId } = state;
        if (!Number.isSafeInteger(streamEvent.index) || !validBlock || typeof activeMessageId !== 'string' || activeMessageId.length === 0) {
            await this.emitProtocolError('invalid content_block_start', streamKey);
            return;
        }
        const block = structuredClone(streamEvent.content_block);
        const generatedItemId = block.type === 'text'
            ? claudeTextItemId(activeMessageId, state.activeTextOrdinal++)
            : `${activeMessageId}:${block.type}:${streamEvent.index}`;
        const providerItemId = block.type === 'text'
            ? namespacedItemId(streamKey, generatedItemId)
            : block.id ?? namespacedItemId(streamKey, generatedItemId);
        const separator = block.type === 'text' && !streamKey && state.turnHasAssistantText ? '\n\n' : '';
        const trackedBlock = { block, inputJson: '', providerItemId, separator, streamKey, text: block.text ?? block.thinking ?? '' };
        state.activeBlocks.set(streamEvent.index, trackedBlock);
        if (block.type === 'text') {
            if (streamKey) {
                await this.onEvent({ event: this.subAgentTextEvent(streamKey, providerItemId, trackedBlock.text), type: 'event' });
                return;
            }
            // Keyed by stable providerItemId so the later aggregated `assistant` message reconciles
            // even after `message_start` of the next step has cleared `activeBlocks`.
            this.streamedTextItems.set(providerItemId, { separator });
            await this.onEvent({ itemId: providerItemId, type: 'assistantStarted' });
            if (separator.length > 0) await this.onEvent({ content: separator, itemId: providerItemId, type: 'assistant' });
            return;
        }
        if (block.type === 'thinking') {
            const event = {
                ...eventBase(providerItemId, 'reasoning', 'Thinking'),
                content: trackedBlock.text,
                details: [trackedBlock.text],
                summary: [],
            };
            await this.onEvent({ event: ownedEvent(event, streamKey), type: 'event' });
            return;
        }
        if (block.type === 'tool_use') {
            if (streamKey === null && this.rootMessage) this.rootMessage.hasToolUse = true;
            this.rememberSubAgent(block);
            if (isClaudeTaskToolName(block.name)) return;
            this.toolBlocks.set(providerItemId, trackedBlock);
            await this.onEvent({ event: ownedEvent(claudeToolEvent(block, 'inProgress', providerItemId), streamKey), type: 'event' });
        }
    }

    subAgentTextEvent(streamKey, providerItemId, content, status = 'inProgress') {
        return {
            ...eventBase(providerItemId, CLAUDE_SUB_AGENT_MESSAGE_TYPE, this.subAgentLabel(streamKey), status),
            content,
            parentItemId: streamKey,
        };
    }

    async handleContentBlockDelta(streamEvent, streamKey) {
        const state = this.streamState(streamKey);
        const trackedBlock = state.activeBlocks.get(streamEvent.index);
        if (!trackedBlock || !streamEvent.delta || typeof streamEvent.delta.type !== 'string') {
            await this.emitProtocolError('invalid content_block_delta', streamKey);
            return;
        }
        const { delta } = streamEvent;
        if (delta.type === 'text_delta' && typeof delta.text === 'string' && trackedBlock.block.type === 'text') {
            trackedBlock.text += delta.text;
            state.turnHasAssistantText = state.turnHasAssistantText || delta.text.length > 0;
            if (streamKey) {
                await this.onEvent({
                    event: this.subAgentTextEvent(streamKey, trackedBlock.providerItemId, trackedBlock.text),
                    type: 'event',
                });
                return;
            }
            await this.onEvent({ content: delta.text, itemId: trackedBlock.providerItemId, type: 'assistant' });
            return;
        }
        if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && trackedBlock.block.type === 'thinking') {
            trackedBlock.text += delta.thinking;
            const event = {
                ...eventBase(trackedBlock.providerItemId, 'reasoning', 'Thinking'),
                content: trackedBlock.text,
                details: [trackedBlock.text],
                summary: [],
            };
            await this.onEvent({ event: ownedEvent(event, streamKey), type: 'event' });
            return;
        }
        if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string' && trackedBlock.block.type === 'tool_use') {
            trackedBlock.inputJson += delta.partial_json;
            if (isClaudeTaskToolName(trackedBlock.block.name)) return;
            const updatedBlock = { ...trackedBlock.block, input: trackedBlock.inputJson };
            await this.onEvent({
                event: ownedEvent(claudeToolEvent(updatedBlock, 'inProgress', trackedBlock.providerItemId), streamKey),
                type: 'event',
            });
            return;
        }
        if (delta.type !== 'signature_delta') ClaudeStreamingAdapter.ignoreProtocolNoise();
    }

    async handleAssistantCompletion(event, streamKey = null) {
        await this.ensureTurnStarted();
        recordClaudeAssistantUsage(this.messageUsages, event);
        // Only the main agent's messages sample context: a sub agent's window is not the conversation's.
        if (streamKey === null) await this.requestLiveContextWindowUsage();
        if (!Array.isArray(event.message?.content)) {
            await this.emitProtocolError('assistant message missing content', streamKey);
            return;
        }
        const state = this.streamState(streamKey);
        const messageId = event.message.id ?? state.activeMessageId;
        if (typeof messageId !== 'string' || messageId.length === 0) {
            await this.emitProtocolError('missing Claude assistant message id', streamKey);
            return;
        }
        const taskListEvents = this.taskListDecoder.decode(event);
        for (const taskListEvent of taskListEvents) await this.onEvent(taskListEvent);
        const fileEvents = new Map(this.fileResultDecoder.decode(event).map((fileEvent) => [fileEvent.providerItemId, fileEvent]));
        let textOrdinal = 0;
        for (const [index, block] of event.message.content.entries()) {
            if (block.type === 'text' && typeof block.text === 'string') {
                // Same ordinal scheme as streaming so the aggregated copy reconciles regardless of where
                // thinking/tool blocks sit in the aggregated array.
                const providerItemId = namespacedItemId(streamKey, claudeTextItemId(messageId, textOrdinal));
                textOrdinal += 1;
                if (streamKey) {
                    await this.onEvent({
                        event: this.subAgentTextEvent(streamKey, providerItemId, block.text, 'completed'),
                        type: 'event',
                    });
                    continue;
                }
                const streamedItem = this.streamedTextItems.get(providerItemId);
                const separator = streamedItem?.separator ?? (state.turnHasAssistantText ? '\n\n' : '');
                if (!streamedItem) {
                    await this.onEvent({ itemId: providerItemId, type: 'assistantStarted' });
                    // Record the freshly created item so a repeat aggregated delivery of the same step
                    // (the `AskUserQuestion` pause re-emits it) reconciles in place instead of duplicating.
                    this.streamedTextItems.set(providerItemId, { separator });
                }
                state.turnHasAssistantText = state.turnHasAssistantText || block.text.length > 0;
                await this.onEvent({ content: `${separator}${block.text}`, itemId: providerItemId, type: 'assistantCompleted' });
                continue;
            }
            const providerItemId = block.id ?? namespacedItemId(streamKey, `${messageId}:${block.type}:${index}`);
            if (block.type === 'thinking') {
                const content = typeof block.thinking === 'string' ? block.thinking : '';
                await this.completeReasoning(providerItemId, content, streamKey);
                continue;
            }
            if (block.type === 'tool_use') {
                this.rememberSubAgent(block);
                if (isClaudeTaskToolName(block.name)) continue;
                this.toolBlocks.set(providerItemId, { block, providerItemId, streamKey });
                const toolEvent = fileEvents.get(providerItemId) ?? claudeToolEvent(block, 'inProgress', providerItemId);
                await this.onEvent({ event: ownedEvent(toolEvent, streamKey), type: 'event' });
            }
        }
    }

    async handleToolResults(event) {
        if (!Array.isArray(event.message?.content)) return;
        const taskListEvents = this.taskListDecoder.decode(event);
        for (const taskListEvent of taskListEvents) await this.onEvent(taskListEvent);
        const fileEvents = new Map(this.fileResultDecoder.decode(event).map((fileEvent) => [fileEvent.providerItemId, fileEvent]));
        for (const block of event.message.content) {
            if (block?.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue;
            if (this.taskListDecoder.isTaskToolResult(event, block)) continue;
            // Looked up across every stream and every message of the turn, so a result still completes
            // its own row after the next message started or after a sub agent interleaved its frames.
            const trackedTool = this.toolBlocks.get(block.tool_use_id);
            const toolEvent = fileEvents.get(block.tool_use_id) ?? (trackedTool?.block?.type === 'tool_use'
                ? claudeToolEvent(trackedTool.block, block.is_error ? 'failed' : 'completed')
                : eventBase(block.tool_use_id, 'tool.result', 'Tool result', block.is_error ? 'failed' : 'completed'));
            const result = boundedAgentResult(normalizedContent(block.content) ?? '');
            if (toolEvent.type === 'commandExecution') toolEvent.content = result;
            else if (!Object.hasOwn(toolEvent, 'output')) toolEvent.output = result;
            const streamKey = trackedTool?.streamKey ?? null;
            await this.onEvent({ event: ownedEvent(toolEvent, streamKey), type: 'event' });
            const bashEditEvent = fileEvents.get(claudeBashEditItemId(block.tool_use_id));
            if (bashEditEvent) await this.onEvent({ event: ownedEvent(bashEditEvent, streamKey), type: 'event' });
        }
    }

    async handleResult(event) {
        this.cancelTurnEndFallback();
        if (this.awaitingLateResult && !this.turnStarted) {
            // The fallback already completed this turn; the late result only refreshes the usage baseline.
            this.awaitingLateResult = false;
            this.claudeUsageTracker.read(event);
            return;
        }
        const error = event.is_error === true
            ? String(event.error ?? event.result ?? event.message ?? event.errors?.join('\n') ?? 'Claude turn failed')
            : null;
        const missingSession = !this.turnStarted && (
            isClaudeMissingSessionResult(event, this.providerConversationId)
            || isClaudeMissingSession(event, this.turnStarted)
        );
        await this.resetTurnState();
        const usage = this.readResultUsage(event);
        this.messageUsages.clear();
        const compaction = this.compaction;
        this.compaction = null;
        const turnCompletedEvent = {
            ...(compaction ? { compaction: { ...compaction, explanation: event.result } } : {}),
            error, missingSession, type: 'turnCompleted', usage,
        };
        if (error) {
            await this.onEvent(turnCompletedEvent);
            return;
        }
        await this.requestContextWindowUsage(turnCompletedEvent);
    }

    /**
     * Reads the turn usage from a root `result`. An accounting failure is logged and reported as
     * unknown usage, so it can never stop the turn from completing.
     */
    readResultUsage(event) {
        try {
            return this.claudeUsageTracker.read(event, accumulatedClaudeUsage(this.messageUsages));
        } catch (error) {
            console.error('[agent:claude-usage]', { error: String(error), providerConversationId: this.claudeUsageTracker.conversationId });

            return null;
        }
    }

    /** Clears every per-turn record; shared by the `result` completion and the fallback completion. */
    async resetTurnState() {
        this.rootMessage = null;
        for (const requestId of this.pendingApprovals.keys()) {
            this.pendingApprovals.delete(requestId);
            await this.onEvent({ requestId, type: 'approvalResolved' });
        }
        this.streamStates.clear();
        this.subAgentLabels.clear();
        this.toolBlocks.clear();
        this.fileResultDecoder.reset();
        this.taskListDecoder.reset();
        this.streamedTextItems.clear();
        this.pendingQuestions.clear();
        this.clearLiveContextUsageRequest();
        this.turnStarted = false;
    }

    /**
     * Starts the grace period after a root `end_turn` message. Pending questions, approvals and
     * compaction keep the turn open, so they never start it.
     */
    scheduleTurnEndFallback() {
        if (!this.turnStarted || this.compaction) return;
        if (this.pendingQuestions.size > 0 || this.pendingApprovals.size > 0) return;
        this.cancelTurnEndFallback();
        this.turnEndFallbackTimeout = setTimeout(async () => {
            try {
                await this.completeTurnFromFallback();
            } catch (error) {
                console.error('[agent:claude-turn-fallback]', String(error));
            }
        }, CLAUDE_TURN_END_GRACE_MS);
    }

    cancelTurnEndFallback() {
        if (!this.turnEndFallbackTimeout) return;
        clearTimeout(this.turnEndFallbackTimeout);
        this.turnEndFallbackTimeout = null;
    }

    /**
     * Completes a turn whose `result` frame never arrived, using the usage accumulated from its
     * assistant messages. State is settled before the first await so a `result` handled meanwhile
     * is treated as late instead of completing the turn twice.
     */
    async completeTurnFromFallback() {
        this.turnEndFallbackTimeout = null;
        this.awaitingLateResult = true;
        const usage = accumulatedClaudeUsage(this.messageUsages);
        this.messageUsages.clear();
        if (usage) this.claudeUsageTracker.recordFallbackUsage(usage);
        console.warn('[agent:claude-turn-fallback]', {
            graceMs: CLAUDE_TURN_END_GRACE_MS,
            providerConversationId: this.claudeUsageTracker.conversationId,
        });
        await this.resetTurnState();
        const turnCompletedEvent = { error: null, missingSession: false, type: 'turnCompleted', usage };
        await this.onEvent(turnCompletedEvent);
    }

    /** Stops the fallback timer when the session ends. */
    dispose() {
        this.cancelTurnEndFallback();
    }

    async requestContextWindowUsage(turnCompletedEvent) {
        const requestId = `claude-context-usage-${this.contextUsageRequestSequence}`;
        this.contextUsageRequestSequence += 1;
        const timeout = setTimeout(async () => {
            await this.completeContextUsageRequest(requestId, null);
        }, CLAUDE_CONTEXT_USAGE_TIMEOUT_MS);
        this.pendingContextUsage = { requestId, timeout, turnCompletedEvent };
        try {
            await this.writeLine(claudeContextUsageRequest(requestId));
        } catch {
            await this.completeContextUsageRequest(requestId, null);
        }
    }

    /**
     * Samples the context window mid-turn, once per completed root assistant message. Single flight:
     * a burst of messages cannot queue requests, and a failed write reports nothing rather than
     * throwing into the message pump, because a lost sample is cosmetic while a throw ends the turn.
     */
    async requestLiveContextWindowUsage() {
        if (this.pendingLiveContextUsage || !this.turnStarted) return;
        const requestId = `claude-context-usage-${this.contextUsageRequestSequence}`;
        this.contextUsageRequestSequence += 1;
        const timeout = setTimeout(() => {
            if (this.pendingLiveContextUsage?.requestId === requestId) this.pendingLiveContextUsage = null;
        }, CLAUDE_LIVE_CONTEXT_USAGE_TIMEOUT_MS);
        this.pendingLiveContextUsage = { requestId, timeout };
        try {
            await this.writeLine(claudeContextUsageRequest(requestId));
        } catch {
            if (this.pendingLiveContextUsage?.requestId === requestId) this.clearLiveContextUsageRequest();
        }
    }

    clearLiveContextUsageRequest() {
        if (!this.pendingLiveContextUsage) return;
        clearTimeout(this.pendingLiveContextUsage.timeout);
        this.pendingLiveContextUsage = null;
    }

    async handleContextUsageResponse(event) {
        if (event.response?.request_id === 'compact-initialize') {
            if (event.response.subtype !== 'success') throw new Error('Claude session initialization failed');
            await this.onEvent({ conversationId: this.providerConversationId, type: 'sessionStarted' });
            await this.onEvent({ type: 'sessionReady' });
            return;
        }
        const requestId = event.response?.request_id;
        if (requestId === this.pendingContextUsage?.requestId) {
            await this.completeContextUsageRequest(requestId, claudeContextWindowUsage(event));
            return;
        }
        if (requestId !== this.pendingLiveContextUsage?.requestId) return;
        this.clearLiveContextUsageRequest();
        const contextWindowUsage = claudeContextWindowUsage(event);
        // An unusable answer leaves the ring on its last value: `handleUsage` reads a null context
        // usage as "delete it", which would blank the ring in the middle of a turn.
        if (!contextWindowUsage) return;
        // Read at response time, so a message that completed while the request was in flight counts.
        await this.onEvent({ contextWindowUsage, type: 'usage', usage: accumulatedClaudeUsage(this.messageUsages) });
    }

    async completeContextUsageRequest(requestId, contextWindowUsage) {
        const pendingContextUsage = this.pendingContextUsage;
        if (!pendingContextUsage || pendingContextUsage.requestId !== requestId) return;
        clearTimeout(pendingContextUsage.timeout);
        this.pendingContextUsage = null;
        await this.onEvent({ ...pendingContextUsage.turnCompletedEvent, contextWindowUsage });
    }

    static ignoreProtocolNoise() {
        // Valid protocol additions need no user-facing event until adapter support exists.
    }

    async emitProtocolError(content, streamKey = null) {
        const messageId = this.streamStates.get(streamKey)?.activeMessageId ?? 'unknown-message';
        const providerItemId = namespacedItemId(streamKey, `error:${messageId}:${this.protocolErrorSequence}`);
        this.protocolErrorSequence += 1;
        const event = { ...eventBase(providerItemId, 'error', 'Claude protocol error', 'failed'), content };
        await this.onEvent({ event: ownedEvent(event, streamKey), type: 'event' });
    }
}

module.exports = { CLAUDE_TURN_END_GRACE_MS, ClaudeStreamingAdapter };
