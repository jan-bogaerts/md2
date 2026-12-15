---
author: 
id: B_418
internalId: 69a8c464-3e22-44a1-b30a-3ee2d31ff10b
title: Error: Claude returned a complete usage report tha
status: design
owner: 
affects:
agents:
  - design/activity/card__69a8c464-3e22-44a1-b30a-3ee2d31ff10b.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 168250941
sentryOrganization: elastetic
---
## Sentry issue

**Title:** Error: Claude returned a complete usage report that could not be parsed

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/168250941/)

**First seen:** 2026-12-15T08:54:04Z

**Last seen:** 2026-12-15T08:54:05Z

**Occurrences:** 2

**Release:** desktop@1.0.2

**Environment:** production

**Culprit:** ClaudeUsagePoller.reportParseFailure(desktop.src.actions.agent:claude_usage_diagnostics)

**Event ID:** fc0f496f984f4cfba8b546bab2c0200d

### Application stack frames

* `app:///desktop/src/actions/agent/claude_usage_poller.js:135:13` — ClaudeUsagePoller.runPendingPoll
* `app:///desktop/src/actions/agent/claude_usage_poller.js:178:22` — ClaudeUsagePoller.poll
* `app:///desktop/src/actions/agent/claude_usage_diagnostics.js:59:23` — ClaudeUsagePoller.reportParseFailure

This is something new, we recently did some changes to that parser. seems bad idea not to include the actual string that failed parsing?