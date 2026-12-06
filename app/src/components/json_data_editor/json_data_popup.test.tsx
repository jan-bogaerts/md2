import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JsonDataPopupEntry } from '../../services/card_popup_service';
import { JsonDataDocument } from '../../services/json/json_data_document';
import { JsonDataPopup } from './json_data_popup';

const mocks = vi.hoisted(() => ({
    activate: vi.fn(),
    close: vi.fn(),
    closeJsonPopupDocument: vi.fn(),
    getSnapshot: vi.fn(),
    subscribe: vi.fn(() => vi.fn()),
}));

vi.mock('../../services/card_popup_service', () => ({
    cardPopupService: { activate: mocks.activate, close: mocks.close, getSnapshot: mocks.getSnapshot },
    subscribeCardPopupFocusRequest: mocks.subscribe,
    subscribeCardPopups: mocks.subscribe,
}));
vi.mock('../../services/open_files_service', () => ({openFilesService: { closeJsonPopupDocument: mocks.closeJsonPopupDocument }}));
vi.mock('../hooks/use_workspace_view', () => ({ useWorkspaceView: () => ({ viewMode: 'cards' }) }));

describe('JsonDataPopup', () => {
    afterEach(() => {
        cleanup();
        window.localStorage.removeItem('md2.jsonDataPopup.size');
        vi.clearAllMocks();
    });

    it('exposes all four edge and four corner resize handles around the JSON editor', () => {
        const entry: JsonDataPopupEntry = {
            anchorElement: document.body,
            document: new JsonDataDocument('data.json', 'value', false),
            fallbackAnchorElement: document.body,
            id: 'json-popup-1',
            kind: 'json-data',
        };
        mocks.getSnapshot.mockReturnValue([entry]);

        render(<JsonDataPopup />);

        const popup = within(screen.getByRole('dialog', { name: 'data.json' }));
        const handles = popup.getAllByRole('separator', { name: /^Resize JSON data popup from /u });
        expect(handles).toHaveLength(8);
        const directions = ['top', 'right', 'bottom', 'left', 'top-right', 'bottom-right', 'bottom-left', 'top-left'];
        for (const direction of directions) {
            expect(popup.getByRole('separator', { name: `Resize JSON data popup from ${direction}` })).toBeInTheDocument();
        }
        expect(popup.getByRole('region', { name: 'JSON data editor' })).toBeInTheDocument();
    });

    it('shows a read-only for-each document beside a project document with the same filename', () => {
        const projectDocument = new JsonDataDocument('records.json', 'project value', false);
        const forEachDocument = new JsonDataDocument('records.json', 'for-each value', true);
        const detachedAnchor = document.createElement('li');
        const projectEntry: JsonDataPopupEntry = {anchorElement: document.body, document: projectDocument, fallbackAnchorElement: document.body, id: 'json-popup-1', kind: 'json-data'};
        const forEachEntry: JsonDataPopupEntry = {anchorElement: detachedAnchor, document: forEachDocument, fallbackAnchorElement: document.body, id: 'json-popup-2', kind: 'json-data'};
        mocks.getSnapshot.mockReturnValue([projectEntry, forEachEntry]);

        render(<JsonDataPopup />);

        const [projectPopup, forEachPopup] = screen.getAllByRole('dialog', { name: 'records.json' });
        expect(within(projectPopup).getByRole('textbox', { name: 'JSON value' })).toHaveValue('project value');
        const forEachInput = within(forEachPopup).getByRole('textbox', { name: 'JSON value' });
        expect(forEachInput).toHaveValue('for-each value');
        expect(forEachInput).toBeDisabled();
        expect(forEachDocument.dirty).toBe(false);
    });
});
