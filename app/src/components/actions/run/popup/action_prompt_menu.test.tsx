import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentConversation } from '../../../../data/data_types';
import type { ActionContext } from '../../../../data/action_context';
import type { ActionCompactRequest, ActionCompactState, ActionForEachConfig, ActionRunEvent } from '../../../../data/action_run_types';
import { generateUuid } from '../../../../data/uuid';
import { setActionBridgeOverride, type ElectronActionBridge } from '../../../../data/electron_action_bridge';
import { ActionPromptDraft } from '../../../../services/actions/action_prompt_draft_service';
import { actionRunRegistry } from '../../../../services/actions/action_run_registry';
import { actionCompactService } from '../../../../services/actions/action_compact_service';
import { attachFilesToCardMarkdown, attachFilesToOriginalMarkdown } from '../../../../services/attachments/attachment_workflow';
import { cardPopupService, type JsonDataPopupEntry } from '../../../../services/card_popup_service';
import { dialogService } from '../../../../services/dialog_service';
import { AppThemeProvider } from '../../../../theme/theme_provider';
import { ActionConversationStore } from '../../conversation/state/action_conversation_store';
import { ActionRunBindingStore } from '../state/action_run_binding_store';
import { ActionRunInputStore } from '../state/action_run_input_store';
import { ActionPromptMenu } from './action_prompt_menu';

vi.mock('../../../../services/attachments/attachment_workflow', () => ({attachFilesToCardMarkdown: vi.fn(async () => undefined), attachFilesToOriginalMarkdown: vi.fn(async () => undefined)}));

const context = { kind: 'project' as const };

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise; });
    return { promise, resolve };
}

function conversation(id = 'conversation-1'): AgentConversation {
    return {
        actionId: 'review', cardInternalId: null, cardPath: null, completedAt: null,
        entries: [{ content: 'Original transcript', id: 'message-1', kind: 'message', role: 'assistant', timestamp: '2026-01-01' }],
        hasExplicitTitle: true, id, path: `activity.json#conversation=${id}`,
        providerSessions: [{
            agent: 'codex', conversationId: 'session-1', createdAt: '2026-01-01', lastUsedAt: '2026-01-01',
            synchronizedThroughMessageId: 'message-1',
        }],
        startedAt: '2026-01-01', status: 'waitingForInput', title: 'Review', viewed: true,
    };
}

function renderMenu(hasConversation = true, cardFile?: string, conversationId = 'conversation-1') {
    const menuContext: ActionContext = cardFile ? { cardInternalId: 'card-1', file: cardFile, kind: 'card' } : context;
    const bindingStore = new ActionRunBindingStore(null);
    const conversationStore = new ActionConversationStore('review', menuContext, bindingStore);
    if (hasConversation) {
        conversationStore.addAndSelectConversation({ ...conversation(conversationId), cardInternalId: menuContext.cardInternalId ?? null });
    }
    const promptDraft = new ActionPromptDraft('Keep draft and ![attachment](asset.png)', false);
    const inputStore = new ActionRunInputStore();
    const rendered = render(
        <AppThemeProvider>
            <ActionPromptMenu
                actionId="review" bindingStore={bindingStore} context={menuContext}
                conversationStore={conversationStore} inputStore={inputStore} promptDraft={promptDraft}
            />
        </AppThemeProvider>,
    );
    return { ...rendered, conversationStore, inputStore, promptDraft };
}

function openedJsonEntries() {
    return cardPopupService.getSnapshot().filter((entry): entry is JsonDataPopupEntry => entry.kind === 'json-data');
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(dialogService, 'error').mockReturnValue({ critical: false, id: 1, message: 'Failure', severity: 'error', title: 'Error' });
});

afterEach(() => {
    cleanup();
    cardPopupService.clear();
    setActionBridgeOverride(null);
    actionCompactService.connect();
    actionRunRegistry.stop();
    vi.restoreAllMocks();
});

describe('ActionPromptMenu', () => {
    it.each([
        ['array', [{ name: 'first' }, 2]],
        ['object', { items: [1, 2] }],
        ['scalar', 'single'],
    ])('views draft for-each %s data in a read-only managed JSON popup', async (_root, value) => {
        const user = userEvent.setup();
        const { inputStore } = renderMenu(false);
        await user.upload(screen.getByLabelText('For-each JSON'), new File([JSON.stringify(value)], 'records.json', { type: 'application/json' }));
        const configBefore = inputStore.getSnapshot().forEachByAction.review;
        await user.click(await screen.findByRole('button', { name: 'For each: records.json' }));
        const viewItem = await screen.findByRole('menuitem', { name: 'View' });
        await user.click(viewItem);

        const [entry] = openedJsonEntries();
        expect(entry.anchorElement).toBe(viewItem);
        expect(entry.document.path).toBe('records.json');
        expect(entry.document.getDraft()).toEqual(value);
        expect(entry.document.readOnly).toBe(true);
        expect(entry.document.dirty).toBe(false);
        expect(inputStore.getSnapshot().forEachByAction.review).toBe(configBefore);
    });

    it('views persisted-conversation for-each data without changing the conversation', async () => {
        const forEach: ActionForEachConfig = {
            failurePolicy: 'logAndContinue', fileName: 'saved.json', mode: 'addPrompt', recordsPerBatch: 1,
            startIndex: 0, stepByStep: false, value: { items: [1] },
        };
        const user = userEvent.setup();
        const { conversationStore } = renderMenu();
        act(() => conversationStore.updateConversation({ ...conversation(), forEach }));
        await user.click(await screen.findByRole('button', { name: 'For each: saved.json' }));
        await user.click(await screen.findByRole('menuitem', { name: 'View' }));

        const [entry] = openedJsonEntries();
        expect(entry.document.path).toBe('saved.json');
        expect(entry.document.getDraft()).toBe(forEach.value);
        expect(conversationStore.getSnapshot().selectedConversation?.forEach).toBe(forEach);
    });

    it('reports a failed for-each popup creation', async () => {
        vi.spyOn(cardPopupService, 'openJsonData').mockImplementation(() => { throw new Error('Popup failed'); });
        const user = userEvent.setup();
        renderMenu(false);
        await user.upload(screen.getByLabelText('For-each JSON'), new File(['[1]'], 'records.json', { type: 'application/json' }));
        await user.click(await screen.findByRole('button', { name: 'For each: records.json' }));
        await user.click(await screen.findByRole('menuitem', { name: 'View' }));

        expect(dialogService.error).toHaveBeenCalledWith(expect.objectContaining({ message: 'Popup failed' }), { fallbackMessage: 'For-each data could not be opened' });
    });

    it('attaches valid JSON to a new-conversation draft and keeps it when replacement is invalid', async () => {
        const user = userEvent.setup();
        const { inputStore } = renderMenu(false);
        await user.upload(screen.getByLabelText('For-each JSON'), new File(['[{"name":"first"}]'], 'records.json', { type: 'application/json' }));

        expect(inputStore.getSnapshot().forEachByAction.review)
            .toEqual({
                failurePolicy: 'logAndContinue', fileName: 'records.json', mode: 'addPrompt', recordsPerBatch: 1,
                startIndex: 0, stepByStep: false, value: [{ name: 'first' }],
            });

        await user.upload(screen.getByLabelText('For-each JSON'), new File(['{broken'], 'broken.json', { type: 'application/json' }));
        expect(inputStore.getSnapshot().forEachByAction.review?.fileName).toBe('records.json');
        expect(dialogService.error).toHaveBeenCalled();
    });

    it('restores persisted loop configuration and exposes its menu', async () => {
        const { conversationStore } = renderMenu();
        conversationStore.updateConversation({
            ...conversation(),
            forEach: {
                failurePolicy: 'stopOnFirstFailure', fileName: 'saved.json', mode: 'compact', recordsPerBatch: 3,
                startIndex: 2, stepByStep: false, value: { id: 1 },
            },
        });

        expect(await screen.findByRole('button', { name: 'For each: saved.json' })).toBeInTheDocument();
    });

    it('saves for-each setup to a new-conversation draft', async () => {
        const user = userEvent.setup();
        const { inputStore } = renderMenu(false);
        await user.upload(screen.getByLabelText('For-each JSON'), new File(['{"items":[1,2]}'], 'records.json', { type: 'application/json' }));
        await user.click(await screen.findByRole('button', { name: 'For each: records.json' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Setup' }));
        await user.type(await screen.findByRole('textbox', { name: 'Path to list data' }), 'items');
        await user.clear(screen.getByRole('spinbutton', { name: 'Start index' }));
        await user.type(screen.getByRole('spinbutton', { name: 'Start index' }), '2');
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(inputStore.getSnapshot().forEachByAction.review?.dataPath).toBe('items'));
        expect(inputStore.getSnapshot().forEachByAction.review?.startIndex).toBe(2);
    });

    it('persists for-each setup through the displayed conversation', async () => {
        const forEach: ActionForEachConfig = {
            failurePolicy: 'logAndContinue', fileName: 'saved.json', mode: 'addPrompt', recordsPerBatch: 1,
            startIndex: 0, stepByStep: false, value: { items: [1] },
        };
        const updateActionConversationForEach = vi.fn(async (_reference: string, saved: ActionForEachConfig | null) => (
            { ...conversation(), ...(saved ? { forEach: saved } : {}) }
        ));
        const bridge = { onActionRun: vi.fn(() => vi.fn()), updateActionConversationForEach } as unknown as ElectronActionBridge;
        setActionBridgeOverride(bridge);
        const user = userEvent.setup();
        const { conversationStore } = renderMenu();
        act(() => conversationStore.updateConversation({ ...conversation(), forEach }));
        await user.click(await screen.findByRole('button', { name: 'For each: saved.json' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Setup' }));
        await user.type(await screen.findByRole('textbox', { name: 'Path to list data' }), 'items');
        await user.clear(screen.getByRole('spinbutton', { name: 'Start index' }));
        await user.type(screen.getByRole('spinbutton', { name: 'Start index' }), '3');
        await user.click(screen.getByRole('button', { name: 'Save' }));

        const saved = { ...forEach, dataPath: 'items', startIndex: 3 };
        await waitFor(() => expect(updateActionConversationForEach).toHaveBeenCalledWith('activity.json#conversation=conversation-1', saved));
        await waitFor(() => expect(conversationStore.getSnapshot().selectedConversation?.forEach).toEqual(saved));
    });

    it('exposes the submitted start index to Send before persistence resolves', async () => {
        const forEach: ActionForEachConfig = {
            failurePolicy: 'logAndContinue', fileName: 'saved.json', mode: 'newConversation', recordsPerBatch: 1,
            startIndex: 0, stepByStep: false, value: [1, 2, 3],
        };
        const persistence = deferred<AgentConversation>();
        const updateActionConversationForEach = vi.fn(async () => persistence.promise);
        const bridge = { onActionRun: vi.fn(() => vi.fn()), updateActionConversationForEach } as unknown as ElectronActionBridge;
        setActionBridgeOverride(bridge);
        const user = userEvent.setup();
        const { conversationStore } = renderMenu();
        act(() => conversationStore.updateConversation({ ...conversation(), forEach }));
        await user.click(await screen.findByRole('button', { name: 'For each: saved.json' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Setup' }));
        await user.clear(await screen.findByRole('spinbutton', { name: 'Start index' }));
        await user.type(screen.getByRole('spinbutton', { name: 'Start index' }), '2');
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(updateActionConversationForEach).toHaveBeenCalled());
        expect(conversationStore.getSnapshot().selectedConversation?.forEach?.startIndex).toBe(2);
        const saved = { ...forEach, startIndex: 2 };
        await act(async () => persistence.resolve({ ...conversation(), forEach: saved }));
        expect(conversationStore.getSnapshot().selectedConversation?.forEach).toEqual(saved);
    });

    it('reports a failed for-each save and restores the persisted configuration', async () => {
        const forEach: ActionForEachConfig = {
            failurePolicy: 'logAndContinue', fileName: 'saved.json', mode: 'addPrompt', recordsPerBatch: 1,
            startIndex: 1, stepByStep: false, value: [1, 2, 3],
        };
        const updateActionConversationForEach = vi.fn(async () => { throw new Error('Disk full'); });
        const bridge = { onActionRun: vi.fn(() => vi.fn()), updateActionConversationForEach } as unknown as ElectronActionBridge;
        setActionBridgeOverride(bridge);
        const user = userEvent.setup();
        const { conversationStore } = renderMenu();
        act(() => conversationStore.updateConversation({ ...conversation(), forEach }));
        await user.click(await screen.findByRole('button', { name: 'For each: saved.json' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Setup' }));
        await user.clear(await screen.findByRole('spinbutton', { name: 'Start index' }));
        await user.type(screen.getByRole('spinbutton', { name: 'Start index' }), '2');
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(dialogService.error).toHaveBeenCalledWith(
            expect.objectContaining({ message: 'Disk full' }), { fallbackMessage: 'For-each settings could not be saved' },
        ));
        expect(conversationStore.getSnapshot().selectedConversation?.forEach).toEqual(forEach);
    });

    it.each(['completed', 'failed'] as const)('disables Compact while running, then enables it after %s without a subline', async (state) => {
        const conversationId = generateUuid();
        const { conversationStore } = renderMenu(true, undefined, conversationId);
        const event: ActionRunEvent = {
            actionId: 'review', context, phase: 'main', rootActionId: 'review', runId: 'compact-menu-run',
            status: 'running', type: 'update', update: {
                kind: 'agentCompact', request: {
                    actionId: 'review', context, conversationId, provider: 'codex', reference: conversation(conversationId).path,
                    requestId: generateUuid(), state: 'running',
                },
            },
        };
        if (event.update.kind !== 'agentCompact') throw new Error('Expected compact fixture');
        act(() => actionCompactService.handleEvent(event));
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Prompt menu' }));
        const compactItem = screen.getByRole('menuitem', { name: 'Compact' });
        expect(compactItem).toHaveAttribute('aria-disabled', 'true');
        expect(compactItem).toHaveTextContent(/^Compact$/u);
        expect(screen.getByRole('menuitem', { name: 'Add file' })).not.toHaveAttribute('aria-disabled', 'true');
        act(() => conversationStore.addAndSelectConversation(conversation(generateUuid())));
        expect(compactItem).not.toHaveAttribute('aria-disabled', 'true');
        act(() => conversationStore.addAndSelectConversation(conversation(conversationId)));
        expect(compactItem).toHaveAttribute('aria-disabled', 'true');
        const settled: ActionRunEvent = {...event, update: { kind: 'agentCompact', request: { ...event.update.request, state, message: 'Context compacted' } }};
        act(() => actionCompactService.handleEvent(settled));
        expect(compactItem).not.toHaveAttribute('aria-disabled', 'true');
        expect(compactItem).toHaveTextContent(/^Compact$/u);
        expect(screen.queryByText(/Context compacted/u)).not.toBeInTheDocument();
    });

    it('shows only queued requests for the displayed conversation on the closed menu button', () => {
        const conversationId = generateUuid();
        const { conversationStore } = renderMenu(true, undefined, conversationId);
        const event: ActionRunEvent = {
            actionId: 'review', context, phase: 'main', rootActionId: 'review', runId: 'queue-run',
            status: 'running', type: 'update', update: {
                kind: 'agentCompact', request: {
                    actionId: 'review', context, conversationId, provider: 'codex', reference: conversation(conversationId).path,
                    requestId: `${conversationId}-1`, state: 'queued',
                },
            },
        };
        if (event.update.kind !== 'agentCompact') throw new Error('Expected compact fixture');
        const request = event.update.request;
        act(() => {
            actionCompactService.handleEvent(event);
            actionCompactService.handleEvent({ ...event, update: { kind: 'agentCompact', request: { ...request, requestId: `${conversationId}-2` } } });
        });
        expect(screen.getByLabelText('2 compact requests queued')).toHaveTextContent('2');
        act(() => actionCompactService.handleEvent({ ...event, update: { kind: 'agentCompact', request: { ...request, state: 'running' } } }));
        expect(screen.getByLabelText('1 compact request queued')).toHaveTextContent('1');
        act(() => conversationStore.addAndSelectConversation(conversation('other-badge-conversation')));
        expect(screen.queryByLabelText(/compact requests queued/u)).not.toBeInTheDocument();
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('binds resumed saved conversation for later input without clearing its draft', async () => {
        let emit!: (event: ActionRunEvent) => void;
        const compact = vi.fn(async (request: ActionCompactRequest): Promise<ActionCompactState> => (
            { ...request, runId: 'resumed-run', state: 'queued' }
        ));
        const bridge = {
            compactActionConversation: compact,
            onActionRun: vi.fn((listener: (event: ActionRunEvent) => void) => { emit = listener; return vi.fn(); }),
        } as unknown as ElectronActionBridge;
        setActionBridgeOverride(bridge);
        const user = userEvent.setup();
        const { conversationStore, promptDraft } = renderMenu(true, undefined, 'resumed-conversation');
        await user.click(screen.getByRole('button', { name: 'Prompt menu' }));
        await user.click(screen.getByRole('menuitem', { name: 'Compact' }));
        await waitFor(() => expect(conversationStore.bindingStore.getSnapshot()).toBe('resumed-run'));
        expect(conversationStore.getSnapshot().selectedConversation).toBeNull();
        expect(promptDraft.getSnapshot()).toBe('Keep draft and ![attachment](asset.png)');
        act(() => emit({
            actionId: 'review', actionType: 'agent', context, phase: 'main', rootActionId: 'review', runId: 'resumed-run',
            status: 'waitingForInput', type: 'update',
            update: { conversation: conversation('resumed-conversation'), kind: 'agentStarted', provider: 'codex' },
        }));
        expect(actionRunRegistry.getRunStore('resumed-run')?.getSnapshot().conversation?.id).toBe('resumed-conversation');
    });

    it('offers Compact before Add file and supports keyboard navigation and Escape dismissal', async () => {
        const user = userEvent.setup();
        renderMenu();
        await user.tab();
        expect(screen.getByRole('button', { name: 'Prompt menu' })).toHaveFocus();
        await user.keyboard('{Enter}');
        const items = screen.getAllByRole('menuitem');
        expect(items.map((item) => item.textContent)).toEqual(['Compact', 'Add file', 'For each']);
        expect(items[0]).toHaveFocus();
        await user.keyboard('{ArrowDown}');
        expect(items[1]).toHaveFocus();
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
        expect(screen.getByRole('button', { name: 'Prompt menu' })).toHaveFocus();
    });

    it('captures displayed conversation, preserves draft, and keeps accepted work after selection changes or popup closes', async () => {
        const accepted = deferred<ActionCompactState>();
        const compact = vi.fn<(request: ActionCompactRequest) => Promise<ActionCompactState>>(async () => accepted.promise);
        const bridge = { compactActionConversation: compact, onActionRun: vi.fn(() => vi.fn()) } as unknown as ElectronActionBridge;
        setActionBridgeOverride(bridge);
        const user = userEvent.setup();
        const { conversationStore, promptDraft, unmount } = renderMenu();
        await user.click(screen.getByRole('button', { name: 'Prompt menu' }));
        await user.click(screen.getByRole('menuitem', { name: 'Compact' }));
        expect(compact).toHaveBeenCalledWith(expect.objectContaining({conversationId: 'conversation-1', provider: 'codex', reference: 'activity.json#conversation=conversation-1'}));
        const captured = compact.mock.calls[0][0];
        act(() => conversationStore.addAndSelectConversation(conversation('conversation-2')));
        expect(promptDraft.getSnapshot()).toBe('Keep draft and ![attachment](asset.png)');
        unmount();
        accepted.resolve({ ...captured, state: 'queued' });
        await act(async () => { await accepted.promise; });
        expect(compact).toHaveBeenCalledTimes(1);
    });

    it.each([undefined, 'design/card.md'])('preserves multi-file picking and draft insertion workflow for %s', async (cardFile) => {
        const user = userEvent.setup();
        const { promptDraft } = renderMenu(false, cardFile);
        await user.click(screen.getByRole('button', { name: 'Prompt menu' }));
        await user.click(screen.getByRole('menuitem', { name: 'Add file' }));
        const files = [new File(['one'], 'one.txt'), new File(['two'], 'two.txt')];
        await user.upload(screen.getByLabelText('Add files'), files);
        if (cardFile) expect(attachFilesToCardMarkdown).toHaveBeenCalledWith(cardFile, files, promptDraft.requestInsertion);
        else expect(attachFilesToOriginalMarkdown).toHaveBeenCalledWith(files, promptDraft.requestInsertion);
        expect(screen.getByLabelText('Add files')).toHaveValue('');
    });

    it('picker cancellation changes nothing and Compact reports missing history', async () => {
        const user = userEvent.setup();
        const { promptDraft } = renderMenu(false);
        await user.click(screen.getByRole('button', { name: 'Prompt menu' }));
        await user.click(screen.getByRole('menuitem', { name: 'Add file' }));
        await user.upload(screen.getByLabelText('Add files'), []);
        expect(attachFilesToOriginalMarkdown).not.toHaveBeenCalled();
        expect(promptDraft.getSnapshot()).toBe('Keep draft and ![attachment](asset.png)');
        await user.click(screen.getByRole('button', { name: 'Prompt menu' }));
        await user.click(screen.getByRole('menuitem', { name: 'Compact' }));
        expect(dialogService.error).toHaveBeenCalledWith(expect.objectContaining({ message: 'There is nothing to compact' }), expect.any(Object));
    });

    it('disables Compact when the conversation provider does not support compaction', async () => {
        const user = userEvent.setup();
        const { conversationStore } = renderMenu();
        const [session] = conversation().providerSessions;
        act(() => conversationStore.updateConversation({ ...conversation(), providerSessions: [{ ...session, agent: 'custom' }] }));

        await user.click(screen.getByRole('button', { name: 'Prompt menu' }));

        expect(screen.getByRole('menuitem', { name: 'Compact' })).toHaveAttribute('aria-disabled', 'true');
    });

    it('displays missing historical provider session without reporting an application error', async () => {
        const displayError = vi.spyOn(dialogService, 'displayError').mockReturnValue({critical: false, id: 2, message: 'Missing provider session for compact', severity: 'error', title: 'Error'});
        const user = userEvent.setup();
        const { conversationStore } = renderMenu();
        conversationStore.updateConversation({ ...conversation(), providerSessions: [] });

        await user.click(screen.getByRole('button', { name: 'Prompt menu' }));
        await user.click(screen.getByRole('menuitem', { name: 'Compact' }));

        expect(displayError).toHaveBeenCalledWith('Missing provider session for compact');
        expect(dialogService.error).not.toHaveBeenCalled();
    });
});
