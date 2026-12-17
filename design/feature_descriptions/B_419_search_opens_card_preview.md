---
author: 
id: B_419
internalId: 8e2968db-03ec-4d76-ba49-8ba3b6f4bc82
title: search opens card-preview
status: design
owner: 
affects:
agents:
  - design/activity/card__8e2968db-03ec-4d76-ba49-8ba3b6f4bc82.json
policy:
---
This is something that was incorrectly implemented by the LLMs: I have no idea where it comes from to show cards in a 'card preview' as a blocking dialog. This is totally wrong.

A search needs to open the card in a way that it also provides access to the conversation logs and actions that were run on it, and this in a non blocking way, using regular card popups.