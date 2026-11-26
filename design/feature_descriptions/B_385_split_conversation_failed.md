---
author: 
id: B_385
internalId: 8d4835a4-6318-4414-a347-ec88f87534aa
title: split conversation failed
status: design
owner: 
affects:
agents:
  - design/activity/card__8d4835a4-6318-4414-a347-ec88f87534aa.json
policy:
---

We had a conversation, then did a split. we switched back and forth between the old and the newly split conversation. Stopped the old conversation then continued with the newly split one. Note: when we did the split, the conversation was waiting for input, so the newly split conversation also received that state which was good.&#x20;

But then, when trying to continue the conversation, we got:

> Failed to send
> Continuation conversation ID does not match the loaded conversation