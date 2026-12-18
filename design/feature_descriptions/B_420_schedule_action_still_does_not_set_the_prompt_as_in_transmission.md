---
author: 
id: B_420
internalId: 2d0dbfda-bbd8-4e5a-a353-108a300ff660
title: schedule action still does not set the prompt as in transmission
status: ready
owner: 
affects:
agents:
  - design/activity/card__2d0dbfda-bbd8-4e5a-a353-108a300ff660.json
policy:
branch: b_420_schedule_action_still_does_not_set_the_prompt_as_in_transmission
worktree: 2
changedFiles:
  - app/src/components/actions/conversation/transcript/action_conversation_chatlog_tracker.node.test.ts
  - app/src/components/actions/conversation/transcript/action_conversation_chatlog_tracker.ts
  - app/src/components/actions/conversation/transcript/action_conversation_rendering.test.tsx
  - app/src/components/actions/run/popup/action_popup_defaults.node.test.ts
  - app/src/components/actions/run/popup/action_popup_defaults.ts
  - app/src/components/actions/run/schedule/action_schedule_owner.test.tsx
  - app/src/components/actions/run/schedule/action_schedule_popover.tsx
  - app/src/data/electron_action_bridge.ts
  - app/src/services/actions/active_schedule_service.node.test.ts
  - app/src/services/actions/active_schedule_service.ts
  - app/src/services/data/remote_control_action_bridge.node.test.ts
  - app/src/services/data/remote_control_action_bridge.ts
  - desktop/src/actions/action/action_scheduler_service.test.mjs
---

When we have a conversation that was halted because the user-account's limit was reached, we want to send a next prompt a soon as the account's usage is reset. We have the scheduler for this. however, when we click on 'schedule task', the prompt that the user entered, just remains in the input. this is not ok, the user must have a visual indicator that the prompt is in transmission.

to check: the user must be able to close the action popup. or even close the react app if it was remote. the action must be scheduled in the desktop electron part and the prompt must be included, so it is `in transmission`

## Current state

Electron persists the prompt, conversation ID and account-reset trigger. It can resume the conversation while the popup or remote React client is closed, provided Electron is running with the project active.

`ActionSchedulePopover` submits the draft and closes the popover. It leaves the draft in the input. The chat log reads pending submissions from `ActionRunRegistry`, so it never shows the scheduled prompt as “In transmission”.

## Implementation details

- Separate registration from the schedule list refresh in `defaultScheduleAction`. Once Electron confirms registration, flush the editor again and call `clearForSend()` only if the draft still matches the submitted text. Report refresh errors separately so users know the schedule was saved.
- In `ActiveScheduleService`, expose pending prompts for the selected `AgentConversation.id` and notify subscribers when that conversation’s schedules change. Derive them from Electron’s schedule records on registration, reopening and reconnection.
- In `ActionConversationChatlogTracker`, render each pending prompt with the existing “In transmission” presentation. Use the schedule ID to match submissions to an active run. When Electron starts a continuation from disk, retire the pending entry as the schedule leaves pending status and let the conversation supply the actual message.
- Remove the pending entry on cancellation or failure. Keep the existing schedule error reporting. Leave immediate sends and schedules without a conversation ID unchanged.

## Acceptance criteria

- After scheduling a follow-up for an account reset, the input clears and the correct conversation shows the prompt exactly once as “In transmission”. Other conversations on the same card remain unchanged.
- Rejected registration preserves the draft and shows an error. Successful registration preserves newer edits, even if refreshing the schedule list fails.
- Closing the popup or disconnecting the remote client does not prevent Electron from submitting the saved prompt once at reset. Reopening or reconnecting before reset restores the indicator.
- The pending indicator disappears on cancellation, failure or dispatch. The transcript shows no duplicate prompt whether the conversation was active or resumed from disk.
- Add regression tests for draft handling, conversation isolation, reconnection and both dispatch paths.
