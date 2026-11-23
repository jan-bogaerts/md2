---
author: 
id: F_478
internalId: c18a4dbb-14a5-4000-8411-ca486ab96b88
title: complete release dialog feedback
status: ready
owner: 
affects:
agents:
  - design/activity/card__c18a4dbb-14a5-4000-8411-ca486ab96b88.json
policy:
branch: f_478_complete_release_dialog_feedback
worktree: 1
changedFiles:
  - app/src/components/hooks/use_release_completion_phase.ts
  - app/src/components/shell/menu/app_menu.test.tsx
  - app/src/components/shell/menu/app_menu.tsx
  - app/src/components/shell/project/complete_release_dialog.tsx
  - app/src/components/shell/project/project_dialogs.test.tsx
  - app/src/components/shell/project/use_project_toolbar_menu_actions.ts
  - app/src/services/release_operations.service.test.ts
  - app/src/services/release_operations.ts
---
we recently did some updates to some of the dialogs so they provide a better feedback then just a disabled dialog. see [F_476_integrate_into_project_dialog_feedback.md](design/releases/0.12.0/F_476_integrate_into_project_dialog_feedback.md).

We need to do a similar improvement to the 'complete release' dialog: show a spinner so the user knows a task is running and show what it is doing.

## Current state

`AppMenu` opens `CompleteReleaseDialog` after loading releasable branch candidates. The dialog owns the release name and selected branches. `useProjectToolbarMenuActions` owns a separate `isReleaseCompleting` boolean, calls `ProjectSessionService.completeRelease`, closes the dialog only on success, and clears the boolean when the promise settles.

`ProjectSessionService` exposes only its shared `isLoading` state. The dialog uses that value to disable branch selection and the primary action, but the release-name field, Cancel button, backdrop, and Escape dismissal remain active. It shows no spinner, status text, or changing action label. Closing the dialog does not cancel the running release.

`ReleaseOperations.completeRelease` flushes pending card edits, validates and locks release cards, loads assets and activity, calculates stats, prepares and commits archive moves, refreshes project data, optionally pushes, deletes selected local branches, commits cleared branch metadata, optionally pushes again, and releases the card lock. It publishes no progress. Existing errors are reported by `ProjectSessionService`; the release dialog remains open unless the user dismissed it while work was pending.

## implementation details

* Make `ReleaseOperations` the release-progress state owner. Add an `EventTarget`-backed `ReleaseCompletionPhase` snapshot with phases for preparing, collecting release data, committing the release, pushing the release, and cleaning selected branches. A phase is the named current step in one completion attempt.
* Set phases only at known workflow boundaries. Skip push feedback when automatic push is disabled and skip branch-cleanup feedback when no branches were selected. Do not claim finer storage or Git substeps that the current promises do not expose.
* Publish one scoped phase-change event, return the current phase as a primitive snapshot, and clear it in an outer `finally` after lock release on success or failure. Keep `ProjectSessionService.completeRelease`, its shared loading/error handling, and all direct `ReleaseOperations.completeRelease` call sites on their current signatures and behavior.
* Add a focused `useSyncExternalStore` hook for the release-completion phase. Use it in `useProjectToolbarMenuActions`; remove the component-owned `isReleaseCompleting` state and derive the busy value from the phase. Other users of `ProjectSessionState.isLoading` keep current behavior.
* Pass the phase to `CompleteReleaseDialog`. While active, show a theme-backed informational alert with an accessible `CircularProgress` and phase text. Show a small spinner in the primary button and use matching labels such as `Preparing...`, `Committing...`, `Pushing...`, and `Cleaning up...`.
* While a phase is active, disable the release name, branch checkboxes, Select all, Clear all, Complete release, and Cancel. Block backdrop and Escape dismissal by omitting the dialog close handler. Keep the dialog mounted until the promise settles.
* Preserve existing completion semantics: success closes the dialog; failure clears progress, reports the existing error through `dialogService`, leaves an undismissed dialog open, and restores its controls. Do not change release validation, archive contents, push policy, branch deletion, partial-completion behavior, or storage/desktop bridges.
* Add focused `ReleaseOperations` tests for phase values, event scope, conditional push/cleanup phases, ordering, and cleanup after success or failure. Add dialog and menu-action tests with deferred promises for immediate feedback, disabled dismissal, pending visibility, success closure, and failure recovery.

## acceptance criteria

* Starting release completion immediately shows an accessible spinner and text naming the current known phase.
* Feedback advances in workflow order. Automatic push and selected-branch cleanup appear only when those steps run.
* While completion is pending, the dialog remains visible and its release name, branch choices, buttons, backdrop, and Escape key cannot change or dismiss the workflow.
* Successful completion preserves archive moves, stats and usage updates, configured pushes, selected branch deletion, branch-metadata cleanup, card-lock release, and dialog closure.
* Failed completion clears progress, releases the card lock, reports the existing error, keeps an undismissed dialog open, and restores controls. Existing partial-completion behavior remains unchanged.
* Progress styling uses MUI theme values and matches the informational alert and button-spinner pattern used by the integrate-into-project dialog.
* Focused `ReleaseOperations`, `CompleteReleaseDialog`, and menu-action tests pass, and `npm run lint` passes.
