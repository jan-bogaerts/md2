import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, Typography } from '@mui/material'
import { useState } from 'react'
import type {
    CodexRateLimitResetCredit,
    CodexRateLimitResetCreditsSummary,
    CodexResetCreditOutcome,
} from '../../data/electron_codex_runtime_bridge'
import { codexRateLimitService, type CodexResetCreditState } from '../../services/agents/codex_rate_limit_service'

const UNIX_MILLISECONDS_THRESHOLD = 1_000_000_000_000
const FALLBACK_RESET_TITLE = 'Banked Codex reset'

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
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0, py: 0.25 }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
                {expiry ? <Typography color="text.secondary" variant="caption">{expiry}</Typography> : null}
            </Box>
            <Button disabled={redemption.redeeming} onClick={handleSelect} size="small" sx={{ flexShrink: 0 }} variant="text">
                {active ? 'Redeeming…' : 'Use reset'}
            </Button>
        </Stack>
    )
}

interface CodexResetCreditGroup {
    credits: CodexRateLimitResetCredit[]
    description: string | null
    resetType: string
    title: string
}

function displayedTitle(credit: CodexRateLimitResetCredit) {
    return credit.title?.trim() || FALLBACK_RESET_TITLE
}

function groupAvailableCredits(credits: CodexRateLimitResetCredit[]) {
    const groups: CodexResetCreditGroup[] = []

    for (const credit of credits) {
        const title = displayedTitle(credit)
        const group = groups.find((candidate) => (
            candidate.resetType === credit.resetType
            && candidate.title === title
            && candidate.description === credit.description
        ))
        if (group) {
            group.credits.push(credit)
            continue
        }
        groups.push({ credits: [credit], description: credit.description, resetType: credit.resetType, title })
    }

    return groups
}

interface CodexResetCreditGroupProps {
    group: CodexResetCreditGroup
    onSelect(credit: CodexRateLimitResetCredit): void
    redemption: CodexResetCreditState
}

function CodexResetCreditGroup({ group, onSelect, redemption }: CodexResetCreditGroupProps) {
    return (
        <Stack spacing={1} sx={{ p: 2 }}>
            <Box>
                <Typography sx={{ color: 'text.primary', fontWeight: 600 }} variant="body2">
                    {group.title}
                </Typography>
                {group.description
                    ? <Typography color="text.secondary" variant="caption">{group.description}</Typography>
                    : null}
            </Box>
            <Stack divider={<Divider flexItem />}>
                {group.credits.map((credit) => (
                    <CodexResetCreditRow credit={credit} key={credit.id} onSelect={onSelect} redemption={redemption} />
                ))}
            </Stack>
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
    const creditGroups = groupAvailableCredits(availableCredits)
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
            {creditGroups.length > 0 ? (
                <Stack divider={<Divider flexItem />}>
                    {creditGroups.map((group) => (
                        <CodexResetCreditGroup
                            group={group}
                            key={JSON.stringify([group.resetType, group.title, group.description])}
                            onSelect={selectCredit}
                            redemption={redemption}
                        />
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
