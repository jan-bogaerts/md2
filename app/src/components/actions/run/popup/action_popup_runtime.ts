import type { ActionContext } from '../../../../data/action_context'
import type { ActionDefinition } from '../../../../data/action_types'
import { actionRunRegistry } from '../../../../services/actions/action_run_registry'
import { worktreeService } from '../../../../services/project/worktree_service'
import { ActionConversationStore } from '../../conversation/state/action_conversation_store'
import { ActionConversationSearchService } from '../../conversation/search/action_conversation_search_service'
import { ActionScheduleStore } from '../schedule/action_schedule_store'
import { ActionHistoryStore } from '../state/action_history_store'
import { ActionRunBindingStore } from '../state/action_run_binding_store'
import { ActionRunInputStore } from '../state/action_run_input_store'
import { ActionRunResultStore } from '../state/action_run_result_store'
import { ActionUsageScopeStore } from './action_usage_scope_store'
import { ActionInputLayoutStore } from './action_input_layout_store';
import { ActionPromptSplitLayoutStore } from './action_prompt_split_layout_store';
import { ActionPopupFocusRequest } from './action_popup_focus_request';
import { ActionUsageValuesService } from './action_usage_values_service'
import type { ActionPopupRuntime } from './action_popup_types'
import type { ActionRunHistoryEntry } from '../../../../data/electron_action_bridge'

type ActionPopupBindings = Omit<ActionPopupRuntime, 'assignmentPending' | 'runValidationError' | 'settingsStore'>

/** Creates the stores whose lifecycle follows one selected action and canonical context identity. */
export function createActionPopupBindings(
    action: ActionDefinition,
    context: ActionContext,
    requestedRunId?: string,
    requestedConversationPath?: string,
    historicalEntries?: ActionRunHistoryEntry[] | null,
): ActionPopupBindings {
    const initialRunId = requestedConversationPath
        ? null
        : requestedRunId
            ?? actionRunRegistry.getActionRunStore(action.id, context)?.getSnapshot().runId
            ?? null
    const bindingStore = new ActionRunBindingStore(initialRunId)
    if (requestedConversationPath) bindingStore.setRunId(null)
    bindingStore.trackInitialRun(action.id, context)
    bindingStore.followConversationSuccessor(action.id, context)
    const conversationStore = new ActionConversationStore(action.id, context, bindingStore)
    if (requestedConversationPath) conversationStore.configureInitialSelection(requestedConversationPath)
    const historyStore = new ActionHistoryStore(action, context, historicalEntries)
    const usageScopeStore = new ActionUsageScopeStore()
    const usageValuesService = new ActionUsageValuesService({
        action,
        bindingStore,
        context,
        conversationStore,
        historyStore,
        scopeStore: usageScopeStore,
    })

    return {
        bindingStore,
        commandLayoutStore: new ActionInputLayoutStore('command'),
        agentLayoutStore: new ActionInputLayoutStore('agent'),
        promptSplitLayoutStore: new ActionPromptSplitLayoutStore(),
        conversationSearchService: new ActionConversationSearchService(),
        conversationStore,
        focusRequest: new ActionPopupFocusRequest(),
        historyStore,
        inputStore: new ActionRunInputStore(),
        resultStore: new ActionRunResultStore(),
        scheduleStore: new ActionScheduleStore(),
        usageValuesService,
    }
}

/**
 * The message is rebuilt on every render but only reads the worktree list on the failing
 * path, so the popup never subscribes to worktree changes to keep a message it rarely shows.
 */
export function worktreeValidationMessage(action: ActionDefinition, context: ActionContext) {
    const hasWorktreeAssignment = context.worktree !== undefined || !!context.worktreeError
    if (!hasWorktreeAssignment && !action.needsWorkTree) return null
    if (context.kind !== 'card' && context.kind !== 'project') {
        const reason = action.needsWorkTree ? 'when needsWorkTree is set' : 'for a worktree run'
        return `Action "${action.label}" requires card or project context ${reason}`
    }
    if (context.worktreeError) return context.worktreeError
    if (context.worktree === undefined) return `Action "${action.label}" requires a worktree assignment`
    if (!/^[1-9]\d*$/u.test(context.worktree)) return `Invalid worktree index: ${context.worktree}`

    const worktree = Number.parseInt(context.worktree, 10)
    if (!Number.isSafeInteger(worktree)) return `Invalid worktree index: ${context.worktree}`
    return worktreeService.getAssignmentState({ branch: context.worktreeBranch, worktree }).error;
}
