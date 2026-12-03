import { Box, ButtonBase, Stack, Tooltip, Typography, type SxProps, type Theme } from '@mui/material'
import type { ReactNode } from 'react'
import type { AgentTokenUsage } from '../../../../data/data_types'
import { TokenCount } from '../../../agents/token_count'
import type { CommitReference } from '../../../../data/electron_action_bridge'
import type { AgentFileChangeUsage } from '../../../../services/agents/agent_usage'
import type { ActionUsageScope } from './action_usage_scope_store'
import type { ActionUsageValues } from './action_usage_summary_data'
import type { ActionUsageValuesSnapshot } from './action_usage_values_service'

const NUMBER_FORMAT = new Intl.NumberFormat('en-US')
const USAGE_CONTROL_SX: SxProps<Theme> = {
    borderBottom: '1px dotted',
    borderColor: 'custom.borderHover',
    borderRadius: '4px',
    color: 'text.secondary',
    cursor: 'pointer',
    fontSize: 'caption.fontSize',
    lineHeight: 'caption.lineHeight',
    px: 0.25,
    '&:hover': { bgcolor: 'custom.track', color: 'primary.main' },
    '&.Mui-focusVisible': {
        boxShadow: (theme) => `0 0 0 3px ${theme.palette.custom.primaryBg}`,
        color: 'primary.main',
        outline: '1px solid',
        outlineColor: 'primary.main',
    },
}

interface ActionUsageSummaryProps {
    onToggleScope: () => void
    snapshot: ActionUsageValuesSnapshot
}

function commitLine(commit: CommitReference) {
    return `${commit.commit.slice(0, 7)}: +${NUMBER_FORMAT.format(commit.insertions)} / -${NUMBER_FORMAT.format(commit.deletions)}`
}

function scopeName(scope: ActionUsageScope, actionScopeLabel: string) {
    return scope === 'conversation' ? 'Conversation' : actionScopeLabel
}

function scopeTooltip(
    definition: string,
    conversationValue: string | null,
    actionCardValue: string,
    scope: ActionUsageScope,
    actionScopeLabel: string,
    activeDetails?: ReactNode,
) {
    const switchTarget = scope === 'conversation' ? actionScopeLabel : 'Conversation'
    const interactionExplanation = conversationValue === null
        ? `Conversation unavailable; clicking keeps ${actionScopeLabel} scope.`
        : `Click to switch to ${switchTarget}.`

    return (
        <Stack spacing={0.5}>
            <Typography color="inherit" variant="caption">{definition}</Typography>
            <Typography color="inherit" variant="caption">
                Active scope: {scopeName(scope, actionScopeLabel)}. {interactionExplanation}
            </Typography>
            <Typography color="inherit" variant="caption">
                Conversation{scope === 'conversation' ? ' (active)' : ''}: {conversationValue ?? 'unavailable'}
            </Typography>
            <Typography color="inherit" variant="caption">
                {actionScopeLabel}{scope === 'actionCard' ? ' (active)' : ''}: {actionCardValue}
            </Typography>
            {activeDetails}
        </Stack>
    )
}

function tokenValue(usage: AgentTokenUsage) {
    return `${NUMBER_FORMAT.format(usage.totalTokens)} tokens`
}

interface ResolvedChanges extends AgentFileChangeUsage {
    fromCommits: boolean
    partial: boolean
}

function changeValue(usage: ResolvedChanges | null) {
    if (!usage) return '+0 / -0'
    const value = `+${NUMBER_FORMAT.format(usage.insertions)} / -${NUMBER_FORMAT.format(usage.deletions)}`

    return usage.partial ? `${value} (partial)` : value
}

/**
 * Picks the change source for one scope: the conversation file-change count when the transcript
 * reported one, otherwise the captured Git commit totals. `null` means neither source has data.
 */
function resolveChanges(usage: ActionUsageValues): ResolvedChanges | null {
    if (usage.changes?.complete) return { ...usage.changes, fromCommits: false, partial: false }
    const { deletions, insertions } = usage.lines
    if (usage.changes && !usage.changes.complete) {
        if (usage.lines.commits.length > 0) {
            return { complete: true, deletions, fromCommits: true, insertions, partial: false }
        }

        return { ...usage.changes, fromCommits: false, partial: true }
    }
    if (insertions + deletions === 0) return null

    return { complete: true, deletions, fromCommits: true, insertions, partial: false }
}

function changeDefinition(usage: ActionUsageValues, changes: ResolvedChanges) {
    if (changes.fromCommits && usage.changes?.complete === false) {
        return 'Changes are additions plus deletions in captured Git commit diffs because the provider file-change total is partial.'
    }
    if (changes.fromCommits) {
        return 'Changes are additions plus deletions in captured Git commit diffs; the conversation reported no file changes.'
    }
    if (changes.partial) {
        return 'Changes are known additions and deletions across completed provider file changes. The provider total is partial because at least one completed file change had no counts.'
    }

    return 'Changes are additions and deletions across completed provider file-change patches.'
}

/** Usage controls for one agent action in card or project scope. */
export function ActionUsageSummary(props: ActionUsageSummaryProps) {
    const { onToggleScope, snapshot } = props
    const conversationUsage = snapshot.conversation
    const activeScope = snapshot.activeScope
    const activeUsage = activeScope === 'conversation' && conversationUsage
        ? conversationUsage
        : snapshot.actionCard
    const activeLines = activeUsage.lines
    const activeChanges = resolveChanges(activeUsage)
    const conversationChanges = snapshot.conversation ? resolveChanges(snapshot.conversation) : null
    const actionCardChanges = resolveChanges(snapshot.actionCard)
    const commitDetails = (
        <>
            <Typography color="inherit" variant="caption">
                files changed: {NUMBER_FORMAT.format(activeLines.filesChanged)}, insertions: {NUMBER_FORMAT.format(activeLines.insertions)},
                {' '}deletions: {NUMBER_FORMAT.format(activeLines.deletions)}
            </Typography>
            {activeLines.commits.map((commit, index) => (
                <Typography color="inherit" key={`${commit.repositoryRoot}\u0000${commit.commit}\u0000${index}`} variant="caption">
                    {commitLine(commit)}
                </Typography>
            ))}
        </>
    )
    const activeScopeName = scopeName(activeScope, snapshot.actionScopeLabel)
    return (
        <Box
            sx={{
                alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 1, minWidth: 0,
                '@container (max-width: 420px)': { flexWrap: 'nowrap', gap: 0.5 },
            }}
        >
            <Tooltip describeChild title={scopeTooltip(
                'Tokens are cumulative provider token usage.',
                snapshot.conversation ? tokenValue(snapshot.conversation.tokens) : null,
                tokenValue(snapshot.actionCard.tokens),
                activeScope,
                snapshot.actionScopeLabel,
            )}>
                <ButtonBase
                    aria-label={`Tokens, ${activeScopeName} scope`}
                    onClick={onToggleScope}
                    sx={USAGE_CONTROL_SX}
                >
                    <Box
                        component="span"
                        data-usage-prefix
                        sx={{ '@container (max-width: 420px)': { display: 'none' } }}
                    >
                        tokens:{' '}
                    </Box>
                    <TokenCount value={activeUsage.tokens.totalTokens} />
                </ButtonBase>
            </Tooltip>
            {activeChanges ? (
                <Tooltip describeChild title={scopeTooltip(
                    changeDefinition(activeUsage, activeChanges),
                    snapshot.conversation ? changeValue(conversationChanges) : null,
                    changeValue(actionCardChanges),
                    activeScope,
                    snapshot.actionScopeLabel,
                    activeChanges.fromCommits ? commitDetails : undefined,
                )}>
                    <ButtonBase
                        aria-label={`Changes, ${activeScopeName} scope`}
                        onClick={onToggleScope}
                        sx={USAGE_CONTROL_SX}
                    >
                        <Box
                            component="span"
                            data-usage-prefix
                            sx={{ '@container (max-width: 420px)': { display: 'none' } }}
                        >
                            changes:&nbsp;
                        </Box>
                        <Box component="span" sx={{ color: 'success.main' }}>
                            +{NUMBER_FORMAT.format(activeChanges.insertions)}
                        </Box>
                        &nbsp;/&nbsp;
                        <Box component="span" sx={{ color: 'error.main' }}>
                            -{NUMBER_FORMAT.format(activeChanges.deletions)}
                        </Box>
                        {activeChanges.partial ? ' (partial)' : null}
                    </ButtonBase>
                </Tooltip>
            ) : null}
        </Box>
    )
}
