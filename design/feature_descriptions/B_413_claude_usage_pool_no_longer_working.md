---
author: 
id: B_413
internalId: e8185fb1-e77d-4372-b182-873f23cb32fb
title: claude usage pool no longer working
status: ready
owner: 
affects:
agents:
  - design/activity/card__e8185fb1-e77d-4372-b182-873f23cb32fb.json
policy:
branch: b_413_claude_usage_pool_no_longer_working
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
  - desktop/src/actions/agent/claude_usage_terminal_host.js
  - desktop/src/actions/agent/claude_usage_terminal_worker.js
  - desktop/src/integrations/telemetry.js
  - desktop/src/integrations/telemetry.test.mjs
after: 2fbc2499-c1ce-43d4-9ac6-d6a0634e9846
---

There is no usage report in the application, yet we got this log in the debugger:

> \[claude:usage-poll] {
> attempt: 'stdout',
> cwd: 'C:\Users\janbo\Documents\dev\md2',
> elapsedMs: 2774,
> executable: 'C:\Program Files\nodejs\claude.cmd',
> reason: 'stdout-unparsed',
> timestamp: '2026-12-12T15:21:10.500Z',
> screenExcerpt: 'You are currently using your subscription to power your Claude Code usage\n' +
> 'Current session: 19% used · 1h 31m of 5h · resets Dec 12, 7:50pm (Europe/Brussels)\n' +
> 'Current week (all models): 45% used · day 6 of 7 · resets Dec 13, 6pm (Europe/Brussels)\n' +
> "What's contributing to your usage?\n" +
> 'Approximate · sessions on this machine only · shares overlap\n' +
> 'Last 24h · 81 requests · 3 sessions\n' +
> '  69%  Start fresh when you switch tasks · run /clear\n' +
> '  14%  Compact before you step away · run /compact\n' +
> 'Last 7d · 1433 requests · 29 sessions\n' +
> '  49%  Start fresh when you switch tasks · run /clear'
> }

so we did get some value, but it seems we were not able to read it correctly perhaps?

things to do:

* find cause
* fix issue
* add a sentry error if we have a result but a parse error

## Current state

Claude now adds descriptive text between each usage percentage and its reset clause. The reported lines contain `1h 31m of 5h` for the current session and `day 6 of 7` for the current week.

`parseClaudeUsageOutput` only accepts the older compact format, where `% used` is followed immediately by the reset clause or the line ends. It therefore returns `null` for the complete report shown above. Both the stdout poll and PTY fallback use this parser, so neither can publish a usage snapshot and the application shows no Claude usage.

Current tests cover the compact and boxed terminal formats but not the new descriptive segments. Parse failures are reduced to `null` and console warnings; complete unparseable reports are not sent to Sentry.

## implementation details

* Update `claude_usage_parsing.js` to parse the percentage and reset clause independently. Allow optional provider-owned descriptive segments between them without storing those descriptions. Preserve compact lines, lines without reset information, boxed terminal output, repeated reports, percentage validation, and timezone conversion.
* Distinguish incomplete or unrelated output from a complete Claude usage report that contains both expected usage windows but cannot be parsed. Partial PTY redraws must remain inconclusive rather than becoming errors.
* Send one Sentry error on the first complete but unparseable usage report during an application run. Suppress the same error from every later poll, account, and stdout or PTY attempt until the application restarts. Include the first failing attempt and bounded screen excerpt, and keep telemetry failures from affecting polling.
* Keep existing stdout-to-PTY fallback behavior, cooldowns, process deadlines, account-scoped runtime events, usage payload shape, and renderer services unchanged.
* Add the reported output to `claude_usage_parsing.test.mjs`. Extend focused poller and terminal tests for successful publication, incomplete output, complete parse failure, Sentry deduplication, and bounded diagnostic content.

## acceptance criteria

* The reported Claude output produces `five_hour` usage of 19 percent and `weekly` usage of 45 percent with the correct reset timestamps.
* A successfully parsed stdout or PTY report publishes the existing usage snapshot and appears in the application.
* Compact reports, boxed terminal reports, reports without reset information, whole-hour reset times, repeated reports, and mojibake separators retain their current behavior.
* Incomplete or unrelated output does not create a Sentry error.
* The first complete usage report that cannot be parsed creates one Sentry error with the attempt and a bounded excerpt. Later parse failures during the same application run create no additional Sentry errors and do not interrupt later polls.
* Focused Claude usage parsing, poller, and terminal tests pass, and `npm run lint` passes in `desktop`.
