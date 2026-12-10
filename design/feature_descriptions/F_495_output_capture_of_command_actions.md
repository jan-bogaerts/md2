---
author: 
id: F_495
internalId: e2fe7b2e-6211-44e1-a057-607c94a74b2d
title: output capture of command actions
status: ready
owner: 
affects:
agents:
  - design/activity/card__e2fe7b2e-6211-44e1-a057-607c94a74b2d.json
policy:
branch: f_495_output_capture_of_command_actions
worktree: 2
changedFiles:
  - desktop/src/actions/action/action_command_executor.js
  - desktop/src/actions/action/action_command_executor.test.mjs
---

We can run command actions that open a command window instead of running it as a sub process.

The issue is: when they fail, we do capture that the command failed, but the window is already closed, so we don't know what the failure actually was.

2 options:

* capture the output somehow and show it in the popup
* or don't close the command window when done, but leave it open so user can see what happened

## Current state

`showCommandWindow: true` selects `runCommandInWindow` in `desktop/src/actions/action/action_command_executor.js`. It starts a detached process with a visible Windows console and inherited standard streams, waits for that process to close, and returns its exit code with empty `stdout` and `stderr` values.

The visible runner therefore reports success or failure but deliberately captures no output. The action popup receives only the exit code, and command history persists an empty output value. When a failing command exits, Windows closes its console before the user can read the failure details. The `build` action currently uses this execution mode.

## implementation details

* Keep output capture unchanged. A visible command continues writing directly to its console and continues returning empty `stdout` and `stderr` values.
* Change only `runCommandInWindow`. Create a temporary `.cmd` wrapper that runs the resolved command, stores its exit code immediately afterward, calls `pause` only when that exit code is non-zero, and exits with the stored code.
* Launch the wrapper in the existing detached, visible Windows console. Successful commands close normally. Failed commands remain visible at the `pause` prompt until the user presses a key, after which the action completes with the original failure exit code.
* Keep the existing cancellation behavior. Cancelling the action must terminate the visible process tree even while the wrapper is paused.
* Remove the temporary wrapper after success, failure, cancellation, or a spawn error. Do not write it into the repository or worktree.
* Keep action events, popup rendering, history persistence, placeholder resolution, Git-root validation, and hidden command execution unchanged.
* Extend `action_command_executor.test.mjs` with successful, failed, cancelled, and spawn-error visible commands. Verify conditional pausing, original exit-code preservation, process-tree termination, and temporary-file cleanup.

## acceptance criteria

* A visible command that exits with code `0` closes its command window without pausing and completes successfully.
* A visible command that exits with a non-zero code remains open and shows its existing console output plus a pause prompt.
* After the user dismisses the pause prompt, the command window closes and the action reports the command's original non-zero exit code.
* Cancelling a paused command terminates its process tree and reports the action as cancelled.
* Temporary wrapper files are removed after every terminal path, including spawn failure and cancellation.
* Hidden command actions retain their current streamed output and history behavior. Visible command actions continue to persist no captured output.
* Placeholder resolution, Git-root validation, action chaining, and the existing generic popup status remain unchanged.
* Focused command-executor tests pass, and `npm run lint` passes.
