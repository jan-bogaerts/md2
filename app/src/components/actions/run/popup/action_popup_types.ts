import type { ActionContext } from '../../../../data/action_context'
import type { ActionDefinition } from '../../../../data/action_types'
import type { ActionRunHistoryEntry } from '../../../../data/electron_action_bridge'
import type { ActionRunSettingsStore } from '../../../../services/actions/action_run_settings_service'
import type { ActionConversationStore } from '../../conversation/state/action_conversation_store'
import type { ActionConversationSearchService } from '../../conversation/search/action_conversation_search_service'
import type { ActionScheduleStore } from '../schedule/action_schedule_store'
import type { ActionHistoryStore } from '../state/action_history_store'
import type { ActionRunBindingStore } from '../state/action_run_binding_store'
import type { ActionRunInputStore } from '../state/action_run_input_store'
import type { ActionRunResultStore } from '../state/action_run_result_store'
import type { ActionUsageValuesService } from './action_usage_values_service'
import type { ActionInputLayoutStore } from './action_input_layout_store';
import type { ActionPromptSplitLayoutStore } from './action_prompt_split_layout_store';
import type { ActionPopupFocusRequest } from './action_popup_focus_request';
import type { ActionVisibilityMode } from './action_visibility_mode_store';

export interface ActionPopupContentProps {
    action: ActionDefinition
    actionVisibilityMode: ActionVisibilityMode
    actions: ActionDefinition[]
    anchorElement: HTMLElement | null
    assignmentContext: ActionContext
    baseContext: ActionContext
    draggable?: boolean
    fullHeight: boolean
    historicalEntries?: ActionRunHistoryEntry[] | null
    initialConversationPath?: string
    initialRunId?: string
    onActivate?: () => void
    onClose: () => void
    onSelectAction: (actionId: string) => void
    onVisibilityModeChange: (mode: ActionVisibilityMode) => void
    onToggleFullHeight: () => void
    open: boolean
    popupEntryId?: string
    popupVisible?: boolean
    primaryPath: string | null
    readOnlyMessage: string | null
    stackPosition?: number
    subscribeFocusRequest?: (listener: () => void) => () => void
    titleId: string
}

export interface ActionPopupRuntime {
    assignmentPending: boolean;
    commandLayoutStore: ActionInputLayoutStore;
    agentLayoutStore: ActionInputLayoutStore;
    promptSplitLayoutStore: ActionPromptSplitLayoutStore;
    bindingStore: ActionRunBindingStore
    conversationSearchService: ActionConversationSearchService
    conversationStore: ActionConversationStore
    focusRequest: ActionPopupFocusRequest
    historyStore: ActionHistoryStore
    inputStore: ActionRunInputStore
    resultStore: ActionRunResultStore
    runValidationError: string | null
    scheduleStore: ActionScheduleStore
    settingsStore: ActionRunSettingsStore
    usageValuesService: ActionUsageValuesService
}
