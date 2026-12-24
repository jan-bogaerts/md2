import { Button } from '@mui/material'
import type { MouseEvent } from 'react'
import { useState } from 'react'
import type { EmptyDiagramChoice } from '../../../services/diagrams/empty_diagram_factory'
import { NewDiagramChoices } from './new_diagram_choices';
import { NEUTRAL_OUTLINED_BUTTON_SX } from './neutral_outlined_button_sx'

interface NewDiagramMenuProps {
    disabled: boolean
    onCreateDiagram: (choice: EmptyDiagramChoice) => void | Promise<void>
}

/** Desktop entry point for choosing an empty diagram type. */
export function NewDiagramMenu({ disabled, onCreateDiagram }: NewDiagramMenuProps) {
    const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null)

    const handleOpenMenu = (event: MouseEvent<HTMLButtonElement>) => {
        setAnchorElement(event.currentTarget)
    }

    const handleCloseMenu = () => {
        setAnchorElement(null)
    }

    const handleCreateDiagram = (choice: EmptyDiagramChoice) => {
        handleCloseMenu()
        void onCreateDiagram(choice)
    }

    return (
        <>
            <Button disabled={disabled} onClick={handleOpenMenu} size="small" sx={NEUTRAL_OUTLINED_BUTTON_SX} variant="outlined">New diagram</Button>
            <NewDiagramChoices anchor={anchorElement} onChoose={handleCreateDiagram} onClose={handleCloseMenu} />
        </>
    )
}
