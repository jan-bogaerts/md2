import { Menu, MenuItem } from '@mui/material';
import { EMPTY_DIAGRAM_CHOICES, type EmptyDiagramChoice } from '../../../services/diagrams/empty_diagram_factory';

interface NewDiagramChoicesProps {
    anchor: HTMLElement | null;
    onChoose: (choice: EmptyDiagramChoice) => void;
    onClose: () => void;
}

export function NewDiagramChoices({ anchor, onChoose, onClose }: NewDiagramChoicesProps) {
    const choose = (choice: EmptyDiagramChoice) => () => onChoose(choice);

    return (
        <Menu anchorEl={anchor} onClose={onClose} open={!!anchor}>
            {EMPTY_DIAGRAM_CHOICES.map(choice => (
                <MenuItem key={choice.id} onClick={choose(choice)}>{choice.label}</MenuItem>
            ))}
        </Menu>
    );
}
