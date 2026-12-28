const fs = require('node:fs/promises');
const path = require('node:path');

const { initialAgentAccountId } = require('../../../../shared/agent_accounts.mjs');
const { agentSupports } = require('../../../../shared/agent_provider_capabilities.mjs');
const { findAgentProvider } = require('./providers/agent_provider_registry');
const { ensureInsideRoot } = require('../../git/git_commands');
const { projectKey, projectOperationCoordinator } = require('../../project/project_operation_coordinator');
const { uncommittedProjectWrites } = require('../../project/uncommitted_project_writes');

const CSV_COLUMNS = [
    'recorded_at',
    'record_type',
    'provider',
    'limit_id',
    'window_id',
    'window_duration_minutes',
    'resets_at',
    'input_tokens',
    'cached_input_tokens',
    'output_tokens',
    'reasoning_tokens',
    'total_tokens',
    'used_percent',
    'used_percent_delta',
    'account_id',
];
const CSV_HEADER = CSV_COLUMNS.join(',');
// Files written before account switching lack the trailing account column; their rows belong to the initial account.
const LEGACY_CSV_COLUMNS = CSV_COLUMNS.slice(0, -1);
const LEGACY_CSV_HEADER = LEGACY_CSV_COLUMNS.join(',');
const USAGE_METRICS_FILE = 'usage_metrics.csv';
const RESET_TIMESTAMP_TOLERANCE_MS = 60_000;

function csvValue(value) {
    const text = value === null || value === undefined ? '' : String(value);
    if (!/[",\r\n]/u.test(text)) return text;

    return `"${text.replaceAll('"', '""')}"`;
}

function csvRow(record) {
    return CSV_COLUMNS.map((column) => csvValue(record[column])).join(',');
}

function completeCsvRecord(values) {
    return Object.fromEntries(CSV_COLUMNS.map((column) => [column, values[column] ?? '']));
}

function finishCsvRecord(records, fields, field, valid) {
    records.push({ fields: [...fields, field], valid });
}

/** Parses RFC 4180 records while retaining row validity so malformed history can be skipped. */
function parseCsv(content) {
    const records = [];
    let fields = [];
    let field = '';
    let inQuotes = false;
    let afterQuote = false;
    let valid = true;
    for (let index = 0; index < content.length; index += 1) {
        const character = content[index];
        if (inQuotes) {
            if (character !== '"') {
                field += character;
                continue;
            }
            if (content[index + 1] === '"') {
                field += '"';
                index += 1;
                continue;
            }
            inQuotes = false;
            afterQuote = true;
            continue;
        }
        if (afterQuote) {
            if (character === ',') {
                fields.push(field);
                field = '';
                afterQuote = false;
                continue;
            }
            if (character === '\r' || character === '\n') {
                finishCsvRecord(records, fields, field, valid);
                if (character === '\r' && content[index + 1] === '\n') index += 1;
                fields = [];
                field = '';
                afterQuote = false;
                valid = true;
                continue;
            }
            valid = false;
            afterQuote = false;
        }
        if (character === '"') {
            if (field.length === 0) {
                inQuotes = true;
                continue;
            }
            valid = false;
            field += character;
            continue;
        }
        if (character === ',') {
            fields.push(field);
            field = '';
            continue;
        }
        if (character === '\r' || character === '\n') {
            finishCsvRecord(records, fields, field, valid);
            if (character === '\r' && content[index + 1] === '\n') index += 1;
            fields = [];
            field = '';
            valid = true;
            continue;
        }
        field += character;
    }
    if (inQuotes) valid = false;
    if (fields.length > 0 || field.length > 0 || afterQuote || !valid) finishCsvRecord(records, fields, field, valid);

    return records;
}

function validTimestamp(timestamp) {
    return typeof timestamp === 'number' && Number.isFinite(timestamp);
}

function isoTimestamp(timestamp) {
    if (!validTimestamp(timestamp)) return null;
    try {
        return new Date(timestamp).toISOString();
    } catch {
        return null;
    }
}

function validIsoTimestamp(value) {
    if (typeof value !== 'string') return false;

    return isoTimestamp(Date.parse(value)) === value;
}

/** Token usage applies to every registered provider; account windows only to providers that declare account usage. */
function recordsTokenUsage(provider) {
    return findAgentProvider(provider) !== null;
}

function recordsAccountUsage(provider) {
    return agentSupports(provider, 'accountUsage');
}

function validTokenCount(value) {
    return Number.isSafeInteger(value) && value >= 0;
}

function normalizeTokenUsage(usage) {
    if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
    const values = {
        cachedInputTokens: usage.cachedInputTokens,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.reasoningTokens,
        totalTokens: usage.totalTokens,
    };
    if (!Object.values(values).every(validTokenCount)) return null;
    const calculatedTotal = values.inputTokens + values.cachedInputTokens + values.outputTokens + values.reasoningTokens;
    if (values.totalTokens !== calculatedTotal) return null;

    return values;
}

function accountKey(provider, accountId, limitId, windowId) {
    return `${provider}\u0000${accountId}\u0000${limitId}\u0000${windowId}`;
}

function validAccountId(accountId) {
    return typeof accountId === 'string' && accountId.length > 0;
}

function sameAccountWindow(leftResetTimestamp, rightResetTimestamp) {
    return Math.abs(Date.parse(leftResetTimestamp) - Date.parse(rightResetTimestamp)) <= RESET_TIMESTAMP_TOLERANCE_MS;
}

/** Validates one provider window; providers already report reset times in milliseconds. */
function normalizeAccountWindow({ limitId, resetsAt, usedPercent, windowDurationMinutes, windowId }) {
    if (typeof limitId !== 'string' || limitId.length === 0) return null;
    if (typeof windowId !== 'string' || windowId.length === 0) return null;
    if (!validTimestamp(resetsAt)) return null;
    if (!Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100) return null;
    if (!Number.isFinite(windowDurationMinutes) || windowDurationMinutes <= 0) return null;
    const resetTime = isoTimestamp(resetsAt);
    if (!resetTime) return null;

    return { limitId, resetsAt: resetTime, usedPercent, windowDurationMinutes, windowId };
}

/** Null when any window the provider reports is malformed: a partial measurement would distort the metrics. */
function normalizeAccountWindows(provider, snapshot) {
    const providerWindows = findAgentProvider(provider).usage.metricWindows(snapshot);
    if (!providerWindows) return null;
    const windows = providerWindows.map(normalizeAccountWindow);

    return windows.every((window) => window !== null) ? windows : null;
}

function normalizeAccountSnapshot(provider, snapshot) {
    if (!recordsAccountUsage(provider)) return null;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
    if (snapshot.available !== true || !validTimestamp(snapshot.observedAt)) return null;
    if (!validAccountId(snapshot.accountId)) return null;
    const recordedAt = isoTimestamp(snapshot.observedAt);
    if (!recordedAt) return null;
    const windows = normalizeAccountWindows(provider, snapshot);
    if (!windows || windows.length === 0) return null;
    const windowKeys = windows.map(({ limitId, windowId }) => accountKey(provider, snapshot.accountId, limitId, windowId));
    if (new Set(windowKeys).size !== windows.length) return null;

    return { accountId: snapshot.accountId, recordedAt, windows };
}

function tokenRecord(provider, accountId, usage, recordedAt) {
    return completeCsvRecord({
        account_id: accountId,
        cached_input_tokens: usage.cachedInputTokens,
        input_tokens: usage.inputTokens,
        output_tokens: usage.outputTokens,
        provider,
        reasoning_tokens: usage.reasoningTokens,
        recorded_at: recordedAt,
        record_type: 'token_usage',
        total_tokens: usage.totalTokens,
    });
}

function accountRecord(provider, accountId, window, recordedAt, delta) {
    return completeCsvRecord({
        account_id: accountId,
        limit_id: window.limitId,
        provider,
        recorded_at: recordedAt,
        record_type: 'account_usage',
        resets_at: window.resetsAt,
        used_percent: window.usedPercent,
        used_percent_delta: delta,
        window_duration_minutes: window.windowDurationMinutes,
        window_id: window.windowId,
    });
}

/** Maps one record onto the current columns; a legacy-length record has an empty `account_id`. */
function recordValues(record) {
    if (record.length !== CSV_COLUMNS.length && record.length !== LEGACY_CSV_COLUMNS.length) return null;

    return Object.fromEntries(CSV_COLUMNS.map((column, index) => [column, record[index] ?? '']));
}

/** A row without an account identity belongs to the provider's initial account. */
function recordAccountId(values) {
    return values.account_id === '' ? initialAgentAccountId(values.provider) : values.account_id;
}

function validRestoredAccountRecord(values) {
    if (!values) return false;
    if (values.record_type !== 'account_usage' || !recordsAccountUsage(values.provider)) return false;
    if (!values.limit_id || !values.window_id || !validIsoTimestamp(values.recorded_at)) return false;
    if (!validIsoTimestamp(values.resets_at) || !Number.isFinite(Number(values.used_percent))) return false;
    if (!Number.isFinite(Number(values.window_duration_minutes)) || Number(values.window_duration_minutes) <= 0) return false;
    if (values.used_percent_delta !== '' && !Number.isFinite(Number(values.used_percent_delta))) return false;
    const tokenColumns = ['input_tokens', 'cached_input_tokens', 'output_tokens', 'reasoning_tokens', 'total_tokens'];

    return tokenColumns.every((column) => values[column] === '');
}

function restoreBaselines(records) {
    const baselines = new Map();
    for (const { fields, valid } of records.slice(1)) {
        const values = valid ? recordValues(fields) : null;
        if (!validRestoredAccountRecord(values)) continue;
        const key = accountKey(values.provider, recordAccountId(values), values.limit_id, values.window_id);
        baselines.set(key, { resetsAt: values.resets_at, usedPercent: Number(values.used_percent) });
    }

    return baselines;
}

/** Restores baselines below a current or legacy header; any other header restores none. */
function restoreFileState(content) {
    const records = parseCsv(content);
    const header = records[0]?.valid ? records[0].fields.join(',') : null;
    if (header === CSV_HEADER) return { baselines: restoreBaselines(records), legacyHeader: false };
    if (header === LEGACY_CSV_HEADER) return { baselines: restoreBaselines(records), legacyHeader: true };

    return { baselines: new Map(), legacyHeader: false };
}

function usageMetricsPath(project, projectFolder) {
    if (!project || typeof project !== 'object' || Array.isArray(project)) return null;
    const { rootPath } = project;
    if (typeof rootPath !== 'string' || rootPath.length === 0) return null;
    if (typeof projectFolder !== 'string') return null;
    let projectFolderPath;
    try {
        projectFolderPath = ensureInsideRoot(rootPath, path.resolve(rootPath, projectFolder));
    } catch {
        return null;
    }

    return ensureInsideRoot(rootPath, path.join(projectFolderPath, USAGE_METRICS_FILE));
}

/** Owns append-only project usage metrics, per-file ordering, and persisted account baselines. */
class UsageMetricsService {
    constructor(dependencies = {}) {
        this.appendFile = dependencies.appendFile ?? fs.appendFile;
        this.errorReporter = dependencies.errorReporter ?? (() => undefined);
        this.projectOperationCoordinator = dependencies.projectOperationCoordinator ?? projectOperationCoordinator;
        this.readFile = dependencies.readFile ?? fs.readFile;
        this.uncommittedProjectWrites = dependencies.uncommittedProjectWrites ?? uncommittedProjectWrites;
        this.writeFile = dependencies.writeFile ?? fs.writeFile;
        this.fileStates = new Map();
        this.fileWrites = new Map();
        this.filePath = null;
        this.rootPath = null;
    }

    /** Binds metrics storage to the one active primary project. */
    startProject(project, projectFolder) {
        const filePath = usageMetricsPath(project, projectFolder);
        if (!filePath) throw new Error('Invalid usage metrics project');
        this.filePath = filePath;
        this.rootPath = project.rootPath;
    }

    /** Returns the metrics file path relative to the repository root, or null when `rootPath` is not the bound project. */
    repositoryPath(rootPath) {
        if (!this.filePath || typeof rootPath !== 'string' || rootPath.length === 0) return null;
        if (projectKey(rootPath) !== projectKey(this.rootPath)) return null;

        return path.relative(this.rootPath, this.filePath).replaceAll('\\', '/');
    }

    requireFilePath() {
        if (!this.filePath) throw new Error('Usage metrics project is not active');

        return this.filePath;
    }

    requireRootPath() {
        if (!this.rootPath) throw new Error('Usage metrics project is not active');

        return this.rootPath;
    }

    /** Records one run's token usage against the account that run used. */
    async recordTokenUsage(provider, accountId, usageValue, recordedAtValue) {
        const filePath = this.requireFilePath();
        const usage = normalizeTokenUsage(usageValue);
        const recordedAt = isoTimestamp(recordedAtValue);
        if (!recordsTokenUsage(provider) || !validAccountId(accountId) || !usage || !recordedAt) return false;

        return this.runNonFatal(filePath, async () => {
            const state = await this.loadFileState(filePath);
            await this.appendRecords(filePath, state, [tokenRecord(provider, accountId, usage, recordedAt)]);

            return true;
        });
    }

    async recordAccountUsage(provider, snapshotValue) {
        const filePath = this.requireFilePath();
        const snapshot = normalizeAccountSnapshot(provider, snapshotValue);
        if (!snapshot) return false;

        return this.runNonFatal(filePath, async () => {
            const state = await this.loadFileState(filePath);
            const { accountId } = snapshot;
            const changed = snapshot.windows.filter((window) => {
                const baseline = state.baselines.get(accountKey(provider, accountId, window.limitId, window.windowId));

                return !baseline || baseline.usedPercent !== window.usedPercent || baseline.resetsAt !== window.resetsAt;
            });
            if (changed.length === 0) return false;
            const records = changed.map((window) => {
                const baseline = state.baselines.get(accountKey(provider, accountId, window.limitId, window.windowId));
                const delta = !baseline ? '' : sameAccountWindow(baseline.resetsAt, window.resetsAt)
                    ? window.usedPercent - baseline.usedPercent
                    : window.usedPercent;

                return accountRecord(provider, accountId, window, snapshot.recordedAt, delta);
            });
            await this.appendRecords(filePath, state, records);
            changed.forEach((window) => {
                const key = accountKey(provider, accountId, window.limitId, window.windowId);
                state.baselines.set(key, { resetsAt: window.resetsAt, usedPercent: window.usedPercent });
            });

            return true;
        });
    }

    async runNonFatal(filePath, operation) {
        try {
            const rootPath = this.requireRootPath();
            return await this.enqueue(filePath, () => this.projectOperationCoordinator.run(rootPath, operation));
        } catch (error) {
            try {
                await this.errorReporter(error);
            } catch {
                // Metrics and metrics error reporting must not affect agent runs.
            }

            return false;
        }
    }

    enqueue(filePath, operation) {
        const previous = this.fileWrites.get(filePath) ?? Promise.resolve();
        const write = previous.catch(() => undefined).then(operation);
        this.fileWrites.set(filePath, write);
        const clear = () => {
            if (this.fileWrites.get(filePath) === write) this.fileWrites.delete(filePath);
        };
        void write.then(clear, clear);

        return write;
    }

    async loadFileState(filePath) {
        const current = this.fileStates.get(filePath);
        if (current) return current;
        let content = '';
        try {
            content = await this.readFile(filePath, 'utf8');
        } catch (error) {
            if (error?.code !== 'ENOENT') throw error;
        }
        const { baselines, legacyHeader } = restoreFileState(content);
        const state = {
            baselines,
            hasContent: content.length > 0,
            legacyHeader,
            needsRecordSeparator: content.length > 0 && !/[\r\n]$/u.test(content),
        };
        this.fileStates.set(filePath, state);

        return state;
    }

    /** Extends a legacy header in place; existing rows keep their missing account values. */
    async extendLegacyHeader(filePath, state) {
        const content = await this.readFile(filePath, 'utf8');
        if (!content.startsWith(LEGACY_CSV_HEADER)) throw new Error('Usage metrics header changed before it could be extended');
        await this.writeFile(filePath, `${CSV_HEADER}${content.slice(LEGACY_CSV_HEADER.length)}`, 'utf8');
        state.legacyHeader = false;
    }

    async appendRecords(filePath, state, records) {
        if (state.legacyHeader) await this.extendLegacyHeader(filePath, state);
        const rows = records.map(csvRow).join('\r\n');
        const header = state.hasContent ? '' : `${CSV_HEADER}\r\n`;
        const recordSeparator = state.needsRecordSeparator ? '\r\n' : '';
        const content = `${recordSeparator}${header}${rows}\r\n`;
        await this.appendFile(filePath, content, 'utf8');
        this.uncommittedProjectWrites.mark(this.requireRootPath(), [filePath]);
        state.hasContent = true;
        state.needsRecordSeparator = false;
    }
}

module.exports = {
    CSV_COLUMNS,
    CSV_HEADER,
    LEGACY_CSV_HEADER,
    UsageMetricsService,
    parseCsv,
};
