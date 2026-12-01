import { memo, useLayoutEffect, useSyncExternalStore } from 'react'
import type { ActionConversationChatlogTracker } from './action_conversation_chatlog_tracker'
import { ActionConversationGroupList } from './action_conversation_group_list'
import type { ActionConversationCommandOperations } from '../state/action_conversation_command_service'

interface ActionConversationEvolvingGroupsProps {
    commands: ActionConversationCommandOperations
    onContentChange: () => void
    tracker: ActionConversationChatlogTracker
}

/** Subscribes to and renders regularly changing conversation groups. */
export const ActionConversationEvolvingGroups = memo(function ActionConversationEvolvingGroups(
    { commands, onContentChange, tracker }: ActionConversationEvolvingGroupsProps,
) {
    const groups = useSyncExternalStore(
        tracker.subscribeEvolvingGroups,
        tracker.getEvolvingGroups,
        tracker.getEvolvingGroups,
    )
    useLayoutEffect(onContentChange, [groups, onContentChange])

    return <ActionConversationGroupList commands={commands} evolving groups={groups} tracker={tracker} />
})
