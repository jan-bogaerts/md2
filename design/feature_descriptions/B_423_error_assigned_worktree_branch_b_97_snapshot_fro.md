---
author: 
id: B_423
internalId: 2193a6d5-1a32-4859-a745-cb70c5b092fa
title: Error: Assigned worktree branch "b_97_snapshot_fro
status: ready
owner: 
affects:
agents:
  - design/activity/card__2193a6d5-1a32-4859-a745-cb70c5b092fa.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 169194008
sentryOrganization: elastetic
branch: b_423_error_assigned_worktree_branch_b_97_snapshot_fro
worktree: 1
changedFiles:
  - app/src/components/actions/agent/action_agent_prompt.tsx
  - app/src/components/actions/run/popup/action_popup.test.tsx
  - app/src/components/actions/run/popup/action_popup_operations.node.test.ts
  - app/src/components/actions/run/popup/action_popup_operations.ts
  - app/src/components/actions/run/popup/action_popup_run_controls.tsx
  - app/src/components/actions/run/popup/action_popup_runtime.ts
  - app/src/components/actions/run/popup/action_popup_session.tsx
  - app/src/components/actions/run/popup/action_popup_session_service.ts
  - app/src/components/actions/run/popup/action_popup_types.ts
  - app/src/services/project/worktree_service.node.test.ts
  - app/src/services/project/worktree_service.ts
  - app/src/test/action_popup_runtime_fixture.ts
after: 4d3ea740-2d4b-40c4-b8a8-1fc69648ef29
---
## Sentry issue

**Title:** Error: Assigned worktree branch "b_97_snapshot_from_360_video_failed" is unavailable. Select a worktree again.

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/169194008/)

**First seen:** 2026-12-18T12:20:01Z

**Last seen:** 2026-12-18T12:20:01Z

**Occurrences:** 1

**Release:** desktop@1.0.2

**Environment:** production

**Culprit:** rie(desktop/renderer/assets/index-DgixfneE)

**Event ID:** 035fdfc3033f4e3d8af47e0cbc620a9a

### Application stack frames

* `app:///desktop/renderer/assets/index-DgixfneE.js:151:42733` — async Hie.prepare
* `app:///desktop/renderer/assets/index-DgixfneE.js:736:46231` — async UUe
* `app:///desktop/renderer/assets/index-DgixfneE.js:151:2604` — aie
* `app:///desktop/renderer/assets/index-DgixfneE.js:151:2472` — Jm
* `app:///desktop/renderer/assets/index-DgixfneE.js:151:2324` — rie

this occured when I assigned a worktree from the card, then opened the action for that card without waiting for the worktree assignment to finish.

## Current state

`setCardWorktree` waits for the desktop to prepare the checkout before writing the branch to the card. The action popup can validate the previous assignment and start preparing a prompt during that interval. The reported timing suggests a race, but the exact sequence that caused the branch lookup to fail is unconfirmed.

## Implementation details

* Expose pending assignment by `cardInternalId` from `WorktreeService` using the existing reservations and card operation event. `isPreparingCard` also covers commits and other operations.
* Keep the popup open while assignment is pending. Show a loading state, defer prompt preparation and guard both the Run controls and the execution handler.
* When assignment finishes, rebuild the active popup’s context from the current card and revalidate it against the latest worktree records. Prepare the prompt only if validation succeeds and the user has no local edits.
* If assignment fails, surface the existing assignment error and do not automatically prepare a prompt against the primary checkout. Keep validation errors for genuinely unavailable branches.

## Acceptance criteria

* A regression test holds assignment open while the user opens the action. No prompt request, execution or unavailable-branch error occurs while waiting.
* After successful assignment, the popup prepares the prompt once for the assigned branch without reopening. Run uses the same branch.
* A failed assignment leaves the popup out of the loading state and reports the failure. A missing branch still blocks execution.
* Other cards remain usable. Closing the popup or switching cards while waiting prevents late completion from preparing the previous card’s prompt.
