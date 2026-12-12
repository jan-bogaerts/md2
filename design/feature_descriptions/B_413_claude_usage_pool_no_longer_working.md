---
author: 
id: B_413
internalId: e8185fb1-e77d-4372-b182-873f23cb32fb
title: claude usage pool no longer working
status: design
owner: 
affects:
agents:
  - design/activity/card__e8185fb1-e77d-4372-b182-873f23cb32fb.json
policy:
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