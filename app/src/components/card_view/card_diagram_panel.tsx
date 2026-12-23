import { Box, Button } from '@mui/material';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { cardPopupService } from '../../services/card_popup_service';
import { diagramEditSessionService } from '../../services/diagrams/diagram_edit_session_service';
import { diagramKeyboardShortcutService } from '../../services/shortcuts/diagram_keyboard_shortcut_service';
import { DiagramMenuTab } from '../diagram_view/commands/diagram_menu_tab';
import { DiagramNewPane } from '../diagram_view/surface/diagram_new_pane';
import { DiagramBreadcrumbMetadataField } from '../diagram_view/surface/diagram_breadcrumb_metadata_field';

export function CardDiagramPanel() {
    const panel = useRef<HTMLDivElement>(null);
    useEffect(() => {
        panel.current?.querySelector<HTMLElement>('[data-diagram-editor]')?.focus();
    }, []);
    const exit = () => void cardPopupService.exitDiagram();
    const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key !== 'Escape') return;
        if ((event.target as Element).closest('input, textarea, [contenteditable="true"], [role="menu"]')) {
            event.stopPropagation();
            return;
        }
        if (diagramKeyboardShortcutService.handleKeyDown(event.nativeEvent)) {
            event.preventDefault();
            event.stopPropagation();
        }
    };

    return (
        <Box data-card-diagram="" onKeyDown={handleKeyDown} ref={panel} sx={{ display: 'flex', flex: 1, flexDirection: 'column', minHeight: 0 }}>
            <Box sx={{ alignItems: 'center', display: 'flex', gap: 1, px: 1 }}>
                <DiagramBreadcrumbMetadataField field="title" session={diagramEditSessionService} />
                <Button onClick={exit}>Back to card</Button>
            </Box>
            <Box sx={{ flexShrink: 0, overflowX: 'auto' }}><DiagramMenuTab embedded /></Box>
            <DiagramNewPane />
        </Box>
    );
}
