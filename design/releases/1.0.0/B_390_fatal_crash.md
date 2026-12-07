---
author: 
id: B_390
internalId: 65d25a3c-4bd9-4a08-b32c-74cd480ea019
title: fatal crash
status: ready
owner: 
affects:
agents:
  - design/releases/1.0.0/card__65d25a3c-4bd9-4a08-b32c-74cd480ea019.json
policy:
changedFiles:
  - desktop/src/actions/action/action_run.js
  - desktop/src/actions/action/action_run.test.mjs
  - desktop/src/shell/local_bridge_subscriptions.js
  - desktop/src/shell/local_bridge_subscriptions.test.mjs
  - desktop/src/shell/renderer_exit_diagnostics.js
  - desktop/src/shell/renderer_exit_diagnostics.test.mjs
after: dcf998eb-fc8f-468b-b928-0e63cb8b0fd4
---

while running a for-each loop, we got a fatal crash: the renderer was blank.

The desktop process was giving this error:

> Error sending from webFrameMain:  Error: Render frame was disposed before WebFrameMain could be accessed

The renderer had a lot of these errors:

> Encountered two children with the same key, 
>
> `submission-2a410c17-f7c7-455e-8851-a76748b57979`
>
> . Keys should be unique so that components maintain their identity across updates. Non-unique keys may cause children to be duplicated and/or omitted — the behavior is unsupported and could change in a future version.

Could it be that the conversation log had become too long and the action-popup could no longer render it properly?

## Current state

`ActionRun.executeAgentForEach` copies the original `runInput` into every record turn. When that input contains a `submissionId`, every turn passes the same ID to `AgentRunnerService`, which creates multiple user-message entries with that ID. The conversation renderer uses message IDs as React keys, so these entries produce the reported duplicate-key warnings and unsupported reconciliation behavior.

The transcript mounts every stable and evolving render group. A long conversation therefore increases DOM and Markdown-rendering work, but the available evidence does not establish that transcript length terminated the renderer. React duplicate-key warnings are not fatal by themselves.

The desktop `WebFrameMain was disposed` error occurs after the renderer is gone: an action-run subscription still attempts to send an event through its disposed frame. The desktop does not currently record Electron's `render-process-gone` reason, so the original termination cause cannot be distinguished from an out-of-memory condition or another Chromium failure.

## Implementation details

* Keep the submitted `submissionId` only on the first processed for-each record. Remove it from every later record input so `AgentRunnerService` generates a unique message ID for each automatic turn.
* Do not deduplicate entries in the renderer or change `AgentConversation.id`. Fix identity at the producer and preserve every loop prompt in canonical conversation order.
* Add desktop regression coverage for every for-each mode. Start with a `submissionId` and verify that only the first record receives it and that all generated conversation message IDs are unique.
* Register Electron `render-process-gone` handling for application windows and log the reason, exit code, and whether an action run was active. Do not include conversation content in the diagnostic.
* Before sending local-bridge subscription events, verify that the target `webContents` and frame are still available. Remove the subscription when the renderer is destroyed and do not report the resulting disposal race as the crash cause.
* Keep transcript virtualization or history paging outside this fix unless the new renderer-exit diagnostic confirms resource exhaustion from long conversations.

## Acceptance criteria

* A multi-record for-each run creates a unique ID for every user-message entry.
* The submission ID that starts the run identifies only the first processed record and is not reused by later records or batches.
* The action popup renders the complete for-each transcript without duplicate React key warnings.
* Existing for-each modes, start indexes, batching, continuation references, progress reporting, step-by-step behavior, and failure handling remain unchanged.
* Renderer termination records Electron's reason and exit code without recording prompt or conversation content.
* Action-run publication stops cleanly when its renderer is destroyed and does not emit `Render frame was disposed` errors.
* Focused desktop action-run and local-bridge tests pass.
