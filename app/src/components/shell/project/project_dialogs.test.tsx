import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    DEFAULT_CARD_TYPES,
    DEFAULT_STATES,
    type BranchReference,
} from '../../../data/data_types'
import { AppThemeProvider } from '../../../theme/theme_provider'
import { dialogService } from '../../../services/dialog_service'
import { projectSessionService } from '../../../services/project/project_session_service'
import { createDeferred } from '../../../services/test_support/data_service_test_support'
import { BranchSwitchDialog } from './branch_switch_dialog'
import { CompleteReleaseDialog } from './complete_release_dialog'
import { NewCardDialog } from './new_card_dialog'

const BRANCHES: BranchReference[] = [{ name: 'main' }]
function mockMatchMedia(matches: boolean) {
    window.matchMedia = ((query: string) => ({
        addEventListener: () => {},
        addListener: () => {},
        dispatchEvent: () => false,
        matches,
        media: query,
        onchange: null,
        removeEventListener: () => {},
        removeListener: () => {},
    })) as unknown as typeof window.matchMedia
}

function getDescriptionEditor() {
    return within(screen.getByRole('group', { name: 'Description' })).getByRole('textbox')
}

function dismissThroughBackdrop() {
    const dialog = screen.getByRole('dialog', { name: 'New card' })
    const backdrop = dialog.closest('.MuiDialog-root')?.querySelector('.MuiBackdrop-root')
    if (!backdrop) throw new Error('Missing new-card dialog backdrop')

    fireEvent.mouseDown(backdrop)
    fireEvent.click(backdrop)
}

function insertEditorNewline(event: Event) {
    const keyboardEvent = event as globalThis.KeyboardEvent
    if (keyboardEvent.key !== 'Enter') return

    const editor = event.currentTarget as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: `${editor.value}\n` } })
}

describe('project dialog components', () => {
    beforeEach(() => {
        mockMatchMedia(false)
    })

    afterEach(() => {
        cleanup()
        vi.restoreAllMocks()
    })

    it('opens the new card dialog with empty focused title-first fields and dynamic type pills', async () => {
        const createCard = vi.fn(async () => undefined)
        const cardTypes = [
            { color: '#123456', idPrefix: 'A', label: 'Architecture', type: 'architecture' },
            { color: '#654321', idPrefix: 'R', label: 'Research', type: 'research' },
        ]

        render(
            <NewCardDialog
                cardTypes={cardTypes}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={vi.fn()}
                onCreateCard={createCard}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        const title = screen.getByRole('textbox', { name: 'Title' })
        expect(title).toHaveAttribute('placeholder', 'Card title…')
        await waitFor(() => expect(title).toHaveFocus())
        expect(getDescriptionEditor()).toHaveValue('')
        expect(screen.queryByTestId('mdx-editor-toolbar')).not.toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Create card' })).toBeDisabled()
        expect(screen.getByRole('radiogroup', { name: 'Type' })).toBeInTheDocument()
        expect(screen.getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['Architecture', 'Research'])
        expect(screen.getByRole('radio', { name: 'Architecture' })).toHaveAttribute('aria-checked', 'true')
        expect(screen.getByRole('radio', { name: 'Architecture' }).querySelector('div')).toHaveStyle({ backgroundColor: '#123456' })
    })

    it('shows directly named type and description controls without visible labels or template actions', () => {
        render(
            <NewCardDialog
                cardTypes={DEFAULT_CARD_TYPES}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={vi.fn()}
                onCreateCard={vi.fn(async () => undefined)}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        expect(screen.getByRole('radiogroup', { name: 'Type' })).toBeInTheDocument()
        expect(screen.getByRole('group', { name: 'Description' })).toBeInTheDocument()
        expect(screen.queryByText('Type')).toBeNull()
        expect(screen.queryByText('Description')).toBeNull()
        expect(screen.queryByRole('button', { name: 'Template' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
        expect(getDescriptionEditor()).toHaveValue('')
    })

    it('selects dynamic types by click and keyboard radiogroup controls', () => {
        const createCard = vi.fn(async () => undefined)
        const cardTypes = [
            { color: '#123456', idPrefix: 'A', label: 'Architecture', type: 'architecture' },
            { color: '#654321', idPrefix: 'R', label: 'Research', type: 'research' },
        ]

        render(
            <NewCardDialog
                cardTypes={cardTypes}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={vi.fn()}
                onCreateCard={createCard}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        const architecture = screen.getByRole('radio', { name: 'Architecture' })
        const research = screen.getByRole('radio', { name: 'Research' })
        fireEvent.keyDown(architecture, { key: 'ArrowRight' })
        expect(research).toHaveFocus()
        expect(research).toHaveAttribute('aria-checked', 'false')
        fireEvent.keyDown(research, { key: ' ' })
        expect(research).toHaveAttribute('aria-checked', 'true')
        fireEvent.click(architecture)
        expect(architecture).toHaveAttribute('aria-checked', 'true')
    })

    it('trims the title and creates the card in the selected target column', async () => {
        const createCard = vi.fn(async () => undefined)
        const closeDialog = vi.fn()

        render(
            <NewCardDialog
                cardTypes={DEFAULT_CARD_TYPES}
                initialTargetStatus="design"
                isLoading={false}
                isProjectOpen
                onClose={closeDialog}
                onCreateCard={createCard}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        expect(screen.getByRole('combobox', { name: 'Target column' })).toHaveTextContent('design')
        fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Target column' }))
        fireEvent.click(await screen.findByRole('option', { name: 'to fix' }))
        fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: '  New Card  ' } })
        fireEvent.change(getDescriptionEditor(), { target: { value: 'Body' } })
        fireEvent.click(screen.getByRole('button', { name: 'Create card' }))

        await waitFor(() => expect(createCard).toHaveBeenCalledWith({
            body: 'Body',
            title: 'New Card',
            type: 'feature',
        }, 'to fix'))
        await waitFor(() => expect(closeDialog).toHaveBeenCalledOnce())
    })

    it('uses full-height mobile chrome with one header create control and safe footer targets', async () => {
        mockMatchMedia(true)
        const createCard = vi.fn(async () => undefined)

        render(
            <NewCardDialog
                cardTypes={DEFAULT_CARD_TYPES}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={vi.fn()}
                onCreateCard={createCard}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        const dialog = screen.getByRole('dialog', { name: 'New card' })
        const content = screen.getByTestId('new-card-dialog-content')
        const description = screen.getByRole('group', { name: 'Description' })
        const descriptionStack = description.parentElement
        const title = dialog.querySelector('.MuiDialogTitle-root')
        const actions = dialog.querySelector('.MuiDialogActions-root')
        const topCreate = screen.getByRole('button', { name: 'Create' })

        expect(topCreate).toBeDisabled()
        expect(within(actions as HTMLElement).queryByRole('button', { name: /Create/u })).toBeNull()
        expect(screen.getAllByRole('button', { name: 'Create' })).toHaveLength(1)
        expect(content).toHaveStyle({ flex: '1', minHeight: '0', overflowY: 'auto' })
        expect(title).toHaveStyle({ flexShrink: '0' })
        expect(actions).toHaveStyle({ flexShrink: '0' })
        expect(screen.getByRole('combobox', { name: 'Target column' }).closest('.MuiInputBase-root')).toHaveStyle({ height: '44px' })
        expect(descriptionStack).toHaveStyle({ flexGrow: '1', minHeight: '0' })
        expect(description).toHaveStyle({ flex: '1', minHeight: '0', resize: 'none' })

        fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Mobile card' } })
        expect(topCreate).toBeEnabled()
        fireEvent.click(topCreate)
        await waitFor(() => expect(createCard).toHaveBeenCalledWith({
            body: '',
            title: 'Mobile card',
            type: 'feature',
        }, 'new'))
    })

    it('keeps fixed desktop description sizing and vertical resize behavior', () => {
        render(
            <NewCardDialog
                cardTypes={DEFAULT_CARD_TYPES}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={vi.fn()}
                onCreateCard={vi.fn(async () => undefined)}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        const description = screen.getByRole('group', { name: 'Description' })

        expect(description).toHaveStyle({ height: '270px', minHeight: '270px', resize: 'vertical' })
    })

    it('submits with Ctrl+Enter after keeping a dirty Escape draft', async () => {
        const createCard = vi.fn(async () => undefined)
        const close = vi.fn()

        render(
            <NewCardDialog
                cardTypes={DEFAULT_CARD_TYPES}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={close}
                onCreateCard={createCard}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        const title = screen.getByRole('textbox', { name: 'Title' })
        fireEvent.change(title, { target: { value: 'Keyboard card' } })
        fireEvent.keyDown(title, { key: 'Escape' })
        expect(screen.getByRole('dialog', { name: 'Discard this new card draft?' })).toBeInTheDocument()
        expect(close).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Discard this new card draft?' })).not.toBeInTheDocument())

        fireEvent.change(title, { target: { value: '' } })
        const description = getDescriptionEditor()
        fireEvent.change(description, { target: { value: 'Shortcut body' } })
        const editorKeyDown = vi.fn(insertEditorNewline)
        description.addEventListener('keydown', editorKeyDown)

        fireEvent.keyDown(description, { ctrlKey: true, key: 'Enter' })
        expect(createCard).not.toHaveBeenCalled()

        fireEvent.change(title, { target: { value: 'Keyboard card' } })
        fireEvent.keyDown(description, { key: 'Enter' })
        fireEvent.keyDown(description, { key: 'Enter', shiftKey: true })
        expect(description).toHaveValue('Shortcut body\n\n')

        editorKeyDown.mockClear()
        fireEvent.keyDown(description, { ctrlKey: true, key: 'Enter' })

        expect(editorKeyDown).not.toHaveBeenCalled()
        await waitFor(() => expect(createCard).toHaveBeenCalledWith({
            body: 'Shortcut body\n\n',
            title: 'Keyboard card',
            type: 'feature',
        }, 'new'))
    })

    it('opens in-app confirmation for description-only edits', () => {
        const close = vi.fn()

        render(
            <NewCardDialog
                cardTypes={DEFAULT_CARD_TYPES}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={close}
                onCreateCard={vi.fn(async () => undefined)}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        fireEvent.change(getDescriptionEditor(), { target: { value: 'Description only' } })
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

        expect(screen.getByRole('dialog', { name: 'Discard this new card draft?' })).toBeInTheDocument()
        expect(close).not.toHaveBeenCalled()
    })

    it('keeps every desktop draft field and restores real title and Markdown editing after backdrop dismissal', async () => {
        const user = userEvent.setup()
        const discardImages = vi.spyOn(projectSessionService, 'discardNewCardDraftImages').mockResolvedValue()
        vi.spyOn(projectSessionService, 'hasNewCardDraftImages').mockReturnValue(true)
        render(
            <NewCardDialog
                cardTypes={DEFAULT_CARD_TYPES}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={vi.fn()}
                onCreateCard={vi.fn(async () => undefined)}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        const title = screen.getByRole('textbox', { name: 'Title' })
        const description = getDescriptionEditor()
        await user.type(title, 'Draft title')
        await user.click(description)
        await user.paste('Draft body')
        await user.click(screen.getByRole('radio', { name: 'Bug' }))
        await user.click(screen.getByRole('combobox', { name: 'Target column' }))
        await user.click(await screen.findByRole('option', { name: 'design' }))

        dismissThroughBackdrop()
        expect(screen.getAllByRole('dialog', { hidden: true })).toHaveLength(2)
        await user.click(screen.getByRole('button', { name: 'Keep editing' }))

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Discard this new card draft?' })).not.toBeInTheDocument())
        const draftDialog = screen.getByRole('dialog', { name: 'New card' })
        await waitFor(() => expect(draftDialog).toContainElement(document.activeElement as HTMLElement))
        expect(title).toHaveValue('Draft title')
        expect(description).toHaveValue('Draft body')
        expect(screen.getByRole('radio', { name: 'Bug' })).toHaveAttribute('aria-checked', 'true')
        expect(screen.getByRole('combobox', { name: 'Target column' })).toHaveTextContent('design')
        expect(projectSessionService.hasNewCardDraftImages()).toBe(true)
        await user.click(title)
        await user.type(title, ' continued')
        await user.click(description)
        await user.paste(' continued')
        expect(title).toHaveValue('Draft title continued')
        expect(description).toHaveValue('Draft body continued')
        expect(discardImages).not.toHaveBeenCalled()
    })

    it.each(['Cancel', 'Close'])('routes desktop %s through the same discard confirmation', async (buttonName) => {
        const user = userEvent.setup()
        render(
            <NewCardDialog
                cardTypes={DEFAULT_CARD_TYPES}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={vi.fn()}
                onCreateCard={vi.fn(async () => undefined)}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Dirty')
        await user.click(screen.getByRole('button', { name: buttonName }))

        expect(screen.getByRole('dialog', { name: 'Discard this new card draft?' })).toBeInTheDocument()
    })

    it('discards once and closes once while repeated dismissal occurs during cleanup', async () => {
        const user = userEvent.setup()
        const close = vi.fn()
        const cleanup = createDeferred<void>()
        const discardImages = vi.spyOn(projectSessionService, 'discardNewCardDraftImages').mockReturnValue(cleanup.promise)
        render(
            <NewCardDialog
                cardTypes={DEFAULT_CARD_TYPES}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={close}
                onCreateCard={vi.fn(async () => undefined)}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Discard me')
        await user.click(screen.getByRole('button', { name: 'Cancel' }))
        const discard = screen.getByRole('button', { name: 'Discard' })
        fireEvent.click(discard)
        fireEvent.click(discard)
        fireEvent.keyDown(document, { key: 'Escape' })

        expect(discardImages).toHaveBeenCalledOnce()
        expect(close).not.toHaveBeenCalled()
        cleanup.resolve()
        await waitFor(() => expect(close).toHaveBeenCalledOnce())
        expect(discardImages).toHaveBeenCalledOnce()
    })

    it('reports cleanup failure, preserves draft, and restores usable inputs', async () => {
        const user = userEvent.setup()
        const close = vi.fn()
        const cleanupError = new Error('cleanup failed')
        vi.spyOn(projectSessionService, 'discardNewCardDraftImages').mockRejectedValue(cleanupError)
        const reportError = vi.spyOn(dialogService, 'error')
        render(
            <NewCardDialog
                cardTypes={DEFAULT_CARD_TYPES}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={close}
                onCreateCard={vi.fn(async () => undefined)}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        const title = screen.getByRole('textbox', { name: 'Title' })
        const description = getDescriptionEditor()
        await user.type(title, 'Preserved')
        await user.type(description, 'Body')
        await user.click(screen.getByRole('button', { name: 'Cancel' }))
        await user.click(screen.getByRole('button', { name: 'Discard' }))

        await waitFor(() => expect(reportError).toHaveBeenCalledWith(cleanupError, {fallbackMessage: 'Pasted draft images could not be removed'}))
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Discard this new card draft?' })).not.toBeInTheDocument())
        expect(close).not.toHaveBeenCalled()
        expect(title).toHaveValue('Preserved')
        expect(description).toHaveValue('Body')
        await user.click(title)
        await user.type(title, ' title')
        await user.click(description)
        await user.type(description, ' text')
        expect(title).toHaveValue('Preserved title')
        expect(description).toHaveValue('Body text')
    })

    it.each(['Cancel', 'Escape'])('opens one mobile discard confirmation through %s', async (route) => {
        mockMatchMedia(true)
        const user = userEvent.setup()
        render(
            <NewCardDialog
                cardTypes={DEFAULT_CARD_TYPES}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={vi.fn()}
                onCreateCard={vi.fn(async () => undefined)}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        const title = screen.getByRole('textbox', { name: 'Title' })
        await user.type(title, 'Mobile draft')
        if (route === 'Cancel') await user.click(screen.getByRole('button', { name: 'Cancel' }))
        else await user.keyboard('{Escape}')

        expect(screen.getAllByRole('dialog', { name: 'Discard this new card draft?' })).toHaveLength(1)
    })

    it('resets the draft after successful creation and project closure', async () => {
        const createCard = vi.fn(async () => undefined)
        const { rerender } = render(
            <NewCardDialog
                cardTypes={DEFAULT_CARD_TYPES}
                initialTargetStatus="new"
                isLoading={false}
                isProjectOpen
                onClose={vi.fn()}
                onCreateCard={createCard}
                open
                states={DEFAULT_STATES}
            />,
            { wrapper: AppThemeProvider },
        )

        fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Created card' } })
        fireEvent.change(getDescriptionEditor(), { target: { value: 'Created body' } })
        fireEvent.click(screen.getByRole('button', { name: 'Create card' }))
        await waitFor(() => expect(createCard).toHaveBeenCalled())
        expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('')
        expect(getDescriptionEditor()).toHaveValue('')

        fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Abandoned card' } })
        fireEvent.change(getDescriptionEditor(), { target: { value: 'Abandoned body' } })
        rerender(
            <AppThemeProvider>
                <NewCardDialog
                    cardTypes={DEFAULT_CARD_TYPES}
                    initialTargetStatus="new"
                    isLoading={false}
                    isProjectOpen={false}
                    onClose={vi.fn()}
                    onCreateCard={createCard}
                    open
                    states={DEFAULT_STATES}
                />
            </AppThemeProvider>,
        )
        expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('')
        expect(getDescriptionEditor()).toHaveValue('')
    })

    it('renders the complete release dialog and submits a release name without mounting the menu', async () => {
        const completeRelease = vi.fn(async () => undefined)

        render(
            <CompleteReleaseDialog
                branchCandidates={[]}
                defaultSelectAll={false}
                onClose={vi.fn()}
                onCompleteRelease={completeRelease}
                onSelectAllDefaultChange={vi.fn()}
                open
                phase={null}
            />,
        )

        fireEvent.change(screen.getByLabelText('Release name'), { target: { value: 'v1' } })
        fireEvent.click(screen.getByRole('button', { name: 'Complete release' }))

        await waitFor(() => expect(completeRelease).toHaveBeenCalledWith('v1', []))
    })

    it('proposes saved version while allowing user to edit release name', async () => {
        const completeRelease = vi.fn(async () => undefined)
        render(
            <CompleteReleaseDialog
                branchCandidates={[]}
                defaultSelectAll={false}
                onClose={vi.fn()}
                onCompleteRelease={completeRelease}
                onSelectAllDefaultChange={vi.fn()}
                open
                phase={null}
                suggestedReleaseName="candidate 2"
            />,
        )

        expect(screen.getByRole('textbox', { name: 'Release name' })).toHaveValue('candidate 2')
        fireEvent.change(screen.getByRole('textbox', { name: 'Release name' }), { target: { value: 'release_2' } })
        fireEvent.click(screen.getByRole('button', { name: 'Complete release' }))
        await waitFor(() => expect(completeRelease).toHaveBeenCalledWith('release_2', []))
    })

    it('completes a release without asking about project agent activity', async () => {
        const completeRelease = vi.fn(async () => undefined)
        render(
            <CompleteReleaseDialog
                branchCandidates={[]}
                defaultSelectAll={false}
                onClose={vi.fn()}
                onCompleteRelease={completeRelease}
                onSelectAllDefaultChange={vi.fn()}
                open
                phase={null}
            />,
        )

        expect(screen.queryByRole('checkbox', { name: 'Include project agent activity' })).toBeNull()

        fireEvent.change(screen.getByLabelText('Release name'), { target: { value: 'v1' } })
        fireEvent.click(screen.getByRole('button', { name: 'Complete release' }))

        await waitFor(() => expect(completeRelease).toHaveBeenCalledWith('v1', []))
    })

    it('restores release branch defaults and supports select-all and clear-all', async () => {
        const completeRelease = vi.fn(async () => undefined)
        const setDefault = vi.fn()
        render(
            <CompleteReleaseDialog
                branchCandidates={[
                    { branchName: 'f-1-card', cardId: 'F-1', cardPath: 'design/F-1.md' },
                    { branchName: 'f-2-card', cardId: 'F-2', cardPath: 'design/F-2.md' },
                ]}
                defaultSelectAll
                onClose={vi.fn()}
                onCompleteRelease={completeRelease}
                onSelectAllDefaultChange={setDefault}
                open
                phase={null}
            />,
        )

        const branchCheckboxes = () => screen.getAllByRole('checkbox')
        expect(branchCheckboxes()).toHaveLength(2)
        expect(branchCheckboxes().every((checkbox) => (checkbox as HTMLInputElement).checked)).toBe(true)
        fireEvent.click(screen.getByRole('button', { name: 'Clear all' }))
        expect(branchCheckboxes().every((checkbox) => !(checkbox as HTMLInputElement).checked)).toBe(true)
        expect(setDefault).toHaveBeenLastCalledWith(false)
        fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
        expect(setDefault).toHaveBeenLastCalledWith(true)
        fireEvent.change(screen.getByLabelText('Release name'), { target: { value: 'v1' } })
        fireEvent.click(screen.getByRole('button', { name: 'Complete release' }))

        await waitFor(() => expect(completeRelease).toHaveBeenCalledWith('v1', ['f-1-card', 'f-2-card']))
    })

    it.each([
        ['preparing', 'Preparing release', 'Preparing release...', 'Preparing...'],
        ['collectingReleaseData', 'Collecting release data', 'Collecting release data...', 'Collecting...'],
        ['committingRelease', 'Committing release', 'Committing release...', 'Committing...'],
        ['pushingRelease', 'Pushing release', 'Pushing release...', 'Pushing...'],
        ['cleaningSelectedBranches', 'Cleaning selected branches', 'Cleaning selected branches...', 'Cleaning up...'],
    ] as const)('shows accessible %s feedback and locks every control and dismissal', (phase, progressLabel, text, actionLabel) => {
        const onClose = vi.fn()
        render(
            <AppThemeProvider>
                <CompleteReleaseDialog
                    branchCandidates={[{ branchName: 'f-1', cardId: 'F-1', cardPath: 'design/F-1.md' }]}
                    defaultSelectAll
                    onClose={onClose}
                    onCompleteRelease={vi.fn().mockResolvedValue(undefined)}
                    onSelectAllDefaultChange={vi.fn()}
                    open
                    phase={phase}
                    suggestedReleaseName="v1"
                />
            </AppThemeProvider>,
        )

        expect(screen.getByLabelText(progressLabel)).toBeInTheDocument()
        expect(screen.getByText(text)).toBeInTheDocument()
        expect(screen.getByRole('textbox', { name: 'Release name' })).toBeDisabled()
        expect(screen.getByRole('checkbox', { name: /F-1/u })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Select all' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Clear all' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
        expect(screen.getByRole('button', { name: actionLabel })).toBeDisabled()

        const dialog = screen.getByRole('dialog', { name: 'Complete release' })
        const backdrop = dialog.closest('.MuiDialog-root')?.querySelector('.MuiBackdrop-root')
        if (!backdrop) throw new Error('Missing complete-release dialog backdrop')
        fireEvent.keyDown(dialog, { key: 'Escape' })
        fireEvent.mouseDown(backdrop)
        fireEvent.click(backdrop)
        expect(onClose).not.toHaveBeenCalled()
    })

    it('restores release controls and keeps input after progress clears', () => {
        const props = {
            branchCandidates: [{ branchName: 'f-1', cardId: 'F-1', cardPath: 'design/F-1.md' }],
            defaultSelectAll: true,
            onClose: vi.fn(),
            onCompleteRelease: vi.fn().mockResolvedValue(undefined),
            onSelectAllDefaultChange: vi.fn(),
            open: true,
            suggestedReleaseName: 'v1',
        }
        const { rerender } = render(<CompleteReleaseDialog {...props} phase="committingRelease" />)

        rerender(<CompleteReleaseDialog {...props} phase={null} />)

        expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
        expect(screen.getByRole('textbox', { name: 'Release name' })).toBeEnabled()
        expect(screen.getByRole('textbox', { name: 'Release name' })).toHaveValue('v1')
        expect(screen.getByRole('checkbox', { name: /F-1/u })).toBeEnabled()
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
        expect(screen.getByRole('button', { name: 'Complete release' })).toBeEnabled()
    })

    it('renders the branch switch dialog without mounting the menu', () => {
        render(
            <BranchSwitchDialog
                branches={BRANCHES}
                isLoading={false}
                onBranchChange={vi.fn()}
                onClose={vi.fn()}
                onSwitchBranch={vi.fn()}
                open
                selectedBranch="main"
            />,
        )

        expect(screen.getByRole('dialog', { name: 'Switch branch' })).toBeInTheDocument()
    })
})
