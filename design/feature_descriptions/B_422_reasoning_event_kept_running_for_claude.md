---
author: 
id: B_422
internalId: 4d3ea740-2d4b-40c4-b8a8-1fc69648ef29
title: reasoning event kept running for claude
status: ready
owner: 
affects:
agents:
  - design/activity/card__4d3ea740-2d4b-40c4-b8a8-1fc69648ef29.json
policy:
branch: b_422_reasoning_event_kept_running_for_claude
worktree: 3
changedFiles:
  - desktop/src/actions/agent/agent_claude_streaming_adapter.js
  - desktop/src/actions/agent/agent_streaming_adapter.test.mjs
---

Claude generated a reasoning event which remained at the state 'running' even though it was already followed by a task an an output and the conversation had switched to the 'waitingForInput' state. so something clearly went wrong.

## Current state

The Claude streaming adapter emits an `inProgress` reasoning event when a thinking block starts and ignores `content_block_stop`. Only a matching thinking block in an `assistant` message completes the event. If that message omits the block, the event stays open even after the conversation enters `waitingForInput`. This was reproduced in the adapter. The original conversation's event sequence is unconfirmed.

## Implementation details

In `desktop/src/actions/agent/agent_claude_streaming_adapter.js`, handle `content_block_stop` by looking up the block in the owning stream's `activeBlocks` by index. For a thinking block, emit a `completed` reasoning event with the original `providerItemId`, stream ownership and accumulated text. Remove the stopped thinking block from tracking so repeated stops have no effect.

Keep the existing handling of matching `assistant` messages so they can revise the completed text in place. Add regression tests in `desktop/src/actions/agent/agent_streaming_adapter.test.mjs`.

## Acceptance criteria

- The reasoning event completes as soon as its thinking block stops and retains all streamed text.
- If the assistant message omits the thinking block, the event stays completed through subsequent task activity, output and `waitingForInput`.
- A later matching thinking block updates the same transcript entry without duplicating it.
- Stopping a block affects only its own stream, even when a subagent uses the same block index. Text and tool events retain their existing behavior.
