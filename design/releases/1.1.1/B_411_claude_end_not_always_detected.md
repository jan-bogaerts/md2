---
author: 
id: B_411
internalId: 8b91af72-0d24-4a3c-9223-f53ab1635053
title: claude end not always detected
status: ready
owner: 
affects:
agents:
  - design/releases/1.1.1/card__8b91af72-0d24-4a3c-9223-f53ab1635053.json
policy:
changedFiles:
  - design/usage_metrics.csv
  - desktop/src/actions/agent/agent_claude_events.js
  - desktop/src/actions/agent/agent_claude_streaming_adapter.js
  - desktop/src/actions/agent/agent_runner_service.js
  - desktop/src/actions/agent/agent_streaming_adapter.js
  - desktop/src/actions/agent/agent_streaming_adapter.test.mjs
  - desktop/src/actions/agent/claude_usage_accounting.test.mjs
  - desktop/src/actions/agent/claude_usage_tracker.js
after: cf4b2996-457a-46ac-8121-58d3fb500cd8
---

When you restart a claude conversation (so after the app was restarted), then it can happen that the end of claude's turn is not properly detected. the agent is clearly ready, but the app still reports it as 'running' instead of 'waitingForInput' or ready.

this doesn't seem to happen with codex I think, only with claude and not always

## Current state

Streaming Claude conversations run through bidirectional `stream-json`. A continued conversation starts Claude with `--resume`, which is always used after an application restart when a saved Claude provider session is available.

`ClaudeStreamingAdapter` currently emits `turnCompleted` only for a root `result` frame. `handleTurnCompleted` then changes the conversation from `running` to `waitingForInput` and persists the turn boundary. Claude can intermittently emit the final root assistant message with `stop_reason: "end_turn"` without emitting the following `result` frame. Because the streaming process remains open for later input, process exit does not provide a fallback boundary and the conversation remains `running` indefinitely.

Codex is not affected because its app-server protocol provides an explicit `turn/completed` notification. Claude's context-usage request is also not the cause because that request already has a bounded timeout.

## Implementation details

* Keep a normal root Claude `result` frame as the preferred turn-completion signal.
* In `ClaudeStreamingAdapter`, treat a completed root assistant message with `stop_reason: "end_turn"` as a fallback completion candidate. Sub-agent messages and assistant messages ending in tool use must not qualify.
* Start a named, bounded grace-period timer for the candidate. Cancel it when the matching root `result` arrives or when later provider activity shows that the turn is still active.
* When the timer expires, emit one fallback `turnCompleted` event using the usage accumulated from assistant messages, clear the current turn state, and let the existing streaming event handler persist `waitingForInput`.
* Route normal and fallback completion through one single-shot turn-completion path. A late `result` may update the Claude usage baseline, but it must not emit another boundary, accumulate usage twice, or repeat persistence and status events.
* Clear the timer when the adapter session ends or resets. Record a diagnostic when fallback completion is used so future provider-protocol changes remain observable.
* Add focused adapter and runner tests for resumed Claude conversations. No renderer change is required because the existing state event already represents `waitingForInput` correctly.

## Acceptance criteria

* A resumed Claude turn that ends with a root assistant `end_turn` message but no `result` changes to `waitingForInput` after the grace period and persists that state.
* A normal Claude turn with a timely `result` follows the existing completion, context-usage, and token-accounting behavior.
* Tool-use messages, sub-agent messages, pending questions, and pending approvals do not trigger fallback completion.
* A late `result` after fallback completion does not duplicate status events, persisted boundaries, or token usage.
* The same streaming Claude conversation can accept a subsequent user turn after fallback completion.
* Codex completion behavior remains unchanged.
* The focused Claude streaming-adapter and agent-runner tests pass, and the affected desktop code passes linting.
