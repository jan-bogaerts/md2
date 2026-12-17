---
author: 
id: B_402
internalId: ef44d280-d572-4b78-a674-0b17ae3b1d12
title: Error: Linked worktree has no changes to integrate
status: design
owner: 
affects:
agents:
  - design/activity/card__ef44d280-d572-4b78-a674-0b17ae3b1d12.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 164217713
sentryOrganization: elastetic
---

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