---
author: 
id: B_392
internalId: 738ccf12-efd6-4878-b37d-fbe9bda35c8a
title: for each loop not fully stopped
status: ready
owner: 
affects:
agents:
  - design/activity/card__738ccf12-efd6-4878-b37d-fbe9bda35c8a.json
policy:
branch: b_392_for_each_loop_not_fully_stopped
worktree: 2
changedFiles:
  - app/src/services/agents/agent_integration.test.ts
  - app/src/services/agents/agent_integration.ts
---

A for-each loop ran until the end, final record was processed. the progress bar disappeared, the action popup was in the correct state, but the action button on the cards is still spinning. it didn't appear to get notified that the operation was done while the progress bar just below was updated.

## Current state

The for-each loop finishes and publishes its terminal run state correctly. The progress indicator and action popup read that live state from `ActionRunRegistry`, so they stop as expected.

The card action button instead derives its spinner from the statuses of the card's stored conversations. After an agent process closes, `ActionRun` calls `onActiveRunChange(null)` and publishes an `agentState` event with status `running` and `interactionReady: false`. `AgentIntegration` treats every `agentState` event as a conversation-status change, so this process-lifecycle event can change the completed conversation back to `running` and leave the card spinner active.

## Implementation details

* Keep the `interactionReady: false` event for the action popup and run registry, where it indicates that no agent process currently accepts interaction.
* In `AgentIntegration`, do not apply an `agentState` event to stored conversation status when `interactionReady` is false. This event describes process availability, not conversation state.
* Continue applying real backend `running`, `waitingForInput`, and failed agent states when interaction is ready, and continue applying terminal run statuses as the final fallback.
* Do not change for-each execution, progress reporting, card-state priority, or conversation identity.
* Add a focused integration test covering `agentStarted`, a completed `agentClosed`, the trailing inactive-agent event, and the terminal completed run. Verify that the stored conversation remains completed and the card state is no longer running.

## Acceptance criteria

* Completing the final for-each record removes both the progress indicator and the card action-button spinner.
* A trailing `agentState` event with `interactionReady: false` does not change a completed conversation back to `running`.
* The action popup still becomes non-interactive while no agent process is active between records or during finalization.
* Genuine running and waiting-for-input agent states continue to update the card action button.
* Completed, failed, cancelled, and `okButNotAfter` runs leave the stored conversation in the matching terminal state.
* Existing for-each modes, batching, progress reporting, cancellation, and conversation acknowledgement behavior remain unchanged.
* Focused agent-integration and card-action-button tests pass.
