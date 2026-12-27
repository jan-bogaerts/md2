---
author: 
id: B_431
internalId: ddade00d-6fb2-4025-9cbd-dbe107606742
title: Remote start is super slow
status: design
owner: 
affects:
agents:
  - design/activity/card__ddade00d-6fb2-4025-9cbd-dbe107606742.json
policy:
---
When running the app externally (serve is running), it can take several minutes to start the app. Loading stats is even slower. There is a clear issue

&#x20;What does the app do differently when loaded remotely vs local?

traces:

electron: [CPU-20261227T110945.cpuprofile](file:///C:/Users/janbo/Documents/dev/CPU-20261227T110945.cpuprofile)

remote: [Trace-remote.json](file:///C:/Users/janbo/Documents/dev/Trace-remote.json)

app:&#x20;