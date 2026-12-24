import type { SxProps, Theme } from '@mui/material'

/** Outlined toolbar button that stays neutral at rest so only the primary action carries strong color. */
export const NEUTRAL_OUTLINED_BUTTON_SX: SxProps<Theme> = {
    borderColor: 'custom.neutralActionBorder',
    color: 'custom.neutralActionText',
};
