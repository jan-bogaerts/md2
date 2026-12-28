import { initialAgentAccountId } from '../../data/agent_accounts'
import { agentSupports, findAgentProviderCapabilities } from '../../data/agent_provider_capabilities'
import type { ProjectReference, StorageService } from '../../data/data_types'
import { register } from '../service_injector'

export interface UsageMetricsTokenRow {
    accountId: string
    provider: string
    recordedAt: string
    totalTokens: number
}

export interface UsageMetricsAccountRow {
    accountId: string
    limitId: string
    provider: string
    recordedAt: string
    resetsAt: string
    usedPercent: number
    usedPercentDelta: number | null
    windowDurationMinutes: number
    windowId: string
}

export interface ProjectUsageMetricsSnapshot {
    accountRows: UsageMetricsAccountRow[]
    available: boolean
    tokenRows: UsageMetricsTokenRow[]
    warnings: string[]
}

const USAGE_METRICS_FILE = 'usage_metrics.csv'
const RESET_TIMESTAMP_TOLERANCE_MS = 60_000
const METRICS_COLUMNS = [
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
]
// Files written before account switching lack the trailing account column; their rows belong to the initial account.
const LEGACY_METRICS_COLUMNS = METRICS_COLUMNS.slice(0, -1)
const TOKEN_COLUMNS = ['input_tokens', 'cached_input_tokens', 'output_tokens', 'reasoning_tokens', 'total_tokens']
const EMPTY_SNAPSHOT: ProjectUsageMetricsSnapshot = { accountRows: [], available: false, tokenRows: [], warnings: [] }

interface AccountUsageBaseline {
    resetsAt: string
    usedPercent: number
}

function normalizePath(path: string) {
    return path.replace(/\\/gu, '/').replace(/^\/+|\/+$/gu, '')
}

function joinPath(folder: string, fileName: string) {
    const normalizedFolder = normalizePath(folder)

    return normalizedFolder ? `${normalizedFolder}/${fileName}` : fileName
}

function accountUsageKey(provider: string, accountId: string, limitId: string, windowId: string) {
    return `${provider}\u0000${accountId}\u0000${limitId}\u0000${windowId}`
}

function isMetricsHeader(header: string[] | undefined) {
    if (!header) return false
    const columns = header.length === METRICS_COLUMNS.length ? METRICS_COLUMNS : LEGACY_METRICS_COLUMNS

    return header.length === columns.length && header.every((value, index) => value === columns[index])
}

/** Maps one record onto the current columns; a legacy-length record has an empty `account_id`. */
function metricsRecord(fields: string[]): Record<string, string> | null {
    if (fields.length !== METRICS_COLUMNS.length && fields.length !== LEGACY_METRICS_COLUMNS.length) return null

    return Object.fromEntries(METRICS_COLUMNS.map((column, columnIndex) => [column, fields[columnIndex] ?? '']))
}

/** A row without an account identity belongs to the provider's initial account. */
function recordAccountId(record: Record<string, string>) {
    return record.account_id === '' ? initialAgentAccountId(record.provider) : record.account_id
}

function sameAccountWindow(leftResetTimestamp: string, rightResetTimestamp: string) {
    return Math.abs(Date.parse(leftResetTimestamp) - Date.parse(rightResetTimestamp)) <= RESET_TIMESTAMP_TOLERANCE_MS
}

function isValidIsoTimestamp(value: string) {
    const milliseconds = Date.parse(value)

    return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
}

function parseNonNegativeInteger(value: string, field: string, rowNumber: number) {
    if (!/^\d+$/u.test(value)) throw new Error(`Invalid usage metrics ${field} at row ${rowNumber}`)
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed)) throw new Error(`Invalid usage metrics ${field} at row ${rowNumber}`)

    return parsed
}

function parseCsvRecords(content: string) {
    const records: string[][] = []
    let fields: string[] = []
    let field = ''
    let inQuotes = false
    let afterQuote = false

    for (let index = 0; index < content.length; index += 1) {
        const character = content[index]
        if (inQuotes) {
            if (character !== '"') {
                field += character
                continue
            }
            if (content[index + 1] === '"') {
                field += '"'
                index += 1
                continue
            }
            inQuotes = false
            afterQuote = true
            continue
        }
        if (afterQuote) {
            if (character === ',') {
                fields.push(field)
                field = ''
                afterQuote = false
                continue
            }
            if (character === '\r' || character === '\n') {
                records.push([...fields, field])
                if (character === '\r' && content[index + 1] === '\n') index += 1
                fields = []
                field = ''
                afterQuote = false
                continue
            }
            throw new Error('Malformed usage metrics CSV')
        }
        if (character === '"') {
            if (field.length > 0) throw new Error('Malformed usage metrics CSV')
            inQuotes = true
            continue
        }
        if (character === ',') {
            fields.push(field)
            field = ''
            continue
        }
        if (character === '\r' || character === '\n') {
            records.push([...fields, field])
            if (character === '\r' && content[index + 1] === '\n') index += 1
            fields = []
            field = ''
            continue
        }
        field += character
    }
    if (inQuotes) throw new Error('Malformed usage metrics CSV')
    if (fields.length > 0 || field.length > 0 || afterQuote) records.push([...fields, field])

    return records
}

function isValidAccountUsageRecord(record: Record<string, string>) {
    if (!agentSupports(record.provider, 'accountUsage') || !record.limit_id || !record.window_id) return false
    if (!isValidIsoTimestamp(record.recorded_at) || !isValidIsoTimestamp(record.resets_at)) return false
    if (!Number.isFinite(Number(record.window_duration_minutes)) || Number(record.window_duration_minutes) <= 0) return false
    if (!Number.isFinite(Number(record.used_percent))) return false
    if (record.used_percent_delta !== '' && !Number.isFinite(Number(record.used_percent_delta))) return false

    return TOKEN_COLUMNS.every((column) => record[column] === '')
}

export function parseUsageMetrics(content: string): Omit<ProjectUsageMetricsSnapshot, 'available'> {
    const records = parseCsvRecords(content)
    if (!isMetricsHeader(records[0])) throw new Error('Invalid usage metrics CSV header')

    const tokenRows: UsageMetricsTokenRow[] = []
    const accountRows: UsageMetricsAccountRow[] = []
    const accountBaselines = new Map<string, AccountUsageBaseline>()
    const warnings: string[] = []
    for (const [index, fields] of records.slice(1).entries()) {
        const rowNumber = index + 2
        const recordType = fields[1]
        if (recordType === 'account_usage') {
            const record = metricsRecord(fields)
            if (!record || !isValidAccountUsageRecord(record)) {
                warnings.push(`Malformed account_usage row ${rowNumber} was skipped.`)
                continue
            }
            const accountId = recordAccountId(record)
            const limitId = record.limit_id
            const provider = record.provider
            const resetsAt = record.resets_at
            const usedPercent = Number(record.used_percent)
            const key = accountUsageKey(provider, accountId, limitId, record.window_id)
            const baseline = accountBaselines.get(key)
            const persistedDelta = record.used_percent_delta === '' ? null : Number(record.used_percent_delta)
            const usedPercentDelta = baseline && sameAccountWindow(baseline.resetsAt, resetsAt)
                ? usedPercent - baseline.usedPercent
                : persistedDelta
            accountRows.push({
                accountId,
                limitId,
                provider,
                recordedAt: record.recorded_at,
                resetsAt,
                usedPercent,
                usedPercentDelta,
                windowDurationMinutes: Number(record.window_duration_minutes),
                windowId: record.window_id,
            })
            accountBaselines.set(key, { resetsAt, usedPercent })
            continue
        }
        const record = metricsRecord(fields)
        if (!record) throw new Error(`Invalid usage metrics column count at row ${rowNumber}`)
        if (!isValidIsoTimestamp(record.recorded_at)) throw new Error(`Invalid usage metrics recorded_at at row ${rowNumber}`)
        if (record.record_type !== 'token_usage') throw new Error(`Invalid usage metrics record_type at row ${rowNumber}`)
        if (!findAgentProviderCapabilities(record.provider)) throw new Error(`Invalid usage metrics provider at row ${rowNumber}`)
        const inputTokens = parseNonNegativeInteger(record.input_tokens, 'input_tokens', rowNumber)
        const cachedInputTokens = parseNonNegativeInteger(record.cached_input_tokens, 'cached_input_tokens', rowNumber)
        const outputTokens = parseNonNegativeInteger(record.output_tokens, 'output_tokens', rowNumber)
        const reasoningTokens = parseNonNegativeInteger(record.reasoning_tokens, 'reasoning_tokens', rowNumber)
        const totalTokens = parseNonNegativeInteger(record.total_tokens, 'total_tokens', rowNumber)
        if (inputTokens + cachedInputTokens + outputTokens + reasoningTokens !== totalTokens) {
            throw new Error(`Inconsistent usage metrics total_tokens at row ${rowNumber}`)
        }
        tokenRows.push({ accountId: recordAccountId(record), provider: record.provider, recordedAt: record.recorded_at, totalTokens })
    }

    return { accountRows, tokenRows, warnings }
}

/** Owns repository usage-metrics discovery, parsing, and warning state. */
export class ProjectUsageMetricsService {
    private snapshot = EMPTY_SNAPSHOT

    getSnapshot() {
        return this.snapshot
    }

    clear() {
        this.snapshot = EMPTY_SNAPSHOT
    }

    async load(project: ProjectReference, projectFolder: string, storage: StorageService, repositoryFiles: string[]) {
        const path = joinPath(projectFolder, USAGE_METRICS_FILE)
        if (!repositoryFiles.map(normalizePath).includes(path)) {
            this.snapshot = EMPTY_SNAPSHOT
            return this.snapshot
        }
        if (!storage.loadTextFile) throw new Error('Repository text file loading is not available')

        const file = await storage.loadTextFile(project, path)
        const parsed = parseUsageMetrics(file.content)
        this.snapshot = { ...parsed, available: true }

        return this.snapshot
    }
}

export const projectUsageMetricsService = register('projectUsageMetricsService', new ProjectUsageMetricsService())
