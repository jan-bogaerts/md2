---
author: 
id: B_437
internalId: 938fea82-324f-4757-b297-0f13d8a851ba
title: Error: Background project data failed to load - se
status: ready
owner: 
affects:
agents:
  - design/activity/card__938fea82-324f-4757-b297-0f13d8a851ba.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 170793521
sentryOrganization: elastetic
branch: b_437_error_background_project_data_failed_to_load_se
worktree: 2
changedFiles:
  - app/src/services/project/project_loading.test.ts
  - app/src/services/project/project_loading.ts
---

## Sentry issue

**Title:** Error: Background project data failed to load - search and history may be incomplete. Remote-control connection closed

**Message:** Background project data failed to load - search and history may be incomplete. Remote-control connection closed

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/170793521/)

**First seen:** 2026-12-25T12:05:14Z

**Last seen:** 2026-12-25T12:05:14Z

**Occurrences:** 1

**Release:** Not provided

**Environment:** production

**Culprit:** Not provided

**Event ID:** 6f067ee9d67a4af3aae49b51f85f4e28

### Application stack frames

- No application stack frames provided.

## Current state

The app opens active cards first, then loads the remaining project files and repository index in parallel. If the remote connection closes during the project file request, the app immediately reports a background load failure. The Sentry event does not explain why the connection closed.

Restoring the project watch resynchronizes file changes but skips the background load's completion steps. Search and history may remain incomplete.

## Implementation details

- In `app/src/services/project/project_loading.ts`, use `isRemoteControlConnectionError` to identify interrupted background reads. Defer the corresponding workspace and telemetry errors while reconnection is pending.
- When the project watch is restored, reuse the files and repository index fetched by `resynchronizeProjectAfterWatchRestore` to finish the interrupted load. Preserve normal watch reconciliation and the background merge rules for newer card edits.
- Check the project load token before applying recovery results. Clear pending recovery when the load succeeds, fails permanently, or is superseded.

## Acceptance criteria

- After a disconnect during background loading, active cards remain usable. Reconnecting restores search and history and marks the project fully loaded without a reload or a transient error report.
- Recovery preserves edits made during the interruption. Switching projects or reopening the same project discards stale results.
- If recovery fails, the app reports the failure. Errors unrelated to the connection still follow the existing reporting rules immediately.
- Regression tests in `project_loading.test.ts` cover successful recovery, stale results, and failed recovery.
