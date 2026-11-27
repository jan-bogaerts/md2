---
author: 
id: B_392
internalId: 738ccf12-efd6-4878-b37d-fbe9bda35c8a
title: for each loop not fully stopped
status: design
owner: 
affects:
agents:
  - design/activity/card__738ccf12-efd6-4878-b37d-fbe9bda35c8a.json
policy:
---

A for-each loop ran until the end, final record was processed. the progress bar disappeared, the action popup was in the correct state, but the action button on the cards is still spinning. it didn't appear to get notified that the operation was done while the progress bar just below was updated.