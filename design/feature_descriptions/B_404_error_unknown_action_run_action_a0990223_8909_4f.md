---
author: 
id: B_404
internalId: c697092c-7609-4f01-a555-7aa96e8f34ce
title: Error: Unknown action run: action-a0990223-8909-4f
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__c697092c-7609-4f01-a555-7aa96e8f34ce.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 163442993
sentryOrganization: elastetic
after: 4b1d86dd-ca60-4118-8f30-5c70ae902f0c
branch: b_404_error_unknown_action_run_action_a0990223_8909_4f
worktree: 1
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

`ActionRun` publishes its terminal event before `ActionRunnerService.finalizeRun` removes the run from the active `runs` map. The renderer receives that event asynchronously, so a user command can reach the desktop process after the run has been removed but before the UI has stopped presenting it as active.

Run-control methods resolve the identifier only through the active map and throw `Unknown action run` when the run is absent. Recently completed results remain available in `recoveryRunResults`, but these methods do not use that information to distinguish a completed run from an invalid identifier. The renderer reports the resulting race as an unexpected application error through `dialogService` and Sentry.

## Implementation details

* Use the retained terminal recovery result to distinguish a recently completed run from an identifier that was never known.
* Make finish and cancel idempotent for a known terminal run. The requested outcome has already occurred, so these operations should complete without an error or another state change.
* Add a shared run-ended error code and return it for other commands that require an active run. Preserve `Unknown action run` for identifiers absent from both active and retained terminal state.
* Handle the coded error as expected stale UI state in the renderer. Allow the terminal run event to update the binding without showing an error or reporting the race to telemetry.
* Keep active-run execution, terminal event publication, result recovery, scheduling, and genuinely unknown-run validation unchanged.
* Add focused desktop tests for late finish, cancel, and active-only commands, plus a renderer test that verifies a run-ended response is not reported to Sentry.

## Acceptance criteria

* Finishing or cancelling a run immediately after it becomes terminal succeeds without an error or duplicate state change.
* A late active-only command returns the coded run-ended error, and the renderer waits for the terminal event without showing an error or reporting the race to telemetry.
* A random or expired run identifier still produces `Unknown action run`.
* Existing active-run behavior, terminal result recovery, schedules, and action history remain unchanged.
* The focused desktop and renderer tests pass, and linting passes.
