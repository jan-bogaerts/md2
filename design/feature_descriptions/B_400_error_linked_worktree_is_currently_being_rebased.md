---
author: 
id: B_400
internalId: 598217eb-a3cb-4a1f-8ac6-c991a69bb308
title: Error: Linked worktree is currently being rebased:
status: ready
owner: 
affects:
agents:
  - design/activity/card__598217eb-a3cb-4a1f-8ac6-c991a69bb308.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 164726151
sentryOrganization: elastetic
branch: b_400_error_linked_worktree_is_currently_being_rebased
worktree: 1
changedFiles:
  - desktop/src/actions/action/action_runner_service.js
  - desktop/src/actions/action/action_runner_service.test.mjs
  - desktop/src/actions/action/action_worktree_run_service.js
  - desktop/src/actions/action/action_worktree_run_service.test.mjs
---
## Sentry issue

**Title:** Error: Linked worktree is currently being rebased: C:\Users\janbo\Documents\dev\vidsy_workers\dev2. Finish or abort the rebase, then retry.

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/164726151/)

**First seen:** 2026-11-30T12:44:43Z

**Last seen:** 2026-11-30T12:44:43Z

**Occurrences:** 1

**Release:** desktop@0.12.1

**Environment:** production

**Culprit:** Wre(desktop/renderer/assets/index-uWHIILnx)

**Event ID:** 773996f3712a424ba1ed18b3361ad3ca

### Application stack frames

* `app:///desktop/renderer/assets/index-uWHIILnx.js:151:42300` — async Oie.prepare
* `app:///desktop/renderer/assets/index-uWHIILnx.js:736:46196` — async uUe
* `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2555` — Kre
* `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2423` — rh
* `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2275` — Wre

This seems to happen when updating the worktree (or assinging it) and in the mean time opening the action popup and selecting an action that needs a prompt to be prepared. the prompt does not get prepared correctly, the popup needs to be closed and opened again for the action's prompt to be loaded correctly.

Not certain what the problem here is, but the worktree is clearly already assigned to the card. Why should we not allow to prepare a prompt cause a git action is still running on the worktree?

## Current state

`ActionRunnerService.prepareActionPrompt` calls the same worktree resolver as action execution. During a rebase, Git can temporarily detach HEAD. The live branch check then rejects the assigned worktree. `ActionPromptDraft.prepare` marks the draft as failed and does not retry when the rebase ends.

## Implementation details

* For ordinary card and project prompts with an assigned worktree, use `WorktreeService.resolveCachedBranch(project, context.worktreeBranch)`. Use the matched record's path to expand `{{worktree-folder}}` and resolve diagram output paths without querying live Git state.
* Keep assignment checks and the existing handling of primary, sequence and merge-conflict checkouts. Preserve live branch and ownership checks when starting an action.

## Acceptance criteria

* During a rebase, selecting an action with a valid cached assignment loads an editable prompt in the open popup. Worktree paths point to the assigned checkout.
* Starting the action remains blocked during the rebase. Once the checkout is valid again, the user can run the edited prompt without reopening the popup.
* Missing, invalid or ambiguous assignments still produce a clear error. The app never substitutes the primary checkout or selects a worktree by display number.
* Regression tests cover prompt preparation during a rebase and verify that execution still validates the live checkout.
