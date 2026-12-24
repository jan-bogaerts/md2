import { Box, Button } from '@mui/material';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { cardPopupService } from '../../services/card_popup_service';
import { diagramEditSessionService } from '../../services/diagrams/diagram_edit_session_service';
import { diagramKeyboardShortcutService } from '../../services/shortcuts/diagram_keyboard_shortcut_service';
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
            <Box sx={{ alignItems: 'center', borderBottom: '1px solid', borderColor: 'divider', display: 'flex', flexShrink: 0, gap: 1, p: 1.5 }}>
                <Box sx={{ flex: 1, minWidth: 0, '& .MuiTextField-root': { minWidth: 0, width: '100%' } }}>
                    <DiagramBreadcrumbMetadataField field="title" session={diagramEditSessionService} />
                </Box>
                <Button onClick={exit} size="small" variant="outlined">Exit diagram</Button>
            </Box>
            <DiagramNewPane />
        </Box>
    );
}
