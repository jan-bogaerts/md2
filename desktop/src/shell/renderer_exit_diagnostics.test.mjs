import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { registerRendererExitDiagnostics } = require('./renderer_exit_diagnostics');

describe('registerRendererExitDiagnostics', () => {
    it.each([true, false])('logs reason, exit code and active action run state %s', (actionRunActive) => {
        const webContents = new EventEmitter();
        const log = vi.fn();
        registerRendererExitDiagnostics(webContents, { hasActiveActionRun: () => actionRunActive, log });

        const details = { exitCode: -36861, prompt: 'secret prompt', reason: 'oom' };
        webContents.emit('render-process-gone', {}, details);

        expect(log).toHaveBeenCalledOnce();
        expect(log.mock.calls[0][1]).toEqual({ actionRunActive, exitCode: -36861, reason: 'oom' });
        expect(JSON.stringify(log.mock.calls[0])).not.toContain('secret prompt');
    });
});
