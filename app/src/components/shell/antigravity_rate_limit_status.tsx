import SpeedOutlined from '@mui/icons-material/SpeedOutlined'
import { Button } from '@mui/material'
import { useEffect, useState, type MouseEvent } from 'react'
import { useAntigravityRateLimits } from '../hooks/use_antigravity_rate_limits'
import { useSelectedAgentAccountId } from '../hooks/use_selected_agent_account_id'
import { AntigravityRateLimitDetails } from './antigravity_rate_limit_details'
import { antigravityRateLimitPresentation } from './antigravity_rate_limit_status_data'
import { MobileStatusRow } from './mobile_status_row'
import { StatusDetailsSurface } from './status_details_surface'

const RESET_CLOCK_UPDATE_INTERVAL_MS = 30_000

interface AntigravityRateLimitStatusProps {
    mobile?: boolean
}

/** Account-wide Antigravity rate-limit status. Own subscription stays at this leaf boundary. */
export function AntigravityRateLimitStatus({ mobile = false }: AntigravityRateLimitStatusProps) {
    const rateLimitState = useAntigravityRateLimits(useSelectedAgentAccountId('antigravity'))
    const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null)
    const [currentTime, setCurrentTime] = useState(Date.now)

    useEffect(() => {
        const interval = setInterval(() => setCurrentTime(Date.now()), RESET_CLOCK_UPDATE_INTERVAL_MS)

        return () => clearInterval(interval)
    }, [])

    const presentation = antigravityRateLimitPresentation(rateLimitState)
    if (!presentation) return null
    const { accessibleState, highestUsedPercent, nearLimit, reached, receivedAt, snapshot } = presentation
    const statusColor = reached ? 'error.main' : nearLimit ? 'warning.main' : 'text.secondary'
    const summary = highestUsedPercent === null ? 'unavailable' : `${Math.round(highestUsedPercent)}% used`
    const openDetails = (event: MouseEvent<HTMLElement>) => {
        setAnchorElement(event.currentTarget)
    }
    const closeDetails = () => {
        setAnchorElement(null)
    }
    const accessibleName = `Antigravity usage ${summary}${accessibleState}`

    return (
        <>
            {mobile ? (
                <MobileStatusRow
                    accessibleName={accessibleName}
                    icon={<SpeedOutlined sx={{ fontSize: 18 }} />}
                    label="Antigravity usage"
                    onClick={openDetails}
                    tone={statusColor}
                    value={summary}
                />
            ) : (
                <Button
                    aria-label={accessibleName}
                    onClick={openDetails}
                    size="small"
                    startIcon={<SpeedOutlined sx={{ fontSize: 14 }} />}
                    sx={{ color: statusColor, fontSize: 'inherit', minWidth: 0, p: 0.5, whiteSpace: 'nowrap' }}
                >
                    Antigravity {summary}
                </Button>
            )}
            <StatusDetailsSurface anchorElement={anchorElement} labelId="antigravity-rate-limit-title" mobile={mobile} onClose={closeDetails}>
                <AntigravityRateLimitDetails
                    currentTime={currentTime}
                    stale={rateLimitState.stale}
                    receivedAt={receivedAt}
                    snapshot={snapshot}
                />
            </StatusDetailsSurface>
        </>
    )
}
