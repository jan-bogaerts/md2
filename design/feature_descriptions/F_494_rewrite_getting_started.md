---
author: 
id: F_494
internalId: 252b7bb9-de5a-47f0-83d2-f656e50e4cd5
title: rewrite getting started
status: design
owner: 
affects:
agents:
  - design/activity/card__252b7bb9-de5a-47f0-83d2-f656e50e4cd5.json
policy:
branch: f_494_rewrite_getting_started
worktree: 2
---

* github token is almost never used. not part of getting started. move to a separate doc page
* list of special folders: not needed to know for getting started. move to separate doc page dedicated to this topic.
* md2.config.json: again super detail nobody uses, no value being here. this is a technical detail, move to page about technical details
* talk about create a card, open the action popup, assign to a worktree, run an action, view the diff, merge worktree in project. every part of this getting started can have a link to more detailed pages about the feature, like cards (different states, types, where to configure), diff: how to view it, from which different locations it is possible, options we have on the diff itself, worktrees: how to set up, how to use, merge conflicts,...