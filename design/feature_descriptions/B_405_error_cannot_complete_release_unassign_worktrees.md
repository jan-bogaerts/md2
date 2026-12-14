---
author: 
id: B_405
internalId: 03ccbc4f-ded8-4577-9db6-f93dc0ac7366
title: Error: Cannot complete release. Unassign worktrees
status: design
owner: 
affects:
agents:
  - design/activity/card__03ccbc4f-ded8-4577-9db6-f93dc0ac7366.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 144015950
sentryOrganization: elastetic
after: 065258eb-e199-4953-8e87-a46ca3ce44c9
---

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