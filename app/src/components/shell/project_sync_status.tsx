import { Box, CircularProgress, Stack } from '@mui/material'
import CloudUploadOutline from 'mdi-material-ui/CloudUploadOutline'
import ContentSaveOutline from 'mdi-material-ui/ContentSaveOutline'
import { useProjectPersistence } from '../hooks/use_project_persistence'
import { useProjectSession } from '../hooks/use_project_session'
import { MobileStatusRow } from './mobile_status_row'

/** Status-bar state for local saves and remote pushes. */
export function ProjectSyncStatus({ mobile = false }: { mobile?: boolean }) {
    const { hasPendingPush, localSaveState } = useProjectPersistence()
    const { isPushing } = useProjectSession()
    const isSaving = localSaveState === 'saving'
    const localSaveLabel = isSaving ? 'Saving changes...' : localSaveState === 'dirty' ? 'Dirty' : 'Saved locally'
    const remotePushLabel = isPushing ? 'Pushing...' : hasPendingPush ? 'Changes ready to push' : 'Synced'
    const localSaveTone = localSaveState === 'saved' ? 'text.secondary' : 'warning.main'
    const localSaveLabelTone = localSaveState === 'saved' ? 'text.secondary' : 'custom.warningLabel'
    const isRemotePending = hasPendingPush || isPushing
    const remotePushTone = isRemotePending ? 'warning.main' : 'text.secondary'
    const remotePushLabelTone = isRemotePending ? 'custom.warningLabel' : 'text.secondary'

    if (mobile) {
        return (
            <>
                <MobileStatusRow
                    icon={isSaving ? <CircularProgress aria-label="Saving" color="inherit" size={18} /> : <ContentSaveOutline sx={{ fontSize: 18 }} />}
                    label="Local save"
                    tone={localSaveTone}
                    value={localSaveLabel}
                    valueTone={localSaveLabelTone}
                />
                <MobileStatusRow
                    icon={isPushing ? <CircularProgress aria-label="Pushing" color="inherit" size={18} /> : <CloudUploadOutline sx={{ fontSize: 18 }} />}
                    label="Remote push"
                    tone={remotePushTone}
                    value={remotePushLabel}
                    valueTone={remotePushLabelTone}
                />
            </>
        )
    }

    return (
        <>
            <Stack
                direction="row"
                spacing={0.75}
                sx={{ alignItems: 'center', color: localSaveTone }}
            >
                {isSaving ? <CircularProgress aria-label="Saving" color="inherit" size={14} /> : <ContentSaveOutline sx={{ fontSize: 14 }} />}
                <Box component="span" sx={{ color: localSaveLabelTone }}>{localSaveLabel}</Box>
            </Stack>
            <Stack
                direction="row"
                spacing={0.75}
                sx={{ alignItems: 'center', color: remotePushTone }}
            >
                {isPushing ? <CircularProgress aria-label="Pushing" color="inherit" size={14} /> : <CloudUploadOutline sx={{ fontSize: 14 }} />}
                <Box component="span" sx={{ color: remotePushLabelTone }}>{remotePushLabel}</Box>
            </Stack>
        </>
    )
}
