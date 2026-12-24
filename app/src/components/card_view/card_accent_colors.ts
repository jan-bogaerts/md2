import type { Theme } from '@mui/material'
import { alpha, lighten } from '@mui/material/styles'

const LIGHT_ID_TINT_OPACITY = 0.16
const DARK_ID_TINT_OPACITY = 0.1
const DARK_STRIPE_OPACITY = 0.7
const DARK_ID_TEXT_LIGHTEN = 0.3

export interface CardAccentColors {
    accent: string
    idBackground: string
    idText: string
    stripe: string
}

/** Map a configured built-in color to its theme equivalent; custom hues pass through unchanged. */
export function resolveAccentColor(theme: Theme, configuredColor: string) {
    return theme.palette.custom.accentColors[configuredColor.toLowerCase()] ?? configuredColor
}

/** Derive the type stripe, ID tint and readable ID text for a card from its configured color. */
export function cardAccentColors(theme: Theme, configuredColor: string): CardAccentColors {
    const accent = resolveAccentColor(theme, configuredColor)
    if (theme.palette.mode !== 'dark') {
        return { accent, idBackground: alpha(accent, LIGHT_ID_TINT_OPACITY), idText: accent, stripe: accent }
    }

    return {
        accent,
        idBackground: alpha(accent, DARK_ID_TINT_OPACITY),
        idText: lighten(accent, DARK_ID_TEXT_LIGHTEN),
        stripe: alpha(accent, DARK_STRIPE_OPACITY),
    }
}
