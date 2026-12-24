import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CARD_TYPES, type Card } from '../../data/data_types'
import userEvent from '@testing-library/user-event';
import '../../services/diagrams/diagram_save_service';
import { diagramViewService } from '../../services/diagrams/diagram_view_service';
import { diagramEditSessionService } from '../../services/diagrams/diagram_edit_session_service';
import { createEmptyDiagramData, EMPTY_DIAGRAM_CHOICES } from '../../services/diagrams/empty_diagram_factory';
import { actionService } from '../../services/actions/action_service'
import { cardPopupService } from '../../services/card_popup_service'
import { dataService } from '../../services/data/data_service'
import { openFilesService } from '../../services/open_files_service'
import { AppThemeProvider } from '../../theme/theme_provider'
import { CardMarkdownDataSource } from '../editor/data_sources/card_markdown_data_source'
import { MarkdownDocumentHistoryStore } from '../editor/history/markdown_document_history_store'
import { CardBodyPopover } from './card_body_popover'

vi.mock('../hooks/use_card_commits', () => ({useCardCommits: () => ({ commits: [], error: null })}))
vi.mock('./card_body_save_status', () => ({ CardBodySaveStatus: () => null }))

const card: Card = {
    agentConversationErrors: [],
    agentConversations: [],
    content: '# Card\n\nOriginal body',
    hasFrontmatter: true,
    header: {
        affects: [], after: null, agentLogReferences: [], changedFiles: [], author: null, id: 'B-172', internalId: 'card-172',
        owner: null, policy: {}, references: [], status: 'ready', title: 'History teardown', worktree: null,
        worktreeError: null, worktreeValue: null,
    },
    isActive: true,
    path: 'design/B-172.md',
}
const states = [{ alwaysVisible: true, state: 'ready' }]
let anchorElement: HTMLButtonElement | null = null

function openPopover() {
    if (!anchorElement) anchorElement = document.body.appendChild(document.createElement('button'))
    cardPopupService.toggleCardDetails(card.header.internalId!, anchorElement)
}

function renderPopover() {
    return render(
        <AppThemeProvider>
            <CardBodyPopover
                cardTypes={DEFAULT_CARD_TYPES}
                isMobile={false}
                onDeleteCard={vi.fn(async () => undefined)}
                states={states}
                statusColors={new Map()}
                visible
            />
        </AppThemeProvider>,
    )
}

function markdownTextbox() {
    const textbox = document.querySelector('[data-testid="mdx-editor"] textarea')
    if (!(textbox instanceof HTMLTextAreaElement)) throw new Error('Missing card body Markdown textbox')
    return textbox
}

describe('CardBodyPopover editor cleanup', () => {
    beforeEach(() => {
        vi.spyOn(dataService, 'getState').mockReturnValue({
            project: null,
            runningAgents: [],
            snapshot: { activeCards: [card], backgroundCards: [], repositoryFiles: [], workingFolder: 'design' },
        })
        openFilesService.init({ actionService, dataService })
    })

    afterEach(() => {
        cleanup()
        cardPopupService.clear()
        for (const document of openFilesService.getRegisteredDocuments()) openFilesService.discardDocument(document)
        anchorElement?.remove()
        anchorElement = null
        vi.restoreAllMocks()
    })

    it('shows missing paths while keeping indexed files selectable', async () => {
        const user = userEvent.setup();
        const record = { actionId: 'new', id: 'one', label: 'Saved', path: 'one.json' };
        const missing = { ...record, id: 'two', path: 'missing.json' };
        const index = { ...diagramViewService.getIndexSnapshot(), diagrams: { one: record, two: missing } };
        vi.spyOn(diagramViewService, 'getIndexSnapshot').mockReturnValue(index);
        vi.spyOn(diagramViewService, 'open').mockResolvedValue();
        vi.spyOn(diagramViewService, 'availableDiagramPaths').mockResolvedValue(new Set(['one.json', 'unindexed.json']));
        const state = dataService.getState();
        const metadata = { diagrams: ['missing.json', 'one.json', 'unindexed.json'] };
        const linked = { ...card, header: { ...card.header, metadata } };
        vi.mocked(dataService.getState).mockReturnValue({ ...state, snapshot: { ...state.snapshot!, activeCards: [linked] } });
        const open = vi.spyOn(cardPopupService, 'openDiagram').mockResolvedValue();
        openPopover();
        renderPopover();
        await user.click(screen.getByRole('button', { name: 'Diagrams' }));
        expect(await screen.findByText('Unavailable: missing.json')).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByText('Unavailable: unindexed.json')).toHaveAttribute('aria-disabled', 'true');
        await user.click(screen.getByRole('menuitem', { name: 'Saved' }));
        expect(open).toHaveBeenCalledWith(cardPopupService.getSnapshot()[0].id, 'one.json');
    });

    it('cancels the shared creation choices and restores the mounted draft after diagram editing', async () => {
        const user = userEvent.setup();
        const choice = EMPTY_DIAGRAM_CHOICES[0];
        const record = { actionId: 'new', createdAt: '2026-01-01T00:00:00Z', id: 'one', label: choice.title, pendingImplementation: true, path: 'design/diagrams/one.json' };
        const diagram = createEmptyDiagramData(choice);
        diagramEditSessionService.bindProject({ branch: 'main', id: 'project' });
        vi.spyOn(diagramViewService, 'open').mockResolvedValue();
        vi.spyOn(diagramViewService, 'getSourceSnapshot').mockReturnValue({ diagram, record });
        const create = vi.spyOn(diagramViewService, 'createEmptyDiagram').mockResolvedValue(record);
        vi.spyOn(diagramViewService, 'flushQueuedDiagrams').mockResolvedValue();
        vi.spyOn(dataService.cards, 'requireCardByInternalId').mockReturnValue(card);
        vi.spyOn(dataService.cards, 'flushPendingCommits').mockResolvedValue();
        const link = vi.spyOn(dataService.cards, 'linkDiagram').mockImplementation(() => undefined);
        vi.spyOn(dataService.cards, 'updateCardBody').mockReturnValue(card);
        openPopover();
        renderPopover();
        const draft = markdownTextbox();
        fireEvent.change(draft, { target: { value: 'Unfinished draft' } });
        const diagrams = screen.getByRole('button', { name: 'Diagrams' });
        expect(diagrams).not.toHaveTextContent('Diagrams');
        expect(diagrams).toHaveAttribute('aria-haspopup', 'menu');
        await user.click(diagrams);
        expect(diagrams).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getAllByRole('menuitem')).toHaveLength(1);
        await user.click(screen.getByText('+'));
        expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(EMPTY_DIAGRAM_CHOICES.map(item => item.label));
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
        expect(create).not.toHaveBeenCalled();
        await user.click(diagrams);
        await user.click(screen.getByText('+'));
        await user.click(screen.getByText(choice.label));
        expect(await screen.findByLabelText('New diagram editor')).toBeInTheDocument();
        expect(link).toHaveBeenCalledWith(card.header.internalId, record.path);
        expect(draft).not.toBeVisible();
        expect(screen.getByRole('textbox', { name: 'Diagram title' })).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Pan' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Exit diagram' }));
        await waitFor(() => expect(draft).toBeVisible());
        expect(markdownTextbox()).toBe(draft);
        expect(draft).toHaveValue('Unfinished draft');
        diagramEditSessionService.clear();
    });

    it('clears binding, discards history, and closes a clean board document without committing', async () => {
        const updateCardBody = vi.spyOn(dataService.cards, 'updateCardBody').mockImplementation(() => card)
        const setBoardDocument = vi.spyOn(CardMarkdownDataSource.prototype, 'setBoardDocument')
        const discardDocument = vi.spyOn(MarkdownDocumentHistoryStore.prototype, 'discardDocument')
        const closeBoardDocument = vi.spyOn(openFilesService, 'closeBoardDocument')
        openPopover()
        renderPopover()
        expect(markdownTextbox()).toHaveValue(card.content)

        fireEvent.click(screen.getByRole('button', { name: 'Close card details' }))

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(updateCardBody).not.toHaveBeenCalled()
        expect(setBoardDocument).toHaveBeenCalledWith(null)
        expect(discardDocument).toHaveBeenCalledOnce()
        expect(closeBoardDocument).toHaveBeenCalledOnce()
        expect(openFilesService.findDocument(card)).toBeNull()
        expect(card.content).toBe('# Card\n\nOriginal body')
    })

    it('commits a dirty body before close and restores its draft when reopened', async () => {
        const editedMarkdown = '# Card\n\nEdited before close'
        const updateCardBody = vi.spyOn(dataService.cards, 'updateCardBody').mockImplementation(() => card)
        const setBoardDocument = vi.spyOn(CardMarkdownDataSource.prototype, 'setBoardDocument')
        const discardDocument = vi.spyOn(MarkdownDocumentHistoryStore.prototype, 'discardDocument')
        const closeBoardDocument = vi.spyOn(openFilesService, 'closeBoardDocument')
        openPopover()
        const view = renderPopover()
        fireEvent.change(markdownTextbox(), { target: { value: editedMarkdown } })

        fireEvent.click(screen.getByRole('button', { name: 'Close card details' }))

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(updateCardBody).toHaveBeenCalledWith(card.path, editedMarkdown, expect.any(Object))
        expect(updateCardBody.mock.invocationCallOrder[0]).toBeLessThan(closeBoardDocument.mock.invocationCallOrder[0])
        expect(setBoardDocument).toHaveBeenCalledWith(null)
        expect(discardDocument).toHaveBeenCalledOnce()
        expect(closeBoardDocument).toHaveBeenCalledOnce()

        openPopover()
        view.rerender(
            <AppThemeProvider>
                <CardBodyPopover
                    cardTypes={DEFAULT_CARD_TYPES}
                    isMobile={false}
                    onDeleteCard={vi.fn(async () => undefined)}
                    states={states}
                    statusColors={new Map()}
                    visible
                />
            </AppThemeProvider>,
        )

        await waitFor(() => expect(markdownTextbox()).toHaveValue(editedMarkdown))
    })
})
