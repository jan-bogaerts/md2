---
author: 
id: B_382
internalId: 1c955d60-3655-4ed7-8495-b3cfc8a79704
title: scheduled actions incorrectly implemented
status: ready
owner: 
affects:
agents:
  - design/activity/card__1c955d60-3655-4ed7-8495-b3cfc8a79704.json
policy:
branch: b_382_scheduled_actions_incorrectly_implemented
worktree: 1
changedFiles:
  - desktop/src/actions/action/action_runner_prompt_continuation.test.mjs
  - desktop/src/actions/action/action_runner_service.js
  - desktop/src/actions/action/action_scheduler_service.js
  - desktop/src/actions/action/action_scheduler_service.test.mjs
---
a scheduled action that was scheduled to continue a conversation when the account-limits were reset, failed with the message:

> Kind: action
>
> Action: implement (47dafdc7-0be7-4d56-bb5a-07c813906416)
>
> Status: failed
>
> Trigger: Claude / Default / default / five_hour at 25 Nov 2026, 17:30
>
> Created: 25 Nov 2026, 14:59
>
> Current target: F_375 — shape and material fill in meta data (design/feature descriptions/F_375_shape_and_material_fill_in_meta_data.md)
>
> Failure: Agent conversation already has a running turn: agent-4b63cc23-2f28-491b-81c9-5d5bdc9a1d15

This is a clear indicator that the algorithm is still incorrectly implemented. I tried to correct this previously, but clearly this has been don either too specific for the case at the time or just incorrectly.

The entire point of the schedule was to send the scheduled prompt to that running agent so that it could be continued! The algorithm still seems to try and create new conversations. In the previous fix, I also got the impression that only the conversation id that is sent to the claude-agent, was used for a new conversation. This is not correct. A scheduled prompt can be for a new conversation, but it can also just continue the conversation at which the schedule was set.

## Current state

The schedule UI sends the edited prompt and the displayed `AgentConversation.id`. The scheduler persists both values and validates that the stored conversation belongs to the scheduled action and card.

When the trigger fires, the scheduler always calls `ActionRunnerService.start`. For a continuation, it supplies the stored conversation ID and a `continueFrom` reference. This works only when the conversation has no active turn. If the original action run is still active, `AgentRunnerService` rejects the second turn with `Agent conversation already has a running turn`.

`ActionRunnerService.enqueueAgentPrompt` already supports prompts submitted to an active run and defers a prompt to a successor run when the current run is finalizing. Scheduled prompts do not use this path.

## Implementation details

* Keep `AgentConversation.id` as the scheduled continuation identity. Do not allocate a replacement conversation ID for a schedule that contains one.
* Add an `ActionRunnerService` operation that submits a prompt to the active run for a conversation. It must use the existing prompt queue and deferred-continuation behavior, and it must identify the run or successor that processes the prompt.
* When a continuation schedule fires, first submit its prompt through that operation. Use the schedule ID as the submission ID so repeated trigger handling cannot add the prompt twice.
* If the conversation has no active run, retain the existing persisted-conversation validation and start a continuation with `continueFrom` and the same conversation ID.
* If the schedule has no conversation ID, retain the existing behavior that allocates a new conversation and starts a new action run.
* Keep the schedule in `running` state until the run or deferred successor that processes the prompt finishes. Apply its completed, cancelled, or failed result to the schedule.
* Preserve the current action, card, and conversation ownership checks before starting a persisted continuation. Do not add legacy-shape fallbacks or a second prompt-queue implementation in the scheduler.
* Add focused tests to `action_scheduler_service.test.mjs` and the action-runner prompt-continuation tests. Cover an active run, a run finalizing while the trigger fires, an inactive resumable conversation, a new-conversation schedule, duplicate trigger handling, and propagated terminal results.

## Acceptance criteria

* A schedule created from an active conversation sends its stored prompt to that conversation without starting a competing agent turn.
* A prompt triggered while the active run is finalizing is processed by the deferred successor run and is submitted exactly once.
* A schedule for an inactive resumable conversation starts a continuation with the original conversation ID and persisted reference.
* A schedule without a conversation ID starts a new conversation.
* The schedule remains running until the run that processes the prompt reaches a terminal result, and the schedule receives the same completed, cancelled, or failed outcome.
* Invalid, missing, terminal, wrong-action, or wrong-card conversations fail with a clear message and do not start or enqueue a prompt.
* Existing immediate prompts, manually queued prompts, new-conversation schedules, sequence schedules, cancellation, and restart recovery remain unchanged.
* Focused scheduler and action-runner prompt-continuation tests pass.
