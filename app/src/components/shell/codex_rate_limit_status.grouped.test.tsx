import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    setCodexRuntimeBridgeOverride,
    type CodexRateLimitResetCredit,
    type CodexRateLimitSnapshot,
    type ElectronCodexRuntimeBridge,
} from '../../data/electron_codex_runtime_bridge'
import { codexRateLimitService } from '../../services/agents/codex_rate_limit_service'
import { configService } from '../../services/config/config_service'
import { CodexRateLimitStatus } from './codex_rate_limit_status'

function snapshot(
    buckets: CodexRateLimitSnapshot['buckets'],
    available = true,
    observedAt = Date.now(),
    accountId = 'codex-initial',
): CodexRateLimitSnapshot {
    return { accountId, available, buckets, observedAt, rateLimitResetCredits: null }
}

function bucket(
    limitId: string,
    usedPercent: number,
    overrides: Partial<CodexRateLimitSnapshot['buckets'][number]> = {},
): CodexRateLimitSnapshot['buckets'][number] {
    return {
        credits: null,
        individualLimit: null,
        limitId,
        limitName: limitId,
        planType: 'plus',
        primary: {
            resetsAt: Math.floor(Date.now() / 1000) + 3600,
            usedPercent,
            windowDurationMins: 300,
        },
        rateLimitReachedType: null,
        secondary: null,
        ...overrides,
    }
}

function resetCredit(id: string, overrides: Partial<CodexRateLimitResetCredit> = {}): CodexRateLimitResetCredit {
    return {
        description: 'Reset eligible Codex windows.',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
        grantedAt: Math.floor(Date.now() / 1000),
        id,
        resetType: 'codexRateLimits',
        status: 'available',
        title: 'Courtesy reset',
        ...overrides,
    }
}

function snapshotWithReset(accountId = 'codex-initial', credits = [resetCredit('credit-1')]) {
    const value = snapshot([bucket('Codex', 100)], true, Date.now(), accountId)
    value.rateLimitResetCredits = {
        availableCount: credits.length,
        credits,
    }

    return value
}

function runtimeBridge(initialSnapshot: CodexRateLimitSnapshot | null) {
    let listener: ((value: CodexRateLimitSnapshot) => void) | null = null
    const bridge: ElectronCodexRuntimeBridge = {
        consumeCodexRateLimitResetCredit: vi.fn(async () => ({ outcome: 'reset' as const })),
        getCodexRateLimits: vi.fn(async () => initialSnapshot),
        onCodexRateLimits: vi.fn((callback) => {
            listener = callback

            return vi.fn()
        }),
        onCodexUpdateRequired: vi.fn(() => vi.fn()),
        updateCodexCli: vi.fn(async () => undefined),
    }

    return {
        bridge,
        emit: (value: CodexRateLimitSnapshot) => listener?.(value),
    }
}

async function renderStatus(initialSnapshot: CodexRateLimitSnapshot | null, mobile = false) {
    const runtime = runtimeBridge(initialSnapshot)
    setCodexRuntimeBridgeOverride(runtime.bridge)
    codexRateLimitService.start()
    render(<CodexRateLimitStatus mobile={mobile} />)
    await act(async () => {
        await Promise.resolve()
    })

    return runtime
}

describe('CodexRateLimitStatus', () => {
    afterEach(() => {
        cleanup()
        codexRateLimitService.stop()
        setCodexRuntimeBridgeOverride(null)
        vi.useRealTimers()
    })

    it('stays hidden before data and for unavailable API-key state', async () => {
        const runtime = await renderStatus(null)
        expect(screen.queryByText(/Codex \d/u)).not.toBeInTheDocument()

        act(() => {
            runtime.emit(snapshot([], false))
        })

        expect(screen.queryByText(/Codex \d/u)).not.toBeInTheDocument()
        expect(screen.queryByText('Codex 0% used')).not.toBeInTheDocument()
    })

    it('shows one bucket with used wording, window duration, and local reset time', async () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-07-28T10:00:00.000Z'))
        const resetsAt = Math.floor(Date.now() / 1000) + 3600
        await renderStatus(snapshot([bucket('Codex', 42, {primary: { resetsAt, usedPercent: 42, windowDurationMins: 300 }})]))

        const button = screen.getByRole('button', { name: 'Codex usage 42% used' })
        fireEvent.click(button)
        const expectedResetTime = new Date(resetsAt * 1000).toLocaleString([], {
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            month: 'short',
        })

        expect(screen.getByText('Codex 42% used')).toBeInTheDocument()
        expect(screen.getByText(new RegExp(`Primary: 42% used · 5 hours · Resets ${expectedResetTime}`, 'u'))).toBeInTheDocument()
        expect(screen.queryByText(/remaining/iu)).not.toBeInTheDocument()
    })

    it('lists every named bucket and both reset windows', async () => {
        const secondary = {
            resetsAt: Math.floor(Date.now() / 1000) + 7200,
            usedPercent: 65,
            windowDurationMins: 10080,
        }
        await renderStatus(snapshot([
            bucket('Fast', 25, { limitName: 'Fast model' }),
            bucket('General', 55, { limitName: 'General model', secondary }),
        ]))

        fireEvent.click(screen.getByRole('button', { name: 'Codex usage 65% used' }))

        expect(screen.getByText('Fast model')).toBeInTheDocument()
        expect(screen.getByText('General model')).toBeInTheDocument()
        expect(screen.getByText(/Secondary: 65% used · 7 days/u)).toBeInTheDocument()
        expect(screen.getByRole('progressbar', { name: 'Fast model primary usage' })).toHaveAttribute('aria-valuenow', '25')
        expect(screen.getByRole('progressbar', { name: 'General model primary usage' })).toHaveAttribute('aria-valuenow', '55')
        expect(screen.getByRole('progressbar', { name: 'General model secondary usage' })).toHaveAttribute('aria-valuenow', '65')
        expect(screen.getAllByRole('progressbar')).toHaveLength(3)
    })

    it('announces warning and reached states accessibly', async () => {
        const runtime = await renderStatus(snapshot([bucket('Codex', 85)]))
        expect(screen.getByRole('button', { name: 'Codex usage 85% used, near limit' })).toBeInTheDocument()

        act(() => {
            runtime.emit(snapshot([bucket('Codex', 100, { rateLimitReachedType: 'hard' })]))
        })
        const reachedButton = screen.getByRole('button', { name: 'Codex usage 100% used, limit reached' })
        fireEvent.click(reachedButton)

        expect(screen.getByRole('status')).toHaveTextContent('Codex limit reached')
    })

    it('opens details through keyboard-style button activation', async () => {
        await renderStatus(snapshot([bucket('Codex', 20)]))
        const button = screen.getByRole('button', { name: 'Codex usage 20% used' })

        button.focus()
        expect(button).toHaveFocus()
        fireEvent.click(button, { detail: 0 })

        expect(screen.getByRole('heading', { name: 'Codex account limits' })).toBeInTheDocument()
    })

    it('opens shared details in a mobile dialog', async () => {
        await renderStatus(snapshot([bucket('Codex', 20)]), true)

        fireEvent.click(screen.getByRole('button', { name: 'Codex usage 20% used' }))

        expect(screen.getByRole('dialog', { name: 'Codex account limits' })).toBeInTheDocument()
        expect(screen.getByRole('progressbar', { name: 'Codex primary usage' })).toHaveAttribute('aria-valuenow', '20')
    })

    it.each([false, true])('groups banked resets and redeems the selected credit on the %s surface', async (mobile) => {
        const user = userEvent.setup()
        let resolvePending!: (value: { outcome: 'reset' }) => void
        const pending = new Promise<{ outcome: 'reset' }>((resolve) => {
            resolvePending = resolve
        })
        const credits = [
            resetCredit('credit-1', { title: ' Courtesy reset ' }),
            resetCredit('credit-3', { resetType: 'otherResetType' }),
            resetCredit('credit-2', { expiresAt: null }),
            resetCredit('credit-4', { title: 'Provider reset' }),
            resetCredit('credit-5', { description: 'Different reset rules.' }),
            resetCredit('credit-6', { description: null, expiresAt: null, title: null }),
        ]
        const runtime = await renderStatus(snapshotWithReset('codex-initial', credits), mobile)
        vi.mocked(runtime.bridge.consumeCodexRateLimitResetCredit).mockReturnValue(pending)
        await user.click(screen.getByRole('button', { name: 'Codex usage 100% used, limit reached' }))

        expect(screen.getAllByText('Courtesy reset')).toHaveLength(3)
        expect(screen.getAllByText('Reset eligible Codex windows.')).toHaveLength(3)
        expect(screen.getByText('Provider reset')).toBeInTheDocument()
        expect(screen.getByText('Different reset rules.')).toBeInTheDocument()
        expect(screen.getByText('Banked Codex reset')).toBeInTheDocument()
        expect(screen.getAllByText(/Expires/u)).toHaveLength(4)
        expect(screen.getByText('6 resets available')).toBeInTheDocument()
        const groupTitles = screen.getAllByText(/^(Banked Codex reset|Courtesy reset|Provider reset)$/u)
        expect(groupTitles.map(({ textContent }) => textContent)).toEqual([
            'Courtesy reset',
            'Courtesy reset',
            'Provider reset',
            'Courtesy reset',
            'Banked Codex reset',
        ])
        const resetActions = screen.getAllByRole('button', { name: 'Use reset' })
        expect(resetActions).toHaveLength(6)
        await user.click(resetActions[1])
        const confirmation = screen.getByRole('dialog', { name: 'Use banked Codex reset?' })
        await user.click(within(confirmation).getByRole('button', { name: 'Use reset' }))

        expect(runtime.bridge.consumeCodexRateLimitResetCredit).toHaveBeenCalledWith(
            'codex-initial',
            'credit-2',
            expect.any(String),
        )
        expect(screen.getByRole('button', { hidden: true, name: 'Redeeming…' })).toBeDisabled()
        screen.getAllByRole('button', { hidden: true, name: 'Use reset' }).forEach((action) => {
            expect(action).toBeDisabled()
        })

        const refreshed = snapshot([bucket('Codex', 0)])
        refreshed.rateLimitResetCredits = { availableCount: 0, credits: [] }
        act(() => runtime.emit(refreshed))
        resolvePending({ outcome: 'reset' })
        await act(async () => pending)

        expect(screen.getByRole('button', { hidden: true, name: 'Codex usage 0% used' })).toBeInTheDocument()
        expect(screen.queryByText('Courtesy reset')).not.toBeInTheDocument()
        expect(runtime.bridge.consumeCodexRateLimitResetCredit).toHaveBeenCalledOnce()
    })

    it('shows a positive available count without fabricating actions when credit details are unavailable', async () => {
        const value = snapshot([bucket('Codex', 20)])
        value.rateLimitResetCredits = { availableCount: 2, credits: null }
        await renderStatus(value)

        fireEvent.click(screen.getByRole('button', { name: 'Codex usage 20% used' }))

        expect(screen.getByText('2 resets available')).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Use reset' })).not.toBeInTheDocument()
        expect(screen.queryByText('Banked Codex reset')).not.toBeInTheDocument()
    })

    it('does not show a reset owned by another account', async () => {
        const runtime = await renderStatus(snapshot([bucket('Codex', 20)]))
        act(() => runtime.emit(snapshotWithReset('11111111-1111-4111-8111-111111111111')))
        fireEvent.click(screen.getByRole('button', { name: 'Codex usage 20% used' }))

        expect(screen.queryByText('Courtesy reset')).not.toBeInTheDocument()
    })

    it('uses receipt time when formatting a reset reported by a skewed remote clock', async () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-07-28T10:00:00.000Z'))
        const remoteObservedAt = Date.parse('2026-07-28T12:00:00.000Z')
        const remoteResetTime = Date.parse('2026-07-28T13:00:00.000Z') / 1000
        await renderStatus(snapshot([
            bucket('Codex', 20, {primary: { resetsAt: remoteResetTime, usedPercent: 20, windowDurationMins: 300 }}),
        ], true, remoteObservedAt))

        fireEvent.click(screen.getByRole('button', { name: 'Codex usage 20% used' }))
        const localResetTime = new Date('2026-07-28T11:00:00.000Z').toLocaleString([], {
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            month: 'short',
        })

        expect(screen.getByText(new RegExp(`Resets ${localResetTime} \\(60 min\\)`, 'u'))).toBeInTheDocument()
    })

    it('follows the selected default account and ignores updates of other accounts', async () => {
        const workAccountId = '11111111-1111-4111-8111-111111111111'
        configService.init({ desktopConfig: {} })
        const runtime = await renderStatus(snapshot([bucket('codex', 10)]))
        expect(screen.getByText('Codex 10% used')).toBeInTheDocument()

        act(() => {
            runtime.emit(snapshot([bucket('codex', 70)], true, Date.now(), workAccountId))
        })
        expect(screen.getByText('Codex 10% used')).toBeInTheDocument()

        act(() => {
            const selection = configService.get('desktop.agentSelection')
            const settingsByAgent = { ...selection.settingsByAgent, codex: { model: '', thinkingLevel: 'none' as const, accountId: workAccountId } }
            configService.replaceDesktopConfig({ agentSelection: { ...selection, settingsByAgent } })
        })

        expect(screen.getByText('Codex 70% used')).toBeInTheDocument()
        configService.clear()
    })
})
