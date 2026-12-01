---
author: 
id: B_401
internalId: 006aa070-18d9-459f-b952-dddb3c46f9ef
title: Error: Linked worktree has no changes to integrate
status: new
owner: 
affects:
agents:
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 164217738
sentryOrganization: elastetic
after: 598217eb-a3cb-4a1f-8ac6-c991a69bb308
---

## Sentry issue

**Title:** Error: Linked worktree has no changes to integrate

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/164217738/)

**First seen:** 2026-11-27T15:38:08Z

**Last seen:** 2026-11-27T15:38:08Z

**Occurrences:** 1

**Release:** desktop@0.12.1

**Environment:** production

**Culprit:** Wre(desktop/renderer/assets/index-uWHIILnx)

**Event ID:** f96e8798fd884af591919ed212569a36

### Application stack frames

- `app:///desktop/renderer/assets/index-uWHIILnx.js:736:80192` — async onIntegrate
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:14111` — async EventTarget.integrateCardWorktree
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:23264` — async EventTarget.integrateWithPrimaryReview
- `app:///desktop/renderer/assets/index-uWHIILnx.js:519:8505` — async Dye.track
- `app:///desktop/renderer/assets/index-uWHIILnx.js:519:8917` — unknown function
- `app:///desktop/renderer/assets/index-uWHIILnx.js:521:41527` — async exe.integrateWorktree
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2555` — Kre
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2423` — rh
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2275` — Wre