import '@mui/material/styles'

interface CustomPalette {
    /** Render-time replacements for built-in card type and column colors, keyed by lowercase hex. */
    accentColors: Record<string, string>
    borderHover: string
    borderStrong: string
    card: string
    chartPalette: string[]
    chartPalettes: Record<string, string[]>
    colHead: string
    column: string
    neutralActionBorder: string
    neutralActionText: string
    primaryBg: string
    projectBackground: string
    runActive: string
    segmentSelected: string
    segmentTrack: string
    text3: string
    text4: string
    track: string
    warningLabel: string
}

declare module '@mui/material/styles' {
    interface Palette {
        custom: CustomPalette
    }

    interface PaletteOptions {
        custom?: CustomPalette
    }
}
