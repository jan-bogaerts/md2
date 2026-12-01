import { Box, Stack, Typography } from '@mui/material'
import CardsOutline from 'mdi-material-ui/CardsOutline'
import { useActiveCardCount } from '../hooks/use_active_card_count'
import { useBackgroundCardCount } from '../hooks/use_background_card_count'
import { MobileStatusRow } from './mobile_status_row'

/** Status-bar totals for all project cards and active cards. */
export function CardCountSummary({ mobile = false }: { mobile?: boolean }) {
    const activeCardCount = useActiveCardCount()
    const totalCardCount = activeCardCount + useBackgroundCardCount()

    if (mobile) {
        return (
            <MobileStatusRow
                icon={<CardsOutline sx={{ fontSize: 18 }} />}
                label="Cards"
                value={`${totalCardCount.toLocaleString('en-US')} total · ${activeCardCount.toLocaleString('en-US')} active`}
            />
        )
    }

    return (
        <>
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                <CardsOutline sx={{ color: 'text.secondary', fontSize: 14 }} />
                <Typography component="span" sx={{ color: 'text.primary', fontSize: 'inherit', fontWeight: 600 }}>
                    {totalCardCount}
                </Typography>
                <Box component="span">cards</Box>
            </Stack>
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                <Box sx={{ bgcolor: 'success.main', borderRadius: '50%', height: 7, width: 7 }} />
                <Typography component="span" sx={{ color: 'text.primary', fontSize: 'inherit', fontWeight: 600 }}>
                    {activeCardCount}
                </Typography>
                <Box component="span">active</Box>
            </Stack>
        </>
    )
}
