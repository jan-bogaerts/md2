import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { copyright, productName, version } from '../../../../package.json';

const APPLICATION_ICON_SOURCE = `${import.meta.env.BASE_URL}favicon.svg`;
const ICON_SIZE = 64;

/** Displays the product details bundled with this build. */
export function AboutDialog({ onClose }: { onClose: () => void }) {
    return (
        <Dialog open onClose={onClose} aria-labelledby="about-title" maxWidth="xs" fullWidth
            slotProps={{
                backdrop: { sx: { backdropFilter: 'blur(2px)', bgcolor: 'rgba(16,24,40,0.45)' } },
                paper: { sx: { borderRadius: '14px', border: 1, borderColor: 'divider', boxShadow: '0 24px 60px rgba(16,24,40,0.28)' } },
            }}>
            <DialogTitle id="about-title">About</DialogTitle>
            <DialogContent dividers>
                <Stack spacing={1} sx={{ alignItems: 'center' }}>
                    <Box component="img" src={APPLICATION_ICON_SOURCE} alt={`${productName} application icon`} width={ICON_SIZE} height={ICON_SIZE} />
                    <Typography variant="h5">{productName}</Typography>
                    <Typography>Version {version}</Typography>
                    <Typography color="text.secondary" variant="body2">{copyright}</Typography>
                </Stack>
            </DialogContent>
            <DialogActions sx={{ bgcolor: 'background.default', px: 2.5, py: 2 }}>
                <Button onClick={onClose} variant="contained">Close</Button>
            </DialogActions>
        </Dialog>
    );
}
