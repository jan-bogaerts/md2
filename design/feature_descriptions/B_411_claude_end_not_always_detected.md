---
author: 
id: B_411
internalId: 8b91af72-0d24-4a3c-9223-f53ab1635053
title: claude end not always detected
status: design
owner: 
affects:
agents:
  - design/activity/card__8b91af72-0d24-4a3c-9223-f53ab1635053.json
policy:
---

When you restart a claude conversation (so after the app was restarted), then it can happen that the end of claude's turn is not properly detected. the agent is clearly ready, but the app still reports it as 'running' instead of 'waitingForInput' or ready.

this doesn't seem to happen with codex I think, only with claude and not always