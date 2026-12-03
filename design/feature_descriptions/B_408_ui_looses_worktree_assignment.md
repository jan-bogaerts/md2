---
author: 
id: B_408
internalId: 1c4867f1-54ea-411c-b87d-39d8dfba5d49
title: ui looses worktree assignment
status: design
owner: 
affects:
agents:
  - design/activity/card__1c4867f1-54ea-411c-b87d-39d8dfba5d49.json
policy:
---

I think we an issue with stale data. here's what's happening:

* I assign a card to a worktree. the UI updates ok
* do something else, run an agent task for instance
* go back to the card and it no longer seems to be assigned to a worktree.
* close the app,
* open it again
* card is assigned to worktree again.

so the UI somehow reverts back to an older version of those card objects I think.

This did not happen in the past, so I think we did an optimization recently that destroyed something.