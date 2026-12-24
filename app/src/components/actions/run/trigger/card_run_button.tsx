import { Box, Button, Tooltip } from '@mui/material'
import Circle from 'mdi-material-ui/Circle'
import HelpCircleOutline from 'mdi-material-ui/HelpCircleOutline'
import Play from 'mdi-material-ui/Play'
import TimerOutlined from '@mui/icons-material/TimerOutlined'
import type { MouseEvent } from 'react'
import type { ActionContext } from '../../../../data/action_context'
import type { CardHeader } from '../../../../data/data_types'
import { cardPopupService } from '../../../../services/card_popup_service'
import { agentStateDescription } from '../../../../services/agents/card_agent_state'
import { useCardAgentState } from '../../../hooks/use_agent_acknowledgements'
import { useRunningActionForContext } from '../../../hooks/use_action_runs'
import { useProjectReadOnly } from '../../../hooks/use_project_read_only'
import { usePendingActionScheduleForCard } from '../../../hooks/use_pending_action_schedule'
import { TaskProgressIndicator } from './task_progress_indicator'

interface CardRunButtonProps {
    card: { header: Pick<CardHeader, 'internalId'> }
    context: ActionContext
}

/** Opens the card action selector and run popup, and surfaces the card's agent state. */
export function CardRunButton({ card, context }: CardRunButtonProps) {
    const agentState = useCardAgentState(card.header.internalId)
    const runningRun = useRunningActionForContext(context)
    const readOnly = useProjectReadOnly()
    const scheduled = usePendingActionScheduleForCard(card.header.internalId)
    const liveStatus = runningRun?.status
    const isQueued = liveStatus === 'queued'
    const isWaiting = liveStatus ? liveStatus === 'waitingForInput' : agentState === 'waiting for input'
    const isRunning = liveStatus ? liveStatus === 'running' : agentState === 'running'
    const isUnseen = !isQueued && !isWaiting && !isRunning && agentState === 'unseen result'
    const stateDescription = isQueued
        ? 'Action is queued'
        : isWaiting
            ? agentStateDescription('waiting for input')
            : isRunning && agentState !== 'running'
                ? 'Action is running'
                : agentStateDescription(agentState)
    const stateColor = isWaiting ? 'warning.main' : isUnseen ? 'info.main' : null
    const accent = stateColor ?? 'primary.main'
    const restingBorderColor = isRunning ? 'transparent' : stateColor ?? 'custom.neutralActionBorder'
    const activeBorderColor = isRunning ? 'transparent' : accent
    const handleRun = (event: MouseEvent<HTMLButtonElement>) => {
        cardPopupService.toggleAction(context, event.currentTarget)
    }

    const button = (
        <Box
            sx={(theme) => ({
                borderRadius: 99,
                display: 'inline-flex',
                overflow: 'hidden',
                p: isRunning ? '1.5px' : 0,
                position: 'relative',
                ...(isRunning && {
                    '@keyframes md2-run-spin': { to: { transform: 'rotate(1turn)' } },
                    '&::before': {
                        animation: 'md2-run-spin 1s linear infinite',
                        background: `conic-gradient(from 0deg, ${theme.palette.custom.runActive}, transparent 55%)`,
                        content: '""',
                        inset: '-50%',
                        pointerEvents: 'none',
                        position: 'absolute',
                    },
                }),
            })}
        >
            <Button
                aria-label={stateDescription ? `Run — ${stateDescription}` : 'Run'}
                disabled={readOnly}
                onClick={handleRun}
                size="small"
                startIcon={<Play sx={{ fontSize: '13px !important' }} />}
                sx={{
                    bgcolor: 'custom.card',
                    borderColor: restingBorderColor,
                    borderRadius: 99,
                    color: stateColor ?? 'custom.neutralActionText',
                    fontSize: 11.5,
                    height: 26,
                    minWidth: 0,
                    position: 'relative',
                    px: 1.25,
                    zIndex: 1,
                    '&:hover, &.Mui-focusVisible': { bgcolor: 'custom.card', borderColor: activeBorderColor, color: accent },
                }}
                variant="outlined"
            >
                Run
            </Button>
            {isWaiting ? <HelpCircleOutline sx={{ color: accent, fontSize: 11, position: 'absolute', right: -2, top: -2, zIndex: 2 }} /> : null}
            {isUnseen ? <Circle sx={{ color: accent, fontSize: 8, position: 'absolute', right: 0, top: 0, zIndex: 2 }} /> : null}
            {scheduled ? <TimerOutlined aria-label="Action scheduled" sx={{ bottom: 0, color: 'warning.main', fontSize: 12, position: 'absolute', right: 0, zIndex: 2 }} /> : null}
        </Box>
    )

    return (
        <Box sx={{ display: 'inline-flex', flexDirection: 'column', gap: 0.25 }}>
            <Tooltip title={stateDescription ?? ''}>{button}</Tooltip>
            {runningRun?.status === 'running' ? <TaskProgressIndicator runId={runningRun.runId} /> : null}
        </Box>
    )
}
