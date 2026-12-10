---
author: 
id: B_412
internalId: 770732bf-197c-4cd2-bc83-fb0625ead140
title: Error: Local Git project validation failed for "C:
status: ready
owner: 
affects:
agents:
  - design/activity/card__770732bf-197c-4cd2-bc83-fb0625ead140.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 167080650
sentryOrganization: elastetic
branch: b_412_error_local_git_project_validation_failed_for_c
worktree: 1
after: e2fe7b2e-6211-44e1-a057-607c94a74b2d
---
## Sentry issue

**Title:** Error: Local Git project validation failed for "C:\Users\janbo\Documents\md2\test": spawn git ENOENT

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/167080650/)

**First seen:** 2026-12-10T10:15:08Z

**Last seen:** 2026-12-10T10:15:08Z

**Occurrences:** 1

**Release:** desktop@1.0.0

**Environment:** production

**Culprit:** eie(desktop/renderer/assets/index-CnfiXCaT)

**Event ID:** 954b35c58ed84083a5c8842d5c72190f

### Application stack frames

* `app:///desktop/renderer/assets/index-CnfiXCaT.js:521:89677` — EventTarget.chooseLocalFolder
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:151:2423` — Ym
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:151:2275` — eie

The app ran on a fairly clean pc. git was not installed, no agents were installed either.

This error happened when trying to open a newly created (empty) folder. I think the system tried to run a git command which failed.

If so, we should strengthen the application: it should still work even if git is not available, similar like opening a project that is not a git repository. Features that are not possible, like worktrees, should be disabled.

## Current state

Opening a local folder always runs Git to resolve the repository root and branch. A folder outside a Git repository produces a typed error and the application offers to initialize it, but a missing Git executable produces `spawn git ENOENT`. That error is reported as a generic local project validation failure.

Local project storage depends on Git for repository file discovery, persistence, branches, and worktrees. Running a local project without Git is therefore not supported.

## Implementation details

* Add a typed `GIT_UNAVAILABLE_ERROR` bridge error. Classify `spawn git ENOENT` as Git unavailable only after confirming that the selected working directory exists. Keep the existing missing-directory diagnostic when the working directory does not exist.
* Preserve the error code and selected `rootPath` across Electron IPC through the shared bridge error envelope.
* Handle the typed error in `ProjectOpenFlowService` for folder selection, entered paths, recent projects, and startup restoration. Retain the selected path so the dialog can explain which project could not be opened.
* Add a dedicated project-open dialog state explaining that Git is required for local projects. Provide an **Install Git** action that opens [`https://git-scm.com/download/win`](https://git-scm.com/download/win) in the system browser, plus a cancel action. Tell the user to restart MD² after installing Git so the desktop process receives the updated `PATH`.
* Keep the existing Git initialization flow unchanged when Git is available but the selected folder is not a repository. Do not add a filesystem-only storage mode or disable individual Git features as part of this change.
* Add focused tests for missing-Git classification, bridge error transport, each local project entry path, the installation dialog, and the external installation link. Existing non-repository and missing-directory behavior must remain covered.

## Acceptance criteria

* Selecting or entering a local folder while Git is unavailable shows a clear Git-required dialog instead of `Local Git project validation failed` or `spawn git ENOENT`.
* Opening a recent local project or restoring the startup project while Git is unavailable shows the same dialog.
* The dialog identifies the selected folder, opens the official Git for Windows download page through the existing external-link handling, and tells the user to restart MD² after installation.
* Cancelling the dialog returns to local project selection without opening or modifying the folder.
* A missing selected folder is still reported as a missing working directory, not as a missing Git installation.
* When Git is installed, a non-repository folder still offers the existing Git initialization flow, and a valid repository opens normally.