---
author: 
id: B_435
internalId: f53b1ffc-d60f-445f-a270-76989f892ba7
title: RemoteControlConnectionError: Remote-control conne
status: new
owner: 
affects:
agents:
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 170834119
sentryOrganization: elastetic
after: 16b0af8b-7bf2-4c9f-8d12-4a2cc919cc7f
---

## Sentry issue

**Title:** RemoteControlConnectionError: Remote-control connection closed

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/170834119/)

**First seen:** 2026-12-25T16:55:26Z

**Last seen:** 2026-12-25T16:55:26Z

**Occurrences:** 1

**Release:** Not provided

**Environment:** production

**Culprit:** H.e.importRemarkableImages(src/services/data/data_service)

**Event ID:** 4f9258f23245428db0c65e0ed0506474

### Application stack frames

- `/assets/index-Cc9yQWZu.js:28:1487` — WebSocket.r
- `../../src/services/data/data_service.ts:410:29` — H.e.queueIntegratedActivity
- `../../src/services/data/data_service.ts:455:42` — H.e.importRemarkableImages