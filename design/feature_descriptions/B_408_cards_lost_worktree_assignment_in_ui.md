---
author: 
id: B_408
internalId: 2e4904b4-4ca3-4f15-9ef5-2035244c75ad
title: cards lost worktree assignment in UI
status: design
owner: 
affects:
agents:
  - design/activity/card__2e4904b4-4ca3-4f15-9ef5-2035244c75ad.json
policy:
---

We have a save or UI update bug where old data leaks back into the UI.

What happened:

* I assigned 2 cards to 2 different worktrees.
* moved another card from 1 column to another (card was already assigned to a worktree.
* all of a sudden, the 2 cards no longer showed that they were assigned to a worktree.&#x20;
* I closed the app and opened it again
* now the 2 cards show the correct worktree assignment again

so something triggered a ui update with stale data I think.