---
author: 
id: B_390
internalId: 65d25a3c-4bd9-4a08-b32c-74cd480ea019
title: fatal crash
status: design
owner: 
affects:
agents:
  - design/activity/card__65d25a3c-4bd9-4a08-b32c-74cd480ea019.json
policy:
---

while running a for-each loop, we got a fatal crash: the renderer was blank.

The desktop process was giving this error:

> Error sending from webFrameMain:  Error: Render frame was disposed before WebFrameMain could be accessed

The renderer had a lot of these errors:

> Encountered two children with the same key, 
>
> `submission-2a410c17-f7c7-455e-8851-a76748b57979`
>
> . Keys should be unique so that components maintain their identity across updates. Non-unique keys may cause children to be duplicated and/or omitted — the behavior is unsupported and could change in a future version.

Could it be that the conversation log had become too long and the action-popup could no longer render it properly?