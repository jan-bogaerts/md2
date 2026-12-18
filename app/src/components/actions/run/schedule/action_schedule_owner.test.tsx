import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ActionDefinition } from '../../../../data/action_types'
import { ActionPromptDraft } from '../../../../services/actions/action_prompt_draft_service'
import { dataService } from '../../../../services/data/data_service'
import { dialogService } from '../../../../services/dialog_service'
import { useClaudeRateLimits } from '../../../hooks/use_claude_rate_limits'
import { useCodexRateLimits } from '../../../hooks/use_codex_rate_limits'
import { useProjectConfig } from '../../../hooks/use_project_config'
import { defaultScheduleAction } from '../popup/action_popup_defaults'
import { ActionScheduleOwner } from './action_schedule_owner'
import { ActionScheduleStore } from './action_schedule_store'

vi.mock('../../../hooks/use_claude_rate_limits', () => ({ useClaudeRateLimits: vi.fn() }))
vi.mock('../../../hooks/use_codex_rate_limits', () => ({ useCodexRateLimits: vi.fn() }))
vi.mock('../../../hooks/use_project_config', () => ({ useProjectConfig: vi.fn() }))
vi.mock('../popup/action_popup_defaults', () => ({ defaultScheduleAction: vi.fn() }))

const action = { id: 'implement', label: 'Implement', type: 'agent' } as ActionDefinition;
const context = { cardInternalId: 'card-1', kind: 'card' as const }

function configureSources() {
    vi.mocked(useClaudeRateLimits).mockReturnValue({ receivedAt: null, snapshot: null, stale: false })
    vi.mocked(useCodexRateLimits).mockReturnValue({
        receivedAt: null,
        redemption: { activeCreditId: null, outcome: null, redeeming: false },
        snapshot: null,
        stale: false,
    })
    vi.mocked(useProjectConfig).mockReturnValue(null)
    vi.spyOn(dataService, 'getState').mockReturnValue({ project: null, runningAgents: [], snapshot: null })
}

function createDateStore() {
    const store = new ActionScheduleStore()
    store.setTimestamp('2099-07-07T10:30')

    return store
}

function renderOpenOwner(
    store = createDateStore(),
    promptDraft = new ActionPromptDraft('Prepared prompt', false),
    conversationId: string | null = null,
    accountId?: string,
) {
    render(
        <div data-testid="action-popup-scroll-body">
            <button type="button">Schedule anchor</button>
            <ActionScheduleOwner
                accountId={accountId} action={action} context={context} conversationId={conversationId}
                promptDraft={promptDraft} store={store}
            />
        </div>,
    )
    const anchorElement = screen.getByRole('button', { name: 'Schedule anchor' })
    act(() => store.toggle(anchorElement))

    return { anchorElement, store }
}

describe('ActionScheduleOwner registration', () => {
    afterEach(() => {
        cleanup()
        vi.restoreAllMocks()
    })

    it('does not subscribe to project cards or render while scheduling is closed', () => {
        configureSources()
        vi.mocked(useProjectConfig).mockClear()
        const addEventListener = vi.spyOn(dataService, 'addEventListener')
        const store = createDateStore()
        render(
            <ActionScheduleOwner
                action={action} context={context} conversationId={null}
                promptDraft={new ActionPromptDraft('Prepared prompt', false)} store={store}
            />,
        )

        expect(addEventListener).not.toHaveBeenCalledWith('changed', expect.any(Function))
        expect(screen.queryByRole('dialog', { name: 'Schedule action' })).not.toBeInTheDocument()
        expect(useProjectConfig).not.toHaveBeenCalled()
    })

    it('registers selected trigger and closes only schedule popover after refresh', async () => {
        configureSources()
        let confirmRegistration!: () => void
        const registration = new Promise<void>((resolve) => { confirmRegistration = resolve })
        vi.mocked(defaultScheduleAction).mockReturnValue(registration)
        renderOpenOwner(undefined, undefined, null, '11111111-1111-4111-8111-111111111111')

        fireEvent.click(screen.getByRole('button', { name: 'Schedule action' }))

        await waitFor(() => expect(defaultScheduleAction).toHaveBeenCalledWith(
            action,
            context,
            { timestamp: new Date('2099-07-07T10:30').toISOString(), type: 'at' },
            'Prepared prompt',
            undefined,
            '11111111-1111-4111-8111-111111111111',
        ))
        expect(screen.getByRole('dialog', { name: 'Schedule action' })).toBeInTheDocument()
        confirmRegistration()
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Schedule action' })).not.toBeInTheDocument())
        expect(screen.getByTestId('action-popup-scroll-body')).toBeInTheDocument()
    })

    it('flushes editor buffer and registers latest effective prompt', async () => {
        configureSources()
        vi.mocked(defaultScheduleAction).mockResolvedValue(undefined)
        const promptDraft = new ActionPromptDraft('Earlier prompt', false)
        promptDraft.markdownDraft.addEventListener('flushRequested', () => promptDraft.edit('Latest prompt'))
        renderOpenOwner(createDateStore(), promptDraft)

        fireEvent.click(screen.getByRole('button', { name: 'Schedule action' }))

        await waitFor(() => expect(defaultScheduleAction).toHaveBeenCalledWith(
            action,
            context,
            { timestamp: new Date('2099-07-07T10:30').toISOString(), type: 'at' },
            'Latest prompt',
            undefined,
            undefined,
        ))
    })

    it('registers displayed conversation identity', async () => {
        configureSources()
        vi.mocked(defaultScheduleAction).mockResolvedValue(undefined)
        const draft = new ActionPromptDraft('Continue work', false);
        renderOpenOwner(createDateStore(), draft, 'conversation-1');

        fireEvent.click(screen.getByRole('button', { name: 'Schedule action' }))

        await waitFor(() => expect(defaultScheduleAction).toHaveBeenCalledWith(
            action,
            context,
            { timestamp: new Date('2099-07-07T10:30').toISOString(), type: 'at' },
            'Continue work',
            'conversation-1',
            undefined,
        ))
        await waitFor(() => expect(draft.getSnapshot()).toBe(''));
    });

    it('flushes again after confirmation and preserves newer editor text', async () => {
        configureSources();
        const draft = new ActionPromptDraft('Continue work', false);
        let confirm!: () => void;
        vi.mocked(defaultScheduleAction).mockReturnValue(new Promise<void>((resolve) => { confirm = resolve; }));
        renderOpenOwner(createDateStore(), draft, 'conversation-1');
        fireEvent.click(screen.getByRole('button', { name: 'Schedule action' }));
        draft.markdownDraft.addEventListener('flushRequested', () => draft.edit('New edits'));
        confirm();
        await waitFor(() => expect(draft.getSnapshot()).toBe('New edits'));
    })

    it('reports backend errors through dialogService without crashing form', async () => {
        configureSources()
        const error = new Error('Backend unavailable')
        vi.mocked(defaultScheduleAction).mockRejectedValue(error)
        const reportError = vi.spyOn(dialogService, 'error')
        const draft = new ActionPromptDraft('Keep this', false);
        renderOpenOwner(createDateStore(), draft, 'conversation-1');

        fireEvent.click(screen.getByRole('button', { name: 'Schedule action' }))

        await waitFor(() => expect(reportError).toHaveBeenCalledWith(error, { fallbackMessage: 'Could not register schedule' }))
        expect(screen.getByRole('button', { name: 'Schedule action' })).toBeInTheDocument()
        expect(draft.getSnapshot()).toBe('Keep this');
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    it('renders an accessible portal outside the action popup scroll body', () => {
        configureSources()
        renderOpenOwner()

        const scrollBody = screen.getByTestId('action-popup-scroll-body')
        const popover = screen.getByRole('dialog', { name: 'Schedule action' })

        expect(scrollBody.contains(popover)).toBe(false)
        expect(screen.getByRole('button', { name: 'Schedule action' })).toBeInTheDocument()
    })

    it('closes on Escape and backdrop click while keeping its parent mounted', async () => {
        configureSources()
        const { anchorElement, store } = renderOpenOwner()

        fireEvent.keyDown(screen.getByRole('dialog', { name: 'Schedule action' }), { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Schedule action' })).not.toBeInTheDocument())
        expect(screen.getByTestId('action-popup-scroll-body')).toBeInTheDocument()

        act(() => store.toggle(anchorElement))
        const backdrop = document.querySelector('.MuiBackdrop-root')
        if (!(backdrop instanceof HTMLElement)) throw new Error('Expected schedule popover backdrop')
        fireEvent.click(backdrop)

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Schedule action' })).not.toBeInTheDocument())
        expect(screen.getByTestId('action-popup-scroll-body')).toBeInTheDocument()
    })
})
