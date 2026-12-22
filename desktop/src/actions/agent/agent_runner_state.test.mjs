import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { AGENT_RESULT_MAX_LENGTH } from '../../../../shared/agent_conversations.mjs';

const require = createRequire(import.meta.url);
const { AGENT_FINISH_GRACE_MS, AgentRunnerService } = require('./agent_runner_service');
const { CodexRuntimeService } = require('./codex_runtime_service');
const { attachRunProtocol, createRun, createRunResult } = require('./agent_run_state');
const { ClaudeUsageTracker } = require('./claude_usage_tracker');
const { createAgentProviderProtocolParser } = require('./agent_provider_protocol');
const { createAgentStreamingAdapter } = require('./agent_streaming_adapter');
const { AgentStreamingEventPublisher } = require('./agent_streaming_event_publisher');
const { CLAUDE_TURN_END_GRACE_MS } = require('./agent_claude_streaming_adapter');

const WORK_ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const CLAUDE_ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';
const CLAUDE_AUTHENTICATION_FAILURE = 'Failed to authenticate: OAuth session expired and could not be refreshed';

function diagnosticStreamingEvent(content, providerItemId) {
    return {
        event: { content, label: 'Codex protocol diagnostic', providerItemId, status: 'completed', type: 'diagnostic' },
        type: 'event',
    };
}

/** A streaming run with the full field set, registered in a service whose checkpoints are no-ops. */
function streamingRunService() {
    const onEvent = vi.fn();
    const service = new AgentRunnerService({
        persistConversation: vi.fn(async () => undefined),
        persistConversationCheckpoint: vi.fn(async () => undefined),
    });
    const run = createRun({
        agent: 'codex',
        child: null,
        conversation: { entries: [], providerSessions: [], status: 'running' },
        environment: {},
        executable: '/tools/codex',
        id: 'run-1',
        nextSequence: 1,
        onComplete: null,
        onCompletionError: null,
        onEvent,
        reference: 'run.json',
        request: { agent: 'codex', command: ['codex'], prompt: 'run' },
        rootPath: 'C:/repo',
        startedAt: '2026-07-20T10:00:00.000Z',
        streaming: true,
    });
    service.processes.set(run.id, run);

    return { onEvent, run, service };
}

function acknowledgedTurnRun(service, agent) {
    const run = createRun({
        agent,
        child: { pid: 10 },
        conversation: {
            completedAt: null,
            entries: [{ content: 'Current request', id: 'user-1', kind: 'message', role: 'user', timestamp: 'now' }],
            id: 'conversation-1',
            providerSessions: [],
            status: 'running',
        },
        environment: {},
        executable: `/tools/${agent}`,
        id: 'run-1',
        nextSequence: 2,
        onComplete: vi.fn(),
        onCompletionError: vi.fn(),
        onEvent: vi.fn(),
        reference: 'activity.json#conversation=conversation-1',
        request: { agent, command: [agent], prompt: 'Current request' },
        rootPath: 'C:/repo',
        startedAt: '2026-11-06T12:00:00.000Z',
        streaming: true,
    });
    service.processes.set(run.id, run);
    service.runningConversationIds.add(run.conversation.id);

    return run;
}

function toolEvent(providerItemId) {
    return {
        event: {content: '', label: 'Command', providerItemId, status: 'inProgress', type: 'commandExecution'},
        type: 'event',
    };
}

function emittedStatuses(onEvent, type) {
    return onEvent.mock.calls.filter(([event]) => event.type === type).map(([event]) => event.status);
}

function closingRun(service, agent, accountId = undefined) {
    const conversation = {
        completedAt: null,
        entries: [{ content: 'Keep this request', id: 'user-1', kind: 'message', role: 'user', timestamp: 'now' }],
        id: 'conversation-1',
        providerSessions: [],
        status: 'running',
    };
    const run = createRun({
        accountId,
        agent,
        child: { pid: 10 },
        conversation,
        environment: {},
        executable: `/tools/${agent}`,
        id: 'run-1',
        nextSequence: 2,
        onComplete: vi.fn(),
        onCompletionError: vi.fn(),
        onEvent: vi.fn(),
        reference: 'activity.json#conversation=conversation-1',
        request: { agent, command: [agent], prompt: 'Keep this request' },
        rootPath: 'C:/repo',
        startedAt: '2026-11-09T10:00:00.000Z',
        streaming: false,
    });
    service.processes.set(run.id, run);
    service.runningConversationIds.add(run.conversation.id);

    return run;
}

function providerFailure(errorText) {
    return {
        assistantText: '',
        conversationId: null,
        errorText,
        missingSession: false,
        providerEvents: [],
        transcriptEvents: [],
        turnStarted: false,
        usage: null,
    };
}

describe('agent run result', () => {
    it('returns the account captured by live run state', () => {
        const request = { command: ['codex'], prompt: 'Run' };
        const run = {
            accountId: 'codex-initial', changedPaths: new Set(), conversation: { id: 'conversation-1' },
            id: 'run-1', missingSession: false, reference: 'activity.json', stderr: '', stdout: 'done', turnStarted: true,
        };

        expect(createRunResult(request, 0, run)).toMatchObject({ accountId: 'codex-initial', runId: 'run-1' });
    });
});

describe('Claude authentication failure', () => {
    it('fails a streaming Claude turn and confirms the account immediately', async () => {
        const { run, service } = streamingRunService();
        const agentAccountService = { loadStatus: vi.fn(async () => 'loginRequired') };
        service.agentAccountService = agentAccountService;
        service.terminateProcessTree = vi.fn(async () => true);
        run.accountId = CLAUDE_ACCOUNT_ID;
        run.agent = 'claude';
        run.child = { stdin: { end: vi.fn() } };

        await service.handleStreamingEvent(run.id, {
            error: CLAUDE_AUTHENTICATION_FAILURE,
            missingSession: false,
            type: 'turnCompleted',
            usage: null,
        });

        expect(run.conversation.status).toBe('failed');
        expect(agentAccountService.loadStatus).toHaveBeenCalledWith(CLAUDE_ACCOUNT_ID);
        expect(run.conversation.entries[0]).toMatchObject({
            accountId: CLAUDE_ACCOUNT_ID,
            agent: 'claude',
            content: 'Claude sign-in expired. Log in again, then rerun the action.',
            errorKind: 'authenticationRequired',
            output: CLAUDE_AUTHENTICATION_FAILURE,
            type: 'error',
        });
        expect(run.onEvent).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'waitingForInput' }));
    });

    it('confirms account status after failed close and persists a structured login error', async () => {
        const agentAccountService = { loadStatus: vi.fn(async () => 'loginRequired') };
        const persistConversation = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ agentAccountService, persistConversation });
        const run = closingRun(service, 'claude', CLAUDE_ACCOUNT_ID);

        service.handleProviderEvent(run.id, providerFailure(CLAUDE_AUTHENTICATION_FAILURE));
        await service.handleClose(run.id, 1);

        expect(agentAccountService.loadStatus).toHaveBeenCalledOnce();
        expect(agentAccountService.loadStatus).toHaveBeenCalledWith(CLAUDE_ACCOUNT_ID);
        expect(run.conversation.entries).toEqual([
            expect.objectContaining({ content: 'Keep this request', id: 'user-1', role: 'user' }),
            expect.objectContaining({
                accountId: CLAUDE_ACCOUNT_ID,
                agent: 'claude',
                content: 'Claude sign-in expired. Log in again, then rerun the action.',
                errorKind: 'authenticationRequired',
                output: CLAUDE_AUTHENTICATION_FAILURE,
                status: 'failed',
                type: 'error',
            }),
        ]);
        expect(persistConversation).toHaveBeenCalledWith(expect.objectContaining({
            conversation: expect.objectContaining({
                entries: run.conversation.entries,
                status: 'failed',
            }),
        }));
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({
            entryIndex: 1,
            event: expect.objectContaining({ errorKind: 'authenticationRequired' }),
            type: 'agentEvent',
        }));
    });

    it('uses the initial Claude account when the run has no explicit account id', async () => {
        const agentAccountService = { loadStatus: vi.fn(async () => 'loginRequired') };
        const service = new AgentRunnerService({ agentAccountService, persistConversation: vi.fn(async () => undefined) });
        const run = closingRun(service, 'claude');

        service.handleProviderEvent(run.id, providerFailure(CLAUDE_AUTHENTICATION_FAILURE));
        await service.handleClose(run.id, 1);

        expect(agentAccountService.loadStatus).toHaveBeenCalledWith('claude-initial');
        expect(run.conversation.entries[1]).toMatchObject({ accountId: 'claude-initial' });
    });

    it.each(['codex', 'generic'])('does not check %s failures for Claude authentication', async (agent) => {
        const agentAccountService = { loadStatus: vi.fn(async () => 'loginRequired') };
        const service = new AgentRunnerService({ agentAccountService, persistConversation: vi.fn(async () => undefined) });
        const run = closingRun(service, agent);

        service.handleProviderEvent(run.id, providerFailure(CLAUDE_AUTHENTICATION_FAILURE));
        await service.handleClose(run.id, 1);

        expect(agentAccountService.loadStatus).not.toHaveBeenCalled();
        expect(run.conversation.entries[1]).toMatchObject({ content: CLAUDE_AUTHENTICATION_FAILURE, type: 'error' });
        expect(run.conversation.entries[1]).not.toHaveProperty('errorKind');
    });

    it('retains non-authentication Claude failures without checking account status', async () => {
        const agentAccountService = { loadStatus: vi.fn(async () => 'loginRequired') };
        const service = new AgentRunnerService({ agentAccountService, persistConversation: vi.fn(async () => undefined) });
        const run = closingRun(service, 'claude', CLAUDE_ACCOUNT_ID);

        service.handleProviderEvent(run.id, providerFailure('Claude provider failed: quota exhausted'));
        await service.handleClose(run.id, 1);

        expect(agentAccountService.loadStatus).not.toHaveBeenCalled();
        expect(run.conversation.entries[1]).toMatchObject({ content: 'Claude provider failed: quota exhausted', type: 'error' });
    });

    it('retains provider failure when account status does not confirm expired authentication', async () => {
        const agentAccountService = { loadStatus: vi.fn(async () => 'available') };
        const service = new AgentRunnerService({ agentAccountService, persistConversation: vi.fn(async () => undefined) });
        const run = closingRun(service, 'claude', CLAUDE_ACCOUNT_ID);

        service.handleProviderEvent(run.id, providerFailure(CLAUDE_AUTHENTICATION_FAILURE));
        await service.handleClose(run.id, 1);

        expect(run.conversation.entries[1]).toMatchObject({ content: CLAUDE_AUTHENTICATION_FAILURE, type: 'error' });
        expect(run.conversation.entries[1]).not.toHaveProperty('errorKind');
    });

    it('logs status-check failure and retains provider failure', async () => {
        const statusError = new Error('Status unavailable');
        const agentAccountService = { loadStatus: vi.fn(async () => { throw statusError; }) };
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const service = new AgentRunnerService({ agentAccountService, persistConversation: vi.fn(async () => undefined) });
        const run = closingRun(service, 'claude', CLAUDE_ACCOUNT_ID);

        service.handleProviderEvent(run.id, providerFailure(CLAUDE_AUTHENTICATION_FAILURE));
        await service.handleClose(run.id, 1);

        expect(consoleError).toHaveBeenCalledWith('[agent:claude-auth-status]', run.id, statusError);
        expect(run.conversation.entries[1]).toMatchObject({ content: CLAUDE_AUTHENTICATION_FAILURE, type: 'error' });
        consoleError.mockRestore();
    });
});

describe('attachRunProtocol', () => {
    it('restores the Claude usage baseline from the provider session of the run account', () => {
        const initialBaseline = { costUsd: 0.10, resultId: 'result-initial' };
        const accountBaseline = { costUsd: 0.20, resultId: 'result-account' };
        const session = { agent: 'claude', createdAt: 'before', lastUsedAt: 'before', synchronizedThroughMessageId: 'message-1' };
        const run = createRun({
            accountId: 'account-2',
            agent: 'claude',
            child: null,
            conversation: {
                entries: [],
                providerSessions: [
                    { ...session, conversationId: 'session-1', usageBaseline: initialBaseline },
                    { ...session, accountId: 'account-2', conversationId: 'session-2', usageBaseline: accountBaseline },
                ],
                status: 'running',
            },
            environment: {},
            executable: '/tools/claude',
            id: 'run-1',
            nextSequence: 1,
            onComplete: null,
            onCompletionError: null,
            onEvent: null,
            reference: 'run.json',
            request: { agent: 'claude', command: ['claude'], prompt: 'run' },
            rootPath: 'C:/repo',
            startedAt: '2026-07-20T10:00:00.000Z',
            streaming: false,
        });

        attachRunProtocol(run, { providerConversationId: 'session-2', rootPath: 'C:/repo' });

        expect(run.claudeUsageTracker.usageBaseline).toEqual(accountBaseline);
    });
});

describe('AgentRunnerService published run status', () => {
    it.each(['cancelled', 'failed'])('discards buffered provider events when a run is %s', async (outcome) => {
        vi.useFakeTimers();
        try {
            const { onEvent, run, service } = streamingRunService();
            service.terminateProcessTree = vi.fn(async () => true);
            run.streamingEventPublisher = new AgentStreamingEventPublisher(
                (event) => service.handleStreamingEvent(run.id, event),
            );
            await run.streamingEventPublisher.publish(toolEvent('buffered-tool'));

            if (outcome === 'cancelled') await service.stop(run.id);
            else await service.failStreamingRun(run, new Error('Provider failed'));
            await vi.runAllTimersAsync();

            expect(run.conversation.entries.some(({ providerItemId }) => providerItemId === 'buffered-tool')).toBe(false);
            expect(onEvent.mock.calls.some(([event]) => event.event?.providerItemId === 'buffered-tool')).toBe(false);
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it('flushes pending provider content before closing a successful streaming run', async () => {
        vi.useFakeTimers();
        try {
            const service = new AgentRunnerService({
                persistConversation: vi.fn(async () => undefined),
                persistConversationCheckpoint: vi.fn(async () => undefined),
            });
            const run = acknowledgedTurnRun(service, 'codex');
            run.finishing = true;
            run.streamingEventPublisher = new AgentStreamingEventPublisher(
                (event) => service.handleStreamingEvent(run.id, event),
            );
            await run.streamingEventPublisher.publish(toolEvent('final-tool'));

            await service.handleClose(run.id, 0);

            const emitted = run.onEvent.mock.calls.map(([event]) => event);
            expect(emitted.findIndex(({ event }) => event?.providerItemId === 'final-tool')).toBeLessThan(
                emitted.findIndex(({ type }) => type === 'closed'),
            );
            expect(run.conversation.entries).toContainEqual(expect.objectContaining({ providerItemId: 'final-tool' }));
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it.each([
        ['sendMessage', 'userMessage'],
        ['answerQuestion', 'questionAnswered'],
        ['dismissQuestions', 'questionDismissed'],
    ])('publishes %s before provider events while its checkpoint is pending', async (operation, entryEventType) => {
        const { onEvent, run, service } = streamingRunService();
        const checkpoint = Promise.withResolvers();
        service.persistConversationCheckpoint.mockImplementation(async () => checkpoint.promise);
        run.conversation.status = 'waitingForInput';
        run.pendingQuestionRequestId = operation === 'sendMessage' ? null : 7;
        run.pendingQuestions = operation === 'sendMessage' ? [] : [{ id: 'confirm', isSecret: false }];
        run.waitingForQuestion = operation !== 'sendMessage';
        run.streamingAdapter = {
            answerQuestion: vi.fn(async () => undefined),
            dismissQuestion: vi.fn(async () => undefined),
            sendMessage: vi.fn(async () => undefined),
        };
        const argumentsByOperation = {
            answerQuestion: [run.id, 7, { confirm: 'Yes' }],
            dismissQuestions: [run.id, 7],
            sendMessage: [run.id, 'Queued prompt', 'queued-1'],
        };
        const interaction = service[operation](...argumentsByOperation[operation]);
        try {
            await vi.waitFor(() => expect(service.persistConversationCheckpoint).toHaveBeenCalledOnce());
            await service.handleStreamingEvent(run.id, toolEvent('tool-1'));
            const events = onEvent.mock.calls.map(([event]) => event);
            expect(events.map(({ type }) => type)).toEqual([entryEventType, 'state', 'agentEvent']);
            const entry = events[0].userMessage ?? events[0].event;
            const entryIndex = run.conversation.entries.findIndex(({ id }) => id === entry.id);
            expect(events[2].entryIndex).toBe(entryIndex + 1);
            expect(run.conversation.entries[events[2].entryIndex]).toEqual(events[2].event);
        } finally {
            checkpoint.resolve();
            await interaction;
        }
    });

    it('logs internal handler failures and continues processing later provider messages', async () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            const { service, run, onEvent } = streamingRunService();
            service.terminateProcessTree = vi.fn();
            run.streamingAdapter = {
                handleMessage: vi.fn(async (message) => {
                    await service.handleStreamingEvent(run.id, message);
                }),
            };
            service.persistConversationCheckpoint.mockRejectedValueOnce(new Error('Internal persistence bug'));
            service.handleStreamingLine(run.id, JSON.stringify({ type: 'question', requestId: 7, questions: [] }));
            service.handleStreamingLine(run.id, '{invalid json');
            service.handleStreamingLine(run.id, JSON.stringify(toolEvent('tool-after-error')));
            await run.protocolHandling;

            expect(consoleError).toHaveBeenCalledTimes(2);
            expect(service.terminateProcessTree).not.toHaveBeenCalled();
            expect(run.streamingFailure).toBeNull();
            expect(run.conversation.status).toBe('waitingForInput');
            expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'agentEvent' }));
            expect(onEvent.mock.calls.some(([event]) => event.type === 'error')).toBe(false);
        } finally {
            consoleError.mockRestore();
        }
    });

    it('keeps the session available after a failed provider turn', async () => {
        const { service, run } = streamingRunService();
        service.terminateProcessTree = vi.fn();

        await service.handleStreamingEvent(run.id, { type: 'turnCompleted', error: 'Turn failed' });

        expect(run.conversation.status).toBe('waitingForInput');
        expect(run.streamingFailure).toBeNull();
        expect(service.terminateProcessTree).not.toHaveBeenCalled();
    });

    it('publishes the explicit provider turn completion after processing it', async () => {
        const { onEvent, run, service } = streamingRunService();

        await service.handleStreamingEvent(run.id, { type: 'turnCompleted' });

        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({
            error: null,
            type: 'turnCompleted',
        }));
    });

    it('preserves a pending question when a provider turn completion arrives', async () => {
        const { run, service } = streamingRunService();
        const questions = [{ id: 'confirm', question: 'Proceed?' }];
        await service.handleStreamingEvent(run.id, { questions, requestId: 7, type: 'question' });

        await service.handleStreamingEvent(run.id, { type: 'turnCompleted' });

        expect(run.turnActive).toBe(true);
        expect(run.waitingForQuestion).toBe(true);
        expect(run.pendingQuestionRequestId).toBe(7);
        expect(run.pendingQuestions).toEqual(questions);
        expect(service.hasPendingInteraction(run.id)).toBe(true);
        expect(run.conversation.status).toBe('waitingForInput');
    });

    it('reports whether a live agent conversation is waiting for input', () => {
        const { run, service } = streamingRunService();

        expect(service.isWaitingForInput(run.id)).toBe(false);
        run.conversation.status = 'waitingForInput';
        expect(service.isWaitingForInput(run.id)).toBe(true);
        expect(service.isWaitingForInput('missing')).toBe(false);
    });

    it('terminates a session whose process I/O has failed', () => {
        const { service, run } = streamingRunService();
        service.terminateProcessTree = vi.fn();
        run.child = { stdin: { end: vi.fn() } };

        service.handleError(run.id, new Error('Broken pipe'));

        expect(run.conversation.status).toBe('failed');
        expect(service.terminateProcessTree).toHaveBeenCalledWith(run.child);
    });

    it('cancels historical tools after a host restart but preserves tools owned by a live run', () => {
        const { service } = streamingRunService();
        const conversation = { id: 'conversation-1', entries: [{ kind: 'event', type: 'commandExecution', status: 'running', content: 'output' }] };

        expect(service.resolveHistoricalConversation(conversation).entries[0].status).toBe('cancelled');
        service.runningConversationIds.add(conversation.id);
        expect(service.resolveHistoricalConversation(conversation)).toBe(conversation);
    });

    it('persists cancelled unfinished tools when a stopped process closes', async () => {
        const { run, service, onEvent } = streamingRunService();
        run.cancelled = true;
        run.child = { pid: 10 };
        run.conversation.entries = [{ kind: 'event', type: 'commandExecution', status: 'inProgress', content: 'output' }];

        await service.handleClose(run.id, 1);

        expect(service.persistConversation.mock.calls[0][0].conversation.entries[0]).toMatchObject({ content: 'output', status: 'cancelled' });
        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'closed', conversation: expect.objectContaining({ entries: [expect.objectContaining({ status: 'cancelled' })] }) }));
    });

    it.each([true, false])('saves the Claude baseline together with accounted usage (streaming: %s)', async (streaming) => {
        const { run, service } = streamingRunService();
        service.usagePollService = { requestRunPoll: vi.fn() };
        run.agent = 'claude';
        run.child = { pid: 10 };
        run.streaming = streaming;
        run.providerConversationId = 'session-1';
        run.conversation.id = 'conversation-1';
        run.conversation.entries = [{ content: 'Done', id: 'assistant-1', kind: 'message', role: 'assistant', timestamp: 'now' }];
        run.claudeUsageTracker = new ClaudeUsageTracker();
        const usage = run.claudeUsageTracker.read({
            modelUsage: { main: { cacheCreationInputTokens: 0, cacheReadInputTokens: 0, inputTokens: 300, outputTokens: 50 } },
            session_id: 'session-1', total_cost_usd: 0.10, type: 'result', uuid: 'result-1',
        });
        if (streaming) {
            await service.handleStreamingEvent(run.id, { error: null, type: 'turnCompleted', usage });
        } else {
            run.turnUsage = usage;
            await service.handleClose(run.id, 0);
        }
        const saved = service.persistConversation.mock.calls[0][0].conversation;

        expect(saved.usage).toMatchObject({ costUsd: 0.10, totalTokens: 350 });
        expect(saved.providerSessions[0].usageBaseline).toEqual({
            costUsd: 0.10,
            resultId: 'result-1',
            tokens: { cachedInputTokens: 0, inputTokens: 300, outputTokens: 50, reasoningTokens: 0, totalTokens: 350 },
        });
    });

    it('keeps waitingForInput on tool, usage and output events while a question is pending', async () => {
        const { onEvent, run, service } = streamingRunService();

        await service.handleStreamingEvent('run-1', {questions: [{ id: 'confirm', question: 'Proceed?' }], requestId: 7, type: 'question'});
        await service.handleStreamingEvent('run-1', toolEvent('command-1'));
        await service.handleStreamingEvent('run-1', {
            type: 'usage',
            usage: { cachedInputTokens: 1, inputTokens: 2, outputTokens: 3, reasoningTokens: 4, totalTokens: 10 },
        });
        await service.handleStreamingEvent('run-1', { itemId: 'item-1', type: 'assistantStarted' });
        await service.handleStreamingEvent('run-1', { content: 'chunk', itemId: 'item-1', type: 'assistant' });

        expect(run.conversation.status).toBe('waitingForInput');
        expect(service.hasPendingInteraction('run-1')).toBe(true);
        expect(emittedStatuses(onEvent, 'agentEvent')).toEqual(['waitingForInput', 'waitingForInput']);
        expect(emittedStatuses(onEvent, 'usage')).toEqual(['waitingForInput']);
        expect(emittedStatuses(onEvent, 'output')).toEqual(['waitingForInput', 'waitingForInput']);
    });

    it('keeps waitingForInput on tool, usage and output events while an approval is pending', async () => {
        const { onEvent, run, service } = streamingRunService();
        const approval = {
            command: 'npm test', itemId: 'command-1', kind: 'commandExecution', requestId: 41,
            threadId: 'thread-1', turnId: 'turn-1',
        };

        await service.handleStreamingEvent('run-1', { approval, type: 'approval' });
        await service.handleStreamingEvent('run-1', toolEvent('command-2'));
        await service.handleStreamingEvent('run-1', {
            type: 'usage',
            usage: { cachedInputTokens: 1, inputTokens: 2, outputTokens: 3, reasoningTokens: 4, totalTokens: 10 },
        });
        await service.handleStreamingEvent('run-1', { itemId: 'item-1', type: 'assistantStarted' });
        await service.handleStreamingEvent('run-1', { content: 'chunk', itemId: 'item-1', type: 'assistant' });

        expect(run.conversation.status).toBe('waitingForInput');
        expect(emittedStatuses(onEvent, 'agentEvent')).toEqual(['waitingForInput']);
        expect(emittedStatuses(onEvent, 'usage')).toEqual(['waitingForInput']);
        expect(emittedStatuses(onEvent, 'output')).toEqual(['waitingForInput', 'waitingForInput']);
    });

    it('returns to running once the last pending interaction resolves', async () => {
        const { onEvent, run, service } = streamingRunService();
        const approval = (requestId) => ({
            command: 'npm test', itemId: `command-${requestId}`, kind: 'commandExecution', requestId,
            threadId: 'thread-1', turnId: 'turn-1',
        });

        await service.handleStreamingEvent('run-1', { approval: approval(41), type: 'approval' });
        await service.handleStreamingEvent('run-1', { approval: approval(42), type: 'approval' });
        await service.handleStreamingEvent('run-1', { requestId: 41, type: 'approvalResolved' });

        expect(run.conversation.status).toBe('waitingForInput');
        expect(emittedStatuses(onEvent, 'approvalResolved')).toEqual(['waitingForInput']);

        await service.handleStreamingEvent('run-1', { requestId: 42, type: 'approvalResolved' });

        expect(run.conversation.status).toBe('running');
        expect(emittedStatuses(onEvent, 'approvalResolved')).toEqual(['waitingForInput', 'running']);
        expect(emittedStatuses(onEvent, 'state'))
            .toEqual(['waitingForInput', 'waitingForInput', 'waitingForInput', 'running']);
        expect(service.hasPendingInteraction('run-1')).toBe(false);

        await service.handleStreamingEvent('run-1', toolEvent('command-3'));

        expect(emittedStatuses(onEvent, 'agentEvent')).toEqual(['running']);
    });

    it('stays waitingForInput when an approval resolves while a question is still unanswered', async () => {
        const { onEvent, run, service } = streamingRunService();
        const approval = {
            command: 'npm test', itemId: 'command-1', kind: 'commandExecution', requestId: 41,
            threadId: 'thread-1', turnId: 'turn-1',
        };

        await service.handleStreamingEvent('run-1', {questions: [{ id: 'confirm', question: 'Proceed?' }], requestId: 7, type: 'question'});
        await service.handleStreamingEvent('run-1', { approval, type: 'approval' });
        await service.handleStreamingEvent('run-1', { requestId: 41, type: 'approvalResolved' });

        expect(run.conversation.status).toBe('waitingForInput');
        expect(service.hasPendingInteraction('run-1')).toBe(true);
        expect(emittedStatuses(onEvent, 'approvalResolved')).toEqual(['waitingForInput']);
    });

    it('reports no pending interaction for a run that is no longer active', () => {
        const { service } = streamingRunService();

        expect(service.hasPendingInteraction('run-2')).toBe(false);
    });
});

describe('AgentRunnerService state handling', () => {
    it('counts running agents from process start until process close', async () => {
        const child = new EventEmitter();
        child.pid = 42;
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        const service = new AgentRunnerService({
            executableResolver: { find: vi.fn(async () => '/tools/agent') },
            persistConversation: vi.fn(async () => undefined),
            persistConversationCheckpoint: vi.fn(async () => undefined),
            spawn: vi.fn(() => child),
        });
        const project = { rootPath: resolve(import.meta.dirname, '../../../..') };
        const request = { agent: 'generic', command: ['fake-agent'], projectFolder: 'design', prompt: 'Start work' };

        expect(service.getRunningAgentCount()).toBe(0);
        await service.start(project, request, vi.fn(), vi.fn(), vi.fn());
        expect(service.getRunningAgentCount()).toBe(1);

        child.emit('close', 0);
        await vi.waitFor(() => expect(service.getRunningAgentCount()).toBe(0));
    });

    it.each(['codex', 'claude'])('persists acknowledged %s session before a cancelled terminal conversation', async (agent) => {
        const checkpoint = Promise.withResolvers();
        const persistConversationCheckpoint = vi.fn(() => checkpoint.promise);
        const persistConversation = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ persistConversation, persistConversationCheckpoint });
        const run = acknowledgedTurnRun(service, agent);

        await service.handleStreamingEvent(run.id, { conversationId: `${agent}-session`, type: 'sessionStarted' });
        const turnStarting = service.handleStreamingEvent(run.id, {
            ...(agent === 'codex' ? { turnId: 'turn-1' } : {}),
            type: 'turnStarted',
        });
        run.protocolHandling = turnStarting;
        run.cancelled = true;
        const closing = service.handleClose(run.id, 1);
        await Promise.resolve();

        expect(persistConversation).not.toHaveBeenCalled();
        checkpoint.resolve();
        await turnStarting;
        await closing;

        expect(persistConversationCheckpoint).toHaveBeenCalledWith(expect.objectContaining({
            conversation: expect.objectContaining({
                providerSessions: [expect.objectContaining({
                    agent,
                    conversationId: `${agent}-session`,
                    synchronizedThroughMessageId: 'user-1',
                })],
                entries: expect.arrayContaining([
                    expect.objectContaining({
                        id: 'user-1',
                        ...(agent === 'codex' ? { providerTurnId: 'turn-1' } : {}),
                    }),
                ]),
            }),
        }));
        expect(persistConversation).toHaveBeenCalledWith(expect.objectContaining({
            conversation: expect.objectContaining({
                providerSessions: [expect.objectContaining({
                    agent,
                    conversationId: `${agent}-session`,
                    synchronizedThroughMessageId: 'user-1',
                })],
                status: 'cancelled',
            }),
        }));
    });

    it.each(['codex', 'claude'])('does not persist %s session before provider turn acknowledgement', async (agent) => {
        const persistConversationCheckpoint = vi.fn(async () => undefined);
        const persistConversation = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ persistConversation, persistConversationCheckpoint });
        const run = acknowledgedTurnRun(service, agent);

        await service.handleStreamingEvent(run.id, { conversationId: `${agent}-session`, type: 'sessionStarted' });
        run.cancelled = true;
        await service.handleClose(run.id, 1);

        expect(persistConversationCheckpoint).not.toHaveBeenCalled();
        expect(persistConversation).toHaveBeenCalledWith(expect.objectContaining({conversation: expect.objectContaining({ providerSessions: [], status: 'cancelled' })}));
    });

    it('stores and publishes a streaming Codex plan update', async () => {
        const { onEvent, run, service } = streamingRunService();
        const adapter = createAgentStreamingAdapter(
            'codex',
            vi.fn(),
            (event) => service.handleStreamingEvent(run.id, event),
            run.rootPath,
        );
        adapter.threadId = 'thread-root';

        await adapter.handleMessage({
            method: 'turn/plan/updated',
            params: {
                plan: [{ status: 'inProgress', step: 'Implement task list' }],
                threadId: 'thread-root',
                turnId: 'turn-1',
            },
        });

        expect(run.conversation.taskList).toMatchObject({ tasks: [{ id: '0', status: 'inProgress', subject: 'Implement task list' }] });
        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({
            status: 'running',
            taskList: run.conversation.taskList,
            type: 'taskList',
        }));
    });

    it('stores and publishes a one-shot Codex todo list update', () => {
        const { onEvent, run, service } = streamingRunService();
        const parser = createAgentProviderProtocolParser(
            'codex',
            (event) => service.handleProviderEvent(run.id, event),
            vi.fn(),
            run.rootPath,
        );

        parser.push(`${JSON.stringify({
            item: {
                id: 'todo-1',
                items: [{ completed: false, text: 'Inspect task path' }],
                type: 'todo_list',
            },
            type: 'item.updated',
        })}\n`);
        parser.finish();

        expect(run.conversation.taskList).toMatchObject({ tasks: [{ id: '0', status: 'pending', subject: 'Inspect task path' }] });
        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({
            status: 'running',
            taskList: run.conversation.taskList,
            type: 'taskList',
        }));
    });

    it('replaces a running codex exec command and persists turn usage once at close', async () => {
        const { onEvent, run, service } = streamingRunService();
        run.streaming = false;
        run.child = { pid: 10 };
        run.conversation.id = 'conversation-1';
        run.conversation.entries.push({ content: 'Run', id: 'user-1', kind: 'message', role: 'user', timestamp: 'now' });
        const recordTokenUsage = vi.fn(async () => true);
        service.usageMetricsService = { recordTokenUsage };
        const parser = createAgentProviderProtocolParser('codex', (event) => service.handleProviderEvent(run.id, event), vi.fn(), 'C:/repo');
        const command = { command: 'rg term app', id: 'item_3', type: 'command_execution' };

        parser.push(`${JSON.stringify({ item: { ...command, status: 'in_progress' }, type: 'item.started' })}\n`);

        expect(run.conversation.entries.at(-1)).toMatchObject({providerItemId: 'item_3', status: 'inProgress', type: 'commandExecution'});
        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'agentEvent' }));

        parser.push(`${JSON.stringify({item: {...command, aggregated_output: 'match', exit_code: 0, status: 'completed'}, type: 'item.completed'})}\n`);
        parser.push('{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":20,"output_tokens":30,"reasoning_output_tokens":10}}\n');
        parser.finish();

        expect(run.conversation.entries.at(-1)).toMatchObject({content: 'match', exitCode: 0, providerItemId: 'item_3', status: 'completed', type: 'commandExecution'});
        expect(run.conversation.entries).toHaveLength(2);
        expect(run.changedPaths.size).toBe(0);
        const expectedUsage = {cachedInputTokens: 20, inputTokens: 80, outputTokens: 20, reasoningTokens: 10, totalTokens: 130};
        expect(run.turnUsage).toMatchObject(expectedUsage);
        await service.handleClose(run.id, 0);

        expect(run.conversation.usage).toMatchObject(run.turnUsage);
        expect(recordTokenUsage).toHaveBeenCalledOnce();
        expect(recordTokenUsage).toHaveBeenCalledWith('codex', 'codex-initial', run.turnUsage, expect.any(Number));
        const closedConversation = expect.objectContaining({ usage: run.turnUsage });
        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({conversation: closedConversation, persisted: true, type: 'closed'}));
    });

    it('reconciles and persists one-shot canonical provider file events', () => {
        const service = new AgentRunnerService();
        const run = {
            agent: 'claude',
            changedPaths: new Set(),
            conversation: { entries: [] },
            id: 'run-1',
            missingSession: false,
            nextSequence: 1,
            onEvent: vi.fn(),
            providerEventEntryIndexes: new Map(),
            providerConversationId: null,
            reportedProviderErrors: new Set(),
            secretValues: new Set(),
            stdout: '',
            turnStarted: false,
            turnUsage: null,
        };
        service.processes.set(run.id, run);
        const providerEvent = {
            assistantText: '',
            conversationId: null,
            errorText: '',
            missingSession: false,
            providerEvents: [
                {
                    content: 'design/card.md',
                    label: 'Edit',
                    paths: ['design/card.md'],
                    providerItemId: 'edit-1',
                    status: 'inProgress',
                    type: 'fileChange',
                },
                {
                    content: 'design/card.md',
                    deletions: 2,
                    insertions: 3,
                    label: 'Edit',
                    paths: ['design/card.md'],
                    providerItemId: 'edit-1',
                    status: 'completed',
                    type: 'fileChange',
                },
            ],
            transcriptEvents: [],
            turnStarted: true,
            usage: null,
        };

        service.handleProviderEvent(run.id, providerEvent);

        expect(run.conversation.entries).toEqual([expect.objectContaining({
            deletions: 2,
            insertions: 3,
            providerItemId: 'edit-1',
            sequence: 1,
            status: 'completed',
            type: 'fileChange',
        })]);
        expect(run.onEvent).toHaveBeenCalledTimes(2);
        expect([...run.changedPaths]).toEqual(['design/card.md']);
    });

    it('does not accumulate incomplete or failed provider file events', () => {
        const service = new AgentRunnerService();
        const run = {
            agent: 'claude', changedPaths: new Set(), conversation: { entries: [] }, id: 'run-1',
            missingSession: false, nextSequence: 1, onEvent: vi.fn(), providerEventEntryIndexes: new Map(),
            providerConversationId: null, reportedProviderErrors: new Set(), secretValues: new Set(), stdout: '',
            turnStarted: false, turnUsage: null,
        };
        service.processes.set(run.id, run);
        const providerEvent = {
            assistantText: '', conversationId: null, errorText: '', missingSession: false,
            providerEvents: [
                { content: 'started.md', paths: ['started.md'], providerItemId: 'started', status: 'inProgress', type: 'fileChange' },
                { content: 'failed.md', paths: ['failed.md'], providerItemId: 'failed', status: 'failed', type: 'fileChange' },
            ],
            transcriptEvents: [], turnStarted: true, usage: null,
        };

        service.handleProviderEvent(run.id, providerEvent);

        expect([...run.changedPaths]).toEqual([]);
    });

    it('persists a new conversation before spawning its process and publishing started', async () => {
        const initialCheckpoint = Promise.withResolvers();
        const child = new EventEmitter();
        child.pid = 42;
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        const persistConversationCheckpoint = vi.fn(async () => initialCheckpoint.promise);
        const persistConversation = vi.fn(async () => undefined);
        const spawn = vi.fn(() => child);
        const onEvent = vi.fn();
        const onConversationSaved = vi.fn();
        const service = new AgentRunnerService({
            executableResolver: { find: vi.fn(async () => '/tools/fake-agent') },
            persistConversation,
            persistConversationCheckpoint,
            spawn,
        });
        const project = { rootPath: resolve(import.meta.dirname, '../../../..') };
        const request = { command: ['fake-agent'], projectFolder: 'design', prompt: 'Start work', submissionId: 'message-1' };

        const start = service.start(project, request, onEvent, vi.fn(), vi.fn(), onConversationSaved);
        await vi.waitFor(() => expect(persistConversationCheckpoint).toHaveBeenCalledOnce());

        expect(onConversationSaved).not.toHaveBeenCalled();
        expect(spawn).not.toHaveBeenCalled();
        expect(onEvent).not.toHaveBeenCalled();

        initialCheckpoint.resolve();
        const result = await start;

        expect(onConversationSaved).toHaveBeenCalledOnce();
        expect(onConversationSaved.mock.invocationCallOrder[0]).toBeLessThan(spawn.mock.invocationCallOrder[0]);
        expect(persistConversationCheckpoint.mock.invocationCallOrder[0]).toBeLessThan(spawn.mock.invocationCallOrder[0]);
        expect(spawn.mock.invocationCallOrder[0]).toBeLessThan(onEvent.mock.invocationCallOrder[0]);
        expect(persistConversationCheckpoint).toHaveBeenCalledWith(expect.objectContaining({
            conversation: expect.objectContaining({
                entries: [expect.objectContaining({ content: 'Start work', id: 'message-1', role: 'user' })],
                id: result.conversation.id,
                status: 'running',
            }),
            request: expect.objectContaining({ activityProject: project, projectFolder: 'design' }),
        }));
        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'started' }));
        expect(onEvent.mock.calls[0][0].conversation.entries).toEqual([]);
        expect(onEvent.mock.calls[1][0]).toEqual(expect.objectContaining({
            type: 'userMessage',
            userMessage: expect.objectContaining({ content: 'Start work', id: 'message-1' }),
        }));

        child.emit('close', 0);
        await vi.waitFor(() => expect(persistConversation).toHaveBeenCalledOnce());
    });

    it('does not spawn or publish started when initial card persistence fails', async () => {
        const failure = new Error('Card identity mismatch');
        const persistConversationCheckpoint = vi.fn(async () => { throw failure; });
        const spawn = vi.fn();
        const onEvent = vi.fn();
        const service = new AgentRunnerService({
            executableResolver: { find: vi.fn(async () => '/tools/fake-agent') },
            persistConversationCheckpoint,
            spawn,
        });
        const project = { rootPath: resolve(import.meta.dirname, '../../../..') };
        const request = {
            activityOrigin: { cardInternalId: 'card-1', kind: 'card' },
            cardPath: 'design/F-1.md',
            command: ['fake-agent'],
            projectFolder: 'design',
            prompt: 'Start work',
        };

        await expect(service.start(project, request, onEvent, vi.fn(), vi.fn())).rejects.toBe(failure);

        expect(spawn).not.toHaveBeenCalled();
        expect(onEvent).not.toHaveBeenCalled();
    });

    it('passes the original prompt to one-shot Codex input without task instructions', async () => {
        const child = new EventEmitter();
        child.pid = 43;
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        const persistConversation = vi.fn(async () => undefined);
        const persistConversationCheckpoint = vi.fn(async () => undefined);
        const spawn = vi.fn(() => child);
        const onEvent = vi.fn();
        const service = new AgentRunnerService({
            executableResolver: { find: vi.fn(async () => '/tools/codex') },
            persistConversation,
            persistConversationCheckpoint,
            spawn,
        });
        const project = { rootPath: resolve(import.meta.dirname, '../../../..') };
        const request = {
            agent: 'codex',
            agentTaskTrackingEnabled: true,
            command: ['codex', 'exec', '--json'],
            projectFolder: 'design',
            prompt: 'Start work',
        };

        await service.start(project, request, onEvent, vi.fn(), vi.fn());

        expect(spawn).toHaveBeenCalledWith('/tools/codex', [
            'exec',
            '--json',
            'Start work',
        ], expect.any(Object));
        expect(persistConversationCheckpoint).toHaveBeenCalledWith(expect.objectContaining({ conversation: expect.objectContaining({ entries: [expect.objectContaining({ content: 'Start work', role: 'user' })] }) }));
        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({
            conversation: expect.objectContaining({ entries: [] }),
            type: 'started',
        }));
        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({
            type: 'userMessage',
            userMessage: expect.objectContaining({ content: 'Start work' }),
        }));

        child.emit('close', 0);
        await vi.waitFor(() => expect(persistConversation).toHaveBeenCalledOnce());
    });

    it('captures a resolved directory account and uses its environment for the process', async () => {
        const child = new EventEmitter();
        child.pid = 44;
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        const account = {
            agent: 'codex', configDirectory: 'C:/accounts/work', id: '11111111-1111-4111-8111-111111111111',
            kind: 'directory', name: 'Work',
        };
        const fileSystem = {
            access: vi.fn(async () => undefined),
            stat: vi.fn(async () => ({ isDirectory: () => true })),
        };
        const spawn = vi.fn(() => child);
        const service = new AgentRunnerService({
            environment: { CODEX_HOME: 'C:/old', Path: 'C:/tools' },
            executableResolver: { find: vi.fn(async () => '/tools/codex') },
            fileSystem,
            persistConversationCheckpoint: vi.fn(async () => undefined),
            spawn,
        });
        const project = { rootPath: resolve(import.meta.dirname, '../../../..') };

        const request = { account, agent: 'codex', command: ['codex', 'exec'], projectFolder: 'design', prompt: 'Start work' };
        const started = await service.start(project, request, vi.fn(), vi.fn(), vi.fn());

        const run = service.processes.get(started.runId);
        expect(run.accountId).toBe(account.id);
        expect(run.environment).toMatchObject({ CODEX_HOME: resolve(account.configDirectory), Path: 'C:/tools' });
        expect(spawn).toHaveBeenCalledWith('/tools/codex', ['exec', 'Start work'], expect.objectContaining({ env: run.environment }));
    });

    it('rejects an unavailable account directory before persistence or process start', async () => {
        const persistConversationCheckpoint = vi.fn(async () => undefined);
        const spawn = vi.fn();
        const service = new AgentRunnerService({
            fileSystem: { stat: vi.fn(async () => { throw new Error('missing'); }) },
            persistConversationCheckpoint,
            spawn,
        });
        const project = { rootPath: resolve(import.meta.dirname, '../../../..') };
        const account = {
            agent: 'codex', configDirectory: 'C:/accounts/missing', id: '11111111-1111-4111-8111-111111111111',
            kind: 'directory', name: 'Missing',
        };

        const request = { account, agent: 'codex', command: ['codex'], projectFolder: 'design', prompt: 'Start work' };
        await expect(service.start(project, request, vi.fn(), vi.fn(), vi.fn()))
            .rejects.toThrow('Agent account directory is unavailable: C:/accounts/missing');
        expect(persistConversationCheckpoint).not.toHaveBeenCalled();
        expect(spawn).not.toHaveBeenCalled();
    });

    it('does not require an installed agent when the service is constructed', () => {
        const find = vi.fn();

        expect(() => new AgentRunnerService({
            usagePollService: { requestRunPoll: vi.fn() },
            executableResolver: { find },
        })).not.toThrow();
        expect(find).not.toHaveBeenCalled();
    });

    it('saves the conversation before rejecting an unresolved executable', async () => {
        const usagePollService = { requestRunPoll: vi.fn() };
        const persistConversationCheckpoint = vi.fn(async () => undefined);
        const spawn = vi.fn();
        const service = new AgentRunnerService({
            usagePollService,
            executableResolver: { find: vi.fn(async () => null) },
            persistConversationCheckpoint,
            spawn,
        });
        const project = { rootPath: resolve(import.meta.dirname, '../../../..') };
        const request = { agent: 'claude', command: ['missing-claude'], projectFolder: 'design', prompt: 'Start work' };

        await expect(service.start(project, request, vi.fn(), vi.fn(), vi.fn()))
            .rejects.toThrow('Executable not found for claude: missing-claude');
        expect(persistConversationCheckpoint).toHaveBeenCalledOnce();
        expect(usagePollService.requestRunPoll).not.toHaveBeenCalled();
        expect(spawn).not.toHaveBeenCalled();
    });

    it('persists timer transitions before publishing pause and resume states', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:10.000Z'));
        try {
            const persistConversationCheckpoint = vi.fn(async () => undefined);
            const service = new AgentRunnerService({ persistConversationCheckpoint });
            const run = {
                conversation: {
                    entries: [],
                    providerSessions: [],
                    status: 'running',
                    timer: { elapsedMs: 0, runningStartedAt: '2026-01-01T00:00:00.000Z' },
                },
                id: 'run-1',
                interactionWrites: Promise.resolve(),
                nextSequence: 1,
                onEvent: vi.fn(),
                pendingApprovals: new Map(),
                pendingQuestions: [],
                persistence: Promise.resolve(),
                secretValues: new Set(),
                streaming: true,
                streamingAdapter: { answerQuestion: vi.fn(async () => undefined) },
                waitingForQuestion: false,
            };
            service.processes.set('run-1', run);
            const pausedTimer = { elapsedMs: 10_000, runningStartedAt: null };
            const pausedCheckpoint = expect.objectContaining({ conversation: expect.objectContaining({ timer: pausedTimer }) });

            await service.handleStreamingEvent('run-1', {questions: [{ id: 'choice', isSecret: false }], requestId: 7, type: 'question'});
            expect(run.conversation.timer).toEqual(pausedTimer);
            expect(persistConversationCheckpoint).toHaveBeenLastCalledWith(pausedCheckpoint);
            const pauseStateCallIndex = run.onEvent.mock.calls.findIndex(([event]) => event.type === 'state');
            expect(persistConversationCheckpoint.mock.invocationCallOrder[0])
                .toBeLessThan(run.onEvent.mock.invocationCallOrder[pauseStateCallIndex]);

            vi.setSystemTime(new Date('2026-01-01T00:00:20.000Z'));
            await service.answerQuestion('run-1', 7, { choice: 'continue' });

            expect(run.conversation.timer).toEqual({
                elapsedMs: 10_000,
                runningStartedAt: '2026-01-01T00:00:20.000Z',
            });
            expect(persistConversationCheckpoint).toHaveBeenLastCalledWith(expect.objectContaining({conversation: expect.objectContaining({timer: { elapsedMs: 10_000, runningStartedAt: '2026-01-01T00:00:20.000Z' }})}));
        } finally {
            vi.useRealTimers();
        }
    });

    it('reports one diagnosed Codex cache error and suppresses repeats', async () => {
        const diagnoseCodexCacheError = vi.fn(async () => ({
            cacheVersion: '0.146.0',
            message: 'Codex versions differ. Update Codex.',
            runningVersion: '0.144.6',
            updateRequired: true,
        }));
        const codexRuntimeService = { publishUpdateRequired: vi.fn() };
        const service = new AgentRunnerService({ codexRuntimeService, diagnoseCodexCacheError });
        const run = {
            agent: 'codex',
            child: {},
            codexCacheErrorReported: false,
            conversation: { entries: [] },
            environment: { Path: 'C:\\tools' },
            executable: 'codex.cmd',
            id: 'run-1',
            nextSequence: 1,
            onEvent: vi.fn(),
            secretValues: new Set(),
            stderr: '',
            stderrBuffer: '',
            stderrHandling: Promise.resolve(),
        };
        service.processes.set('run-1', run);

        service.handleOutput('run-1', 'stderr', Buffer.from('failed to load models cache: broken\n'));
        service.handleOutput('run-1', 'stderr', Buffer.from('failed to renew cache TTL: broken\n'));
        await run.stderrHandling;

        expect(diagnoseCodexCacheError).toHaveBeenCalledOnce();
        expect(diagnoseCodexCacheError).toHaveBeenCalledWith(
            'failed to load models cache: broken',
            'codex.cmd',
            { Path: 'C:\\tools' },
        );
        expect(run.stderr).toBe('Codex versions differ. Update Codex.\n');
        expect(run.conversation.entries).toHaveLength(1);
        expect(run.onEvent).toHaveBeenCalledOnce();
        expect(codexRuntimeService.publishUpdateRequired).toHaveBeenCalledWith('0.144.6', '0.146.0');
    });

    it('keeps matching or unknown cache versions local to the action', async () => {
        const diagnoseCodexCacheError = vi.fn(async () => ({
            cacheVersion: null,
            message: 'Codex cache failed without confirmed mismatch.',
            runningVersion: '0.146.0',
            updateRequired: false,
        }));
        const codexRuntimeService = { publishUpdateRequired: vi.fn() };
        const service = new AgentRunnerService({ codexRuntimeService, diagnoseCodexCacheError });
        const run = {
            agent: 'codex',
            codexCacheErrorReported: false,
            conversation: { entries: [] },
            environment: {},
            executable: 'codex.cmd',
            id: 'run-1',
            nextSequence: 1,
            onEvent: vi.fn(),
            secretValues: new Set(),
            stderr: '',
            stderrBuffer: '',
            stderrHandling: Promise.resolve(),
        };
        service.processes.set('run-1', run);

        service.handleOutput('run-1', 'stderr', Buffer.from('failed to load models cache: broken\n'));
        await run.stderrHandling;

        expect(run.stderr).toContain('without confirmed mismatch');
        expect(codexRuntimeService.publishUpdateRequired).not.toHaveBeenCalled();
    });

    it('checkpoints the complete transcript when a turn starts waiting for input', async () => {
        const persistConversationCheckpoint = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ persistConversationCheckpoint });
        const run = {
            agent: 'codex',
            conversation: {
                contextWindowUsage: { capacityTokens: 100, usedTokens: 20 },
                entries: [{ content: 'Done', id: 'assistant-1', kind: 'message', role: 'assistant', timestamp: 'now' }],
                providerSessions: [],
                status: 'running',
            },
            currentAssistantMessageId: 'assistant-1',
            finishing: false,
            id: 'run-1',
            missingSession: false,
            nextSequence: 2,
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            persistence: Promise.resolve(),
            providerConversationId: 'provider-1',
            request: {},
            streaming: true,
            turnActive: true,
            turnIndex: 1,
            waitingForQuestion: false,
        };
        service.processes.set('run-1', run);

        await service.handleStreamingEvent('run-1', { type: 'turnCompleted' });

        expect(persistConversationCheckpoint).toHaveBeenCalledWith(expect.objectContaining({
            conversation: expect.objectContaining({
                entries: [expect.objectContaining({ content: 'Done', kind: 'message' })],
                providerSessions: [expect.objectContaining({
                    agent: 'codex',
                    conversationId: 'provider-1',
                    synchronizedThroughMessageId: 'assistant-1',
                })],
                status: 'waitingForInput',
            }),
        }));
    });

    it('replaces live turn usage and commits the latest snapshot once at turn completion', async () => {
        const persistConversationCheckpoint = vi.fn(async () => undefined);
        const usageMetricsService = { recordTokenUsage: vi.fn(async () => true) };
        const service = new AgentRunnerService({ persistConversationCheckpoint, usageMetricsService });
        const onEvent = vi.fn();
        const persistedUsage = {
            cachedInputTokens: 1,
            inputTokens: 4,
            outputTokens: 3,
            reasoningTokens: 2,
            totalTokens: 10,
        };
        const firstSnapshot = {
            cachedInputTokens: 0,
            inputTokens: 3,
            outputTokens: 2,
            reasoningTokens: 0,
            totalTokens: 5,
        };
        const latestSnapshot = { ...firstSnapshot, inputTokens: 5, totalTokens: 7 };
        const run = {
            agent: 'codex',
            conversation: {
                entries: [{ content: 'Done', id: 'assistant-1', kind: 'message', role: 'assistant', timestamp: 'now' }],
                providerSessions: [],
                status: 'running',
                usage: persistedUsage,
            },
            currentAssistantMessageId: 'assistant-1',
            finishing: false,
            id: 'run-1',
            liveTurnUsage: null,
            missingSession: false,
            nextSequence: 2,
            onEvent,
            pendingApprovals: new Map(),
            persistence: Promise.resolve(),
            providerConversationId: 'provider-1',
            request: {},
            streaming: true,
            turnActive: true,
            turnIndex: 1,
            waitingForQuestion: false,
        };
        service.processes.set('run-1', run);

        const firstContextWindowUsage = { capacityTokens: 100_000, usedTokens: 5_000 };
        const latestContextWindowUsage = { capacityTokens: 258_400, usedTokens: 42_000 };
        await service.handleStreamingEvent('run-1', {
            contextWindowUsage: firstContextWindowUsage,
            type: 'usage',
            usage: firstSnapshot,
        });
        await service.handleStreamingEvent('run-1', {
            contextWindowUsage: latestContextWindowUsage,
            type: 'usage',
            usage: latestSnapshot,
        });

        expect(run.conversation.usage).toEqual(persistedUsage);
        // Context usage is not turn usage: each sample lands on the conversation right away.
        expect(run.conversation.contextWindowUsage).toEqual(latestContextWindowUsage);
        expect(onEvent).toHaveBeenNthCalledWith(1, expect.objectContaining({
            contextWindowUsage: firstContextWindowUsage,
            type: 'usage',
            usage: expect.objectContaining({ totalTokens: 15 }),
        }));
        expect(onEvent).toHaveBeenNthCalledWith(2, expect.objectContaining({
            contextWindowUsage: latestContextWindowUsage,
            type: 'usage',
            usage: expect.objectContaining({ totalTokens: 17 }),
        }));

        await service.handleStreamingEvent('run-1', {
            contextWindowUsage: latestContextWindowUsage,
            type: 'turnCompleted',
            usage: latestSnapshot,
        });

        expect(run.conversation.usage).toEqual(expect.objectContaining({ totalTokens: 17 }));
        expect(run.conversation.contextWindowUsage).toEqual(latestContextWindowUsage);
        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({
            contextWindowUsage: latestContextWindowUsage,
            type: 'usage',
            usage: expect.objectContaining({ totalTokens: 17 }),
        }));
        const expectedConversation = expect.objectContaining({
            contextWindowUsage: latestContextWindowUsage,
            usage: expect.objectContaining({ totalTokens: 17 }),
        });
        expect(persistConversationCheckpoint).toHaveBeenCalledWith(expect.objectContaining({ conversation: expectedConversation }));
        expect(usageMetricsService.recordTokenUsage).toHaveBeenCalledWith(
            'codex',
            'codex-initial',
            latestSnapshot,
            expect.any(Number),
        );
    });

    it('does not persist an unconfirmed live snapshot when the streaming turn fails', async () => {
        const service = new AgentRunnerService({ terminateProcessTree: vi.fn(async () => true) });
        const persistedUsage = {
            cachedInputTokens: 0,
            inputTokens: 10,
            outputTokens: 0,
            reasoningTokens: 0,
            totalTokens: 10,
        };
        const run = {
            child: { stdin: { end: vi.fn() } },
            conversation: { entries: [], status: 'running', usage: persistedUsage },
            id: 'run-1',
            liveTurnUsage: null,
            nextSequence: 1,
            onEvent: vi.fn(),
            secretValues: new Set(),
            stderr: '',
            streamingFailure: null,
            termination: null,
            waitingForQuestion: false,
        };
        service.processes.set('run-1', run);

        await service.handleStreamingEvent('run-1', {
            contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 },
            type: 'usage',
            usage: { cachedInputTokens: 0, inputTokens: 5, outputTokens: 0, reasoningTokens: 0, totalTokens: 5 },
        });
        service.failStreamingRun(run, new Error('Turn failed'));

        expect(run.conversation.usage).toBe(persistedUsage);
        expect(run.liveTurnUsage).toEqual(expect.objectContaining({ totalTokens: 5 }));
    });

    it('applies a mid-turn context window sample to the conversation without committing its usage', async () => {
        const service = new AgentRunnerService();
        const persistedUsage = {
            cachedInputTokens: 0,
            inputTokens: 10,
            outputTokens: 0,
            reasoningTokens: 0,
            totalTokens: 10,
        };
        const run = {
            conversation: { entries: [], status: 'running', usage: persistedUsage },
            id: 'run-1',
            liveTurnUsage: null,
            nextSequence: 1,
            onEvent: vi.fn(),
            secretValues: new Set(),
            waitingForQuestion: false,
        };
        service.processes.set('run-1', run);

        await service.handleStreamingEvent('run-1', {
            contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 },
            type: 'usage',
            usage: { cachedInputTokens: 0, inputTokens: 5, outputTokens: 0, reasoningTokens: 0, totalTokens: 5 },
        });

        // The popup reads the ring from the run conversation, so a mid-turn sample must land there.
        expect(run.conversation.contextWindowUsage).toEqual({ capacityTokens: 258_400, usedTokens: 42_000 });
        // The turn's tokens stay provisional until the turn completes.
        expect(run.conversation.usage).toBe(persistedUsage);
        expect(run.liveTurnUsage).toEqual(expect.objectContaining({ totalTokens: 5 }));
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({
            contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 },
            type: 'usage',
            usage: expect.objectContaining({ totalTokens: 15 }),
        }));

        await service.handleStreamingEvent('run-1', { contextWindowUsage: null, type: 'usage', usage: null });

        expect(run.conversation).not.toHaveProperty('contextWindowUsage');
    });

    it('keeps streaming process stderr out of canonical conversation entries', () => {
        const service = new AgentRunnerService();
        const run = {
            conversation: { entries: [] },
            id: 'run-1',
            onEvent: vi.fn(),
            secretValues: new Set(),
            stderr: '',
            streaming: true,
        };
        service.processes.set('run-1', run);

        service.recordOutput('run-1', 'stderr', 'Codex internal runtime output\n');

        expect(run.stderr).toBe('Codex internal runtime output\n');
        expect(run.conversation.entries).toEqual([]);
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    });

    it('publishes one-shot assistant output with its canonical entry identity', () => {
        const service = new AgentRunnerService();
        const run = {
            agent: 'claude',
            conversation: { entries: [] },
            id: 'run-1',
            nextSequence: 1,
            onEvent: vi.fn(),
            secretValues: new Set(),
            stdout: '',
            streaming: false,
            turnIndex: 1,
        };
        service.processes.set('run-1', run);

        service.recordOutput('run-1', 'stdout', 'answer');

        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({
            content: 'answer',
            entryIndex: 0,
            messageId: 'run-1-assistant',
            sequence: 1,
            type: 'output',
        }));
    });

    it('waits for close processing after terminating every run', async () => {
        const { promise: closed, resolve: resolveClosed } = Promise.withResolvers();
        const service = new AgentRunnerService({ terminateProcessTree: vi.fn(async () => undefined) });
        service.processes.set('run-1', {
            cancelled: false,
            child: {},
            closed,
            conversation: { status: 'running' },
            termination: null,
        });
        let completed = false;

        const stopping = service.stopAll().then(() => {
            completed = true;
        });
        await Promise.resolve();
        expect(completed).toBe(false);
        resolveClosed();
        await stopping;
        expect(completed).toBe(true);
    });

    it('terminates cancellation through the owned child handle', async () => {
        const terminateProcessTree = vi.fn(async () => true);
        const service = new AgentRunnerService({ terminateProcessTree });
        const child = {};
        service.processes.set('run-1', {
            cancelled: false,
            child,
            conversation: { status: 'running' },
            termination: null,
        });

        await service.stop('run-1');

        expect(terminateProcessTree).toHaveBeenCalledWith(child);
    });

    it('does not scan for descendants after a process closes normally', async () => {
        const persistConversation = vi.fn(async () => undefined);
        const terminateProcessTree = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ persistConversation, terminateProcessTree });
        const run = {
            agent: 'codex',
            cancelled: false,
            changedPaths: new Set(),
            child: { pid: 10 },
            conversation: {
                completedAt: null,
                entries: [{ content: 'Done', id: 'assistant-1', kind: 'message', role: 'assistant', timestamp: 'now' }],
                id: 'conversation-1',
                providerSessions: [],
                status: 'waitingForInput',
            },
            currentAssistantMessageId: null,
            finishing: false,
            id: 'run-1',
            missingSession: false,
            onComplete: vi.fn(),
            onEvent: vi.fn(),
            persistence: Promise.resolve(),
            protocolHandling: Promise.resolve(),
            request: {},
            startedAt: '2026-07-30T10:00:00.000Z',
            stderr: '',
            stderrBuffer: '',
            stdout: '',
            streaming: true,
            streamingFailure: null,
            suspended: true,
            termination: null,
            turnUsage: null,
        };
        service.processes.set('run-1', run);
        service.runningConversationIds.add('conversation-1');

        await service.handleClose('run-1', 1);

        expect(persistConversation).toHaveBeenCalledWith(expect.objectContaining({
            conversation: expect.objectContaining({
                completedAt: null,
                entries: [expect.objectContaining({ content: 'Done', kind: 'message' })],
                status: 'waitingForInput',
            }),
            stderr: '',
        }));
        expect(terminateProcessTree).not.toHaveBeenCalled();
    });

    it('publishes the terminal conversation when terminal persistence fails', async () => {
        const persistenceError = new Error('Token summary could not be written');
        const persistConversation = vi.fn(async () => {
            throw persistenceError;
        });
        const service = new AgentRunnerService({ persistConversation });
        const run = {
            agent: 'codex',
            cancelled: true,
            changedPaths: new Set(),
            child: { pid: 10 },
            conversation: {
                completedAt: null,
                entries: [{ content: 'Stopped', id: 'assistant-1', kind: 'message', role: 'assistant', timestamp: 'now' }],
                id: 'conversation-1',
                providerSessions: [],
                status: 'running',
            },
            currentAssistantMessageId: null,
            finishing: false,
            id: 'run-1',
            missingSession: false,
            onComplete: vi.fn(),
            onCompletionError: vi.fn(),
            onEvent: vi.fn(),
            persistence: Promise.resolve(),
            protocolHandling: Promise.resolve(),
            request: {},
            startedAt: '2026-07-30T10:00:00.000Z',
            stderr: '',
            stderrBuffer: '',
            stderrHandling: Promise.resolve(),
            stdout: '',
            streaming: false,
            streamingFailure: null,
            suspended: false,
            termination: Promise.resolve(),
            turnUsage: null,
        };
        service.processes.set('run-1', run);
        service.runningConversationIds.add('conversation-1');

        await service.handleClose('run-1', 1);

        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({
            conversation: expect.objectContaining({ completedAt: expect.any(String), status: 'cancelled' }),
            persisted: false,
            type: 'closed',
        }));
        expect(persistConversation).toHaveBeenCalledTimes(3);
        expect(run.onCompletionError).toHaveBeenCalledWith(persistenceError);
        expect(run.onComplete).not.toHaveBeenCalled();
        expect(service.processes.has('run-1')).toBe(false);
    });

    it('retries a failing terminal write and completes once one attempt succeeds', async () => {
        const persistConversation = vi.fn()
            .mockRejectedValueOnce(new Error('Activity file is locked'))
            .mockResolvedValueOnce(undefined);
        const service = new AgentRunnerService({ persistConversation });
        const run = {
            agent: 'codex',
            cancelled: false,
            changedPaths: new Set(),
            child: { pid: 10 },
            conversation: {
                completedAt: null,
                entries: [{ content: 'Done', id: 'assistant-1', kind: 'message', role: 'assistant', timestamp: 'now' }],
                id: 'conversation-1',
                providerSessions: [],
                status: 'running',
            },
            currentAssistantMessageId: null,
            finishing: false,
            id: 'run-1',
            missingSession: false,
            onComplete: vi.fn(),
            onCompletionError: vi.fn(),
            onEvent: vi.fn(),
            persistence: Promise.resolve(),
            protocolHandling: Promise.resolve(),
            request: {},
            startedAt: '2026-07-30T10:00:00.000Z',
            stderr: '',
            stderrBuffer: '',
            stderrHandling: Promise.resolve(),
            stdout: '',
            streaming: false,
            streamingFailure: null,
            suspended: false,
            termination: Promise.resolve(),
            turnUsage: null,
        };
        service.processes.set('run-1', run);
        service.runningConversationIds.add('conversation-1');

        await service.handleClose('run-1', 0);

        expect(persistConversation).toHaveBeenCalledTimes(2);
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({
            conversation: expect.objectContaining({ status: 'completed' }),
            persisted: true,
            type: 'closed',
        }));
        expect(run.onCompletionError).not.toHaveBeenCalled();
        expect(run.onComplete).toHaveBeenCalledWith(0, run);
    });

    it('records one-shot Claude usage only after successful process completion', async () => {
        const usagePollService = { requestRunPoll: vi.fn() };
        const persistConversation = vi.fn(async () => undefined);
        const usageMetricsService = { recordTokenUsage: vi.fn(async () => true) };
        const service = new AgentRunnerService({ persistConversation, usageMetricsService, usagePollService });
        const turnUsage = {
            cachedInputTokens: 2,
            inputTokens: 5,
            outputTokens: 3,
            reasoningTokens: 0,
            totalTokens: 10,
        };
        const run = {
            agent: 'claude',
            cancelled: false,
            changedPaths: new Set(),
            child: { pid: 10 },
            conversation: {
                completedAt: null,
                entries: [{ content: 'Done', id: 'assistant-1', kind: 'message', role: 'assistant', timestamp: 'now' }],
                id: 'conversation-1',
                providerSessions: [],
                status: 'running',
            },
            currentAssistantMessageId: null,
            environment: { PATH: '/bin' },
            executable: '/tools/claude',
            finishing: false,
            id: 'run-1',
            missingSession: false,
            onComplete: vi.fn(),
            onEvent: vi.fn(),
            persistence: Promise.resolve(),
            protocolHandling: Promise.resolve(),
            request: {},
            rootPath: '/project',
            startedAt: '2026-07-30T10:00:00.000Z',
            stderr: '',
            stderrBuffer: '',
            stderrHandling: Promise.resolve(),
            stdout: '',
            streaming: false,
            streamingFailure: null,
            suspended: false,
            termination: null,
            turnUsage,
        };
        service.processes.set('run-1', run);
        service.runningConversationIds.add('conversation-1');

        await service.handleClose('run-1', 0);

        expect(usageMetricsService.recordTokenUsage).toHaveBeenCalledWith(
            'claude',
            'claude-initial',
            turnUsage,
            expect.any(Number),
        );
        expect(run.onComplete).toHaveBeenCalledWith(0, run);
    });

    it('persists the failed continuation when the provider turn never starts', async () => {
        const persistConversation = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ persistConversation });
        const sourceConversation = {
            entries: [{ content: 'Earlier answer', id: 'assistant-1', kind: 'message', role: 'assistant', timestamp: 'earlier' }],
            id: 'conversation-1',
            providerSessions: [],
            status: 'completed',
        };
        const run = {
            agent: 'codex',
            cancelled: false,
            changedPaths: new Set(),
            child: { pid: 10 },
            conversation: {
                ...sourceConversation,
                entries: [
                    ...sourceConversation.entries,
                    { content: 'Unsent request', id: 'user-2', kind: 'message', role: 'user', timestamp: 'now' },
                ],
                status: 'running',
            },
            currentAssistantMessageId: null,
            finishing: false,
            id: 'run-1',
            missingSession: false,
            onComplete: vi.fn(),
            onEvent: vi.fn(),
            persistence: Promise.resolve(),
            protocolHandling: Promise.resolve(),
            request: { conversation: sourceConversation },
            startedAt: '2026-07-30T10:00:00.000Z',
            stderr: 'provider startup failed',
            stderrBuffer: '',
            stdout: '',
            streaming: true,
            streamingFailure: new Error('provider startup failed'),
            suspended: false,
            termination: null,
            turnStarted: false,
            turnUsage: null,
        };
        service.processes.set('run-1', run);
        service.runningConversationIds.add('conversation-1');

        await service.handleClose('run-1', 1);

        expect(persistConversation).toHaveBeenCalledWith(
            expect.objectContaining({ conversation: expect.objectContaining({ id: 'conversation-1', status: 'failed' }) }),
        );
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({
            conversation: expect.objectContaining({ status: 'failed' }),
            persisted: true,
            type: 'closed',
        }));
        expect(run.onComplete).toHaveBeenCalledWith(1, run);
    });

    it('persists earlier transcript and concrete failure after provider turn starts', async () => {
        const persistConversation = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ persistConversation });
        const sourceConversation = {
            entries: [{ content: 'Earlier answer', id: 'assistant-1', kind: 'message', role: 'assistant', timestamp: 'earlier' }],
            id: 'conversation-1',
            providerSessions: [],
            status: 'completed',
        };
        const run = {
            agent: 'claude',
            cancelled: false,
            changedPaths: new Set(),
            child: { pid: 10 },
            conversation: {
                ...sourceConversation,
                entries: [
                    ...sourceConversation.entries,
                    { content: 'Sent request', id: 'user-2', kind: 'message', role: 'user', timestamp: 'now' },
                    { content: 'Claude provider failed: quota exhausted', id: 'error-3', kind: 'event', timestamp: 'now', type: 'error' },
                ],
                status: 'running',
            },
            currentAssistantMessageId: null,
            finishing: false,
            id: 'run-1',
            missingSession: false,
            onComplete: vi.fn(),
            onEvent: vi.fn(),
            persistence: Promise.resolve(),
            protocolHandling: Promise.resolve(),
            request: { conversation: sourceConversation },
            startedAt: '2026-07-30T10:00:00.000Z',
            stderr: 'Claude provider failed: quota exhausted',
            stderrBuffer: '',
            stdout: '',
            streaming: true,
            streamingFailure: new Error('Claude provider failed: quota exhausted'),
            suspended: false,
            termination: null,
            turnStarted: true,
            turnUsage: null,
        };
        service.processes.set('run-1', run);
        service.runningConversationIds.add('conversation-1');

        await service.handleClose('run-1', 1);

        expect(persistConversation).toHaveBeenCalledWith(expect.objectContaining({
            conversation: expect.objectContaining({
                entries: [
                    expect.objectContaining({ id: 'assistant-1' }),
                    expect.objectContaining({ content: 'Sent request', id: 'user-2' }),
                    expect.objectContaining({ content: 'Claude provider failed: quota exhausted', type: 'error' }),
                ],
                id: 'conversation-1',
                status: 'failed',
            }),
        }));
    });

    it('forces termination when graceful Finish exceeds its deadline', async () => {
        const setTimeout = vi.fn(() => 7);
        const terminateProcessTree = vi.fn(async () => true);
        const service = new AgentRunnerService({ setTimeout, terminateProcessTree });
        const child = { pid: 10, stdin: { end: vi.fn() } };
        service.processes.set('run-1', {
            child,
            finishTimeout: null,
            finishing: false,
            id: 'run-1',
            streaming: true,
            termination: null,
            turnActive: false,
            waitingForQuestion: false,
        });

        service.finish('run-1');

        expect(child.stdin.end).toHaveBeenCalledOnce();
        expect(setTimeout).toHaveBeenCalledWith(service.handleFinishTimeout, AGENT_FINISH_GRACE_MS, 'run-1');
        await service.handleFinishTimeout('run-1');
        expect(terminateProcessTree).toHaveBeenCalledWith(child);
        expect(service.processes.get('run-1').finishForced).toBe(true);
    });

    it('starts graceful Finish during an active turn with a pending approval', () => {
        const setTimeout = vi.fn(() => 7);
        const child = { stdin: { end: vi.fn() } };
        const service = new AgentRunnerService({ setTimeout });
        service.processes.set('run-1', {
            child,
            finishTimeout: null,
            finishing: false,
            id: 'run-1',
            pendingApprovals: new Map([[41, {}]]),
            streaming: true,
            turnActive: true,
            waitingForQuestion: false,
        });

        service.finish('run-1');

        expect(child.stdin.end).toHaveBeenCalledOnce();
        expect(setTimeout).toHaveBeenCalledWith(service.handleFinishTimeout, AGENT_FINISH_GRACE_MS, 'run-1');
    });

    it('starts graceful Finish only after the active turn completes', async () => {
        const setTimeout = vi.fn(() => 7);
        const child = { stdin: { end: vi.fn() } };
        const service = new AgentRunnerService({ setTimeout });
        service.processes.set('run-1', {
            agent: 'codex',
            child,
            conversation: {
                entries: [{ content: 'Done', id: 'assistant-1', kind: 'message', role: 'assistant', timestamp: 'now' }],
                providerSessions: [],
                status: 'running',
            },
            currentAssistantMessageId: 'assistant-1',
            finishTimeout: null,
            finishing: false,
            id: 'run-1',
            missingSession: false,
            nextSequence: 2,
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            persistence: Promise.resolve(),
            providerConversationId: 'provider-1',
            request: {},
            streaming: true,
            turnActive: true,
            turnIndex: 1,
            waitingForQuestion: false,
        });

        service.finish('run-1');

        expect(child.stdin.end).not.toHaveBeenCalled();
        expect(setTimeout).not.toHaveBeenCalled();

        await service.handleStreamingEvent('run-1', { type: 'turnCompleted' });

        expect(child.stdin.end).toHaveBeenCalledOnce();
        expect(setTimeout).toHaveBeenCalledWith(service.handleFinishTimeout, AGENT_FINISH_GRACE_MS, 'run-1');
    });

    it('redacts secret answers from stored and emitted events', async () => {
        let releaseAnswer;
        const answerQuestion = vi.fn(() => new Promise((resolve) => {
            releaseAnswer = resolve;
        }));
        const service = new AgentRunnerService({
            persistConversation: vi.fn(async () => undefined),
            persistConversationCheckpoint: vi.fn(async () => undefined),
        });
        const run = {
            conversation: { entries: [], providerSessions: [], status: 'waitingForInput' },
            id: 'run-1',
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            pendingQuestionRequestId: 7,
            pendingQuestions: [{ id: 'token', isSecret: true }],
            persistence: Promise.resolve(),
            streaming: true,
            streamingAdapter: { answerQuestion },
            stdout: '',
            turnIndex: 1,
            waitingForQuestion: true,
        };
        service.processes.set('run-1', run);
        const answers = { token: ['top-secret'] };

        const answering = service.answerQuestion('run-1', 7, answers);
        await vi.waitFor(() => expect(answerQuestion).toHaveBeenCalled());
        await service.handleStreamingEvent('run-1', { content: 'echo top-secret', type: 'assistant' });
        releaseAnswer();
        await answering;

        const answerMessage = run.conversation.entries.find((entry) => entry.kind === 'message' && entry.role === 'user');
        expect(answerMessage.content).toContain('token: [secret]');
        expect(run.stdout).toContain('echo [secret]');
        expect(JSON.stringify(run.onEvent.mock.calls)).not.toContain('top-secret');
    });

    it('records the pending question as a transcript entry so a restart can restore it', async () => {
        const persistConversationCheckpoint = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ persistConversationCheckpoint });
        const questions = [{
            header: 'Scope',
            id: 'choice',
            isSecret: false,
            options: [{ description: 'only the failing test', label: 'Narrow' }],
            question: 'How wide should the fix be?',
        }];
        const run = {
            conversation: { entries: [], providerSessions: [], status: 'running' },
            id: 'run-1',
            interactionWrites: Promise.resolve(),
            nextSequence: 1,
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            pendingQuestions: [],
            persistence: Promise.resolve(),
            streaming: true,
            streamingAdapter: {},
            waitingForQuestion: false,
        };
        service.processes.set('run-1', run);

        await service.handleStreamingEvent('run-1', { questions, requestId: 7, type: 'question' });

        expect(run.conversation.entries).toEqual([
            expect.objectContaining({ kind: 'event', questions, type: 'agentQuestion' }),
        ]);
        expect(persistConversationCheckpoint).toHaveBeenCalledWith(expect.objectContaining({
            conversation: expect.objectContaining({
                entries: [expect.objectContaining({ questions, type: 'agentQuestion' })],
                status: 'waitingForInput',
            }),
        }));
        const agentEvent = run.onEvent.mock.calls.find(([emittedEvent]) => emittedEvent.type === 'agentEvent')[0];
        expect(agentEvent).toMatchObject({ entryIndex: 0, event: run.conversation.entries[0], type: 'agentEvent' });
        expect(persistConversationCheckpoint.mock.invocationCallOrder[0])
            .toBeLessThan(run.onEvent.mock.invocationCallOrder[0]);
    });

    it('restores the question box without duplicating its transcript entry', async () => {
        const service = new AgentRunnerService({ persistConversationCheckpoint: vi.fn(async () => undefined) });
        const questions = [{ id: 'choice', question: 'How wide should the fix be?' }];
        const questionEntry = { content: '', id: 'run-1-question-0', kind: 'event', questions, sequence: 1, timestamp: '2026-10-15T12:00:00.000Z', type: 'agentQuestion' };
        const run = {
            conversation: { entries: [questionEntry], providerSessions: [], status: 'waitingForInput' },
            id: 'run-1',
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            pendingQuestionRequestId: 'restored:conversation-1',
            pendingQuestions: questions,
            persistence: Promise.resolve(),
            restoredQuestions: true,
            sessionReady: false,
            streaming: true,
            streamingAdapter: {},
            waitingForQuestion: true,
        };
        service.processes.set('run-1', run);

        await service.handleStreamingEvent('run-1', { type: 'sessionReady' });

        expect(run.conversation.entries).toEqual([questionEntry]);
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({
            questions,
            requestId: 'restored:conversation-1',
            type: 'question',
        }));
        expect(run.onEvent.mock.calls.some(([emittedEvent]) => emittedEvent.type === 'agentEvent')).toBe(false);
    });

    it('orders the dismissal entry after the recorded question entry', async () => {
        const service = new AgentRunnerService({ persistConversationCheckpoint: vi.fn(async () => undefined) });
        const questions = [{ header: 'Scope', id: 'choice', question: 'How wide?' }];
        const run = {
            conversation: { entries: [], providerSessions: [], status: 'running' },
            id: 'run-1',
            interactionWrites: Promise.resolve(),
            nextSequence: 1,
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            pendingQuestions: [],
            persistence: Promise.resolve(),
            streaming: true,
            streamingAdapter: { dismissQuestion: vi.fn(async () => undefined) },
            waitingForQuestion: false,
        };
        service.processes.set('run-1', run);

        await service.handleStreamingEvent('run-1', { questions, requestId: 7, type: 'question' });
        await service.dismissQuestions('run-1', 7);

        expect(run.conversation.entries.map(({ type }) => type)).toEqual(['agentQuestion', 'questionsDismissed']);
    });

    it('dismisses questions after provider resolution and persists one transcript event', async () => {
        const persistConversationCheckpoint = vi.fn(async () => undefined);
        const dismissQuestion = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ persistConversationCheckpoint });
        const run = {
            conversation: { entries: [], providerSessions: [], status: 'waitingForInput' },
            id: 'run-1',
            interactionWrites: Promise.resolve(),
            nextSequence: 1,
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            pendingQuestionRequestId: 7,
            pendingQuestions: [{ id: 'confirm', isSecret: false }],
            persistence: Promise.resolve(),
            streaming: true,
            streamingAdapter: { dismissQuestion },
            waitingForQuestion: true,
        };
        service.processes.set('run-1', run);

        await service.dismissQuestions('run-1', 7);

        expect(dismissQuestion).toHaveBeenCalledWith(7);
        expect(run.waitingForQuestion).toBe(false);
        expect(run.pendingQuestions).toEqual([]);
        expect(run.conversation.entries).toEqual([
            expect.objectContaining({ kind: 'event', label: 'Questions dismissed', type: 'questionsDismissed' }),
        ]);
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({
            event: run.conversation.entries[0],
            requestId: 7,
            state: 'running',
            type: 'questionDismissed',
        }));
        expect(persistConversationCheckpoint).toHaveBeenCalledOnce();
    });

    it('keeps questions pending when provider dismissal fails', async () => {
        const service = new AgentRunnerService({ persistConversationCheckpoint: vi.fn(async () => undefined) });
        const run = {
            conversation: { entries: [], providerSessions: [], status: 'waitingForInput' },
            id: 'run-1',
            interactionWrites: Promise.resolve(),
            nextSequence: 1,
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            pendingQuestionRequestId: 7,
            pendingQuestions: [{ id: 'confirm', isSecret: false }],
            persistence: Promise.resolve(),
            streaming: true,
            streamingAdapter: { dismissQuestion: vi.fn(async () => { throw new Error('Provider unavailable'); }) },
            waitingForQuestion: true,
        };
        service.processes.set('run-1', run);

        await expect(service.dismissQuestions('run-1', 7)).rejects.toThrow('Provider unavailable');

        expect(run.waitingForQuestion).toBe(true);
        expect(run.pendingQuestionRequestId).toBe(7);
        expect(run.pendingQuestions).toHaveLength(1);
        expect(run.conversation.entries).toEqual([]);
        expect(run.onEvent).not.toHaveBeenCalled();
    });

    it('publishes accepted dismissal when conversation checkpoint persistence fails', async () => {
        const persistenceError = new Error('Storage unavailable');
        const dismissQuestion = vi.fn(async () => undefined);
        const persistConversationCheckpoint = vi.fn(async () => { throw persistenceError; });
        const service = new AgentRunnerService({ persistConversationCheckpoint });
        const run = {
            conversation: { entries: [], providerSessions: [], status: 'waitingForInput' },
            id: 'run-1',
            interactionWrites: Promise.resolve(),
            nextSequence: 1,
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            pendingQuestionRequestId: 7,
            pendingQuestions: [{ id: 'confirm', isSecret: false }],
            persistence: Promise.resolve(),
            streaming: true,
            streamingAdapter: { dismissQuestion },
            waitingForQuestion: true,
        };
        service.processes.set('run-1', run);

        await expect(service.dismissQuestions('run-1', 7))
            .rejects.toThrow('Questions dismissed, but conversation checkpoint could not be saved');

        expect(dismissQuestion).toHaveBeenCalledWith(7);
        expect(run.waitingForQuestion).toBe(false);
        expect(run.pendingQuestionRequestId).toBeNull();
        expect(run.pendingQuestions).toEqual([]);
        expect(run.conversation.entries).toEqual([
            expect.objectContaining({ kind: 'event', label: 'Questions dismissed', type: 'questionsDismissed' }),
        ]);
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({
            requestId: 7,
            state: 'running',
            type: 'questionDismissed',
        }));
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({ state: 'running', type: 'state' }));
        expect(run.onEvent.mock.invocationCallOrder.at(-1))
            .toBeLessThan(persistConversationCheckpoint.mock.invocationCallOrder[0]);
    });

    it('keeps a newer pending question while recording a sent message', async () => {
        const sendMessage = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ persistConversationCheckpoint: vi.fn(async () => undefined) });
        const run = {
            conversation: { entries: [], providerSessions: [], status: 'waitingForInput' },
            id: 'run-1',
            interactionWrites: Promise.resolve(),
            nextSequence: 1,
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            pendingQuestionRequestId: 8,
            pendingQuestions: [{ id: 'next', isSecret: false }],
            persistence: Promise.resolve(),
            streaming: true,
            streamingAdapter: { sendMessage },
            turnIndex: 1,
            waitingForQuestion: true,
        };
        service.processes.set('run-1', run);

        await service.sendMessage('run-1', 'Queued prompt', 'message-2');

        expect(run.conversation.entries.at(-1)).toMatchObject({ content: 'Queued prompt', id: 'message-2', role: 'user' });
        expect(run.waitingForQuestion).toBe(true);
        expect(run.pendingQuestionRequestId).toBe(8);
        expect(run.conversation.status).toBe('waitingForInput');
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({ state: 'waitingForInput', type: 'state' }));
    });

    it('lets first queued answer or dismissal win without resolving twice', async () => {
        const dismissal = Promise.withResolvers();
        const dismissQuestion = vi.fn(async () => dismissal.promise);
        const answerQuestion = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ persistConversationCheckpoint: vi.fn(async () => undefined) });
        const run = {
            conversation: { entries: [], providerSessions: [], status: 'waitingForInput' },
            id: 'run-1',
            interactionWrites: Promise.resolve(),
            nextSequence: 1,
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            pendingQuestionRequestId: 7,
            pendingQuestions: [{ id: 'confirm', isSecret: false }],
            persistence: Promise.resolve(),
            secretValues: new Set(),
            streaming: true,
            streamingAdapter: { answerQuestion, dismissQuestion },
            waitingForQuestion: true,
        };
        service.processes.set('run-1', run);

        const dismissing = service.dismissQuestions('run-1', 7);
        const answering = service.answerQuestion('run-1', 7, { confirm: ['Yes'] });
        await vi.waitFor(() => expect(dismissQuestion).toHaveBeenCalledOnce());
        dismissal.resolve();

        await dismissing;
        await expect(answering).rejects.toThrow('Unknown or stale agent question request id');
        expect(answerQuestion).not.toHaveBeenCalled();
        expect(run.conversation.entries).toHaveLength(1);
    });

    it('rejects queued dismissal after question answer wins the race', async () => {
        const answer = Promise.withResolvers();
        const answerQuestion = vi.fn(async () => answer.promise);
        const dismissQuestion = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ persistConversationCheckpoint: vi.fn(async () => undefined) });
        const run = {
            conversation: { entries: [], providerSessions: [], status: 'waitingForInput' },
            id: 'run-1',
            interactionWrites: Promise.resolve(),
            nextSequence: 1,
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            pendingQuestionRequestId: 7,
            pendingQuestions: [{ id: 'confirm', isSecret: false }],
            persistence: Promise.resolve(),
            secretValues: new Set(),
            streaming: true,
            streamingAdapter: { answerQuestion, dismissQuestion },
            waitingForQuestion: true,
        };
        service.processes.set('run-1', run);

        const answering = service.answerQuestion('run-1', 7, { confirm: ['Yes'] });
        const dismissing = service.dismissQuestions('run-1', 7);
        await vi.waitFor(() => expect(answerQuestion).toHaveBeenCalledOnce());
        answer.resolve();

        await answering;
        await expect(dismissing).rejects.toThrow('Unknown or stale agent question request id');
        expect(dismissQuestion).not.toHaveBeenCalled();
        expect(run.conversation.entries).toEqual([expect.objectContaining({ kind: 'message', role: 'user' })]);
    });

    it('creates separate assistant messages around intervening event', async () => {
        const service = new AgentRunnerService();
        const run = {
            providerEventEntryIndexes: new Map(),
            agent: 'codex',
            assistantItemIndex: 0,
            assistantItems: new Map(),
            conversation: { entries: [], providerSessions: [], status: 'running' },
            currentAssistantMessageId: null,
            id: 'run-1',
            nextSequence: 2,
            onEvent: vi.fn(),
            secretValues: new Set(),
            stdout: '',
            streaming: true,
            turnIndex: 1,
        };
        service.processes.set('run-1', run);

        await service.handleStreamingEvent('run-1', { itemId: 'message-1', type: 'assistantStarted' });
        await service.handleStreamingEvent('run-1', {
            event: {
                content: 'Thinking',
                label: 'Reasoning',
                providerItemId: 'reasoning-1',
                status: 'completed',
                type: 'reasoning',
            },
            type: 'event',
        });
        await service.handleStreamingEvent('run-1', { content: 'First', itemId: 'message-1', type: 'assistant' });
        await service.handleStreamingEvent('run-1', { itemId: 'message-2', type: 'assistantStarted' });
        await service.handleStreamingEvent('run-1', { content: 'Done', itemId: 'message-2', type: 'assistant' });

        expect(run.conversation.entries).toEqual([
            expect.objectContaining({ content: 'First', sequence: 2 }),
            expect.objectContaining({ providerItemId: 'reasoning-1', sequence: 3 }),
            expect.objectContaining({ content: 'Done', sequence: 4 }),
        ]);
    });

    it('replaces streamed assistant text with authoritative provider completion', async () => {
        const service = new AgentRunnerService();
        const run = {
            agent: 'claude',
            assistantItemIndex: 0,
            assistantItems: new Map(),
            conversation: { entries: [], status: 'running' },
            currentAssistantMessageId: null,
            id: 'run-1',
            nextSequence: 1,
            onEvent: vi.fn(),
            secretValues: new Set(),
            stdout: '',
            streaming: true,
            turnIndex: 1,
        };
        service.processes.set('run-1', run);

        await service.handleStreamingEvent('run-1', { itemId: 'message-1:text:0', type: 'assistantStarted' });
        await service.handleStreamingEvent('run-1', { content: 'dra', itemId: 'message-1:text:0', type: 'assistant' });
        await service.handleStreamingEvent('run-1', {
            content: 'draft',
            itemId: 'message-1:text:0',
            type: 'assistantCompleted',
        });

        expect(run.stdout).toBe('draft');
        expect(run.conversation.entries).toEqual([expect.objectContaining({ content: 'draft', sequence: 1 })]);
        expect(run.onEvent).toHaveBeenLastCalledWith(expect.objectContaining({
            content: 'draft',
            entryIndex: 0,
            previousContent: 'dra',
            replace: true,
            type: 'output',
        }));
    });

    it('updates an indexed event without scanning or appending conversation history', async () => {
        const service = new AgentRunnerService();
        const existingEvent = {
            content: 'Running',
            id: 'activity-1',
            kind: 'event',
            label: 'Command',
            providerItemId: 'command-1',
            sequence: 7,
            status: 'inProgress',
            timestamp: 'earlier',
            type: 'commandExecution',
        };
        const entries = [
            { content: 'started', id: 'started-1', kind: 'event', sequence: 1, timestamp: 'earlier', type: 'started' },
            existingEvent,
            { content: 'unrelated', id: 'event-1', kind: 'event', sequence: 8, timestamp: 'earlier', type: 'diagnostic' },
        ];
        entries.findIndex = vi.fn(() => { throw new Error('conversation history was scanned'); });
        const run = {
            providerEventEntryIndexes: new Map([['command-1', 1]]),
            conversation: { entries, status: 'running' },
            id: 'run-1',
            nextSequence: 9,
            onEvent: vi.fn(),
            secretValues: new Set(),
        };
        service.processes.set('run-1', run);

        await service.handleStreamingEvent('run-1', {
            event: {
                content: 'Completed',
                label: 'Command',
                providerItemId: 'command-1',
                status: 'completed',
                type: 'commandExecution',
            },
            type: 'event',
        });

        expect(entries.findIndex).not.toHaveBeenCalled();
        expect(run.conversation.entries).toHaveLength(3);
        expect(run.conversation.entries[1]).toMatchObject({
            content: 'Completed',
            id: 'activity-1',
            providerItemId: 'command-1',
            sequence: 7,
            status: 'completed',
        });
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({
            entryIndex: 1,
            event: expect.objectContaining({ content: 'Completed', id: 'activity-1' }),
            type: 'agentEvent',
        }));
    });

    it('redacts secrets before bounding provider results in runtime conversation', async () => {
        const service = new AgentRunnerService();
        const run = {
            providerEventEntryIndexes: new Map(),
            conversation: { entries: [], status: 'running' },
            id: 'run-1',
            nextSequence: 1,
            onEvent: vi.fn(),
            secretValues: new Set(['top-secret']),
        };
        service.processes.set('run-1', run);

        await service.handleStreamingEvent('run-1', {
            event: {
                content: `${'head'.repeat(1_500)}top-secret${'tail'.repeat(1_500)}`,
                label: 'Command',
                providerItemId: 'command-1',
                status: 'completed',
                type: 'commandExecution',
            },
            type: 'event',
        });

        expect(run.conversation.entries[0].content).toHaveLength(AGENT_RESULT_MAX_LENGTH);
        expect(run.conversation.entries[0].content).not.toContain('top-secret');
        expect(run.conversation.entries[0].content).toMatch(/tail$/u);
    });

    it('groups consecutive diagnostics while preserving first identity and recognized event boundaries', async () => {
        const service = new AgentRunnerService();
        const run = {
            providerEventEntryIndexes: new Map(),
            conversation: { entries: [], status: 'running' },
            id: 'run-1',
            nextSequence: 1,
            onEvent: vi.fn(),
            secretValues: new Set(),
        };
        service.processes.set('run-1', run);

        await service.handleStreamingEvent('run-1', diagnosticStreamingEvent('item/started: futureTool (future-1)', 'diagnostic:future-1:1'));
        await service.handleStreamingEvent('run-1', diagnosticStreamingEvent('item/completed: futureTool (future-1)', 'diagnostic:future-1:2'));
        await service.handleStreamingEvent('run-1', {
            event: { content: 'Search', label: 'Web search', providerItemId: 'search-1', status: 'completed', type: 'webSearch' },
            type: 'event',
        });
        await service.handleStreamingEvent('run-1', diagnosticStreamingEvent('item/started: futureTool (future-2)', 'diagnostic:future-2:3'));
        await service.handleStreamingEvent('run-1', diagnosticStreamingEvent('item/completed: futureTool (future-2)', 'diagnostic:future-2:4'));

        expect(run.conversation.entries).toEqual([
            expect.objectContaining({
                content: 'item/started: futureTool (future-1)\nitem/completed: futureTool (future-1)',
                id: 'run-1-event-1',
                providerItemId: 'diagnostic:future-1:1',
                sequence: 1,
            }),
            expect.objectContaining({ providerItemId: 'search-1', sequence: 2 }),
            expect.objectContaining({
                content: 'item/started: futureTool (future-2)\nitem/completed: futureTool (future-2)',
                id: 'run-1-event-3',
                providerItemId: 'diagnostic:future-2:3',
                sequence: 3,
            }),
        ]);
        expect(run.onEvent).toHaveBeenNthCalledWith(2, expect.objectContaining({
            event: expect.objectContaining({
                content: 'item/started: futureTool (future-1)\nitem/completed: futureTool (future-1)',
                providerItemId: 'diagnostic:future-1:1',
            }),
            type: 'agentEvent',
        }));
    });

    it('does not append a user message when the provider write fails', async () => {
        const writeError = new Error('stdin write failed');
        const service = new AgentRunnerService({
            persistConversation: vi.fn(async () => undefined),
            persistConversationCheckpoint: vi.fn(async () => undefined),
            terminateProcessTree: vi.fn(async () => undefined),
        });
        const run = {
            child: { stdin: { end: vi.fn() } },
            conversation: {
                entries: [{ content: 'initial', id: 'user-1', kind: 'message', role: 'user', timestamp: 'now' }],
                status: 'waitingForInput',
            },
            id: 'run-1',
            onEvent: vi.fn(),
            pendingQuestions: [],
            persistence: Promise.resolve(),
            secretValues: new Set(),
            stderr: '',
            streaming: true,
            streamingAdapter: { sendMessage: vi.fn(async () => { throw writeError; }) },
            turnIndex: 1,
            waitingForQuestion: false,
        };
        service.processes.set('run-1', run);

        await expect(service.sendMessage('run-1', 'ghost')).rejects.toThrow(writeError);
        expect(run.conversation.entries.filter(({ kind }) => kind === 'message')).toHaveLength(1);
        expect(run.conversation.status).toBe('waitingForInput');
        expect(service.terminateProcessTree).not.toHaveBeenCalled();
    });

    it('routes Codex run updates to the run account snapshot and originating project metrics', async () => {
        const persistConversation = vi.fn();
        const snapshot = { accountId: WORK_ACCOUNT_ID, available: true, buckets: [], observedAt: 10 };
        const codexRuntimeService = {
            getSnapshot: vi.fn(() => snapshot),
            publishRateLimits: vi.fn(() => true),
            publishUnavailable: vi.fn(),
        };
        const usageMetricsService = { recordAccountUsage: vi.fn(async () => true) };
        const service = new AgentRunnerService({ codexRuntimeService, persistConversation, usageMetricsService });
        const payload = { rateLimits: { limitId: 'codex' } };
        const run = { accountId: WORK_ACCOUNT_ID, agent: 'codex' };

        await service.handleCodexRuntimeEvent(run, { kind: 'update', observedAt: 10, payload });
        await service.handleCodexRuntimeEvent(run, { kind: 'unavailable', observedAt: 11 });

        expect(codexRuntimeService.publishRateLimits).toHaveBeenCalledWith(WORK_ACCOUNT_ID, payload, 10, true);
        expect(codexRuntimeService.publishUnavailable).toHaveBeenCalledWith(WORK_ACCOUNT_ID, 11);
        expect(codexRuntimeService.getSnapshot).toHaveBeenCalledWith(WORK_ACCOUNT_ID);
        expect(usageMetricsService.recordAccountUsage).toHaveBeenCalledWith('codex', snapshot);
        expect(persistConversation).not.toHaveBeenCalled();
    });

    it('routes a Codex run without an explicit account to the initial account snapshot', async () => {
        const codexRuntimeService = new CodexRuntimeService();
        const service = new AgentRunnerService({ codexRuntimeService });
        codexRuntimeService.publishUnavailable(WORK_ACCOUNT_ID, 5);

        await service.handleCodexRuntimeEvent({ accountId: null, agent: 'codex' }, { kind: 'unavailable', observedAt: 10 });

        expect(codexRuntimeService.getSnapshot('codex-initial')).toMatchObject({ available: false, observedAt: 10 });
        expect(codexRuntimeService.getSnapshot(WORK_ACCOUNT_ID)).toMatchObject({ observedAt: 5 });
    });

    it('passes only supported Codex buckets to account metrics', async () => {
        const codexRuntimeService = new CodexRuntimeService();
        const usageMetricsService = { recordAccountUsage: vi.fn(async () => true) };
        const service = new AgentRunnerService({ codexRuntimeService, usageMetricsService });
        const run = { accountId: 'codex-initial', agent: 'codex' };
        const supportedBucket = {
            credits: null,
            individualLimit: null,
            limitId: 'codex',
            limitName: 'Codex',
            planType: 'plus',
            primary: { resetsAt: 100, usedPercent: 20, windowDurationMins: 300 },
            rateLimitReachedType: null,
            secondary: null,
        };
        const sparkBucket = {
            ...supportedBucket, limitId: 'spark', limitName: 'GPT-5.3-Codex-Spark', primary: {
                resetsAt: 100,
                usedPercent: 60,
                windowDurationMins: 300,
            },
        };

        await service.handleCodexRuntimeEvent(run, {
            kind: 'snapshot',
            observedAt: 10,
            payload: { rateLimitsByLimitId: { codex: supportedBucket, spark: sparkBucket } },
        });
        await service.handleCodexRuntimeEvent(run, {
            kind: 'update',
            observedAt: 11,
            payload: { rateLimits: { limitId: 'spark', primary: { usedPercent: 80 } } },
        });

        expect(usageMetricsService.recordAccountUsage).toHaveBeenCalledTimes(2);
        expect(usageMetricsService.recordAccountUsage).toHaveBeenNthCalledWith(1, 'codex', expect.objectContaining({
            buckets: [expect.objectContaining({ limitId: 'codex', limitName: 'Codex' })],
            observedAt: 10,
        }));
        expect(usageMetricsService.recordAccountUsage).toHaveBeenNthCalledWith(2, 'codex', expect.objectContaining({
            buckets: [expect.objectContaining({ limitId: 'codex', limitName: 'Codex' })],
            observedAt: 11,
        }));
    });

    it('requests run polls for the Claude run account only', () => {
        const usagePollService = { requestRunPoll: vi.fn() };
        const service = new AgentRunnerService({ usagePollService });
        const environment = { PATH: '/bin' };

        service.requestUsagePoll({ accountId: WORK_ACCOUNT_ID, agent: 'claude', environment, executable: '/tools/claude', rootPath: '/project' });
        service.requestUsagePoll({ accountId: null, agent: 'claude', environment, executable: '/tools/claude', rootPath: '/project' });
        service.requestUsagePoll({ accountId: null, agent: 'codex', environment, executable: '/tools/codex', rootPath: '/project' });

        const pollRequest = { cwd: '/project', env: environment, executable: '/tools/claude' };
        expect(usagePollService.requestRunPoll.mock.calls).toEqual([
            ['claude', WORK_ACCOUNT_ID, pollRequest],
            ['claude', 'claude-initial', pollRequest],
        ]);
    });

    it('polls Claude usage at run start and again after the run closes', async () => {
        const child = new EventEmitter();
        child.pid = 43;
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        const usagePollService = { requestRunPoll: vi.fn() };
        const executable = '/tools/custom-claude';
        const service = new AgentRunnerService({
            executableResolver: { find: vi.fn(async () => executable) },
            persistConversation: vi.fn(async () => undefined),
            persistConversationCheckpoint: vi.fn(async () => undefined),
            setTimeout: vi.fn(),
            spawn: vi.fn(() => child),
            usagePollService,
        });
        const project = { rootPath: resolve(import.meta.dirname, '../../../..') };
        const request = { agent: 'claude', command: ['fake-agent'], projectFolder: 'design', prompt: 'Start work' };

        await service.start(project, request, vi.fn(), vi.fn(), vi.fn());

        const pollRequest = { cwd: project.rootPath, env: expect.objectContaining({}), executable };
        expect(usagePollService.requestRunPoll).toHaveBeenCalledExactlyOnceWith('claude', 'claude-initial', pollRequest);

        child.emit('close', 0);
        await vi.waitFor(() => expect(usagePollService.requestRunPoll).toHaveBeenCalledTimes(2));
        expect(usagePollService.requestRunPoll).toHaveBeenNthCalledWith(2, 'claude', 'claude-initial', pollRequest);
    });

    it('leaves usage polling alone for agents that report usage inside their protocol', async () => {
        const child = new EventEmitter();
        child.pid = 44;
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        const usagePollService = { requestRunPoll: vi.fn() };
        const service = new AgentRunnerService({
            executableResolver: { find: vi.fn(async () => '/tools/codex') },
            persistConversation: vi.fn(async () => undefined),
            persistConversationCheckpoint: vi.fn(async () => undefined),
            setTimeout: vi.fn(),
            spawn: vi.fn(() => child),
            usagePollService,
        });
        const project = { rootPath: resolve(import.meta.dirname, '../../../..') };
        const request = { agent: 'codex', command: ['fake-agent'], projectFolder: 'design', prompt: 'Start work' };

        await service.start(project, request, vi.fn(), vi.fn(), vi.fn());

        expect(usagePollService.requestRunPoll).not.toHaveBeenCalled();
    });

    it('keeps approval state separate from conversation persistence and other pending input', async () => {
        const persistConversationCheckpoint = vi.fn(async () => undefined);
        const answerApproval = vi.fn(async () => undefined);
        const service = new AgentRunnerService({ persistConversationCheckpoint });
        const run = {
            conversation: { entries: [], providerSessions: [], status: 'running' },
            id: 'run-1',
            interactionWrites: Promise.resolve(),
            onEvent: vi.fn(),
            pendingApprovals: new Map(),
            pendingQuestions: [],
            persistence: Promise.resolve(),
            streaming: true,
            streamingAdapter: { answerApproval },
            turnActive: true,
            waitingForQuestion: true,
        };
        service.processes.set('run-1', run);
        const approval = {
            command: 'npm test',
            itemId: 'command-1',
            kind: 'commandExecution',
            requestId: 41,
            threadId: 'thread-1',
            turnId: 'turn-1',
        };

        await service.handleStreamingEvent('run-1', { approval, type: 'approval' });
        await service.answerApproval('run-1', 41, 'accept');
        await service.handleStreamingEvent('run-1', { requestId: 41, type: 'approvalSubmitted' });
        await service.handleStreamingEvent('run-1', { requestId: 41, type: 'approvalResolved' });

        expect(answerApproval).toHaveBeenCalledWith(41, 'accept');
        expect(run.conversation.entries).toEqual([]);
        expect(run.conversation.status).toBe('waitingForInput');
        expect(persistConversationCheckpoint).toHaveBeenCalledTimes(2);
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'approval' }));
        const approvalCallIndex = run.onEvent.mock.calls.findIndex(([event]) => event.type === 'approval');
        expect(persistConversationCheckpoint.mock.invocationCallOrder[0])
            .toBeLessThan(run.onEvent.mock.invocationCallOrder[approvalCallIndex]);
        expect(run.onEvent).toHaveBeenCalledWith(expect.objectContaining({ state: 'waitingForInput', type: 'approvalResolved' }));
    });

    it('rejects an invalid approval decision without failing the active run', async () => {
        const service = new AgentRunnerService();
        const run = {
            conversation: { entries: [], status: 'waitingForInput' },
            id: 'run-1',
            pendingApprovals: new Map([[41, { requestId: 41 }]]),
            streaming: true,
            streamingAdapter: { answerApproval: vi.fn(async () => { throw new Error('Unsupported decision'); }) },
        };
        service.processes.set('run-1', run);

        await expect(service.answerApproval('run-1', 41, 'accept')).rejects.toThrow('Unsupported decision');

        expect(run.conversation.status).toBe('waitingForInput');
        expect(run.pendingApprovals.has(41)).toBe(true);
    });
});

describe('AgentRunnerService Claude turn-end fallback', () => {
    const RESUMED_SESSION_ID = 'session-resumed';
    const END_TURN_USAGE = { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, input_tokens: 4, output_tokens: 2 };

    function endTurnAssistant(messageId) {
        return { message: { content: [{ text: 'done', type: 'text' }], id: messageId, stop_reason: 'end_turn', usage: END_TURN_USAGE }, type: 'assistant' };
    }

    /** A resumed streaming Claude run wired to a real adapter that feeds the service's event handlers. */
    function resumedClaudeRun() {
        const persistConversationCheckpoint = vi.fn(async () => undefined);
        const usageMetricsService = { recordTokenUsage: vi.fn(async () => true) };
        const service = new AgentRunnerService({ persistConversationCheckpoint, usageMetricsService });
        const run = acknowledgedTurnRun(service, 'claude');
        const writes = [];
        run.providerConversationId = RESUMED_SESSION_ID;
        run.claudeUsageTracker = new ClaudeUsageTracker(RESUMED_SESSION_ID);
        run.streamingAdapter = createAgentStreamingAdapter(
            'claude',
            (message) => writes.push(message),
            (event) => service.handleStreamingEvent(run.id, event),
            'C:/repo',
            RESUMED_SESSION_ID,
            vi.fn(),
            {},
            run.claudeUsageTracker,
        );

        return { persistConversationCheckpoint, run, service, usageMetricsService, writes };
    }

    function emittedEvents(run, type) {
        return run.onEvent.mock.calls.map(([event]) => event).filter((event) => event.type === type);
    }

    it.each(['assistant', 'message_delta'])('persists waitingForInput once after %s end_turn and ignores a late result', async (source) => {
        vi.useFakeTimers();
        const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { persistConversationCheckpoint, run, service, usageMetricsService } = resumedClaudeRun();
            const assistant = endTurnAssistant('message-1');
            if (source === 'message_delta') {
                const streamEvents = [
                    { message: { id: assistant.message.id }, type: 'message_start' },
                    { delta: { stop_reason: 'end_turn' }, type: 'message_delta' },
                    { type: 'message_stop' },
                ];
                for (const event of streamEvents) await run.streamingAdapter.handleMessage({ event, type: 'stream_event' });
                delete assistant.message.stop_reason;
                await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS - 1);
            }
            await run.streamingAdapter.handleMessage(assistant);
            expect(run.conversation.status).toBe('running');

            await vi.advanceTimersByTimeAsync(source === 'message_delta' ? 1 : CLAUDE_TURN_END_GRACE_MS);

            expect(run.conversation.status).toBe('waitingForInput');
            expect(persistConversationCheckpoint).toHaveBeenLastCalledWith(expect.objectContaining({conversation: expect.objectContaining({ status: 'waitingForInput' })}));
            const checkpointsAfterFallback = persistConversationCheckpoint.mock.calls.length;

            await run.streamingAdapter.handleMessage({session_id: RESUMED_SESSION_ID, total_cost_usd: 0.01, type: 'result', usage: END_TURN_USAGE, uuid: 'result-1'});
            await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS);

            expect(emittedEvents(run, 'turnCompleted')).toHaveLength(1);
            expect(emittedEvents(run, 'state').filter(({ state }) => state === 'waitingForInput')).toHaveLength(1);
            expect(persistConversationCheckpoint).toHaveBeenCalledTimes(checkpointsAfterFallback);
            expect(usageMetricsService.recordTokenUsage).toHaveBeenCalledOnce();
            expect(run.conversation.usage).toMatchObject({ inputTokens: 4, outputTokens: 2, totalTokens: 6 });
            expect(service.isWaitingForInput(run.id)).toBe(true);
        } finally {
            consoleWarn.mockRestore();
            vi.useRealTimers();
        }
    });

    it('accepts the next user turn on the same streaming session after fallback', async () => {
        vi.useFakeTimers();
        const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { run, service, writes } = resumedClaudeRun();
            await run.streamingAdapter.handleMessage(endTurnAssistant('message-1'));
            await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS);

            await service.sendMessage(run.id, 'Next request', 'user-2');
            await run.streamingAdapter.handleMessage(endTurnAssistant('message-2'));

            expect(writes).toContainEqual({ message: { content: 'Next request', role: 'user' }, type: 'user' });
            expect(run.conversation.status).toBe('running');
            expect(run.turnActive).toBe(true);

            await vi.advanceTimersByTimeAsync(CLAUDE_TURN_END_GRACE_MS);

            expect(emittedEvents(run, 'turnCompleted')).toHaveLength(2);
            expect(run.conversation.status).toBe('waitingForInput');
        } finally {
            consoleWarn.mockRestore();
            vi.useRealTimers();
        }
    });
});
