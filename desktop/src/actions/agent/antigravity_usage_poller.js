const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const TIMEOUT_MS = 30_000;
const MIN_INTERVAL_MS = 10_000;

class AntigravityUsagePoller {
    constructor({ onRuntimeEvent, execute = promisify(execFile), now = Date.now }) {
        this.onRuntimeEvent = onRuntimeEvent;
        this.execute = execute;
        this.now = now;
        this.controller = new AbortController();
        this.nextPoll = 0;
    }

    requestPoll(request) {
        if (this.controller.signal.aborted || this.pending || this.now() < this.nextPoll) return;
        this.nextPoll = this.now() + MIN_INTERVAL_MS;
        this.pending = this.poll(request);
    }

    async poll({ cwd, env, executable, observedAt = this.now(), onRuntimeEvent = this.onRuntimeEvent }) {
        const { signal } = this.controller;
        let event;
        try {
            const options = { cwd, env, signal, timeout: TIMEOUT_MS, windowsHide: true };
            const { stdout } = await this.execute(executable, ['usage', '--json'], options);
            event = { kind: 'snapshot', observedAt, payload: JSON.parse(stdout) };
        } catch (error) {
            if (!signal.aborted) console.error('Antigravity usage poll failed', error instanceof Error ? error.message : String(error));
            event = { kind: 'unavailable', observedAt };
        }
        try {
            if (!signal.aborted) await onRuntimeEvent(event);
        } catch (error) {
            console.error('Antigravity usage publication failed', error);
        } finally {
            this.pending = null;
        }
    }

    async stop() {
        this.controller.abort();
        await this.pending;
    }
}

module.exports = { AntigravityUsagePoller };
