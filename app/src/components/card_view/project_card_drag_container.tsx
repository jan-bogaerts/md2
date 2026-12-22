import { styled } from '@mui/material/styles'
import { useSortable } from '@dnd-kit/sortable'
import { useCallback } from 'react'
import type { DragEventHandler, MouseEventHandler, ReactNode } from 'react'
import { useProjectReadOnly } from '../hooks/use_project_read_only'

export interface CardDragInteractions {
    onClick: MouseEventHandler<HTMLElement>
    onContextMenu: MouseEventHandler<HTMLElement>
    onDragOver: DragEventHandler<HTMLElement>
    onDrop: DragEventHandler<HTMLElement>
}

const CardDragSurface = styled('div')(({ theme }) => ({
    backgroundColor: theme.palette.custom.card,
    border: '1px solid',
    borderColor: theme.palette.divider,
    borderRadius: 10,
    boxShadow: 'var(--md2-card-shadow)',
    overflow: 'hidden',
    position: 'relative',
    '&[data-dragging="true"]': {
        boxShadow: 'var(--md2-card-drag-shadow)',
        opacity: 0,
    },
    '&:hover': {
        borderColor: theme.palette.custom.borderHover,
        boxShadow: 'var(--md2-card-hover-shadow)',
    },
    '&[data-selected="true"], &[data-selected="true"]:hover': { borderColor: theme.palette.primary.main },
}))

const CardDragButton = styled('button')(({ theme }) => ({
    backgroundColor: 'transparent',
    border: 0,
    cursor: 'pointer',
    inset: 0,
    position: 'absolute',
    zIndex: 1,
    '&[data-dragging="true"]': { cursor: 'grabbing' },
    '&:focus-visible': {
        outline: `2px solid ${theme.palette.primary.main}`,
        outlineOffset: -2,
    },
}))

interface CardDragContainerProps {
    cardId: string
    cardInternalId: string | null
    cardPath: string
    children: ReactNode
    interactions: CardDragInteractions
    isBodyOpen: boolean
    isMobile: boolean
    isSelected: boolean
    onCardElementChange: (element: HTMLDivElement | null) => void
}

/** Lightweight sortable adapter that updates only card drag DOM around stable card content. */
export function CardDragContainer(props: CardDragContainerProps) {
    const {cardId, cardInternalId, cardPath, children, interactions, isBodyOpen, isMobile, isSelected, onCardElementChange} = props
    const readOnly = useProjectReadOnly()
    const { onClick, onContextMenu, onDragOver, onDrop } = interactions
    const sortable = useSortable({ disabled: readOnly, id: cardPath })
    const { attributes, isDragging, listeners, setActivatorNodeRef, setNodeRef, transform, transition } = sortable
    const dragTranslation = transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : ''
    const transformStyle = `${dragTranslation}${isDragging ? ' rotate(2deg)' : ''}`.trim() || undefined
    const setCardElement = useCallback((element: HTMLDivElement | null) => {
        setNodeRef(element)
        onCardElementChange(element)
    }, [onCardElementChange, setNodeRef])

    return (
        <CardDragSurface
            data-card-path={cardPath}
            data-dragging={isDragging ? 'true' : undefined}
            data-selected={isSelected ? 'true' : undefined}
            onContextMenu={onContextMenu}
            onDragOver={onDragOver}
            onDrop={onDrop}
            ref={setCardElement}
            style={{ transform: transformStyle, transition }}
        >
            <CardDragButton
                {...attributes}
                {...listeners}
                aria-expanded={isBodyOpen}
                aria-haspopup="dialog"
                aria-label={`Drag ${cardId}`}
                data-card-internal-id={cardInternalId ?? undefined}
                onClick={onClick}
                ref={setActivatorNodeRef}
                data-dragging={isDragging ? 'true' : undefined}
                style={{ touchAction: isMobile ? 'pan-y' : 'none' }}
                type="button"
            />
            {children}
        </CardDragSurface>
    )
}
