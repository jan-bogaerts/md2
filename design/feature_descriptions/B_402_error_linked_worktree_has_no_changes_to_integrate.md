---
author: 
id: B_402
internalId: ef44d280-d572-4b78-a674-0b17ae3b1d12
title: Error: Linked worktree has no changes to integrate
status: ready
owner: 
affects:
agents:
  - design/activity/card__ef44d280-d572-4b78-a674-0b17ae3b1d12.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 164217713
sentryOrganization: elastetic
branch: b_402_error_linked_worktree_has_no_changes_to_integrate
worktree: 1
changedFiles:
  - app/src/components/worktree_selector.test.tsx
  - app/src/data/data_types.ts
  - app/src/data/electron_data_bridge.ts
  - app/src/data/merge_conflict_types.ts
  - app/src/services/data/local_git_storage_service.node.test.ts
  - app/src/services/data/local_git_storage_service.ts
  - app/src/services/data/remote_control_storage_service.node.test.ts
  - app/src/services/data/remote_control_storage_service.ts
  - app/src/services/project/merge_conflict_service.node.test.ts
  - app/src/services/project/merge_conflict_service.ts
  - app/src/services/project/worktree_service.node.test.ts
  - app/src/services/project/worktree_service.ts
  - desktop/src/git/worktree_service.js
  - desktop/src/git/worktree_service.test.mjs
  - desktop/src/shell/local_bridge_dispatch.js
  - desktop/src/shell/local_bridge_dispatch.test.mjs
---

## Current state

The UI enables integration when the linked worktree has uncommitted changes or commits ahead of the project branch. Neither guarantees a net change. The desktop service throws the same error when no commits remain ahead after revalidation or rebase and when a squash merge stages no files. The Sentry trace does not identify which check triggered this event.

## Implementation details

- In `desktop/src/git/worktree_service.js`, return `{ status: 'noChanges' }` for both checks and refresh worktree status. Handle an empty squash before synchronizing the linked branch or entering error recovery.
- In `local_bridge_dispatch.js`, pass `noChanges` through without finalizing integration or recording activity. If conflict resolution leaves no changes, clear the resolved session and close the conflict dialog.
- Extend the integration and conflict continuation result types across the Electron bridge and local and remote storage. In the app services, use `dialogService.info` to show “There are no changes to integrate.” Keep branch deletion and card unassignment conditional on successful integration.

## Acceptance criteria

- Integration returns `noChanges` on a repeat attempt, when a rebase removes all outgoing commits, or when the commits cancel each other out.
- Card and project integrations refresh worktree status and show one informational message. No error is reported to Sentry.
- No integration commit or activity entry is created. The branch and card assignment remain intact even when deletion or unassignment was requested.
- An empty result after conflict resolution closes the session. Unresolved conflicts, successful integrations, and genuine Git failures retain their existing behavior.
- Regression tests cover both checks, conflict continuation, and the UI response. Update the existing repeat-integration test to expect `noChanges` instead of an exception.

## Sentry issue

**Title:** Error: Linked worktree has no changes to integrate

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/164217713/)

**First seen:** 2026-11-27T15:38:01Z

**Last seen:** 2026-11-27T15:38:01Z

**Occurrences:** 1

**Release:** desktop@0.12.1

**Environment:** production

**Culprit:** Wre(desktop/renderer/assets/index-uWHIILnx)

**Event ID:** b3e3cb00a530488ea34aefeebf7c4034

### Application stack frames

- `app:///desktop/renderer/assets/index-uWHIILnx.js:519:8917` — unknown function
- `app:///desktop/renderer/assets/index-uWHIILnx.js:521:41527` — async exe.integrateWorktree
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2555` — Kre
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2423` — rh
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2275` — Wre