import type { Link, Root, Text } from 'mdast';
import type { TextDirective } from 'mdast-util-directive';
import { visit } from 'unist-util-visit';

const CODEX_FILE_CITATION_DIRECTIVE = 'codex-file-citation';

function citationLabel(path: string) {
    const pathWithoutTrailingSeparators = path.replace(/[\\/]+$/u, '');

    return pathWithoutTrailingSeparators.split(/[\\/]/u).at(-1) ?? path;
}

function originalDirectiveText(node: TextDirective, source: string) {
    const startOffset = node.position?.start.offset;
    const endOffset = node.position?.end.offset;
    if (startOffset === undefined || endOffset === undefined) return `:${node.name}`;

    return source.slice(startOffset, endOffset);
}

/** Convert valid Codex file citation directives into normal Markdown links. */
export function remarkCodexFileCitations() {
    return (tree: Root, file: { value: unknown }) => {
        const source = String(file.value);
        visit(tree, 'textDirective', (node, index, parent) => {
            if (index === undefined || !parent) return;

            const textNode: Text = { type: 'text', value: originalDirectiveText(node, source) };
            if (node.name !== CODEX_FILE_CITATION_DIRECTIVE) {
                parent.children[index] = textNode;
                return;
            }

            const path = node.attributes?.path;
            if (!path || path.trim().length === 0) {
                parent.children[index] = textNode;
                return;
            }

            const linkNode: Link = {
                children: [{ type: 'text', value: citationLabel(path) }],
                title: path,
                type: 'link',
                url: path,
            };
            parent.children[index] = linkNode;
        });
    };
}
