---
author: 
id: B_398
internalId: dc147c0a-7eb2-423c-b34b-399dca5d0b4c
title: Error: Command failed: git commit -m Add missing c
status: new
owner: 
affects:
agents:
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 164995031
sentryOrganization: elastetic
after: b3d4732c-6b1a-41d7-88bf-0347982fc7a9
---

## Sentry issue

**Title:** Error: Command failed: git commit -m Add missing card internal IDs

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/164995031/)

**First seen:** 2026-12-01T12:05:45Z

**Last seen:** 2026-12-01T12:11:10Z

**Occurrences:** 9

**Release:** desktop@0.12.1

**Environment:** production

**Culprit:** Wre(desktop/renderer/assets/index-uWHIILnx)

**Event ID:** ed77f6e1ffb34ed49e487f8dd6874e67

### Application stack frames

- `app:///desktop/renderer/assets/index-uWHIILnx.js:156:10633` — async e.flushPendingChanges
- `app:///desktop/renderer/assets/index-uWHIILnx.js:155:28229` — async Qse.flushPendingCommits
- `app:///desktop/renderer/assets/index-uWHIILnx.js:155:3338` — async Voe.flush
- `app:///desktop/renderer/assets/index-uWHIILnx.js:155:3574` — async Voe.commitActiveBatch
- `app:///desktop/renderer/assets/index-uWHIILnx.js:155:26081` — async Qse.commitFiles
- `app:///desktop/renderer/assets/index-uWHIILnx.js:155:25327` — async Qse.commitTrackingPaths
- `app:///desktop/renderer/assets/index-uWHIILnx.js:520:2851` — async Yye.track
- `app:///desktop/renderer/assets/index-uWHIILnx.js:519:8505` — async Dye.track
- `app:///desktop/renderer/assets/index-uWHIILnx.js:519:8917` — unknown function
- `app:///desktop/renderer/assets/index-uWHIILnx.js:521:43544` — async exe.commit
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2555` — Kre
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2423` — rh
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2275` — Wre