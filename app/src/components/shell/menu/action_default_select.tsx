import { Select, Stack, Typography, type SelectProps } from '@mui/material';

/** Keep the visible label above the control, including when a saved value is empty. */
export function ActionDefaultSelect({ label, ...props }: SelectProps<string> & { label: string }) {
    return (
        <Stack spacing={0.9} sx={{ width: '100%', minWidth: 0 }}>
            <Typography color="text.secondary" sx={{ fontSize: 12, fontWeight: 600 }}>{label}</Typography>
            <Select<string> {...props} aria-label={label} displayEmpty size="small" sx={{ height: 42, borderRadius: '9px' }} />
        </Stack>
    );
}
