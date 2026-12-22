import { Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material'
import { useState, useSyncExternalStore, type ChangeEvent } from 'react'
import { cardStatusResolutionService } from '../../services/project/card_status_resolution_service'
import { useProjectConfig } from '../hooks/use_project_config'

const TITLE_ID = 'card-status-resolution-title'
const NO_TARGET_STATUS = ''

interface TargetStatusSelection {
    cardInternalId: string
    status: string
}

/** Asks how to handle one newly detected active card whose status has no configured board column. */
export function CardStatusResolutionDialog() {
    const snapshot = useSyncExternalStore(
        cardStatusResolutionService.subscribe,
        cardStatusResolutionService.getSnapshot,
        cardStatusResolutionService.getSnapshot,
    )
    const projectConfig = useProjectConfig()
    const [selection, setSelection] = useState<TargetStatusSelection | null>(null)
    const states = projectConfig?.states ?? []
    const targetStatus = snapshot && selection?.cardInternalId === snapshot.cardInternalId ? selection.status : NO_TARGET_STATUS
    const busy = !!snapshot?.busy

    const handleTargetStatusChange = (event: ChangeEvent<HTMLInputElement>) => {
        if (!snapshot) return
        setSelection({ cardInternalId: snapshot.cardInternalId, status: event.target.value })
    }
    const handleIgnore = () => cardStatusResolutionService.ignore()
    const handleAddStatus = () => void cardStatusResolutionService.addStatus()
    const handleChangeStatus = () => void cardStatusResolutionService.changeStatus(targetStatus)

    return (
        <Dialog aria-labelledby={TITLE_ID} fullWidth maxWidth="xs" open={snapshot !== null}>
            <DialogTitle id={TITLE_ID}>Card status has no column</DialogTitle>
            <DialogContent>
                <Stack spacing={2} sx={{ pt: 1 }}>
                    <Typography>
                        {snapshot?.cardId} {snapshot?.title}
                    </Typography>
                    <Typography color="text.secondary">
                        {snapshot?.status
                            ? `Status "${snapshot.status}" is not a configured column, so the card is not shown on the board.`
                            : 'The card has no status, so it is not shown on the board.'}
                    </Typography>
                    <TextField
                        disabled={busy}
                        fullWidth
                        label="New status"
                        onChange={handleTargetStatusChange}
                        select
                        size="small"
                        value={targetStatus}
                    >
                        {states.map(({ state }) => <MenuItem key={state} value={state}>{state}</MenuItem>)}
                    </TextField>
                </Stack>
            </DialogContent>
            <DialogActions>
                <Button disabled={busy} onClick={handleIgnore} variant="outlined">Ignore card</Button>
                <Button disabled={busy || !snapshot?.status} onClick={handleAddStatus} variant="outlined">Add status</Button>
                <Button disabled={busy || targetStatus === NO_TARGET_STATUS} onClick={handleChangeStatus} variant="contained">
                    Change card status
                </Button>
            </DialogActions>
        </Dialog>
    )
}
