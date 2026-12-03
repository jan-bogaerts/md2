import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    setCodexRuntimeBridgeOverride,
    type CodexRateLimitSnapshot,
    type ElectronCodexRuntimeBridge,
} from '../../data/electron_codex_runtime_bridge'
import { DialogService } from '../dialog_service'
import { CodexRateLimitService, codexRateLimitsChangedEvent } from './codex_rate_limit_service'

const ACCOUNT_ID = 'codex-initial'
const WORK_ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'

function snapshot(
    observedAt: number,
    usedPercent = 25,
    resetsAt = Math.floor(observedAt / 1000) + 3600,
    accountId = ACCOUNT_ID,
): CodexRateLimitSnapshot {
    return {
        accountId,
        available: true,
        buckets: [{
            credits: null,
            individualLimit: null,
            limitId: 'codex',
            limitName: 'Codex',
            planType: 'plus',
            primary: { resetsAt, usedPercent, windowDurationMins: 300 },
            rateLimitReachedType: null,
            secondary: null,
        }],
        observedAt,
        rateLimitResetCredits: null,
    }
}

function bridge(initialSnapshot: CodexRateLimitSnapshot | null = null) {
    let rateLimitListener: ((value: CodexRateLimitSnapshot) => void) | null = null
    let connectionListener: ((connected: boolean) => void) | null = null
    const value: ElectronCodexRuntimeBridge = {
        consumeCodexRateLimitResetCredit: vi.fn(async () => ({ outcome: 'reset' as const })),
        getCodexRateLimits: vi.fn(async () => initialSnapshot),
        onCodexRateLimits: vi.fn((listener) => {
            rateLimitListener = listener

            return vi.fn()
        }),
        onCodexUpdateRequired: vi.fn(() => vi.fn()),
        onConnectionChanged: vi.fn((listener) => {
            connectionListener = listener

            return vi.fn()
        }),
        updateCodexCli: vi.fn(async () => undefined),
    }

    return {
        emitConnection: (connected: boolean) => connectionListener?.(connected),
        emitSnapshot: (nextSnapshot: CodexRateLimitSnapshot) => rateLimitListener?.(nextSnapshot),
        value,
    }
}

describe('CodexRateLimitService', () => {
    afterEach(() => {
        setCodexRuntimeBridgeOverride(null)
        vi.useRealTimers()
    })

    it('reads current limits, subscribes, and replaces the runtime snapshot', async () => {
        const initial = snapshot(1, 10)
        const source = bridge(initial)
        setCodexRuntimeBridgeOverride(source.value)
        const service = new CodexRateLimitService()

        service.requestSnapshot(ACCOUNT_ID)

        service.start()
        await vi.waitFor(() => expect(service.getState(ACCOUNT_ID).snapshot).toBe(initial))
        const updated = snapshot(2, 40)
        source.emitSnapshot(updated)

        expect(service.getState(ACCOUNT_ID)).toEqual({
            receivedAt: expect.any(Number),
            redemption: { activeCreditId: null, outcome: null, redeeming: false },
            snapshot: updated,
            stale: false,
        })
        expect(source.value.onCodexRateLimits).toHaveBeenCalledOnce()
        service.stop()
    })

    it('keeps the newest observation when read and subscription race', async () => {
        let resolveRead!: (value: CodexRateLimitSnapshot | null) => void
        const source = bridge()
        source.value.getCodexRateLimits = vi.fn(() => new Promise<CodexRateLimitSnapshot | null>((resolve) => {
            resolveRead = resolve
        }))
        setCodexRuntimeBridgeOverride(source.value)
        const service = new CodexRateLimitService()
        service.requestSnapshot(ACCOUNT_ID)
        service.start()
        const newest = snapshot(20, 60)
        source.emitSnapshot(newest)
        resolveRead(snapshot(10, 20))
        await Promise.resolve()

        expect(service.getState(ACCOUNT_ID).snapshot).toBe(newest)
        service.stop()
    })

    it('marks data stale on disconnect and refreshes on reconnect', async () => {
        const source = bridge(snapshot(1))
        setCodexRuntimeBridgeOverride(source.value)
        const service = new CodexRateLimitService()
        service.requestSnapshot(ACCOUNT_ID)
        service.start()
        await vi.waitFor(() => expect(service.getState(ACCOUNT_ID).snapshot).not.toBeNull())

        source.emitConnection(false)
        expect(service.getState(ACCOUNT_ID).stale).toBe(true)
        source.emitConnection(true)

        await vi.waitFor(() => expect(source.value.getCodexRateLimits).toHaveBeenCalledTimes(2))
        expect(service.getState(ACCOUNT_ID).stale).toBe(false)
        service.stop()
    })

    it('marks a snapshot stale when its first reset window expires', async () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-07-28T10:00:00.000Z'))
        const observedAt = Date.now()
        const resetTime = Math.floor(observedAt / 1000) + 60
        const source = bridge(snapshot(observedAt, 25, resetTime))
        setCodexRuntimeBridgeOverride(source.value)
        const service = new CodexRateLimitService()
        service.requestSnapshot(ACCOUNT_ID)
        service.start()
        await vi.runAllTicks()

        await vi.advanceTimersByTimeAsync(60_000)

        expect(service.getState(ACCOUNT_ID).stale).toBe(true)
        service.stop()
    })

    it('anchors expiration to local receipt time when remote clock differs', async () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-07-28T10:00:00.000Z'))
        const remoteObservedAt = Date.parse('2026-07-28T12:00:00.000Z')
        const remoteResetTime = Date.parse('2026-07-28T13:00:00.000Z') / 1000
        const source = bridge(snapshot(remoteObservedAt, 25, remoteResetTime))
        setCodexRuntimeBridgeOverride(source.value)
        const service = new CodexRateLimitService()
        service.requestSnapshot(ACCOUNT_ID)
        service.start()
        await vi.runAllTicks()

        await vi.advanceTimersByTimeAsync(59 * 60_000)
        expect(service.getState(ACCOUNT_ID).stale).toBe(false)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(service.getState(ACCOUNT_ID).stale).toBe(true)
        service.stop()
    })

    it('hides unavailable state and never uses browser persistence', async () => {
        const getItem = vi.spyOn(Storage.prototype, 'getItem')
        const setItem = vi.spyOn(Storage.prototype, 'setItem')
        const unavailable: CodexRateLimitSnapshot = {
            accountId: ACCOUNT_ID,
            available: false,
            buckets: [],
            observedAt: 1,
            rateLimitResetCredits: null,
        }
        const source = bridge(unavailable)
        setCodexRuntimeBridgeOverride(source.value)
        const service = new CodexRateLimitService()
        service.requestSnapshot(ACCOUNT_ID)
        service.start()
        await vi.waitFor(() => expect(service.getState(ACCOUNT_ID).snapshot).toBe(unavailable))

        expect(getItem).not.toHaveBeenCalled()
        expect(setItem).not.toHaveBeenCalled()
        getItem.mockRestore()
        setItem.mockRestore()
        service.stop()
    })

    it('keeps account states separate and announces only the changed account', async () => {
        const source = bridge()
        setCodexRuntimeBridgeOverride(source.value)
        const service = new CodexRateLimitService()
        const initialChanged = vi.fn()
        service.addEventListener(codexRateLimitsChangedEvent(ACCOUNT_ID), initialChanged)
        service.start()
        const initial = snapshot(1, 10)
        source.emitSnapshot(initial)
        initialChanged.mockClear()

        const work = snapshot(2, 90, undefined, WORK_ACCOUNT_ID)
        source.emitSnapshot(work)

        expect(service.getState(ACCOUNT_ID).snapshot).toBe(initial)
        expect(service.getState(WORK_ACCOUNT_ID).snapshot).toBe(work)
        expect(initialChanged).not.toHaveBeenCalled()
        service.stop()
    })

    it('reads a requested account once and refreshes it after reconnecting', async () => {
        const source = bridge(snapshot(1, 10, undefined, WORK_ACCOUNT_ID))
        setCodexRuntimeBridgeOverride(source.value)
        const service = new CodexRateLimitService()
        service.start()

        service.requestSnapshot(WORK_ACCOUNT_ID)
        await vi.waitFor(() => expect(service.getState(WORK_ACCOUNT_ID).snapshot).not.toBeNull())
        service.requestSnapshot(WORK_ACCOUNT_ID)
        source.emitConnection(false)
        expect(service.getState(WORK_ACCOUNT_ID).stale).toBe(true)
        source.emitConnection(true)

        await vi.waitFor(() => expect(source.value.getCodexRateLimits).toHaveBeenCalledTimes(2))
        expect(source.value.getCodexRateLimits).toHaveBeenCalledWith(WORK_ACCOUNT_ID)
        service.stop()
    })

    it('ignores a snapshot that names no account', () => {
        const source = bridge()
        setCodexRuntimeBridgeOverride(source.value)
        const service = new CodexRateLimitService()
        service.start()

        source.emitSnapshot({ ...snapshot(1), accountId: '' })

        expect(service.getState('')).toEqual({
            receivedAt: null,
            redemption: { activeCreditId: null, outcome: null, redeeming: false },
            snapshot: null,
            stale: false,
        })
        service.stop()
    })

    it('reuses one idempotency key when a failed logical attempt is retried', async () => {
        const source = bridge(snapshot(1))
        vi.mocked(source.value.consumeCodexRateLimitResetCredit)
            .mockRejectedValueOnce(new Error('process failed'))
            .mockResolvedValueOnce({ outcome: 'noCredit' })
        const dialogs = new DialogService()
        const error = vi.spyOn(dialogs, 'error')
        const displayError = vi.spyOn(dialogs, 'displayError')
        const service = new CodexRateLimitService({ createIdempotencyKey: () => 'attempt-1', dialogs })
        setCodexRuntimeBridgeOverride(source.value)
        service.start()

        await service.redeemResetCredit(ACCOUNT_ID, 'credit-1')
        await service.redeemResetCredit(ACCOUNT_ID, 'credit-1')

        expect(source.value.consumeCodexRateLimitResetCredit).toHaveBeenNthCalledWith(1, ACCOUNT_ID, 'credit-1', 'attempt-1')
        expect(source.value.consumeCodexRateLimitResetCredit).toHaveBeenNthCalledWith(2, ACCOUNT_ID, 'credit-1', 'attempt-1')
        expect(error).toHaveBeenCalledOnce()
        expect(displayError).toHaveBeenCalledWith(
            'This Codex account has no banked reset credit available.',
            { title: 'No reset credit' },
        )
        expect(service.getState(ACCOUNT_ID).redemption).toEqual({ activeCreditId: null, outcome: 'noCredit', redeeming: false })
        service.stop()
    })

    it('blocks duplicate submissions while preserving redemption state per account', async () => {
        const source = bridge(snapshot(1))
        let resolvePending!: (value: { outcome: 'reset' }) => void
        const pending = new Promise<{ outcome: 'reset' }>((resolve) => {
            resolvePending = resolve
        })
        vi.mocked(source.value.consumeCodexRateLimitResetCredit).mockImplementation(async (accountId) => {
            if (accountId === ACCOUNT_ID) return pending

            return { outcome: 'nothingToReset' }
        })
        let nextAttemptId = 1
        const service = new CodexRateLimitService({
            createIdempotencyKey: () => `attempt-${nextAttemptId++}`,
            dialogs: new DialogService(),
        })
        setCodexRuntimeBridgeOverride(source.value)
        service.start()

        const first = service.redeemResetCredit(ACCOUNT_ID, 'credit-1')
        const duplicate = service.redeemResetCredit(ACCOUNT_ID, 'credit-1')
        await service.redeemResetCredit(WORK_ACCOUNT_ID, 'credit-2')

        expect(source.value.consumeCodexRateLimitResetCredit).toHaveBeenCalledTimes(2)
        expect(service.getState(ACCOUNT_ID).redemption).toEqual({ activeCreditId: 'credit-1', outcome: null, redeeming: true })
        expect(service.getState(WORK_ACCOUNT_ID).redemption).toEqual({ activeCreditId: null, outcome: 'nothingToReset', redeeming: false })
        resolvePending({ outcome: 'reset' })
        await first
        await duplicate
        expect(service.getState(ACCOUNT_ID).redemption).toEqual({ activeCreditId: null, outcome: 'reset', redeeming: false })
        service.stop()
    })
})
