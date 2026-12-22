---
author: 
id: B_424
internalId: 7b36c868-c1b7-4592-b06d-15689083ad0e
title: Error: Cannot update a card that is not loaded: 60
status: new
owner: 
affects:
agents:
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 153288059
sentryOrganization: elastetic
after: f13bd463-28b4-41aa-b44c-8f31073069e9
---

## Sentry issue

**Title:** Error: Cannot update a card that is not loaded: 60a7a7ac-c615-4056-b8ca-f8d7d394a72d

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/153288059/)

**First seen:** 2026-12-21T13:56:06Z

**Last seen:** 2026-12-21T13:56:06Z

**Occurrences:** 1

**Release:** desktop@1.0.2

**Environment:** production

**Culprit:** Iye.requireCardByInternalId(desktop/renderer/assets/index-DgixfneE)

**Event ID:** 45dec641e21440528b1bbd260de076dc

### Application stack frames

- `app:///desktop/renderer/assets/index-DgixfneE.js:154:9845` — unknown function
- `app:///desktop/renderer/assets/index-DgixfneE.js:154:21624` — EventTarget.handleIncomingEvent
- `app:///desktop/renderer/assets/index-DgixfneE.js:154:29003` — EventTarget.handleEvent
- `app:///desktop/renderer/assets/index-DgixfneE.js:154:2314` — Qie
- `app:///desktop/renderer/assets/index-DgixfneE.js:156:4578` — Nce.addCardChangedFiles
- `app:///desktop/renderer/assets/index-DgixfneE.js:520:14950` — Object.requireCardByInternalId
- `app:///desktop/renderer/assets/index-DgixfneE.js:518:248184` — Iye.requireCardByInternalId