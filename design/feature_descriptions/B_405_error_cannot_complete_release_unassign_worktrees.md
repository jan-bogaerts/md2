---
author: 
id: B_405
internalId: 03ccbc4f-ded8-4577-9db6-f93dc0ac7366
title: Error: Cannot complete release. Unassign worktrees
status: ready
owner: 
affects:
agents:
  - design/activity/card__03ccbc4f-ded8-4577-9db6-f93dc0ac7366.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 144015950
sentryOrganization: elastetic
after: 065258eb-e199-4953-8e87-a46ca3ce44c9
branch: b_405_error_cannot_complete_release_unassign_worktrees
worktree: 1
changedFiles:
  - app/src/services/project/project_session_service.service.test.ts
  - app/src/services/project/project_session_service.ts
  - app/src/services/release_blocked_by_assigned_worktrees_error.ts
  - app/src/services/release_operations.service.test.ts
  - app/src/services/release_operations.ts
---

## Current state

Release preparation and release completion intentionally stop when a card in the final column still has an assigned worktree. `requireNoAssignedWorktrees()` reports the affected card IDs in a useful user-facing message.

The guard throws a generic `Error`. `ProjectSessionService.withLoading()` therefore sends it through `dialogService.error()`, which displays the message and reports the expected condition to Sentry. The existing running-actions release guard already uses a dedicated error type and `dialogService.displayError()` to show the block without reporting it.

## Implementation details

* Add a dedicated error type for release blocks caused by assigned worktrees. It must preserve the current message and affected card IDs.
* Throw the dedicated error from `requireNoAssignedWorktrees()`. Both existing call sites, release preparation and release completion, must keep the same blocking behavior.
* Update `ProjectSessionService.withLoading()` to handle this error as an expected user-facing release block through `dialogService.displayError()`, alongside `ReleaseBlockedByRunningActionsError`.
* Keep unexpected release preparation and completion errors routed through `dialogService.error()` and Sentry.
* Add tests for the dedicated error classification and the absence of Sentry reporting. Keep the existing release-operation coverage for blocking assigned worktrees.

## Acceptance criteria

* Opening the release dialog is blocked when a final-column card has an assigned worktree.
* Completing a release is blocked when a final-column card has an assigned worktree.
* The user-visible error lists the affected card IDs and retains the current wording.
* The assigned-worktree release block is not reported to Sentry.
* Unexpected release preparation and completion failures continue to be reported to Sentry.
* Cards outside the final column do not block release preparation or completion because of assigned worktrees.

## Sentry issue

**Title:** Error: Cannot complete release. Unassign worktrees from cards: F_322.

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/144015950/)

**First seen:** 2026-11-23T13:34:12Z

**Last seen:** 2026-11-23T13:34:12Z

**Occurrences:** 1

**Release:** desktop@0.12.0

**Environment:** production

**Culprit:** fye(desktop/renderer/assets/index-BLSozgGC)

**Event ID:** 975e71e556004378885c6d4667b4f0cc

### Application stack frames

- `app:///desktop/renderer/assets/index-BLSozgGC.js:28:1487` — HTMLDivElement.r
- `app:///desktop/renderer/assets/index-BLSozgGC.js:11:28328` — Sf
- `app:///desktop/renderer/assets/index-BLSozgGC.js:11:28507` — Cf
- `app:///desktop/renderer/assets/index-BLSozgGC.js:10:127803` — qu
- `app:///desktop/renderer/assets/index-BLSozgGC.js:10:15085` — Qt
- `app:///desktop/renderer/assets/index-BLSozgGC.js:10:131579` — unknown function
- `app:///desktop/renderer/assets/index-BLSozgGC.js:10:126573` — Vu
- `app:///desktop/renderer/assets/index-BLSozgGC.js:561:27911` — o
- `app:///desktop/renderer/assets/index-BLSozgGC.js:2576:18869` — ie
- `app:///desktop/renderer/assets/index-BLSozgGC.js:2575:182713` — Object.openReleaseDialog
- `app:///desktop/renderer/assets/index-BLSozgGC.js:521:82983` — EventTarget.getReleaseBranchCandidates
- `app:///desktop/renderer/assets/index-BLSozgGC.js:521:84695` — EventTarget.withLoading
- `app:///desktop/renderer/assets/index-BLSozgGC.js:521:83039` — unknown function
- `app:///desktop/renderer/assets/index-BLSozgGC.js:519:959` — yye.getReleaseBranchCandidates
- `app:///desktop/renderer/assets/index-BLSozgGC.js:518:246387` — fye
