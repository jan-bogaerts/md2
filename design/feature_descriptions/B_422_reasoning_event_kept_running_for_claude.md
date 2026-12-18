---
author: 
id: B_422
internalId: 4d3ea740-2d4b-40c4-b8a8-1fc69648ef29
title: reasoning event kept running for claude
status: design
owner: 
affects:
agents:
  - design/activity/card__4d3ea740-2d4b-40c4-b8a8-1fc69648ef29.json
policy:
---

Claude generated a reasoning event which remained at the state 'running' even though it was already followed by a task an an output and the conversation had switched to the 'waitingForInput' state. so something clearly went wrong.