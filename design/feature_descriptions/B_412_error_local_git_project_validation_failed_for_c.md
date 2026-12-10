---
author: 
id: B_412
internalId: 770732bf-197c-4cd2-bc83-fb0625ead140
title: Error: Local Git project validation failed for "C:
status: design
owner: 
affects:
agents:
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 167080650
sentryOrganization: elastetic
---

## Sentry issue

**Title:** Error: Local Git project validation failed for "C:\Users\janbo\Documents\md2\test": spawn git ENOENT

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/167080650/)

**First seen:** 2026-12-10T10:15:08Z

**Last seen:** 2026-12-10T10:15:08Z

**Occurrences:** 1

**Release:** desktop@1.0.0

**Environment:** production

**Culprit:** eie(desktop/renderer/assets/index-CnfiXCaT)

**Event ID:** 954b35c58ed84083a5c8842d5c72190f

### Application stack frames

- `app:///desktop/renderer/assets/index-CnfiXCaT.js:521:89677` — EventTarget.chooseLocalFolder
- `app:///desktop/renderer/assets/index-CnfiXCaT.js:151:2423` — Ym
- `app:///desktop/renderer/assets/index-CnfiXCaT.js:151:2275` — eie