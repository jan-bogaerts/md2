import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { AGENT_RESULT_MAX_LENGTH } from '../../../../shared/agent_conversations.mjs';

const require = createRequire(import.meta.url);
const { CLAUDE_TURN_END_GRACE_MS } = require('./agent_claude_streaming_adapter');
const { createAgentProviderProtocolParser } = require('./agent_provider_protocol');
const { createAgentStreamingAdapter } = require('./agent_streaming_adapter_factory');
const { createRun } = require('./agent_run_state');
const { AgentRunnerService } = require('./agent_runner_service');
const { AgentStreamingEventPublisher } = require('./agent_streaming_event_publisher');
const { CODEX_TASK_TRACKING_INSTRUCTIONS } = require('./agent_task_tracking');
const { ClaudeUsageTracker } = require('./claude_usage_tracker');

function harness(agent, providerConversationId = null, executionSettings = {}, taskTrackingEnabled = false, coalesceEvents = false) {
    const events = [];
    const runtimeEvents = [];
    const writes = [];
    const eventPublisher = coalesceEvents
        ? new AgentStreamingEventPublisher(async (event) => events.push(event))
        : null;
    const adapter = createAgentStreamingAdapter(
        agent,
        (message) => writes.push(message),
        eventPublisher ? (event) => eventPublisher.publish(event) : (event) => events.push(event),
        'C:\\repo',
        providerConversationId,
        (event) => runtimeEvents.push(event),
        executionSettings,
        null,
        taskTrackingEnabled,
    );

    return { adapter, eventPublisher, events, runtimeEvents, writes };
}

function codexBreakdown(cachedInputTokens, inputTokens, outputTokens, reasoningOutputTokens) {
    return {
        cachedInputTokens,
        inputTokens,
        outputTokens,
        reasoningOutputTokens,
        totalTokens: inputTokens + outputTokens,
    };
}

function codexTokenUsage(last, total) {
    return {
        method: 'thread/tokenUsage/updated',
        params: { tokenUsage: { last, modelContextWindow: 258_400, total } },
    };
}

const ROOT_COLLABORATION_ITEM = {
    agentsStates: { 'thread-child': { status: 'running' } },
    id: 'wait-1',
    prompt: 'investigate',
    receiverThreadIds: ['thread-child'],
    status: 'inProgress',
    tool: 'wait',
    type: 'collabAgentToolCall',
};

function subAgentActivity(id, agentThreadId, agentPath) {
    return { agentPath, agentThreadId, id, kind: 'started', type: 'subAgentActivity' };
}

/** Brings a Codex adapter to a running root turn whose collaboration call has started one child thread. */
async function startCodexCollaboration(coalesceEvents = false) {
    const started = harness('codex', null, {}, false, coalesceEvents);
    const { adapter } = started;

    await adapter.start('plan');
    await adapter.handleMessage({ id: 1, result: {} });
    await adapter.handleMessage({ id: 3, result: { thread: { id: 'thread-root' } } });
    await adapter.handleMessage({
        method: 'turn/started',
        params: { threadId: 'thread-root', turn: { id: 'turn-root' }, turnId: 'turn-root' },
    });
    await adapter.handleMessage({
        method: 'item/started',
        params: { item: ROOT_COLLABORATION_ITEM, threadId: 'thread-root', turnId: 'turn-root' },
    });
    await adapter.handleMessage({
        method: 'turn/started',
        params: { threadId: 'thread-child', turn: { id: 'turn-child' }, turnId: 'turn-child' },
    });

    return started;
}

const SUB_AGENT_TOOL_USE_ID = 'tool-sub-agent';

function claudeStreamEvent(event, parentToolUseId = null) {
    return {
        event,
        ...(parentToolUseId ? { parent_tool_use_id: parentToolUseId } : {}),
        type: 'stream_event',
    };
}

function claudeContextUsageResponse(requestId, response, subtype = 'success') {
    return {
        response: { request_id: requestId, response, subtype },
        type: 'control_response',
    };
}

function latestClaudeContextUsageRequest(writes) {
    return writes.findLast(({ request, type }) => type === 'control_request' && request?.subtype === 'get_context_usage');
}

function claudeRootAssistant(messageId, inputTokens, outputTokens) {
    return {
        message: {
            content: [],
            id: messageId,
            usage: {
                cache_creation_input_tokens: 0,
                cache_read_input_tokens: 0,
                input_tokens: inputTokens,
                output_tokens: outputTokens,
            },
        },
        type: 'assistant',
    };
}

function claudeTaskFixtureEvents() {
    return [
        {
            message: {
                content: [{
                    id: 'task-create-root', input: { activeForm: 'Building root', subject: 'Build root' },
                    name: 'TaskCreate', type: 'tool_use',
                }], id: 'task-message-1',
            },
            type: 'assistant',
        },
        {
            message: { content: [{ content: 'created', tool_use_id: 'task-create-root', type: 'tool_result' }] },
            tool_use_result: { task: { id: '1' } },
            type: 'user',
        },
        {
            message: {content: [{id: 'task-update-progress', input: { status: 'in_progress', taskId: '1' }, name: 'TaskUpdate', type: 'tool_use'}], id: 'task-message-2'},
            type: 'assistant',
        },
        {
            message: {
                content: [{
                    id: 'task-create-child', input: { activeForm: 'Building child', subject: 'Build child' },
                    name: 'TaskCreate', type: 'tool_use',
                }], id: 'task-message-child',
            },
            parent_tool_use_id: SUB_AGENT_TOOL_USE_ID,
            type: 'assistant',
        },
        {
            message: { content: [{ content: 'created', tool_use_id: 'task-create-child', type: 'tool_result' }] },
            parent_tool_use_id: SUB_AGENT_TOOL_USE_ID,
            tool_use_result: { task: { id: '2' } },
            type: 'user',
        },
        {
            message: {content: [{id: 'task-update-complete', input: { id: '1', status: 'completed' }, name: 'TaskUpdate', type: 'tool_use'}], id: 'task-message-3'},
            type: 'assistant',
        },
        {
            message: {
                content: [{
                    id: 'task-create-failed', input: { activeForm: 'Failing', subject: 'Failed task' },
                    name: 'TaskCreate', type: 'tool_use',
                }], id: 'task-message-4',
            },
            type: 'assistant',
        },
        {
            message: { content: [{ content: 'failed', is_error: true, tool_use_id: 'task-create-failed', type: 'tool_result' }] },
            tool_use_result: { task: { id: '3' } },
            type: 'user',
        },
        {
            message: {content: [{id: 'task-update-delete', input: { status: 'deleted', task_id: '1' }, name: 'TaskUpdate', type: 'tool_use'}], id: 'task-message-5'},
            type: 'assistant',
        },
        {
            message: {
                content: [
                    { id: 'task-get', input: { taskId: '2' }, name: 'TaskGet', type: 'tool_use' },
                    { id: 'task-list', input: {}, name: 'TaskList', type: 'tool_use' },
                ], id: 'task-message-6',
            },
            type: 'assistant',
        },
        {
            message: {
                content: [
                    { content: 'task', tool_use_id: 'task-get', type: 'tool_result' },
                    { content: 'tasks', tool_use_id: 'task-list', type: 'tool_result' },
                ],
            },
            type: 'user',
        },
    ];
}

async function answerClaudeContextUsage(adapter, writes, response = { maxTokens: 258_400, totalTokens: 42_000 }) {
    const request = latestClaudeContextUsageRequest(writes);
    await adapter.handleMessage(claudeContextUsageResponse(request.request_id, response));
}

describe('ClaudeStreamingAdapter', () => {
    it('writes multiple user turns and treats each result as a turn boundary', async () => {
        const { adapter, events, writes } = harness('claude');

        await adapter.start('plan');
        await adapter.handleMessage({ session_id: 'session-1', subtype: 'init', type: 'system' });
        await adapter.handleMessage({ message: { content: [{ text: 'proposal', type: 'text' }], id: 'message-1' }, type: 'assistant' });
        await adapter.handleMessage({
            total_cost_usd: 0.01,
            type: 'result',
            usage: { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, input_tokens: 4, output_tokens: 2 },
        });
        await answerClaudeContextUsage(adapter, writes);
        await adapter.sendMessage('approved');

        expect(writes).toEqual([
            { message: { content: 'plan', role: 'user' }, type: 'user' },
            // The completed root assistant message samples context live, before the turn-boundary request.
            {
                request: { subtype: 'get_context_usage' },
                request_id: 'claude-context-usage-1',
                type: 'control_request',
            },
            {
                request: { subtype: 'get_context_usage' },
                request_id: 'claude-context-usage-2',
                type: 'control_request',
            },
            { message: { content: 'approved', role: 'user' }, type: 'user' },
        ]);
        expect(events).toContainEqual({ conversationId: 'session-1', type: 'sessionStarted' });
        expect(events).toContainEqual({ content: 'proposal', itemId: 'message-1:text:0', type: 'assistantCompleted' });
        expect(events.at(-1)).toMatchObject({ error: null, type: 'turnCompleted' });
    });

    it('delays completion and maps only the matching context usage response without changing turn usage', async () => {
        const { adapter, events, writes } = harness('claude');
        const result = {
            total_cost_usd: 0.25,
            type: 'result',
            usage: { cache_creation_input_tokens: 3, cache_read_input_tokens: 10, input_tokens: 5, output_tokens: 7 },
        };

        await adapter.handleMessage(result);

        expect(writes).toEqual([{
            request: { subtype: 'get_context_usage' },
            request_id: 'claude-context-usage-1',
            type: 'control_request',
        }]);
        expect(events).toEqual([]);

        await adapter.handleMessage(claudeContextUsageResponse('unrelated-request', { maxTokens: 1, totalTokens: 1 }));
        expect(events).toEqual([]);

        await adapter.handleMessage(claudeContextUsageResponse('claude-context-usage-1', {
            maxTokens: 258_400,
            rawMaxTokens: 300_000,
            totalTokens: 42_000,
        }));

        expect(events).toEqual([{
            contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 },
            error: null,
            missingSession: false,
            type: 'turnCompleted',
            usage: {
                cachedInputTokens: 13,
                costUsd: 0.25,
                inputTokens: 5,
                outputTokens: 7,
                reasoningTokens: 0,
                totalTokens: 25,
            },
        }]);
    });

    it('falls back to deduplicated root and sub-agent message usage when result cache counters are missing', async () => {
        const { adapter, events, writes } = harness('claude');
        const rootAssistant = {
            message: {
                content: [],
                id: 'message-1',
                usage: { cache_creation_input_tokens: 3, cache_read_input_tokens: 10, input_tokens: 5, output_tokens: 7 },
            },
            type: 'assistant',
        };
        const subAgentAssistant = {
            message: {
                content: [],
                id: 'message-1',
                usage: { cache_creation_input_tokens: 2, cache_read_input_tokens: 20, input_tokens: 4, output_tokens: 6 },
            },
            parent_tool_use_id: SUB_AGENT_TOOL_USE_ID,
            type: 'assistant',
        };

        await adapter.handleMessage(rootAssistant);
        await adapter.handleMessage(rootAssistant);
        await adapter.handleMessage(subAgentAssistant);
        await adapter.handleMessage({ total_cost_usd: 0.25, type: 'result', usage: { input_tokens: 9, output_tokens: 13 } });
        await answerClaudeContextUsage(adapter, writes);

        expect(events.at(-1)).toMatchObject({
            type: 'turnCompleted',
            usage: {
                cachedInputTokens: 35,
                costUsd: 0.25,
                inputTokens: 9,
                outputTokens: 13,
                reasoningTokens: 0,
                totalTokens: 57,
            },
        });
    });

    it('samples context live when a root assistant message completes and reports the accumulated turn usage', async () => {
        const { adapter, events, writes } = harness('claude');

        await adapter.handleMessage(claudeRootAssistant('message-1', 5, 7));

        expect(writes).toEqual([{
            request: { subtype: 'get_context_usage' },
            request_id: 'claude-context-usage-1',
            type: 'control_request',
        }]);
        expect(events.filter(({ type }) => type === 'usage')).toEqual([]);

        // A second message completes while the request is in flight, so its tokens must be counted too.
        await adapter.handleMessage(claudeRootAssistant('message-2', 3, 4));
        await adapter.handleMessage(claudeContextUsageResponse('claude-context-usage-1', {
            maxTokens: 258_400,
            totalTokens: 42_000,
        }));

        expect(events.filter(({ type }) => type === 'usage')).toEqual([{
            contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 },
            type: 'usage',
            usage: expect.objectContaining({ inputTokens: 8, outputTokens: 11, totalTokens: 19 }),
        }]);
    });

    it('issues no second live context request while the first is unanswered', async () => {
        const { adapter, writes } = harness('claude');

        await adapter.handleMessage(claudeRootAssistant('message-1', 5, 7));
        await adapter.handleMessage(claudeRootAssistant('message-2', 3, 4));

        expect(writes.filter(({ type }) => type === 'control_request')).toHaveLength(1);
    });

    it('samples context again for the next root message once the live request expires', async () => {
        vi.useFakeTimers();
        try {
            const { adapter, events, writes } = harness('claude');

            await adapter.handleMessage(claudeRootAssistant('message-1', 5, 7));
            await vi.advanceTimersByTimeAsync(10_000);
            await adapter.handleMessage(claudeRootAssistant('message-2', 3, 4));

            expect(writes.filter(({ type }) => type === 'control_request').map(({ request_id: id }) => id)).toEqual([
                'claude-context-usage-1',
                'claude-context-usage-2',
            ]);
            // The expired request reports nothing, so the ring keeps its last value.
            expect(events.filter(({ type }) => type === 'usage')).toEqual([]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('issues no live context request for a sub agent assistant message', async () => {
        const { adapter, writes } = harness('claude');

        await adapter.handleMessage({
            ...claudeRootAssistant('message-1', 5, 7),
            parent_tool_use_id: SUB_AGENT_TOOL_USE_ID,
        });

        expect(writes.filter(({ type }) => type === 'control_request')).toEqual([]);
    });

    it.each([
        ['a malformed payload', { maxTokens: 0, totalTokens: 42_000 }, 'success'],
        ['an error subtype', { message: 'Unavailable' }, 'error'],
    ])('reports nothing for a live context response with %s', async (description, response, subtype) => {
        const { adapter, events } = harness('claude');

        await adapter.handleMessage(claudeRootAssistant('message-1', 5, 7));
        await adapter.handleMessage(claudeContextUsageResponse('claude-context-usage-1', response, subtype));

        expect(events.filter(({ type }) => type === 'usage')).toEqual([]);
    });

    it('discards a live context response that arrives after the turn ended', async () => {
        const { adapter, events, writes } = harness('claude');

        await adapter.handleMessage(claudeRootAssistant('message-1', 5, 7));
        await adapter.handleMessage({ total_cost_usd: 0.25, type: 'result', usage: { input_tokens: 9, output_tokens: 13 } });

        // The turn-boundary request still withholds `turnCompleted` until its own response arrives.
        expect(events.filter(({ type }) => type === 'turnCompleted')).toEqual([]);

        await adapter.handleMessage(claudeContextUsageResponse('claude-context-usage-1', {
            maxTokens: 100_000,
            totalTokens: 90_000,
        }));

        expect(events.filter(({ type }) => type === 'usage')).toEqual([]);
        expect(events.filter(({ type }) => type === 'turnCompleted')).toEqual([]);

        await answerClaudeContextUsage(adapter, writes, { maxTokens: 258_400, totalTokens: 42_000 });

        expect(events.filter(({ type }) => type === 'usage')).toEqual([]);
        expect(events.at(-1)).toMatchObject({
            contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 },
            type: 'turnCompleted',
        });
    });

    it('reports the latest context snapshot independently for each successful turn', async () => {
        const { adapter, events, writes } = harness('claude');

        await adapter.handleMessage({ type: 'result' });
        await answerClaudeContextUsage(adapter, writes, { maxTokens: 100_000, totalTokens: 5 });
        await adapter.handleMessage({ type: 'result' });
        await answerClaudeContextUsage(adapter, writes, { maxTokens: 258_400, totalTokens: 42_000 });

        expect(writes.filter(({ type }) => type === 'control_request').map(({ request_id: requestId }) => requestId)).toEqual([
            'claude-context-usage-1',
            'claude-context-usage-2',
        ]);
        expect(events.filter(({ type }) => type === 'turnCompleted')).toEqual([
            expect.objectContaining({ contextWindowUsage: { capacityTokens: 100_000, usedTokens: 5 } }),
            expect.objectContaining({ contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 } }),
        ]);
    });

    it.each([
        ['missing totalTokens', { maxTokens: 258_400 }],
        ['zero maxTokens', { maxTokens: 0, totalTokens: 42_000 }],
        ['negative totalTokens', { maxTokens: 258_400, totalTokens: -1 }],
        ['non-integer maxTokens', { maxTokens: 258_400.5, totalTokens: 42_000 }],
        ['unsafe totalTokens', { maxTokens: 258_400, totalTokens: Number.MAX_SAFE_INTEGER + 1 }],
        ['rawMaxTokens without maxTokens', { rawMaxTokens: 300_000, totalTokens: 42_000 }],
    ])('clears context snapshot for %s', async (description, response) => {
        const { adapter, events, writes } = harness('claude');

        await adapter.handleMessage({ type: 'result' });
        await answerClaudeContextUsage(adapter, writes, response);

        expect(events.at(-1)).toMatchObject({ contextWindowUsage: null, error: null, type: 'turnCompleted' });
    });

    it.each(['error', 'unsupported'])('clears context snapshot for a matching %s response', async (subtype) => {
        const { adapter, events, writes } = harness('claude');

        await adapter.handleMessage({ type: 'result' });
        const request = latestClaudeContextUsageRequest(writes);
        await adapter.handleMessage(claudeContextUsageResponse(request.request_id, { message: 'Unavailable' }, subtype));

        expect(events.at(-1)).toMatchObject({ contextWindowUsage: null, error: null, type: 'turnCompleted' });
    });

    it('times out successfully and ignores the late response while a newer request is pending', async () => {
        vi.useFakeTimers();
        try {
            const { adapter, events, writes } = harness('claude');

            await adapter.handleMessage({ type: 'result' });
            await vi.advanceTimersByTimeAsync(1_000);

            expect(events).toEqual([expect.objectContaining({ contextWindowUsage: null, error: null, type: 'turnCompleted' })]);

            await adapter.handleMessage({ type: 'result' });
            await adapter.handleMessage(claudeContextUsageResponse('claude-context-usage-1', {
                maxTokens: 100_000,
                totalTokens: 90_000,
            }));
            expect(events).toHaveLength(1);

            await answerClaudeContextUsage(adapter, writes, { maxTokens: 258_400, totalTokens: 42_000 });
            expect(events).toEqual([
                expect.objectContaining({ contextWindowUsage: null, type: 'turnCompleted' }),
                expect.objectContaining({
                    contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 },
                    type: 'turnCompleted',
                }),
            ]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('correlates structured question answers through the Claude control protocol', async () => {
        const { adapter, events, writes } = harness('claude');
        const questions = [{ header: 'Confirm', options: [{ label: 'Yes' }], question: 'Proceed?' }];

        await adapter.handleMessage({
            request: {
                input: { questions },
                subtype: 'can_use_tool',
                tool_name: 'AskUserQuestion',
                tool_use_id: 'tool-1',
            },
            request_id: 'request-1',
            type: 'control_request',
        });
        await adapter.answerQuestion('request-1', { 'claude-question-0': ['Yes'] });

        expect(events).toContainEqual({
            questions: [{ ...questions[0], id: 'claude-question-0' }],
            requestId: 'request-1',
            type: 'question',
        });
        expect(writes.at(-1)).toEqual({
            response: {
                request_id: 'request-1',
                response: {
                    behavior: 'allow',
                    toolUseID: 'tool-1',
                    updatedInput: { answers: { 'Proceed?': ['Yes'] }, questions },
                },
                subtype: 'success',
            },
            type: 'control_response',
        });
    });

    it('dismisses Claude questions with a non-interrupting deny response', async () => {
        const { adapter, writes } = harness('claude');
        const questions = [{ header: 'Confirm', options: [{ label: 'Yes' }], question: 'Proceed?' }];

        await adapter.handleMessage({
            request: {
                input: { questions },
                subtype: 'can_use_tool',
                tool_name: 'AskUserQuestion',
                tool_use_id: 'tool-1',
            },
            request_id: 'request-1',
            type: 'control_request',
        });
        await adapter.dismissQuestion('request-1');

        expect(writes.at(-1)).toEqual({
            response: {
                request_id: 'request-1',
                response: {
                    behavior: 'deny',
                    message: 'User dismissed questions',
                    toolUseID: 'tool-1',
                },
                subtype: 'success',
            },
            type: 'control_response',
        });
        await expect(adapter.answerQuestion('request-1', { 'claude-question-0': ['Yes'] }))
            .rejects.toThrow('Unknown or stale Claude question request id');
    });

    it('maps root-confined file changes and tool lifecycle events', async () => {
        const { adapter, events } = harness('claude');

        await adapter.handleMessage({
            message: {
                content: [
                    { id: 'tool-1', input: { file_path: 'design\\feature.md' }, name: 'Write', type: 'tool_use' },
                    { id: 'tool-2', input: { file_path: 'C:\\outside\\secret.md' }, name: 'Edit', type: 'tool_use' },
                ],
                id: 'message-1',
            },
            type: 'assistant',
        });
        await adapter.handleMessage({
            message: { content: [{ content: 'written', tool_use_id: 'tool-1', type: 'tool_result' }] },
            tool_use_result: { structuredPatch: [{ lines: ['+first', '+second'] }], type: 'update' },
            type: 'user',
        });

        expect(events).toContainEqual({
            event: expect.objectContaining({content: 'design\\feature.md', paths: ['design/feature.md'], providerItemId: 'tool-1', type: 'fileChange'}),
            type: 'event',
        });
        expect(events).toContainEqual({
            event: expect.objectContaining({
                deletions: 0,
                insertions: 2,
                output: 'written',
                paths: ['design/feature.md'],
                providerItemId: 'tool-1',
                status: 'completed',
            }),
            type: 'event',
        });
    });

    it('normalizes equivalent streaming and one-shot Claude file results identically', async () => {
        const assistantEvent = {
            message: {
                content: [{ id: 'edit-parity', input: { file_path: 'design/parity.md' }, name: 'Edit', type: 'tool_use' }],
                id: 'message-parity',
            },
            type: 'assistant',
        };
        const resultEvent = {
            message: { content: [{ content: 'updated', tool_use_id: 'edit-parity', type: 'tool_result' }] },
            tool_use_result: { structuredPatch: [{ lines: ['-before', '+after'] }] },
            type: 'user',
        };
        const streaming = harness('claude');
        await streaming.adapter.handleMessage(assistantEvent);
        await streaming.adapter.handleMessage(resultEvent);
        const protocolEvents = [];
        const parser = createAgentProviderProtocolParser('claude', (event) => protocolEvents.push(event), vi.fn(), 'C:\\repo');
        parser.push(`${JSON.stringify(assistantEvent)}\n${JSON.stringify(resultEvent)}\n`);
        parser.finish();

        const streamingCompletion = streaming.events.findLast(({ event }) => event?.providerItemId === 'edit-parity').event;
        expect(streamingCompletion).toEqual(protocolEvents.at(-1).providerEvents[0]);
    });

    it.each([
        ['the main agent', null],
        ['a sub agent', SUB_AGENT_TOOL_USE_ID],
    ])('keeps the command row and adds the one-shot file change for Bash edits by %s', async (_owner, parentToolUseId) => {
        const parentFields = parentToolUseId ? { parent_tool_use_id: parentToolUseId } : {};
        const ownerFields = parentToolUseId ? { parentItemId: parentToolUseId } : {};
        const resultEvent = {
            ...parentFields,
            message: { content: [{ content: 'edited', tool_use_id: 'bash-edit', type: 'tool_result' }] },
            tool_use_result: {
                bashEditDiff: {
                    changedFiles: ['design/card.md'],
                    files: [{ filePath: 'design/card.md', hunks: [{ lines: ['-old', '+new', '+extra'] }] }],
                    moreFiles: 0,
                },
            },
            type: 'user',
        };
        const { adapter, events } = harness('claude');
        await adapter.handleMessage({
            ...parentFields,
            message: {
                content: [{ id: 'bash-edit', input: { command: 'sed -i s/old/new/ design/card.md' }, name: 'Bash', type: 'tool_use' }],
                id: 'message-bash-edit',
            },
            type: 'assistant',
        });
        await adapter.handleMessage(resultEvent);
        const protocolEvents = [];
        const parser = createAgentProviderProtocolParser('claude', (event) => protocolEvents.push(event), vi.fn(), 'C:\\repo');
        parser.push(`${JSON.stringify(resultEvent)}\n`);
        parser.finish();

        const [commandEvent, fileChangeEvent] = events.slice(-2).map(({ event }) => event);
        expect(commandEvent).toMatchObject({
            ...ownerFields,
            command: 'sed -i s/old/new/ design/card.md',
            content: 'edited',
            providerItemId: 'bash-edit',
            status: 'completed',
            type: 'commandExecution',
        });
        expect(fileChangeEvent).toMatchObject({ deletions: 1, insertions: 2, paths: ['design/card.md'], type: 'fileChange' });
        expect(fileChangeEvent).toEqual({ ...protocolEvents.at(-1).providerEvents[0], ...ownerFields });
    });

    it('decodes identical Claude task fixtures through streaming and one-shot paths without transcript rows', async () => {
        const fixtureEvents = claudeTaskFixtureEvents();
        const streaming = harness('claude');
        await streaming.adapter.handleMessage(claudeStreamEvent({ message: { id: 'task-message-1' }, type: 'message_start' }));
        await streaming.adapter.handleMessage(claudeStreamEvent({
            content_block: { id: 'task-create-root', input: {}, name: 'TaskCreate', type: 'tool_use' },
            index: 0,
            type: 'content_block_start',
        }));
        await streaming.adapter.handleMessage(claudeStreamEvent({
            delta: { partial_json: '{"subject":"Build root"}', type: 'input_json_delta' },
            index: 0,
            type: 'content_block_delta',
        }));
        for (const event of fixtureEvents) await streaming.adapter.handleMessage(event);

        const protocolEvents = [];
        const parser = createAgentProviderProtocolParser('claude', (event) => protocolEvents.push(event), vi.fn(), 'C:\\repo');
        for (const event of fixtureEvents) parser.push(`${JSON.stringify(event)}\n`);
        parser.finish();

        const streamingTaskLists = streaming.events
            .filter(({ type }) => type === 'taskList')
            .map(({ taskList }) => taskList.tasks);
        const protocolTaskLists = protocolEvents
            .filter(({ type }) => type === 'taskList')
            .map(({ taskList }) => taskList.tasks);
        expect(streamingTaskLists).toEqual([
            [{ activeForm: 'Building root', id: '1', status: 'pending', subject: 'Build root' }],
            [{ activeForm: 'Building root', id: '1', status: 'inProgress', subject: 'Build root' }],
            [
                { activeForm: 'Building root', id: '1', status: 'inProgress', subject: 'Build root' },
                { activeForm: 'Building child', id: '2', status: 'pending', subject: 'Build child' },
            ],
            [
                { activeForm: 'Building root', id: '1', status: 'completed', subject: 'Build root' },
                { activeForm: 'Building child', id: '2', status: 'pending', subject: 'Build child' },
            ],
            [{ activeForm: 'Building child', id: '2', status: 'pending', subject: 'Build child' }],
        ]);
        expect(protocolTaskLists).toEqual(streamingTaskLists);
        expect(streaming.events.filter(({ event }) => event?.type?.startsWith('tool.Task'))).toEqual([]);
        const ordinaryProtocolEvents = protocolEvents.filter(({ type }) => type !== 'taskList');
        expect(ordinaryProtocolEvents.every(({ transcriptEvents }) => transcriptEvents.length === 0)).toBe(true);
    });

    it('seeds the Claude task list decoder from a persisted conversation task list', async () => {
        const events = [];
        const initialTaskList = {
            tasks: [{ activeForm: 'Building root', id: '1', status: 'inProgress', subject: 'Build root' }],
            updatedAt: '2026-10-16T10:00:00.000Z',
        };
        const adapter = createAgentStreamingAdapter(
            'claude',
            vi.fn(),
            (event) => events.push(event),
            'C:\\repo',
            'session-1',
            vi.fn(),
            {},
            null,
            false,
            initialTaskList,
        );

        await adapter.handleMessage({
            message: {content: [{id: 'task-update-complete', input: { status: 'completed', taskId: '1' }, name: 'TaskUpdate', type: 'tool_use'}], id: 'task-message-1'},
            type: 'assistant',
        });

        expect(events.filter(({ type }) => type === 'taskList').at(-1).taskList.tasks).toEqual([
            { activeForm: 'Building root', id: '1', status: 'completed', subject: 'Build root' },
        ]);
    });

    it('bounds Claude command and tool results without truncating their inputs or duplicating command output', async () => {
        const { adapter, events } = harness('claude');
        const command = 'x'.repeat(10_000);
        const result = `${'start'.repeat(1_000)}${'middle'.repeat(1_000)}${'end'.repeat(1_000)}`;

        await adapter.handleMessage({
            event: { message: { id: 'message-1' }, type: 'message_start' },
            type: 'stream_event',
        });
        await adapter.handleMessage({
            event: {
                content_block: { id: 'command-1', input: { command }, name: 'Bash', type: 'tool_use' },
                index: 0,
                type: 'content_block_start',
            },
            type: 'stream_event',
        });
        await adapter.handleMessage({
            event: {
                content_block: { id: 'tool-1', input: { query: command }, name: 'Search', type: 'tool_use' },
                index: 1,
                type: 'content_block_start',
            },
            type: 'stream_event',
        });
        await adapter.handleMessage({
            message: {
                content: [
                    { content: result, tool_use_id: 'command-1', type: 'tool_result' },
                    { content: result, tool_use_id: 'tool-1', type: 'tool_result' },
                ],
            },
            type: 'user',
        });

        const commandEvent = events.findLast(({ event }) => event?.providerItemId === 'command-1').event;
        const toolEvent = events.findLast(({ event }) => event?.providerItemId === 'tool-1').event;
        expect(commandEvent.command).toBe(command);
        expect(commandEvent.content).toHaveLength(AGENT_RESULT_MAX_LENGTH);
        expect(commandEvent).not.toHaveProperty('output');
        expect(toolEvent.content).toBe(JSON.stringify({ query: command }));
        expect(toolEvent.output).toHaveLength(AGENT_RESULT_MAX_LENGTH);
        expect(commandEvent.content).toMatch(/^start/u);
        expect(commandEvent.content).toMatch(/end$/u);
    });

    it('reports only structured pre-turn missing-session results as resumable', async () => {
        const missing = harness('claude', 'session-missing');
        await missing.adapter.handleMessage({
            errors: ['No conversation found with session ID: session-missing'],
            is_error: true,
            session_id: 'session-missing',
            subtype: 'error_during_execution',
            type: 'result',
        });
        const started = harness('claude', 'session-missing');
        await started.adapter.handleMessage({ message: { content: [{ text: 'started', type: 'text' }], id: 'message-1' }, type: 'assistant' });
        await started.adapter.handleMessage({
            errors: ['No conversation found with session ID: session-missing'],
            is_error: true,
            session_id: 'session-missing',
            subtype: 'error_during_execution',
            type: 'result',
        });

        expect(missing.events.at(-1)).toMatchObject({ missingSession: true, type: 'turnCompleted' });
        expect(started.events.at(-1)).toMatchObject({ missingSession: false, type: 'turnCompleted' });
        expect(started.events).toContainEqual({ type: 'turnStarted' });
    });

    it('separates assistant messages within a turn and restarts the separator each turn', async () => {
        const { adapter, events, writes } = harness('claude');
        let messageIndex = 0;
        const assistantMessage = (text) => {
            messageIndex += 1;

            return { message: { content: [{ text, type: 'text' }], id: `message-${messageIndex}` }, type: 'assistant' };
        };

        await adapter.handleMessage(assistantMessage('first'));
        await adapter.handleMessage(assistantMessage('second'));
        await adapter.handleMessage({ type: 'result' });
        await answerClaudeContextUsage(adapter, writes);
        await adapter.handleMessage(assistantMessage('next turn'));

        const assistantEvents = events.filter(({ type }) => type === 'assistantCompleted');
        expect(assistantEvents).toEqual([
            { content: 'first', itemId: 'message-1:text:0', type: 'assistantCompleted' },
            { content: '\n\nsecond', itemId: 'message-2:text:0', type: 'assistantCompleted' },
            { content: 'next turn', itemId: 'message-3:text:0', type: 'assistantCompleted' },
        ]);
    });

    it.each([
        ['omits', null],
        ['revises', 'Final reasoning'],
    ])('keeps one completed reasoning entry when Claude %s thinking after block stop', async (_, revision) => {
        const { adapter, events, writes } = harness('claude');
        await adapter.handleMessage(claudeStreamEvent({ message: { id: 'task-message-1' }, type: 'message_start' }));
        await adapter.handleMessage(claudeStreamEvent({content_block: { thinking: 'Check', type: 'thinking' }, index: 0, type: 'content_block_start'}));
        for (const thinking of [' the', ' task']) {
            await adapter.handleMessage(claudeStreamEvent({delta: { thinking, type: 'thinking_delta' }, index: 0, type: 'content_block_delta'}));
        }
        const stop = claudeStreamEvent({ index: 0, type: 'content_block_stop' });
        await adapter.handleMessage(stop);
        const providerItemId = 'task-message-1:thinking:0';
        expect(events.at(-1).event).toMatchObject({content: 'Check the task', details: ['Check the task'], providerItemId, status: 'completed', type: 'reasoning'});
        const countAfterStop = events.length;
        await adapter.handleMessage(stop);
        expect(events).toHaveLength(countAfterStop);

        const [task, result] = claudeTaskFixtureEvents();
        if (revision) task.message.content.unshift({ thinking: revision, type: 'thinking' });
        await adapter.handleMessage(task);
        await adapter.handleMessage(result);
        await adapter.handleMessage({message: { content: [{ text: 'Done', type: 'text' }], id: 'output' }, type: 'assistant'});
        await adapter.handleMessage({ type: 'result' });
        await answerClaudeContextUsage(adapter, writes);

        const entries = [{ id: 'prompt', kind: 'message', role: 'user', sequence: 1 }];
        const conversation = { entries, id: 'conversation', providerSessions: [], status: 'running' };
        const run = createRun({ agent: 'claude', conversation, id: 'run', nextSequence: 2, request: {} });
        const service = new AgentRunnerService({ persistConversationCheckpoint: vi.fn() });
        service.processes.set(run.id, run);
        await service.handleStreamingEvent(run.id, { conversationId: 'session', type: 'sessionStarted' });
        for (const event of events) await service.handleStreamingEvent(run.id, event);

        expect(conversation.status).toBe('waitingForInput');
        expect(conversation.taskList.tasks[0].subject).toBe('Build root');
        expect(entries.at(-1)).toMatchObject({ content: 'Done', role: 'assistant' });
        expect(entries.filter(({ type }) => type === 'reasoning')).toMatchObject([
            { content: revision ?? 'Check the task', providerItemId, status: 'completed' },
        ]);
    });

    it('stops only the owning stream when parent and subagent share a thinking index', async () => {
        const { adapter, events } = harness('claude');
        for (const parent of [null, SUB_AGENT_TOOL_USE_ID]) {
            await adapter.handleMessage(claudeStreamEvent({ message: { id: 'shared' }, type: 'message_start' }, parent));
            await adapter.handleMessage(claudeStreamEvent({content_block: { thinking: parent ? 'child' : 'root', type: 'thinking' }, index: 0, type: 'content_block_start'}, parent));
        }
        const stop = { index: 0, type: 'content_block_stop' };
        await adapter.handleMessage(claudeStreamEvent(stop, SUB_AGENT_TOOL_USE_ID));
        expect(events.at(-1).event).toMatchObject({content: 'child', parentItemId: SUB_AGENT_TOOL_USE_ID, providerItemId: `${SUB_AGENT_TOOL_USE_ID}:shared:thinking:0`, status: 'completed'});
        await adapter.handleMessage(claudeStreamEvent(stop));
        expect(events.at(-1).event).toMatchObject({ content: 'root', providerItemId: 'shared:thinking:0', status: 'completed' });
        expect(events.at(-1).event).not.toHaveProperty('parentItemId');
    });

    it('streams ordered text, thinking, and tool activity then replaces text with authoritative completion', async () => {
        const { adapter, events } = harness('claude');

        await adapter.handleMessage({
            event: { message: { id: 'message-1' }, type: 'message_start' },
            type: 'stream_event',
        });
        await adapter.handleMessage({
            event: { content_block: { thinking: '', type: 'thinking' }, index: 0, type: 'content_block_start' },
            type: 'stream_event',
        });
        await adapter.handleMessage({
            event: { delta: { thinking: 'check', type: 'thinking_delta' }, index: 0, type: 'content_block_delta' },
            type: 'stream_event',
        });
        await adapter.handleMessage({
            event: { content_block: { text: '', type: 'text' }, index: 1, type: 'content_block_start' },
            type: 'stream_event',
        });
        await adapter.handleMessage({
            event: { delta: { text: 'dra', type: 'text_delta' }, index: 1, type: 'content_block_delta' },
            type: 'stream_event',
        });
        await adapter.handleMessage(claudeStreamEvent({ index: 1, type: 'content_block_stop' }));
        await adapter.handleMessage({
            event: { content_block: { id: 'tool-1', input: {}, name: 'Bash', type: 'tool_use' }, index: 2, type: 'content_block_start' },
            type: 'stream_event',
        });
        await adapter.handleMessage({
            event: { delta: { partial_json: '{"command":"npm test"}', type: 'input_json_delta' }, index: 2, type: 'content_block_delta' },
            type: 'stream_event',
        });
        await adapter.handleMessage(claudeStreamEvent({ index: 2, type: 'content_block_stop' }));
        await adapter.handleMessage({
            message: {
                content: [
                    { thinking: 'check carefully', type: 'thinking' },
                    { text: 'draft', type: 'text' },
                    { id: 'tool-1', input: { command: 'npm test' }, name: 'Bash', type: 'tool_use' },
                ],
                id: 'message-1',
            },
            type: 'assistant',
        });

        expect(events.map(({ type }) => type)).toEqual([
            'turnStarted', 'event', 'event', 'assistantStarted', 'assistant', 'event', 'event', 'event', 'assistantCompleted', 'event',
        ]);
        expect(events).toContainEqual({ content: 'dra', itemId: 'message-1:text:0', type: 'assistant' });
        expect(events).toContainEqual({ content: 'draft', itemId: 'message-1:text:0', type: 'assistantCompleted' });
        expect(events.at(-1)).toEqual({
            event: expect.objectContaining({ command: 'npm test', providerItemId: 'tool-1', status: 'inProgress' }),
            type: 'event',
        });
    });

    it('reconciles an aggregated assistant message that arrives after the next step cleared active blocks', async () => {
        const { adapter, events, writes } = harness('claude');
        const messageStart = (id) => ({ event: { message: { id }, type: 'message_start' }, type: 'stream_event' });
        const textStart = (index) => ({
            event: { content_block: { text: '', type: 'text' }, index, type: 'content_block_start' },
            type: 'stream_event',
        });
        const textDelta = (index, text) => ({
            event: { delta: { text, type: 'text_delta' }, index, type: 'content_block_delta' },
            type: 'stream_event',
        });
        const aggregated = (id, text) => ({ message: { content: [{ text, type: 'text' }], id }, type: 'assistant' });

        // Step A streams fully, then step B's message_start clears activeBlocks before A's aggregated copy lands.
        await adapter.handleMessage(messageStart('message-1'));
        await adapter.handleMessage(textStart(0));
        await adapter.handleMessage(textDelta(0, 'first step'));
        await adapter.handleMessage(messageStart('message-2'));
        await adapter.handleMessage(textStart(0));
        await adapter.handleMessage(textDelta(0, 'second step'));
        await adapter.handleMessage(aggregated('message-1', 'first step'));
        await adapter.handleMessage(aggregated('message-2', 'second step'));
        await adapter.handleMessage({ type: 'result' });
        await answerClaudeContextUsage(adapter, writes);

        expect(events.filter(({ type }) => type === 'assistantStarted')).toEqual([
            { itemId: 'message-1:text:0', type: 'assistantStarted' },
            { itemId: 'message-2:text:0', type: 'assistantStarted' },
        ]);
        expect(events.filter(({ type }) => type === 'assistantCompleted')).toEqual([
            { content: 'first step', itemId: 'message-1:text:0', type: 'assistantCompleted' },
            { content: '\n\nsecond step', itemId: 'message-2:text:0', type: 'assistantCompleted' },
        ]);
    });

    it('keeps one assistant item per step across an AskUserQuestion pause with re-delivered aggregates', async () => {
        const { adapter, events, writes } = harness('claude');
        const messageStart = (id) => ({ event: { message: { id }, type: 'message_start' }, type: 'stream_event' });
        const textStart = (index) => ({
            event: { content_block: { text: '', type: 'text' }, index, type: 'content_block_start' },
            type: 'stream_event',
        });
        const textDelta = (index, text) => ({
            event: { delta: { text, type: 'text_delta' }, index, type: 'content_block_delta' },
            type: 'stream_event',
        });
        // Step A's aggregate leads with a thinking block, shifting the text block off index 0 — the ordinal key
        // still matches the streamed copy.
        const aggregatedAfterThinking = (id, text) => ({
            message: { content: [{ thinking: 'weigh options', type: 'thinking' }, { text, type: 'text' }], id },
            type: 'assistant',
        });
        const aggregated = (id, text) => ({ message: { content: [{ text, type: 'text' }], id }, type: 'assistant' });

        // Step A streams, then Claude asks a question and pauses.
        await adapter.handleMessage(messageStart('msg-A'));
        await adapter.handleMessage(textStart(0));
        await adapter.handleMessage(textDelta(0, 'step A text'));
        await adapter.handleMessage({
            request: {
                input: { questions: [{ header: 'Confirm', options: [{ label: 'Yes' }], question: 'Proceed?' }] },
                subtype: 'can_use_tool',
                tool_name: 'AskUserQuestion',
                tool_use_id: 'tool-1',
            },
            request_id: 'request-1',
            type: 'control_request',
        });
        await adapter.answerQuestion('request-1', { 'claude-question-0': ['Yes'] });
        // The pause re-delivers each step's aggregate twice; step B never streamed and also arrives twice.
        await adapter.handleMessage(aggregatedAfterThinking('msg-A', 'step A text'));
        await adapter.handleMessage(aggregatedAfterThinking('msg-A', 'step A text'));
        await adapter.handleMessage(aggregated('msg-B', 'step B text'));
        await adapter.handleMessage(aggregated('msg-B', 'step B text'));
        await adapter.handleMessage({ type: 'result' });
        await answerClaudeContextUsage(adapter, writes);

        expect(events.filter(({ type }) => type === 'assistantStarted')).toEqual([
            { itemId: 'msg-A:text:0', type: 'assistantStarted' },
            { itemId: 'msg-B:text:0', type: 'assistantStarted' },
        ]);
        const completed = events.filter(({ type }) => type === 'assistantCompleted');
        expect([...new Set(completed.map(({ itemId }) => itemId))]).toEqual(['msg-A:text:0', 'msg-B:text:0']);
        expect(completed).toContainEqual({ content: 'step A text', itemId: 'msg-A:text:0', type: 'assistantCompleted' });
        expect(completed).toContainEqual({ content: '\n\nstep B text', itemId: 'msg-B:text:0', type: 'assistantCompleted' });
    });

    it('suppresses routine Claude protocol noise', async () => {
        const { adapter, events } = harness('claude');

        await adapter.handleMessage({ subtype: 'rate_limit', type: 'system' });
        await adapter.handleMessage({ type: 'future_event' });
        await adapter.handleMessage({ event: { type: 'future_stream_event' }, type: 'stream_event' });
        await adapter.handleMessage({
            event: { message: { id: 'message-1' }, type: 'message_start' },
            type: 'stream_event',
        });
        await adapter.handleMessage({
            event: { content_block: { text: '', type: 'text' }, index: 0, type: 'content_block_start' },
            type: 'stream_event',
        });
        await adapter.handleMessage({
            event: { delta: { type: 'future_delta' }, index: 0, type: 'content_block_delta' },
            type: 'stream_event',
        });

        expect(events.filter(({ type }) => type === 'event')).toEqual([]);
    });

    it.each([
        ['invalid stream event', { event: null, type: 'stream_event' }],
        ['message_start missing message id', { event: { message: {}, type: 'message_start' }, type: 'stream_event' }],
        ['invalid content_block_start', { event: { content_block: { type: 'text' }, index: 0, type: 'content_block_start' }, type: 'stream_event' }],
        ['invalid content_block_delta', { event: { delta: { text: 'orphan', type: 'text_delta' }, index: 0, type: 'content_block_delta' }, type: 'stream_event' }],
        ['assistant message missing content', { message: {}, type: 'assistant' }],
    ])('emits a failed protocol error for %s', async (content, message) => {
        const { adapter, events } = harness('claude');

        await adapter.handleMessage(message);

        expect(events.filter(({ type }) => type === 'event')).toEqual([{
            event: {
                content,
                label: 'Claude protocol error',
                providerItemId: 'error:unknown-message:1',
                status: 'failed',
                type: 'error',
            },
            type: 'event',
        }]);
    });

    it('keeps concurrent approvals isolated and maps Claude decisions to control responses', async () => {
        const { adapter, events, writes } = harness('claude');
        const permissionSuggestions = [{ behavior: 'allow', destination: 'session', tool: 'Bash' }];
        const approvalRequest = (requestId, toolUseId, command, suggestions = permissionSuggestions) => ({
            request: {
                decision_reason: 'Command needs permission',
                input: { command },
                permission_suggestions: suggestions,
                subtype: 'can_use_tool',
                tool_name: 'Bash',
                tool_use_id: toolUseId,
            },
            request_id: requestId,
            type: 'control_request',
        });

        await adapter.handleMessage(approvalRequest('request-1', 'tool-1', 'npm test'));
        await adapter.handleMessage(approvalRequest('request-2', 'tool-2', 'npm run lint', []));
        await adapter.answerApproval('request-1', 'acceptForSession');
        await adapter.answerApproval('request-2', 'cancel');

        expect(events.filter(({ type }) => type === 'approval')).toEqual([
            { approval: expect.objectContaining({ command: 'npm test', provider: 'claude', requestId: 'request-1', toolName: 'Bash' }), type: 'approval' },
            { approval: expect.objectContaining({ availableDecisions: ['accept', 'decline', 'cancel'], requestId: 'request-2' }), type: 'approval' },
        ]);
        expect(writes.at(-2)).toEqual({
            response: {
                request_id: 'request-1',
                response: {
                    behavior: 'allow',
                    toolUseID: 'tool-1',
                    updatedInput: { command: 'npm test' },
                    updatedPermissions: permissionSuggestions,
                },
                subtype: 'success',
            },
            type: 'control_response',
        });
        expect(writes.at(-1)).toEqual({
            response: {
                request_id: 'request-2',
                response: { behavior: 'deny', interrupt: true, message: 'User stopped the turn', toolUseID: 'tool-2' },
                subtype: 'success',
            },
            type: 'control_response',
        });
        expect(events.filter(({ type }) => type === 'approvalResolved')).toEqual([
            { requestId: 'request-1', type: 'approvalResolved' },
            { requestId: 'request-2', type: 'approvalResolved' },
        ]);
    });

    it.each([
        ['accept', { behavior: 'allow', toolUseID: 'tool-1', updatedInput: { command: 'npm test' } }],
        ['decline', { behavior: 'deny', message: 'User declined this tool request', toolUseID: 'tool-1' }],
    ])('maps Claude %s approval decisions exactly', async (decision, response) => {
        const { adapter, writes } = harness('claude');
        await adapter.handleMessage({
            request: {
                input: { command: 'npm test' },
                subtype: 'can_use_tool',
                tool_name: 'Bash',
                tool_use_id: 'tool-1',
            },
            request_id: 'request-1',
            type: 'control_request',
        });

        await adapter.answerApproval('request-1', decision);

        expect(writes.at(-1)).toEqual({
            response: { request_id: 'request-1', response, subtype: 'success' },
            type: 'control_response',
        });
    });

    it('keeps parent text and tool rows intact while a sub agent interleaves its own frames', async () => {
        const { adapter, events } = harness('claude');

        await adapter.handleMessage(claudeStreamEvent({ message: { id: 'message-1' }, type: 'message_start' }));
        await adapter.handleMessage(claudeStreamEvent({
            content_block: { text: '', type: 'text' },
            index: 0,
            type: 'content_block_start',
        }));
        await adapter.handleMessage(claudeStreamEvent({
            delta: { text: 'before', type: 'text_delta' },
            index: 0,
            type: 'content_block_delta',
        }));
        await adapter.handleMessage(claudeStreamEvent({ message: { id: 'message-sub' }, type: 'message_start' }, SUB_AGENT_TOOL_USE_ID));
        await adapter.handleMessage(claudeStreamEvent({
            content_block: { text: 'sub text', type: 'text' },
            index: 0,
            type: 'content_block_start',
        }, SUB_AGENT_TOOL_USE_ID));
        await adapter.handleMessage(claudeStreamEvent({
            delta: { text: ' after', type: 'text_delta' },
            index: 0,
            type: 'content_block_delta',
        }));

        expect(events.filter(({ event }) => event?.type === 'error')).toEqual([]);
        expect(events.filter(({ type }) => type === 'assistant')).toEqual([
            { content: 'before', itemId: 'message-1:text:0', type: 'assistant' },
            { content: ' after', itemId: 'message-1:text:0', type: 'assistant' },
        ]);
        expect(events).toContainEqual({
            event: {
                content: 'sub text',
                label: 'Sub agent',
                parentItemId: SUB_AGENT_TOOL_USE_ID,
                providerItemId: `${SUB_AGENT_TOOL_USE_ID}:message-sub:text:0`,
                status: 'inProgress',
                type: 'agentMessage',
            },
            type: 'event',
        });
    });

    it('completes a parent tool row whose result arrives after sub-agent frames', async () => {
        const { adapter, events } = harness('claude');

        await adapter.handleMessage(claudeStreamEvent({ message: { id: 'message-1' }, type: 'message_start' }));
        await adapter.handleMessage(claudeStreamEvent({
            content_block: { id: 'tool-parent', input: { command: 'npm test' }, name: 'Bash', type: 'tool_use' },
            index: 0,
            type: 'content_block_start',
        }));
        await adapter.handleMessage(claudeStreamEvent({ message: { id: 'message-sub' }, type: 'message_start' }, SUB_AGENT_TOOL_USE_ID));
        await adapter.handleMessage({
            message: { content: [{ content: 'ok', tool_use_id: 'tool-parent', type: 'tool_result' }] },
            type: 'user',
        });

        expect(events.at(-1)).toEqual({
            event: {
                command: 'npm test',
                content: 'ok',
                label: 'npm test',
                providerItemId: 'tool-parent',
                status: 'completed',
                type: 'commandExecution',
                workingDirectory: undefined,
            },
            type: 'event',
        });
    });

    it('names the sub agent that asked for an approval without changing its decisions', async () => {
        const { adapter, events } = harness('claude');

        await adapter.handleMessage({
            message: {
                content: [{
                    id: SUB_AGENT_TOOL_USE_ID,
                    input: { description: 'sweep', prompt: 'search', subagent_type: 'Explore' },
                    name: 'Agent',
                    type: 'tool_use',
                }],
                id: 'message-1',
            },
            type: 'assistant',
        });
        await adapter.handleMessage({
            request: {
                input: { command: 'rg todo' },
                parent_tool_use_id: SUB_AGENT_TOOL_USE_ID,
                subtype: 'can_use_tool',
                tool_name: 'Bash',
                tool_use_id: 'tool-sub',
            },
            request_id: 'request-1',
            type: 'control_request',
        });

        const { approval } = events.findLast(({ type }) => type === 'approval');

        expect(approval).toMatchObject({
            availableDecisions: ['accept', 'decline', 'cancel'],
            parentItemId: SUB_AGENT_TOOL_USE_ID,
            subAgentLabel: 'Explore',
        });
    });

    it('keeps malformed sub-agent approval errors under their spawning Agent call', async () => {
        const { adapter, events } = harness('claude');

        await adapter.handleMessage({
            request: {
                input: { command: 'rg todo' },
                parent_tool_use_id: SUB_AGENT_TOOL_USE_ID,
                subtype: 'can_use_tool',
                tool_use_id: 'tool-sub',
            },
            request_id: 'request-1',
            type: 'control_request',
        });

        expect(events.at(-1)).toEqual({
            event: {
                content: 'missing Claude approval tool name',
                label: 'Claude protocol error',
                parentItemId: SUB_AGENT_TOOL_USE_ID,
                providerItemId: `${SUB_AGENT_TOOL_USE_ID}:error:unknown-message:1`,
                status: 'failed',
                type: 'error',
            },
            type: 'event',
        });
    });

    it('ignores a sub-agent result frame so only the main agent ends the turn', async () => {
        const { adapter, events, writes } = harness('claude');

        await adapter.handleMessage({ message: { content: [{ text: 'plan', type: 'text' }], id: 'message-1' }, type: 'assistant' });
        await adapter.handleMessage({
            parent_tool_use_id: SUB_AGENT_TOOL_USE_ID,
            total_cost_usd: 0.5,
            type: 'result',
            usage: { input_tokens: 9, output_tokens: 9 },
        });

        expect(events.some(({ type }) => type === 'turnCompleted')).toBe(false);
        // The only request so far is the root message's live sample; the sub-agent result adds no
        // turn-boundary request of its own.
        expect(writes.filter(({ type }) => type === 'control_request')).toHaveLength(1);

        await adapter.handleMessage({
            total_cost_usd: 0.01,
            type: 'result',
            usage: { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, input_tokens: 4, output_tokens: 2 },
        });
        await answerClaudeContextUsage(adapter, writes);

        expect(events.at(-1)).toMatchObject({ error: null, type: 'turnCompleted' });
        expect(events.at(-1).usage).toMatchObject({ inputTokens: 4, outputTokens: 2 });
    });

    it('attaches a nested sub agent to the Agent call inside its own parent sub agent', async () => {
        const { adapter, events } = harness('claude');
        const nestedToolUseId = 'tool-nested-agent';

        await adapter.handleMessage({
            message: {
                content: [{ id: nestedToolUseId, input: { subagent_type: 'Plan' }, name: 'Agent', type: 'tool_use' }],
                id: 'message-sub',
            },
            parent_tool_use_id: SUB_AGENT_TOOL_USE_ID,
            type: 'assistant',
        });
        await adapter.handleMessage({
            message: { content: [{ text: 'nested output', type: 'text' }], id: 'message-nested' },
            parent_tool_use_id: nestedToolUseId,
            type: 'assistant',
        });

        expect(events).toContainEqual({
            event: {
                content: JSON.stringify({ subagent_type: 'Plan' }),
                label: 'Agent',
                parentItemId: SUB_AGENT_TOOL_USE_ID,
                providerItemId: nestedToolUseId,
                status: 'inProgress',
                type: 'tool.Agent',
            },
            type: 'event',
        });
        expect(events).toContainEqual({
            event: {
                content: 'nested output',
                label: 'Plan',
                parentItemId: nestedToolUseId,
                providerItemId: `${nestedToolUseId}:message-nested:text:0`,
                status: 'completed',
                type: 'agentMessage',
            },
            type: 'event',
        });
        expect(events.some(({ type }) => type === 'assistantCompleted')).toBe(false);
    });
});

const RESUMED_CLAUDE_SESSION_ID = 'session-resumed';
const CLAUDE_END_TURN_USAGE = { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, input_tokens: 4, output_tokens: 2 };

function claudeEndTurnAssistant(messageId, content = [{ text: 'done', type: 'text' }], parentToolUseId = null) {
    return {
        message: { content, id: messageId, stop_reason: 'end_turn', usage: CLAUDE_END_TURN_USAGE },
        ...(parentToolUseId ? { parent_tool_use_id: parentToolUseId } : {}),
        type: 'assistant',
    };
}

function claudeResult(uuid) {
    return { session_id: RESUMED_CLAUDE_SESSION_ID, total_cost_usd: 0.01, type: 'result', usage: CLAUDE_END_TURN_USAGE, uuid };
}

function turnCompletedEvents(events) {
    return events.filter(({ type }) => type === 'turnCompleted');
}

function contextUsageRequestCount(writes) {
    return writes.filter(({ request, type }) => type === 'control_request' && request?.subtype === 'get_context_usage').length;
}

const CLAUDE_QUESTION_REQUEST = {
    request: { input: { questions: [{ question: 'Proceed?' }] }, subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: 'tool-question' },
    request_id: 'question-1',
    type: 'control_request',
};
const CLAUDE_APPROVAL_REQUEST = {
    request: { input: { command: 'npm test' }, subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 'tool-bash' },
    request_id: 'approval-1',
    type: 'control_request',
};

const ROOT_START = claudeStreamEvent({ message: { id: 'message-1' }, type: 'message_start' });
const END_DELTA = claudeStreamEvent({ delta: { stop_reason: 'end_turn' }, type: 'message_delta' });
const MESSAGE_STOP = claudeStreamEvent({ type: 'message_stop' });
const STREAMED_END = [ROOT_START, END_DELTA, MESSAGE_STOP];
const TOOL_BLOCK = { id: 'tool-1', input: {}, name: 'Read', type: 'tool_use' };

describe('ClaudeStreamingAdapter turn-end fallback', () => {
    it('completes a resumed turn whose end_turn message is never followed by a result', async () => {
        vi.useFakeTimers();
        const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { adapter, events } = harness('claude', RESUMED_CLAUDE_SESSION_ID);
            await adapter.sendMessage('continue');
            await adapter.handleMessage(claudeEndTurnAssistant('message-1'));
            await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS - 1);
            expect(turnCompletedEvents(events)).toEqual([]);

            await vi.advanceTimersByTimeAsync(1);

            expect(turnCompletedEvents(events)).toEqual([{
                error: null,
                missingSession: false,
                type: 'turnCompleted',
                usage: { cachedInputTokens: 0, inputTokens: 4, outputTokens: 2, reasoningTokens: 0, totalTokens: 6 },
            }]);
            expect(consoleWarn).toHaveBeenCalledWith('[agent:claude-turn-fallback]', expect.objectContaining({providerConversationId: RESUMED_CLAUDE_SESSION_ID}));
        } finally {
            consoleWarn.mockRestore();
            vi.useRealTimers();
        }
    });

    it.each([
        ['assistant', [claudeEndTurnAssistant('message-1')]],
        ['message_delta', STREAMED_END],
    ])('keeps a timely result as the turn boundary after %s', async (_source, messages) => {
        vi.useFakeTimers();
        try {
            const { adapter, events, writes } = harness('claude', RESUMED_CLAUDE_SESSION_ID);
            for (const message of messages) await adapter.handleMessage(message);
            await adapter.handleMessage(claudeResult('result-1'));
            await answerClaudeContextUsage(adapter, writes);
            await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS);

            expect(turnCompletedEvents(events)).toHaveLength(1);
            expect(turnCompletedEvents(events)[0]).toMatchObject({
                contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 },
                usage: { inputTokens: 4, outputTokens: 2 },
            });
        } finally {
            vi.useRealTimers();
        }
    });

    it.each([
        ['end_turn before message_stop', [ROOT_START, END_DELTA]],
        ['a streamed sub-agent message', STREAMED_END.map(({ event }) => claudeStreamEvent(event, SUB_AGENT_TOOL_USE_ID))],
        ['sub-agent activity before message_stop', [
            ROOT_START, END_DELTA, claudeEndTurnAssistant('child', undefined, SUB_AGENT_TOOL_USE_ID), MESSAGE_STOP,
        ]],
        ['a streamed tool call', [
            ROOT_START, claudeStreamEvent({ content_block: TOOL_BLOCK, index: 0, type: 'content_block_start' }), END_DELTA, MESSAGE_STOP,
        ]],
        ['a tool call in the aggregate', [...STREAMED_END, claudeEndTurnAssistant('message-1', [TOOL_BLOCK])]],
        ['a question before message_stop', [ROOT_START, CLAUDE_QUESTION_REQUEST, END_DELTA, MESSAGE_STOP]],
        ['an approval before message_stop', [ROOT_START, CLAUDE_APPROVAL_REQUEST, END_DELTA, MESSAGE_STOP]],
        ['a conflicting assistant stop reason', [
            ...STREAMED_END, { message: { content: [], id: 'message-1', stop_reason: 'max_tokens' }, type: 'assistant' },
        ]],
        ['a conflicting delta', [...STREAMED_END, claudeStreamEvent({ delta: { stop_reason: 'tool_use' }, type: 'message_delta' })]],
        ['a different assistant message', [...STREAMED_END, { message: { content: [], id: 'message-2' }, type: 'assistant' }]],
        ['new activity during the grace period', [...STREAMED_END, ROOT_START, MESSAGE_STOP]],
        ['a message change before message_stop', [
            ROOT_START, END_DELTA, claudeStreamEvent({ message: { id: 'message-2' }, type: 'message_start' }), MESSAGE_STOP,
        ]],
        ['a tool-use message', [claudeEndTurnAssistant('message-1', [{ id: 'tool-1', input: {}, name: 'Read', type: 'tool_use' }])]],
        ['a sub-agent message', [claudeEndTurnAssistant('message-1', undefined, SUB_AGENT_TOOL_USE_ID)]],
        ['a pending question', [CLAUDE_QUESTION_REQUEST, claudeEndTurnAssistant('message-1')]],
        ['a pending approval', [CLAUDE_APPROVAL_REQUEST, claudeEndTurnAssistant('message-1')]],
        ['later provider activity', [
            claudeEndTurnAssistant('message-1'),
            claudeStreamEvent({ message: { id: 'message-2' }, type: 'message_start' }),
        ]],
    ])('does not fall back after %s', async (_label, messages) => {
        vi.useFakeTimers();
        try {
            const { adapter, events } = harness('claude', RESUMED_CLAUDE_SESSION_ID);
            for (const message of messages) await adapter.handleMessage(message);

            await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS);

            expect(turnCompletedEvents(events)).toEqual([]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps compaction open after a streamed end_turn', async () => {
        vi.useFakeTimers();
        try {
            const { adapter, events } = harness('claude', RESUMED_CLAUDE_SESSION_ID);
            await adapter.compact();
            for (const message of STREAMED_END) await adapter.handleMessage(message);
            await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS);
            expect(turnCompletedEvents(events)).toEqual([]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('ignores a late result after fallback without a second boundary or usage', async () => {
        vi.useFakeTimers();
        const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { adapter, events, writes } = harness('claude', RESUMED_CLAUDE_SESSION_ID);
            await adapter.handleMessage(claudeEndTurnAssistant('message-1'));
            await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS);
            const requestsBeforeLateResult = contextUsageRequestCount(writes);

            await adapter.handleMessage(claudeResult('result-1'));
            await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS);

            expect(turnCompletedEvents(events)).toHaveLength(1);
            expect(contextUsageRequestCount(writes)).toBe(requestsBeforeLateResult);
        } finally {
            consoleWarn.mockRestore();
            vi.useRealTimers();
        }
    });

    it('accepts a subsequent user turn that completes through its own result', async () => {
        vi.useFakeTimers();
        const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { adapter, events, writes } = harness('claude', RESUMED_CLAUDE_SESSION_ID);
            for (const message of STREAMED_END) await adapter.handleMessage(message);
            await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS);

            await adapter.sendMessage('next');
            await adapter.handleMessage(claudeStreamEvent({ message: { id: 'message-2' }, type: 'message_start' }));
            await adapter.handleMessage(MESSAGE_STOP);
            await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS);
            expect(turnCompletedEvents(events)).toHaveLength(1);
            await adapter.handleMessage(claudeResult('result-2'));
            await answerClaudeContextUsage(adapter, writes);

            expect(writes).toContainEqual({ message: { content: 'next', role: 'user' }, type: 'user' });
            expect(events.filter(({ type }) => type === 'turnStarted')).toHaveLength(2);
            expect(turnCompletedEvents(events)).toHaveLength(2);
            // Only the result path samples the context window at the boundary, so this proves the second
            // turn ended through its own result rather than through another fallback.
            expect(turnCompletedEvents(events)[1]).toMatchObject({
                contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 },
                error: null,
            });
        } finally {
            consoleWarn.mockRestore();
            vi.useRealTimers();
        }
    });

    it('stops the grace period when the adapter is disposed', async () => {
        vi.useFakeTimers();
        try {
            const { adapter, events } = harness('claude', RESUMED_CLAUDE_SESSION_ID);
            await adapter.handleMessage(claudeEndTurnAssistant('message-1'));

            adapter.dispose();
            await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS);

            expect(turnCompletedEvents(events)).toEqual([]);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('ClaudeStreamingAdapter result usage failure', () => {
    it('logs the accounting error and still completes the turn without usage', async () => {
        const read = vi.spyOn(ClaudeUsageTracker.prototype, 'read').mockImplementation(() => {
            throw new Error('Invalid provider token usage inputTokens');
        });
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            const { adapter, events, writes } = harness('claude', RESUMED_CLAUDE_SESSION_ID);
            await adapter.handleMessage(claudeEndTurnAssistant('message-1'));
            await adapter.handleMessage(claudeResult('result-1'));
            await answerClaudeContextUsage(adapter, writes);

            expect(turnCompletedEvents(events)).toEqual([expect.objectContaining({ error: null, type: 'turnCompleted', usage: null })]);
            expect(consoleError).toHaveBeenCalledWith('[agent:claude-usage]', expect.objectContaining({error: 'Error: Invalid provider token usage inputTokens'}));
        } finally {
            consoleError.mockRestore();
            read.mockRestore();
        }
    });
});

describe('CodexStreamingAdapter', () => {
    it('dismisses Codex questions with a valid empty answers map', async () => {
        const { adapter, writes } = harness('codex');
        const questions = [{ header: 'Confirm', id: 'confirm', question: 'Proceed?' }];

        await adapter.handleMessage({ id: 99, method: 'item/tool/requestUserInput', params: { questions } });
        await adapter.dismissQuestion(99);

        expect(writes).toContainEqual({ id: 99, result: { answers: {} } });
        await expect(adapter.answerQuestion(99, { confirm: ['Yes'] }))
            .rejects.toThrow('Unknown or stale Codex question request id');
    });

    it('initializes, starts one thread, then starts and steers a turn', async () => {
        const { adapter, events, writes } = harness('codex');

        await adapter.start('plan');
        expect(writes[0]).toMatchObject({ id: 1, method: 'initialize' });
        await adapter.handleMessage({ id: 1, result: { userAgent: 'codex' } });
        expect(writes[1]).toEqual({ method: 'initialized', params: {} });
        expect(writes[2]).toMatchObject({ id: 2, method: 'account/rateLimits/read' });
        expect(writes[3]).toMatchObject({ id: 3, method: 'thread/start', params: { cwd: 'C:\\repo' } });
        await adapter.handleMessage({ id: 3, result: { thread: { id: 'thread-1' } } });
        expect(writes[4]).toMatchObject({
            method: 'turn/start',
            params: { input: [{ text: 'plan', type: 'text' }], threadId: 'thread-1' },
        });
        await adapter.handleMessage({
            method: 'turn/started',
            params: { threadId: 'thread-1', turn: { id: 'turn-1' }, turnId: 'turn-1' },
        });
        await adapter.sendMessage('extra detail');
        expect(writes[5]).toMatchObject({
            method: 'turn/steer',
            params: {
                expectedTurnId: 'turn-1',
                input: [{ text: 'extra detail', type: 'text' }],
                threadId: 'thread-1',
            },
        });
        expect(events).toContainEqual({ conversationId: 'thread-1', type: 'sessionStarted' });
    });

    it.each([
        [null, 'priority', 'thread/start'],
        ['saved-thread', 'default', 'thread/resume'],
    ])('applies explicit model, effort and tier on %s and every new turn', async (sessionId, serviceTier, method) => {
        const settings = { model: 'gpt-6.1-sol', effort: 'xhigh', serviceTier };
        const { adapter, writes } = harness('codex', sessionId, settings);
        await adapter.start('first prompt');
        await adapter.handleMessage({ id: 1, result: {} });
        expect(writes[3]).toMatchObject({method, params: {model: 'gpt-6.1-sol', serviceTier, config: { model_reasoning_effort: 'xhigh' }}});
        await adapter.handleMessage({ id: 3, result: { thread: { id: 'saved-thread' }, model: 'gpt-6.1-sol', serviceTier } });
        expect(writes[4]).toMatchObject({ method: 'turn/start', params: settings });
        expect(adapter.resolvedSettings).toEqual({ model: 'gpt-6.1-sol', serviceTier });
        await adapter.sendMessage('second prompt');
        expect(writes[5]).toMatchObject({ method: 'turn/start', params: settings });
    });

    it.each([
        [null, 'thread/start'],
        ['saved-thread', 'thread/resume'],
    ])('adds task instructions to %s when task tracking is enabled', async (sessionId, method) => {
        const { adapter, writes } = harness('codex', sessionId, {}, true);

        await adapter.start('first prompt');
        await adapter.handleMessage({ id: 1, result: {} });

        expect(writes[3]).toMatchObject({
            method,
            params: { developerInstructions: CODEX_TASK_TRACKING_INSTRUCTIONS },
        });
    });

    it('omits task instructions when task tracking is disabled', async () => {
        const { adapter, writes } = harness('codex');

        await adapter.start('first prompt');
        await adapter.handleMessage({ id: 1, result: {} });

        expect(writes[3].params).not.toHaveProperty('developerInstructions');
    });

    it.each(['default', undefined])('refuses to infer when the requested Fast tier is not acknowledged: %s', async (serviceTier) => {
        const { adapter, events, writes } = harness('codex', null, { model: 'gpt-6.1-sol', serviceTier: 'priority' });
        await adapter.start('prompt');
        await adapter.handleMessage({ id: 1, result: {} });
        await adapter.handleMessage({ id: 3, result: { thread: { id: 'thread' }, model: 'gpt-6.1-sol', serviceTier } });
        expect(events).toContainEqual(expect.objectContaining({ type: 'fatal', content: expect.stringContaining('did not acknowledge') }));
        expect(writes.some(({ method }) => method === 'turn/start')).toBe(false);
    });

    it('publishes initial, updated, and unavailable account rate-limit runtime events', async () => {
        const { adapter, runtimeEvents } = harness('codex');
        const rateLimits = {
            credits: null,
            individualLimit: null,
            limitId: 'codex',
            limitName: 'Codex',
            planType: 'plus',
            primary: { resetsAt: 100, usedPercent: 20, windowDurationMins: 300 },
            rateLimitReachedType: null,
            secondary: null,
        };

        await adapter.start('plan');
        await adapter.handleMessage({ id: 1, result: {} });
        await adapter.handleMessage({
            id: 2,
            result: { rateLimitResetCredits: null, rateLimits, rateLimitsByLimitId: null },
        });
        await adapter.handleMessage({
            method: 'account/rateLimits/updated',
            params: { rateLimits: { ...rateLimits, primary: { ...rateLimits.primary, usedPercent: 30 } } },
        });

        expect(runtimeEvents).toEqual([
            expect.objectContaining({ kind: 'snapshot', payload: expect.objectContaining({ rateLimits }) }),
            expect.objectContaining({ kind: 'update', payload: expect.objectContaining({ rateLimits: expect.any(Object) }) }),
        ]);

        const unavailable = harness('codex');
        await unavailable.adapter.start('plan');
        await unavailable.adapter.handleMessage({ id: 1, result: {} });
        await unavailable.adapter.handleMessage({ error: { message: 'not logged in' }, id: 2 });
        expect(unavailable.runtimeEvents).toEqual([expect.objectContaining({ kind: 'unavailable' })]);
        expect(unavailable.events).toEqual([]);
    });

    it('nests child-thread tool calls and assistant text under the collaboration call', async () => {
        const { adapter, events } = await startCodexCollaboration();

        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { command: 'ls', id: 'child-command', status: 'inProgress', type: 'commandExecution' },
                threadId: 'thread-child',
                turnId: 'turn-child',
            },
        });
        await adapter.handleMessage({
            method: 'item/completed',
            params: {
                item: { aggregatedOutput: 'files', command: 'ls', exitCode: 0, id: 'child-command', status: 'completed', type: 'commandExecution' },
                threadId: 'thread-child',
                turnId: 'turn-child',
            },
        });
        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { id: 'child-message', phase: null, text: '', type: 'agentMessage' },
                threadId: 'thread-child',
                turnId: 'turn-child',
            },
        });
        await adapter.handleMessage({
            method: 'item/agentMessage/delta',
            params: { delta: 'found it', itemId: 'child-message', threadId: 'thread-child', turnId: 'turn-child' },
        });
        await adapter.handleMessage({
            method: 'item/completed',
            params: {
                item: { id: 'child-message', phase: null, text: 'found it', type: 'agentMessage' },
                threadId: 'thread-child',
                turnId: 'turn-child',
            },
        });

        expect(events.filter(({ event }) => event?.parentItemId === 'wait-1').map(({ event }) => event)).toEqual([
            expect.objectContaining({ providerItemId: 'thread-child:child-command', status: 'inProgress', type: 'commandExecution' }),
            expect.objectContaining({ providerItemId: 'thread-child:child-command', status: 'completed', type: 'commandExecution' }),
            expect.objectContaining({ content: '', label: 'wait', providerItemId: 'thread-child:child-message', status: 'inProgress', type: 'agentMessage' }),
            expect.objectContaining({ content: 'found it', label: 'wait', status: 'inProgress', type: 'agentMessage' }),
            expect.objectContaining({ content: 'found it', label: 'wait', status: 'completed', type: 'agentMessage' }),
        ]);
        expect(events.filter(({ type }) => type === 'assistant' || type === 'assistantStarted')).toEqual([]);
    });

    it('hydrates parallel and nested sub-agent file changes once before completing the root turn', async () => {
        const { adapter, events, writes } = harness('codex');
        await adapter.start('plan');
        await adapter.handleMessage({ id: 1, result: {} });
        await adapter.handleMessage({ id: 3, result: { thread: { id: 'thread-root' } } });
        await adapter.handleMessage({
            method: 'turn/started',
            params: { threadId: 'thread-root', turn: { id: 'turn-root' }, turnId: 'turn-root' },
        });
        const firstActivity = subAgentActivity('activity-one', 'thread-child-one', '/root/first');
        const secondActivity = subAgentActivity('activity-two', 'thread-child-two', '/root/second');
        for (const activity of [firstActivity, secondActivity]) {
            await adapter.handleMessage({
                method: 'item/started',
                params: { item: activity, threadId: 'thread-root', turnId: 'turn-root' },
            });
        }
        await adapter.handleMessage({
            method: 'turn/started',
            params: { threadId: 'thread-child-one', turn: { id: 'turn-child-one' }, turnId: 'turn-child-one' },
        });
        const liveFile = {
            changes: [{ diff: 'first\nsecond', kind: { type: 'add' }, path: 'live.txt' }],
            id: 'file-live', status: 'completed', type: 'fileChange',
        };
        await adapter.handleMessage({
            method: 'item/started',
            params: { item: { ...liveFile, status: 'inProgress' }, threadId: 'thread-child-one', turnId: 'turn-child-one' },
        });
        await adapter.handleMessage({
            method: 'item/completed',
            params: { item: liveFile, threadId: 'thread-child-one', turnId: 'turn-child-one' },
        });
        for (const activity of [firstActivity, secondActivity]) {
            await adapter.handleMessage({
                method: 'item/completed',
                params: { item: activity, threadId: 'thread-root', turnId: 'turn-root' },
            });
        }

        expect(writes.filter(({ method }) => method === 'thread/read')).toEqual([
            expect.objectContaining({ id: 5, params: { includeTurns: true, threadId: 'thread-child-one' } }),
            expect.objectContaining({ id: 6, params: { includeTurns: true, threadId: 'thread-child-two' } }),
        ]);

        await adapter.handleMessage({
            method: 'turn/completed',
            params: { threadId: 'thread-root', turn: { id: 'turn-root', status: 'completed' }, turnId: 'turn-root' },
        });
        expect(events.filter(({ type }) => type === 'turnCompleted')).toHaveLength(0);

        const nestedActivity = subAgentActivity('activity-nested', 'thread-grandchild', '/root/first/nested');
        await adapter.handleMessage({
            id: 5,
            result: {
                thread: {
                    id: 'thread-child-one', turns: [{
                        items: [liveFile, {
                            changes: [{ diff: 'old', kind: { type: 'delete' }, path: 'history.txt' }],
                            id: 'file-history', status: 'completed', type: 'fileChange',
                        }, nestedActivity],
                    }],
                },
            },
        });
        await adapter.handleMessage({
            id: 6,
            result: {
                thread: {
                    id: 'thread-child-two', turns: [{
                        items: [{
                            changes: [{ diff: 'parallel', kind: { type: 'add' }, path: 'parallel.txt' }],
                            id: 'file-parallel', status: 'completed', type: 'fileChange',
                        }],
                    }],
                },
            },
        });

        expect(writes.filter(({ method }) => method === 'thread/read').at(-1)).toMatchObject({
            id: 7,
            params: { includeTurns: true, threadId: 'thread-grandchild' },
        });
        expect(events.filter(({ type }) => type === 'turnCompleted')).toHaveLength(0);

        await adapter.handleMessage({
            id: 7,
            result: {
                thread: {
                    id: 'thread-grandchild', turns: [{
                        items: [{
                            changes: [{ diff: 'nested', kind: { type: 'add' }, path: 'nested.txt' }],
                            id: 'file-nested', status: 'completed', type: 'fileChange',
                        }],
                    }],
                },
            },
        });

        const completedFiles = events
            .filter(({ event }) => event?.type === 'fileChange' && event.status === 'completed')
            .map(({ event }) => event);
        expect(completedFiles.map(({ providerItemId }) => providerItemId)).toEqual([
            'thread-child-one:file-live',
            'thread-child-one:file-history',
            'thread-child-two:file-parallel',
            'thread-grandchild:file-nested',
        ]);
        expect(completedFiles.find(({ providerItemId }) => providerItemId.endsWith('file-nested'))).toMatchObject({parentItemId: 'thread-child-one:activity-nested'});
        expect(events.filter(({ type }) => type === 'turnCompleted')).toHaveLength(1);
    });

    it('logs a child-thread read failure and completes without fabricated file counts', async () => {
        const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { adapter, events } = harness('codex');
            await adapter.start('plan');
            await adapter.handleMessage({ id: 1, result: {} });
            await adapter.handleMessage({ id: 3, result: { thread: { id: 'thread-root' } } });
            await adapter.handleMessage({
                method: 'turn/started',
                params: { threadId: 'thread-root', turn: { id: 'turn-root' }, turnId: 'turn-root' },
            });
            const activity = subAgentActivity('activity-one', 'thread-child', '/root/child');
            await adapter.handleMessage({
                method: 'item/started',
                params: { item: activity, threadId: 'thread-root', turnId: 'turn-root' },
            });
            await adapter.handleMessage({
                method: 'item/completed',
                params: { item: activity, threadId: 'thread-root', turnId: 'turn-root' },
            });
            await adapter.handleMessage({
                method: 'turn/completed',
                params: { threadId: 'thread-root', turn: { id: 'turn-root', status: 'completed' }, turnId: 'turn-root' },
            });
            await adapter.handleMessage({ error: { message: 'missing child rollout' }, id: 5 });

            expect(warning).toHaveBeenCalledWith('[agent:child-thread-read]', {
                error: 'missing child rollout',
                threadId: 'thread-child',
            });
            expect(events.filter(({ event }) => event?.type === 'fileChange')).toEqual([]);
            expect(events.filter(({ type }) => type === 'turnCompleted')).toHaveLength(1);
            expect(events.some(({ type }) => type === 'fatal')).toBe(false);
        } finally {
            warning.mockRestore();
        }
    });

    it('replaces Codex root plans with task lists and omits explanations', async () => {
        const { adapter, events } = harness('codex');
        adapter.threadId = 'thread-root';

        await adapter.handleMessage({
            method: 'turn/started',
            params: { threadId: 'thread-root', turn: { id: 'turn-1' }, turnId: 'turn-1' },
        });
        await adapter.handleMessage({
            method: 'turn/plan/updated',
            params: {
                explanation: 'Internal explanation',
                plan: [
                    { status: 'completed', step: 'Inspect decoder' },
                    { status: 'inProgress', step: 'Implement decoder' },
                ],
                threadId: 'thread-root',
                turnId: 'turn-1',
            },
        });
        await adapter.handleMessage({
            method: 'turn/plan/updated',
            params: {
                plan: [{ status: 'pending', step: 'Run focused tests' }],
                threadId: 'thread-root',
                turnId: 'turn-1',
            },
        });

        const taskLists = events.filter(({ type }) => type === 'taskList').map(({ taskList }) => taskList);
        expect(taskLists.map(({ tasks }) => tasks)).toEqual([
            [
                { id: '0', status: 'completed', subject: 'Inspect decoder' },
                { id: '1', status: 'inProgress', subject: 'Implement decoder' },
            ],
            [{ id: '0', status: 'pending', subject: 'Run focused tests' }],
        ]);
        expect(taskLists.every(({ updatedAt }) => typeof updatedAt === 'string')).toBe(true);
        expect(JSON.stringify(taskLists)).not.toContain('Internal explanation');
    });

    it('merges child-thread plans with thread-prefixed task ids', async () => {
        const { adapter, events } = await startCodexCollaboration();

        await adapter.handleMessage({
            method: 'turn/plan/updated',
            params: {
                plan: [{ status: 'inProgress', step: 'Coordinate work' }],
                threadId: 'thread-root',
                turnId: 'turn-root',
            },
        });
        await adapter.handleMessage({
            method: 'turn/plan/updated',
            params: {
                plan: [
                    { status: 'completed', step: 'Inspect child state' },
                    { status: 'pending', step: 'Report findings' },
                ],
                threadId: 'thread-child',
                turnId: 'turn-child',
            },
        });

        expect(events.filter(({ type }) => type === 'taskList').at(-1).taskList.tasks).toEqual([
            { id: '0', status: 'inProgress', subject: 'Coordinate work' },
            { id: 'thread-child:0', status: 'completed', subject: 'Inspect child state' },
            { id: 'thread-child:1', status: 'pending', subject: 'Report findings' },
        ]);
    });

    it('replaces prior root and child plans when a new root turn publishes its plan', async () => {
        const { adapter, events } = await startCodexCollaboration();

        await adapter.handleMessage({
            method: 'turn/plan/updated',
            params: {
                plan: [{ status: 'inProgress', step: 'Old root task' }],
                threadId: 'thread-root',
                turnId: 'turn-root',
            },
        });
        await adapter.handleMessage({
            method: 'turn/plan/updated',
            params: {
                plan: [{ status: 'pending', step: 'Old child task' }],
                threadId: 'thread-child',
                turnId: 'turn-child',
            },
        });
        await adapter.handleMessage({
            method: 'turn/started',
            params: { threadId: 'thread-root', turn: { id: 'turn-next' }, turnId: 'turn-next' },
        });
        await adapter.handleMessage({
            method: 'turn/plan/updated',
            params: {
                plan: [{ status: 'pending', step: 'New root task' }],
                threadId: 'thread-root',
                turnId: 'turn-next',
            },
        });

        expect(events.filter(({ type }) => type === 'taskList').at(-1).taskList.tasks).toEqual([
            { id: '0', status: 'pending', subject: 'New root task' },
        ]);
    });

    it('keeps root assistant text on the main stream while a child thread interleaves its own', async () => {
        const { adapter, events } = await startCodexCollaboration();

        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { id: 'root-message', phase: null, text: '', type: 'agentMessage' },
                threadId: 'thread-root',
                turnId: 'turn-root',
            },
        });
        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { id: 'child-message', phase: null, text: '', type: 'agentMessage' },
                threadId: 'thread-child',
                turnId: 'turn-child',
            },
        });
        await adapter.handleMessage({
            method: 'item/agentMessage/delta',
            params: { delta: 'child text', itemId: 'child-message', threadId: 'thread-child', turnId: 'turn-child' },
        });
        await adapter.handleMessage({
            method: 'item/agentMessage/delta',
            params: { delta: 'root text', itemId: 'root-message', threadId: 'thread-root', turnId: 'turn-root' },
        });

        expect(events.filter(({ type }) => type === 'assistantStarted')).toEqual([{ itemId: 'root-message', type: 'assistantStarted' }]);
        expect(events.filter(({ type }) => type === 'assistant')).toEqual([{ content: 'root text', itemId: 'root-message', type: 'assistant' }]);
    });

    it('coalesces more than 100 interleaved root and child deltas before ordered completion', async () => {
        vi.useFakeTimers();
        try {
            const { adapter, eventPublisher, events } = await startCodexCollaboration(true);
            await eventPublisher.flush();
            events.length = 0;
            await adapter.handleMessage({
                method: 'item/started',
                params: {
                    item: { content: [], id: 'root-reasoning', summary: [], type: 'reasoning' },
                    threadId: 'thread-root',
                    turnId: 'turn-root',
                },
            });
            await adapter.handleMessage({
                method: 'item/started',
                params: {
                    item: { id: 'child-message', phase: null, text: '', type: 'agentMessage' },
                    threadId: 'thread-child',
                    turnId: 'turn-child',
                },
            });
            for (let index = 0; index < 120; index += 1) {
                await adapter.handleMessage({
                    method: 'item/reasoning/summaryTextDelta',
                    params: {
                        delta: 'r', itemId: 'root-reasoning', summaryIndex: 0,
                        threadId: 'thread-root', turnId: 'turn-root',
                    },
                });
                await adapter.handleMessage({
                    method: 'item/agentMessage/delta',
                    params: { delta: 'c', itemId: 'child-message', threadId: 'thread-child', turnId: 'turn-child' },
                });
            }
            await adapter.handleMessage({
                method: 'item/completed',
                params: {
                    item: { content: [], id: 'root-reasoning', summary: ['r'.repeat(120)], type: 'reasoning' },
                    threadId: 'thread-root', turnId: 'turn-root',
                },
            });
            await adapter.handleMessage({
                method: 'item/completed',
                params: {
                    item: { id: 'child-message', phase: null, text: 'c'.repeat(120), type: 'agentMessage' },
                    threadId: 'thread-child', turnId: 'turn-child',
                },
            });
            await adapter.handleMessage({
                method: 'turn/completed',
                params: { threadId: 'thread-child', turn: { id: 'turn-child', status: 'completed' }, turnId: 'turn-child' },
            });
            await adapter.handleMessage({
                method: 'turn/completed',
                params: { threadId: 'thread-root', turn: { id: 'turn-root', status: 'completed' }, turnId: 'turn-root' },
            });

            const providerEvents = events.filter(({ type }) => type === 'event').map(({ event }) => event);
            expect(providerEvents).toHaveLength(4);
            expect(providerEvents.map(({ providerItemId, status }) => `${providerItemId}:${status}`)).toEqual([
                'root-reasoning:inProgress',
                'thread-child:child-message:inProgress',
                'root-reasoning:completed',
                'thread-child:child-message:completed',
            ]);
            expect(providerEvents[0].content).toBe('r'.repeat(120));
            expect(providerEvents[1].content).toBe('c'.repeat(120));
            expect(events.at(-1).type).toBe('turnCompleted');
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it('ends the root turn only on the root thread completion and keeps steering it', async () => {
        const { adapter, events, writes } = await startCodexCollaboration();

        await adapter.handleMessage({
            method: 'turn/completed',
            params: { threadId: 'thread-child', turn: { id: 'turn-child', status: 'completed' }, turnId: 'turn-child' },
        });

        expect(events.filter(({ type }) => type === 'turnCompleted')).toHaveLength(0);

        await adapter.sendMessage('root still running');

        expect(writes.at(-1)).toMatchObject({
            method: 'turn/steer',
            params: { expectedTurnId: 'turn-root', threadId: 'thread-root' },
        });

        await adapter.handleMessage({
            method: 'item/completed',
            params: {
                item: {
                    ...ROOT_COLLABORATION_ITEM,
                    agentsStates: { 'thread-child': { status: 'completed' } },
                    status: 'completed',
                },
                threadId: 'thread-root',
                turnId: 'turn-root',
            },
        });
        await adapter.handleMessage({
            method: 'turn/completed',
            params: { threadId: 'thread-root', turn: { id: 'turn-root', status: 'completed' }, turnId: 'turn-root' },
        });

        expect(events.filter(({ event }) => event?.providerItemId === 'wait-1').map(({ event }) => event)).toEqual([
            expect.objectContaining({ label: 'Collaboration: wait', runningSubThreads: 1, status: 'inProgress' }),
            expect.objectContaining({ label: 'Collaboration: wait', runningSubThreads: 0, status: 'completed' }),
        ]);
        expect(events.filter(({ type }) => type === 'turnCompleted')).toHaveLength(1);
    });

    it('routes a child-thread approval to the user and resolves it without failing the run', async () => {
        const { adapter, events, writes } = await startCodexCollaboration();

        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { command: 'rm -rf tmp', id: 'child-command', status: 'inProgress', type: 'commandExecution' },
                threadId: 'thread-child',
                turnId: 'turn-child',
            },
        });
        await adapter.handleMessage({
            id: 77,
            method: 'item/commandExecution/requestApproval',
            params: { itemId: 'child-command', threadId: 'thread-child', turnId: 'turn-child' },
        });

        expect(events.findLast(({ type }) => type === 'approval').approval).toMatchObject({
            kind: 'commandExecution',
            parentItemId: 'wait-1',
            provider: 'codex',
            requestId: 77,
            subAgentLabel: 'wait',
        });

        await adapter.answerApproval(77, 'accept');

        expect(writes.at(-1)).toEqual({ id: 77, result: { decision: 'accept' } });

        await adapter.handleMessage({ method: 'serverRequest/resolved', params: { requestId: 77, threadId: 'thread-child' } });

        expect(events.at(-1)).toEqual({ requestId: 77, type: 'approvalResolved' });
        expect(events.some(({ type }) => type === 'fatal')).toBe(false);
    });

    it('cancels an out-of-order child-thread approval without failing the run', async () => {
        const { adapter, events, writes } = await startCodexCollaboration();

        await adapter.handleMessage({
            id: 77,
            method: 'item/commandExecution/requestApproval',
            params: { itemId: 'missing-command', threadId: 'thread-child', turnId: 'turn-child' },
        });

        expect(writes.at(-1)).toEqual({ id: 77, result: { decision: 'cancel' } });
        expect(events.at(-1).event).toMatchObject({
            parentItemId: 'wait-1',
            status: 'completed',
            type: 'diagnostic',
        });
        expect(events.some(({ type }) => type === 'fatal')).toBe(false);
    });

    it('ignores a mismatched child-thread approval resolution without failing the run', async () => {
        const { adapter, events } = await startCodexCollaboration();

        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { command: 'git status', id: 'child-command', status: 'inProgress', type: 'commandExecution' },
                threadId: 'thread-child',
                turnId: 'turn-child',
            },
        });
        await adapter.handleMessage({
            id: 77,
            method: 'item/commandExecution/requestApproval',
            params: { itemId: 'child-command', threadId: 'thread-child', turnId: 'turn-child' },
        });
        await adapter.handleMessage({ method: 'serverRequest/resolved', params: { requestId: 77, threadId: 'thread-root' } });

        expect(events.filter(({ type }) => type === 'approvalResolved')).toHaveLength(0);
        expect(events.at(-1).event).toMatchObject({ status: 'completed', type: 'diagnostic' });
        expect(events.some(({ type }) => type === 'fatal')).toBe(false);

        await adapter.handleMessage({ method: 'serverRequest/resolved', params: { requestId: 77, threadId: 'thread-child' } });

        expect(events.at(-1)).toEqual({ requestId: 77, type: 'approvalResolved' });
    });

    it('resolves only the finishing child thread approvals and leaves the root turn pending', async () => {
        const { adapter, events } = await startCodexCollaboration();

        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { command: 'git status', id: 'root-command', status: 'inProgress', type: 'commandExecution' },
                threadId: 'thread-root',
                turnId: 'turn-root',
            },
        });
        await adapter.handleMessage({
            id: 88,
            method: 'item/commandExecution/requestApproval',
            params: { itemId: 'root-command', threadId: 'thread-root', turnId: 'turn-root' },
        });
        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { command: 'rm -rf tmp', id: 'child-command', status: 'inProgress', type: 'commandExecution' },
                threadId: 'thread-child',
                turnId: 'turn-child',
            },
        });
        await adapter.handleMessage({
            id: 77,
            method: 'item/commandExecution/requestApproval',
            params: { itemId: 'child-command', threadId: 'thread-child', turnId: 'turn-child' },
        });
        await adapter.handleMessage({
            method: 'turn/completed',
            params: { threadId: 'thread-child', turn: { id: 'turn-child', status: 'completed' }, turnId: 'turn-child' },
        });

        expect(events.filter(({ type }) => type === 'approvalResolved')).toEqual([{ requestId: 77, type: 'approvalResolved' }]);
        expect(events.filter(({ type }) => type === 'turnCompleted')).toHaveLength(0);

        await adapter.handleMessage({
            method: 'turn/completed',
            params: { threadId: 'thread-root', turn: { id: 'turn-root', status: 'completed' }, turnId: 'turn-root' },
        });

        expect(events.filter(({ type }) => type === 'approvalResolved')).toEqual([
            { requestId: 77, type: 'approvalResolved' },
            { requestId: 88, type: 'approvalResolved' },
        ]);
    });

    it('sums turn usage across threads and reports the root context window only', async () => {
        const { adapter, events } = await startCodexCollaboration();

        await adapter.handleMessage({
            method: 'thread/tokenUsage/updated',
            params: {
                threadId: 'thread-root',
                tokenUsage: {
                    last: codexBreakdown(0, 10, 4, 1),
                    modelContextWindow: 100_000,
                    total: codexBreakdown(0, 10, 4, 1),
                },
                turnId: 'turn-root',
            },
        });
        await adapter.handleMessage({
            method: 'thread/tokenUsage/updated',
            params: {
                threadId: 'thread-child',
                tokenUsage: {
                    last: codexBreakdown(0, 6, 2, 0),
                    modelContextWindow: 400_000,
                    total: codexBreakdown(0, 6, 2, 0),
                },
                turnId: 'turn-child',
            },
        });

        expect(events.at(-1)).toEqual({
            contextWindowUsage: { capacityTokens: 100_000, usedTokens: 14 },
            type: 'usage',
            usage: { cachedInputTokens: 0, inputTokens: 16, outputTokens: 5, reasoningTokens: 1, totalTokens: 22 },
        });

        await adapter.handleMessage({
            method: 'thread/tokenUsage/updated',
            params: {
                threadId: 'thread-root',
                tokenUsage: {
                    last: codexBreakdown(0, 10, 5, 1),
                    modelContextWindow: 100_000,
                    total: codexBreakdown(0, 20, 9, 2),
                },
                turnId: 'turn-root',
            },
        });
        await adapter.handleMessage({
            method: 'turn/completed',
            params: { threadId: 'thread-root', turn: { id: 'turn-root', status: 'completed' }, turnId: 'turn-root' },
        });

        expect(events.at(-1)).toEqual({
            contextWindowUsage: { capacityTokens: 100_000, usedTokens: 15 },
            error: null,
            type: 'turnCompleted',
            usage: { cachedInputTokens: 0, inputTokens: 26, outputTokens: 9, reasoningTokens: 2, totalTokens: 37 },
        });
    });

    it('nests a collaboration call made inside a child thread under that child entry', async () => {
        const { adapter, events } = await startCodexCollaboration();
        const nestedCollaborationItem = {
            agentsStates: { 'thread-grandchild': { status: 'running' } },
            id: 'wait-2',
            prompt: '',
            receiverThreadIds: ['thread-grandchild'],
            status: 'inProgress',
            tool: 'ask',
            type: 'collabAgentToolCall',
        };

        await adapter.handleMessage({
            method: 'item/started',
            params: { item: nestedCollaborationItem, threadId: 'thread-child', turnId: 'turn-child' },
        });
        await adapter.handleMessage({
            method: 'turn/started',
            params: { threadId: 'thread-grandchild', turn: { id: 'turn-grandchild' }, turnId: 'turn-grandchild' },
        });
        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { id: 'grandchild-message', phase: null, text: 'deep', type: 'agentMessage' },
                threadId: 'thread-grandchild',
                turnId: 'turn-grandchild',
            },
        });

        expect(events.find(({ event }) => event?.providerItemId === 'thread-child:wait-2').event).toMatchObject({
            label: 'Collaboration: ask',
            parentItemId: 'wait-1',
        });
        expect(events.find(({ event }) => event?.providerItemId === 'thread-grandchild:grandchild-message').event).toMatchObject({
            content: 'deep',
            label: 'ask',
            parentItemId: 'thread-child:wait-2',
        });
    });

    it('reports a child-thread failure inside its group without failing the run', async () => {
        const { adapter, events } = await startCodexCollaboration();

        await adapter.handleMessage({
            method: 'error',
            params: { error: { message: 'sub agent exploded' }, threadId: 'thread-child', turnId: 'turn-child' },
        });

        expect(events.at(-1).event).toMatchObject({
            content: 'sub agent exploded',
            label: 'Turn failure',
            parentItemId: 'wait-1',
            providerItemId: 'thread-child:system:turn-child:error',
            status: 'failed',
        });
        expect(events.some(({ type }) => type === 'fatal')).toBe(false);
    });

    it('ignores notifications from a thread no collaboration call started', async () => {
        const { adapter, events } = await startCodexCollaboration();
        const eventCountBeforeUnknownThread = events.length;

        await adapter.handleMessage({
            method: 'turn/started',
            params: { threadId: 'thread-unknown', turn: { id: 'turn-unknown' }, turnId: 'turn-unknown' },
        });
        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { command: 'ls', id: 'stray-command', status: 'inProgress', type: 'commandExecution' },
                threadId: 'thread-unknown',
                turnId: 'turn-unknown',
            },
        });
        await adapter.handleMessage({
            method: 'turn/completed',
            params: { threadId: 'thread-unknown', turn: { id: 'turn-unknown', status: 'completed' }, turnId: 'turn-unknown' },
        });

        expect(events).toHaveLength(eventCountBeforeUnknownThread);
    });

    it('maps deltas, usage, file changes, questions, and turn completion', async () => {
        const { adapter, events, writes } = harness('codex');
        await adapter.start('plan');
        await adapter.handleMessage({ id: 1, result: {} });
        await adapter.handleMessage({ id: 3, result: { thread: { id: 'thread-1' } } });
        await adapter.handleMessage({
            method: 'turn/started',
            params: { threadId: 'thread-1', turn: { id: 'turn-1' }, turnId: 'turn-1' },
        });
        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { id: 'message-1', phase: null, text: '', type: 'agentMessage' },
                threadId: 'thread-1',
                turnId: 'turn-1',
            },
        });
        await adapter.handleMessage({
            method: 'item/agentMessage/delta',
            params: { delta: 'hello', itemId: 'message-1', threadId: 'thread-1', turnId: 'turn-1' },
        });
        await adapter.handleMessage({
            method: 'item/completed',
            params: {
                item: { id: 'message-1', phase: null, text: 'hello', type: 'agentMessage' },
                threadId: 'thread-1',
                turnId: 'turn-1',
            },
        });
        const last = { cachedInputTokens: 2, inputTokens: 4, outputTokens: 3, reasoningOutputTokens: 1, totalTokens: 7 };
        await adapter.handleMessage({
            method: 'thread/tokenUsage/updated',
            params: { threadId: 'thread-1', tokenUsage: { last, modelContextWindow: 258_400 }, turnId: 'turn-1' },
        });
        await adapter.handleMessage({
            method: 'thread/tokenUsage/updated',
            params: { threadId: 'thread-1', turnId: 'turn-1' },
        });
        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { changes: [{ diff: '', kind: { type: 'update' }, path: 'design\\feature.md' }], id: 'file-1', status: 'inProgress', type: 'fileChange' },
                threadId: 'thread-1',
                turnId: 'turn-1',
            },
        });
        await adapter.handleMessage({
            method: 'item/completed',
            params: {
                item: { changes: [{ diff: '', kind: { type: 'update' }, path: 'design\\feature.md' }], id: 'file-1', status: 'completed', type: 'fileChange' },
                threadId: 'thread-1',
                turnId: 'turn-1',
            },
        });
        const questions = [{ header: 'Confirm', id: 'confirm', question: 'Proceed?' }];
        await adapter.handleMessage({ id: 99, method: 'item/tool/requestUserInput', params: { questions } });
        await adapter.answerQuestion(99, { confirm: ['Yes'] });
        await adapter.handleMessage({
            method: 'turn/completed',
            params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' }, turnId: 'turn-1' },
        });

        expect(events).toContainEqual({ content: 'hello', itemId: 'message-1', type: 'assistant' });
        expect(events).toContainEqual({ itemId: 'message-1', type: 'assistantStarted' });
        expect(events).toContainEqual({ content: '\n\n', itemId: 'message-1', type: 'assistant' });
        expect(events).toContainEqual({
            event: expect.objectContaining({ paths: ['design/feature.md'], providerItemId: 'file-1', status: 'completed' }),
            type: 'event',
        });
        expect(events).toContainEqual({ questions, requestId: 99, type: 'question' });
        expect(events).toContainEqual({
            contextWindowUsage: { capacityTokens: 258_400, usedTokens: 7 },
            type: 'usage',
            usage: { cachedInputTokens: 2, inputTokens: 2, outputTokens: 2, reasoningTokens: 1, totalTokens: 7 },
        });
        expect(events.filter(({ type }) => type === 'usage')).toHaveLength(1);
        expect(events.at(-1)).toMatchObject({
            contextWindowUsage: { capacityTokens: 258_400, usedTokens: 7 },
            error: null,
            type: 'turnCompleted',
            usage: { cachedInputTokens: 2, inputTokens: 2, outputTokens: 2, reasoningTokens: 1, totalTokens: 7 },
        });
        expect(writes.at(-1)).toEqual({ id: 99, result: { answers: { confirm: { answers: ['Yes'] } } } });
    });

    it('transmits completed real-shape file-change counts and readable content', async () => {
        const { adapter, events } = harness('codex');
        const addedContent = Array.from({ length: 126 }, (_, index) => `added line ${index + 1}`).join('\n');
        const updateDiff = [
            '@@ -0,0 +1,15 @@',
            ...Array.from({ length: 15 }, (_, index) => `+updated line ${index + 1}`),
        ].join('\n');
        const item = {
            changes: [
                { diff: addedContent, kind: { type: 'add' }, path: 'generated\\new-file.txt' },
                { diff: updateDiff, kind: { type: 'update' }, path: 'app\\existing.txt' },
            ],
            id: 'file-counts',
            status: 'completed',
            type: 'fileChange',
        };

        await adapter.handleMessage({ method: 'item/started', params: { item: { ...item, status: 'inProgress' } } });
        await adapter.handleMessage({ method: 'item/completed', params: { item } });

        const fileEvents = events.filter(({ event }) => event?.providerItemId === 'file-counts').map(({ event }) => event);
        expect(fileEvents[0]).not.toMatchObject({ deletions: expect.anything(), insertions: expect.anything() });
        expect(fileEvents.at(-1)).toMatchObject({
            content: 'add: generated\\new-file.txt\nupdate: app\\existing.txt',
            deletions: 0,
            insertions: 141,
            status: 'completed',
            type: 'fileChange',
        });
    });

    it('keeps only latest valid context-window snapshot for completed Codex turn', async () => {
        const { adapter, events } = harness('codex');
        const firstLast = { cachedInputTokens: 0, inputTokens: 4, outputTokens: 1, totalTokens: 5 };
        const latestLast = { cachedInputTokens: 0, inputTokens: 41_000, outputTokens: 1_000, totalTokens: 42_000 };

        await adapter.handleMessage({ method: 'turn/started', params: { turn: { id: 'turn-1' } } });
        await adapter.handleMessage({
            method: 'thread/tokenUsage/updated',
            params: { tokenUsage: { last: firstLast, modelContextWindow: 100_000 } },
        });
        await adapter.handleMessage({
            method: 'thread/tokenUsage/updated',
            params: { tokenUsage: { last: latestLast, modelContextWindow: 258_400 } },
        });
        await adapter.handleMessage({ method: 'turn/completed', params: { turn: { status: 'completed' } } });

        expect(events.filter(({ type }) => type === 'usage')).toEqual([
            expect.objectContaining({ contextWindowUsage: { capacityTokens: 100_000, usedTokens: 5 } }),
            expect.objectContaining({ contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 } }),
        ]);
        expect(events.at(-1)).toMatchObject({
            contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 },
            type: 'turnCompleted',
        });
    });

    it('reports Codex turn usage as every model request in the turn, not only the newest', async () => {
        const { adapter, events } = harness('codex');
        const firstRequest = codexBreakdown(0, 1_000, 100, 40);

        await adapter.handleMessage({ method: 'turn/started', params: { turn: { id: 'turn-1' } } });
        await adapter.handleMessage(codexTokenUsage(firstRequest, firstRequest));
        await adapter.handleMessage(codexTokenUsage(codexBreakdown(900, 2_000, 60, 10), codexBreakdown(900, 3_000, 160, 50)));
        await adapter.handleMessage({ method: 'turn/completed', params: { turn: { id: 'turn-1', status: 'completed' } } });

        expect(events.at(-1)).toMatchObject({
            type: 'turnCompleted',
            usage: { cachedInputTokens: 900, inputTokens: 2_100, outputTokens: 110, reasoningTokens: 50, totalTokens: 3_160 },
        });
    });

    it('excludes earlier Codex turns from the current turn by baselining cumulative usage', async () => {
        const { adapter, events } = harness('codex');
        const firstTurn = codexBreakdown(900, 3_000, 160, 50);

        await adapter.handleMessage({ method: 'turn/started', params: { turn: { id: 'turn-1' } } });
        await adapter.handleMessage(codexTokenUsage(firstTurn, firstTurn));
        await adapter.handleMessage({ method: 'turn/completed', params: { turn: { id: 'turn-1', status: 'completed' } } });
        await adapter.handleMessage({ method: 'turn/started', params: { turn: { id: 'turn-2' } } });
        await adapter.handleMessage(codexTokenUsage(codexBreakdown(2_000, 4_000, 40, 0), codexBreakdown(2_900, 7_000, 200, 50)));
        await adapter.handleMessage({ method: 'turn/completed', params: { turn: { id: 'turn-2', status: 'completed' } } });

        const secondTurn = events.filter(({ type }) => type === 'turnCompleted').at(-1);

        expect(secondTurn.usage)
            .toEqual({ cachedInputTokens: 2_000, inputTokens: 2_000, outputTokens: 40, reasoningTokens: 0, totalTokens: 4_040 });
    });

    it('reconstructs the turn baseline when a resumed Codex thread already carries cumulative usage', async () => {
        const { adapter, events } = harness('codex');

        await adapter.handleMessage({ method: 'turn/started', params: { turn: { id: 'turn-9' } } });
        await adapter.handleMessage(codexTokenUsage(codexBreakdown(500, 1_500, 80, 20), codexBreakdown(40_500, 90_000, 5_080, 1_020)));
        await adapter.handleMessage({ method: 'turn/completed', params: { turn: { id: 'turn-9', status: 'completed' } } });

        expect(events.at(-1)).toMatchObject({
            type: 'turnCompleted',
            usage: { cachedInputTokens: 500, inputTokens: 1_000, outputTokens: 60, reasoningTokens: 20, totalTokens: 1_580 },
        });
    });

    it('rejects Codex cumulative usage whose provider total contradicts its buckets', async () => {
        const { adapter } = harness('codex');
        const request = codexBreakdown(0, 10, 2, 0);

        await adapter.handleMessage({ method: 'turn/started', params: { turn: { id: 'turn-1' } } });

        await expect(adapter.handleMessage(codexTokenUsage(request, { ...request, totalTokens: 99 })))
            .rejects.toThrow('Inconsistent provider token usage total');
    });

    it('accepts context-only token usage emitted after Codex compaction', async () => {
        const { adapter, events } = harness('codex');
        const turnUsage = { cachedInputTokens: 2, inputTokens: 4, outputTokens: 3, reasoningOutputTokens: 1, totalTokens: 7 };
        const compactedUsage = {
            cachedInputTokens: 0,
            inputTokens: 0,
            outputTokens: 0,
            reasoningOutputTokens: 0,
            totalTokens: 17_920,
        };

        await adapter.handleMessage({ method: 'turn/started', params: { turn: { id: 'turn-1' } } });
        await adapter.handleMessage({
            method: 'thread/tokenUsage/updated',
            params: { tokenUsage: { last: turnUsage, modelContextWindow: 258_400 } },
        });
        await adapter.handleMessage({
            method: 'thread/tokenUsage/updated',
            params: { tokenUsage: { last: compactedUsage, modelContextWindow: 258_400 } },
        });
        await adapter.handleMessage({ method: 'turn/completed', params: { turn: { status: 'completed' } } });

        expect(events.filter(({ type }) => type === 'usage')).toHaveLength(1);
        expect(events.at(-1)).toMatchObject({
            contextWindowUsage: { capacityTokens: 258_400, usedTokens: 17_920 },
            type: 'turnCompleted',
            usage: { cachedInputTokens: 2, inputTokens: 2, outputTokens: 2, reasoningTokens: 1, totalTokens: 7 },
        });
    });

    it('clears live context-window usage when a token notification has invalid context data', async () => {
        const { adapter, events } = harness('codex');
        const last = { cachedInputTokens: 0, inputTokens: 4, outputTokens: 1, totalTokens: 5 };

        await adapter.handleMessage({ method: 'turn/started', params: { turn: { id: 'turn-1' } } });
        await adapter.handleMessage({
            method: 'thread/tokenUsage/updated',
            params: { tokenUsage: { last, modelContextWindow: 100_000 } },
        });
        await adapter.handleMessage({
            method: 'thread/tokenUsage/updated',
            params: { tokenUsage: { last, modelContextWindow: 0 } },
        });
        await adapter.handleMessage({ method: 'turn/completed', params: { turn: { status: 'completed' } } });

        expect(events.filter(({ type }) => type === 'usage').at(-1)).toMatchObject({ contextWindowUsage: null });
        expect(events.at(-1)).toMatchObject({ contextWindowUsage: null, type: 'turnCompleted' });
    });

    it('tracks concurrent approval requests and writes only supported decisions', async () => {
        const { adapter, events, writes } = harness('codex');
        const policyDecision = { acceptWithExecpolicyAmendment: { execpolicy_amendment: ['npm', 'test'] } };
        await adapter.start('plan');
        await adapter.handleMessage({ id: 1, result: {} });
        await adapter.handleMessage({ id: 3, result: { thread: { id: 'thread-1' } } });
        await adapter.handleMessage({
            method: 'turn/started',
            params: { threadId: 'thread-1', turn: { id: 'turn-1' }, turnId: 'turn-1' },
        });
        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { command: 'npm test', cwd: 'C:\\repo', id: 'command-1', type: 'commandExecution' },
                threadId: 'thread-1',
                turnId: 'turn-1',
            },
        });
        await adapter.handleMessage({
            method: 'item/started',
            params: {
                item: { changes: [{ kind: { type: 'update' }, path: 'app/src/main.ts' }], id: 'file-1', type: 'fileChange' },
                threadId: 'thread-1',
                turnId: 'turn-1',
            },
        });
        await adapter.handleMessage({
            id: 41,
            method: 'item/commandExecution/requestApproval',
            params: {
                availableDecisions: ['decline', policyDecision],
                command: 'npm test',
                commandActions: [{ command: 'npm test', type: 'unknown' }],
                cwd: 'C:\\repo',
                itemId: 'command-1',
                networkApprovalContext: { host: 'registry.npmjs.org', protocol: 'https' },
                reason: 'Needs network',
                startedAtMs: 1,
                threadId: 'thread-1',
                turnId: 'turn-1',
            },
        });
        await adapter.handleMessage({
            id: 'file-request',
            method: 'item/fileChange/requestApproval',
            params: { itemId: 'file-1', reason: 'Write file', startedAtMs: 2, threadId: 'thread-1', turnId: 'turn-1' },
        });

        await expect(adapter.answerApproval(41, 'accept')).rejects.toThrow('Unsupported');
        await adapter.answerApproval(41, policyDecision);
        await expect(adapter.answerApproval(41, policyDecision)).rejects.toThrow('already submitted');
        await adapter.answerApproval('file-request', 'acceptForSession');
        await adapter.handleMessage({
            method: 'serverRequest/resolved',
            params: { requestId: 41, threadId: 'thread-1' },
        });
        await adapter.handleMessage({
            method: 'turn/completed',
            params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' }, turnId: 'turn-1' },
        });

        expect(events).toContainEqual(expect.objectContaining({
            approval: expect.objectContaining({
                filePaths: ['app/src/main.ts'],
                kind: 'fileChange',
                requestId: 'file-request',
            }),
            type: 'approval',
        }));
        expect(events.filter(({ type }) => type === 'approvalResolved')).toEqual([
            { requestId: 41, type: 'approvalResolved' },
            { requestId: 'file-request', type: 'approvalResolved' },
        ]);
        expect(writes).toContainEqual({ id: 41, result: { decision: policyDecision } });
        expect(writes).toContainEqual({ id: 'file-request', result: { decision: 'acceptForSession' } });
    });

    it('rejects approval requests that do not match the active turn item', async () => {
        const { adapter } = harness('codex');
        await adapter.start('plan');
        await adapter.handleMessage({ id: 1, result: {} });
        await adapter.handleMessage({ id: 3, result: { thread: { id: 'thread-1' } } });
        await adapter.handleMessage({
            method: 'turn/started',
            params: { threadId: 'thread-1', turn: { id: 'turn-1' }, turnId: 'turn-1' },
        });

        await expect(adapter.handleMessage({
            id: 41,
            method: 'item/fileChange/requestApproval',
            params: { itemId: 'missing', startedAtMs: 1, threadId: 'thread-1', turnId: 'turn-1' },
        })).rejects.toThrow('Mismatched Codex approval item id');
    });

    it('closes only matching streamed agent messages once', async () => {
        const { adapter, events } = harness('codex');
        const agentMessage = (id) => ({ id, phase: null, text: '', type: 'agentMessage' });

        await adapter.handleMessage({ method: 'item/started', params: { item: agentMessage('message-1') } });
        await adapter.handleMessage({ method: 'item/started', params: { item: agentMessage('message-2') } });
        await adapter.handleMessage({ method: 'item/started', params: { item: agentMessage('message-empty') } });
        await adapter.handleMessage({ method: 'item/agentMessage/delta', params: { delta: 'first', itemId: 'message-1' } });
        await adapter.handleMessage({ method: 'item/agentMessage/delta', params: { delta: 'second', itemId: 'message-2' } });
        await adapter.handleMessage({ method: 'item/completed', params: { item: agentMessage('message-1') } });
        await adapter.handleMessage({ method: 'item/completed', params: { item: agentMessage('message-1') } });
        await adapter.handleMessage({ method: 'item/completed', params: { item: agentMessage('message-empty') } });
        await adapter.handleMessage({ method: 'item/completed', params: { item: agentMessage('message-2') } });
        await adapter.handleMessage({ method: 'item/agentMessage/delta', params: { delta: 'late', itemId: 'message-2' } });

        expect(events.filter(({ type }) => type === 'assistant')).toEqual([
            { content: 'first', itemId: 'message-1', type: 'assistant' },
            { content: '\n\n', itemId: 'message-1', type: 'assistant' },
            { content: 'second', itemId: 'message-2', type: 'assistant' },
            { content: '\n\n', itemId: 'message-2', type: 'assistant' },
        ]);
        expect(events.filter(({ event }) => event?.type === 'diagnostic')).toHaveLength(2);
    });

    it('streams reasoning sections and replaces them with authoritative completion', async () => {
        const { adapter, events } = harness('codex');
        await adapter.handleMessage({
            method: 'item/started',
            params: { item: { content: [], id: 'reasoning-1', summary: [], type: 'reasoning' } },
        });
        await adapter.handleMessage({
            method: 'item/reasoning/summaryPartAdded',
            params: { itemId: 'reasoning-1', summaryIndex: 0 },
        });
        await adapter.handleMessage({
            method: 'item/reasoning/summaryTextDelta',
            params: { delta: 'Inspect', itemId: 'reasoning-1', summaryIndex: 0 },
        });
        await adapter.handleMessage({
            method: 'item/reasoning/summaryPartAdded',
            params: { itemId: 'reasoning-1', summaryIndex: 1 },
        });
        await adapter.handleMessage({
            method: 'item/reasoning/summaryTextDelta',
            params: { delta: 'Verify', itemId: 'reasoning-1', summaryIndex: 1 },
        });
        await adapter.handleMessage({
            method: 'item/reasoning/textDelta',
            params: { contentIndex: 0, delta: 'Raw detail', itemId: 'reasoning-1' },
        });
        await adapter.handleMessage({
            method: 'item/completed',
            params: { item: { content: ['Final detail'], id: 'reasoning-1', summary: ['Final summary'], type: 'reasoning' } },
        });

        const reasoning = events.filter(({ event }) => event?.providerItemId === 'reasoning-1').map(({ event }) => event);
        expect(reasoning[0]).toMatchObject({ status: 'inProgress', summary: [] });
        expect(reasoning.at(-1)).toMatchObject({
            content: 'Final summary',
            details: ['Final detail'],
            status: 'completed',
            summary: ['Final summary'],
        });
        expect(reasoning.some(({ details, summary }) => details[0] === 'Raw detail' && summary[1] === 'Verify')).toBe(true);
    });

    it('retains completed reasoning without text', async () => {
        const { adapter, events } = harness('codex');
        const reasoning = { content: [], id: 'reasoning-empty', summary: [], type: 'reasoning' };

        await adapter.handleMessage({ method: 'item/started', params: { item: reasoning } });
        await adapter.handleMessage({ method: 'item/completed', params: { item: reasoning } });

        expect(events.at(-1)).toEqual({
            event: expect.objectContaining({
                content: '',
                providerItemId: 'reasoning-empty',
                status: 'completed',
            }),
            type: 'event',
        });
    });

    it('retains exact command and ordered output through authoritative completion', async () => {
        const { adapter, events } = harness('codex');
        const started = {
            aggregatedOutput: null,
            command: 'npm run test -- --grep "exact"',
            commandActions: [],
            cwd: 'C:\\repo',
            durationMs: null,
            exitCode: null,
            id: 'command-1',
            processId: 'process-1',
            source: 'agent',
            status: 'inProgress',
            type: 'commandExecution',
        };
        await adapter.handleMessage({ method: 'item/started', params: { item: started } });
        await adapter.handleMessage({
            method: 'item/commandExecution/outputDelta',
            params: { delta: 'first\n', itemId: 'command-1' },
        });
        await adapter.handleMessage({
            method: 'item/commandExecution/outputDelta',
            params: { delta: 'second', itemId: 'command-1' },
        });
        await adapter.handleMessage({
            method: 'item/completed',
            params: { item: { ...started, aggregatedOutput: 'final output', durationMs: 25, exitCode: 1, status: 'failed' } },
        });

        const command = events.filter(({ event }) => event?.providerItemId === 'command-1').map(({ event }) => event);
        expect(command[0]).toMatchObject({ command: started.command, content: '', status: 'inProgress', workingDirectory: 'C:\\repo' });
        expect(command[2].content).toBe('first\nsecond');
        expect(command.at(-1)).toMatchObject({
            command: started.command,
            content: 'final output',
            durationMs: 25,
            exitCode: 1,
            status: 'failed',
        });
        expect(command.every((event) => !Object.hasOwn(event, 'output'))).toBe(true);
    });

    it('keeps streamed command output bounded before authoritative completion', async () => {
        const { adapter, events } = harness('codex');
        const started = {
            aggregatedOutput: '',
            command: 'npm test',
            id: 'command-large',
            status: 'inProgress',
            type: 'commandExecution',
        };
        const firstDelta = 'head'.repeat(3_000);
        const secondDelta = 'tail'.repeat(3_000);
        const completedOutput = `${firstDelta}${secondDelta}final error`;

        await adapter.handleMessage({ method: 'item/started', params: { item: started } });
        await adapter.handleMessage({
            method: 'item/commandExecution/outputDelta',
            params: { delta: firstDelta, itemId: started.id },
        });
        await adapter.handleMessage({
            method: 'item/commandExecution/outputDelta',
            params: { delta: secondDelta, itemId: started.id },
        });
        await adapter.handleMessage({
            method: 'item/completed',
            params: { item: { ...started, aggregatedOutput: completedOutput, status: 'failed' } },
        });

        const commandEvents = events.filter(({ event }) => event?.providerItemId === started.id).map(({ event }) => event);
        expect(commandEvents.slice(1).every(({ content }) => content.length <= AGENT_RESULT_MAX_LENGTH)).toBe(true);
        expect(commandEvents[2].content).toMatch(/^head/u);
        expect(commandEvents[2].content).toMatch(/tail$/u);
        expect(commandEvents.at(-1).content).toMatch(/final error$/u);
    });

    it('retains declined command state', async () => {
        const { adapter, events } = harness('codex');
        const command = {
            aggregatedOutput: '',
            command: 'npm publish',
            commandActions: [],
            cwd: 'C:\\repo',
            durationMs: 5,
            exitCode: null,
            id: 'command-declined',
            processId: null,
            source: 'agent',
            status: 'declined',
            type: 'commandExecution',
        };

        await adapter.handleMessage({ method: 'item/started', params: { item: { ...command, status: 'inProgress' } } });
        await adapter.handleMessage({ method: 'item/completed', params: { item: command } });

        expect(events.at(-1)).toEqual({
            event: expect.objectContaining({
                command: 'npm publish',
                providerItemId: 'command-declined',
                status: 'declined',
            }),
            type: 'event',
        });
    });

    it('replaces plan deltas, records compaction and system events, and omits terminal input', async () => {
        const { adapter, events } = harness('codex');
        const plan = { id: 'plan-1', text: '', type: 'plan' };

        await adapter.handleMessage({ method: 'turn/started', params: { turn: { id: 'turn-1' } } });
        await adapter.handleMessage({ method: 'item/started', params: { item: plan } });
        await adapter.handleMessage({ method: 'item/plan/delta', params: { delta: 'draft', itemId: 'plan-1' } });
        await adapter.handleMessage({ method: 'item/completed', params: { item: { ...plan, text: 'final' } } });
        await adapter.handleMessage({
            method: 'item/started',
            params: { item: { id: 'compaction-1', type: 'contextCompaction' } },
        });
        await adapter.handleMessage({
            method: 'item/completed',
            params: { item: { id: 'compaction-1', type: 'contextCompaction' } },
        });
        await adapter.handleMessage({
            method: 'model/rerouted',
            params: { fromModel: 'first', reason: 'capacity', toModel: 'second', turnId: 'turn-1' },
        });
        await adapter.handleMessage({
            method: 'item/commandExecution/terminalInteraction',
            params: { itemId: 'command-1', processId: 'process-1', stdin: 'secret terminal input' },
        });

        const conversationEvents = events.filter(({ event }) => event).map(({ event }) => event);
        expect(conversationEvents).toContainEqual(expect.objectContaining({ content: 'final', providerItemId: 'plan-1' }));
        expect(conversationEvents).toContainEqual(expect.objectContaining({ label: 'Context compacted', providerItemId: 'compaction-1' }));
        expect(conversationEvents).toContainEqual(expect.objectContaining({ label: 'Model rerouted', type: 'system' }));
        expect(JSON.stringify(conversationEvents)).not.toContain('secret terminal input');
    });

    it('clears completed item tracking when next turn starts', async () => {
        const { adapter, events } = harness('codex');
        const message = { id: 'reused-item', phase: null, text: '', type: 'agentMessage' };

        await adapter.handleMessage({ method: 'turn/started', params: { turn: { id: 'turn-1' } } });
        await adapter.handleMessage({ method: 'item/started', params: { item: message } });
        await adapter.handleMessage({ method: 'item/completed', params: { item: message } });
        await adapter.handleMessage({ method: 'turn/completed', params: { turn: { id: 'turn-1', status: 'completed' } } });
        await adapter.handleMessage({ method: 'turn/started', params: { turn: { id: 'turn-2' } } });
        await adapter.handleMessage({ method: 'item/started', params: { item: message } });

        const diagnostics = events.filter(({ event }) => event?.type === 'diagnostic');
        expect(diagnostics).toHaveLength(0);
    });

    it('normalizes supported tool events and diagnoses unknown item types without failing', async () => {
        const { adapter, events } = harness('codex');
        const webSearch = { action: null, id: 'search-1', query: 'Codex schema', type: 'webSearch' };
        const unknown = { id: 'future-1', payload: { secret: 'not persisted' }, type: 'futureTool' };

        await adapter.handleMessage({ method: 'item/started', params: { item: webSearch } });
        await adapter.handleMessage({ method: 'item/completed', params: { item: { ...webSearch, action: { type: 'search', query: 'Codex schema' } } } });
        await adapter.handleMessage({ method: 'item/started', params: { item: unknown } });
        await adapter.handleMessage({ method: 'item/completed', params: { item: unknown } });

        expect(events).toContainEqual({
            event: expect.objectContaining({
                content: 'Codex schema',
                label: 'Web search',
                providerItemId: 'search-1',
                status: 'completed',
            }),
            type: 'event',
        });
        const diagnostics = events.filter(({ event }) => event?.type === 'diagnostic').map(({ event }) => event.content);
        expect(diagnostics).toEqual(['item/started: futureTool (future-1)', 'item/completed: futureTool (future-1)']);
        expect(diagnostics.join('')).not.toContain('not persisted');
    });

    it('bounds structured tool result text with shared head-tail marker', async () => {
        const { adapter, events } = harness('codex');
        const longText = 'x'.repeat(20_000);
        const dynamicTool = {
            arguments: { input: 'value' },
            contentItems: null,
            durationMs: null,
            id: 'dynamic-1',
            namespace: null,
            status: 'inProgress',
            success: null,
            tool: 'inspect',
            type: 'dynamicToolCall',
        };

        await adapter.handleMessage({ method: 'item/started', params: { item: dynamicTool } });
        await adapter.handleMessage({
            method: 'item/completed',
            params: { item: { ...dynamicTool, contentItems: [{ text: longText, type: 'inputText' }], status: 'completed', success: true } },
        });

        const event = events.at(-1).event;
        expect(event.output).toHaveLength(AGENT_RESULT_MAX_LENGTH);
        expect(event.output).toContain('characters omitted');
    });

    it('resumes a saved thread before sending the first turn', async () => {
        const { adapter, events, writes } = harness('codex', 'thread-saved');

        await adapter.start('new context');
        await adapter.handleMessage({ id: 1, result: {} });
        expect(writes[3]).toMatchObject({
            id: 3,
            method: 'thread/resume',
            params: { cwd: 'C:\\repo', threadId: 'thread-saved' },
        });
        await adapter.handleMessage({ id: 3, result: { thread: { id: 'thread-saved' } } });

        expect(events).toContainEqual({ conversationId: 'thread-saved', type: 'sessionStarted' });
        expect(writes[4]).toMatchObject({
            method: 'turn/start',
            params: { input: [{ text: 'new context', type: 'text' }], threadId: 'thread-saved' },
        });
    });

    it('reports a structured missing saved thread before any turn starts', async () => {
        const { adapter, events } = harness('codex', 'thread-missing');

        await adapter.start('new context');
        await adapter.handleMessage({ id: 1, result: {} });
        await adapter.handleMessage({
            error: {
                code: -32600,
                message: 'no rollout found for thread id thread-missing',
            },
            id: 3,
        });

        expect(events.at(-1)).toEqual({
            content: 'no rollout found for thread id thread-missing',
            missingSession: true,
            type: 'sessionFailed',
        });
    });

    it('reports request errors as fatal and rejects use before thread setup', async () => {
        const { adapter, events } = harness('codex');

        await expect(adapter.sendMessage('early')).rejects.toThrow('Codex streaming thread is not ready');
        await adapter.start('plan');
        await adapter.handleMessage({ error: { message: 'initialize failed' }, id: 1 });

        expect(events).toContainEqual({ content: 'initialize failed', type: 'fatal' });
    });

    it('keeps an initialized session available when a turn start request is rejected', async () => {
        const { adapter, events, writes } = harness('codex');
        await adapter.start('plan');
        await adapter.handleMessage({ id: 1, result: {} });
        await adapter.handleMessage({ id: 3, result: { thread: { id: 'thread-1' } } });
        const turnRequest = writes.find(({ method }) => method === 'turn/start');
        await adapter.handleMessage({ id: turnRequest.id, error: { message: 'Turn rejected' } });
        await adapter.sendMessage('try again');

        expect(events).toContainEqual({ content: 'Turn rejected', type: 'error' });
        expect(events.some(({ type }) => type === 'fatal')).toBe(false);
        expect(writes.filter(({ method }) => method === 'turn/start')).toHaveLength(2);
    });

    it('reports server and turn request errors without declaring the session fatal', async () => {
        const serverError = harness('codex');
        await serverError.adapter.handleMessage({ method: 'error', params: { error: { message: 'server failed' } } });
        const requestError = harness('codex');
        await requestError.adapter.handleMessage({ error: { message: 'turn failed' }, id: 99 });

        expect(serverError.events).toContainEqual({ content: 'server failed', type: 'error' });
        expect(requestError.events).toContainEqual({ content: 'turn failed', type: 'error' });
    });
});
