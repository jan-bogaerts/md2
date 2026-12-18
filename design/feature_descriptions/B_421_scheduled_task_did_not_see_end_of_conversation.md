---
author: 
id: B_421
internalId: 078e9e39-6153-442f-9a10-f9d5044715be
title: scheduled task did not see end of conversation
status: ready
owner: 
affects:
agents:
  - design/activity/card__078e9e39-6153-442f-9a10-f9d5044715be.json
policy:
branch: b_421_scheduled_task_did_not_see_end_of_conversation
worktree: 1
changedFiles:
  - desktop/src/actions/agent/agent_claude_streaming_adapter.js
  - desktop/src/actions/agent/agent_runner_state.test.mjs
  - desktop/src/actions/agent/agent_streaming_adapter.test.mjs
---

This was with a claude agent, we had problems in this area before: the system does not go to waitForInput but remains in 'running' even though the agent's state is clearly done: it's prompt is done, it is no longer producing events, it must have sent some kind of end of turn message that we ignored or did not process correctly.

Note: this was a scheduled task that was supposed to send the prompt once the agent's account-usage had reset.

## Current state

Account-reset schedules use the same Claude adapter as manual prompts. The adapter normally completes a turn on a root `result`. It starts a five-second fallback only when a root `assistant` message reports `stop_reason: end_turn` without a tool call.

A local replay reproduced the stuck `running` state when only `message_delta` reported `end_turn` and no `result` arrived. The adapter ignores both `message_delta` and `message_stop`. The original run's event sequence was unavailable, so its cause remains unconfirmed.

## Implementation details

In `desktop/src/actions/agent/agent_claude_streaming_adapter.js`, track `delta.stop_reason` and tool use for the active root message. At `message_stop`, start the existing fallback if the message ended with `end_turn` and contained no tool call.

Preserve the timer when the matching `assistant` message arrives without a stop reason. Cancel it on new activity or a conflicting stop reason. Clear the tracked state when the message changes or the turn resets. Keep the existing completion and usage accounting paths.

## Acceptance criteria

- A regression test replays a resumed turn with `end_turn` only in `message_delta`, followed by `message_stop`, a matching `assistant` message without a stop reason and no `result`. The conversation transitions from `running` to `waitingForInput` after five seconds.
- A timely `result` completes the turn normally. A late `result` cannot complete the same turn or count its usage twice.
- Subagent messages, tool calls, pending questions or approvals, compaction and subsequent activity cannot trigger premature completion.
- The existing `assistant` fallback still works, and the next prompt starts with no pending timer or stop reason from the previous turn.
