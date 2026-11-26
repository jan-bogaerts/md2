---
author: 
id: F_489
internalId: 09061db2-cfdc-4ba7-811d-65db1e3dca7c
title: for-each continue from last index
status: design
owner: 
affects:
agents:
  - design/activity/card__09061db2-cfdc-4ba7-811d-65db1e3dca7c.json
policy:
---

When an agent is running a for-each action, the user is able to stop the conversation. When he sends a new prompt, the loop continues. this is ok, but the loop seems to start from the original 'start from index' value, not from the index value at which the loop was stopped. this is not ok.

When the loop is stopped, the 'start from index' config value should automatically be set to the last fully run index position.