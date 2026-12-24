import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cardPopupService } from './card_popup_service';
import { dataService } from './data/data_service';
import { diagramEditSessionService } from './diagrams/diagram_edit_session_service';
import { diagramSaveService } from './diagrams/diagram_save_service';
import { diagramViewService } from './diagrams/diagram_view_service';
import { createEmptyDiagramData, EMPTY_DIAGRAM_CHOICES } from './diagrams/empty_diagram_factory';
import { dialogService } from './dialog_service';
import { projectAccessService } from './project/project_access_service';
import { markdownParsingService } from './data/markdown_parsing_service';
import { workspaceViewService } from './project/workspace_view_service';

const choice = EMPTY_DIAGRAM_CHOICES[0];
const record = { actionId: 'new', createdAt: '2026-01-01T00:00:00Z', id: 'one', label: choice.title, pendingImplementation: true, path: 'design/diagrams/one.json' };
const diagram = createEmptyDiagramData(choice);
const card = markdownParsingService.parseCard({ content: '---\ninternalId: first\n---\nDraft', path: 'design/card.md' }, 'design');

function openCard(cardInternalId: string) {
    cardPopupService.showCardDetails(cardInternalId, document.createElement('button'));
    return cardPopupService.getSnapshot().at(-1)!.id;
}

describe('Card popup diagram ownership', () => {
    beforeEach(() => {
        diagramEditSessionService.bindProject({ branch: 'main', id: 'project' });
        vi.spyOn(dialogService, 'error').mockReturnValue({ critical: false, id: 1, message: 'failed', severity: 'error', title: 'Error' });
        vi.spyOn(diagramViewService, 'open').mockResolvedValue();
        vi.spyOn(diagramViewService, 'getSourceSnapshot').mockReturnValue({ diagram, record });
        vi.spyOn(diagramViewService, 'createEmptyDiagram').mockResolvedValue(record);
        vi.spyOn(diagramViewService, 'flushQueuedDiagrams').mockResolvedValue();
        vi.spyOn(dataService.cards, 'requireCardByInternalId').mockReturnValue(card);
        vi.spyOn(dataService.cards, 'linkDiagram').mockImplementation(() => undefined);
        vi.spyOn(dataService.cards, 'flushPendingCommits').mockResolvedValue();
    });

    afterEach(async () => {
        projectAccessService.setReadOnly(false);
        await cardPopupService.exitDiagram();
        cardPopupService.clear();
        diagramEditSessionService.clear();
        vi.restoreAllMocks();
    });

    it('retries a rejected link mutation with the existing diagram', async () => {
        const id = openCard('first');
        vi.mocked(dataService.cards.linkDiagram).mockImplementationOnce(() => { throw new Error('link rejected'); });
        await cardPopupService.openDiagram(id, choice);
        expect(await cardPopupService.exitDiagram()).toBe(true);
        expect(dataService.cards.linkDiagram).toHaveBeenCalledTimes(2);
        expect(diagramViewService.createEmptyDiagram).toHaveBeenCalledOnce();
    });

    it('retries a failed link write on exit without creating another diagram', async () => {
        const id = openCard('first');
        vi.mocked(dataService.cards.flushPendingCommits).mockRejectedValueOnce(new Error('link failed'));
        await cardPopupService.openDiagram(id, choice);
        expect(dialogService.error).toHaveBeenCalled();
        expect(cardPopupService.hasDiagram()).toBe(true);
        expect(await cardPopupService.exitDiagram()).toBe(true);
        expect(dataService.cards.flushPendingCommits).toHaveBeenCalledTimes(2);
        expect(diagramViewService.createEmptyDiagram).toHaveBeenCalledOnce();
    });

    it('updates the originating card through copies and renames while another popup has focus', async () => {
        const id = openCard('first');
        await cardPopupService.openDiagram(id, choice);
        const other = openCard('second');
        for (const path of ['copy.json', 'renamed.json']) {
            const detail = { ...record, id: 'copy', path, sourceDiagramId: record.id };
            diagramSaveService.dispatchEvent(new CustomEvent(diagramSaveService.persistedEvent, { detail }));
        }
        expect(vi.mocked(dataService.cards.linkDiagram).mock.calls).toEqual([
            ['first', record.path], ['first', 'copy.json', record.path], ['first', 'renamed.json', 'copy.json'],
        ]);
        await cardPopupService.openDiagram(other, choice);
        expect(cardPopupService.getSnapshot()[0]).toMatchObject({ diagramId: undefined });
        expect(cardPopupService.getSnapshot()[1]).toMatchObject({ diagramId: record.id });
    });

    it('keeps the editor on failed close or view switch and allows a later diff', async () => {
        const id = openCard('first');
        await cardPopupService.openDiagram(id, choice);
        vi.mocked(diagramViewService.flushQueuedDiagrams).mockRejectedValueOnce(new Error('save failed'));
        cardPopupService.close(id);
        await vi.waitFor(() => expect(dialogService.error).toHaveBeenCalledOnce());
        expect(cardPopupService.getSnapshot()[0]).toMatchObject({ diagramId: record.id });
        vi.mocked(diagramViewService.flushQueuedDiagrams).mockRejectedValueOnce(new Error('save failed'));
        workspaceViewService.setViewMode('diagrams');
        await vi.waitFor(() => expect(dialogService.error).toHaveBeenCalledTimes(2));
        expect(workspaceViewService.getSnapshot().viewMode).toBe('cards');
        cardPopupService.selectDiff(id, { kind: 'worktree' });
        await vi.waitFor(() => expect(cardPopupService.getSnapshot()[0]).toMatchObject({ diagramId: undefined, diffSelection: { kind: 'worktree' } }));
        expect(diagramEditSessionService.read.getSessionSnapshot()).toBeNull();
    });

    it('opens existing records by ID and reports unavailable paths without starting a session', async () => {
        const id = openCard('first');
        const index = diagramViewService.getIndexSnapshot();
        vi.spyOn(diagramViewService, 'getIndexSnapshot').mockReturnValue({ ...index, diagrams: { one: record } });
        const navigate = vi.spyOn(diagramViewService, 'navigateToSavedDiagram').mockResolvedValue();
        await cardPopupService.openDiagram(id, 'missing.json');
        expect(cardPopupService.hasDiagram()).toBe(false);
        await cardPopupService.openDiagram(id, record.path);
        expect(navigate).toHaveBeenCalledWith(record.id);
        expect(diagramEditSessionService.read.getSessionSnapshot()?.sourceDiagramId).toBe(record.id);
        expect(dataService.cards.linkDiagram).not.toHaveBeenCalled();
    });

    it('rejects read-only edits and leaves failed creations unlinked', async () => {
        const id = openCard('first');
        projectAccessService.setReadOnly(true);
        await cardPopupService.openDiagram(id, choice);
        expect(diagramViewService.createEmptyDiagram).not.toHaveBeenCalled();
        projectAccessService.setReadOnly(false);
        vi.mocked(diagramViewService.createEmptyDiagram).mockRejectedValueOnce(new Error('failed'));
        await cardPopupService.openDiagram(id, choice);
        expect(dataService.cards.linkDiagram).not.toHaveBeenCalled();
        expect(cardPopupService.hasDiagram()).toBe(false);
    });
});
