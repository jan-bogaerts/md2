import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, Typography } from '@mui/material'
import { useState } from 'react'
import type {
    CodexRateLimitResetCredit,
    CodexRateLimitResetCreditsSummary,
    CodexResetCreditOutcome,
} from '../../data/electron_codex_runtime_bridge'
import { codexRateLimitService, type CodexResetCreditState } from '../../services/agents/codex_rate_limit_service'

const UNIX_MILLISECONDS_THRESHOLD = 1_000_000_000_000

function expiryLabel(expiresAt: number | null) {
    if (expiresAt === null) return null
    const expiresAtMilliseconds = expiresAt < UNIX_MILLISECONDS_THRESHOLD ? expiresAt * 1000 : expiresAt
    const localExpiry = new Date(expiresAtMilliseconds).toLocaleString([], {
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        month: 'short',
    })

    return `Expires ${localExpiry}`
}

function outcomeMessage(outcome: CodexResetCreditOutcome | null) {
    if (outcome === 'reset') return 'Reset applied. Limits refreshed.'
    if (outcome === 'alreadyRedeemed') return 'Reset was already applied. Limits refreshed.'

    return null
}

interface CodexResetCreditRowProps {
    credit: CodexRateLimitResetCredit
    onSelect(credit: CodexRateLimitResetCredit): void
    redemption: CodexResetCreditState
}

function CodexResetCreditRow({ credit, onSelect, redemption }: CodexResetCreditRowProps) {
    const handleSelect = () => onSelect(credit)
    const expiry = expiryLabel(credit.expiresAt)
    const active = redemption.redeeming && redemption.activeCreditId === credit.id

    return (
        <Stack spacing={0.75} sx={{ p: 2 }}>
            <Typography sx={{ color: 'text.primary', fontWeight: 600 }} variant="body2">
                {credit.title?.trim() || 'Banked Codex reset'}
            </Typography>
            {credit.description ? <Typography color="text.secondary" variant="caption">{credit.description}</Typography> : null}
            {expiry ? <Typography color="text.secondary" variant="caption">{expiry}</Typography> : null}
            <Box>
                <Button disabled={redemption.redeeming} onClick={handleSelect} size="small" variant="contained">
                    {active ? 'Redeeming…' : 'Use reset'}
                </Button>
            </Box>
        </Stack>
    )
}

interface CodexResetCreditSectionProps {
    accountId: string
    redemption: CodexResetCreditState
    summary: CodexRateLimitResetCreditsSummary
}

/** Displays only provider-confirmed banked reset credits and confirms their redemption. */
export function CodexResetCreditSection({ accountId, redemption, summary }: CodexResetCreditSectionProps) {
    const [selectedCredit, setSelectedCredit] = useState<CodexRateLimitResetCredit | null>(null)
    const availableCredits = summary.credits?.filter(({ status }) => status === 'available') ?? []
    const resultMessage = outcomeMessage(redemption.outcome)
    const selectCredit = (credit: CodexRateLimitResetCredit) => setSelectedCredit(credit)
    const closeConfirmation = () => setSelectedCredit(null)
    const confirmRedemption = () => {
        if (!selectedCredit || redemption.redeeming) return
        const { id } = selectedCredit
        setSelectedCredit(null)
        void codexRateLimitService.redeemResetCredit(accountId, id)
    }

    return (
        <>
            <Divider />
            <Box sx={{ p: 2 }}>
                <Typography component="h3" sx={{ color: 'text.primary', fontWeight: 700 }} variant="subtitle2">
                    Banked resets
                </Typography>
                <Typography color="text.secondary" variant="caption">
                    {summary.availableCount} {summary.availableCount === 1 ? 'reset' : 'resets'} available
                </Typography>
                {resultMessage ? <Typography color="success.main" role="status" variant="caption">{resultMessage}</Typography> : null}
            </Box>
            {availableCredits.length > 0 ? (
                <Stack divider={<Divider flexItem />}>
                    {availableCredits.map((credit) => (
                        <CodexResetCreditRow credit={credit} key={credit.id} onSelect={selectCredit} redemption={redemption} />
                    ))}
                </Stack>
            ) : null}
            <Dialog aria-labelledby="codex-reset-confirmation-title" onClose={closeConfirmation} open={selectedCredit !== null}>
                <DialogTitle id="codex-reset-confirmation-title">Use banked Codex reset?</DialogTitle>
                <DialogContent>
                    <Typography color="text.secondary" variant="body2">
                        This consumes one banked reset and resets every currently eligible Codex limit window.
                    </Typography>
                </DialogContent>
                <DialogActions>
                    <Button disabled={redemption.redeeming} onClick={closeConfirmation} variant="outlined">Cancel</Button>
                    <Button disabled={redemption.redeeming} onClick={confirmRedemption} variant="contained">Use reset</Button>
                </DialogActions>
            </Dialog>
        </>
    )
}
