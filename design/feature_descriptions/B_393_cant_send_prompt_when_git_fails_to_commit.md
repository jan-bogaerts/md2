---
author: 
id: B_393
internalId: f15847fa-e21d-461f-a3d1-03cdd9487e46
title: cant send prompt when git fails to commit
status: design
owner: 
affects:
agents:
  - design/activity/card__f15847fa-e21d-461f-a3d1-03cdd9487e46.json
policy:
---

There was a problem with the git repo (merge conflict) which was blocking the commit batcher with the error:

> Command failed: git commit -m Add missing card internal IDs error: Committing is not possible because you have unmerged files. hint: Fix them up in the work tree, and then use 'git add/rm <file>' hint: as appropriate to mark resolution and make a commit. fatal: Exiting because of an unresolved conflict.

Then, tried to send a prompt to an agent from the project-agent's popup but that failed as well cause the save failed, not because files could not be saved but because of the commit that failed.&#x20;

this is an invalid reason. just because the commit fails, doesn't mean we can't do anything else.