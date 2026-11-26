---
author: 
id: B_384
internalId: 9d2ad4d1-b2fd-4210-b305-b8934d38261a
title: for-each start index disgarded
status: design
owner: 
affects:
agents:
  - design/activity/card__9d2ad4d1-b2fd-4210-b305-b8934d38261a.json
policy:
---

When a for-each loop is configured as 'at end' to start a new conversation, several things appear to go wrong: a new conversation seems to always be started and the start index is ignored and reset to 0.

Both are wrong. when a prompt is sent and it is to start a loop, don't drop the start index and don't start a new conversation.

'at end' is for that: what happens at the end of the prompt, not at the start.