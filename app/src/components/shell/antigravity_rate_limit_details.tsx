import { Divider, Stack, Typography } from '@mui/material';
import type { AntigravityRateLimitSnapshot } from '../../data/electron_antigravity_runtime_bridge';
import { AccountUsageProgressBar } from './account_usage_progress_bar';

const POPOVER_WIDTH = 360;

interface AntigravityRateLimitDetailsProps {
    snapshot: AntigravityRateLimitSnapshot
    stale: boolean
    currentTime: number
    receivedAt: number
}

export function AntigravityRateLimitDetails({ snapshot, stale, currentTime, receivedAt }: AntigravityRateLimitDetailsProps) {
    return (
        <Stack
            divider={<Divider />}
            sx={{
                width: POPOVER_WIDTH,
                maxWidth: '100%',
                maxHeight: 'calc(100dvh - 32px)',
                overflowWrap: 'anywhere',
                '.MuiDialog-paper &': { width: '100%' },
            }}
        >
            <Typography id="antigravity-rate-limit-title" component="h2" variant="subtitle2" sx={{ p: 2, fontWeight: 700 }}>
                Antigravity usage
            </Typography>
            <Stack divider={<Divider />} sx={{ minHeight: 0, overflowY: 'auto' }}>
                {stale || !snapshot.available ? (
                    <Typography sx={{ p: 2 }}>Quota unavailable</Typography>
                ) : snapshot.windows.map((window) => {
                    const { group, name, id, limitId, remaining, resetsAt, usedPercent } = window;
                    const label = `${group} / ${name} / ${id}`;
                    const allowance = usedPercent === null ? `${remaining} remaining` : `${Math.round(usedPercent)}% used`;
                    const reset = resetsAt && resetsAt > currentTime ? new Date(resetsAt).toLocaleString() : 'unavailable';

                    return (
                        <Stack key={`${limitId}/${id}`} spacing={1} sx={{ p: 2 }}>
                            <Typography variant="body2">{label}</Typography>
                            <Typography color="text.secondary" variant="caption">
                                {allowance} &middot; Reset {reset}
                            </Typography>
                            {usedPercent !== null && (
                                <AccountUsageProgressBar accessibleName={`Antigravity ${label} usage`} usedPercent={usedPercent} />
                            )}
                        </Stack>
                    );
                })}
            </Stack>
            <Typography color="text.secondary" variant="caption" sx={{ p: 2, bgcolor: 'background.default' }}>
                Updated {new Date(receivedAt).toLocaleTimeString()}
            </Typography>
        </Stack>
    );
}
