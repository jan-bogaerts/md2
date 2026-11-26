---
author: 
id: B_387
internalId: 9cf5692d-8b72-48a8-ae86-2c26fa04cfd1
title: for-each does not remember position
status: design
owner: 
affects:
agents:
policy:
---

I think this has been reported before: when a for-each is stopped, we still want to keep it's position within the list. it is lost now. The progress bar should continue to show the position even after it has been stopped. This is ok after reloading the conversation, but not after just stopping it. so it is stored, but the UI is not updated correctly?