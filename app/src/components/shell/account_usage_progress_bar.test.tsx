import { ThemeProvider } from '@mui/material'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppTheme } from '../../theme/app_theme'
import { AccountUsageProgressBar } from './account_usage_progress_bar'

const theme = createAppTheme('light')

function progressFill(progress: HTMLElement) {
    return progress.querySelector('.MuiLinearProgress-bar') as HTMLElement
}

describe('AccountUsageProgressBar', () => {
    afterEach(cleanup)

    it('reports raw values and applies each tone independently at its boundaries', () => {
        render(
            <ThemeProvider theme={theme}>
                <AccountUsageProgressBar accessibleName="Below warning usage" usedPercent={79} />
                <AccountUsageProgressBar accessibleName="Warning boundary usage" usedPercent={80} />
                <AccountUsageProgressBar accessibleName="Warning maximum usage" usedPercent={99} />
                <AccountUsageProgressBar accessibleName="Reached usage" usedPercent={100} />
            </ThemeProvider>,
        )

        const neutral = screen.getByRole('progressbar', { name: 'Below warning usage' })
        const warningBoundary = screen.getByRole('progressbar', { name: 'Warning boundary usage' })
        const warningMaximum = screen.getByRole('progressbar', { name: 'Warning maximum usage' })
        const reached = screen.getByRole('progressbar', { name: 'Reached usage' })

        expect(neutral).toHaveAttribute('aria-valuenow', '79')
        expect(warningBoundary).toHaveAttribute('aria-valuenow', '80')
        expect(warningMaximum).toHaveAttribute('aria-valuenow', '99')
        expect(reached).toHaveAttribute('aria-valuenow', '100')
        expect(progressFill(neutral)).toHaveStyle({ backgroundColor: theme.palette.text.secondary })
        expect(progressFill(warningBoundary)).toHaveStyle({ backgroundColor: theme.palette.warning.main })
        expect(progressFill(warningMaximum)).toHaveStyle({ backgroundColor: theme.palette.warning.main })
        expect(progressFill(reached)).toHaveStyle({ backgroundColor: theme.palette.error.main })
        expect(neutral).toHaveStyle({ backgroundColor: theme.palette.custom.track })
    })
})
