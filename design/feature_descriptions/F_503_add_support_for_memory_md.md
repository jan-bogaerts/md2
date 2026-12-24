---
author: 
id: F_503
internalId: b1016392-ad47-4655-8940-128ae0b4b4df
title: add support for memory.md
status: design
owner: 
affects:
agents:
  - design/activity/card__b1016392-ad47-4655-8940-128ae0b4b4df.json
policy:
---

claude uses a file memory.md to store memory notes. Not certain yet where physically on disk. Also not certain how codex does this, but most likely also has something similar.

In list view, we already show a tree node with all the agent instruction files. This should be included in that list