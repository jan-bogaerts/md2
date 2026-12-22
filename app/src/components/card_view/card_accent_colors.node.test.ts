import { describe, expect, it } from 'vitest'
import { alpha } from '@mui/material/styles'
import { createAppTheme } from '../../theme/app_theme'
import { DEFAULT_CARD_TYPES } from '../../data/data_types'
import { cardAccentColors, resolveAccentColor } from './card_accent_colors'

const CUSTOM_COLOR = '#123456'
const LIGHT_ID_TINT_OPACITY = 0.16

describe('resolveAccentColor', () => {
    it('maps every built-in card type color to a different dark color', () => {
        const theme = createAppTheme('dark')

        for (const { color } of DEFAULT_CARD_TYPES) {
            expect(resolveAccentColor(theme, color)).not.toBe(color)
        }
    })

    it('matches built-in colors regardless of hex casing', () => {
        const theme = createAppTheme('dark')
        const [{ color }] = DEFAULT_CARD_TYPES

        expect(resolveAccentColor(theme, color.toUpperCase())).toBe(resolveAccentColor(theme, color))
    })

    it('preserves custom hues', () => {
        expect(resolveAccentColor(createAppTheme('dark'), CUSTOM_COLOR)).toBe(CUSTOM_COLOR)
    })

    it('keeps configured colors in light mode', () => {
        const theme = createAppTheme('light')

        for (const { color } of DEFAULT_CARD_TYPES) {
            expect(resolveAccentColor(theme, color)).toBe(color)
        }
    })
})

describe('cardAccentColors', () => {
    it('keeps the light card colors unchanged', () => {
        const colors = cardAccentColors(createAppTheme('light'), CUSTOM_COLOR)

        expect(colors).toEqual({
            accent: CUSTOM_COLOR,
            idBackground: alpha(CUSTOM_COLOR, LIGHT_ID_TINT_OPACITY),
            idText: CUSTOM_COLOR,
            stripe: CUSTOM_COLOR,
        })
    })

    it('derives dark badge text separately from the stripe', () => {
        const colors = cardAccentColors(createAppTheme('dark'), CUSTOM_COLOR)

        expect(colors.accent).toBe(CUSTOM_COLOR)
        expect(colors.idText).not.toBe(colors.stripe)
        expect(colors.idText).not.toBe(CUSTOM_COLOR)
    })
})
