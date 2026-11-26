import { Cell } from '@mdxeditor/editor'

export interface MarkdownFileSearchConfig {
    overlayContainer?: HTMLElement | null
}

export const markdownFileSearchConfig$ = Cell<MarkdownFileSearchConfig>({})
