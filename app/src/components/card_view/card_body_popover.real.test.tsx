import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CARD_TYPES, type Card } from '../../data/data_types'
import { actionService } from '../../services/actions/action_service'
import { cardPopupService } from '../../services/card_popup_service'
import { dataService } from '../../services/data/data_service'
import { dialogService } from '../../services/dialog_service'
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
    content: '# Card\n\nPersisted body',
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

describe('CardBodyPopover with installed MDXEditor', () => {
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
        vi.restoreAllMocks()
    })

    it.each(['archived', 'released'])('shows %s cards without activity read-only and opens their actions', async (status) => {
        const path = status === 'released' ? 'design/releases/1/B-172.md' : 'design/archived/B-172.md';
        const backgroundCard = { ...card, header: { ...card.header, status }, isActive: false, path };
        const snapshot = { activeCards: [], backgroundCards: [backgroundCard], repositoryFiles: [], workingFolder: 'design' };
        vi.mocked(dataService.getState).mockReturnValue({ project: null, runningAgents: [], snapshot });
        const openDocument = vi.spyOn(openFilesService, 'openBoardDocument');
        const boardClick = vi.fn();
        cardPopupService.showCardDetails('card-172', document.createElement('button'));
        render(
            <AppThemeProvider>
                <button onClick={boardClick}>Board</button>
                <CardBodyPopover
                    cardTypes={DEFAULT_CARD_TYPES}
                    isMobile={false}
                    onDeleteCard={vi.fn()}
                    onOpenAffects={vi.fn()}
                    states={states}
                    statusColors={new Map()}
                    visible
                />
            </AppThemeProvider>,
        );

        expect(await screen.findByText('Persisted body')).not.toHaveAttribute('contenteditable', 'true');
        expect(document.querySelector('[contenteditable="true"]')).toBeNull();
        expect(screen.getByDisplayValue('History teardown')).toHaveAttribute('readonly');
        expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Affects' })).toBeDisabled();
        expect(screen.queryByRole('combobox', { name: 'Card state' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Board' }));
        expect(boardClick).toHaveBeenCalledOnce();
        backgroundCard.content = 'Updated body';
        backgroundCard.header.title = 'Updated title';
        act(() => { dataService.dispatchEvent(new Event('changed')); });
        expect(await screen.findByText('Updated body')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Updated title')).toBeInTheDocument();
        expect(openDocument).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
        expect(cardPopupService.getSnapshot()).toMatchObject([
            { cardInternalId: 'card-172', kind: 'card-details' },
            { context: { cardInternalId: 'card-172', file: path, kind: 'card', state: status, title: 'Updated title' }, kind: 'action' },
        ]);
    });

    it('clears an active board target during ancestor passive cleanup before history detaches', async () => {
        const anchorElement = document.body.appendChild(document.createElement('button'))
        const setBoardDocument = vi.spyOn(CardMarkdownDataSource.prototype, 'setBoardDocument')
        const switchDocument = vi.spyOn(MarkdownDocumentHistoryStore.prototype, 'switchDocument')
        const discardDocument = vi.spyOn(MarkdownDocumentHistoryStore.prototype, 'discardDocument')
        const detachEditor = vi.spyOn(MarkdownDocumentHistoryStore.prototype, 'detachEditor')
        const closeBoardDocument = vi.spyOn(openFilesService, 'closeBoardDocument')
        const reportError = vi.spyOn(dialogService, 'error')
        cardPopupService.toggleCardDetails(card.header.internalId!, anchorElement)
        render(
            <AppThemeProvider>
                <CardBodyPopover
                    cardTypes={DEFAULT_CARD_TYPES}
                    isMobile={false}
                    onDeleteCard={vi.fn(async () => undefined)}
                    onOpenAffects={vi.fn()}
                    states={states}
                    statusColors={new Map()}
                    visible
                />
            </AppThemeProvider>,
        )
        await waitFor(() => expect(document.querySelector('[contenteditable="true"]')?.textContent).toContain('Persisted body'))

        fireEvent.click(screen.getByRole('button', { name: 'Close card details' }))

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        const clearCallIndex = setBoardDocument.mock.calls.findIndex(([documentTarget]) => documentTarget === null)
        const clearCallOrder = setBoardDocument.mock.invocationCallOrder[clearCallIndex]
        expect(clearCallIndex).toBeGreaterThanOrEqual(0)
        expect(switchDocument).toHaveBeenCalledWith(null, '', card.content, expect.any(Function))
        expect(clearCallOrder).toBeLessThan(discardDocument.mock.invocationCallOrder[0])
        expect(discardDocument.mock.invocationCallOrder[0]).toBeLessThan(closeBoardDocument.mock.invocationCallOrder[0])
        expect(clearCallOrder).toBeLessThan(detachEditor.mock.invocationCallOrder[0])
        expect(reportError.mock.calls.some(([error]) => (
            error instanceof Error && error.message === 'Cannot switch Markdown history before editor is attached'
        ))).toBe(false)
    })
})
