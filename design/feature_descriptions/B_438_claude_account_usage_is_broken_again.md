---
author: 
id: B_438
internalId: 990f26d1-4d35-4b1d-bd74-5f9f353c6197
title: claude account usage is broken again
status: ready
owner: 
affects:
agents:
  - design/activity/card__990f26d1-4d35-4b1d-bd74-5f9f353c6197.json
policy:
branch: b_438_claude_account_usage_is_broken_again
worktree: 1
changedFiles:
  - desktop/src/actions/agent/claude_usage_diagnostics.js
  - desktop/src/actions/agent/claude_usage_diagnostics.test.mjs
  - desktop/src/actions/agent/claude_usage_parsing.js
  - desktop/src/actions/agent/claude_usage_parsing.test.mjs
  - desktop/src/actions/agent/claude_usage_poller.js
  - desktop/src/actions/agent/claude_usage_poller.test.mjs
  - desktop/src/actions/agent/claude_usage_terminal.js
  - desktop/src/actions/agent/claude_usage_terminal.test.mjs
  - desktop/src/actions/agent/claude_usage_terminal_worker.js
---
This issue keeps recurring. Clearly our parser for this feature is far to restrict. Why is this again broken?

We need a better solution for this. I think we are currently doing a parse where we want an exact match and everything else fails. We should be more flexible in our parsing.

Also, we need to be informed through sentry when parses fail (1 time, not every parse)

## Current state

Claude CLI 2.1.346 adds the year to a reset date that falls in the next calendar year:

```text
Current session: 20% used · 1h 10m of 5h · resets Dec 28, 3:20pm (Europe/Brussels)
Current week (all models): 2% used · day 1 of 7 · resets Jan 3, 2027, 6pm (Europe/Brussels)
```

`RESET_CLAUSE_PATTERN` and `TERMINAL_RESET_PATTERN` in `claude_usage_parsing.js` only accept `Mon D, H[:MM]am|pm (Zone)`. When a line contains `resets` but the pattern does not match, `plainWindowCandidate` throws, the terminal fallback throws too, and `parseClaudeUsageOutput` returns `null` for the whole report. One unreadable reset therefore discards both usage percentages, and the application shows no Claude usage. With the output above, `isCompleteClaudeUsageReport` returns `true` and `parseClaudeUsageOutput` returns `null`.

B_413 and B_418 had the same root cause: any change in Claude's wording around the percentage or the reset rejects the entire report.

A Sentry error is already sent once per application run by `reportCompleteUsageParseFailure` in `claude_usage_diagnostics.js`, but only when the whole report fails. A report that is published with missing information is not reported.

## implementation details

* `claude_usage_parsing.js`:
  * Locate each window by its heading (`Current session`, `Current week (all models)`) in both the plain and the boxed format. Take the first `N% used` and the first `resets …` text belonging to that window, and ignore all other text around them.
  * Accept an optional year in the reset date: `Mon D[, YYYY], H[:MM]am|pm (Zone)`, and also the time-only form the boxed report uses. When the year is present, use it directly instead of choosing the nearest year.
  * An invalid or missing percentage still makes the window fail, and with it the report.
  * An unreadable reset no longer fails the report. The window gets `resetsAt: null`, and the unreadable reset text is collected.
  * `parseClaudeUsageOutput` returns `{ payload, unreadableResets }`, where `payload` keeps its current `{ windows }` shape (or `null`) and `unreadableResets` is a list of `{ id, text }`. The plain and boxed parsers share the window and reset logic instead of keeping two copies.
* Update the five `parseClaudeUsageOutput` call sites in `claude_usage_poller.js` and `claude_usage_terminal.js` to the new return shape. The published runtime payload stays unchanged.
* When a payload has unreadable resets, the stdout attempt and the pty result also provide the report screen (in the pty result, `reportScreen` is set together with `payload`).
* `claude_usage_diagnostics.js`: the existing once-per-run reporter handles both failure kinds with one shared flag, so the first parse failure of any kind creates the only Sentry event of the application run. The event message names the kind (`complete report could not be parsed` or `reset time could not be parsed`). The extra data includes the attempt, the report screen, and, for a reset failure, the unreadable reset texts.
* `ClaudeUsagePoller` reports a reset failure and still publishes the snapshot.
* Tests: add the output above as a regression fixture in `claude_usage_parsing.test.mjs`, plus an unknown reset format that still yields both percentages. Extend the poller and diagnostics tests to cover publishing with an unreadable reset and the single Sentry event per run.

## acceptance criteria

* The output above produces `five_hour` usage of 20 percent, which resets on Dec 28 2026 at 3:20pm in Europe/Brussels, and `weekly` usage of 2 percent, which resets on Jan 3 2027 at 6pm in Europe/Brussels.
* A window whose reset text cannot be read is published with its percentage and no reset time, and the other window is unaffected.
* Extra or reordered descriptive text around the percentage or the reset does not break parsing.
* Compact reports, descriptive reports, boxed terminal reports, reports without reset information, whole-hour reset times, repeated reports, and mojibake separators keep their current results.
* A report without a readable percentage for both windows still publishes nothing. Incomplete or unrelated output still creates no Sentry event.
* The first parse failure of either kind creates exactly one Sentry event per application run, with the attempt, the report screen, and the unreadable reset texts when there are any. Later failures during the same run create no further events and do not interrupt polling.
* Focused Claude usage parsing, poller, diagnostics, and terminal tests pass, and `npm run lint` passes in `desktop`.