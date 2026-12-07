---
author: 
id: B_384
internalId: 9d2ad4d1-b2fd-4210-b305-b8934d38261a
title: for-each start index disgarded
status: ready
owner: 
affects:
agents:
  - design/releases/1.0.0/card__9d2ad4d1-b2fd-4210-b305-b8934d38261a.json
policy:
changedFiles:
  - app/src/components/actions/run/popup/action_prompt_menu.test.tsx
  - app/src/components/actions/run/popup/action_prompt_menu.tsx
  - desktop/src/actions/action/action_run.js
  - desktop/src/actions/action/action_run.test.mjs
after: aae9f896-aee7-48df-86f2-f6e3bb55e28a
---

When a for-each loop is configured as 'at end' to start a new conversation, several things appear to go wrong: a new conversation seems to always be started and the start index is ignored and reset to 0.

Both are wrong. when a prompt is sent and it is to start a loop, don't drop the start index and don't start a new conversation.

'at end' is for that: what happens at the end of the prompt, not at the start.

## Current state

The action-start IPC request contains the complete for-each configuration. The desktop reads `runInput.forEach` from that request and applies `records.slice(startIndex)`, so it honors the start index when the request contains the current value.

For an existing conversation, saving the setup first persists the configuration through `updateActionConversationForEach`. The conversation store is updated only after that asynchronous call returns, while the setup dialog closes immediately. Sending during that interval builds the action-start request from the stale conversation store and can therefore send the previous start index.

In `newConversation` mode, `ActionRun.executeAgentForEach` explicitly removes the supplied `continueFrom` value for the first processed record and assigns a new conversation ID. Later batch boundaries already start new conversations correctly. The first-record special case incorrectly applies the "At end" behavior before any record has run.

## Implementation details

* In `action_prompt_menu.tsx`, update the displayed conversation in `ActionConversationStore` with the submitted for-each configuration before awaiting desktop persistence. The action-start request must continue to read conversation-owned configuration from this store.
* Persist the same submitted configuration through `updateActionConversationForEach`. On persistence failure, report the existing error and restore or reload the persisted configuration without overwriting a newer edit.
* In `ActionRun.executeAgentForEach`, remove the first-record branch that deletes `continueFrom` and creates a new conversation ID. Preserve a supplied continuation for the first processed record. Keep the existing later-batch behavior: `newConversation` starts a new conversation only when a completed batch is followed by another record.
* Add renderer coverage proving that an existing conversation exposes the submitted configuration to Send before persistence resolves and that a failed save restores persisted state.
* Add desktop coverage combining `continueFrom`, a non-zero `startIndex`, and `newConversation`. Verify that the selected records start in the supplied conversation and that only later batch boundaries create new conversations.

## Acceptance criteria

* Saving a non-zero start index for an existing conversation updates the conversation store immediately.
* Sending while for-each persistence is still pending includes the submitted start index in the action-start IPC request.
* A persistence failure reports an error and leaves the conversation store consistent with persisted state.
* The desktop processes only records at and after the supplied start index.
* When `continueFrom` is supplied, the first processed record continues that conversation in every for-each mode, including `newConversation`.
* In `newConversation` mode, a new conversation starts only after a completed batch when another record remains.
* Existing for-each modes, progress indexes, failure handling, and step-by-step behavior remain unchanged.
