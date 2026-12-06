const crossSpawn = require('cross-spawn');
const { JsonLineBuffer } = require('./agent_event_utils');
const { terminateProcessTree } = require('../process_tree');

const CODEX_RESET_TIMEOUT_MS = 20_000;
const INITIALIZE_REQUEST_ID = 1;
const CONSUME_REQUEST_ID = 2;
const READ_REQUEST_ID = 3;
const REFRESH_OUTCOMES = new Set(['reset', 'alreadyRedeemed']);
const VALID_OUTCOMES = new Set(['reset', 'nothingToReset', 'noCredit', 'alreadyRedeemed']);

function writeJsonLine(stream, message) {
    return new Promise((resolve, reject) => {
        stream.write(`${JSON.stringify(message)}\n`, (error) => {
            if (error) {
                reject(error);
                return;
            }

            resolve();
        });
    });
}

function hasRateLimits(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
    const hasSingleBucket = !!payload.rateLimits && typeof payload.rateLimits === 'object' && !Array.isArray(payload.rateLimits);
    const hasBuckets = !!payload.rateLimitsByLimitId
        && typeof payload.rateLimitsByLimitId === 'object'
        && !Array.isArray(payload.rateLimitsByLimitId)
        && Object.keys(payload.rateLimitsByLimitId).length > 0;

    return hasSingleBucket || hasBuckets;
}

function protocolError(fallbackMessage, error) {
    const message = error?.message;

    return typeof message === 'string' && message.length > 0 ? `${fallbackMessage}: ${message}` : fallbackMessage;
}

/** Consumes one Codex banked reset credit and reads refreshed limits when redemption completed. */
class CodexResetCreditRedeemer {
    constructor(dependencies = {}) {
        this.clearTimeout = dependencies.clearTimeout ?? clearTimeout;
        this.now = dependencies.now ?? Date.now;
        this.setTimeout = dependencies.setTimeout ?? setTimeout;
        this.spawn = dependencies.spawn ?? crossSpawn;
        this.terminateProcessTree = dependencies.terminateProcessTree ?? terminateProcessTree;
        this.timeoutMs = dependencies.timeoutMs ?? CODEX_RESET_TIMEOUT_MS;
        this.child = null;
        this.lineBuffer = null;
        this.outcome = null;
        this.protocolHandling = Promise.resolve();
        this.rejectRedemption = null;
        this.resolveRedemption = null;
        this.settled = false;
        this.timeout = null;
    }

    redeem({ argumentsList = [], creditId, cwd = process.cwd(), env = process.env, executable, idempotencyKey } = {}) {
        if (typeof executable !== 'string' || executable.trim().length === 0) throw new Error('Codex reset requires an executable');
        if (!Array.isArray(argumentsList)) throw new Error('Codex reset requires an argument list');
        if (typeof creditId !== 'string' || creditId.length === 0) throw new Error('Codex reset requires a credit ID');
        if (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0) throw new Error('Codex reset requires an idempotency key');

        const redemption = new Promise((resolve, reject) => {
            this.rejectRedemption = reject;
            this.resolveRedemption = resolve;
        });

        try {
            this.child = this.spawn(executable, [...argumentsList, 'app-server', '--stdio'], {
                cwd,
                detached: process.platform !== 'win32',
                env,
                stdio: ['pipe', 'pipe', 'pipe'],
            });
            this.lineBuffer = new JsonLineBuffer('codex:reset-credit', (line) => this.queueLine(line));
            this.child.stdin?.on('error', () => undefined);
            this.child.stdout?.on('error', () => undefined);
            this.child.stderr?.on('error', () => undefined);
            this.child.stdout?.on('data', (chunk) => this.lineBuffer.push(chunk));
            this.child.stderr?.resume();
            this.child.on('error', (error) => void this.finishFailure(`Codex reset process failed: ${error.message}`));
            this.child.on('close', () => this.handleClose());
            this.timeout = this.setTimeout(() => void this.finishFailure('Codex reset request timed out'), this.timeoutMs);
            void this.sendInitialize();
            this.creditId = creditId;
            this.idempotencyKey = idempotencyKey;
        } catch (error) {
            void this.finishFailure(`Codex reset process failed: ${error instanceof Error ? error.message : String(error)}`);
        }

        return redemption;
    }

    async sendInitialize() {
        try {
            await writeJsonLine(this.child.stdin, {
                id: INITIALIZE_REQUEST_ID,
                method: 'initialize',
                params: {
                    capabilities: { experimentalApi: true },
                    clientInfo: { name: 'md2', version: '1' },
                },
            });
        } catch (error) {
            await this.finishFailure(`Codex reset protocol failed: ${error.message}`);
        }
    }

    queueLine(line) {
        this.protocolHandling = this.protocolHandling
            .then(() => this.handleLine(line))
            .catch((error) => this.finishFailure(`Codex reset protocol failed: ${error.message}`));
    }

    async handleLine(line) {
        const message = JSON.parse(line);
        if (message.id === INITIALIZE_REQUEST_ID) {
            if (message.error || !message.result || typeof message.result !== 'object') {
                await this.finishFailure(protocolError('Codex app-server initialization failed', message.error));
                return;
            }
            await writeJsonLine(this.child.stdin, { method: 'initialized', params: {} });
            await writeJsonLine(this.child.stdin, {
                id: CONSUME_REQUEST_ID,
                method: 'account/rateLimitResetCredit/consume',
                params: { creditId: this.creditId, idempotencyKey: this.idempotencyKey },
            });
            return;
        }
        if (message.id === CONSUME_REQUEST_ID) {
            const outcome = message.result?.outcome;
            if (message.error || !VALID_OUTCOMES.has(outcome)) {
                await this.finishFailure(protocolError('Codex reset request failed', message.error));
                return;
            }
            this.outcome = outcome;
            if (!REFRESH_OUTCOMES.has(outcome)) {
                await this.finishSuccess({ outcome, rateLimits: null });
                return;
            }
            await writeJsonLine(this.child.stdin, { id: READ_REQUEST_ID, method: 'account/rateLimits/read' });
            return;
        }
        if (message.id !== READ_REQUEST_ID) return;
        if (message.error || !hasRateLimits(message.result)) {
            await this.finishFailure(protocolError('Codex limits refresh failed', message.error));
            return;
        }
        await this.finishSuccess({ observedAt: this.now(), outcome: this.outcome, rateLimits: message.result });
    }

    handleClose() {
        this.lineBuffer?.finish();
        void this.protocolHandling.then(() => this.finishFailure('Codex reset process exited before completing'));
    }

    finishFailure(message) {
        return this.finish(null, new Error(message));
    }

    finishSuccess(result) {
        return this.finish(result, null);
    }

    async finish(result, error) {
        if (this.settled) return;
        this.settled = true;
        if (this.timeout) this.clearTimeout(this.timeout);
        this.timeout = null;
        const child = this.child;
        this.child = null;
        const terminate = child ? this.terminateProcessTree(child).catch(() => undefined) : Promise.resolve();
        await terminate;
        if (error) this.rejectRedemption?.(error);
        else this.resolveRedemption?.(result);
        this.rejectRedemption = null;
        this.resolveRedemption = null;
    }
}

module.exports = { CODEX_RESET_TIMEOUT_MS, CodexResetCreditRedeemer };
