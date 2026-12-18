---
author: 
id: B_423
internalId: 2193a6d5-1a32-4859-a745-cb70c5b092fa
title: Error: Assigned worktree branch "b_97_snapshot_fro
status: design
owner: 
affects:
agents:
  - design/activity/card__2193a6d5-1a32-4859-a745-cb70c5b092fa.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 169194008
sentryOrganization: elastetic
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