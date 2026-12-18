---
author: 
id: B_421
internalId: 078e9e39-6153-442f-9a10-f9d5044715be
title: scheduled task did not see end of conversation
status: design
owner: 
affects:
agents:
  - design/activity/card__078e9e39-6153-442f-9a10-f9d5044715be.json
policy:
---

This was with a claude agent, we had problems in this area before: the system does not go to waitForInput but remains in 'running' even though the agent's state is clearly done: it's prompt is done, it is no longer producing events, it must have sent some kind of end of turn message that we ignored or did not process correctly.

Note: this was a scheduled task that was supposed to send the prompt once the agent's account-usage had reset.