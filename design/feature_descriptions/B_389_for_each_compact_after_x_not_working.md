---
author: 
id: B_389
internalId: dcf998eb-fc8f-468b-b928-0e63cb8b0fd4
title: for-each compact after x not working
status: ready
owner: 
affects:
agents:
  - design/activity/card__dcf998eb-fc8f-468b-b928-0e63cb8b0fd4.json
policy:
branch: b_389_for_each_compact_after_x_not_working
worktree: 2
changedFiles:
  - desktop/src/actions/action/action_run.js
  - desktop/src/actions/action/action_run.test.mjs
---

I have a for-each loop running. it was supposed to compact the conversation after 5 items, but it just seems stuck. no visual feedback that a compact is running and the app also no longer advances to the next items, so the loop seems broken.

## Current state

`ActionRun.executeAgentForEach` detects each completed batch correctly. When compact mode reaches a batch boundary and another record remains, it starts a compact-only agent execution for the current conversation.

That execution resumes the provider session but does not enqueue a compact request. The resumed session therefore waits for work indefinitely, so the compact command never runs and the for-each loop cannot advance. Because the compact queue is bypassed, no `agentCompact` queued or running update reaches `ActionCompactService`, and the conversation shows no compaction indicator.

The existing for-each tests mock the compact-only executor to return immediately. They verify the batch boundary but do not exercise provider-session startup, compact dispatch, settlement, or shutdown, so they do not expose the deadlock.

## Implementation details

- At a compact batch boundary, create a scoped compact request from the completed turn's conversation ID, activity reference, provider, action, and context.
- Enqueue the request through `ActionRun`'s existing compact queue before starting the compact-only resumed session. Keep the existing queued, running, completed, and failed `agentCompact` updates so `ActionCompactService` remains the owner of renderer compaction state.
- After the compact request settles, finish the temporary resumed agent process and wait for it to close before processing the next record. A failed or unconfirmed compact must return a failure to the existing for-each failure-policy handling.
- Preserve the current boundary rules: compact only after a full batch, do not compact after the final record, and keep progress based on completed records.
- Ensure cancellation closes a queued or running compact session and does not leave the loop or provider process active.
- Add focused desktop coverage using the real compact queue lifecycle. Verify dispatch after session readiness, state updates, process shutdown, failure handling, cancellation, and continuation with the next record.

## Acceptance criteria

- Compact mode sends one provider compact command after each full configured batch when another record remains.
- While automatic compaction is queued or running, the affected conversation shows the existing compaction indicator.
- After successful compaction, the temporary provider process closes and the loop advances to the next record in the same conversation.
- A failed or unconfirmed compaction follows the configured `logAndContinue` or `stopOnFirstFailure` policy and does not leave the loop waiting indefinitely.
- Cancelling during automatic compaction stops the compact work and the resumed provider process.
- No compaction runs after the final record, after a partial final batch, or before the configured batch size is reached.
- For-each progress continues to represent completed records and existing add-prompt, new-conversation, and step-by-step behavior remains unchanged.
