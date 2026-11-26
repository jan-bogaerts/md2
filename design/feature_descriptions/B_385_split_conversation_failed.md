---
author: 
id: B_385
internalId: 8d4835a4-6318-4414-a347-ec88f87534aa
title: split conversation failed
status: ready
owner: 
affects:
agents:
  - design/activity/card__8d4835a4-6318-4414-a347-ec88f87534aa.json
policy:
branch: b_385_split_conversation_failed
worktree: 2
changedFiles:
  - app/src/components/actions/conversation/state/action_conversation_store.node.test.ts
  - app/src/components/actions/conversation/state/action_conversation_store.ts
  - app/src/components/actions/run/popup/action_popup_operations.node.test.ts
  - app/src/components/actions/run/popup/action_popup_operations.ts
  - app/src/data/data_types.ts
  - desktop/src/actions/action/action_runner_service.js
  - desktop/src/actions/action/action_runner_service.test.mjs
  - desktop/src/actions/activity/activity_files.js
  - desktop/src/actions/activity/activity_files.test.mjs
  - desktop/src/actions/agent/agent_conversation.js
  - desktop/src/actions/agent/agent_conversation.test.mjs
  - desktop/src/actions/agent/agent_provider_fork.js
  - desktop/src/actions/agent/agent_provider_fork.test.mjs
  - desktop/src/actions/agent/agent_run_state.js
  - desktop/src/actions/agent/agent_run_transcript.js
  - desktop/src/actions/agent/agent_runner_service.js
  - desktop/src/actions/agent/agent_runner_state.test.mjs
  - desktop/src/actions/agent/agent_streaming_event_handlers.js
  - desktop/src/shell/local_bridge_dispatch.js
  - desktop/src/shell/local_bridge_dispatch.test.mjs
  - shared/agent_conversations.mjs
---

We had a conversation, then did a split. we switched back and forth between the old and the newly split conversation. Stopped the old conversation then continued with the newly split one. Note: when we did the split, the conversation was waiting for input, so the newly split conversation also received that state which was good.&#x20;

But then, when trying to continue the conversation, we got:

> Failed to send
> Continuation conversation ID does not match the loaded conversation

## Current state

`splitActivityConversation` creates a new `AgentConversation.id`, builds a matching conversation reference, copies the transcript through the selected message, and stores the split as `waitingForInput`. It clears `providerSessions`, so the split has no provider conversation of its own. Codex and Claude are not asked to fork their sessions.

Both built-in providers support native forks. Codex app-server exposes `thread/fork` and can fork through a specified turn. Claude Code supports `--fork-session` when resuming a session, but that command forks the provider session at its current endpoint rather than at an arbitrary md2 message.

After a split, `ActionConversationStore` selects the new conversation and clears its run binding. During later switching and stopping, however, a terminal run for the source conversation can remain bound while the split conversation is selected. Sending then derives `conversationId` from the selected split but lets `continuationPath` prefer the bound source conversation. The desktop loads the source conversation from that path and correctly rejects the mismatched ID.

## Implementation details

* Keep `AgentConversation.id` as the canonical md2 identity. A split must retain its newly generated internal ID and matching persistence reference.
* Add a provider-fork operation for built-in providers. At split time, fork every provider session whose synchronized transcript includes the selected split boundary and store the returned provider session ID on the split conversation.
* For Codex, call app-server `thread/fork` with the source thread ID and the provider turn that corresponds to the selected md2 message. Persist the provider turn identity needed for this mapping when transcript events are recorded.
* For Claude, use `--resume <session-id> --fork-session` when the selected message is the synchronized endpoint of that provider session. For an earlier split point, start a new Claude session with the truncated md2 transcript because the CLI does not expose a non-interactive arbitrary-checkpoint fork.
* Keep provider forking outside `activity_files.js`. The provider layer returns the forked `providerSessions`; activity persistence owns creation and storage of the new `AgentConversation`.
* Do not persist a partially created split when provider forking fails. Report the provider error and leave the source conversation unchanged.
* Restore the renderer invariant that a selected conversation and a bound run cannot identify different conversations. Clear a terminal source run binding when selecting or continuing the split.
* Build `continueFrom` and `conversationId` from the same resolved `AgentConversation`. Keep the desktop mismatch validation unchanged.
* Add focused tests for provider-session forking, provider failure, conversation selection and binding, and the reported split-switch-stop-continue sequence.

## Acceptance criteria

* Splitting creates a new `AgentConversation.id` and a persistence reference containing that ID.
* A Codex split creates a distinct provider thread at the selected turn and stores its returned ID on the split conversation.
* A Claude split at the synchronized session endpoint creates a distinct provider session and stores its returned ID on the split conversation.
* A Claude split before the synchronized endpoint starts a distinct provider session from the transcript truncated at the selected message.
* Continuing either split resumes its own provider session and never resumes the source provider session.
* Provider-fork failure is reported and does not persist a partial split conversation.
* Switching between the source and split conversations, stopping the source, and continuing the split sends a matching `conversationId` and `continueFrom` reference.
* The desktop continues to reject mismatched conversation identity and persistence references.
* Existing conversation switching, waiting state, provider/account switching, and non-split continuation behavior remain unchanged.
* Focused app and desktop tests and their respective linters pass.
