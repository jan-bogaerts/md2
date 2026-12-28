---
author: 
id: B_429
internalId: 5e4acf38-c08c-4b3f-9b2c-6052b6ecb827
title: Error: Data service storage is not initialized
status: new
owner: 
affects:
agents:
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 170352632
sentryOrganization: elastetic
after: 7b36c868-c1b7-4592-b06d-15689083ad0e
---

## Sentry issue

**Title:** Error: Data service storage is not initialized

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/170352632/)

**First seen:** 2026-12-23T10:56:26Z

**Last seen:** 2026-12-23T10:56:26Z

**Occurrences:** 1

**Release:** desktop@1.1.0

**Environment:** production

**Culprit:** e.requireDependencies(desktop/renderer/assets/index-BWUhya12)

**Event ID:** 989dc18724974b949e0f6a4173dd6f52

### Application stack frames

- `app:///desktop/renderer/assets/index-BWUhya12.js:155:8480` — EventTarget.setViewed
- `app:///desktop/renderer/assets/index-BWUhya12.js:155:6937` — pse
- `app:///desktop/renderer/assets/index-BWUhya12.js:520:11924` — e.scheduleRepositoryPathCommit
- `app:///desktop/renderer/assets/index-BWUhya12.js:521:1014` — e.requireDependencies