import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardStatusResolutionSnapshot } from '../../services/project/card_status_resolution_service'

const fakeService = vi.hoisted(() => {
    const target = new EventTarget()
    const service = {
        addStatus: vi.fn(async () => undefined),
        changeStatus: vi.fn(async () => undefined),
        getSnapshot: () => service.snapshot,
        ignore: vi.fn(),
        publish(snapshot: CardStatusResolutionSnapshot | null) {
            service.snapshot = snapshot
            target.dispatchEvent(new Event('changed'))
        },
        snapshot: null as CardStatusResolutionSnapshot | null,
        subscribe: (listener: () => void) => {
            target.addEventListener('changed', listener)

            return () => target.removeEventListener('changed', listener)
        },
    }

    return service
})

vi.mock('../../services/project/card_status_resolution_service', () => ({ cardStatusResolutionService: fakeService }))
vi.mock('../hooks/use_project_config', () => ({useProjectConfig: () => ({ states: [{ alwaysVisible: false, state: 'ready' }, { alwaysVisible: false, state: 'active' }] })}))

const { CardStatusResolutionDialog } = await import('./card_status_resolution_dialog')

const DRAFT_SNAPSHOT: CardStatusResolutionSnapshot = { busy: false, cardId: 'F-9', cardInternalId: 'draft-card', status: 'draft', title: 'Draft card' }

describe('CardStatusResolutionDialog', () => {
    beforeEach(() => {
        fakeService.snapshot = null
        vi.clearAllMocks()
    })

    it('stays closed when no card needs a status resolution', () => {
        render(<CardStatusResolutionDialog />)

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('identifies the card and its unconfigured status', () => {
        fakeService.snapshot = DRAFT_SNAPSHOT
        render(<CardStatusResolutionDialog />)

        expect(screen.getByRole('dialog')).toHaveTextContent('F-9 Draft card')
        expect(screen.getByRole('dialog')).toHaveTextContent('Status "draft" is not a configured column')
    })

    it('ignores the card', async () => {
        fakeService.snapshot = DRAFT_SNAPSHOT
        render(<CardStatusResolutionDialog />)

        await userEvent.click(screen.getByRole('button', { name: 'Ignore card' }))

        expect(fakeService.ignore).toHaveBeenCalledOnce()
    })

    it('adds the status', async () => {
        fakeService.snapshot = DRAFT_SNAPSHOT
        render(<CardStatusResolutionDialog />)

        await userEvent.click(screen.getByRole('button', { name: 'Add status' }))

        expect(fakeService.addStatus).toHaveBeenCalledOnce()
    })

    it('disables adding a missing status', () => {
        fakeService.snapshot = { ...DRAFT_SNAPSHOT, status: null }
        render(<CardStatusResolutionDialog />)

        expect(screen.getByRole('dialog')).toHaveTextContent('The card has no status')
        expect(screen.getByRole('button', { name: 'Add status' })).toBeDisabled()
    })

    it('changes the card to a selected configured status', async () => {
        fakeService.snapshot = DRAFT_SNAPSHOT
        render(<CardStatusResolutionDialog />)
        expect(screen.getByRole('button', { name: 'Change card status' })).toBeDisabled()

        await userEvent.click(screen.getByRole('combobox', { name: 'New status' }))
        await userEvent.click(screen.getByRole('option', { name: 'active' }))
        await userEvent.click(screen.getByRole('button', { name: 'Change card status' }))

        expect(fakeService.changeStatus).toHaveBeenCalledWith('active')
    })

    it('clears the selected status when the next card is shown', async () => {
        fakeService.snapshot = DRAFT_SNAPSHOT
        render(<CardStatusResolutionDialog />)
        await userEvent.click(screen.getByRole('combobox', { name: 'New status' }))
        await userEvent.click(screen.getByRole('option', { name: 'active' }))

        act(() => fakeService.publish({ ...DRAFT_SNAPSHOT, cardId: 'F-10', cardInternalId: 'next-card' }))

        expect(screen.getByRole('button', { name: 'Change card status' })).toBeDisabled()
    })

    it('disables every choice while a resolution is saving', () => {
        fakeService.snapshot = { ...DRAFT_SNAPSHOT, busy: true }
        render(<CardStatusResolutionDialog />)

        expect(screen.getByRole('button', { name: 'Ignore card' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Add status' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Change card status' })).toBeDisabled()
    })
})
