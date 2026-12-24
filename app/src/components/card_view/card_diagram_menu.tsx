import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined';
import { IconButton, Menu, MenuItem, Tooltip } from '@mui/material';
import { useState, useSyncExternalStore, type MouseEvent } from 'react';
import { cardPopupService } from '../../services/card_popup_service';
import { dialogService } from '../../services/dialog_service';
import { diagramViewService } from '../../services/diagrams/diagram_view_service';
import type { EmptyDiagramChoice } from '../../services/diagrams/empty_diagram_factory';
import { NewDiagramChoices } from '../shell/menu/new_diagram_choices';
import { useCardDiagrams } from './use_project_card';

interface CardDiagramMenuProps {
    entryId: string;
    path: string;
    readOnly: boolean;
}

export function CardDiagramMenu({ entryId, path, readOnly }: CardDiagramMenuProps) {
    const links = useCardDiagrams(path) ?? [];
    const index = useSyncExternalStore(diagramViewService.subscribeIndex, diagramViewService.getIndexSnapshot);
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const [creating, setCreating] = useState(false);
    const [files, setFiles] = useState<Set<string> | null>(null);
    const open = async (event: MouseEvent<HTMLButtonElement>) => {
        setAnchor(event.currentTarget);
        setFiles(null);
        if (!links.length) return;
        try {
            await diagramViewService.open();
            setFiles(await diagramViewService.availableDiagramPaths());
        } catch (error) {
            dialogService.error(error, { fallbackMessage: 'Diagram links could not be loaded' });
            setFiles(new Set());
        }
    };
    const close = () => {
        setAnchor(null);
        setCreating(false);
    };
    const showChoices = () => setCreating(true);
    const choose = (choice: EmptyDiagramChoice | string) => {
        close();
        void cardPopupService.openDiagram(entryId, choice);
    };
    const select = (link: string) => () => choose(link);

    return (
        <>
            <Tooltip title="Diagrams">
                <span>
                    <IconButton
                        aria-expanded={!!anchor}
                        aria-haspopup="menu"
                        aria-label="Diagrams"
                        disabled={readOnly}
                        onClick={open}
                        sx={{ '&:hover, &.Mui-focusVisible': { bgcolor: 'custom.track', color: 'primary.main' } }}
                    >
                        <AccountTreeOutlined />
                    </IconButton>
                </span>
            </Tooltip>
            <NewDiagramChoices anchor={creating ? anchor : null} onChoose={choose} onClose={close} />
            <Menu anchorEl={anchor} onClose={close} open={!!anchor && !creating}>
                {links.map(link => {
                    const record = files?.has(link) && Object.values(index.diagrams).find(item => item.path === link);

                    return (
                        <MenuItem disabled={!record} key={link} onClick={select(link)}>
                            {record ? record.label : files ? `Unavailable: ${link}` : link}
                        </MenuItem>
                    );
                })}
                <MenuItem onClick={showChoices}>+</MenuItem>
            </Menu>
        </>
    );
}
