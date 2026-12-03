import { LinearProgress } from '@mui/material'

const WARNING_PERCENT = 80
const REACHED_PERCENT = 100

function progressTone(usedPercent: number) {
    if (usedPercent >= REACHED_PERCENT) return 'error.main'
    if (usedPercent >= WARNING_PERCENT) return 'warning.main'

    return 'text.secondary'
}

interface AccountUsageProgressBarProps {
    accessibleName: string
    usedPercent: number
}

/** Shows one account-limit window's usage without changing its reported percentage. */
export function AccountUsageProgressBar({ accessibleName, usedPercent }: AccountUsageProgressBarProps) {
    return (
        <LinearProgress
            aria-label={accessibleName}
            sx={{
                '& .MuiLinearProgress-bar': { bgcolor: progressTone(usedPercent) },
                bgcolor: 'custom.track',
                borderRadius: 1,
                height: (theme) => theme.spacing(0.5),
                width: '100%',
            }}
            value={usedPercent}
            variant="determinate"
        />
    )
}
