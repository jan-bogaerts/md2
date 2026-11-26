---
author: 
id: B_382
internalId: 1c955d60-3655-4ed7-8495-b3cfc8a79704
title: scheduled actions incorrectly implemented
status: design
owner: 
affects:
agents:
  - design/activity/card__1c955d60-3655-4ed7-8495-b3cfc8a79704.json
policy:
---
a scheduled action that was scheduled to continue a conversation when the account-limits were reset, failed with the message:

> Kind: action
>
> Action: implement (47dafdc7-0be7-4d56-bb5a-07c813906416)
>
> Status: failed
>
> Trigger: Claude / Default / default / five_hour at 25 Nov 2026, 17:30
>
> Created: 25 Nov 2026, 14:59
>
> Current target: F_375 — shape and material fill in meta data (design/feature descriptions/F_375_shape_and_material_fill_in_meta_data.md)
>
> Failure: Agent conversation already has a running turn: agent-4b63cc23-2f28-491b-81c9-5d5bdc9a1d15

This is a clear indicator that the algorithm is still incorrectly implemented. I tried to correct this previously, but clearly this has been don either too specific for the case at the time or just incorrectly.

The entire point of the schedule was to send the scheduled prompt to that running agent so that it could be continued! The algorithm still seems to try and create new conversations. In the previous fix, I also got the impression that only the conversation id that is sent to the claude-agent, was used for a new conversation. This is not correct. A scheduled prompt can be for a new conversation, but it can also just continue the conversation at which the schedule was set.