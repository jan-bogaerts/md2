import type { SentryIssueEvent, SentryIssueSummary, SentryStackFrame } from './sentry_types'
import { normalizeSentryBaseUrl, sentryProjectsError } from './sentry_types'
import { getElectronSentryBridge } from '../../data/electron_sentry_bridge'

export interface SentryApiRequest {
    apiBaseUrl: string
    apiToken: string
    environment: string
    organization: string
    projects: string[]
}

export interface SentryApiClientDependencies {
    fetch: typeof fetch
}

export class SentryApiError extends Error {
    readonly status: number

    constructor(message: string, status: number) {
        super(message)
        this.name = 'SentryApiError'
        this.status = status
    }
}

function requireRecord(value: unknown, context: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Malformed Sentry ${context}`)

    return value as Record<string, unknown>
}

function optionalString(value: unknown) {
    return typeof value === 'string' && value.length > 0 ? value : null
}

function optionalNumber(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function issueSummary(value: unknown): SentryIssueSummary {
    const issue = requireRecord(value, 'issue response')
    const id = optionalString(issue.id)
    const title = optionalString(issue.title)
    if (!id) throw new Error('Malformed Sentry issue response: id is required')
    if (!title) throw new Error(`Malformed Sentry issue response for ${id}: title is required`)

    return {
        count: optionalString(issue.count),
        culprit: optionalString(issue.culprit),
        firstSeen: optionalString(issue.firstSeen),
        id,
        lastSeen: optionalString(issue.lastSeen),
        link: optionalString(issue.permalink),
        title,
    }
}

function stackFrames(entries: unknown): SentryStackFrame[] {
    if (!Array.isArray(entries)) return []

    return entries.flatMap((entryValue) => {
        if (!entryValue || typeof entryValue !== 'object' || Array.isArray(entryValue)) return []
        const entry = entryValue as Record<string, unknown>
        if (entry.type !== 'exception') return []
        const data = entry.data
        if (!data || typeof data !== 'object' || Array.isArray(data)) return []
        const values = (data as Record<string, unknown>).values
        if (!Array.isArray(values)) return []

        return values.flatMap((exceptionValue) => {
            if (!exceptionValue || typeof exceptionValue !== 'object' || Array.isArray(exceptionValue)) return []
            const stacktrace = (exceptionValue as Record<string, unknown>).stacktrace
            if (!stacktrace || typeof stacktrace !== 'object' || Array.isArray(stacktrace)) return []
            const frames = (stacktrace as Record<string, unknown>).frames
            if (!Array.isArray(frames)) return []

            return frames.flatMap((frameValue) => {
                if (!frameValue || typeof frameValue !== 'object' || Array.isArray(frameValue)) return []
                const frame = frameValue as Record<string, unknown>
                if (frame.inApp !== true) return []

                return [{
                    columnNumber: optionalNumber(frame.colNo),
                    fileName: optionalString(frame.filename),
                    functionName: optionalString(frame.function),
                    lineNumber: optionalNumber(frame.lineNo),
                }]
            })
        })
    })
}

function releaseVersion(value: unknown) {
    if (typeof value === 'string') return optionalString(value)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null

    return optionalString((value as Record<string, unknown>).version)
}

function eventEnvironment(event: Record<string, unknown>) {
    const directEnvironment = optionalString(event.environment)
    if (directEnvironment) return directEnvironment
    if (!Array.isArray(event.tags)) return null

    const environmentTag = event.tags.find((tagValue) => {
        if (!tagValue || typeof tagValue !== 'object' || Array.isArray(tagValue)) return false
        return (tagValue as Record<string, unknown>).key === 'environment'
    }) as Record<string, unknown> | undefined

    return optionalString(environmentTag?.value)
}

function issueEvent(value: unknown): SentryIssueEvent {
    const event = requireRecord(value, 'event response')
    const eventId = optionalString(event.eventID) ?? optionalString(event.id)
    if (!eventId) throw new Error('Malformed Sentry event response: event ID is required')

    return {
        environment: eventEnvironment(event),
        eventId,
        message: optionalString(event.message),
        release: releaseVersion(event.release),
        stackFrames: stackFrames(event.entries),
    }
}

function nextPageUrl(linkHeader: string | null) {
    if (!linkHeader) return null

    const nextLink = linkHeader.split(',').find((part) => part.includes('rel="next"') && part.includes('results="true"'))
    return nextLink?.match(/<([^>]+)>/u)?.[1] ?? null
}

async function responseErrorDetail(response: Response) {
    const body = await response.text()
    if (!body) return null

    try {
        const parsed: unknown = JSON.parse(body)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
        const error = parsed as Record<string, unknown>

        return optionalString(error.detail) ?? optionalString(error.error)
    } catch {
        return null
    }
}

function organizationIssuesUrl(request: SentryApiRequest) {
    const baseUrl = normalizeSentryBaseUrl(request.apiBaseUrl)
    const organization = encodeURIComponent(request.organization)
    const url = new URL(`${baseUrl}/api/0/organizations/${organization}/issues/`)
    const projectsError = sentryProjectsError(request.projects);
    if (projectsError) throw new Error(projectsError);
    for (const slug of request.projects) url.searchParams.append('project', slug);

    return url
}

function electronFetchRequest(): typeof fetch | null {
    const bridge = getElectronSentryBridge()
    if (!bridge) return null

    return async (input, init) => {
        if (typeof input !== 'string') throw new Error('Desktop Sentry request URL must be a string')
        const authorization = new Headers(init?.headers).get('Authorization')
        if (!authorization?.startsWith('Bearer ')) throw new Error('Desktop Sentry request requires bearer authentication')

        const response = await bridge.request({ apiToken: authorization.slice('Bearer '.length), url: input })
        const headers = new Headers()
        if (response.headers.link) headers.set('Link', response.headers.link)
        if (response.headers.retryAfter) headers.set('Retry-After', response.headers.retryAfter)

        return new Response(response.body.length > 0 ? response.body : null, { headers, status: response.status })
    }
}

function defaultDependencies(): SentryApiClientDependencies {
    return { fetch: electronFetchRequest() ?? globalThis.fetch.bind(globalThis) }
}

export class SentryApiClient {
    private readonly fetchRequest: typeof fetch

    constructor(dependencies: SentryApiClientDependencies = defaultDependencies()) {
        this.fetchRequest = dependencies.fetch
    }

    async validateProject(request: SentryApiRequest) {
        const url = organizationIssuesUrl(request)
        url.searchParams.set('limit', '1')
        await this.requestJson(url.toString(), request.apiToken)
    }

    async listUnresolvedIssues(request: SentryApiRequest) {
        const url = organizationIssuesUrl(request)
        url.searchParams.set('environment', request.environment)
        url.searchParams.set('limit', '100')
        url.searchParams.set('query', 'is:unresolved')
        const issues: SentryIssueSummary[] = []
        const seenCursors = new Set<string>();
        let pageUrl: string | null = url.toString();

        while (pageUrl) {
            const response = await this.request(pageUrl, request.apiToken)
            const body: unknown = await response.json()
            if (!Array.isArray(body)) throw new Error('Malformed Sentry issue list response')
            issues.push(...body.map(issueSummary))
            pageUrl = nextPageUrl(response.headers.get('Link'));
            if (!pageUrl) break;
            const cursor = new URL(pageUrl, url).searchParams.get('cursor');
            if (!cursor || seenCursors.has(cursor)) throw new Error('Invalid Sentry pagination cursor');
            seenCursors.add(cursor);
            url.searchParams.set('cursor', cursor);
            pageUrl = url.toString();
        }

        return issues
    }

    async loadRecommendedEvent(request: SentryApiRequest, issueId: string) {
        const baseUrl = normalizeSentryBaseUrl(request.apiBaseUrl)
        const organization = encodeURIComponent(request.organization)
        const id = encodeURIComponent(issueId)
        const url = new URL(`${baseUrl}/api/0/organizations/${organization}/issues/${id}/events/recommended/`)
        url.searchParams.append('environment', request.environment)

        return issueEvent(await this.requestJson(url.toString(), request.apiToken))
    }

    private async requestJson(url: string, apiToken: string): Promise<unknown> {
        const response = await this.request(url, apiToken)

        return response.json()
    }

    private async request(url: string, apiToken: string) {
        const response = await this.fetchRequest(url, {
            headers: {
                Accept: 'application/json',
                Authorization: `Bearer ${apiToken}`,
            },
        })
        if (response.ok) return response

        const retryAfter = response.headers.get('Retry-After')
        const retryMessage = retryAfter ? ` Retry after ${retryAfter} seconds.` : ''
        const detail = await responseErrorDetail(response)
        const detailMessage = detail ? `: ${detail}` : ''
        throw new SentryApiError(`Sentry request failed with status ${response.status}${detailMessage}.${retryMessage}`, response.status)
    }
}

export const sentryApiClient = new SentryApiClient()
