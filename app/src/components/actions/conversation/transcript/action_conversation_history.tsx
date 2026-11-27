import { memo, useLayoutEffect, useSyncExternalStore } from 'react'
import type { ActionConversationChatlogTracker } from './action_conversation_chatlog_tracker'
import { ActionConversationGroupList } from './action_conversation_group_list'
import type { ActionConversationCommandOperations } from '../state/action_conversation_command_service'

interface ActionConversationHistoryProps {
    commands: ActionConversationCommandOperations
    onContentChange: () => void
    tracker: ActionConversationChatlogTracker
}

/** Subscribes to and renders low-change conversation groups. */
export const ActionConversationHistory = memo(function ActionConversationHistory(
    { commands, onContentChange, tracker }: ActionConversationHistoryProps,
) {
    const groups = useSyncExternalStore(
        tracker.subscribeStableGroups,
        tracker.getStableGroups,
        tracker.getStableGroups,
    )
    useLayoutEffect(onContentChange, [groups, onContentChange])

    return <ActionConversationGroupList commands={commands} groups={groups} tracker={tracker} />
})
