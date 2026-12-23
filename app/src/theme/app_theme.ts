import { createTheme, type PaletteMode, type Theme } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { DEFAULT_COLOR_SCHEME, type ColorSchemeConfig } from './theme_config'
import type { ProjectBackgroundShade } from './project_background_shade'

const APP_BORDER_RADIUS = 8
const LIGHT_CARD_BACKGROUND = '#FCFCFD'
const OUTLINED_BORDER_OPACITY = 0.5

const LIGHT_BACKGROUND = { default: '#f4f6f8', paper: '#ffffff' }
const DARK_BACKGROUND = { default: '#171717', paper: '#222224' }

const LIGHT_PROJECT_BACKGROUNDS: Record<ProjectBackgroundShade, string> = {
    amber: '#faf7ef',
    blue: '#f1f5fa',
    green: '#f1f7f3',
    neutral: '#f4f6f8',
    purple: '#f7f3fa',
    red: '#faf3f3',
}

const DARK_PROJECT_BACKGROUNDS: Record<ProjectBackgroundShade, string> = {
    amber: '#1b1915',
    blue: '#15181c',
    green: '#151a17',
    neutral: '#171717',
    purple: '#19161b',
    red: '#1b1616',
}

const LIGHT_PALETTE = {
    divider: '#e3e8ef',
    text: { disabled: '#9aa4b2', primary: '#1c2536', secondary: '#4b5565' },
}

const DARK_PALETTE = {
    divider: '#38383B',
    text: { disabled: '#71717A', primary: '#E4E4E7', secondary: '#C4C4C8' },
}

const LIGHT_SURFACES = {
    borderHover: LIGHT_PALETTE.text.disabled,
    borderStrong: LIGHT_PALETTE.divider,
    card: LIGHT_BACKGROUND.paper,
    colHead: LIGHT_PALETTE.text.secondary,
    column: '#eceff3',
    hover: '#eceff3',
    primaryBg: '#f0f3f7',
    segmentSelected: LIGHT_BACKGROUND.paper,
    text3: LIGHT_PALETTE.text.secondary,
    track: '#eceff3',
}

const DARK_SURFACES = {
    borderHover: '#606064',
    borderStrong: '#48484C',
    card: '#272729',
    colHead: '#ACACB2',
    column: '#1D1D1F',
    hover: '#313133',
    primaryBg: '#303640',
    segmentSelected: '#313133',
    text3: '#A1A1AA',
    track: '#1D1D1F',
}

const DARK_PRIMARY_MAIN = '#82A9DE'
const DARK_SECONDARY_MAIN = '#B49AD5'
const DARK_STATUS = {
    error: { main: '#DC8080' },
    info: { main: '#75B9C9' },
    success: { main: '#78B88A' },
    warning: { dark: '#B9873F', main: '#D6A561' },
}
const LIGHT_STATUS = {
    info: { main: '#29a8e0' },
    success: { main: '#2e7d32' },
    warning: { dark: '#ed6c02', main: '#f9a825' },
}

/**
 * Muted dark equivalents of the built-in card type colors (feature, job, bug) and default column
 * accents, keyed by lowercase configured color. Custom colors are not listed and render unchanged.
 */
const DARK_ACCENT_COLORS: Record<string, string> = {
    '#1565c0': DARK_PRIMARY_MAIN,
    '#7b1fa2': DARK_SECONDARY_MAIN,
    '#d32f2f': DARK_STATUS.error.main,
    '#9c4dcc': DARK_SECONDARY_MAIN,
    '#29a8e0': DARK_STATUS.info.main,
    '#ed6c02': '#C98D5E',
    '#f9a825': DARK_STATUS.warning.main,
    '#43a047': DARK_STATUS.success.main,
}

/** Use the muted dark default unless the user changed the scheme's light variant. */
function darkRoleMain(configuredLight: string, defaultLight: string, darkDefault: string) {
    return configuredLight === defaultLight ? darkDefault : configuredLight
}

function paletteForMode(mode: PaletteMode, colorScheme: ColorSchemeConfig, backgroundShade: ProjectBackgroundShade) {
    const isDark = mode === 'dark'
    const modePalette = isDark ? DARK_PALETTE : LIGHT_PALETTE
    const surfaces = isDark ? DARK_SURFACES : LIGHT_SURFACES
    const background = isDark ? DARK_BACKGROUND : LIGHT_BACKGROUND
    const projectBackground = isDark ? DARK_PROJECT_BACKGROUNDS[backgroundShade] : LIGHT_PROJECT_BACKGROUNDS[backgroundShade]
    const primaryMain = isDark
        ? darkRoleMain(colorScheme.primary.light, DEFAULT_COLOR_SCHEME.primary.light, DARK_PRIMARY_MAIN)
        : colorScheme.primary.regular
    const secondaryMain = isDark
        ? darkRoleMain(colorScheme.secondary.light, DEFAULT_COLOR_SCHEME.secondary.light, DARK_SECONDARY_MAIN)
        : colorScheme.secondary.regular
    const status = isDark ? DARK_STATUS : LIGHT_STATUS

    return {
        ...modePalette,
        ...status,
        background,
        action: {
            hover: surfaces.hover,
            selected: surfaces.primaryBg,
        },
        custom: {
            accentColors: isDark ? DARK_ACCENT_COLORS : {},
            borderHover: surfaces.borderHover,
            borderStrong: surfaces.borderStrong,
            card: surfaces.card,
            chartPalette: isDark
                ? ['#7aa2f7', '#9ece6a', '#e0af68', '#bb9af7', '#7dcfff', '#f7768e', '#73daca', '#c0caf5']
                : ['#3366cc', '#2e8b57', '#d97706', '#7c3aed', '#0284c7', '#dc2626', '#0f766e', '#64748b'],
            // Agent families carry one colour per series. The `duration:` families instead carry one hue
            // per duration component in shades ordered light to dark, so a stacked bar reads as one hue
            // per component and one lightness per agent.
            chartPalettes: isDark
                ? {
                    claude: ['#e0af68', '#f7768e', '#bb9af7', '#c0caf5'],
                    codex: ['#7aa2f7', '#9ece6a', '#7dcfff', '#73daca'],
                    'duration:agent': ['#a9efdc', '#6fd2c1', '#3aa595', '#25705f'],
                    'duration:reasoning': ['#d7c4fb', '#b18df0', '#9061e0', '#6b3fb0'],
                    'duration:tool': ['#a5c8ff', '#6f9bf5', '#4472d0', '#2b52a0'],
                    'duration:unmeasured': ['#c3c9d6', '#9aa2b2', '#737b8c', '#525a6b'],
                }
                : {
                    claude: ['#d97706', '#dc2626', '#7c3aed', '#64748b'],
                    codex: ['#3366cc', '#2e8b57', '#0284c7', '#0f766e'],
                    'duration:agent': ['#6ee7b7', '#10b981', '#047857', '#064e3b'],
                    'duration:reasoning': ['#c4b5fd', '#8b5cf6', '#6d28d9', '#4c1d95'],
                    'duration:tool': ['#93c5fd', '#3b82f6', '#1d4ed8', '#1e3a8a'],
                    'duration:unmeasured': ['#cbd5e1', '#94a3b8', '#6b7280', '#475569'],
                },
            colHead: surfaces.colHead,
            column: surfaces.column,
            neutralActionBorder: isDark ? surfaces.borderStrong : alpha(primaryMain, OUTLINED_BORDER_OPACITY),
            neutralActionText: isDark ? modePalette.text.secondary : primaryMain,
            primaryBg: surfaces.primaryBg,
            projectBackground,
            runActive: isDark ? status.success.main : primaryMain,
            segmentSelected: surfaces.segmentSelected,
            segmentTrack: isDark ? surfaces.track : surfaces.primaryBg,
            text3: surfaces.text3,
            text4: modePalette.text.disabled,
            track: surfaces.track,
            warningLabel: isDark ? modePalette.text.secondary : status.warning.main,
        },
        mode,
        primary: {
            contrastText: isDark ? '#0d1420' : '#ffffff',
            dark: colorScheme.primary.dark,
            light: colorScheme.primary.light,
            main: primaryMain,
        },
        secondary: {
            dark: colorScheme.secondary.dark,
            light: colorScheme.secondary.light,
            main: secondaryMain,
        },
    }
}

/** Build the complete shared MUI theme for the selected palette mode. */
export function createAppTheme(
    mode: PaletteMode,
    colorScheme: ColorSchemeConfig = DEFAULT_COLOR_SCHEME,
    backgroundShade: ProjectBackgroundShade = 'neutral',
): Theme {
    const isDark = mode === 'dark'
    const palette = paletteForMode(mode, colorScheme, backgroundShade)

    return createTheme({
        palette,
        shape: { borderRadius: APP_BORDER_RADIUS },
        typography: {
            button: { fontWeight: 600, textTransform: 'none' },
            fontFamily: 'Inter, "Segoe UI", Roboto, sans-serif',
            fontSize: 13,
        },
        components: {
            MuiAppBar: { defaultProps: { elevation: 0 } },
            MuiButton: {
                defaultProps: { disableElevation: true },
                styleOverrides: { root: { borderRadius: APP_BORDER_RADIUS } },
            },
            MuiCard: { styleOverrides: { root: { backgroundColor: isDark ? palette.custom.card : LIGHT_CARD_BACKGROUND } } },
            MuiCssBaseline: {
                styleOverrides: {
                    '.mdxeditor.dark-theme, .mdxeditor-popup-container.dark-theme': { '--basePageBg': palette.background.paper },
                    ':root': {
                        '--md2-card-drag-shadow': isDark ? `0 0 0 1px ${palette.custom.borderHover}` : '0 12px 24px rgba(16,24,40,0.18)',
                        '--md2-card-hover-shadow': isDark ? 'none' : '0 4px 12px rgba(16,24,40,0.12)',
                        '--md2-card-shadow': isDark ? 'none' : '0 1px 2px rgba(16,24,40,0.05)',
                    },
                },
            },
            MuiIconButton: { styleOverrides: { root: { borderRadius: APP_BORDER_RADIUS } } },
            MuiMenuItem: { defaultProps: { dense: true } },
            MuiInput: {
                styleOverrides: {
                    root: {
                        '&:before': { borderBottom: '1px solid transparent' },
                        '&:hover:not(.Mui-disabled, .Mui-error):before': { borderBottomColor: 'currentColor' },
                    },
                },
            },
            MuiPaper: { defaultProps: { elevation: 0 }, styleOverrides: { root: { backgroundImage: 'none' } } },
            MuiTextField: { defaultProps: { variant: 'standard' } },
            MuiTooltip: { defaultProps: { arrow: true } },
        },
    })
}
