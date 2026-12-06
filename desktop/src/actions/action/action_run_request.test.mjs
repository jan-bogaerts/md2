import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { validatePreparePromptRequest, validateStartRequest } = require('./action_run_request');

describe('validateStartRequest', () => {
    it.each(['card', 'diagram', 'file', 'folder', 'project'])('accepts %s context and defaults extraPrompt', (kind) => {
        expect(validateStartRequest({ actionId: 'main', context: { kind } })).toEqual({
            actionId: 'main',
            context: { kind },
            runInput: { accountId: undefined, agent: undefined, command: undefined, conversationId: undefined, continueFrom: undefined, diagramPath: undefined, extraPrompt: '', model: undefined, permissionMode: undefined, startPrompt: undefined, submissionId: undefined, thinkingLevel: undefined, version: undefined },
        });
    });

    it.each([
        [{ actionId: 'main', command: 'whoami', context: { kind: 'project' } }, 'Unsupported action start field: command'],
        [null, 'Missing action start request'],
        [{ context: { kind: 'project' } }, 'Missing actionId'],
        [{ actionId: '', context: { kind: 'project' } }, 'Missing actionId'],
        [{ actionId: 'main' }, 'Missing action context'],
        [{ actionId: 'main', context: { kind: 'unknown' } }, 'Invalid action context kind'],
        [{ actionId: 'main', context: { file: 1, kind: 'file' } }, 'Invalid action context field file'],
        [{ actionId: 'main', context: { kind: 'project' }, runInput: null }, 'Invalid action runInput'],
        [{ actionId: 'main', context: { kind: 'project' }, runInput: { model: 1 } }, 'Invalid action run input model'],
        [{ actionId: 'main', context: { kind: 'project' }, runInput: { startPrompt: 1 } }, 'Invalid action run input startPrompt'],
    ])('rejects invalid request %#', (request, message) => {
        expect(() => validateStartRequest(request)).toThrow(message);
    });

    it('preserves accepted optional strings', () => {
        const runInput = {
            accountId: '11111111-1111-4111-8111-111111111111', agent: 'codex', command: 'npm test', conversationId: 'agent-1', continueFrom: 'log.json',
            diagramPath: 'design/diagrams/output.json', extraPrompt: 'next', model: 'gpt',
            permissionMode: 'approve-for-me', prompt: '', startPrompt: 'Start', submissionId: 'submission-1', thinkingLevel: 'high',
        };

        expect(validateStartRequest({ actionId: 'main', context: { kind: 'project' }, runInput }).runInput).toEqual({ ...runInput, version: undefined });
    });

    it('accepts valid for-each input and rejects invalid settings', () => {
        const forEach = {failurePolicy: 'logAndContinue', fileName: 'records.json', mode: 'addPrompt', value: [{ id: 1 }]};
        const valid = validateStartRequest({ actionId: 'main', context: { kind: 'project' }, runInput: { forEach } });

        expect(valid.runInput.forEach).toEqual({ ...forEach, recordsPerBatch: 1, startIndex: 0, stepByStep: false });
        expect(() => validateStartRequest({
            actionId: 'main', context: { kind: 'project' },
            runInput: { forEach: { ...forEach, mode: 'parallel' } },
        })).toThrow('Invalid action run input forEach.mode');
    });

    it('retains the for-each data path', () => {
        const forEach = { dataPath: 'items', failurePolicy: 'logAndContinue', fileName: 'records.json', mode: 'addPrompt', value: { items: [] } };

        expect(validateStartRequest({ actionId: 'main', context: { kind: 'project' }, runInput: { forEach } }).runInput.forEach)
            .toEqual({ ...forEach, recordsPerBatch: 1, startIndex: 0, stepByStep: false });
    });

    it('retains a valid for-each start index and rejects an invalid one', () => {
        const forEach = { failurePolicy: 'logAndContinue', fileName: 'records.json', mode: 'addPrompt', startIndex: 2, value: [] };

        expect(validateStartRequest({ actionId: 'main', context: { kind: 'project' }, runInput: { forEach } }).runInput.forEach)
            .toEqual({ ...forEach, recordsPerBatch: 1, stepByStep: false });
        expect(() => validateStartRequest({actionId: 'main', context: { kind: 'project' }, runInput: { forEach: { ...forEach, startIndex: -1 } }})).toThrow('Invalid action run input forEach.startIndex');
    });

    it('retains a valid records-per-batch value and rejects an invalid one', () => {
        const forEach = { failurePolicy: 'logAndContinue', fileName: 'records.json', mode: 'compact', recordsPerBatch: 3, value: [] };

        expect(validateStartRequest({ actionId: 'main', context: { kind: 'project' }, runInput: { forEach } }).runInput.forEach)
            .toEqual({ ...forEach, startIndex: 0, stepByStep: false });
        expect(() => validateStartRequest({ actionId: 'main', context: { kind: 'project' }, runInput: { forEach: { ...forEach, recordsPerBatch: 0 } } }))
            .toThrow('Invalid action run input forEach.recordsPerBatch');
    });

    it('accepts free-form versions and rejects blank ones', () => {
        expect(validateStartRequest({ actionId: 'main', context: { kind: 'project' }, runInput: { version: 'candidate 1' } }).runInput.version)
            .toBe('candidate 1');
        expect(() => validateStartRequest({ actionId: 'main', context: { kind: 'project' }, runInput: { version: '  ' } }))
            .toThrow('Version must contain non-whitespace text');
    });

    it('accepts a validated conversation reservation', () => {
        const conversationReservation = {
            activityPath: 'activity.json',
            conversationId: 'agent-1',
            reference: 'activity.json#conversation=agent-1',
        };

        expect(validateStartRequest({ actionId: 'main', context: { kind: 'project' }, conversationReservation }))
            .toMatchObject({ conversationReservation });
    });

    it.each(['accountId', 'agent', 'command', 'conversationId', 'continueFrom', 'diagramPath', 'extraPrompt', 'model', 'permissionMode', 'prompt', 'submissionId', 'thinkingLevel'])('rejects non-string %s', (fieldName) => {
        const request = { actionId: 'main', context: { kind: 'project' }, runInput: { [fieldName]: 1 } };

        expect(() => validateStartRequest(request)).toThrow(`Invalid action run input ${fieldName}`);
    });

    it.each(['accessLevel', 'approvalPolicy'])('rejects obsolete %s', (fieldName) => {
        const request = { actionId: 'main', context: { kind: 'project' }, runInput: { [fieldName]: 'legacy' } };

        expect(() => validateStartRequest(request)).toThrow(`Unsupported action runInput field: ${fieldName}`);
    });

    it('distinguishes absent prompt from an empty prompt override', () => {
        const withoutPrompt = validateStartRequest({ actionId: 'main', context: { kind: 'project' }, runInput: {} });
        const withEmptyPrompt = validateStartRequest({ actionId: 'main', context: { kind: 'project' }, runInput: { prompt: '' } });

        expect(withoutPrompt.runInput).not.toHaveProperty('prompt');
        expect(withEmptyPrompt.runInput).toHaveProperty('prompt', '');
    });
});

describe('validatePreparePromptRequest', () => {
    it('accepts only an action id and validated context', () => {
        expect(validatePreparePromptRequest({ actionId: 'main', context: { file: 'design/F-1.md', kind: 'card' } }))
            .toEqual({ actionId: 'main', context: { file: 'design/F-1.md', kind: 'card' } });
    });

    it('rejects renderer-owned prompt data', () => {
        expect(() => validatePreparePromptRequest({ actionId: 'main', context: { kind: 'project' }, prompt: 'renderer copy' }))
            .toThrow('Unsupported action prompt field: prompt');
    });
});
