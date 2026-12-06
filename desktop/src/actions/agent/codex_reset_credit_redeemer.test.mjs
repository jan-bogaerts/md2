import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { CodexResetCreditRedeemer } = require('./codex_reset_credit_redeemer');

function createChild() {
    const child = new EventEmitter();
    child.exitCode = null;
    child.pid = 42;
    child.signalCode = null;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.writtenData = '';
    child.stdin.on('data', (chunk) => {
        child.writtenData += chunk.toString();
    });

    return child;
}

function writtenMessages(child) {
    return child.writtenData.trim().split('\n').filter((line) => line.length > 0).map((line) => JSON.parse(line));
}

async function initialize(child) {
    await vi.waitFor(() => expect(writtenMessages(child)).toHaveLength(1));
    child.stdout.write(`${JSON.stringify({ id: 1, result: { userAgent: 'codex' } })}\n`);
    await vi.waitFor(() => expect(writtenMessages(child)).toHaveLength(3));
}

describe('CodexResetCreditRedeemer', () => {
    it.each(['reset', 'alreadyRedeemed'])('consumes %s once and reads refreshed limits', async (outcome) => {
        const child = createChild();
        const terminateProcessTree = vi.fn(async () => undefined);
        const redeemer = new CodexResetCreditRedeemer({
            now: () => 55,
            spawn: vi.fn(() => child),
            terminateProcessTree,
        });
        const redemption = redeemer.redeem({
            argumentsList: ['--custom'],
            creditId: 'credit-1',
            cwd: 'C:\\project',
            env: { CODEX_HOME: 'C:\\account' },
            executable: 'codex.cmd',
            idempotencyKey: 'attempt-1',
        });
        await initialize(child);

        expect(writtenMessages(child)).toEqual([
            expect.objectContaining({ id: 1, method: 'initialize' }),
            { method: 'initialized', params: {} },
            {
                id: 2,
                method: 'account/rateLimitResetCredit/consume',
                params: { creditId: 'credit-1', idempotencyKey: 'attempt-1' },
            },
        ]);

        child.stdout.write(`${JSON.stringify({ id: 2, result: { outcome } })}\n`);
        await vi.waitFor(() => expect(writtenMessages(child)).toHaveLength(4));
        expect(writtenMessages(child)[3]).toEqual({ id: 3, method: 'account/rateLimits/read' });
        const rateLimits = { rateLimits: { limitId: 'codex' } };
        child.stdout.write(`${JSON.stringify({ id: 3, result: rateLimits })}\n`);

        await expect(redemption).resolves.toEqual({ observedAt: 55, outcome, rateLimits });
        expect(terminateProcessTree).toHaveBeenCalledWith(child);
    });

    it.each(['nothingToReset', 'noCredit'])('returns %s without reading limits', async (outcome) => {
        const child = createChild();
        const redeemer = new CodexResetCreditRedeemer({
            spawn: vi.fn(() => child),
            terminateProcessTree: vi.fn(async () => undefined),
        });
        const redemption = redeemer.redeem({ creditId: 'credit-1', executable: 'codex', idempotencyKey: 'attempt-1' });
        await initialize(child);
        child.stdout.write(`${JSON.stringify({ id: 2, result: { outcome } })}\n`);

        await expect(redemption).resolves.toEqual({ outcome, rateLimits: null });
        expect(writtenMessages(child)).toHaveLength(3);
    });

    it.each([
        ['protocol error', (child) => child.stdout.write(`${JSON.stringify({ error: { message: 'denied' }, id: 2 })}\n`)],
        ['process failure', (child) => child.emit('error', new Error('spawn failed'))],
        ['malformed output', (child) => child.stdout.write('bad-json\n')],
    ])('rejects and terminates after %s', async (_name, fail) => {
        const child = createChild();
        const terminateProcessTree = vi.fn(async () => undefined);
        const redeemer = new CodexResetCreditRedeemer({ spawn: vi.fn(() => child), terminateProcessTree });
        const redemption = redeemer.redeem({ creditId: 'credit-1', executable: 'codex', idempotencyKey: 'attempt-1' });
        const rejection = expect(redemption).rejects.toThrow(/Codex reset/u);
        if (_name === 'protocol error') await initialize(child);
        fail(child);

        await rejection;
        expect(terminateProcessTree).toHaveBeenCalledWith(child);
    });
});
