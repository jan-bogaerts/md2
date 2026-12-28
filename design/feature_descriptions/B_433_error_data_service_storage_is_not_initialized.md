---
author: 
id: B_433
internalId: 79661562-bd29-4dd5-b71f-70973f096e88
title: Error: Data service storage is not initialized
status: new
owner: 
affects:
agents:
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 170958024
sentryOrganization: elastetic
after: 5e4acf38-c08c-4b3f-9b2c-6052b6ecb827
---

## Sentry issue

**Title:** Error: Data service storage is not initialized

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/170958024/)

**First seen:** 2026-12-26T11:53:30Z

**Last seen:** 2026-12-26T11:53:40Z

**Occurrences:** 2

**Release:** Not provided

**Environment:** production

**Culprit:** vbe(src/services/remarkable/remarkable_import_service)

**Event ID:** 81bd154144c149b1a0806ad029b27722

### Application stack frames

- `../../src/services/actions/action_run_registry.ts:444:5` — new Wh
- `../../src/services/actions/action_run_registry.ts:360:34` — gae
- `../../src/services/remarkable/remarkable_import_service.ts:78:97` — gbe
- `../../src/services/remarkable/remarkable_import_service.ts:142:48` — vbe