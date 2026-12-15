---
author: 
id: B_403
internalId: 62a28719-8dd7-41e8-bcc9-442e46f77cb9
title: Error: Worktree patch generation exceeded complexi
status: design
owner: 
affects:
agents:
  - design/activity/card__62a28719-8dd7-41e8-bcc9-442e46f77cb9.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 164179565
sentryOrganization: elastetic
---

## Sentry issue

**Title:** Error: Worktree patch generation exceeded complexity bound: vidsy_ai_electron/src/locales/fr/translation.json

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/164179565/)

**First seen:** 2026-11-27T13:00:17Z

**Last seen:** 2026-11-27T13:00:17Z

**Occurrences:** 1

**Release:** desktop@0.12.1

**Environment:** production

**Culprit:** Wre(desktop/renderer/assets/index-uWHIILnx)

**Event ID:** d6489aea5da8490a80eb12a246c42399

### Application stack frames

- `app:///desktop/renderer/assets/index-uWHIILnx.js:2561:125835` — async yYt.loadFile
- `app:///desktop/renderer/assets/index-uWHIILnx.js:2561:127029` — async xYt.loadFile
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2555` — Kre
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2423` — rh
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2275` — Wre