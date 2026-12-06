import { ThemeProvider } from '@mui/material'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClaudeRateLimitSnapshot } from '../../data/electron_claude_runtime_bridge'
import type { CodexRateLimitSnapshot } from '../../data/electron_codex_runtime_bridge'
import { createAppTheme } from '../../theme/app_theme'
import { ClaudeRateLimitDetails } from './claude_rate_limit_details'
import { CodexRateLimitDetails } from './codex_rate_limit_details'
import { StatusDetailsSurface } from './status_details_surface'

const theme = createAppTheme('light')
const observedAt = Date.parse('2026-12-03T10:00:00.000Z')

function progressFill(progress: HTMLElement) {
    return progress.querySelector('.MuiLinearProgress-bar') as HTMLElement
}

describe('account usage details', () => {
    afterEach(cleanup)

    it('renders every Claude window bar through the desktop popover', () => {
        const snapshot: ClaudeRateLimitSnapshot = {
            accountId: 'claude-account',
            available: true,
            observedAt,
            windows: [
                { id: 'five_hour', resetsAt: null, usedPercent: 25 },
                { id: 'weekly', resetsAt: null, usedPercent: 85 },
            ],
        }

        render(
            <ThemeProvider theme={theme}>
                <StatusDetailsSurface
                    anchorElement={document.body}
                    labelId="claude-rate-limit-title"
                    mobile={false}
                    onClose={vi.fn()}
                >
                    <ClaudeRateLimitDetails
                        currentTime={observedAt}
                        reached={false}
                        receivedAt={observedAt}
                        snapshot={snapshot}
                    />
                </StatusDetailsSurface>
            </ThemeProvider>,
        )

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(screen.getByRole('progressbar', { name: 'Claude Session usage' })).toHaveAttribute('aria-valuenow', '25')
        expect(screen.getByRole('progressbar', { name: 'Claude Weekly usage' })).toHaveAttribute('aria-valuenow', '85')
        expect(screen.getAllByRole('progressbar')).toHaveLength(2)
    })

    it('renders every visible Codex window with independent tones through the mobile dialog', () => {
        const snapshot: CodexRateLimitSnapshot = {
            accountId: 'codex-account',
            available: true,
            buckets: [
                {
                    credits: null,
                    individualLimit: null,
                    limitId: 'fast',
                    limitName: 'Fast model',
                    planType: 'plus',
                    primary: { resetsAt: null, usedPercent: 25, windowDurationMins: 300 },
                    rateLimitReachedType: null,
                    secondary: null,
                },
                {
                    credits: null,
                    individualLimit: null,
                    limitId: 'general',
                    limitName: 'General model',
                    planType: 'plus',
                    primary: { resetsAt: null, usedPercent: 85, windowDurationMins: 300 },
                    rateLimitReachedType: 'hard',
                    secondary: { resetsAt: null, usedPercent: 100, windowDurationMins: 10080 },
                },
            ],
            observedAt,
            rateLimitResetCredits: null,
        }

        render(
            <ThemeProvider theme={theme}>
                <StatusDetailsSurface
                    anchorElement={document.body}
                    labelId="codex-rate-limit-title"
                    mobile
                    onClose={vi.fn()}
                >
                    <CodexRateLimitDetails
                        accountId={snapshot.accountId}
                        currentTime={observedAt}
                        reached
                        receivedAt={observedAt}
                        redemption={{ activeCreditId: null, outcome: null, redeeming: false }}
                        snapshot={snapshot}
                        visibleBuckets={snapshot.buckets}
                    />
                </StatusDetailsSurface>
            </ThemeProvider>,
        )

        const dialog = screen.getByRole('dialog', { name: 'Codex account limits' })
        const neutral = within(dialog).getByRole('progressbar', { name: 'Fast model primary usage' })
        const warning = within(dialog).getByRole('progressbar', { name: 'General model primary usage' })
        const reached = within(dialog).getByRole('progressbar', { name: 'General model secondary usage' })

        expect(within(dialog).getAllByRole('progressbar')).toHaveLength(3)
        expect(neutral).toHaveAttribute('aria-valuenow', '25')
        expect(warning).toHaveAttribute('aria-valuenow', '85')
        expect(reached).toHaveAttribute('aria-valuenow', '100')
        expect(progressFill(neutral)).toHaveStyle({ backgroundColor: theme.palette.text.secondary })
        expect(progressFill(warning)).toHaveStyle({ backgroundColor: theme.palette.warning.main })
        expect(progressFill(reached)).toHaveStyle({ backgroundColor: theme.palette.error.main })
    })
})
