import { useSyncExternalStore, type ChangeEvent } from 'react'
import type { ActionContext } from '../../../data/action_context'
import type { ActionDefinition } from '../../../data/action_types'
import type { ActionRunSettingsStore } from '../../../services/actions/action_run_settings_service'
import type { ActionConversationStore } from '../conversation/state/action_conversation_store'
import type { ActionHistoryStore } from '../run/state/action_history_store'
import {
    currentActionForEach,
    currentActionItemPromptDraft,
    currentActionPromptDraft,
    currentActionRun,
    saveAndRunPopupAction,
} from '../run/popup/action_popup_operations'
import { actionPopupRunDisabled } from '../run/popup/action_popup_run_disabled'
import type { ActionRunInputStore } from '../run/state/action_run_input_store'
import type { ActionRunResultStore } from '../run/state/action_run_result_store'
import { ActionAgentPresetName } from './action_agent_preset_name'
import { useActionRunSettings } from '../shared/use_action_run_settings'
import type { ActionRunBindingStore } from '../run/state/action_run_binding_store'

interface ActionAgentPresetNameOwnerProps {
    action: ActionDefinition
    bindingStore: ActionRunBindingStore
    context: ActionContext
    conversationStore: ActionConversationStore
    historyStore: ActionHistoryStore
    inputStore: ActionRunInputStore
    resultStore: ActionRunResultStore
    runValidationError: string | null
    settingsStore: ActionRunSettingsStore
}

/** Owns preset-name edits at preset field boundary. */
export function ActionAgentPresetNameOwner(props: ActionAgentPresetNameOwnerProps) {
    const {
        action, bindingStore, context, conversationStore, historyStore, inputStore, resultStore,
        runValidationError, settingsStore,
    } = props
    const { actionLabel } = useSyncExternalStore(inputStore.subscribe, inputStore.getSnapshot, inputStore.getSnapshot)
    const settings = useActionRunSettings(action, settingsStore)
    const handleActionLabelChange = (event: ChangeEvent<HTMLInputElement>) => inputStore.setActionLabel(event.target.value)
    const handleRunShortcut = () => {
        const run = currentActionRun(bindingStore)
        const runStatus = run?.status ?? 'idle'
        const sessionActive = runStatus === 'queued' || runStatus === 'running' || runStatus === 'waitingForInput'
        const promptDraft = currentActionPromptDraft(action, context, bindingStore, conversationStore, false)
        const forEach = currentActionForEach(action.id, inputStore, conversationStore)
        const runPromptDraft = !sessionActive && forEach
            ? currentActionItemPromptDraft(action, context, bindingStore, conversationStore)
            : promptDraft
        const runState = {
            agentActive: sessionActive && run?.activeActionType === 'agent',
            hasApprovals: !!run?.approvals.length,
            hasQuestion: !!run?.question,
            interactionReady: !!run?.interactionReady,
            runDisabledMessage: settings.runDisabledMessage,
            runStatus,
        }
        const saveDisabled = actionLabel.trim().length === 0 || sessionActive || !!settings.runDisabledMessage
        if (saveDisabled || actionPopupRunDisabled(
            action,
            runState,
            runPromptDraft.getSnapshot(),
            promptDraft.getEditorSnapshot().preparationStatus,
        )) return

        void saveAndRunPopupAction({
            action,
            bindingStore,
            context,
            conversationStore,
            historyStore,
            inputStore,
            resultStore,
            runValidationError,
            settings,
            settingsStore,
        })
    }

    return (
        <ActionAgentPresetName
            actionLabel={actionLabel}
            onActionLabelChange={handleActionLabelChange}
            onRunShortcut={handleRunShortcut}
        />
    )
}
