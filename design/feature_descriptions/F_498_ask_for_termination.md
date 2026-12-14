---
author: 
id: F_498
internalId: a595f206-e60b-4839-ad56-9b7a3f63cad5
title: ask for termination
status: ready
owner: 
affects:
agents:
  - design/activity/card__a595f206-e60b-4839-ad56-9b7a3f63cad5.json
policy:
after: 4b1d86dd-ca60-4118-8f30-5c70ae902f0c
branch: f_498_ask_for_termination
worktree: 2
changedFiles:
  - desktop/main.js
  - desktop/src/actions/agent/agent_runner_service.js
  - desktop/src/actions/agent/agent_runner_state.test.mjs
  - desktop/src/shell/close_coordinator.js
  - desktop/src/shell/close_coordinator.test.mjs
---

When the user tries to close the app and there are still agents running, first inform and ask the user that there are still agents running and if he really wants to quit. block the termination if the user cancels the operation.

## Current state

`CloseCoordinator` intercepts Electron window closes and application quits. It asks each renderer to flush pending changes, then `stopAndQuit()` stops every agent process through `AgentRunnerService.stopAll()` and exits. Users receive no warning before those agents are cancelled.

`AgentRunnerService.processes` is authoritative live-agent state in the Electron main process. A running agent means a provider process remains in this map, including a direct agent run, an agent started by an action, or a streaming agent waiting for input. Renderer running-agent lists are event-derived UI state and must not decide whether Electron may quit.

On Windows, closing the last window causes `window-all-closed` to request application quit. Handling last-window close as an ordinary window close would otherwise close the renderer before the quit confirmation can run.

## Implementation details

* Add an `AgentRunnerService` query that returns current running-agent count from `processes` without exposing or mutating the map.
* Give `CloseCoordinator` that query and a dependency that identifies whether closing a window will terminate the application. In `bindWindow()`, route last-window close on platforms where `window-all-closed` quits the app through the existing application-quit attempt. Continue treating a non-final window close, and a macOS window close that leaves the app running, as window close only.
* At start of application-quit attempt, before renderer flush requests, show one native Electron confirmation when running-agent count is greater than zero. State that agents are still running and quitting will stop them. Make `Cancel` safe default; cancellation ends quit attempt without closing windows, flushing for shutdown, or stopping agents.
* After confirmation, preserve existing flush, retry, `Quit Without Saving`, shutdown, telemetry, and force-exit-watchdog behavior. Repeated close or quit signals must share existing in-flight attempt and must not open duplicate confirmations.
* Keep browser `beforeunload` behavior unchanged. Browser renderers do not own Electron process termination.
* Extend `close_coordinator.test.mjs` for no-agent, confirm, cancel, repeated-request, and last-window routing cases. Extend agent-runner tests for running-agent count as processes start and close.

## Acceptance criteria

* Given no agent process is running, when user closes app, no agent warning appears and existing save-and-quit flow runs unchanged.
* Given one or more agent processes are running, when user closes last Windows window or otherwise requests application quit, one confirmation appears before pending-change flush or agent shutdown starts.
* Confirmation states that agents are still running and that quitting will stop them.
* When user cancels confirmation, application remains open, no agent is stopped, and no shutdown flush request is sent.
* When user confirms, existing pending-change flush completes before `stopAndQuit()` stops agents and exits. Existing retry, cancel-close, and `Quit Without Saving` choices remain available if flush fails.
* Repeated close or quit requests during same attempt produce one confirmation and one shutdown attempt.
* Closing one of multiple windows, or closing a macOS window without quitting application, does not warn about terminating agents.
