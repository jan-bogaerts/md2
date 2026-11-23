import {
    Alert,
    Button,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Stack,
    TextField,
    Typography,
} from '@mui/material'
import type { ChangeEvent } from 'react'
import { useState } from 'react'
import type { ReleaseBranchCandidate } from '../../../data/data_types'
import type { ReleaseCompletionPhase } from '../../../services/release_operations'
import { ReleaseBranchCheckbox } from './release_branch_checkbox'

interface CompleteReleaseDialogProps {
    branchCandidates: ReleaseBranchCandidate[]
    defaultSelectAll: boolean
    phase: ReleaseCompletionPhase | null
    suggestedReleaseName?: string
    open: boolean
    onClose: () => void
    onCompleteRelease: (releaseName: string, selectedBranchNames: string[]) => Promise<void>
    onSelectAllDefaultChange: (selected: boolean) => void
}

const PHASE_FEEDBACK: Record<ReleaseCompletionPhase, { actionLabel: string; progressLabel: string; text: string }> = {
    cleaningSelectedBranches: {
        actionLabel: 'Cleaning up...',
        progressLabel: 'Cleaning selected branches',
        text: 'Cleaning selected branches...',
    },
    collectingReleaseData: {
        actionLabel: 'Collecting...',
        progressLabel: 'Collecting release data',
        text: 'Collecting release data...',
    },
    committingRelease: {
        actionLabel: 'Committing...',
        progressLabel: 'Committing release',
        text: 'Committing release...',
    },
    preparing: {
        actionLabel: 'Preparing...',
        progressLabel: 'Preparing release',
        text: 'Preparing release...',
    },
    pushingRelease: {
        actionLabel: 'Pushing...',
        progressLabel: 'Pushing release',
        text: 'Pushing release...',
    },
}

/** Dialog for confirming and naming release completion. */
export function CompleteReleaseDialog(props: CompleteReleaseDialogProps) {
    const {
        branchCandidates,
        defaultSelectAll,
        phase,
        suggestedReleaseName,
        onClose,
        onCompleteRelease,
        onSelectAllDefaultChange,
        open,
    } = props
    const [releaseName, setReleaseName] = useState(suggestedReleaseName ?? '')
    const [selectedBranchNames, setSelectedBranchNames] = useState<Set<string>>(
        defaultSelectAll ? new Set(branchCandidates.map(({ branchName }) => branchName)) : new Set(),
    )
    const busy = phase !== null
    const feedback = phase === null ? null : PHASE_FEEDBACK[phase]

    const handleReleaseNameChange = (event: ChangeEvent<HTMLInputElement>) => {
        setReleaseName(event.target.value)
    }

    const handleCompleteClick = async () => {
        if (releaseName.length === 0) return

        const selectedBranches = branchCandidates
            .map(({ branchName }) => branchName)
            .filter((branchName) => selectedBranchNames.has(branchName))
        await onCompleteRelease(releaseName, selectedBranches)
    }
    const handleBranchChange = (branchName: string, checked: boolean) => {
        const nextSelectedBranchNames = new Set(selectedBranchNames)
        if (checked) nextSelectedBranchNames.add(branchName)
        else nextSelectedBranchNames.delete(branchName)
        setSelectedBranchNames(nextSelectedBranchNames)
    }
    const handleSelectAll = () => {
        setSelectedBranchNames(new Set(branchCandidates.map(({ branchName }) => branchName)))
        onSelectAllDefaultChange(true)
    }
    const handleClearAll = () => {
        setSelectedBranchNames(new Set())
        onSelectAllDefaultChange(false)
    }

    return (
        <Dialog fullWidth maxWidth="xs" onClose={busy ? undefined : onClose} open={open}>
            <DialogTitle>Complete release</DialogTitle>
            <DialogContent>
                <Stack spacing={2} sx={{ pt: 1 }}>
                    {feedback ? (
                        <Alert icon={<CircularProgress aria-label={feedback.progressLabel} size={20} />} severity="info">
                            {feedback.text}
                        </Alert>
                    ) : null}
                    <TextField
                        disabled={busy}
                        label="Release name"
                        onChange={handleReleaseNameChange}
                        size="small"
                        value={releaseName}
                    />
                    {branchCandidates.length > 0 ? (
                        <Stack spacing={1}>
                            <Typography color="text.secondary">Delete local branches</Typography>
                            <Stack direction="row" spacing={1}>
                                <Button disabled={busy} onClick={handleSelectAll} size="small">Select all</Button>
                                <Button disabled={busy} onClick={handleClearAll} size="small">Clear all</Button>
                            </Stack>
                            {branchCandidates.map((candidate) => (
                                <ReleaseBranchCheckbox
                                    candidate={candidate}
                                    checked={selectedBranchNames.has(candidate.branchName)}
                                    disabled={busy}
                                    key={candidate.branchName}
                                    onChange={handleBranchChange}
                                />
                            ))}
                        </Stack>
                    ) : null}
                </Stack>
            </DialogContent>
            <DialogActions>
                <Button disabled={busy} onClick={onClose}>Cancel</Button>
                <Button
                    disabled={releaseName.length === 0 || busy}
                    onClick={handleCompleteClick}
                    startIcon={feedback ? <CircularProgress aria-hidden="true" color="inherit" size={16} /> : undefined}
                    variant="contained"
                >
                    {feedback?.actionLabel ?? 'Complete release'}
                </Button>
            </DialogActions>
        </Dialog>
    )
}
