---
author: 
id: B_418
internalId: 69a8c464-3e22-44a1-b30a-3ee2d31ff10b
title: Error: Claude returned a complete usage report tha
status: ready
owner: 
affects:
agents:
  - design/releases/1.1.1/card__69a8c464-3e22-44a1-b30a-3ee2d31ff10b.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 168250941
sentryOrganization: elastetic
changedFiles:
  - desktop/src/actions/agent/claude_usage_diagnostics.js
  - desktop/src/actions/agent/claude_usage_diagnostics.test.mjs
  - desktop/src/actions/agent/claude_usage_poller.js
  - desktop/src/actions/agent/claude_usage_poller.test.mjs
  - desktop/src/actions/agent/claude_usage_terminal.js
  - desktop/src/actions/agent/claude_usage_terminal.test.mjs
  - desktop/src/actions/agent/claude_usage_terminal_host.js
  - desktop/src/actions/agent/claude_usage_terminal_worker.js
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

The error is an intentional diagnostic, not a crash. `ClaudeUsagePoller` reports it once per application run when `isCompleteClaudeUsageReport` recognizes both usage windows but `parseClaudeUsageOutput` returns `null`. Polling continues without a usage snapshot for that report.

The two functions use different rules. The completeness check accepts `% used` anywhere in a line, while `parseTerminalWindow` requires it at the end of the line. `parseClaudeUsageOutput` also rejects the whole report when one reset line does not match its strict pattern, while the completeness check ignores reset lines. The captured excerpt shows Claude's new tabbed `/usage` screen, which most likely changed one of those lines.

The error has not recurred, so the failing line is unknown. The Sentry event only carried the 12-line tail excerpt, which on the new screen contains the Plugins, usage-credit, session, and navigation sections instead of the usage windows.

## implementation details

* Replace the `completeReport` flag in the terminal poll result with `reportScreen`: the full screen text when it holds a complete report, otherwise an empty string. This covers `claude_usage_terminal.js`, `claude_usage_terminal_worker.js`, and `claude_usage_terminal_host.js`.
* `ClaudeUsagePoller` passes `reportScreen` from the pty attempt, or the full stdout from the stdout attempt, to the parse-failure reporter.
* The reporter sends the screen as `reportScreen` extra data, with blank lines removed and capped at the first 8,000 characters. The tail excerpt stays unchanged for console failure records.
* Do not change `parseClaudeUsageOutput` in this card. When the error recurs, use the captured screen to fix the parser with an exact regression fixture.

## acceptance criteria

* A complete unparseable Claude usage report creates at most one Sentry event per application run and does not interrupt polling.
* The Sentry event contains the polling attempt and the full report screen, including the usage windows, even when Claude renders other sections after them.
* Console failure records keep the existing bounded tail excerpt.
* Claude usage parsing, payloads, cooldowns, stdout-to-PTY fallback, runtime events, and Sentry grouping remain unchanged.
* Focused Claude diagnostics, poller, and terminal tests pass, and lint passes in `desktop`.
