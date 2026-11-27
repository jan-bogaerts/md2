---
author: 
id: B_391
internalId: fd53426b-2594-4024-b7a6-a40cd3e8207b
title: conversation log no longer scroll to end
status: ready
owner: 
affects:
agents:
  - design/activity/card__fd53426b-2594-4024-b7a6-a40cd3e8207b.json
policy:
branch: b_391_conversation_log_no_longer_scroll_to_end
worktree: 1
changedFiles:
  - app/src/components/actions/conversation/action_conversation_chat.grouped.test.tsx
  - app/src/components/actions/conversation/transcript/action_conversation_evolving_groups.tsx
  - app/src/components/actions/conversation/transcript/action_conversation_history.tsx
  - app/src/components/actions/conversation/transcript/action_conversation_reserved_blocks.tsx
  - app/src/components/actions/conversation/transcript/action_conversation_transcript.tsx
---

Something broke I think, the conversation log on the action-popup no longer seems to continue scolling to the end. at least not when the log is longer (from a for-each loop).

what is going on?

## Current state

`ActionConversationChatlogTracker` owns the derived stable groups, evolving groups, and reserved-block count. The components that render those values subscribe through `useSyncExternalStore`.

`ActionConversationTranscript` separately subscribes to the same tracker events and calls `scrollToEnd` immediately, followed by `queueMicrotask(scrollToEnd)`. These calls can run before React has committed the updated groups. The viewport then uses the old `scrollHeight` and remains above the new end. A long for-each conversation makes the missed distance visible across repeated updates.

The current `ResizeObserver` only handles changes to the viewport height. It does not correct content updates that were scrolled before their DOM commit. The existing scroll tests set the mocked `scrollHeight` before the tracker update, so they do not reproduce the ordering failure.

## Implementation details

* Keep conversation data and derived render groups in `ActionConversationChatlogTracker`.
* Pass the existing `scrollToEnd` callback to the components that render stable groups, evolving groups, and reserved blocks.
* In each rendering component, call the callback from `useLayoutEffect` when its subscribed group reference or block count changes. This runs after React commits the corresponding DOM update and before the browser paints.
* Remove the transcript's immediate stable-group, evolving-group, and reserved-block scroll subscriptions, including the queued microtask. Do not add a timeout, animation-frame callback, revision counter, or content observer.
* Preserve the existing sticky behavior: automatic scrolling occurs only while the viewport is at the end. Manual scrolling upward must continue to disable it until the user returns to the end.
* Keep conversation identity handling after the selected conversation changes. Reset end stickiness and scroll from a layout effect tied to the subscribed conversation identity so the new conversation is already rendered.
* Keep viewport resize handling so an end-stuck transcript remains at the end when the popup or input area changes size.
* Add regression coverage in which tracker data changes before the mocked rendered content height changes. Cover stable groups, evolving groups, reserved blocks, conversation switching, and a user who has scrolled upward.

## Acceptance criteria

* A conversation that is at the end remains at the end as messages and events are added during a long for-each run.
* Scrolling happens after the updated transcript content is committed, using its current `scrollHeight`.
* A user who scrolls upward is not moved when new transcript content arrives.
* Automatic scrolling resumes after the user returns to the end.
* Selecting another conversation opens that conversation at its end.
* Resizing the popup or input area keeps an end-stuck conversation at the end.
* The solution uses the existing tracker snapshots and React layout effects without timer-based scheduling or duplicate conversation state.
