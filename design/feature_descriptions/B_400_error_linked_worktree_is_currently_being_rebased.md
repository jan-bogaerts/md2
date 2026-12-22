---
author: 
id: B_400
internalId: 598217eb-a3cb-4a1f-8ac6-c991a69bb308
title: Error: Linked worktree is currently being rebased:
status: design
owner: 
affects:
agents:
  - design/activity/card__598217eb-a3cb-4a1f-8ac6-c991a69bb308.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 164726151
sentryOrganization: elastetic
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