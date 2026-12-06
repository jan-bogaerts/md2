---
author: 
id: F_456
internalId: b3d4732c-6b1a-41d7-88bf-0347982fc7a9
title: open non-git folder
status: new
owner: 
affects:
agents:
policy:
after: b6df6526-3cec-4077-a31e-03269835f435
---
When user selects a folder to open that is not yet a git repository, propose:

* to create a local git repository in that folder and provide an option to also commit all files in the folder as an initial commit
* or to open without git support. this disables a bunch of git related features like worktrees.