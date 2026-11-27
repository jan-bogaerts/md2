import fs from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { boundedAgentResult } from '../../../../shared/agent_conversations.mjs';
import { MISSING_ACTIVITY_FILE_ERROR } from '../../../../shared/card_activity.mjs';

const require = createRequire(import.meta.url);
const {
    appendActionActivity,
    appendActivityConversationEvent,
    appendSystemActivityNow,
    closeWaitingActivityConversation,
    compactActivityFiles,
    dismissWaitingActivityConversationQuestions,
    ensureActivityFile,
    listAgentConversationReferences,
    loadActivityConversation,
    loadActivityConversations,
    queueActivityUpdate,
    readActivityFile,
    splitActivityConversation,
    upsertActivityConversation,
    updateCardActionSettings,
    updateActivityConversationForEachCheckpoint,
    updateActivityConversationViewed,
} = require('./activity_files');
const { projectOperationCoordinator } = require('../../project/project_operation_coordinator');
const { uncommittedProjectWrites } = require('../../project/uncommitted_project_writes');

const terminalTime = '2026-08-04T10:30:00.000Z';

function deferred() {
    let resolve;
    const promise = new Promise((complete) => { resolve = complete; });

    return { promise, resolve };
}

function selection(activeAgent, model, thinkingLevel, permissionMode = 'ask-for-approval') {
    return { activeAgent, permissionMode, settingsByAgent: { [activeAgent]: { model, thinkingLevel } } };
}

function waitingConversation() {
    return {
        actionId: 'review',
        cardInternalId: null,
        cardPath: null,
        completedAt: null,
        entries: [{ content: 'Need input', id: 'message-1', kind: 'message', role: 'assistant', timestamp: '2026-08-04T10:01:00.000Z' }],
        id: 'conversation-1',
        providerSessions: [],
        startedAt: '2026-08-04T10:00:00.000Z',
        status: 'waitingForInput',
        timer: { elapsedMs: 60_000, runningStartedAt: null },
        title: 'Review',
        usage: { cachedInputTokens: 1, inputTokens: 2, outputTokens: 3, reasoningTokens: 4, totalTokens: 10 },
        viewed: true,
    };
}

describe('project activity conversations', () => {
    afterEach(() => vi.useRealTimers());

    it('reports missing referenced paths while optional reads remain empty', async () => {
        const filePath = join(tmpdir(), 'md2-missing-referenced-activity.json');
        const read = vi.spyOn(fs.promises, 'access').mockRejectedValue(Object.assign(new Error('absent'), { code: 'ENOENT' }));
        try {
            await expect(readActivityFile(filePath)).rejects.toThrow(`Missing referenced activity file: ${filePath}`);
            await expect(readActivityFile(filePath)).rejects.toMatchObject({ code: MISSING_ACTIVITY_FILE_ERROR });
            await expect(readActivityFile(filePath, { kind: 'project' })).resolves.toEqual({actionSettings: {}, conversations: [], origin: { kind: 'project' }, records: [], version: 5});
        } finally {
            read.mockRestore();
        }
    });

    it('keeps origin validation for existing malformed activity', async () => {
        const access = vi.spyOn(fs.promises, 'access').mockResolvedValue(undefined);
        const read = vi.spyOn(fs.promises, 'readFile').mockResolvedValue(JSON.stringify({actionSettings: {}, conversations: [], records: [], version: 5}));
        try {
            await expect(readActivityFile(join(tmpdir(), 'md2-malformed-origin.json')))
                .rejects.toThrow('Malformed activity file: missing origin');
        } finally {
            read.mockRestore();
            access.mockRestore();
        }
    });

    it.each([undefined, { kind: 'project' }])('validates stored null instead of treating it as absent with origin %s', async (origin) => {
        const access = vi.spyOn(fs.promises, 'access').mockResolvedValue(undefined);
        const read = vi.spyOn(fs.promises, 'readFile').mockResolvedValue('null');
        try {
            await expect(readActivityFile(join(tmpdir(), 'md2-null-activity.json'), origin)).rejects.toThrow('Malformed activity file');
        } finally {
            read.mockRestore();
            access.mockRestore();
        }
    });

    it('includes absent paths in both referenced conversation loaders', async () => {
        const rootPath = join(tmpdir(), 'md2-referenced-load');
        const activityPath = 'design/activity/card__card-1.json';
        const absolutePath = join(rootPath, activityPath);
        const project = { branch: 'main', id: 'local', rootPath };
        const access = vi.spyOn(fs.promises, 'access').mockImplementation(async (filePath) => {
            if (String(filePath).endsWith('.git')) return;
            throw Object.assign(new Error('absent'), { code: 'ENOENT' });
        });
        try {
            await expect(loadActivityConversations(project, activityPath))
                .rejects.toThrow(`Missing referenced activity file: ${absolutePath}`);
            await expect(loadActivityConversation(project, `${activityPath}#conversation=conversation-1`))
                .rejects.toThrow(`Missing referenced activity file: ${absolutePath}`);
        } finally {
            access.mockRestore();
        }
    });

    it('creates an empty card activity file without replacing an existing file', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-reservation-'));
        const project = { branch: 'main', id: 'local', rootPath };
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        try {
            await mkdir(join(rootPath, '.git'));
            const relativePath = await ensureActivityFile(project, 'design', origin);
            const filePath = join(rootPath, relativePath);
            const firstContent = await readFile(filePath, 'utf8');
            await ensureActivityFile(project, 'design', origin);

            expect(JSON.parse(firstContent)).toEqual({ actionSettings: {}, conversations: [], origin, records: [], version: 5 });
            expect(await readFile(filePath, 'utf8')).toBe(firstContent);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('loads an empty activity file and all later conversations in stored order', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-load-file-'));
        const project = { branch: 'main', id: 'local', rootPath };
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        try {
            await mkdir(join(rootPath, '.git'));
            const activityPath = await ensureActivityFile(project, 'design', origin);
            await expect(loadActivityConversations(project, activityPath)).resolves.toEqual([]);
            const first = { ...waitingConversation(), cardInternalId: 'card-1', id: 'conversation-1' };
            const second = { ...waitingConversation(), cardInternalId: 'card-1', id: 'conversation-2' };
            await upsertActivityConversation(project, 'design', origin, first);
            await upsertActivityConversation(project, 'design', origin, second);

            const loaded = await loadActivityConversations(project, activityPath);

            expect(loaded.map(({ id }) => id)).toEqual(['conversation-1', 'conversation-2']);
            expect(loaded.map(({ path }) => path)).toEqual([
                `${activityPath}#conversation=conversation-1`,
                `${activityPath}#conversation=conversation-2`,
            ]);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('splits through one message and resets continuation metadata without changing source', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-split-'));
        const project = { branch: 'main', rootPath };
        const origin = { kind: 'project' };
        const reference = 'design/activity/project.json#conversation=conversation-1';
        const entries = [
            { content: 'Prompt', id: 'message-1', kind: 'message', providerTurnId: 'turn-1', role: 'user', timestamp: '2026-08-04T10:01:00.000Z' },
            { content: 'tool output', id: 'event-1', kind: 'event', timestamp: '2026-08-04T10:02:00.000Z', type: 'commandExecution' },
            { content: 'Answer', id: 'message-2', kind: 'message', providerTurnId: 'turn-1', role: 'assistant', timestamp: '2026-08-04T10:03:00.000Z' },
            { content: 'Later', id: 'message-3', kind: 'message', role: 'user', timestamp: '2026-08-04T10:04:00.000Z' },
        ];
        const source = {
            ...waitingConversation(),
            contextWindowUsage: { capacityTokens: 100, usedTokens: 40 },
            entries,
            providerSessions: [{ agent: 'codex', conversationId: 'provider-1', createdAt: terminalTime, lastUsedAt: terminalTime, synchronizedThroughMessageId: 'message-3' }],
            usageSchemaVersion: 1,
        };
        try {
            vi.useFakeTimers();
            vi.setSystemTime(new Date('2026-08-04T11:00:00.000Z'));
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', origin, source);

            const forkedProviderSessions = [{
                agent: 'codex', conversationId: 'provider-split', createdAt: terminalTime,
                lastUsedAt: terminalTime, synchronizedThroughMessageId: 'message-2',
            }];
            const split = await splitActivityConversation(project, reference, 'message-2', forkedProviderSessions);
            const storedSource = await loadActivityConversation(project, reference);

            expect(split).toMatchObject({
                actionId: source.actionId,
                cardInternalId: source.cardInternalId,
                cardPath: source.cardPath,
                completedAt: null,
                entries: entries.slice(0, 3),
                hasExplicitTitle: true,
                providerSessions: forkedProviderSessions,
                startedAt: '2026-08-04T11:00:00.000Z',
                status: 'waitingForInput',
                timer: { elapsedMs: 0, runningStartedAt: null },
                title: 'Review (split)',
                viewed: true,
            });
            expect(split.id).not.toBe(source.id);
            expect(split.path).toBe(`design/activity/project.json#conversation=${split.id}`);
            expect(split).not.toHaveProperty('contextWindowUsage');
            expect(split).not.toHaveProperty('usage');
            expect(storedSource).toMatchObject(source);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('rejects missing messages and running sources', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-split-invalid-'));
        const project = { branch: 'main', rootPath };
        const origin = { kind: 'project' };
        const reference = 'design/activity/project.json#conversation=conversation-1';
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', origin, waitingConversation());

            await expect(splitActivityConversation(project, reference, 'missing', []))
                .rejects.toThrow('Agent conversation message not found: missing');
            await expect(splitActivityConversation(project, 'invalid-reference', 'message-1', []))
                .rejects.toThrow('Invalid conversation activity reference: invalid-reference');
            await expect(splitActivityConversation(
                project,
                'design/activity/project.json#conversation=missing-conversation',
                'message-1',
                [],
            )).rejects.toThrow('Activity conversation not found: missing-conversation');
            await upsertActivityConversation(project, 'design', origin, { ...waitingConversation(), status: 'running', timer: { elapsedMs: 0, runningStartedAt: terminalTime } });
            await expect(splitActivityConversation(project, reference, 'message-1', []))
                .rejects.toThrow(`Cannot split a running agent conversation: ${reference}`);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('queues split with concurrent updates to same activity file', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-split-queue-'));
        const project = { branch: 'main', rootPath };
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        const reference = 'design/activity/card__card-1.json#conversation=conversation-1';
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', origin, { ...waitingConversation(), cardInternalId: 'card-1' });

            const [split] = await Promise.all([
                splitActivityConversation(project, reference, 'message-1', []),
                updateCardActionSettings(project, 'design', 'card-1', 'review', selection('codex', 'gpt-5.5', 'high')),
            ]);
            const activity = await readActivityFile(join(rootPath, 'design', 'activity', 'card__card-1.json'), origin);

            expect(activity.actionSettings.review).toEqual(selection('codex', 'gpt-5.5', 'high'));
            expect(activity.conversations.map(({ id }) => id)).toEqual(['conversation-1', split.id]);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('round-trips Codex sub-agent ownership through the activity file', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-sub-agent-'));
        const project = { branch: 'main', id: 'local', rootPath };
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        const collaborationCall = {
            content: 'investigate', id: 'event-1', kind: 'event', label: 'Collaboration: wait',
            providerItemId: 'wait-1', runningSubThreads: 2, status: 'inProgress',
            timestamp: '2026-08-04T10:02:00.000Z', type: 'collabAgentToolCall',
        };
        const childMessage = {
            content: 'found it', id: 'event-2', kind: 'event', label: 'wait', parentItemId: 'wait-1',
            providerItemId: 'child-message', status: 'completed',
            timestamp: '2026-08-04T10:03:00.000Z', type: 'agentMessage',
        };
        try {
            await mkdir(join(rootPath, '.git'));
            const activityPath = await ensureActivityFile(project, 'design', origin);
            const conversation = {
                ...waitingConversation(),
                cardInternalId: 'card-1',
                entries: [collaborationCall, childMessage],
            };
            await upsertActivityConversation(project, 'design', origin, conversation);

            const [loaded] = await loadActivityConversations(project, activityPath);

            expect(loaded.entries).toEqual([collaborationCall, childMessage]);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('round-trips a pending agent question through the activity file', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-question-'));
        const project = { branch: 'main', id: 'local', rootPath };
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        const questionEntry = {
            content: '',
            id: 'run-1-question-1',
            kind: 'event',
            questions: [{
                header: 'Scope',
                id: 'choice',
                isSecret: false,
                options: [{ description: 'only the failing test', label: 'Narrow' }],
                question: 'How wide should the fix be?',
            }],
            timestamp: '2026-08-04T10:02:00.000Z',
            type: 'agentQuestion',
        };
        try {
            await mkdir(join(rootPath, '.git'));
            const activityPath = await ensureActivityFile(project, 'design', origin);
            const conversation = { ...waitingConversation(), cardInternalId: 'card-1', entries: [questionEntry] };
            await upsertActivityConversation(project, 'design', origin, conversation);

            const [loaded] = await loadActivityConversations(project, activityPath);

            expect(loaded.entries).toEqual([questionEntry]);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('rejects malformed persisted agent question metadata', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-question-invalid-'));
        const project = { branch: 'main', id: 'local', rootPath };
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        const malformedQuestionEntry = {
            content: '',
            id: 'run-1-question-1',
            kind: 'event',
            questions: [{ id: 'choice', question: 'Missing header' }],
            timestamp: '2026-08-04T10:02:00.000Z',
            type: 'agentQuestion',
        };
        try {
            await mkdir(join(rootPath, '.git'));
            await ensureActivityFile(project, 'design', origin);
            const conversation = {...waitingConversation(), cardInternalId: 'card-1', entries: [malformedQuestionEntry]};

            await expect(upsertActivityConversation(project, 'design', origin, conversation))
                .rejects.toThrow('invalid event.questions[0]');
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('dismisses a restored question by appending one dismissal entry after it', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-question-dismiss-'));
        const project = { branch: 'main', id: 'local', rootPath };
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        const questionEntry = {
            content: '',
            id: 'run-1-question-1',
            kind: 'event',
            questions: [{ header: 'Scope', id: 'choice', question: 'How wide should the fix be?' }],
            sequence: 4,
            timestamp: '2026-08-04T10:02:00.000Z',
            type: 'agentQuestion',
        };
        try {
            await mkdir(join(rootPath, '.git'));
            const activityPath = await ensureActivityFile(project, 'design', origin);
            const conversation = { ...waitingConversation(), cardInternalId: 'card-1', entries: [questionEntry] };
            await upsertActivityConversation(project, 'design', origin, conversation);
            const reference = `${activityPath}#conversation=conversation-1`;

            const updated = await dismissWaitingActivityConversationQuestions(project, reference);

            expect(updated.entries.map(({ type }) => type)).toEqual(['agentQuestion', 'questionsDismissed']);
            expect(updated.entries[1]).toEqual(expect.objectContaining({ label: 'Questions dismissed', sequence: 5 }));
            const [reloaded] = await loadActivityConversations(project, activityPath);
            expect(reloaded.entries.map(({ type }) => type)).toEqual(['agentQuestion', 'questionsDismissed']);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('refuses to dismiss questions of a conversation that no longer waits for input', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-question-settled-'));
        const project = { branch: 'main', id: 'local', rootPath };
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        try {
            await mkdir(join(rootPath, '.git'));
            const activityPath = await ensureActivityFile(project, 'design', origin);
            const conversation = {
                ...waitingConversation(),
                cardInternalId: 'card-1',
                completedAt: terminalTime,
                status: 'completed',
            };
            await upsertActivityConversation(project, 'design', origin, conversation);
            const reference = `${activityPath}#conversation=conversation-1`;

            await expect(dismissWaitingActivityConversationQuestions(project, reference))
                .rejects.toThrow('no longer waiting for input');
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('rejects unsafe activity-file paths', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-unsafe-'));
        const project = { branch: 'main', id: 'local', rootPath };
        try {
            await mkdir(join(rootPath, '.git'));

            await expect(loadActivityConversations(project, '../outside.json')).rejects.toThrow('escapes project root');
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('migrates legacy activity in memory without writing during a read', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-migration-'));
        const filePath = join(rootPath, 'project.json');
        const conversation = waitingConversation();
        const legacyRecord = {
            commits: [], completedAt: terminalTime, conversationIds: [conversation.id],
            history: { agent: 'codex', completedAt: terminalTime, output: 'answer', prompt: 'question', status: 'completed' },
            origin: { kind: 'project' }, rootActionId: conversation.actionId, rootActionLabel: 'Review', runId: 'run-1',
            startedAt: conversation.startedAt, status: 'completed',
        };
        delete conversation.viewed;
        try {
            await writeFile(filePath, JSON.stringify({ conversations: [conversation], origin: { kind: 'project' }, records: [legacyRecord], version: 1 }));

            await expect(readActivityFile(filePath, { kind: 'project' }))
                .resolves.toMatchObject({ origin: { kind: 'project' }, version: 5 });
            expect(JSON.parse(await readFile(filePath, 'utf8'))).toEqual({conversations: [conversation], origin: { kind: 'project' }, records: [legacyRecord], version: 1});
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('leaves legacy activity untouched when concurrent migration-aware readers race', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-migration-race-'));
        const filePath = join(rootPath, 'project.json');
        const conversation = waitingConversation();
        const legacyRecord = {
            commits: [], completedAt: terminalTime, conversationIds: [conversation.id],
            history: { agent: 'codex', completedAt: terminalTime, output: 'answer', prompt: 'question', status: 'completed' },
            origin: { kind: 'project' }, rootActionId: conversation.actionId, rootActionLabel: 'Review', runId: 'run-1',
            startedAt: conversation.startedAt, status: 'completed',
        };
        const rename = vi.spyOn(fs.promises, 'rename');
        try {
            await writeFile(filePath, JSON.stringify({ conversations: [conversation], origin: { kind: 'project' }, records: [legacyRecord], version: 1 }));

            const results = await Promise.allSettled([
                readActivityFile(filePath, { kind: 'project' }),
                readActivityFile(filePath, { kind: 'project' }),
                readActivityFile(filePath, { kind: 'project' }),
            ]);

            expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
            expect(rename).not.toHaveBeenCalled();
            await expect(readdir(rootPath)).resolves.toEqual(['project.json']);
        } finally {
            rename.mockRestore();
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('updates one card action setting without replacing conversations or other action settings', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-action-settings-'));
        const project = { branch: 'main', rootPath };
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        const firstSettings = selection('codex', 'gpt-5', 'high');
        const secondSettings = selection('claude', 'sonnet', 'none', 'approve-for-me');
        const conversation = { ...waitingConversation(), cardInternalId: 'card-1' };
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', origin, conversation);
            await updateCardActionSettings(project, 'design', 'card-1', 'review', firstSettings);
            await updateCardActionSettings(project, 'design', 'card-1', 'build', secondSettings);
            const persisted = JSON.parse(await readFile(join(rootPath, 'design', 'activity', 'card__card-1.json'), 'utf8'));

            expect(persisted.actionSettings).toEqual({ build: secondSettings, review: firstSettings });
            expect(persisted.conversations).toHaveLength(1);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('serializes concurrent updates after version-4 migration without losing fields', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-version-four-update-race-'));
        const project = { branch: 'main', rootPath };
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        const activityPath = join(rootPath, 'design', 'activity', 'card__card-1.json');
        const conversation = { ...waitingConversation(), cardInternalId: 'card-1' };
        const reviewSettings = { agent: 'codex', model: 'gpt-5.5', permissionMode: 'ask-for-approval', thinkingLevel: 'high' };
        try {
            await mkdir(join(rootPath, '.git'));
            await mkdir(join(rootPath, 'design', 'activity'), { recursive: true });
            await writeFile(activityPath, JSON.stringify({
                actionSettings: { review: reviewSettings },
                conversations: [conversation],
                origin,
                records: [],
                version: 4,
            }));

            await Promise.all([
                updateCardActionSettings(project, 'design', 'card-1', 'build', selection('claude', 'sonnet', 'none')),
                updateActivityConversationViewed(project, 'design/activity/card__card-1.json#conversation=conversation-1', false),
            ]);

            const persisted = JSON.parse(await readFile(activityPath, 'utf8'));
            expect(persisted).toMatchObject({
                actionSettings: {
                    build: selection('claude', 'sonnet', 'none'),
                    review: selection('codex', 'gpt-5.5', 'high'),
                },
                conversations: [{ id: 'conversation-1', viewed: false }],
                origin,
                version: 5,
            });
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('serializes settings, conversation, history, and viewed-state writes without losing fields', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-action-settings-race-'));
        const project = { branch: 'main', rootPath };
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        const settings = selection('codex', 'gpt-5', 'high');
        const conversation = { ...waitingConversation(), cardInternalId: 'card-1' };
        const secondConversation = { ...conversation, id: 'conversation-2', title: 'Second' };
        const reference = 'design/activity/card__card-1.json#conversation=conversation-1';
        const record = {
            commits: [], completedAt: terminalTime, conversationIds: [],
            details: { command: 'build', output: 'done', type: 'command' }, origin,
            rootActionId: 'build', rootActionLabel: 'Build', runId: 'run-1',
            startedAt: conversation.startedAt, status: 'completed',
        };
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', origin, conversation);
            await Promise.all([
                updateCardActionSettings(project, 'design', 'card-1', 'review', settings),
                upsertActivityConversation(project, 'design', origin, secondConversation),
                appendActionActivity(project, 'design', origin, record),
                updateActivityConversationViewed(project, reference, false),
            ]);
            const persisted = JSON.parse(await readFile(join(rootPath, 'design', 'activity', 'card__card-1.json'), 'utf8'));

            expect(persisted.actionSettings.review).toEqual(settings);
            expect(persisted.conversations).toHaveLength(2);
            expect(persisted.conversations.find(({ id }) => id === conversation.id).viewed).toBe(false);
            expect(persisted.records).toEqual([record]);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('keeps an unwritten activity for the next write instead of losing it', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-write-failure-'));
        const activityFolder = join(rootPath, 'design', 'activity');
        const project = { branch: 'main', rootPath };
        const seed = { ...waitingConversation(), id: 'conversation-seed', title: 'Seed' };
        const unwritten = { ...waitingConversation(), id: 'conversation-unwritten', title: 'Unwritten' };
        const recovered = { ...waitingConversation(), id: 'conversation-recovered', title: 'Recovered' };
        const rename = vi.spyOn(fs.promises, 'rename');
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', { kind: 'project' }, seed);

            rename.mockClear();
            rename.mockRejectedValue(Object.assign(new Error('rename failed'), { code: 'EPERM' }));
            await expect(upsertActivityConversation(project, 'design', { kind: 'project' }, unwritten))
                .rejects.toThrow('rename failed');
            expect(rename).toHaveBeenCalledTimes(5);
            expect((await readdir(activityFolder)).filter((name) => name.endsWith('.tmp'))).toEqual([]);

            rename.mockRestore();
            await upsertActivityConversation(project, 'design', { kind: 'project' }, recovered);
            const persisted = JSON.parse(await readFile(join(activityFolder, 'project.json'), 'utf8'));

            expect(persisted.conversations.map(({ id }) => id)).toEqual([seed.id, unwritten.id, recovered.id]);
        } finally {
            rename.mockRestore();
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('retries a locked rename while preserving the existing activity file', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-rename-retry-'));
        const activityFolder = join(rootPath, 'design', 'activity');
        const filePath = join(activityFolder, 'project.json');
        const project = { branch: 'main', rootPath };
        const seed = { ...waitingConversation(), id: 'conversation-seed', title: 'Seed' };
        const added = { ...waitingConversation(), id: 'conversation-added', title: 'Added' };
        const originalRename = fs.promises.rename.bind(fs.promises);
        const rename = vi.spyOn(fs.promises, 'rename');
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', { kind: 'project' }, seed);
            const originalContent = await readFile(filePath, 'utf8');
            rename.mockClear();
            rename.mockImplementationOnce(async () => {
                expect(await readFile(filePath, 'utf8')).toBe(originalContent);
                throw Object.assign(new Error('file is locked'), { code: 'EPERM' });
            });
            rename.mockImplementation(originalRename);

            await upsertActivityConversation(project, 'design', { kind: 'project' }, added);
            const persisted = JSON.parse(await readFile(filePath, 'utf8'));

            expect(rename).toHaveBeenCalledTimes(2);
            expect(persisted.conversations.map(({ id }) => id)).toEqual([seed.id, added.id]);
        } finally {
            rename.mockRestore();
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('lists conversation references without routing activity JSON through markdown loading', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-project-activity-'));
        const project = { branch: 'main', rootPath };
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', { kind: 'project' }, {
                completedAt: '2026-07-21T10:01:00.000Z',
                contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 },
                entries: [],
                id: 'conversation-1',
                providerSessions: [],
                startedAt: '2026-07-21T10:00:00.000Z',
                status: 'completed',
                title: 'Project run',
                viewed: true,
            });

            await expect(listAgentConversationReferences(project, 'design')).resolves.toEqual([
                'design/activity/project.json#conversation=conversation-1',
            ]);
            const persisted = JSON.parse(await readFile(join(rootPath, 'design', 'activity', 'project.json'), 'utf8'));
            expect(persisted.conversations[0]).toHaveProperty('entries');
            expect(persisted.conversations[0].contextWindowUsage).toEqual({ capacityTokens: 258_400, usedTokens: 42_000 });
            expect(persisted.conversations[0]).not.toHaveProperty('messages');
            expect(persisted.conversations[0]).not.toHaveProperty('events');
            await expect(loadActivityConversation(
                project,
                'design/activity/project.json#conversation=conversation-1',
            )).resolves.toMatchObject({ contextWindowUsage: { capacityTokens: 258_400, usedTokens: 42_000 } });
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('updates only targeted conversation viewed state', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-view-conversation-'));
        const project = { branch: 'main', rootPath };
        const reference = 'design/activity/project.json#conversation=conversation-1';
        const source = waitingConversation();
        const untouched = { ...waitingConversation(), id: 'conversation-2', title: 'Untouched' };
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', { kind: 'project' }, source);
            await upsertActivityConversation(project, 'design', { kind: 'project' }, untouched);

            const updated = await updateActivityConversationViewed(project, reference, false);
            const persisted = JSON.parse(await readFile(join(rootPath, 'design', 'activity', 'project.json'), 'utf8'));

            expect(updated).toMatchObject({ id: source.id, path: reference, viewed: false });
            expect(persisted.conversations.find(({ id }) => id === source.id).viewed).toBe(false);
            expect(persisted.conversations.find(({ id }) => id === untouched.id).viewed).toBe(true);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('persists the for-each checkpoint only on the targeted conversation', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-progress-conversation-'));
        const project = { branch: 'main', rootPath };
        const reference = 'design/activity/project.json#conversation=conversation-1';
        const forEach = {
            failurePolicy: 'logAndContinue', fileName: 'records.json', mode: 'addPrompt', recordsPerBatch: 1,
            startIndex: 2, stepByStep: false, value: ['zero', 'one', 'two'],
        };
        const source = { ...waitingConversation(), forEach: { ...forEach, startIndex: 0 } };
        const untouched = { ...waitingConversation(), id: 'conversation-2', title: 'Untouched' };
        const forEachProgress = { processedCount: 2, totalCount: 5 };
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', { kind: 'project' }, source);
            await upsertActivityConversation(project, 'design', { kind: 'project' }, untouched);

            const updated = await updateActivityConversationForEachCheckpoint(project, reference, forEachProgress, forEach);
            const persisted = JSON.parse(await readFile(join(rootPath, 'design', 'activity', 'project.json'), 'utf8'));
            const reloaded = await loadActivityConversation(project, reference);

            expect(updated).toMatchObject({ forEach, forEachProgress, id: source.id, path: reference });
            expect(persisted.conversations.find(({ id }) => id === source.id)).toMatchObject({ forEach, forEachProgress });
            expect(reloaded).toMatchObject({ forEach, forEachProgress });
            expect(persisted.conversations.find(({ id }) => id === untouched.id)).not.toHaveProperty('forEachProgress');
            expect(persisted.conversations.find(({ id }) => id === untouched.id)).not.toHaveProperty('forEach');
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('preserves latest stored viewed state when stale checkpoint is queued afterward', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-view-checkpoint-race-'));
        const project = { branch: 'main', rootPath };
        const reference = 'design/activity/project.json#conversation=conversation-1';
        const source = waitingConversation();
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', { kind: 'project' }, source);

            await Promise.all([
                updateActivityConversationViewed(project, reference, false),
                upsertActivityConversation(project, 'design', { kind: 'project' }, { ...source, entries: [] }),
            ]);

            await expect(loadActivityConversation(project, reference)).resolves.toMatchObject({ viewed: false });
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it.each(['completed', 'cancelled'])('atomically closes a waiting conversation as %s', async (status) => {
        vi.useFakeTimers();
        vi.setSystemTime(terminalTime);
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-close-conversation-'));
        const project = { branch: 'main', rootPath };
        const reference = 'design/activity/project.json#conversation=conversation-1';
        const source = waitingConversation();
        const untouched = {
            ...waitingConversation(),
            completedAt: '2026-08-03T09:00:00.000Z',
            id: 'conversation-2',
            status: 'completed',
            title: 'Untouched',
        };
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', { kind: 'project' }, source);
            await upsertActivityConversation(project, 'design', { kind: 'project' }, untouched);
            const persistedBefore = JSON.parse(await readFile(join(rootPath, 'design', 'activity', 'project.json'), 'utf8'));

            const updated = await closeWaitingActivityConversation(project, reference, status);
            const persisted = JSON.parse(await readFile(join(rootPath, 'design', 'activity', 'project.json'), 'utf8'));

            expect(updated).toEqual({ ...source, completedAt: terminalTime, hasExplicitTitle: true, path: reference, status });
            expect(persisted.conversations).toEqual(persistedBefore.conversations.map((conversation) => (
                conversation.id === source.id ? { ...conversation, completedAt: terminalTime, status } : conversation
            )));
            await expect(loadActivityConversation(project, reference)).resolves.toEqual(updated);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it.each(['completed', 'running'])('rejects stale %s state without changing persisted data', async (sourceStatus) => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-stale-conversation-'));
        const project = { branch: 'main', rootPath };
        const reference = 'design/activity/project.json#conversation=conversation-1';
        const source = {
            ...waitingConversation(),
            completedAt: sourceStatus === 'completed' ? terminalTime : null,
            status: sourceStatus,
        };
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', { kind: 'project' }, source);
            const filePath = join(rootPath, 'design', 'activity', 'project.json');
            const persistedBefore = JSON.parse(await readFile(filePath, 'utf8'));

            await expect(closeWaitingActivityConversation(project, reference, 'cancelled'))
                .rejects.toThrow(`Agent conversation is no longer waiting for input: ${reference}`);
            const persisted = JSON.parse(await readFile(filePath, 'utf8'));
            expect(persisted).toEqual(persistedBefore);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('rejects missing and malformed conversation references', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-invalid-conversation-reference-'));
        const project = { branch: 'main', rootPath };
        try {
            await mkdir(join(rootPath, '.git'));

            await expect(closeWaitingActivityConversation(project, '', 'completed'))
                .rejects.toThrow('Missing agent conversation reference');
            await expect(closeWaitingActivityConversation(project, 'not-an-activity-reference', 'completed'))
                .rejects.toThrow();
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('compacts explicit current and released activity paths once without changing unrelated data', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-compaction-'));
        const project = { branch: 'main', rootPath };
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        const currentPath = join('design', 'activity', 'card__card-1.json');
        const releasedPath = join('releases', 'v1', 'design', 'activity', 'card__released.json');
        const oversizedResult = `${'start'.repeat(1_000)}${'middle'.repeat(1_000)}${'end'.repeat(1_000)}`;
        const conversation = {
            ...waitingConversation(),
            cardInternalId: 'card-1',
            entries: [{
                command: 'npm test',
                content: 'short',
                id: 'command-1',
                kind: 'event',
                output: 'short',
                status: 'completed',
                timestamp: '2026-08-04T10:02:00.000Z',
                type: 'commandExecution',
            }, {
                content: 'query input',
                id: 'tool-1',
                kind: 'event',
                output: 'short',
                status: 'completed',
                timestamp: '2026-08-04T10:03:00.000Z',
                type: 'mcpToolCall',
            }],
        };
        const record = {
            commits: [], completedAt: terminalTime, conversationIds: [],
            details: { command: 'build', output: 'done', type: 'command' }, origin,
            rootActionId: 'build', rootActionLabel: 'Build', runId: 'run-1',
            startedAt: conversation.startedAt, status: 'completed',
        };
        try {
            await mkdir(join(rootPath, '.git'));
            await upsertActivityConversation(project, 'design', origin, conversation);
            await appendActionActivity(project, 'design', origin, record);
            const currentFilePath = join(rootPath, currentPath);
            const before = JSON.parse(await readFile(currentFilePath, 'utf8'));
            before.conversations[0].entries[0].content = oversizedResult;
            before.conversations[0].entries[0].output = oversizedResult;
            before.conversations[0].entries[1].output = oversizedResult;
            await writeFile(currentFilePath, `${JSON.stringify(before, null, 2)}\n`);
            await mkdir(join(rootPath, 'releases', 'v1', 'design', 'activity'), { recursive: true });
            const releasedActivity = {
                actionSettings: {}, conversations: [],
                origin: { cardInternalId: 'released', kind: 'card' }, records: [], version: 5,
            };
            await writeFile(join(rootPath, releasedPath), `${JSON.stringify(releasedActivity, null, 2)}\n`);

            const first = await compactActivityFiles(project, [currentPath, releasedPath]);
            const after = JSON.parse(await readFile(currentFilePath, 'utf8'));
            const firstContent = await readFile(currentFilePath, 'utf8');
            const second = await compactActivityFiles(project, [currentPath]);

            expect(first.map(({ changed, path, status }) => ({ changed, path, status }))).toEqual([
                { changed: true, path: currentPath, status: 'valid' },
                { changed: false, path: releasedPath, status: 'valid' },
            ]);
            expect(after).toEqual({
                ...before,
                conversations: [{
                    ...before.conversations[0],
                    entries: [{
                        ...before.conversations[0].entries[0],
                        content: boundedAgentResult(oversizedResult),
                        output: undefined,
                    }, {
                        ...before.conversations[0].entries[1],
                        output: boundedAgentResult(oversizedResult),
                    }],
                }],
            });
            expect(second[0]).toMatchObject({ changed: false, path: currentPath, status: 'valid' });
            expect(await readFile(currentFilePath, 'utf8')).toBe(firstContent);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('reports malformed and future activity without partially rewriting either file', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-compaction-invalid-'));
        const project = { branch: 'main', rootPath };
        const malformedPath = join('design', 'activity', 'card__malformed.json');
        const futurePath = join('design', 'activity', 'card__future.json');
        const malformedContent = '{broken';
        const futureContent = JSON.stringify({ version: 6 });
        try {
            await mkdir(join(rootPath, '.git'));
            await mkdir(join(rootPath, 'design', 'activity'), { recursive: true });
            await writeFile(join(rootPath, malformedPath), malformedContent);
            await writeFile(join(rootPath, futurePath), futureContent);

            const results = await compactActivityFiles(project, [malformedPath, futurePath]);

            expect(results.map(({ changed, status }) => ({ changed, status }))).toEqual([
                { changed: true, status: 'repaired' },
                { changed: false, status: 'future' },
            ]);
            expect(await readFile(join(rootPath, malformedPath), 'utf8')).toBe(malformedContent);
            expect(await readFile(join(rootPath, futurePath), 'utf8')).toBe(futureContent);
        } finally {
            await rm(rootPath, { force: true, recursive: true });
        }
    });
});

describe('activity writes and the project lock', () => {
    it('can defer marking an ordered activity write for project persistence', async () => {
        const mark = vi.spyOn(uncommittedProjectWrites, 'mark');
        try {
            await queueActivityUpdate(
                'C:/repo', 'C:/repo/design/activity/project.json', async () => undefined, { markProjectWrite: false },
            );

            expect(mark).not.toHaveBeenCalled();
        } finally {
            mark.mockRestore();
        }
    });

    it('leaves for-each failure events deferred until final run activity', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-loop-failure-'));
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        const project = { branch: 'main', rootPath };
        try {
            await mkdir(join(rootPath, '.git'));
            const conversation = { ...waitingConversation(), cardInternalId: 'card-1', cardPath: 'design/card.md' };
            await upsertActivityConversation(project, 'design', origin, conversation);
            const mark = vi.spyOn(uncommittedProjectWrites, 'mark');

            await appendActivityConversationEvent(
                project,
                'design/activity/card__card-1.json#conversation=conversation-1',
                {
                    content: 'For-each record 1 failed: failed', id: 'loop-failure-1', kind: 'event',
                    timestamp: terminalTime, type: 'loopFailure',
                },
            );

            expect(mark).not.toHaveBeenCalled();
            mark.mockRestore();
        } finally {
            vi.restoreAllMocks();
            await rm(rootPath, { force: true, recursive: true });
        }
    });

    it('runs an activity write queued during a project-lock operation after that operation resolves', async () => {
        const calls = [];
        const releaseHeld = deferred();
        const held = projectOperationCoordinator.run('C:/held-activity-repo', async () => {
            calls.push('held-start');
            await releaseHeld.promise;
            calls.push('held-end');
        });
        const write = queueActivityUpdate('C:/held-activity-repo', 'C:/held-activity-repo/design/activity/project.json', async () => {
            calls.push('write');
        });
        await new Promise((resolve) => { setTimeout(resolve, 0); });

        expect(calls).toEqual(['held-start']);
        releaseHeld.resolve();
        await Promise.all([held, write]);
        expect(calls).toEqual(['held-start', 'held-end', 'write']);
    });

    it('appends system activity without waiting for the project lock', async () => {
        const rootPath = await mkdtemp(join(tmpdir(), 'md2-activity-now-'));
        const releaseHeld = deferred();
        const origin = { cardInternalId: 'card-1', kind: 'card' };
        const record = { commits: [], completedAt: terminalTime, label: 'Integrated', origin, type: 'system' };
        try {
            await mkdir(join(rootPath, '.git'));
            const held = projectOperationCoordinator.run(rootPath, () => releaseHeld.promise);

            const result = await appendSystemActivityNow({ branch: 'main', rootPath }, 'design', origin, record);

            expect(result.relativePath).toBe('design/activity/card__card-1.json');
            expect(result.activity.records).toHaveLength(1);
            releaseHeld.resolve();
            await held;
        } finally {
            releaseHeld.resolve();
            await rm(rootPath, { force: true, recursive: true });
        }
    });
});
