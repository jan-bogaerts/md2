---
author: 
id: B_404
internalId: c697092c-7609-4f01-a555-7aa96e8f34ce
title: Error: Unknown action run: action-a0990223-8909-4f
status: ready
owner: 
affects:
agents:
  - design/activity/card__c697092c-7609-4f01-a555-7aa96e8f34ce.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 163442993
sentryOrganization: elastetic
branch: b_404_error_unknown_action_run_action_a0990223_8909_4f
worktree: 1
changedFiles:
  - app/src/components/actions/run/action_version_dialog.test.tsx
  - app/src/components/actions/run/action_version_dialog.tsx
  - app/src/services/actions/action_run_registry.node.test.ts
  - app/src/services/actions/action_run_registry.submissions.node.test.ts
  - app/src/services/actions/action_run_registry.ts
  - desktop/src/actions/action/action_runner_service.js
  - desktop/src/actions/action/action_runner_service.test.mjs
  - shared/bridge_errors.d.mts
  - shared/bridge_errors.mjs
---

## Sentry issue

**Title:** Error: Unknown action run: action-a0990223-8909-4f7a-9267-e3dd5795c7e3

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/163442993/)

**First seen:** 2026-11-24T14:52:59Z

**Last seen:** 2026-11-24T14:52:59Z

**Occurrences:** 1

**Release:** desktop@0.12.0

**Environment:** production

**Culprit:** Hre(desktop/renderer/assets/index-BLSozgGC)

**Event ID:** 263801f7471d4764b9af68eccc579aa7

### Application stack frames

- `app:///desktop/renderer/assets/index-BLSozgGC.js:2552:933` — async wzt
- `app:///desktop/renderer/assets/index-BLSozgGC.js:156:13456` — async Cce
- `app:///desktop/renderer/assets/index-BLSozgGC.js:154:6899` — async Yie
- `app:///desktop/renderer/assets/index-BLSozgGC.js:151:2555` — Wre
- `app:///desktop/renderer/assets/index-BLSozgGC.js:151:2423` — ah
- `app:///desktop/renderer/assets/index-BLSozgGC.js:151:2275` — Hre

## Current state

The stack trace shows a bridge call that went through two async service functions: one in `action_run_registry.ts` and one in `electron_action_runner.ts`, called from popup code. The `Hre`, `ah` and `Wre` frames are `rehydrateBridgeError`, `unwrapBridgeResult` and `unwrapBridgePromise`, which only rethrow the desktop error. The user did not cancel the run, so the failing path is the popup restart: `runWithPrompt` → `restartElectronAction` → `actionRunRegistry.restartRun` → `bridge.restartActionRun`.

`runPopupAction` restarts instead of sending the message when the agent run is `waitingForInput`, has no pending question or approval, and its settings (model, agent, permission mode, thinking level or speed) changed while it was waiting. On the desktop side, `ActionRunnerService.restart` calls `requireRun(previousRunId)`, which throws `Unknown action run` when the previous run has already ended and `finalizeRun` has removed it from `runs`. The renderer still showed the run as waiting, because the terminal event had not reached it yet or the agent process had exited on its own. `runWithPrompt` catches the error and reports it through `reportActionError`, which shows an "Action run failed" dialog and sends the error to Sentry.

`finalizeRun` keeps the ended run's result in `recoveryRunResults` for `TERMINAL_RECOVERY_RETENTION_MS`, but `restart` does not consult it.

## Implementation details

* In `ActionRunnerService.restart`, when the previous run is not in `runs` but has an entry in `recoveryRunResults`, skip finishing it and use the retained result instead of awaiting `run.completion`.
* If that retained result is `completed`, start the new run directly. Otherwise, throw the same "could not be restarted after …" error as for an active run.
* Keep `Unknown action run` for run IDs found in neither `runs` nor `recoveryRunResults`.
* Keep the active-run restart path, `restartingRuns` guard, terminal event publication, and result recovery unchanged.
* Add desktop tests in `action_runner_service.test.mjs`: restarting a run that ended just before starts the new run, restarting a run that ended with a non-completed status throws the existing restart error, and restarting an unknown run ID still throws `Unknown action run`.

## Acceptance criteria

* Finishing or cancelling a run immediately after it becomes terminal succeeds without an error or duplicate state change.
* A late active-only command returns the coded run-ended error, and the renderer waits for the terminal event without showing an error or reporting the race to telemetry.
* A random or expired run identifier still produces `Unknown action run`.
* Existing active-run behavior, terminal result recovery, schedules, and action history remain unchanged.
* The focused desktop and renderer tests pass, and linting passes.
