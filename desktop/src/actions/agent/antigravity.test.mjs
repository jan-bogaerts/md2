import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { findAgentProvider, unregisterAgentProvider } = require('./providers/agent_provider_registry');
const { buildAgentExecutionCommand, buildAgentStreamingCommand } = require('./agent_commands');
const { updateAntigravityCli } = require('./antigravity_cli_update');
const { AntigravityRuntimeService } = require('./antigravity_runtime_service');
const { BUILTIN_AGENT_PROFILES } = require('../../../../shared/agent_profiles.mjs');
const provider = findAgentProvider('antigravity');
const profile = BUILTIN_AGENT_PROFILES.find(({ name }) => name === provider.id);
const accountId = 'antigravity-initial';
const sessionId = 'session-1';
const mode = { id: 'mode', options: [{ name: 'Default', value: 'default' }], currentValue: 'default' };
const session = { sessionId, configOptions: [mode] };

function fixture(providerConversationId = null, executionSettings = {}) {
    const onEvent = vi.fn();
    const writeLine = vi.fn();
    const options = { rootPath: '/project', providerConversationId, onEvent, writeLine, taskTrackingEnabled: true, executionSettings };
    const adapter = provider.conversation.createStreamingAdapter(options);

    return { adapter, onEvent, writeLine };
}

async function start(adapter) {
    await adapter.start('First');
    await adapter.handleMessage({ id: 1, result: { protocolVersion: 1 } });
    await adapter.handleMessage({ id: 2, result: session });
}

function update(update) {
    return { method: 'session/update', params: { sessionId, update } };
}

describe('Antigravity settings and discovery', () => {
    it('protects registration and separates headless arguments from ACP settings', () => {
        expect(() => unregisterAgentProvider('antigravity')).toThrow('built-in');
        expect(buildAgentExecutionCommand(profile, 'gemini', 'high')).toEqual([
            'agy', '--model', 'gemini', '--effort', 'high', '--input-format', 'stream-json', '--output-format', 'stream-json',
        ]);
        expect(buildAgentStreamingCommand(profile, 'gemini', 'high')).toEqual(['agy', 'acp']);
        expect(buildAgentStreamingCommand(profile, 'default', 'none', 'full-access')).toContain('--dangerously-skip-permissions');
        expect(() => buildAgentStreamingCommand(profile, 'default', 'none', 'approve-for-me')).toThrow('permission');
        expect(() => buildAgentStreamingCommand(profile, 'default', 'none', undefined, { speedMode: 'fast' })).toThrow('Speed');
    });

    it('preserves model variants unless an explicit effort overrides the suffix', () => {
        const defaultCommand = buildAgentExecutionCommand(profile, 'gemini-helium-low', 'none');
        expect(defaultCommand.slice(0, 3)).toEqual(['agy', '--model', 'gemini-helium-low']);
        expect(defaultCommand).not.toContain('--effort');
        expect(buildAgentExecutionCommand(profile, 'gemini-helium-low', 'high').slice(0, 5))
            .toEqual(['agy', '--model', 'gemini-helium', '--effort', 'high']);
        expect(() => buildAgentExecutionCommand(profile, 'default', 'max')).toThrow('thinking');
    });

    it('discovers IDs without a prompt and issues only the Antigravity updater', async () => {
        const models = { availableModels: [{ modelId: 'gemini', name: 'Gemini' }] };
        const request = vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce({ models });
        await expect(provider.models.readCatalog({ request }, '/project')).resolves.toEqual({models: [{ id: 'gemini', displayName: 'Gemini', hidden: false }]});
        expect(request.mock.calls.map(([method]) => method)).toEqual(['initialize', 'session/new']);
        const execute = vi.fn();
        await updateAntigravityCli(execute);
        expect(execute).toHaveBeenCalledWith('agy', ['update'], expect.any(Object));
        execute.mockRejectedValue(new Error('secret'));
        await expect(updateAntigravityCli(execute)).rejects.toThrow('Antigravity update failed');
    });
});

describe('Antigravity file changes', () => {
    const rootPath = path.resolve('/project').replaceAll('\\', '/');
    const card = 'design/feature_descriptions/B_439_about_and_diagram_order.md';
    const absolute = rootPath + '/' + card;
    const equivalentPaths = [absolute, card];
    if (process.platform === 'win32') equivalentPaths.unshift('/' + absolute);

    it('retains unique project paths when ACP completes an edit without locations', async () => {
        const { adapter, onEvent } = fixture();
        await start(adapter);
        const locations = [...equivalentPaths, '../outside.md', 'app/a.ts'].map((path) => ({ path }));
        await adapter.handleMessage(update({ sessionUpdate: 'tool_call', toolCallId: 'edit', kind: 'edit', locations }));
        await adapter.handleMessage(update({ sessionUpdate: 'tool_call_update', toolCallId: 'edit', status: 'completed' }));
        const edits = onEvent.mock.calls.map(([message]) => message.event).filter((event) => event?.type === 'fileChange');
        expect(edits.map(({ paths }) => paths)).toEqual([[card, 'app/a.ts'], [card, 'app/a.ts']]);
        expect(edits.at(-1).status).toBe('completed');
    });

    it('emits the same relative batch target for equivalent paths and excludes outside files', () => {
        const decoder = provider.conversation.createBatchDecoder({ rootPath });
        const outside = process.platform === 'win32' ? '/C:/outside.md' : '/outside.md';
        for (const [step_index, TargetFile] of [...equivalentPaths, outside].entries()) {
            const tool_info = { parameters: { TargetFile } };
            const step_update = { conversation_id: sessionId, step_index, step_type: 'tool', state: 'DONE', tool_info };
            const decoded = decoder.decode({ event: 'step_update', step_update });
            expect(decoded.providerEvents[0]).toMatchObject({ type: 'fileChange', paths: TargetFile === outside ? [] : [card] });
        }
    });
});

describe('Antigravity sessions', () => {
    it('applies the selected model and thought level before the first prompt', async () => {
        const { adapter, writeLine } = fixture(null, { model: 'gemini', effort: 'high' });
        await adapter.start('First');
        await adapter.handleMessage({ id: 1, result: {} });
        const model = { id: 'model', options: [{ name: 'Gemini', value: 'gemini' }] };
        const effort = { id: 'thought_level', options: [{ name: 'High', value: 'high' }] };
        await adapter.handleMessage({ id: 2, result: { sessionId, configOptions: [mode, model, effort] } });
        await adapter.handleMessage({ id: 3, result: {} });
        await adapter.handleMessage({ id: 4, result: {} });
        expect(writeLine.mock.calls.slice(2).map(([message]) => message.params)).toEqual([
            { sessionId, modelId: 'gemini' },
            { sessionId, configId: 'thought_level', value: 'high' },
            { sessionId, prompt: [{ type: 'text', text: 'First' }] },
        ]);
    });

    it('handles two turns, tool revisions and context without billing duplicate results', async () => {
        const { adapter, writeLine, onEvent } = fixture();
        await start(adapter);
        await adapter.handleMessage(update({ sessionUpdate: 'usage_update', size: 100, used: 40 }));
        await adapter.handleMessage(update({ sessionUpdate: 'tool_call', toolCallId: 'edit', kind: 'edit', _meta: { parentToolCallId: 'child' } }));
        await adapter.handleMessage(update({ sessionUpdate: 'tool_call_update', toolCallId: 'edit', status: 'completed' }));
        await adapter.handleMessage(update({ sessionUpdate: 'plan', entries: [{ content: 'Review', status: 'in_progress' }] }));
        const usage = { inputTokens: 10, outputTokens: 8, cachedReadTokens: 3, thoughtTokens: 2, totalTokens: 21 };
        for (const id of [3, 4]) {
            if (id === 4) await adapter.sendMessage('Second');
            await adapter.handleMessage(update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello' } }));
            const message = { id, result: { stopReason: 'end_turn', usage } };
            await adapter.handleMessage(message);
            await adapter.handleMessage(message);
        }
        const events = onEvent.mock.calls.map(([event]) => event);
        expect(events.filter(({ type }) => type === 'turnCompleted')).toHaveLength(2);
        expect(events.at(-1).usage).toMatchObject({ cachedInputTokens: 3, inputTokens: 10, outputTokens: 6, reasoningTokens: 2 });
        expect(events.filter(({ type }) => type === 'assistant')).toHaveLength(2);
        expect(events.find(({ type }) => type === 'taskList').taskList.tasks[0].status).toBe('inProgress');
        expect(events.filter(({ type }) => type === 'event').at(-1).event).toMatchObject({parentItemId: 'child', providerItemId: 'edit', status: 'completed', type: 'fileChange'});
        expect(writeLine.mock.calls.map(([message]) => message.method)).toEqual(['initialize', 'session/new', 'session/prompt', 'session/prompt']);
    });

    it('correlates permission decisions and form cancellation exactly once', async () => {
        const { adapter, writeLine } = fixture();
        await start(adapter);
        const options = [{ kind: 'reject_once', optionId: 'no' }];
        const params = { sessionId, options, toolCall: { toolCallId: 'cmd', title: 'Run' } };
        const message = { id: 7, method: 'session/request_permission', params };
        await adapter.handleMessage(message);
        await adapter.answerApproval(7, 'decline');
        await adapter.handleMessage(message);
        await expect(adapter.answerApproval(7, 'accept')).rejects.toThrow('Stale');
        const requestedSchema = { properties: { choice: { type: 'string' } } };
        await adapter.handleMessage({ id: 'q', method: 'elicitation/create', params: { sessionId, mode: 'form', requestedSchema } });
        await adapter.dismissQuestion('q');
        expect(writeLine.mock.calls.slice(3).map(([reply]) => reply)).toEqual([
            { jsonrpc: '2.0', id: 7, result: { outcome: { outcome: 'selected', optionId: 'no' } } },
            { jsonrpc: '2.0', id: 'q', result: { action: 'cancel' } },
        ]);
        adapter.dispose();
        await expect(adapter.sendMessage('Late')).rejects.toThrow('not ready');
    });

    it.each([true, false])('allows missing-session recovery only before work (before = %s)', async (before) => {
        const { adapter, onEvent } = fixture(sessionId);
        await adapter.start('Continue');
        await adapter.handleMessage({ id: 1, result: {} });
        if (!before) {
            await adapter.handleMessage({ id: 2, result: session });
            await adapter.handleMessage(update({ sessionUpdate: 'tool_call', toolCallId: 'edit', kind: 'edit' }));
        }
        await adapter.handleMessage({ id: before ? 2 : 3, error: { code: -32002, message: 'secret' } });
        expect(onEvent.mock.calls.at(-1)[0]).toMatchObject({ type: 'sessionFailed', missingSession: before });
        expect(JSON.stringify(onEvent.mock.calls)).not.toContain('secret');
    });

    it('checks a failed resume with load and only recovers a confirmed missing session', async () => {
        const { adapter, onEvent, writeLine } = fixture(sessionId);
        await adapter.start('Continue');
        await adapter.handleMessage({ id: 1, result: {} });
        await adapter.handleMessage({ id: 2, error: { code: -32603 } });
        expect(writeLine.mock.calls.at(-1)[0].method).toBe('session/load');
        await adapter.handleMessage({ id: 3, error: { code: -32002 } });
        expect(onEvent.mock.calls.at(-1)[0]).toMatchObject({ type: 'sessionFailed', missingSession: true });
    });

    it('maps titled form choices to their wire values and handles live task steps', async () => {
        const { adapter, onEvent, writeLine } = fixture();
        await start(adapter);
        const properties = { q1: { type: 'string', title: 'Choose', oneOf: [{ title: 'Blue', const: '1' }] } };
        const params = { sessionId, mode: 'form', requestedSchema: { properties } };
        await adapter.handleMessage({ id: 9, method: 'elicitation/create', params });
        await adapter.answerQuestion(9, { q1: 'Blue' });
        expect(writeLine.mock.calls.at(-1)[0].result).toEqual({ action: 'accept', content: { q1: '1' } });
        const rawInput = { steps: [{ title: 'Review', status: 'done' }] };
        await adapter.handleMessage(update({sessionUpdate: 'tool_call_update', name: 'update_steps', status: 'completed', toolCallId: 'list', rawInput}));
        expect(onEvent.mock.calls.at(-1)[0].taskList.tasks[0]).toMatchObject({ subject: 'Review', status: 'completed' });
    });

    it('cancels the active session and discards a pending approval', async () => {
        const { adapter, writeLine } = fixture();
        await start(adapter);
        const params = { sessionId, toolCall: { toolCallId: 'cmd', title: 'Run' }, options: [] };
        await adapter.handleMessage({ id: 8, method: 'session/request_permission', params });
        await adapter.cancel();
        await expect(adapter.answerApproval(8, 'accept')).rejects.toThrow('Stale');
        expect(writeLine.mock.calls.at(-1)[0]).toMatchObject({ method: 'session/cancel', params: { sessionId } });
    });

    it('forks at the selected assistant step rather than the newest turn', async () => {
        const request = vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce({ sessionId: 'new' });
        const selectedMessage = { agent: 'antigravity', providerTurnId: 'step-1' };
        const source = { messageId: 'first', selectedMessage, providerSession: { synchronizedThroughMessageId: 'later' } };
        const fork = provider.sessions.forkRequest(source);
        const input = { ...fork, rootPath: '/project', sourceConversationId: sessionId };
        await expect(provider.sessions.forkSession({ request }, input)).resolves.toBe('new');
        expect(request.mock.calls[1]).toEqual(['session/fork', {cwd: '/project', sessionId, mcpServers: [], _meta: { jetbrains: { air: { fork: { messageId: 'step-1' } } } }}]);
    });

    it('replays a truncated fork without requesting the later session history', async () => {
        const request = vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce({ sessionId: 'new' })
            .mockResolvedValueOnce({ stopReason: 'end_turn' });
        const source = { messageId: 'first', providerSession: { synchronizedThroughMessageId: 'later' } };
        const fork = provider.sessions.forkRequest(source);
        const input = { ...fork, rootPath: '/project', sourceConversationId: sessionId, contextInput: 'Selected text' };
        await expect(provider.sessions.forkSession({ request }, input)).resolves.toBe('new');
        expect(request.mock.calls[1][0]).toBe('session/new');
        expect(request.mock.calls[2][1].prompt[0].text).toContain('Selected text');
    });

    it('does not advertise compaction without an explicit confirmation signal', () => {
        const { requireAgentProviderCapability } = require('./providers/agent_provider_registry');
        expect(() => requireAgentProviderCapability('antigravity', 'compaction')).toThrow('compaction');
    });

    it.each([
        [false, sessionId, 0, true],
        [true, sessionId, 0, false],
        [false, sessionId, 1, false],
        [false, 'another', 0, false],
    ])('only retries a confirmed missing batch session before work (%s, %s, %s)', (started, id, turns, missing) => {
        const usageTracker = provider.conversation.createUsageTracker(sessionId);
        const decoder = provider.conversation.createBatchDecoder({ usageTracker });
        const result = { status: 'ERROR', conversation_id: id, error: `conversation "${id}" not found`, num_turns: turns };
        expect(decoder.decode({ event: 'result', result }, started).missingSession).toBe(missing);
        expect(decoder.finish()).toBeTruthy();
    });

    it('counts revised steps once on a fork with no baseline and preserves the cumulative result for resume', () => {
        const usageTracker = provider.conversation.createUsageTracker(sessionId);
        const decoder = provider.conversation.createBatchDecoder({ usageTracker });
        const usage = { input_tokens: 12, output_tokens: 3, thinking_tokens: 1, cache_read_tokens: 23, total_tokens: 15 };
        const step = { event: 'step_update', step_update: { step_index: 4, step_type: 'agent_response', usage } };
        decoder.decode(step);
        decoder.decode(step);
        const result = {
            conversation_id: sessionId, response: 'OK', status: 'SUCCESS',
            usage: { ...usage, input_tokens: 100, total_tokens: 103 },
        };
        const decoded = decoder.decode({ event: 'result', result });
        const expected = { cachedInputTokens: 23, inputTokens: 12, outputTokens: 2, reasoningTokens: 1, totalTokens: 38 };
        expect(decoded.usage).toEqual(expected);
        expect(usageTracker.usageBaseline.tokens.totalTokens).toBe(126);
    });

    it('subtracts the previous cumulative counters on batch resume and reports denials', () => {
        const first = provider.conversation.createUsageTracker(null);
        const usage = { input_tokens: 10, output_tokens: 6, cache_read_tokens: 2, thinking_tokens: 1, total_tokens: 16 };
        first.read(usage);
        const usageTracker = provider.conversation.createUsageTracker(sessionId, first.usageBaseline);
        const decoder = provider.conversation.createBatchDecoder({ usageTracker });
        const result = {
            conversation_id: sessionId, response: 'Done', status: 'SUCCESS', denied_actions: [{}],
            usage: { ...usage, input_tokens: 14, total_tokens: 20 },
        };
        const decoded = decoder.decode({ event: 'result', result });
        expect(decoded.usage.totalTokens).toBe(4);
        expect(decoded.transcriptEvents[0].content).toContain('denied');
        expect(decoder.decode({ event: 'result', result })).toBeNull();
    });
});

describe('Antigravity quotas', () => {
    it('does not publish an obsolete poll after stop', async () => {
        const response = Promise.withResolvers();
        const execute = vi.fn(() => response.promise);
        const onRuntimeEvent = vi.fn();
        const poller = provider.usage.createUsagePoller({ execute, onRuntimeEvent, now: () => 10 });
        poller.requestPoll({ executable: 'agy' });
        poller.requestPoll({ executable: 'agy' });
        const stopped = poller.stop();
        response.resolve({ stdout: '{}' });
        await stopped;
        expect(execute).toHaveBeenCalledOnce();
        expect(execute.mock.calls[0][1]).toEqual(['usage', '--json']);
        expect(onRuntimeEvent).not.toHaveBeenCalled();
    });

    it('records only accepted repeat observations and keeps counts separate from percentages', async () => {
        const recordAccountUsage = vi.fn();
        const runtime = new AntigravityRuntimeService();
        const services = { antigravityRuntimeService: runtime, usageMetricsService: { recordAccountUsage } };
        const reset = '2027-01-01T12:00:00Z';
        const buckets = [
            { id: 'gemini-5h', name: 'Session', window: '5h', remaining_fraction: 0.25, reset_time: reset },
            { id: 'weekly', name: 'Week', window: 'weekly', remaining_amount: 2 },
        ];
        const payload = { status: 'SUCCESS', command: { data: { groups: [{ name: 'Gemini', buckets }] } } };
        const { usage } = provider;
        await usage.publishRuntimeEvent(services, accountId, { observedAt: 1, payload }, false);
        expect(recordAccountUsage).not.toHaveBeenCalled();
        await usage.publishRuntimeEvent(services, accountId, { observedAt: 3, payload }, true);
        await usage.publishRuntimeEvent(services, accountId, { observedAt: 2, kind: 'unavailable' }, true);
        expect(recordAccountUsage).toHaveBeenCalledOnce();
        const snapshot = runtime.getSnapshot(accountId);
        expect(snapshot.windows[1]).toMatchObject({ remaining: 2, usedPercent: null });
        expect(usage.metricWindows(snapshot)[0].usedPercent).toBe(75);
        expect(usage.resetObservations(snapshot)).toEqual([
            { accountId, agent: 'antigravity', limitId: 'Gemini:gemini-5h', resetsAt: Date.parse(reset), windowId: '5h' },
        ]);
        await usage.publishRuntimeEvent(services, accountId, { observedAt: 4, kind: 'unavailable' }, true);
        expect(runtime.getSnapshot(accountId).available).toBe(false);
    });
});
