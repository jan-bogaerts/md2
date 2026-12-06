import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentConversation, AgentConversationMessageEntry } from '../../../../data/data_types';
import { copyTextToClipboard } from '../../../../services/clipboard_text';
import { projectAccessService } from '../../../../services/project/project_access_service';
import { AppThemeProvider } from '../../../../theme/theme_provider';
import type { ActionConversationCommandOperations } from '../state/action_conversation_command_service';
import type { ActionConversationChatlogTracker } from '../transcript/action_conversation_chatlog_tracker';
import { ActionConversationMessage } from './action_conversation_message';

vi.mock('../../../../services/clipboard_text', () => ({ copyTextToClipboard: vi.fn(async () => undefined) }));

const userMessage: AgentConversationMessageEntry = {content: '# Selected prompt\n\nExact **Markdown**', id: 'prompt', kind: 'message', role: 'user', timestamp: 'now'};
const assistantMessage: AgentConversationMessageEntry = {
    content: 'Selected **response**\n\n```ts\nconst value = 1;\n```',
    id: 'response', kind: 'message', role: 'assistant', timestamp: 'now',
};

function renderMessages() {
    const conversation: AgentConversation = {
        actionId: 'review', cardInternalId: 'card-1', cardPath: 'design/F-1.md', completedAt: null,
        entries: [userMessage, assistantMessage], hasExplicitTitle: true, id: 'conversation-1',
        path: 'conversation.json', providerSessions: [], startedAt: 'now', status: 'completed', title: 'Review', viewed: true,
    };
    const commands: ActionConversationCommandOperations = {
        canSaveResponsePhrase: () => true,
        saveAsNewAction: vi.fn(async () => undefined),
        saveAsResponsePhrase: vi.fn(async () => undefined),
        split: vi.fn(async () => undefined),
    };
    const tracker = {
        getConversation: () => conversation,
        getConversationStatus: () => conversation.status,
        getPrompt: () => undefined,
        subscribeConversationStatus: () => () => undefined,
    } as unknown as ActionConversationChatlogTracker;
    render(
        <AppThemeProvider>
            <ActionConversationMessage commands={commands} entry={userMessage} tracker={tracker} />
            <ActionConversationMessage commands={commands} entry={assistantMessage} tracker={tracker} />
        </AppThemeProvider>,
    );

    return { commands, conversation };
}

describe('conversation message', () => {
    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it.each(['user', 'assistant'])('places %s controls after and outside the Markdown bubble', (role) => {
        renderMessages();
        const text = role === 'user' ? screen.getByRole('heading', { name: 'Selected prompt' }) : screen.getByText('response');
        const markdown = text.closest('.mdxeditor-content');
        const bubble = markdown?.parentElement;
        const wrapper = bubble?.parentElement;
        expect(wrapper).toHaveClass('conversation-message');
        expect(bubble).not.toContainElement(screen.getAllByRole('button', { name: 'Copy message' })[role === 'user' ? 0 : 1]);
        expect(bubble?.nextElementSibling).toHaveAttribute('aria-label', 'Message commands');
        const controls = within(bubble!.nextElementSibling as HTMLElement);
        expect(controls.getByRole('button', { name: 'Copy message' })).toBeEnabled();
        expect(controls.getByRole('button', { name: 'Split conversation here' })).toBeEnabled();
        expect(controls.getByRole('button', { name: 'Save message' })).toBeEnabled();
    });

    it('keeps Copy, Split and Save bound to their selected messages', async () => {
        const user = userEvent.setup();
        const { commands, conversation } = renderMessages();

        await user.click(screen.getAllByRole('button', { name: 'Copy message' })[0]);
        expect(copyTextToClipboard).toHaveBeenCalledWith(userMessage.content);
        await user.click(screen.getAllByRole('button', { name: 'Split conversation here' })[1]);
        expect(commands.split).toHaveBeenCalledWith(conversation, assistantMessage);
        await user.click(screen.getAllByRole('button', { name: 'Save message' })[1]);
        await user.click(screen.getByRole('menuitem', { name: 'Save as response phrase' }));
        expect(commands.saveAsResponsePhrase).toHaveBeenCalledWith(assistantMessage);
    });
});

const commands: ActionConversationCommandOperations = {
    canSaveResponsePhrase: () => true,
    saveAsNewAction: vi.fn(async () => undefined),
    saveAsResponsePhrase: vi.fn(async () => undefined),
    split: vi.fn(async () => undefined),
};

function message(content: string, role: AgentConversationMessageEntry['role']): AgentConversationMessageEntry {
    return { content, id: 'message-1', kind: 'message', role, timestamp: '2026-10-04T10:00:00.000Z' };
}

function renderMessage(
    entry: AgentConversationMessageEntry,
    status: AgentConversation['status'],
    assistantContentIsStreaming = false,
) {
    const conversation: AgentConversation = {
        actionId: 'review', cardInternalId: 'card-1', cardPath: 'design/F-1.md', completedAt: null, entries: [entry],
        hasExplicitTitle: true, id: 'conversation-1', path: 'design/activity/card__card-1.json#conversation=conversation-1',
        providerSessions: [], startedAt: entry.timestamp, status, title: 'Review', viewed: true,
    };
    const tracker = {
        getConversation: () => conversation,
        getConversationStatus: () => conversation.status,
        getPrompt: () => undefined,
        subscribeConversationStatus: () => () => undefined,
    } as unknown as ActionConversationChatlogTracker;

    return render(
        <AppThemeProvider>
            <ActionConversationMessage
                assistantContentIsStreaming={assistantContentIsStreaming}
                commands={commands}
                entry={entry}
                tracker={tracker}
            />
        </AppThemeProvider>,
    );
}

describe('ActionConversationMessage code copying', () => {
    afterEach(() => {
        cleanup();
        projectAccessService.setReadOnly(false);
        vi.clearAllMocks();
    });

    it.each(['user', 'assistant'] as const)('wires block Copy and preserves whole-message Copy for %s messages', async (role) => {
        const content = 'Prose `inline`.\n\n```js\n  first\n```\n\n    second';
        renderMessage(message(content, role), 'completed');
        const buttons = screen.getAllByRole('button', { name: 'Copy code block' });

        expect(buttons).toHaveLength(2);
        await userEvent.click(buttons[0]);
        await userEvent.click(buttons[1]);
        await userEvent.click(screen.getByRole('button', { name: 'Copy message' }));

        expect(copyTextToClipboard).toHaveBeenNthCalledWith(1, '  first\n');
        expect(copyTextToClipboard).toHaveBeenNthCalledWith(2, 'second\n');
        expect(copyTextToClipboard).toHaveBeenNthCalledWith(3, content);
    });

    it('keeps block Copy available for running conversations in read-only projects', async () => {
        projectAccessService.setReadOnly(true);
        renderMessage(message('```\nlive code', 'assistant'), 'running');

        expect(screen.getByRole('button', { name: 'Copy code block' })).toBeEnabled();
        await userEvent.click(screen.getByRole('button', { name: 'Copy code block' }));

        expect(copyTextToClipboard).toHaveBeenCalledExactlyOnceWith('live code\n');
        expect(commands.split).not.toHaveBeenCalled();
        expect(commands.saveAsNewAction).not.toHaveBeenCalled();
        expect(commands.saveAsResponsePhrase).not.toHaveBeenCalled();
    });
});

describe('ActionConversationMessage Codex file citations', () => {
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    it.each([
        ['repository-relative', 'app/src/app.tsx', 'app.tsx'],
        ['absolute Windows', 'C:\\repo\\report.pdf', 'report.pdf'],
        ['web', 'https://example.com/output/report.pdf', 'report.pdf'],
        ['worktree-relative', 'src/worktree_result.ts', 'worktree_result.ts'],
        ['JSON', 'design/actions/review.json', 'review.json'],
        ['outside-repository', '..\\notes\\todo.txt', 'todo.txt'],
    ])('renders a standalone %s citation as a normal link', async (_label, path, linkName) => {
        const content = `:codex-file-citation{path="${path}"}`;
        renderMessage(message(content, 'assistant'), 'completed');
        const link = screen.getByRole('link', { name: linkName });
        const expectedHref = path.replace(/\\/gu, '%5C');

        expect(link).toHaveAttribute('href', expectedHref);
        expect(link.closest('p')).toHaveTextContent(linkName);
        expect(screen.queryByText(content)).not.toBeInTheDocument();
        await userEvent.hover(link);
        expect(await screen.findByRole('tooltip')).toHaveTextContent(path);
    });

    it('renders an inline citation without changing surrounding Markdown or exposing metadata', () => {
        const content = 'Before **generated** :codex-file-citation{path="reports/output.pdf" artifact_kind="document" purpose="output"} after.';
        renderMessage(message(content, 'assistant'), 'completed');
        const link = screen.getByRole('link', { name: 'output.pdf' });

        expect(screen.getByText('generated').tagName).toBe('STRONG');
        expect(link.closest('p')).toHaveTextContent('Before generated output.pdf after.');
        expect(link.closest('p')).not.toHaveTextContent('artifact_kind');
        expect(link.closest('p')).not.toHaveTextContent('purpose');
    });

    it.each([
        ':codex-file-citation{purpose="output"}',
        ':codex-file-citation{path=""}',
        ':codex-file-citation{path="unterminated}',
        ':codex-file-citation{path="xxx", artifact_kind: "document", purpose="output"}',
    ])('keeps an invalid citation visible: %s', (content) => {
        renderMessage(message(content, 'assistant'), 'completed');

        expect(screen.getByText(content)).toBeInTheDocument();
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('keeps citation syntax literal inside inline and fenced code', () => {
        const directive = ':codex-file-citation{path="reports/output.pdf"}';
        const content = `Inline \`${directive}\`.\n\n\`\`\`text\n${directive}\n\`\`\``;
        renderMessage(message(content, 'assistant'), 'completed');

        expect(screen.getAllByText(directive)).toHaveLength(2);
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('keeps streaming content plain, then renders its completed citation as a link', () => {
        const content = ':codex-file-citation{path="reports/output.pdf"}';
        const entry = message(content, 'assistant');
        renderMessage(entry, 'running', true);

        expect(screen.getByText(content)).toBeInTheDocument();
        expect(screen.queryByRole('link')).not.toBeInTheDocument();

        cleanup();
        renderMessage(entry, 'completed');

        expect(screen.getByRole('link', { name: 'output.pdf' })).toBeInTheDocument();
        expect(screen.queryByText(content)).not.toBeInTheDocument();
    });

    it('copies exact original directive content', async () => {
        const content = 'Output: :codex-file-citation{path="reports/output.pdf" purpose="output"}';
        renderMessage(message(content, 'assistant'), 'completed');

        await userEvent.click(screen.getByRole('button', { name: 'Copy message' }));

        expect(copyTextToClipboard).toHaveBeenCalledExactlyOnceWith(content);
    });

    it('keeps existing Markdown links unchanged', () => {
        renderMessage(message('[Existing](app/src/existing.ts)', 'assistant'), 'completed');

        expect(screen.getByRole('link', { name: 'Existing' })).toHaveAttribute('href', 'app/src/existing.ts');
    });

    it('keeps non-citation text directives unchanged', () => {
        const content = 'Keep :other-directive{value="original"} visible.';
        renderMessage(message(content, 'assistant'), 'completed');

        expect(screen.getByText(content)).toBeInTheDocument();
    });
});

describe('ActionConversationMessage email links', () => {
    afterEach(() => {
        cleanup();
    });

    it.each([
        ['an explicit mailto link', '[Mail me](mailto:user@example.com)', 'Mail me'],
        ['a bare email address', 'Contact user@example.com today', 'user@example.com'],
    ])('renders %s as a mailto link without a new-window target', (_label, content, linkName) => {
        renderMessage(message(content, 'assistant'), 'completed');
        const link = screen.getByRole('link', { name: linkName });

        expect(link).toHaveAttribute('href', 'mailto:user@example.com');
        expect(link).not.toHaveAttribute('target', '_blank');
    });
});
