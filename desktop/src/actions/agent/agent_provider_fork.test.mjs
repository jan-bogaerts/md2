import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
    buildClaudeForkCommand,
    forkClaudeProviderSession,
    forkCodexProviderSession,
} = require('./agent_provider_fork');

describe('agent provider fork', () => {
    it('forks Codex thread through selected provider turn', async () => {
        const process = {
            request: vi.fn()
                .mockResolvedValueOnce({})
                .mockResolvedValueOnce({ thread: { id: 'thread-split' } }),
            write: vi.fn(),
        };

        await expect(forkCodexProviderSession(process, 'thread-source', 'turn-2')).resolves.toBe('thread-split');
        expect(process.request).toHaveBeenNthCalledWith(1, 'initialize', {capabilities: { experimentalApi: true }, clientInfo: { name: 'md2', version: '1' }});
        expect(process.request).toHaveBeenNthCalledWith(2, 'thread/fork', {lastTurnId: 'turn-2', threadId: 'thread-source'});
    });

    it('starts native Claude fork without adding a transcript turn', async () => {
        const process = { waitForClaudeSession: vi.fn(async () => 'claude-split'), write: vi.fn() };

        await expect(forkClaudeProviderSession(process, 'claude-source', '')).resolves.toBe('claude-split');
        expect(process.write).toHaveBeenCalledWith({request: { subtype: 'initialize' }, request_id: 'md2-fork-initialize', type: 'control_request'});
        expect(process.waitForClaudeSession).toHaveBeenCalledWith(false);
        expect(buildClaudeForkCommand(['claude', '--print'], 'claude-source')).toEqual([
            'claude', '--print', '--resume', 'claude-source', '--fork-session',
        ]);
    });

    it('imports truncated md2 transcript into new Claude session before returning it', async () => {
        const process = { waitForClaudeSession: vi.fn(async () => 'claude-split'), write: vi.fn() };

        await expect(forkClaudeProviderSession(process, null, '[User]\n\nFirst')).resolves.toBe('claude-split');
        expect(process.write).toHaveBeenCalledWith({
            message: {
                content: expect.stringContaining('[User]\n\nFirst'),
                role: 'user',
            },
            type: 'user',
        });
        expect(process.waitForClaudeSession).toHaveBeenCalledWith(true);
    });
});
