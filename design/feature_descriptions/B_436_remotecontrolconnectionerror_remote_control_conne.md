---
author: 
id: B_436
internalId: b33ee36a-4cbe-4153-95e2-fcb0b667a5e4
title: RemoteControlConnectionError: Remote-control conne
status: new
owner: 
affects:
agents:
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 170793525
sentryOrganization: elastetic
after: f53b1ffc-d60f-445f-a270-76989f892ba7
---

## Sentry issue

**Title:** RemoteControlConnectionError: Remote-control connection closed

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/170793525/)

**First seen:** 2026-12-25T12:05:14Z

**Last seen:** 2026-12-25T12:05:14Z

**Occurrences:** 1

**Release:** Not provided

**Environment:** production

**Culprit:** H.e.getRemarkableMetadataContent(src/services/data/data_service)

**Event ID:** e46c5adc56b24dbaa1e0fde57841cf0f

### Application stack frames

- `/assets/index-Cc9yQWZu.js:28:1487` — WebSocket.r
- `../../src/services/data/data_service.ts:405:97` — H.e.scheduleRepositoryPathCommit
- `../../src/services/data/data_service.ts:453:5` — H.e.getRemarkableMetadataContent