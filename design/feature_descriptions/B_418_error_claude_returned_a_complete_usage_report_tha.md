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
after: c697092c-7609-4f01-a555-7aa96e8f34ce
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

## Current state

The error is an intentional diagnostic, not an unhandled parser exception. `ClaudeUsagePoller` reports it when `isCompleteClaudeUsageReport` recognizes both Claude usage windows but `parseClaudeUsageOutput` returns `null`. The poll continues, but it publishes no usage snapshot for that report.

The reporter already sends Sentry the polling attempt and a bounded `screenExcerpt`. However, `usageScreenExcerpt` keeps only the last 12 non-empty lines. Claude now renders Plugins, usage credits, session totals, and navigation instructions after the usage windows, so the captured excerpt contains those sections instead of the lines the parser rejected.

The Sentry importer also discards event extra data. `SentryIssueEvent`, `issueEvent`, and `buildSentryIssueMarkdown` retain the message and application stack frames but do not retain the diagnostic `attempt` or `screenExcerpt`. Imported cards therefore omit the excerpt even when Sentry received it.

The supplied excerpt does not contain the current-session or weekly usage lines, so it does not establish which parser rule failed. A parser change cannot be specified safely from the available evidence.

## implementation details

* Change Claude usage diagnostics to prefer a bounded report excerpt containing the `Current session` and `Current week (all models)` blocks. Include the percentage and reset lines belonging to each block. Keep the existing tail excerpt as the fallback when no usage report is present.
* Apply report-aware excerpting before the PTY worker returns its result, while the full terminal screen is still available. Keep the excerpt bounded by the existing line and character limits.
* Keep the stable Sentry error message and once-per-application deduplication. Continue attaching the polling attempt and the bounded excerpt as extra data so equivalent failures remain grouped together.
* Extend the Sentry event parser to read only the controlled `attempt` and `screenExcerpt` fields from the event's extra-data entry. Do not import arbitrary Sentry extra fields.
* Add the diagnostic fields to `SentryIssueEvent` and render them in the generated issue markdown when present. Existing events without these fields must retain their current markdown output.
* Do not change `parseClaudeUsageOutput` in this feature. Use the first captured parser-relevant report to define a separate parser fix with an exact regression fixture.
* Add focused tests for stdout and PTY excerpts with trailing Plugins, usage-credit, session, and navigation sections. Extend Sentry API and markdown tests for present, absent, malformed, and unrelated extra data.

## acceptance criteria

* A complete unparseable Claude usage report creates at most one Sentry event per application run and does not interrupt polling.
* The Sentry event contains the polling attempt and a bounded excerpt with both usage-window blocks, even when Claude renders additional sections after them.
* The excerpt remains within the existing 12-line and 600-character limits. A screen without usage-window headings retains the existing bounded-tail behavior.
* An imported card includes the controlled polling attempt and usage excerpt from the recommended Sentry event.
* Arbitrary Sentry extra fields are not imported, and events without the controlled fields produce the existing markdown without an empty diagnostics section.
* Claude usage parsing, payloads, cooldowns, stdout-to-PTY fallback, runtime events, and Sentry grouping remain unchanged.
* Focused Claude diagnostics, poller, terminal, Sentry API, and Sentry markdown tests pass. `npm run lint` passes in `desktop` and `app`.
