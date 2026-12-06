import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { $getRoot, $getSelection, $isElementNode, $isTextNode, KEY_DOWN_COMMAND, getNearestEditorFromDOMNode } from 'lexical';
import { $isLinkNode } from '@lexical/link';
import userEvent from '@testing-library/user-event';
import { createRef, type RefObject } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppThemeProvider } from '../../theme/theme_provider';

const linkDialogStates = vi.hoisted(() => [] as string[]);

vi.mock('@mdxeditor/editor', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@mdxeditor/editor')>();
    function LinkDialogStateProbe() {
        const state = actual.useCellValue(actual.linkDialogState$);
        linkDialogStates.push(state.type);

        return null;
    }
    function linkDialogPlugin(...parameters: Parameters<typeof actual.linkDialogPlugin>) {
        const plugin = actual.linkDialogPlugin(...parameters);

        return {
            ...plugin,
            init(realm: Parameters<NonNullable<typeof plugin.init>>[0]) {
                plugin.init?.(realm);
                realm.pub(actual.addComposerChild$, LinkDialogStateProbe);
            },
        };
    }

    return { ...actual, linkDialogPlugin };
});

import { MarkdownEditor, type MarkdownEditorHandle } from './markdown_editor';

function richEditor() {
    const element = document.querySelector('.mdxeditor-content');
    if (!element) throw new Error('Rich editor is missing');
    const editor = getNearestEditorFromDOMNode(element);
    if (!editor) throw new Error('Lexical editor is missing');
    return editor;
}

function renderEditor(markdown: string) {
    const handle = createRef<MarkdownEditorHandle>();
    const onChange = vi.fn();
    render(<AppThemeProvider><MarkdownEditor markdown={markdown} onChange={onChange} ref={handle} /></AppThemeProvider>);

    return { handle };
}

function currentMarkdown(handle: RefObject<MarkdownEditorHandle | null>) {
    if (!handle.current) throw new Error('Markdown editor handle is missing');
    handle.current.flush();

    return handle.current.getMarkdown();
}

/** MDXEditor's URL input has no accessible name or placeholder without autocomplete suggestions. */
async function findUrlInput() {
    return waitFor(() => {
        const input = document.querySelector<HTMLInputElement>('input[name="url"]');
        if (!input) throw new Error('Link URL input is missing');
        return input;
    });
}

function typeAtEnd(text: string) {
    act(() => richEditor().update(() => {
        $getRoot().selectEnd();
        $getSelection()?.insertText(text);
    }, { discrete: true }));
}

function selectInsideFirstLink() {
    act(() => richEditor().update(() => {
        const paragraph = $getRoot().getFirstChild();
        const link = $isElementNode(paragraph) ? paragraph.getChildren().find($isLinkNode) : null;
        const text = $isElementNode(link) ? link.getFirstChild() : null;
        if (!$isTextNode(text)) throw new Error('Link text is missing');
        text.select(1, 1);
    }, { discrete: true }));
}

function pressControlK() {
    act(() => {
        richEditor().dispatchCommand(KEY_DOWN_COMMAND, new KeyboardEvent('keydown', { ctrlKey: true, key: 'k' }));
    });
}

describe('MarkdownEditor link dialog state', () => {
    afterEach(() => {
        cleanup();
        linkDialogStates.length = 0;
    });

    it('does not publish link dialog state while typing outside a link', () => {
        renderEditor('Plain paragraph');
        typeAtEnd(' a');
        const publishedBeforeTyping = linkDialogStates.length;

        typeAtEnd('b');
        typeAtEnd('c');
        typeAtEnd('d');

        expect(linkDialogStates).toHaveLength(publishedBeforeTyping);
        expect(linkDialogStates.at(-1)).toBe('inactive');
    });

    it('publishes a link preview when the selection enters a link and inactive when it leaves', async () => {
        renderEditor('Read [docs](https://example.com) now');

        selectInsideFirstLink();
        await waitFor(() => expect(linkDialogStates.at(-1)).toBe('preview'));
        typeAtEnd('!');

        expect(linkDialogStates.at(-1)).toBe('inactive');
    });
});

describe('MarkdownEditor link dialog workflows', () => {
    afterEach(() => {
        cleanup();
        linkDialogStates.length = 0;
        vi.restoreAllMocks();
    });

    it('creates a link with anchor text from the toolbar Create Link action', async () => {
        const { handle } = renderEditor('Plain paragraph');
        typeAtEnd(' ');

        await userEvent.click(screen.getByRole('button', { name: 'Create link' }));
        await userEvent.type(await findUrlInput(), 'https://example.com');
        await userEvent.type(screen.getByLabelText('Anchor text'), 'docs');
        await userEvent.click(screen.getByRole('button', { name: 'Set URL' }));

        expect(currentMarkdown(handle)).toContain('[docs](https://example.com)');
    });

    it('creates a link from Ctrl+K', async () => {
        const { handle } = renderEditor('Plain paragraph');
        typeAtEnd(' ');

        pressControlK();
        await userEvent.type(await findUrlInput(), 'https://example.com');
        await userEvent.type(screen.getByLabelText('Anchor text'), 'docs');
        await userEvent.click(screen.getByRole('button', { name: 'Set URL' }));

        expect(currentMarkdown(handle)).toContain('[docs](https://example.com)');
    });

    it('shows a preview for a link and edits its URL', async () => {
        const { handle } = renderEditor('Read [docs](https://example.com) now');

        selectInsideFirstLink();
        expect(await screen.findByTestId('link-dialog-preview')).toHaveTextContent('https://example.com');
        await userEvent.click(screen.getByRole('button', { name: 'Edit link URL' }));
        const urlInput = await findUrlInput();
        await userEvent.clear(urlInput);
        await userEvent.type(urlInput, 'https://example.org');
        await userEvent.click(screen.getByRole('button', { name: 'Set URL' }));

        expect(currentMarkdown(handle)).toContain('[docs](https://example.org)');
    });

    it('removes a link from its preview', async () => {
        const { handle } = renderEditor('Read [docs](https://example.com) now');

        selectInsideFirstLink();
        await userEvent.click(await screen.findByRole('button', { name: 'Remove link' }));

        expect(currentMarkdown(handle)).toContain('Read docs now');
        expect(currentMarkdown(handle)).not.toContain('](');
    });

    it('opens an external link from its preview in a new window', async () => {
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        renderEditor('Read [docs](https://example.com) now');

        selectInsideFirstLink();
        await userEvent.click(await screen.findByTestId('link-dialog-preview'));

        expect(open).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener,noreferrer');
    });
});
