---
author: 
id: F_495
internalId: e2fe7b2e-6211-44e1-a057-607c94a74b2d
title: output capture of command actions
status: design
owner: 
affects:
agents:
  - design/activity/card__e2fe7b2e-6211-44e1-a057-607c94a74b2d.json
policy:
---

We can run command actions that open a command window instead of running it as a sub process.

The issue is: when they fail, we do capture that the command failed, but the window is already closed, so we don't know what the failure actually was.

2 options:

* capture the output somehow and show it in the popup
* or don't close the command window when done, but leave it open so user can see what happened