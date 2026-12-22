import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACTIVE_REBASE_LINKED_WORKTREE_ERROR, DIRTY_LINKED_WORKTREE_ERROR } from '../../../shared/worktree_errors.mjs'
import type { WorktreeRecord } from '../data/data_types'
import { dialogService } from '../services/dialog_service'
import { configService } from '../services/config/config_service'
import { projectPersistenceService } from '../services/project/project_persistence_service'
import { cardWorktreeOperationEventType, worktreeService } from '../services/project/worktree_service'
import { createDeferred } from '../services/test_support/data_service_test_support'
import { AppThemeProvider } from '../theme/theme_provider'
import { WorktreeSelector } from './worktree_selector'
import { cardPopupService } from '../services/card_popup_service'
import { Profiler } from 'react'

const worktrees: WorktreeRecord[] = [
    {
        branch: 'feature', error: null, parkingBranch: 'md2/parking/feature', path: 'C:\\feature',
        status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false }, valid: true,
    },
    {
        branch: 'missing', error: 'Folder missing', parkingBranch: 'md2/parking/missing', path: 'C:\\missing',
        status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false }, valid: false,
    },
]

/** A paused integration session, as desktop reports it through the conflict outcome. */
const conflictSession = {
    branch: 'main',
    conflictedPaths: ['src/one.ts'],
    externalResolverConfigured: false,
    id: 'session-1',
    operation: 'integrate' as const,
    phase: 'squash' as const,
    repositoryRoot: 'C:\\primary',
    worktree: 1,
}

/** The selector reads the worktree list from the service, so tests seed it there. */
function withRecords(records: WorktreeRecord[]) {
    vi.spyOn(worktreeService, 'getRecords').mockReturnValue(records)
}

function renderAssignedWorktree(record: WorktreeRecord) {
    withRecords([record])
    render(
        <AppThemeProvider>
            <WorktreeSelector
                assignment={{ branch: record.branch, worktree: 1 }}
                assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                primaryPath="C:\\primary"
            />
        </AppThemeProvider>,
    )
}

function TrackedWorktreeSelector({ onRender }: { onRender: () => void }) {
    onRender()

    return (
        <WorktreeSelector
            assignment={{ branch: 'feature', worktree: 1 }}
            assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
            primaryPath={null}
        />
    )
}

describe('WorktreeSelector', () => {
    beforeEach(() => configService.init())

    afterEach(() => {
        cleanup()
        configService.clear()
        window.localStorage.clear()
        worktreeService.setSequenceReservations([])
        vi.restoreAllMocks()
    })

    it('keeps the selected branch and status while its display number changes', () => {
        const selected = { ...worktrees[0], branch: 'selected', path: 'C:\\selected', status: { ...worktrees[0].status, dirty: true } };
        const records = vi.spyOn(worktreeService, 'getRecords').mockReturnValue([worktrees[0], selected]);
        const setCardWorktree = vi.spyOn(worktreeService, 'setCardWorktree');
        const assignment = { branch: selected.branch, worktree: 2 };
        render(<AppThemeProvider><WorktreeSelector assignment={assignment} assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }} primaryPath={null} /></AppThemeProvider>);
        expect(screen.getByRole('button', { name: /Worktree 2: C:\\selected.*dirty yes/u })).toBeInTheDocument();
        act(() => {
            records.mockReturnValue([selected]);
            worktreeService.dispatchEvent(new Event('recordsChanged'));
        });
        expect(screen.getByRole('button', { name: /Worktree 1: C:\\selected.*dirty yes/u })).toBeInTheDocument();
        expect(assignment.worktree).toBe(2);
        expect(setCardWorktree).not.toHaveBeenCalled();
    });

    it('renders only selector assigned to changed record', () => {
        const records = vi.spyOn(worktreeService, 'getRecords').mockReturnValue(worktrees)
        const firstRender = vi.fn()
        const secondRender = vi.fn()
        render(<AppThemeProvider>
            <Profiler id="first" onRender={firstRender}>
                <WorktreeSelector assignment={{ branch: 'feature', worktree: 1 }} assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }} primaryPath={null} />
            </Profiler>
            <Profiler id="second" onRender={secondRender}>
                <WorktreeSelector assignment={{ branch: 'missing', worktree: 2 }} assignmentTarget={{ cardInternalId: 'card-2', kind: 'card', path: 'design/F-2.md' }} primaryPath={null} />
            </Profiler>
        </AppThemeProvider>)
        firstRender.mockClear()
        secondRender.mockClear()
        const changedRecord = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }

        act(() => {
            records.mockReturnValue([changedRecord, worktrees[1]])
            worktreeService.dispatchEvent(new CustomEvent('recordChanged', { detail: { branch: 'feature', record: changedRecord } }))
        })

        expect(firstRender).toHaveBeenCalled()
        expect(secondRender).not.toHaveBeenCalled()
    })

    it('renders only selector whose card operation state changed', () => {
        withRecords(worktrees)
        const preparingCards = new Set<string>()
        vi.spyOn(worktreeService, 'isPreparingCard').mockImplementation((cardInternalId) => preparingCards.has(cardInternalId))
        const firstRender = vi.fn()
        const secondRender = vi.fn()
        render(<AppThemeProvider>
            <Profiler id="first" onRender={firstRender}>
                <WorktreeSelector assignment={{ branch: 'feature', worktree: 1 }} assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }} primaryPath={null} />
            </Profiler>
            <Profiler id="second" onRender={secondRender}>
                <WorktreeSelector assignment={{ branch: 'missing', worktree: 2 }} assignmentTarget={{ cardInternalId: 'card-2', kind: 'card', path: 'design/F-2.md' }} primaryPath={null} />
            </Profiler>
        </AppThemeProvider>)
        firstRender.mockClear()
        secondRender.mockClear()

        act(() => {
            preparingCards.add('card-1')
            worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
        })

        expect(firstRender).toHaveBeenCalled()
        expect(secondRender).not.toHaveBeenCalled()
        expect(screen.getByRole('button', { name: 'Worktree operation in progress' })).toBeDisabled()
    })

    it('keeps the button background opaque while an operation is in progress so only the border spins', () => {
        withRecords(worktrees)
        let preparing = false
        vi.spyOn(worktreeService, 'isPreparingCard').mockImplementation((cardInternalId) => cardInternalId === 'card-1' && preparing)
        render(<AppThemeProvider>
            <WorktreeSelector assignment={{ branch: 'feature', worktree: 1 }} assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }} primaryPath={null} />
        </AppThemeProvider>)
        const idleBackground = window.getComputedStyle(screen.getByRole('button', { name: /Worktree 1/u })).backgroundColor

        act(() => {
            preparing = true
            worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
        })

        const busyButton = screen.getByRole('button', { name: 'Worktree operation in progress' })
        expect(busyButton).toBeDisabled()
        expect(idleBackground).not.toBe('transparent')
        expect(busyButton).toHaveStyle({ backgroundColor: idleBackground })
    })

    it('shows assignment progress until successful card publication', async () => {
        const pendingAssignment = createDeferred<void>()
        let preparing = false
        vi.spyOn(worktreeService, 'isPreparingCard').mockImplementation((cardInternalId) => cardInternalId === 'card-1' && preparing)
        vi.spyOn(worktreeService, 'setCardWorktree').mockImplementation(async () => {
            preparing = true
            worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            try {
                await pendingAssignment.promise
            } finally {
                preparing = false
                worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            }
        })
        withRecords(worktrees)
        render(<AppThemeProvider>
            <WorktreeSelector
                assignment={{ worktree: null }}
                assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                primaryPath={'C:\\primary'}
            />
        </AppThemeProvider>)

        fireEvent.click(screen.getByRole('button', { name: /Primary worktree: C:\\primary/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: /1 .* C:\\feature/u }))

        expect(screen.getByRole('button', { name: 'Worktree operation in progress' })).toBeDisabled()
        await act(async () => pendingAssignment.resolve())
        expect(screen.getByRole('button', { name: /Primary worktree: C:\\primary/u })).toBeEnabled()
    })

    it('clears assignment progress after failure is reported', async () => {
        const pendingAssignment = createDeferred<void>()
        const failure = new Error('preparation failed')
        let preparing = false
        vi.spyOn(worktreeService, 'isPreparingCard').mockImplementation((cardInternalId) => cardInternalId === 'card-1' && preparing)
        vi.spyOn(worktreeService, 'setCardWorktree').mockImplementation(async () => {
            preparing = true
            worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            try {
                await pendingAssignment.promise
            } finally {
                preparing = false
                worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            }
        })
        const reportError = vi.spyOn(dialogService, 'error')
        withRecords(worktrees)
        render(<AppThemeProvider>
            <WorktreeSelector
                assignment={{ worktree: null }}
                assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                primaryPath={'C:\\primary'}
            />
        </AppThemeProvider>)

        fireEvent.click(screen.getByRole('button', { name: /Primary worktree: C:\\primary/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: /1 .* C:\\feature/u }))
        expect(screen.getByRole('button', { name: 'Worktree operation in progress' })).toBeDisabled()
        await act(async () => pendingAssignment.reject(failure))

        await vi.waitFor(() => expect(reportError).toHaveBeenCalledWith(failure, { fallbackMessage: 'Could not update worktree assignment' }))
        expect(screen.getByRole('button', { name: /Primary worktree: C:\\primary/u })).toBeEnabled()
    })

    it('updates open assignment menu when record validity changes', () => {
        const records = vi.spyOn(worktreeService, 'getRecords').mockReturnValue([worktrees[0]])
        render(<AppThemeProvider>
            <WorktreeSelector assignment={{ worktree: null }} assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }} primaryPath={null} />
        </AppThemeProvider>)
        fireEvent.click(screen.getByRole('button', { name: 'Primary worktree' }))
        expect(screen.getByRole('menuitem', { name: /1 .* C:\\feature/u })).toBeInTheDocument()

        act(() => {
            records.mockReturnValue([{ ...worktrees[0], error: 'Folder missing', valid: false }])
            worktreeService.dispatchEvent(new CustomEvent('recordChanged', { detail: { branch: 'feature' } }))
        })

        expect(screen.queryByRole('menuitem', { name: /1 .* C:\\feature/u })).not.toBeInTheDocument()
    })

    it('updates assigned selector when primary status becomes dirty', () => {
        withRecords([worktrees[0]])
        const primaryStatus = vi.spyOn(worktreeService, 'getPrimaryStatus').mockReturnValue(null)
        render(<AppThemeProvider>
            <WorktreeSelector assignment={{ branch: 'feature', worktree: 1 }} assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }} primaryPath={null} />
        </AppThemeProvider>)
        expect(screen.getByRole('button', { name: /project changes pending no/u })).toBeInTheDocument()

        act(() => {
            primaryStatus.mockReturnValue({ ...worktrees[0].status, dirty: true })
            worktreeService.dispatchEvent(new Event('primaryStatusChanged'))
        })

        expect(screen.getByRole('button', { name: /project changes pending yes/u })).toBeInTheDocument()
    })

    it('updates only the status button while closed and opens with latest record state', () => {
        const records = vi.spyOn(worktreeService, 'getRecords').mockReturnValue([worktrees[0]])
        const ownerRender = vi.fn()
        render(<AppThemeProvider><TrackedWorktreeSelector onRender={ownerRender} /></AppThemeProvider>)
        ownerRender.mockClear()
        const changedRecord = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }

        act(() => {
            records.mockReturnValue([changedRecord])
            worktreeService.dispatchEvent(new CustomEvent('recordChanged', { detail: { branch: 'feature', record: changedRecord } }))
        })

        expect(ownerRender).not.toHaveBeenCalled()
        expect(screen.queryByRole('menu')).not.toBeInTheDocument()
        const button = screen.getByRole('button', { name: /dirty yes/u })
        fireEvent.click(button)
        expect(screen.getByRole('menuitem', { name: 'Commit' })).not.toHaveAttribute('aria-disabled')
    })

    it('updates action availability when assigned record changes while menu is open', () => {
        const records = vi.spyOn(worktreeService, 'getRecords').mockReturnValue([worktrees[0]])
        render(<AppThemeProvider>
            <WorktreeSelector
                assignment={{ branch: 'feature', worktree: 1 }}
                assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                primaryPath={null}
            />
        </AppThemeProvider>)
        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        expect(screen.getByRole('menuitem', { name: 'Commit' })).toHaveAttribute('aria-disabled', 'true')
        const changedRecord = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }

        act(() => {
            records.mockReturnValue([changedRecord])
            worktreeService.dispatchEvent(new CustomEvent('recordChanged', { detail: { branch: 'feature', record: changedRecord } }))
        })

        expect(screen.getByRole('menuitem', { name: 'Commit' })).not.toHaveAttribute('aria-disabled')
    })

    it('blocks lifecycle controls for a missing branch while offering explicit reselection', () => {
        withRecords([worktrees[0]]);
        const setCardWorktree = vi.spyOn(worktreeService, 'setCardWorktree').mockResolvedValue();
        render(<AppThemeProvider><WorktreeSelector assignment={{ branch: 'removed', worktree: 1 }} assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }} primaryPath={null} /></AppThemeProvider>);
        fireEvent.click(screen.getByRole('button', { name: /branch "removed" is unavailable/u }));
        expect(screen.queryByRole('menuitem', { name: 'Commit' })).not.toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: 'Integrate into project' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('menuitem', { name: /1 — C:\\feature/u }));
        expect(setCardWorktree).toHaveBeenCalledWith('design/F-1.md', 'feature');
    });

    it('displays a dirty linked-worktree assignment error without reporting it', async () => {
        const error = new Error('Linked worktree has uncommitted changes: C:\\feature') as Error & { code?: string }
        error.code = DIRTY_LINKED_WORKTREE_ERROR
        vi.spyOn(worktreeService, 'setCardWorktree').mockRejectedValue(error)
        const displayError = vi.spyOn(dialogService, 'displayError')
        const reportError = vi.spyOn(dialogService, 'error')
        withRecords(worktrees)
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ worktree: null }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath={'C:\\primary'}
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: 'Primary worktree: C:\\primary' }))
        fireEvent.click(screen.getByRole('menuitem', { name: /1 .* C:\\feature/u }))

        await vi.waitFor(() => expect(displayError).toHaveBeenCalledWith(error.message))
        expect(reportError).not.toHaveBeenCalled()
    })

    it('displays an active-rebase assignment error without reporting it', async () => {
        const error = new Error('Linked worktree is currently being rebased: C:\\feature. Finish or abort the rebase, then retry.') as Error & { code?: string }
        error.code = ACTIVE_REBASE_LINKED_WORKTREE_ERROR
        vi.spyOn(worktreeService, 'setCardWorktree').mockRejectedValue(error)
        const displayError = vi.spyOn(dialogService, 'displayError')
        const reportError = vi.spyOn(dialogService, 'error')
        withRecords(worktrees)
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ worktree: null }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath={'C:\\primary'}
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: 'Primary worktree: C:\\primary' }))
        fireEvent.click(screen.getByRole('menuitem', { name: /1 .* C:\\feature/u }))

        await vi.waitFor(() => expect(displayError).toHaveBeenCalledWith(error.message))
        expect(reportError).not.toHaveBeenCalled()
    })

    it('reports a genuinely detached worktree assignment error', async () => {
        const error = new Error('Linked worktree has detached HEAD: C:\\feature')
        vi.spyOn(worktreeService, 'setCardWorktree').mockRejectedValue(error)
        const displayError = vi.spyOn(dialogService, 'displayError')
        const reportError = vi.spyOn(dialogService, 'error')
        withRecords(worktrees)
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ worktree: null }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath={'C:\\primary'}
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: 'Primary worktree: C:\\primary' }))
        fireEvent.click(screen.getByRole('menuitem', { name: /1 .* C:\\feature/u }))

        await vi.waitFor(() => expect(reportError).toHaveBeenCalledWith(error,
            { fallbackMessage: 'Could not update worktree assignment' }))
        expect(displayError).not.toHaveBeenCalled()
    })

    it('reports an unexpected worktree assignment error', async () => {
        const error = new Error('preparation failed')
        vi.spyOn(worktreeService, 'setCardWorktree').mockRejectedValue(error)
        const displayError = vi.spyOn(dialogService, 'displayError')
        const reportError = vi.spyOn(dialogService, 'error')
        withRecords(worktrees)
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ worktree: null }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath={'C:\\primary'}
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: 'Primary worktree: C:\\primary' }))
        fireEvent.click(screen.getByRole('menuitem', { name: /1 .* C:\\feature/u }))

        await vi.waitFor(() => expect(reportError).toHaveBeenCalledWith(error,
            { fallbackMessage: 'Could not update worktree assignment' }))
        expect(displayError).not.toHaveBeenCalled()
    })

    it('lists Primary and valid linked worktrees while retaining the current invalid assignment', () => {
        withRecords(worktrees)
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ branch: 'missing', worktree: 2, worktreeError: null, worktreeValue: '2' }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath={'C:\\primary'}
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: /C:\\missing: Folder missing/u }))

        expect(screen.getByRole('menuitem', { name: /Primary — C:\\primary/u })).toBeInTheDocument()
        expect(screen.getByRole('menuitem', { name: /1 — C:\\feature/u })).toBeInTheDocument()
        expect(screen.queryByRole('menuitem', { name: /^2 — C:\\missing$/u })).not.toBeInTheDocument()
        expect(screen.getByRole('menuitem', { name: /2 — .*C:\\missing: Folder missing/u })).toBeInTheDocument()
    })

    it('cannot open while a run is active', () => {
        withRecords(worktrees)
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ worktree: null }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    disabled
                    primaryPath={null}
                />
            </AppThemeProvider>,
        )

        const button = screen.getByRole('button', { name: 'Primary worktree' })
        expect(button).toBeDisabled()
        fireEvent.click(button)
        expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    })

    it('disables a worktree reserved by another active card', () => {
        withRecords(worktrees)
        vi.spyOn(worktreeService, 'isWorktreeAvailableForCard').mockReturnValue(false)
        const setCardWorktree = vi.spyOn(worktreeService, 'setCardWorktree')
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ worktree: null }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath={null}
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: 'Primary worktree' }))
        const reservedWorktree = screen.getByRole('menuitem', { name: '1 — C:\\feature' })
        expect(reservedWorktree).toHaveAttribute('aria-disabled', 'true')
        fireEvent.click(reservedWorktree)
        expect(setCardWorktree).not.toHaveBeenCalled()
    })

    it('disables a worktree reserved by a sequence', () => {
        withRecords(worktrees)
        worktreeService.setSequenceReservations([{ checkoutPath: null, worktreeBranch: 'feature' }])
        const setCardWorktree = vi.spyOn(worktreeService, 'setCardWorktree')
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ worktree: null }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath={null}
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: 'Primary worktree' }))
        const reservedWorktree = screen.getByRole('menuitem', { name: '1 — C:\\feature' })
        expect(reservedWorktree).toHaveAttribute('aria-disabled', 'true')
        fireEvent.click(reservedWorktree)
        expect(setCardWorktree).not.toHaveBeenCalled()
    })

    it('shows lifecycle actions instead of worktree choices for an assigned card', () => {
        withRecords(worktrees)
        const refresh = vi.spyOn(worktreeService, 'refresh').mockResolvedValue(undefined)
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ branch: worktrees[0].branch, worktree: 1 }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath="C:\\primary"
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))

        expect(refresh).not.toHaveBeenCalled()

        expect(screen.getByRole('menuitem', { name: /Primary — C:.*primary/u })).toBeInTheDocument()
        expect(screen.getByRole('menuitem', { name: 'Commit' })).toHaveAttribute('aria-disabled', 'true')
        expect(screen.getByRole('menuitem', { name: 'Update worktree' })).toHaveAttribute('aria-disabled', 'true')
        expect(screen.getByRole('menuitem', { name: 'View diff' })).toHaveAttribute('aria-disabled', 'true')
        expect(screen.getByRole('menuitem', { name: 'Integrate into project' })).toHaveAttribute('aria-disabled', 'true')
        expect(screen.queryByRole('menuitem', { name: /1 — C:\\feature/u })).not.toBeInTheDocument()
    })

    it('ignores upstream state when deciding project-worktree actions', () => {
        const synchronizedWorktree = {
            ...worktrees[0],
            status: { ...worktrees[0].status, hasUpstream: true },
        }
        renderAssignedWorktree(synchronizedWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))

        expect(screen.getByRole('menuitem', { name: 'Commit' })).toHaveAttribute('aria-disabled', 'true')
        expect(screen.getByRole('menuitem', { name: 'Update worktree' })).toHaveAttribute('aria-disabled', 'true')
        expect(screen.getByRole('menuitem', { name: 'Integrate into project' })).toHaveAttribute('aria-disabled', 'true')
    })

    it('integrates a clean worktree when it is ahead of the project branch', async () => {
        const aheadWorktree = {
            ...worktrees[0],
            status: { ...worktrees[0].status, ahead: 1, baseAhead: 1, hasUpstream: true },
        }
        const commitCardWorktree = vi.spyOn(worktreeService, 'commitCardWorktree').mockResolvedValue(undefined)
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree').mockResolvedValue({ status: 'completed' })
        renderAssignedWorktree(aheadWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))

        expect(screen.getByRole('menuitem', { name: 'View diff' })).not.toHaveAttribute('aria-disabled', 'true')
        fireEvent.click(screen.getByRole('menuitem', { name: 'Integrate into project' }))
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
        expect(screen.getByRole('checkbox', { name: 'Delete branch' })).not.toBeChecked()
        fireEvent.click(screen.getByRole('button', { name: 'Integrate' }))

        await vi.waitFor(() => expect(integrateCardWorktree).toHaveBeenCalledWith('design/F-1.md', false))
        expect(commitCardWorktree).not.toHaveBeenCalled()
        await vi.waitFor(() => {
            expect(screen.queryByRole('dialog', { name: 'Integrate into project' })).not.toBeInTheDocument()
        })
    })

    it('shows immediate integration feedback and keeps the dialog open until a clean integration succeeds', async () => {
        const pendingIntegration = createDeferred<{ status: 'completed' }>()
        let phase: 'integrating' | null = null
        vi.spyOn(worktreeService, 'isPreparingCard').mockImplementation((cardInternalId) => cardInternalId === 'card-1' && phase !== null)
        vi.spyOn(worktreeService, 'getCardOperationPhase').mockImplementation((cardInternalId) => cardInternalId === 'card-1' ? phase : null)
        vi.spyOn(worktreeService, 'integrateCardWorktree').mockImplementation(async () => {
            phase = 'integrating'
            worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            try {
                return await pendingIntegration.promise
            } finally {
                phase = null
                worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            }
        })
        const aheadWorktree = { ...worktrees[0], status: { ...worktrees[0].status, baseAhead: 1 } }
        renderAssignedWorktree(aheadWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Integrate into project' }))
        fireEvent.click(screen.getByRole('button', { name: 'Integrate' }))

        expect(screen.getByLabelText('Integrating worktree into project')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Integrating...' })).toBeDisabled()
        expect(screen.getByRole('dialog', { name: 'Integrate into project' })).toBeInTheDocument()

        await act(async () => pendingIntegration.resolve({ status: 'completed' }))
        expect(screen.queryByRole('dialog', { name: 'Integrate into project' })).not.toBeInTheDocument()
    })

    it('opens current diff from same availability condition as integration', () => {
        const aheadWorktree = { ...worktrees[0], status: { ...worktrees[0].status, baseAhead: 1 } }
        const openWorktreeDiff = vi.spyOn(cardPopupService, 'openWorktreeDiff')
        renderAssignedWorktree(aheadWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'View diff' }))

        expect(openWorktreeDiff).toHaveBeenCalledWith('card-1', expect.any(HTMLElement))
    })

    it('commits and integrates a dirty worktree from one dialog', async () => {
        const dirtyWorktree = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        const commitCardWorktree = vi.spyOn(worktreeService, 'commitCardWorktree').mockResolvedValue(undefined)
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree').mockResolvedValue({ status: 'completed' })
        renderAssignedWorktree(dirtyWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Integrate into project' }))

        expect(screen.getByRole('dialog', { name: 'Integrate into project' })).toBeInTheDocument()
        expect(screen.getByRole('textbox')).toHaveValue('F-1: Card')
        expect(screen.getByRole('checkbox', { name: 'Delete branch' })).not.toBeChecked()
        expect(screen.queryByRole('dialog', { name: 'Commit and integrate worktree' })).not.toBeInTheDocument()

        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Integrate card changes' } })
        fireEvent.click(screen.getByRole('checkbox', { name: 'Delete branch' }))
        fireEvent.click(screen.getByRole('button', { name: 'Integrate' }))

        await vi.waitFor(() => expect(integrateCardWorktree).toHaveBeenCalledWith('design/F-1.md', true))
        expect(commitCardWorktree).toHaveBeenCalledWith('design/F-1.md', 'Integrate card changes')
        expect(commitCardWorktree.mock.invocationCallOrder[0]).toBeLessThan(integrateCardWorktree.mock.invocationCallOrder[0])
        await vi.waitFor(() => {
            expect(screen.queryByRole('dialog', { name: 'Integrate into project' })).not.toBeInTheDocument()
        })
    })

    it('changes dirty integration feedback from commit through save and integration', async () => {
        const pendingCommit = createDeferred<void>()
        const pendingSave = createDeferred<void>()
        const pendingIntegration = createDeferred<{ status: 'completed' }>()
        let phase: 'committing' | 'savingProjectChanges' | 'integrating' | null = null
        vi.spyOn(worktreeService, 'isPreparingCard').mockImplementation((cardInternalId) => cardInternalId === 'card-1' && phase !== null)
        vi.spyOn(worktreeService, 'getCardOperationPhase').mockImplementation((cardInternalId) => cardInternalId === 'card-1' ? phase : null)
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        vi.spyOn(worktreeService, 'commitCardWorktree').mockImplementation(async () => {
            phase = 'committing'
            worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            try {
                await pendingCommit.promise
            } finally {
                phase = null
                worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            }
        })
        vi.spyOn(worktreeService, 'integrateCardWorktree').mockImplementation(async () => {
            phase = 'savingProjectChanges'
            worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            await pendingSave.promise
            phase = 'integrating'
            worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            try {
                return await pendingIntegration.promise
            } finally {
                phase = null
                worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            }
        })
        const dirtyWorktree = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }
        renderAssignedWorktree(dirtyWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Integrate into project' }))
        fireEvent.click(screen.getByRole('button', { name: 'Integrate' }))
        expect(screen.getByLabelText('Committing worktree changes')).toBeInTheDocument()

        await act(async () => pendingCommit.resolve())
        expect(screen.getByLabelText('Saving pending project edits')).toBeInTheDocument()

        await act(async () => pendingSave.resolve())
        expect(screen.getByLabelText('Integrating worktree into project')).toBeInTheDocument()

        await act(async () => pendingIntegration.resolve({ status: 'completed' }))
        expect(screen.queryByRole('dialog', { name: 'Integrate into project' })).not.toBeInTheDocument()
    })

    it('disables dirty integration for a blank commit message', () => {
        const dirtyWorktree = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        const commitCardWorktree = vi.spyOn(worktreeService, 'commitCardWorktree').mockResolvedValue(undefined)
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree').mockResolvedValue({ status: 'completed' })
        renderAssignedWorktree(dirtyWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Integrate into project' }))
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } })

        const integrateButton = screen.getByRole('button', { name: 'Integrate' })
        expect(integrateButton).toBeDisabled()
        fireEvent.click(integrateButton)
        expect(commitCardWorktree).not.toHaveBeenCalled()
        expect(integrateCardWorktree).not.toHaveBeenCalled()
    })

    it('cancels dirty integration without changing the worktree', async () => {
        const dirtyWorktree = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        const commitCardWorktree = vi.spyOn(worktreeService, 'commitCardWorktree').mockResolvedValue(undefined)
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree').mockResolvedValue({ status: 'completed' })
        renderAssignedWorktree(dirtyWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Integrate into project' }))
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

        await vi.waitFor(() => {
            expect(screen.queryByRole('dialog', { name: 'Integrate into project' })).not.toBeInTheDocument()
        })
        expect(commitCardWorktree).not.toHaveBeenCalled()
        expect(integrateCardWorktree).not.toHaveBeenCalled()
    })

    it('updates a clean worktree when it is behind the project branch', async () => {
        const behindWorktree = {
            ...worktrees[0],
            status: { ...worktrees[0].status, baseBehind: 1 },
        }
        const updateCardWorktree = vi.spyOn(worktreeService, 'updateCardWorktree').mockResolvedValue({ status: 'completed' })
        renderAssignedWorktree(behindWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Update worktree' }))

        await vi.waitFor(() => expect(updateCardWorktree).toHaveBeenCalledWith('design/F-1.md'))
    })

    it('shows update progress through backend completion', async () => {
        const pendingUpdate = createDeferred<{ status: 'completed' }>()
        let preparing = false
        vi.spyOn(worktreeService, 'isPreparingCard').mockImplementation((cardInternalId) => cardInternalId === 'card-1' && preparing)
        vi.spyOn(worktreeService, 'updateCardWorktree').mockImplementation(async () => {
            preparing = true
            worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            try {
                return await pendingUpdate.promise
            } finally {
                preparing = false
                worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            }
        })
        const behindWorktree = { ...worktrees[0], status: { ...worktrees[0].status, baseBehind: 1 } }
        renderAssignedWorktree(behindWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Update worktree' }))

        expect(screen.getByRole('button', { name: 'Worktree operation in progress' })).toBeDisabled()
        await act(async () => pendingUpdate.resolve({ status: 'completed' }))
        expect(screen.getByRole('button', { name: /Worktree 1/u })).toBeEnabled()
    })

    it('uses pending project saves for both incoming indicator and update availability', () => {
        vi.spyOn(projectPersistenceService, 'getSnapshot').mockReturnValue({hasPendingPush: false, hasPendingSave: true, localSaveState: 'dirty'})
        renderAssignedWorktree(worktrees[0])

        const button = screen.getByRole('button', { name: /project changes pending yes/u })
        fireEvent.click(button)

        expect(screen.getByRole('menuitem', { name: 'Update worktree' })).not.toHaveAttribute('aria-disabled')
    })

    it('uses uncommitted primary files for both incoming indicator and update availability', () => {
        vi.spyOn(worktreeService, 'getPrimaryStatus').mockReturnValue({ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: true, hasUpstream: true})
        renderAssignedWorktree(worktrees[0])

        const button = screen.getByRole('button', { name: /project changes pending yes/u })
        fireEvent.click(button)

        expect(screen.getByRole('menuitem', { name: 'Update worktree' })).not.toHaveAttribute('aria-disabled')
    })

    it('asks how to resolve dirty changes before returning to Primary', async () => {
        const dirtyWorktrees = [{
            ...worktrees[0],
            status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: true, hasUpstream: false },
        }]
        withRecords(dirtyWorktrees)
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ branch: worktrees[0].branch, worktree: 1 }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath="C:\\primary"
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: /Primary/u }))

        expect(await screen.findByRole('dialog', { name: 'Worktree has uncommitted changes' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Drop changes' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Commit & integrate' })).toBeInTheDocument()
    })

    it('commits, integrates, and unassigns dirty worktree changes in order', async () => {
        const dirtyWorktree = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        const commitCardWorktree = vi.spyOn(worktreeService, 'commitCardWorktree').mockResolvedValue(undefined)
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree').mockResolvedValue({ status: 'completed' })
        const setCardWorktree = vi.spyOn(worktreeService, 'setCardWorktree').mockResolvedValue(undefined)
        renderAssignedWorktree(dirtyWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: /Primary/u }))
        fireEvent.click(await screen.findByRole('button', { name: 'Commit & integrate' }))

        await vi.waitFor(() => expect(setCardWorktree).toHaveBeenCalledWith('design/F-1.md', null))
        expect(commitCardWorktree.mock.invocationCallOrder[0]).toBeLessThan(integrateCardWorktree.mock.invocationCallOrder[0])
        expect(integrateCardWorktree).toHaveBeenCalledWith('design/F-1.md', false)
        expect(integrateCardWorktree.mock.invocationCallOrder[0]).toBeLessThan(setCardWorktree.mock.invocationCallOrder[0])
    })

    it('leaves the merge conflict popup alone when returning a clean worktree to Primary conflicts', async () => {
        const aheadWorktree = { ...worktrees[0], status: { ...worktrees[0].status, baseAhead: 1 } }
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree')
            .mockResolvedValue({ session: conflictSession, status: 'conflict' })
        const setCardWorktree = vi.spyOn(worktreeService, 'setCardWorktree').mockResolvedValue(undefined)
        const reportError = vi.spyOn(dialogService, 'error')
        renderAssignedWorktree(aheadWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: /Primary/u }))

        await vi.waitFor(() => expect(integrateCardWorktree).toHaveBeenCalledWith('design/F-1.md', false))
        expect(setCardWorktree).not.toHaveBeenCalled()
        expect(reportError).not.toHaveBeenCalled()
    })

    it('keeps the assignment without an error when returning to Primary is cancelled in the change review', async () => {
        const aheadWorktree = { ...worktrees[0], status: { ...worktrees[0].status, baseAhead: 1 } }
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree').mockResolvedValue({ status: 'cancelled' })
        const setCardWorktree = vi.spyOn(worktreeService, 'setCardWorktree').mockResolvedValue(undefined)
        const reportError = vi.spyOn(dialogService, 'error')
        renderAssignedWorktree(aheadWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: /Primary/u }))

        await vi.waitFor(() => expect(integrateCardWorktree).toHaveBeenCalledWith('design/F-1.md', false))
        expect(setCardWorktree).not.toHaveBeenCalled()
        expect(reportError).not.toHaveBeenCalled()
    })

    it.each(['cancelled', 'noChanges'] as const)('closes the unassign dialog without unassigning when integration returns %s', async (status) => {
        const dirtyWorktree = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        vi.spyOn(worktreeService, 'commitCardWorktree').mockResolvedValue(undefined)
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree').mockResolvedValue({ status })
        const setCardWorktree = vi.spyOn(worktreeService, 'setCardWorktree').mockResolvedValue(undefined)
        const reportError = vi.spyOn(dialogService, 'error')
        renderAssignedWorktree(dirtyWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: /Primary/u }))
        fireEvent.click(await screen.findByRole('button', { name: 'Commit & integrate' }))

        await vi.waitFor(() => expect(integrateCardWorktree).toHaveBeenCalledWith('design/F-1.md', false))
        await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Commit & integrate' })).not.toBeInTheDocument())
        expect(setCardWorktree).not.toHaveBeenCalled()
        expect(reportError).not.toHaveBeenCalled()
    })

    it('unassigns after a completed integration when returning a clean worktree to Primary', async () => {
        const aheadWorktree = { ...worktrees[0], status: { ...worktrees[0].status, baseAhead: 1 } }
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree').mockResolvedValue({ status: 'completed' })
        const setCardWorktree = vi.spyOn(worktreeService, 'setCardWorktree').mockResolvedValue(undefined)
        const reportError = vi.spyOn(dialogService, 'error')
        renderAssignedWorktree(aheadWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: /Primary/u }))

        await vi.waitFor(() => expect(setCardWorktree).toHaveBeenCalledWith('design/F-1.md', null))
        expect(integrateCardWorktree.mock.invocationCallOrder[0]).toBeLessThan(setCardWorktree.mock.invocationCallOrder[0])
        expect(reportError).not.toHaveBeenCalled()
    })

    it('closes the unassign dialog without an error when commit and integrate conflicts', async () => {
        const dirtyWorktree = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        vi.spyOn(worktreeService, 'commitCardWorktree').mockResolvedValue(undefined)
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree')
            .mockResolvedValue({ session: conflictSession, status: 'conflict' })
        const setCardWorktree = vi.spyOn(worktreeService, 'setCardWorktree').mockResolvedValue(undefined)
        const reportError = vi.spyOn(dialogService, 'error')
        renderAssignedWorktree(dirtyWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: /Primary/u }))
        fireEvent.click(await screen.findByRole('button', { name: 'Commit & integrate' }))

        await vi.waitFor(() => expect(integrateCardWorktree).toHaveBeenCalledWith('design/F-1.md', false))
        await vi.waitFor(() => {
            expect(screen.queryByRole('dialog', { name: 'Worktree has uncommitted changes' })).not.toBeInTheDocument()
        })
        expect(setCardWorktree).not.toHaveBeenCalled()
        expect(reportError).not.toHaveBeenCalled()
    })

    it('opens the dirty dialog when backend revalidation rejects parking', async () => {
        const dirtyWorktree = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }
        vi.spyOn(worktreeService, 'setCardWorktree').mockRejectedValue(new Error('Linked worktree has uncommitted changes'))
        withRecords([dirtyWorktree])
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ branch: worktrees[0].branch, worktree: 1 }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath="C:\\primary"
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: /Primary/u }))

        expect(await screen.findByRole('dialog', { name: 'Worktree has uncommitted changes' })).toBeInTheDocument()
    })

    it('offers an update for a worktree trailing the project branch without an upstream', async () => {
        const trailingWorktrees = [{
            ...worktrees[0],
            status: { ahead: 0, baseAhead: 0, baseBehind: 2, behind: 0, dirty: false, hasUpstream: false },
        }]
        withRecords(trailingWorktrees)
        vi.spyOn(worktreeService, 'getProjectBranch').mockReturnValue('main')
        const updateCardWorktree = vi.spyOn(worktreeService, 'updateCardWorktree').mockResolvedValue({ status: 'completed' })
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ branch: worktrees[0].branch, worktree: 1 }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath="C:\\primary"
                />
            </AppThemeProvider>,
        )

        const button = screen.getByRole('button', { name: /Worktree 1/u })
        expect(button).toHaveAccessibleName(/behind main 2/u)
        expect(button).toHaveStyle({ color: 'rgb(249, 168, 37)' })

        fireEvent.click(button)
        fireEvent.click(screen.getByRole('menuitem', { name: 'Update worktree' }))

        await vi.waitFor(() => expect(updateCardWorktree).toHaveBeenCalledWith('design/F-1.md'))
    })

    it('disables update when the worktree is already up to date with the project branch', () => {
        withRecords([worktrees[0]])
        vi.spyOn(worktreeService, 'getProjectBranch').mockReturnValue('main')
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ branch: worktrees[0].branch, worktree: 1 }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath="C:\\primary"
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))

        expect(screen.getByRole('menuitem', { name: 'Update worktree' })).toHaveAttribute('aria-disabled', 'true')
    })

    it('opens the commit dialog with the default card message', () => {
        const dirtyWorktrees = [{
            ...worktrees[0],
            status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: true, hasUpstream: false },
        }]
        withRecords(dirtyWorktrees)
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        const commitCardWorktree = vi.spyOn(worktreeService, 'commitCardWorktree').mockResolvedValue(undefined)
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ branch: worktrees[0].branch, worktree: 1 }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath="C:\\primary"
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Commit' }))
        expect(screen.getByRole('dialog', { name: 'Commit worktree' })).toBeInTheDocument()
        expect(screen.getByRole('textbox')).toHaveValue('F-1: Card')

        fireEvent.click(screen.getByRole('button', { name: 'Commit' }))
        expect(commitCardWorktree).toHaveBeenCalledWith('design/F-1.md', 'F-1: Card')
    })

    it('reports commit errors through dialogService and leaves the commit dialog open', async () => {
        const dirtyWorktree = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }
        const error = new Error('commit failed')
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        vi.spyOn(worktreeService, 'commitCardWorktree').mockRejectedValue(error)
        const reportError = vi.spyOn(dialogService, 'error')
        renderAssignedWorktree(dirtyWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Commit' }))
        fireEvent.click(screen.getByRole('button', { name: 'Commit' }))

        await vi.waitFor(() => expect(reportError).toHaveBeenCalledWith(error, {fallbackMessage: 'Could not commit worktree changes'}))
        expect(screen.getByRole('dialog', { name: 'Commit worktree' })).toBeInTheDocument()
    })

    it('stops dirty integration and leaves its dialog open when the commit fails', async () => {
        const dirtyWorktree = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }
        const error = new Error('commit failed')
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        vi.spyOn(worktreeService, 'commitCardWorktree').mockRejectedValue(error)
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree').mockResolvedValue({ status: 'completed' })
        const reportError = vi.spyOn(dialogService, 'error')
        renderAssignedWorktree(dirtyWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Integrate into project' }))
        fireEvent.click(screen.getByRole('button', { name: 'Integrate' }))

        await vi.waitFor(() => expect(reportError).toHaveBeenCalledWith(error, {fallbackMessage: 'Could not commit worktree changes'}))
        expect(integrateCardWorktree).not.toHaveBeenCalled()
        expect(screen.getByRole('dialog', { name: 'Integrate into project' })).toBeInTheDocument()
    })

    it('leaves the unified dialog open and reports an integration error after the commit succeeds', async () => {
        const dirtyWorktree = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }
        const error = new Error('integration failed')
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        const commitCardWorktree = vi.spyOn(worktreeService, 'commitCardWorktree').mockResolvedValue(undefined)
        vi.spyOn(worktreeService, 'integrateCardWorktree').mockRejectedValue(error)
        const reportError = vi.spyOn(dialogService, 'error')
        renderAssignedWorktree(dirtyWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Integrate into project' }))
        fireEvent.click(screen.getByRole('button', { name: 'Integrate' }))

        await vi.waitFor(() => expect(reportError).toHaveBeenCalledWith(error, {fallbackMessage: 'Changes were committed, but the worktree could not be integrated into the project'}))
        expect(commitCardWorktree).toHaveBeenCalledWith('design/F-1.md', 'F-1: Card')
        expect(screen.getByRole('dialog', { name: 'Integrate into project' })).toBeInTheDocument()
        expect(screen.queryByRole('dialog', { name: 'Commit and integrate worktree' })).not.toBeInTheDocument()
    })

    it('restores controls after integration failure and retries without recommitting the clean worktree', async () => {
        const firstIntegration = createDeferred<{ status: 'completed' }>()
        const dirtyWorktree = { ...worktrees[0], status: { ...worktrees[0].status, dirty: true } }
        let currentRecord = dirtyWorktree
        let phase: 'committing' | 'integrating' | null = null
        vi.spyOn(worktreeService, 'getRecords').mockImplementation(() => [currentRecord])
        vi.spyOn(worktreeService, 'isPreparingCard').mockImplementation((cardInternalId) => cardInternalId === 'card-1' && phase !== null)
        vi.spyOn(worktreeService, 'getCardOperationPhase').mockImplementation((cardInternalId) => cardInternalId === 'card-1' ? phase : null)
        vi.spyOn(worktreeService, 'getCardCommitMessage').mockReturnValue('F-1: Card')
        const commitCardWorktree = vi.spyOn(worktreeService, 'commitCardWorktree').mockImplementation(async () => {
            phase = 'committing'
            worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            currentRecord = { ...currentRecord, status: { ...currentRecord.status, dirty: false } }
            worktreeService.dispatchEvent(new CustomEvent('recordChanged', { detail: { branch: 'feature', record: currentRecord } }))
            phase = null
            worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
        })
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree').mockImplementation(async () => {
            phase = 'integrating'
            worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            try {
                if (integrateCardWorktree.mock.calls.length === 1) return await firstIntegration.promise

                return { status: 'completed' }
            } finally {
                phase = null
                worktreeService.dispatchEvent(new Event(cardWorktreeOperationEventType('card-1')))
            }
        })
        const reportError = vi.spyOn(dialogService, 'error')
        render(
            <AppThemeProvider>
                <WorktreeSelector
                    assignment={{ branch: currentRecord.branch, worktree: 1 }}
                    assignmentTarget={{ cardInternalId: 'card-1', kind: 'card', path: 'design/F-1.md' }}
                    primaryPath="C:\\primary"
                />
            </AppThemeProvider>,
        )

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Integrate into project' }))
        fireEvent.click(screen.getByRole('button', { name: 'Integrate' }))
        await vi.waitFor(() => expect(integrateCardWorktree).toHaveBeenCalledOnce())

        const failure = new Error('integration failed')
        firstIntegration.reject(failure)
        await vi.waitFor(() => expect(reportError).toHaveBeenCalledWith(failure, {fallbackMessage: 'Changes were committed, but the worktree could not be integrated into the project'}))
        expect(screen.getByRole('dialog', { name: 'Integrate into project' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Integrate' })).toBeEnabled()

        fireEvent.click(screen.getByRole('button', { name: 'Integrate' }))
        await vi.waitFor(() => expect(integrateCardWorktree).toHaveBeenCalledTimes(2))
        expect(commitCardWorktree).toHaveBeenCalledOnce()
        await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Integrate into project' })).not.toBeInTheDocument())
    })

    it('reports update errors through dialogService', async () => {
        const behindWorktree = {
            ...worktrees[0],
            status: { ...worktrees[0].status, baseBehind: 1 },
        }
        const error = new Error('update failed')
        vi.spyOn(worktreeService, 'updateCardWorktree').mockRejectedValue(error)
        const reportError = vi.spyOn(dialogService, 'error')
        renderAssignedWorktree(behindWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Update worktree' }))

        await vi.waitFor(() => expect(reportError).toHaveBeenCalledWith(error, {fallbackMessage: 'Could not update worktree from the project branch'}))
    })

    it('reports integration errors through dialogService', async () => {
        const trailingWorktree = {
            ...worktrees[0],
            status: { ...worktrees[0].status, baseAhead: 1 },
        }
        const error = new Error('integration failed')
        vi.spyOn(worktreeService, 'getProjectBranch').mockReturnValue('main')
        vi.spyOn(worktreeService, 'integrateCardWorktree').mockRejectedValue(error)
        const reportError = vi.spyOn(dialogService, 'error')
        renderAssignedWorktree(trailingWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Integrate into project' }))
        fireEvent.click(screen.getByRole('button', { name: 'Integrate' }))

        await vi.waitFor(() => expect(reportError).toHaveBeenCalledWith(error, {fallbackMessage: 'Could not integrate worktree into project'}))
        expect(screen.getByRole('dialog', { name: 'Integrate into project' })).toBeInTheDocument()
    })

    it('restores and applies the persisted delete-branch integration choice', async () => {
        configService.connectProjectConfigPersistence({
            saveProjectConfig: vi.fn(async () => undefined),
            saveProjectFolderGitInclusion: vi.fn(),
        })
        configService.loadProjectConfig({ deleteBranchAfterIntegration: true })
        const aheadWorktree = { ...worktrees[0], status: { ...worktrees[0].status, baseAhead: 1 } }
        const integrateCardWorktree = vi.spyOn(worktreeService, 'integrateCardWorktree').mockResolvedValue({ status: 'completed' })
        renderAssignedWorktree(aheadWorktree)

        fireEvent.click(screen.getByRole('button', { name: /Worktree 1/u }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Integrate into project' }))

        expect(screen.getByRole('checkbox', { name: 'Delete branch' })).toBeChecked()
        fireEvent.click(screen.getByRole('checkbox', { name: 'Delete branch' }))
        await vi.waitFor(() => expect(configService.get('project.deleteBranchAfterIntegration')).toBe(false))
        fireEvent.click(screen.getByRole('checkbox', { name: 'Delete branch' }))
        await vi.waitFor(() => expect(configService.get('project.deleteBranchAfterIntegration')).toBe(true))
        fireEvent.click(screen.getByRole('button', { name: 'Integrate' }))
        await vi.waitFor(() => expect(integrateCardWorktree).toHaveBeenCalledWith('design/F-1.md', true))
    })
})
