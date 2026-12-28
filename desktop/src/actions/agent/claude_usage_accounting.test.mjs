import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { parseAgentConversation } from '../../../../shared/agent_conversations.mjs';

const require = createRequire(import.meta.url);
const { attachRunProtocol } = require('./agent_run_state');
const { updateProviderSession } = require('./agent_conversation');
const { ClaudeUsageTracker } = require('./claude_usage_tracker');

function completeWrite(_message, callback) {
    callback();
}

function accountingHarness(mode, conversation = null, providerConversationId = null) {
    const onEvent = vi.fn();
    const onMalformedOutput = vi.fn();
    const writeLine = vi.fn(completeWrite);
    const run = {
        accountId: 'claude-initial',
        agent: 'claude',
        child: { stdin: { write: writeLine } },
        conversation: conversation ?? {entries: [], id: 'conversation-1', providerSessions: [], startedAt: '2026-10-04T00:00:00.000Z', status: 'running'},
        request: {},
        streaming: mode === 'streaming',
    };
    attachRunProtocol(run, {
        onRuntimeEvent: vi.fn(),
        onMalformedOutput,
        onProviderEvent: onEvent,
        onStreamingEvent: onEvent,
        onStreamingLine: vi.fn(),
        providerConversationId,
        rootPath: '/repo',
    });

    return { instance: run.streamingAdapter ?? run.parser, mode, onEvent, onMalformedOutput, run, writeLine };
}

async function deliver(harness, message) {
    if (harness.mode === 'one-shot') {
        harness.instance.push(`${JSON.stringify(message)}\n`);
        return;
    }
    await harness.instance.handleMessage(message);
    if (message.type !== 'result' || message.is_error || message.parent_tool_use_id) return;
    const request = harness.writeLine.mock.calls.map(([value]) => JSON.parse(value))
        .findLast(({ request }) => request?.subtype === 'get_context_usage');
    if (!request) return;
    await harness.instance.handleMessage({
        response: { request_id: request.request_id, response: { maxTokens: 100_000, totalTokens: 100 }, subtype: 'success' },
        type: 'control_response',
    });
}

function resultMessage(mainInputTokens, mainOutputTokens, costUsd, uuid) {
    return {
        modelUsage: {
            main: { cacheCreationInputTokens: 0, cacheReadInputTokens: 0, inputTokens: mainInputTokens, outputTokens: mainOutputTokens },
            child: { cacheCreationInputTokens: 0, cacheReadInputTokens: 0, inputTokens: 200, outputTokens: 30 },
        },
        session_id: 'session-1',
        total_cost_usd: costUsd,
        type: 'result',
        usage: { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, input_tokens: 100, output_tokens: 20 },
        uuid,
    };
}

function reportedUsages(harness) {
    return harness.onEvent.mock.calls.map(([event]) => event.usage).filter((usage) => !!usage);
}

/**
 * One-shot runs report an invalid usage reading as malformed output instead of throwing out of the
 * stdout handler. A streaming run logs it and still completes the turn without usage, so an
 * accounting failure cannot leave the turn running.
 */
async function expectRejectedUsage(harness, result) {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
        const reportedCount = reportedUsages(harness).length;
        await deliver(harness, result);
        if (harness.mode === 'one-shot') {
            expect(harness.onMalformedOutput).toHaveBeenCalledWith(JSON.stringify(result));
            expect(reportedUsages(harness)).toHaveLength(reportedCount);
            return;
        }

        expect(consoleError).toHaveBeenCalledWith('[agent:claude-usage]', expect.objectContaining({error: expect.stringContaining('Invalid provider token usage')}));
        expect(harness.onEvent.mock.calls.at(-1)[0]).toMatchObject({ error: null, type: 'turnCompleted', usage: null });
    } finally {
        consoleError.mockRestore();
    }
}

describe.each(['one-shot', 'streaming'])('Claude accounting through %s execution', (mode) => {
    it('includes subagent tokens even when main-agent result usage is complete', async () => {
        const harness = accountingHarness(mode);

        await deliver(harness, resultMessage(100, 20, 0.10, 'result-1'));

        expect(reportedUsages(harness)).toEqual([{
            cachedInputTokens: 0,
            costUsd: 0.10,
            inputTokens: 300,
            outputTokens: 50,
            reasoningTokens: 0,
            totalTokens: 350,
        }]);
    });

    it('emits only new tokens and spending from successive cumulative results', async () => {
        const harness = accountingHarness(mode);

        await deliver(harness, resultMessage(100, 20, 0.10, 'result-1'));
        await deliver(harness, resultMessage(200, 40, 0.25, 'result-2'));

        const usages = reportedUsages(harness);
        expect(usages.map(({ costUsd }) => costUsd)).toEqual([0.10, 0.15]);
        expect(usages.map(({ totalTokens }) => totalTokens)).toEqual([350, 120]);
        expect(usages.reduce((total, { costUsd }) => total + costUsd, 0)).toBe(0.25);
    });


    it('round trips the raw provider baseline and excludes restored spend on resume', async () => {
        const original = accountingHarness(mode);
        await deliver(original, resultMessage(100, 20, 0.10, 'result-1'));
        original.run.providerConversationId = 'session-1';
        updateProviderSession(original.run, 'assistant-1', '2026-10-04T00:00:01.000Z');
        const saved = parseAgentConversation(JSON.stringify(original.run.conversation), 'activity.json');
        const resumed = accountingHarness(mode, saved, 'session-1');

        await deliver(resumed, { session_id: 'session-1', subtype: 'init', type: 'system' });
        await deliver(resumed, resultMessage(200, 40, 0.25, 'result-2'));

        expect(reportedUsages(resumed)).toEqual([{
            cachedInputTokens: 0,
            costUsd: 0.15,
            inputTokens: 100,
            outputTokens: 20,
            reasoningTokens: 0,
            totalTokens: 120,
        }]);
        expect(saved.providerSessions[0].usageBaseline.costUsd).toBe(0.10);
        expect(saved.providerSessions[0].usageBaseline.tokens.totalTokens).toBe(350);
    });

    it('seeds an unmeasured resumed session without counting its historical subtree or cost again', async () => {
        const harness = accountingHarness(mode, null, 'session-1');

        await deliver(harness, resultMessage(100, 20, 0.10, 'result-1'));
        await deliver(harness, resultMessage(200, 40, 0.25, 'result-2'));

        const usages = reportedUsages(harness);
        expect(usages.map(({ totalTokens }) => totalTokens)).toEqual([120, 120]);
        expect(usages[0]).not.toHaveProperty('costUsd');
        expect(usages[1].costUsd).toBe(0.15);
    });

    it('counts new models and merges both cache buckets without adding thinking twice', async () => {
        const harness = accountingHarness(mode);
        await deliver(harness, resultMessage(100, 20, 0.10, 'result-1'));
        const second = resultMessage(200, 40, 0.25, 'result-2');
        second.modelUsage.additional = {
            cacheCreationInputTokens: 5,
            cacheReadInputTokens: 10,
            inputTokens: 30,
            outputTokens: 15,
            thinkingTokens: 10,
        };

        await deliver(harness, second);

        expect(reportedUsages(harness).at(-1)).toEqual({
            cachedInputTokens: 15,
            costUsd: 0.15,
            inputTokens: 130,
            outputTokens: 35,
            reasoningTokens: 0,
            totalTokens: 180,
        });
    });

    it('starts a new baseline after a conversation reset even when the previous counters were larger', async () => {
        const harness = accountingHarness(mode);
        await deliver(harness, resultMessage(100, 20, 0.10, 'result-1'));
        await deliver(harness, { new_conversation_id: 'session-2', session_id: 'session-1', type: 'conversation_reset' });
        const reset = { ...resultMessage(10, 2, 0.04, 'result-2'), session_id: 'session-2' };
        delete reset.modelUsage.child;
        await deliver(harness, reset);

        expect(reportedUsages(harness).at(-1)).toEqual({
            cachedInputTokens: 0,
            costUsd: 0.04,
            inputTokens: 10,
            outputTokens: 2,
            reasoningTokens: 0,
            totalTokens: 12,
        });
        expect(harness.run.usageTracker.conversationId).toBe('session-2');
    });

    it('does not reset the parent baseline when a child result has its own session id', async () => {
        const harness = accountingHarness(mode);
        await deliver(harness, resultMessage(100, 20, 0.10, 'result-1'));
        await deliver(harness, {...resultMessage(900, 90, 9, 'child-result'), parent_tool_use_id: 'child-1', session_id: 'child-session'});
        await deliver(harness, resultMessage(200, 40, 0.25, 'result-2'));

        expect(reportedUsages(harness).map(({ costUsd }) => costUsd)).toEqual([0.10, 0.15]);
        expect(reportedUsages(harness).map(({ totalTokens }) => totalTokens)).toEqual([350, 120]);
    });

    it('ignores repeated completion ids before emitting another turn boundary', async () => {
        const harness = accountingHarness(mode);
        const result = resultMessage(100, 20, 0.10, 'result-1');
        await deliver(harness, result);
        const eventCount = harness.onEvent.mock.calls.length;

        await deliver(harness, result);

        expect(harness.onEvent).toHaveBeenCalledTimes(eventCount);
        expect(reportedUsages(harness)).toHaveLength(1);
    });

    it('keeps the previous baseline when a crash reports zeroed counters', async () => {
        const harness = accountingHarness(mode);
        await deliver(harness, resultMessage(100, 20, 0.10, 'result-1'));
        await deliver(harness, {
            is_error: true, modelUsage: {}, session_id: 'session-1', subtype: 'error_during_execution',
            total_cost_usd: 0, type: 'result', uuid: 'crash',
        });
        await deliver(harness, resultMessage(200, 40, 0.25, 'result-2'));

        expect(reportedUsages(harness).map(({ totalTokens }) => totalTokens)).toEqual([350, 120]);
        expect(reportedUsages(harness).map(({ costUsd }) => costUsd)).toEqual([0.10, 0.15]);
    });

    it('retains per-turn token usage while differencing cumulative cost when model counters are absent', async () => {
        const harness = accountingHarness(mode);
        const first = resultMessage(100, 20, 0.10, 'result-1');
        const second = resultMessage(200, 40, 0.25, 'result-2');
        delete first.modelUsage;
        delete second.modelUsage;

        await deliver(harness, first);
        await deliver(harness, second);

        expect(reportedUsages(harness).map(({ totalTokens }) => totalTokens)).toEqual([120, 120]);
        expect(reportedUsages(harness).map(({ costUsd }) => costUsd)).toEqual([0.10, 0.15]);
    });

    it('rejects malformed whole-tree counters instead of falling back to main-agent counts', async () => {
        const harness = accountingHarness(mode);
        const result = resultMessage(100, 20, 0.10, 'result-1');
        result.modelUsage.child.cacheCreationInputTokens = -1;
        result.modelUsage.child.cacheReadInputTokens = 10;

        await expectRejectedUsage(harness, result);
    });

    it('rejects counter regression within a session without replacing its last valid baseline', async () => {
        const harness = accountingHarness(mode);
        await deliver(harness, resultMessage(100, 20, 0.10, 'result-1'));

        await expectRejectedUsage(harness, resultMessage(10, 2, 0.04, 'regressed'));

        expect(harness.run.usageTracker.usageBaseline.costUsd).toBe(0.10);
    });
});

describe('ClaudeUsageTracker fallback usage', () => {
    it('counts a turn completed without a result only once in the next cumulative result', () => {
        const tracker = new ClaudeUsageTracker();
        tracker.read(resultMessage(100, 20, 0.10, 'result-1'));
        const fallbackUsage = { cachedInputTokens: 0, inputTokens: 50, outputTokens: 10, reasoningTokens: 0, totalTokens: 60 };

        tracker.recordFallbackUsage(fallbackUsage);
        const nextUsage = tracker.read(resultMessage(200, 40, 0.25, 'result-3'));

        expect(nextUsage).toMatchObject({ costUsd: 0.15, inputTokens: 50, outputTokens: 10, totalTokens: 60 });
    });

    it('leaves an unmeasured resumed baseline untouched', () => {
        const tracker = new ClaudeUsageTracker('session-1');
        const fallbackUsage = { cachedInputTokens: 0, inputTokens: 50, outputTokens: 10, reasoningTokens: 0, totalTokens: 60 };

        tracker.recordFallbackUsage(fallbackUsage);

        expect(tracker.usageBaseline).toEqual({});
    });
});

describe('ClaudeUsageTracker after a resumed Claude process', () => {
    // Shapes from a logged Claude Code 2.1.346 resume: the new process restarts its cumulative
    // counters, so they are lower than the baseline the previous process persisted.
    const PERSISTED_BASELINE = {
        costUsd: 3.52,
        resultId: 'previous-result',
        tokens: { cachedInputTokens: 7_283_532, inputTokens: 106, outputTokens: 29_352, reasoningTokens: 0, totalTokens: 7_312_990 },
    };
    const OPUS_PROCESS_USAGE = {
        cacheCreationInputTokens: 66_460,
        cacheReadInputTokens: 3_412_776,
        costUSD: 1.70,
        inputTokens: 52,
        outputTokens: 24_519,
    };
    const PROCESS_MODEL_USAGE = { 'claude-opus-5-5': OPUS_PROCESS_USAGE };
    const PROCESS_USAGE = {
        cachedInputTokens: 3_479_236,
        inputTokens: 52,
        outputTokens: 24_519,
        reasoningTokens: 0,
        totalTokens: 3_503_807,
    };

    function resumedResult(extraFields = {}) {
        return {
            modelUsage: PROCESS_MODEL_USAGE,
            session_id: 'session-1',
            total_cost_usd: 1.70,
            type: 'result',
            uuid: 'resumed-result',
            ...extraFields,
        };
    }

    it('uses the per-result model usage Claude reports since its last result', () => {
        const tracker = new ClaudeUsageTracker('session-1', PERSISTED_BASELINE);

        const usage = tracker.read(resumedResult({ model_usage_since_last_result: PROCESS_MODEL_USAGE }));

        expect(usage).toEqual({ ...PROCESS_USAGE, costUsd: 1.70 });
        expect(tracker.usageBaseline).toEqual({ costUsd: 1.70, resultId: 'resumed-result', tokens: PROCESS_USAGE });
    });

    it('starts a new baseline when the first result of a resumed process is below the persisted one', () => {
        const tracker = new ClaudeUsageTracker('session-1', PERSISTED_BASELINE);

        const usage = tracker.read(resumedResult());

        expect(usage).toEqual({ ...PROCESS_USAGE, costUsd: 1.70 });
        expect(tracker.usageBaseline.tokens).toEqual(PROCESS_USAGE);
    });

    it('still rejects a counter regression after the first result of the process', () => {
        const tracker = new ClaudeUsageTracker('session-1', PERSISTED_BASELINE);
        tracker.read(resumedResult());

        expect(() => tracker.read(resultMessage(10, 2, 0.04, 'regressed'))).toThrow('Invalid provider token usage');
    });
});
