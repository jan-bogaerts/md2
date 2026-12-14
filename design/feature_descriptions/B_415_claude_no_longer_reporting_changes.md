---
author: 
id: B_415
internalId: b5c80716-c68e-4b16-baff-68926e03c359
title: claude no longer reporting changes
status: design
owner: 
affects:
agents:
  - design/activity/card__b5c80716-c68e-4b16-baff-68926e03c359.json
policy:
---

We did some recent changes to the cluade agent integration (account usage was updated, detecting the end of the turn, but also specifically about reporting the nr of changes) which seems to have broken something:

After running an action with a claude agent, we no longer see how many lines were changed, added and deleted.

What broke?