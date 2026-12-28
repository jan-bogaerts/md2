---
author: 
id: B_434
internalId: 16b0af8b-7bf2-4c9f-8d12-4a2cc919cc7f
title: Error: Remote method updateActionConversationViewe
status: new
owner: 
affects:
agents:
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 170836034
sentryOrganization: elastetic
after: 79661562-bd29-4dd5-b71f-70973f096e88
---

## Sentry issue

**Title:** Error: Remote method updateActionConversationViewed failed: read only

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/170836034/)

**First seen:** 2026-12-25T17:09:09Z

**Last seen:** 2026-12-25T17:11:32Z

**Occurrences:** 13

**Release:** Not provided

**Environment:** production

**Culprit:** H.e.listAgentConversations(src/services/data/data_service)

**Event ID:** 8ffc49c9f3e3496787073d0eb1fb072c

### Application stack frames

- `<anonymous>:2:810` — unknown function
- `/assets/index-Cc9yQWZu.js:28:1487` — window.WebSocket.r
- `../../src/services/data/data_service.ts:403:46` — H.e.scheduleRepositoryPathCommit
- `../../src/services/data/data_service.ts:439:5` — H.e.hasPendingFile
- `../../src/services/data/data_service.ts:449:5` — H.e.getRemarkableMetadataContent
- `../../src/services/data/data_service.ts:327:68` — H.e.listAgentConversations
- `../../src/services/data/markdown_parsing_service.ts:614:59` — Bm.setWorktree
- `<anonymous>:2:810` — unknown function
- `/assets/index-Cc9yQWZu.js:28:1487` — window.WebSocket.r
- `../../src/services/data/data_service.ts:403:46` — H.e.scheduleRepositoryPathCommit
- `../../src/services/data/data_service.ts:439:5` — H.e.hasPendingFile
- `../../src/services/data/data_service.ts:449:5` — H.e.getRemarkableMetadataContent
- `../../src/services/data/data_service.ts:327:68` — H.e.listAgentConversations