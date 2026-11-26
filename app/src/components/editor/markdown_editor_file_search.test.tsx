import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ACTION_PROMPT_PLACEHOLDERS } from '../../data/action_placeholders'
import { AppThemeProvider } from '../../theme/theme_provider'

const markdownFileSearchPlugin = vi.hoisted(() => vi.fn(() => ({})))

vi.mock('./file_search/markdown_file_search_realm_plugin', () => ({ markdownFileSearchPlugin }))

import { MarkdownEditor } from './markdown_editor'

function renderFileSearchEditor(hideToolbar = false) {
    return render(
        <AppThemeProvider>
            <MarkdownEditor
                hideToolbar={hideToolbar}
                markdown=""
                onChange={vi.fn()}
                placeholders={ACTION_PROMPT_PLACEHOLDERS}
            />
        </AppThemeProvider>,
    )
}

describe('MarkdownEditor file search', () => {
    afterEach(() => {
        cleanup()
        markdownFileSearchPlugin.mockClear()
    })

    it('configures file search without subscribing the editor to repository files', () => {
        renderFileSearchEditor()

        expect(markdownFileSearchPlugin).toHaveBeenLastCalledWith({ overlayContainer: undefined })
    })

    it('installs file search in toolbarless editors', () => {
        renderFileSearchEditor(true)

        expect(screen.queryByTestId('mdx-editor-toolbar')).not.toBeInTheDocument()
        expect(markdownFileSearchPlugin).toHaveBeenCalledOnce()
    })

    it('keeps placeholder controls while file search is installed', () => {
        renderFileSearchEditor()

        expect(screen.getByRole('button', { name: 'Insert placeholder' })).toBeInTheDocument()
        expect(markdownFileSearchPlugin).toHaveBeenCalledOnce()
    })
})
