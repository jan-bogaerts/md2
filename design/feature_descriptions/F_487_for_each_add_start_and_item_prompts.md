---
author: 
id: F_487
internalId: 5c0dc6f7-bb95-4a76-a91e-d5015deb3ce5
title: for-each add start and item prompts
status: design
owner: 
affects:
agents:
  - design/activity/card__5c0dc6f7-bb95-4a76-a91e-d5015deb3ce5.json
policy:
---

In a loop, we don't always need to include the same text for every item.

A better approach would be to allow for a 'start' prompt, sent as the very first prompt of a conversation, so if the user configured the for-each loop to restart after x items, the first first prompt is also sent the first time for each new conversation.

the 'item' prompt is sent for every item after the first prompt.

for the rest, both prompts are the same.

for the ui: we currently have the input box. this should be split into 2 sections horizontally, with a splitter in between, so the splitter looks a bit in-line.