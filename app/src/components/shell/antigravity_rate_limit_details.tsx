import { Stack, Typography } from '@mui/material';
import type { AntigravityRateLimitSnapshot } from '../../data/electron_antigravity_runtime_bridge';

interface AntigravityRateLimitDetailsProps {
    snapshot: AntigravityRateLimitSnapshot
    stale: boolean
    currentTime: number
    receivedAt: number
}

export function AntigravityRateLimitDetails({ snapshot, stale, currentTime, receivedAt }: AntigravityRateLimitDetailsProps) {
    return (
        <Stack spacing={1}>
            <Typography id="antigravity-rate-limit-title" variant="subtitle2">Antigravity usage</Typography>
            {stale || !snapshot.available ? <Typography>Quota unavailable</Typography> : snapshot.windows.map((window) => {
                const { group, name, id, remaining, resetsAt, usedPercent } = window;
                const allowance = usedPercent === null ? `${remaining} remaining` : `${Math.round(usedPercent)}% used`;
                const reset = resetsAt && resetsAt > currentTime ? new Date(resetsAt).toLocaleString() : 'unavailable';

                return (
                    <Typography key={`${window.limitId}/${id}`} variant="body2">
                        {group} / {name} / {id} &middot; {allowance} &middot; Reset {reset}
                    </Typography>
                );
            })}
            <Typography color="text.secondary" variant="caption">Updated {new Date(receivedAt).toLocaleTimeString()}</Typography>
        </Stack>
    );
}
