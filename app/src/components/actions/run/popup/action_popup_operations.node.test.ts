import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MISSING_THIS_CARD_CONTEXT_ERROR } from '../../../../../../shared/action_errors.mjs'
import type { ActionContext } from '../../../../data/action_context'
import type { ActionRunEvent } from '../../../../data/action_run_types'
import type { ActionDefinition } from '../../../../data/action_types'
import type { AgentConversation } from '../../../../data/data_types'
import { setActionBridgeOverride, type ElectronActionBridge } from '../../../../data/electron_action_bridge'
import { projectAgentSelection, selectModel, type AgentSelectionState } from '../../../../data/agent_selection'
import { actionPromptDraftService } from '../../../../services/actions/action_prompt_draft_service'
import { actionRunRegistry } from '../../../../services/actions/action_run_registry'
import { ActionRunSettingsStore, type ResolvedActionRunSettings } from '../../../../services/actions/action_run_settings_service'
import { dataService } from '../../../../services/data/data_service'
import { dialogService } from '../../../../services/dialog_service'
import { worktreeService } from '../../../../services/project/worktree_service'
import {
    advancePopupForEachRecord,
    answerRestoredConversationQuestions,
    cancelPopupAction,
    composeRestoredQuestionAnswers,
    currentActionPromptDraft,
    dismissRestoredConversationQuestions,
    finishPopupAction,
    runPopupAction,
    type ActionPopupOperationInput,
} from './action_popup_operations'
import { ActionRunInputStore } from '../state/action_run_input_store'
import { ActionRunBindingStore } from '../state/action_run_binding_store'

const action = { id: 'stream', label: 'Stream', streaming: true, type: 'agent' } as ActionDefinition
const context: ActionContext = { file: 'design/F-1.md', kind: 'card', worktree: '3', worktreeBranch: 'feature' }
const dismissWaitingConversationQuestions = vi.hoisted(() => vi.fn())
const restartAction = vi.hoisted(() => vi.fn())
const runAction = vi.hoisted(() => vi.fn())

function deferred<T>() {
    let resolvePromise: (value: T) => void = () => undefined
    const promise = new Promise<T>((resolve) => { resolvePromise = resolve })

    return { promise, resolve: resolvePromise }
}

vi.mock('./action_popup_defaults', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./action_popup_defaults')>()

    return {
        ...actual,
        defaultDismissWaitingConversationQuestions: dismissWaitingConversationQuestions,
        defaultRestartAction: restartAction,
        defaultRunAction: runAction,
    }
})

const defaultSettings: ResolvedActionRunSettings = {agent: 'codex', model: 'gpt-5.5', permissionMode: 'ask-for-approval', thinkingLevel: 'high'}
const defaultSelection: AgentSelectionState = {activeAgent: 'codex', permissionMode: 'ask-for-approval', settingsByAgent: {codex: {model: 'gpt-5.5', thinkingLevel: 'high'}}}

function operationInput(
    inputStore: ActionRunInputStore,
    settingsStore = new ActionRunSettingsStore(action.id, null, 'project'),
    conversationStore: Pick<ActionPopupOperationInput['conversationStore'], 'continuationConversation' | 'continuationPath' | 'getSnapshot' | 'load'> = {
        continuationConversation: (liveConversation) => liveConversation,
        continuationPath: () => 'conversation.json',
        getSnapshot: () => ({ conversations: [], loading: false, pinningConversationId: null, selectedConversation: null }),
        load: vi.fn(async () => undefined),
    },
): ActionPopupOperationInput {
    const runId = actionRunRegistry.getActionRunStore(action.id, context)?.getSnapshot().runId ?? null

    return {
        action,
        bindingStore: new ActionRunBindingStore(runId),
        context,
        conversationStore,
        historyStore: { load: vi.fn(async () => undefined) },
        inputStore,
        resultStore: {
            setResult: vi.fn(),
            setRunId: vi.fn(),
            setRunning: vi.fn(),
        },
        runValidationError: null,
        settings: settingsStore.getSnapshot().settings
            ? projectAgentSelection(settingsStore.getSnapshot().settings as AgentSelectionState)
            : defaultSettings,
        settingsStore,
    } as unknown as ActionPopupOperationInput
}

function storedConversation(entries: AgentConversation['entries']): AgentConversation {
    return {
        actionId: action.id,
        cardInternalId: 'card-1',
        cardPath: 'design/F-1.md',
        completedAt: null,
        entries,
        hasExplicitTitle: true,
        id: 'conversation-1',
        path: 'conversation.json',
        providerSessions: [],
        startedAt: '2026-01-01T00:00:00.000Z',
        status: 'waitingForInput',
        title: 'Stream',
        viewed: true,
    }
}

function emitWaitingRun(listener: (event: ActionRunEvent) => void) {
    const eventBase = {
        actionId: action.id,
        actionType: 'agent' as const,
        autoFinish: null,
        context,
        interactionReady: true,
        phase: 'main' as const,
        rootActionId: action.id,
        runId: 'run-1',
        streaming: true,
    }
    listener({ ...eventBase, status: 'running', type: 'run' })
    listener({
        ...eventBase,
        status: 'running',
        type: 'update',
        update: { conversation: storedConversation([]), kind: 'agentStarted' },
    })
    listener({ ...eventBase, status: 'waitingForInput', type: 'agentState' })
}

describe('runPopupAction startup errors', () => {
    beforeEach(() => {
        runAction.mockReset()
        vi.spyOn(worktreeService, 'getRecords').mockReturnValue([{
            branch: 'feature', error: null, parkingBranch: 'md2/parking/feature', path: 'C:/feature',
            status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false },
            valid: true,
        }])
    })

    afterEach(() => {
        actionPromptDraftService.clearAll()
        vi.restoreAllMocks()
    })

    it('blocks direct execution before resolving a card with a pending assignment', async () => {
        const input = operationInput(new ActionRunInputStore());
        input.context = { ...context, cardInternalId: 'pending-card' };
        vi.spyOn(worktreeService, 'isAssigningCard').mockReturnValue(true);
        await runPopupAction(input);
        expect(input.resultStore.setRunning).not.toHaveBeenCalled();
        expect(runAction).not.toHaveBeenCalled();
    });

    it('displays missing this-card context without reporting or starting an agent', async () => {
        const projectContext: ActionContext = { kind: 'project' }
        const input = operationInput(new ActionRunInputStore())
        input.bindingStore.setRunId(null)
        input.context = projectContext
        actionPromptDraftService.getDraft(action.id, projectContext, null, { prepare: false }).edit('{{this-card}}')
        const error = new Error('Missing card context') as Error & { code: string }
        error.code = MISSING_THIS_CARD_CONTEXT_ERROR
        runAction.mockRejectedValue(error)
        const displayError = vi.spyOn(dialogService, 'displayError').mockImplementation(() => ({}) as never)
        const reportError = vi.spyOn(dialogService, 'error').mockImplementation(() => ({}) as never)

        await runPopupAction(input)

        expect(runAction).toHaveBeenCalledTimes(1)
        expect(displayError).toHaveBeenCalledWith('Missing card context', { fallbackMessage: 'Action run failed' })
        expect(reportError).not.toHaveBeenCalled()
        expect(input.bindingStore.getSnapshot()).toBeNull()
    })

    it('continues reporting unrelated action-start failures', async () => {
        const commandAction = { command: 'npm test', id: 'build', label: 'Build', type: 'command' } as ActionDefinition
        const input = operationInput(new ActionRunInputStore())
        input.action = commandAction
        input.bindingStore.setRunId(null)
        const error = new Error('Process start failed')
        runAction.mockRejectedValue(error)
        const reportError = vi.spyOn(dialogService, 'error').mockImplementation(() => ({}) as never)

        await runPopupAction(input)

        expect(reportError).toHaveBeenCalledWith(error, { fallbackMessage: 'Action run failed' })
    })
})

describe('runPopupAction waiting follow-up', () => {
    let bridge: ElectronActionBridge

    beforeEach(() => {
        runAction.mockReset()
        vi.spyOn(worktreeService, 'getRecords').mockReturnValue([{
            branch: 'feature', error: null, parkingBranch: 'md2/parking/feature', path: 'C:/feature',
            status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false },
            valid: true,
        }])
        let listener: ((event: ActionRunEvent) => void) | null = null
        bridge = {
            advanceActionForEachRecord: vi.fn(async () => undefined),
            cancelActionRun: vi.fn(async () => undefined),
            enqueueActionPrompt: vi.fn(async (_runId, content, id) => ({content, dispatchState: 'queued', id, revision: 0})),
            finishActionRun: vi.fn(async () => undefined),
            onActionRun: vi.fn((nextListener) => {
                listener = nextListener
                return vi.fn()
            }),
        } as unknown as ElectronActionBridge
        setActionBridgeOverride(bridge)
        actionRunRegistry.start()
        if (!listener) throw new Error('Missing action run listener')
        emitWaitingRun(listener)
        restartAction.mockReset()
    })

    afterEach(() => {
        actionRunRegistry.stop()
        actionPromptDraftService.clearAll()
        setActionBridgeOverride(null)
        vi.restoreAllMocks()
    })

    it('sends follow-up through same live process and assigned worktree', async () => {
        const inputStore = new ActionRunInputStore()
        actionPromptDraftService.getDraft(action.id, context, 'conversation-1', { prepare: false }).edit('Next request')

        await runPopupAction(operationInput(inputStore))

        expect(bridge.enqueueActionPrompt).toHaveBeenCalledWith('run-1', 'Next request', expect.stringMatching(/^submission-/u))
        expect(actionRunRegistry.getActionRunStore(action.id, context)?.getSnapshot()?.context.worktree).toBe('3')
        expect(restartAction).not.toHaveBeenCalled()
    })

    it('ignores an empty prompt after an agent run becomes active', async () => {
        const reportError = vi.spyOn(dialogService, 'error')

        await runPopupAction(operationInput(new ActionRunInputStore()))

        expect(actionRunRegistry.getSubmissions(action.id, context)).toEqual([])
        expect(bridge.enqueueActionPrompt).not.toHaveBeenCalled()
        expect(reportError).not.toHaveBeenCalled()
    })

    it('clears the editor when the prompt is sent', async () => {
        const acceptance = deferred<void>()
        bridge.enqueueActionPrompt = vi.fn(async (_runId: string, content: string, id: string) => {
            await acceptance.promise

            return { content, dispatchState: 'queued' as const, id, revision: 0 }
        })
        const draft = actionPromptDraftService.getDraft(action.id, context, 'conversation-1', { prepare: false })
        draft.edit('Next request')

        const send = runPopupAction(operationInput(new ActionRunInputStore()))
        expect(draft.getSnapshot()).toBe('')
        acceptance.resolve()
        await send

        expect(draft.getSnapshot()).toBe('')
    })

    it('keeps text edited while the bridge acknowledgement is pending', async () => {
        const acceptance = deferred<void>()
        bridge.enqueueActionPrompt = vi.fn(async (_runId: string, content: string, id: string) => {
            await acceptance.promise

            return { content, dispatchState: 'queued' as const, id, revision: 0 }
        })
        const draft = actionPromptDraftService.getDraft(action.id, context, 'conversation-1', { prepare: false })
        draft.edit('Accepted text')

        const send = runPopupAction(operationInput(new ActionRunInputStore()))
        draft.edit('New editor text')
        acceptance.resolve()
        await send

        expect(draft.getSnapshot()).toBe('New editor text')
    })

    it('carries edits made during new-run startup into the new run editor', async () => {
        const completion = deferred<{ changedPaths: string[], logs: [], status: 'completed' }>()
        let started: ((runId: string) => void) | null = null
        runAction.mockImplementation(async (_action, _context, _runInput, onStarted) => {
            started = onStarted

            return completion.promise
        })
        const operation = operationInput(new ActionRunInputStore(), undefined, {
            continuationConversation: () => null,
            continuationPath: () => null,
            getSnapshot: () => ({ conversations: [], loading: false, pinningConversationId: null, selectedConversation: null }),
            load: vi.fn(async () => undefined),
        })
        operation.bindingStore.setRunId(null)
        const draft = actionPromptDraftService.getDraft(action.id, context, null, { prepare: false })
        draft.edit('Submitted text')
        const send = runPopupAction(operation)
        const runInput = runAction.mock.calls[0]?.[2]
        expect(runInput).toMatchObject({
            conversationId: expect.stringMatching(/^agent-/u),
            submissionId: expect.stringMatching(/^submission-/u),
        });
        expect(actionRunRegistry.getSubmissions(action.id, context)).toMatchObject([
            { content: 'Submitted text', id: runInput.submissionId },
        ]);
        draft.edit('Newer editor text')
        if (!started) throw new Error('Missing run start callback')
        const start = started as (runId: string) => void
        start('run-2')
        completion.resolve({ changedPaths: [], logs: [], status: 'completed' })
        await send

        expect(draft.getSnapshot()).toBe('Newer editor text')
    })

    it('submits start and item prompts for a new for-each conversation and clears both drafts', async () => {
        runAction.mockResolvedValue({ changedPaths: [], logs: [], status: 'completed' })
        const inputStore = new ActionRunInputStore()
        const forEach = {
            failurePolicy: 'logAndContinue' as const, fileName: 'records.json', mode: 'addPrompt' as const,
            recordsPerBatch: 1,
            startIndex: 2,
            stepByStep: false,
            value: [{ name: 'first' }],
        }
        inputStore.setForEach(action.id, forEach)
        const operation = operationInput(inputStore, undefined, {
            continuationConversation: () => null,
            continuationPath: () => null,
            getSnapshot: () => ({ conversations: [], loading: false, pinningConversationId: null, selectedConversation: null }),
            load: vi.fn(async () => undefined),
        })
        operation.bindingStore.setRunId(null)
        const startDraft = actionPromptDraftService.getDraft(action.id, context, null, { prepare: false })
        const itemDraft = actionPromptDraftService.getItemDraft(action.id, context, null)
        startDraft.edit('Start {{data name}}')
        itemDraft.edit('Item {{data name}}')

        await runPopupAction(operation)

        expect(runAction).toHaveBeenCalledWith(action, expect.any(Object), expect.objectContaining({
            forEach,
            prompt: 'Item {{data name}}',
            startPrompt: 'Start {{data name}}',
        }), expect.any(Function))
        expect(startDraft.getSnapshot()).toBe('')
        expect(itemDraft.getSnapshot()).toBe('')
    })

    it('keeps a newer history selection when a pending run starts', async () => {
        const completion = deferred<{ changedPaths: string[], logs: [], status: 'completed' }>()
        let started: ((runId: string) => void) | null = null
        runAction.mockImplementation(async (_action, _context, _runInput, onStarted) => {
            started = onStarted

            return completion.promise
        })
        let selectedConversation: AgentConversation | null = null
        const conversationStore = {
            continuationConversation: () => null,
            continuationPath: () => null,
            getSnapshot: () => ({ conversations: [], loading: false, pinningConversationId: null, selectedConversation }),
            load: vi.fn(async () => undefined),
        }
        const operation = operationInput(new ActionRunInputStore(), undefined, conversationStore)
        operation.bindingStore.setRunId(null)
        actionPromptDraftService.getDraft(action.id, context, null, { prepare: false }).edit('Start now')
        const send = runPopupAction(operation)
        selectedConversation = storedConversation([])
        if (!started) throw new Error('Missing run start callback')
        const start = started as (runId: string) => void
        start('run-2')

        expect(operation.bindingStore.getSnapshot()).toBeNull()
        expect(operation.conversationStore.getSnapshot().selectedConversation?.id).toBe(selectedConversation.id)
        completion.resolve({ changedPaths: [], logs: [], status: 'completed' })
        await send
    })

    it('keeps a failed prompt in the chatlog without restoring the draft', async () => {
        bridge.enqueueActionPrompt = vi.fn(async () => {
            throw new Error('Queue unavailable')
        })
        const reportError = vi.spyOn(dialogService, 'error')
        const draft = actionPromptDraftService.getDraft(action.id, context, 'conversation-1', { prepare: false })
        draft.edit('Do not lose this')

        await runPopupAction(operationInput(new ActionRunInputStore()))

        expect(draft.getSnapshot()).toBe('')
        expect(reportError).not.toHaveBeenCalled()
    })

    it('keeps unsent conversation text when the run is cancelled or finished', async () => {
        const operation = operationInput(new ActionRunInputStore())
        const draft = actionPromptDraftService.getDraft(action.id, context, 'conversation-1', { prepare: false })
        draft.edit('Still typing')

        await cancelPopupAction(operation.bindingStore, operation.conversationStore)
        await finishPopupAction(operation.bindingStore, operation.conversationStore)

        expect(draft.getSnapshot()).toBe('Still typing')
    })

    it('guards Send, Stop, Finish, and Next while active run has historical display', async () => {
        const historicalConversation = { ...storedConversation([]), id: 'historical-conversation', path: 'history.json' }
        const conversationStore = {
            continuationConversation: () => historicalConversation,
            continuationPath: () => historicalConversation.path,
            getSnapshot: () => ({ conversations: [historicalConversation], loading: false, selectedConversation: historicalConversation }),
            load: vi.fn(async () => undefined),
        } as unknown as ActionPopupOperationInput['conversationStore']
        const input = operationInput(new ActionRunInputStore(), undefined, conversationStore)

        await runPopupAction(input)
        await cancelPopupAction(input.bindingStore, conversationStore)
        await finishPopupAction(input.bindingStore, conversationStore)
        await advancePopupForEachRecord(input.bindingStore, conversationStore)

        expect(bridge.enqueueActionPrompt).not.toHaveBeenCalled()
        expect(bridge.cancelActionRun).not.toHaveBeenCalled()
        expect(bridge.finishActionRun).not.toHaveBeenCalled()
        expect(bridge.advanceActionForEachRecord).not.toHaveBeenCalled()
    })

    it('restarts from persisted conversation with changed settings', async () => {
        const inputStore = new ActionRunInputStore()
        const settingsStore = new ActionRunSettingsStore(action.id, null, 'project')
        settingsStore.setSettings(selectModel(defaultSelection, 'gpt-5.6'), true)
        actionPromptDraftService.getDraft(action.id, context, 'conversation-1', { prepare: false }).edit('Next request')
        restartAction.mockImplementation(async (_runId, _action, _context, _runInput, onStarted) => {
            onStarted('run-2')
            return { changedPaths: [], logs: [], status: 'completed' }
        })

        await runPopupAction(operationInput(inputStore, settingsStore))

        expect(restartAction).toHaveBeenCalledWith(
            'run-1', action, context,
            expect.objectContaining({ continueFrom: 'conversation.json', model: 'gpt-5.6', prompt: 'Next request' }),
            expect.any(Function),
        )
        expect(bridge.enqueueActionPrompt).not.toHaveBeenCalled()
        expect(settingsStore.getSnapshot().settingsChangedWhileWaiting).toBe(false)
    })

    it('preserves prompt and reports restart failure', async () => {
        const inputStore = new ActionRunInputStore()
        const settingsStore = new ActionRunSettingsStore(action.id, null, 'project')
        settingsStore.setSettings(defaultSelection, true)
        const draft = actionPromptDraftService.getDraft(action.id, context, 'conversation-1', { prepare: false })
        draft.edit('Keep request')
        restartAction.mockImplementation(async () => {
            throw new Error('restart failed')
        })
        const reportError = vi.spyOn(dialogService, 'error')

        await runPopupAction(operationInput(inputStore, settingsStore))

        expect(draft.getSnapshot()).toBe('')
        expect(currentActionPromptDraft(action, context, new ActionRunBindingStore('run-1'), operationInput(inputStore).conversationStore, false)).toBe(draft)
        expect(reportError).not.toHaveBeenCalled()
    })

    it('restores draft when replacement run fails before persisting submitted message', async () => {
        const inputStore = new ActionRunInputStore()
        const settingsStore = new ActionRunSettingsStore(action.id, null, 'project')
        settingsStore.setSettings(defaultSelection, true)
        const previousConversation = storedConversation([{content: 'Earlier answer', id: 'assistant-1', kind: 'message', role: 'assistant', timestamp: '2026-01-01T00:01:00.000Z'}])
        const conversationStore = {
            continuationConversation: () => previousConversation,
            continuationPath: () => previousConversation.path,
            getSnapshot: () => ({
                conversations: [previousConversation], loading: false,
                pinningConversationId: null, selectedConversation: previousConversation,
            }),
            load: vi.fn(async () => undefined),
        }
        const operation = operationInput(inputStore, settingsStore, conversationStore)
        actionPromptDraftService.getDraft(action.id, context, 'conversation-1', { prepare: false }).edit('Keep request')
        restartAction.mockImplementation(async (_runId, _action, _context, _runInput, onStarted) => {
            onStarted('run-2')
            return {
                logs: [{
                    actionId: action.id,
                    actionName: action.label,
                    command: null,
                    message: 'Codex executable could not start',
                    phase: 'main',
                    status: 'failed',
                    stderr: 'Codex executable could not start',
                    stdout: '',
                }],
                status: 'failed',
            }
        })

        await runPopupAction(operation)

        expect(currentActionPromptDraft(action, context, operation.bindingStore, operation.conversationStore, false).getSnapshot()).toBe('')
        expect(operation.resultStore.setResult).toHaveBeenCalledWith(expect.objectContaining({
            logs: [expect.objectContaining({ message: 'Codex executable could not start' })],
            status: 'failed',
        }))
    })

    it('does not restore draft after failed replacement persisted submitted message', async () => {
        const inputStore = new ActionRunInputStore()
        const settingsStore = new ActionRunSettingsStore(action.id, null, 'project')
        settingsStore.setSettings(defaultSelection, true)
        const previousConversation = storedConversation([{content: 'Earlier answer', id: 'assistant-1', kind: 'message', role: 'assistant', timestamp: '2026-01-01T00:01:00.000Z'}])
        const failedConversation = {
            ...previousConversation,
            entries: [
                ...previousConversation.entries,
                { content: 'Sent request', id: 'user-2', kind: 'message' as const, role: 'user' as const, timestamp: '2026-01-01T00:02:00.000Z' },
            ],
        }
        let selectedConversation = previousConversation
        const conversationStore = {
            continuationConversation: () => previousConversation,
            continuationPath: () => previousConversation.path,
            getSnapshot: () => ({
                conversations: [selectedConversation], loading: false,
                pinningConversationId: null, selectedConversation,
            }),
            load: vi.fn(async () => { selectedConversation = failedConversation }),
        }
        actionPromptDraftService.getDraft(action.id, context, 'conversation-1', { prepare: false }).edit('Sent request')
        restartAction.mockImplementation(async (_runId, _action, _context, _runInput, onStarted) => {
            onStarted('run-2')
            return { changedPaths: [], logs: [], status: 'failed' }
        })

        const operation = operationInput(inputStore, settingsStore, conversationStore)
        await runPopupAction(operation)

        expect(currentActionPromptDraft(action, context, operation.bindingStore, operation.conversationStore, false).getSnapshot()).toBe('')
    })
})

describe('restored conversation questions', () => {
    beforeEach(() => {
        vi.spyOn(worktreeService, 'getRecords').mockReturnValue([{
            branch: 'feature', error: null, parkingBranch: 'md2/parking/feature', path: 'C:/feature',
            status: { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false },
            valid: true,
        }])
    })

    afterEach(() => {
        actionPromptDraftService.clearAll()
        vi.restoreAllMocks()
    })

    it('composes each restored answer with its question text', () => {
        const questions = [
            { header: 'Scope', id: 'scope', question: 'How wide?' },
            { header: 'Safety', id: 'safety', question: 'Run tests?' },
        ]

        expect(composeRestoredQuestionAnswers(questions, { safety: ['Yes'], scope: ['Narrow'] }))
            .toBe('How wide?: Narrow\nRun tests?: Yes')
    })

    it('resumes stored conversation with restored answers and clears prompt draft', async () => {
        const conversation = storedConversation([])
        const conversationStore = {
            continuationConversation: () => conversation,
            continuationPath: () => conversation.path,
            getSnapshot: () => ({ conversations: [conversation], loading: false, selectedConversation: conversation }),
            load: vi.fn(async () => undefined),
            updateConversation: vi.fn(),
        } as unknown as ActionPopupOperationInput['conversationStore']
        const input = operationInput(new ActionRunInputStore(), undefined, conversationStore)
        const draft = currentActionPromptDraft(action, context, input.bindingStore, input.conversationStore, false)
        draft.edit('Unused draft')
        runAction.mockImplementation(async (_action, _context, _runInput, onStarted) => {
            onStarted('continued-run')

            return { changedPaths: [], logs: [], status: 'completed' }
        })

        await answerRestoredConversationQuestions(
            input,
            [{ header: 'Scope', id: 'scope', question: 'How wide?' }],
            { scope: ['Narrow'] },
        )

        expect(runAction).toHaveBeenCalledWith(
            action,
            context,
            expect.objectContaining({
                continueFrom: conversation.path,
                conversationId: conversation.id,
                prompt: 'How wide?: Narrow',
            }),
            expect.any(Function),
        )
        expect(draft.getSnapshot()).toBe('Unused draft')
    })

    it('persists restored-question dismissal and updates renderer stores', async () => {
        const conversation = storedConversation([])
        const updatedConversation = {
            ...conversation,
            entries: [{content: '', id: 'dismissed-1', kind: 'event' as const, timestamp: 'now', type: 'questionsDismissed'}],
        }
        const updateConversation = vi.fn()
        const conversationStore = {
            continuationConversation: () => conversation,
            continuationPath: () => conversation.path,
            getSnapshot: () => ({ conversations: [conversation], loading: false, selectedConversation: conversation }),
            load: vi.fn(async () => undefined),
            updateConversation,
        } as unknown as ActionPopupOperationInput['conversationStore']
        const updateAgentConversation = vi.spyOn(dataService.agents, 'updateAgentConversation')
        dismissWaitingConversationQuestions.mockResolvedValue(updatedConversation)

        await dismissRestoredConversationQuestions(operationInput(
            new ActionRunInputStore(),
            undefined,
            conversationStore,
        ))

        expect(dismissWaitingConversationQuestions).toHaveBeenCalledWith(conversation.path)
        expect(updateConversation).toHaveBeenCalledWith(updatedConversation)
        expect(updateAgentConversation).toHaveBeenCalledWith(updatedConversation)
    })
})
