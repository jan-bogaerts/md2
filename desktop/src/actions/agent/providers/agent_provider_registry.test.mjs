import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
    agentProvidersWith,
    findAgentProvider,
    registerAgentProvider,
    requireAgentProviderCapability,
    unregisterAgentProvider,
} = require('./agent_provider_registry');
const { findAgentProviderCapabilities } = require('../../../../../shared/agent_provider_capabilities.mjs');
const { buildAgentExecutionCommand, buildAgentStreamingCommand, buildResumeAgentCommand } = require('../agent_commands');
const { createAgentProviderProtocolParser } = require('../agent_provider_protocol');
const { AgentRunnerService } = require('../agent_runner_service');
const { AgentModelCatalogService } = require('../agent_model_catalog_service');
const { ActionAgentExecutor } = require('../../action/action_agent_executor');

const TEST_AGENT = 'test-agent';
const TEST_CAPABILITIES = { label: 'Test agent' };
const TEST_PROFILE = { command: ['test-agent-cli'], defaultThinkingLevel: 'none', models: ['test-model'], name: TEST_AGENT };
const PROJECT = { rootPath: resolve(import.meta.dirname, '../../../../..') };

/** Batch-only decoding: `{"text": ...}` lines become assistant text. */
function decodeTestEvent(event) {
    if (typeof event.text !== 'string') return null;

    return {
        assistantText: event.text,
        conversationId: event.session ?? null,
        errorText: null,
        missingSession: false,
        providerEvents: [],
        taskListEvents: [],
        transcriptEvents: [],
        turnEvent: true,
        usage: null,
    };
}

function createTestDecoder() {
    return { decode: decodeTestEvent };
}

function testBatchCommand(command) {
    return [...command, '--json'];
}

const testProvider = {
    conversation: { createBatchDecoder: createTestDecoder },
    execution: { buildBatchCommand: testBatchCommand },
    id: TEST_AGENT,
};

function fakeChild(pid) {
    const child = new EventEmitter();
    child.pid = pid;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();

    return child;
}

function runnerService(spawn, overrides = {}) {
    return new AgentRunnerService({
        executableResolver: { find: vi.fn(async () => '/tools/test-agent-cli') },
        persistConversation: vi.fn(async () => undefined),
        persistConversationCheckpoint: vi.fn(async () => undefined),
        spawn,
        terminateProcessTree: vi.fn(async () => undefined),
        ...overrides,
    });
}

describe('agent provider registry with a limited test provider', () => {
    beforeEach(() => {
        registerAgentProvider(testProvider, TEST_CAPABILITIES);
    });

    afterEach(() => {
        unregisterAgentProvider(TEST_AGENT);
    });

    it('registers the provider and its shared capabilities together', () => {
        expect(findAgentProvider(TEST_AGENT)).toBe(testProvider);
        expect(findAgentProviderCapabilities(TEST_AGENT)).toMatchObject({ id: TEST_AGENT, label: 'Test agent', streaming: false });
    });

    it('keeps the test provider out of account usage polling', () => {
        expect(agentProvidersWith('accountUsage').map(({ id }) => id)).toEqual(['claude', 'codex']);
    });

    it('builds a batch command without inheriting another provider\'s arguments', () => {
        expect(buildAgentExecutionCommand(TEST_PROFILE, 'test-model', 'none')).toEqual(['test-agent-cli', '--json']);
    });

    it('rejects unsupported options with clear errors', () => {
        expect(() => buildAgentExecutionCommand(TEST_PROFILE, '', 'high')).toThrow('Agent profile does not support thinking levels: test-agent');
        expect(() => buildAgentExecutionCommand(TEST_PROFILE, '', 'none', true, 'full-access'))
            .toThrow('Agent profile does not support permission modes: test-agent');
        expect(() => buildAgentExecutionCommand(TEST_PROFILE, '', 'none', true, undefined, { speedMode: 'fast' }))
            .toThrow('Speed settings are unsupported for test-agent');
        expect(() => buildAgentStreamingCommand(TEST_PROFILE, '', 'none')).toThrow('Agent profile does not support streaming: test-agent');
        expect(() => buildResumeAgentCommand(TEST_PROFILE, 'session-1')).toThrow('Agent profile does not support native resume: test-agent');
        for (const capability of ['accounts', 'accountUsage', 'compaction', 'fork', 'modelDiscovery']) {
            expect(() => requireAgentProviderCapability(TEST_AGENT, capability))
                .toThrow(expect.objectContaining({ code: 'unsupported-agent-capability' }));
        }
    });

    it('decodes provider lines and reports malformed output', () => {
        const events = [];
        const malformed = vi.fn();
        const parser = createAgentProviderProtocolParser(TEST_AGENT, (event) => events.push(event), malformed, 'C:\\repo');

        parser.push('{"text":"hello","session":"session-1"}\nnot json\n{"ignored":true}\n');
        parser.finish();

        expect(events).toEqual([expect.objectContaining({ assistantText: 'hello', conversationId: 'session-1', turnStarted: true })]);
        expect(malformed).toHaveBeenCalledWith('not json');
    });

    it('runs a batch turn and cancels it', async () => {
        const child = fakeChild(51);
        const spawn = vi.fn(() => child);
        const terminateProcessTree = vi.fn(async () => undefined);
        const service = runnerService(spawn, { terminateProcessTree });
        const request = { agent: TEST_AGENT, command: ['test-agent-cli', '--json'], projectFolder: 'design', prompt: 'Start' };

        const started = await service.start(PROJECT, request, vi.fn(), vi.fn(), vi.fn());
        service.stop(started.runId);

        expect(spawn).toHaveBeenCalledWith('/tools/test-agent-cli', ['--json', 'Start'], expect.any(Object));
        await vi.waitFor(() => expect(terminateProcessTree).toHaveBeenCalled());
        child.emit('close', 1);
    });

    it('rejects streaming, accounts and fork before persistence or process start', async () => {
        const spawn = vi.fn();
        const persistConversationCheckpoint = vi.fn(async () => undefined);
        const service = runnerService(spawn, { persistConversationCheckpoint });
        const baseRequest = { agent: TEST_AGENT, command: ['test-agent-cli'], projectFolder: 'design', prompt: 'Start' };
        const account = { agent: TEST_AGENT, id: 'test-agent-initial', kind: 'initial', name: 'Default' };
        const streamingRequest = { ...baseRequest, streaming: true };
        const accountRequest = { ...baseRequest, account };
        const forkRequest = { ...baseRequest, sourceConversationId: 'session-1' };

        await expect(service.start(PROJECT, streamingRequest, vi.fn(), vi.fn(), vi.fn()))
            .rejects.toThrow('Agent provider does not support streaming: test-agent');
        await expect(service.start(PROJECT, accountRequest, vi.fn(), vi.fn(), vi.fn()))
            .rejects.toThrow('Agent provider does not support accounts: test-agent');
        await expect(service.forkProviderSession(PROJECT, forkRequest)).rejects.toThrow('Provider session fork is unsupported for test-agent');
        expect(persistConversationCheckpoint).not.toHaveBeenCalled();
        expect(spawn).not.toHaveBeenCalled();
    });

    it('continues a conversation by replaying its context when the provider cannot resume', async () => {
        const conversation = {
            actionId: 'main', cardInternalId: null, id: 'conversation-1',
            entries: [{ content: 'earlier answer', id: 'm1', kind: 'message', role: 'assistant', timestamp: '2026-01-01T00:00:00.000Z' }],
            providerSessions: [{ agent: TEST_AGENT, conversationId: 'session-1', synchronizedThroughMessageId: 'm1' }],
        };
        const start = vi.fn(async (_project, _request, _onEvent, onComplete) => {
            onComplete(0, { conversation, missingSession: false, reference: 'run.json', stderr: '', stdout: '', turnStarted: true });

            return { runId: 'run-1' };
        });
        const config = {
            agentProfiles: [TEST_PROFILE],
            agentSelection: { activeAgent: TEST_AGENT, permissionMode: 'ask-for-approval', settingsByAgent: {} },
        };
        const executor = new ActionAgentExecutor({
            agentConfigProvider: () => config,
            agentRunnerService: { start, stop: vi.fn() },
            localGitService: { loadAgentConversation: vi.fn(async () => conversation) },
        });
        const input = {
            action: { agent: TEST_AGENT, id: 'main', label: 'Main', prompt: 'Start', type: 'agent' },
            activityOrigin: { kind: 'project' }, context: {}, onActiveRunChange: vi.fn(), onEvent: vi.fn(),
            primaryProject: PROJECT, project: PROJECT, projectFolder: 'design', runId: 'action-run-1',
            runInput: { continueFrom: 'activity.json#conversation=conversation-1', extraPrompt: 'next' }, signal: new AbortController().signal,
        };

        await executor.execute(input);

        const request = start.mock.calls[0][1];
        expect(request).not.toHaveProperty('providerConversationId');
        expect(request).toMatchObject({ command: ['test-agent-cli', '--json'], contextInput: expect.stringContaining('earlier answer') });
    });

    it('serves configured models without starting a catalog probe', async () => {
        const createProbe = vi.fn();
        const service = new AgentModelCatalogService({ createProbe });

        const catalog = await service.load(TEST_PROFILE, null, true);

        expect(catalog).toEqual({ accountId: null, agent: TEST_AGENT, models: [{ displayName: 'test-model', hidden: false, id: 'test-model' }] });
        expect(createProbe).not.toHaveBeenCalled();
    });
});

describe('agent provider registry validation', () => {
    it('rejects a provider that declares a capability without its implementation', () => {
        const capabilities = { label: 'Broken', streaming: true };

        expect(() => registerAgentProvider({ ...testProvider, id: 'broken-agent' }, capabilities)).toThrow(
            'Agent provider broken-agent is missing implementations: '
            + 'execution.buildStreamingCommand (streaming), conversation.createStreamingAdapter (streaming)',
        );
        expect(findAgentProviderCapabilities('broken-agent')).toBeNull();
    });

    it('rejects a provider without batch execution', () => {
        expect(() => registerAgentProvider({ id: 'empty-agent' }, { label: 'Empty' }))
            .toThrow('Agent provider empty-agent is missing implementations: execution.buildBatchCommand, conversation.createBatchDecoder');
        expect(findAgentProviderCapabilities('empty-agent')).toBeNull();
    });

    it('keeps built-in providers registered', () => {
        expect(() => unregisterAgentProvider('codex')).toThrow('Cannot unregister built-in agent provider: codex');
    });
});
