---
author: 
id: B_439
internalId: 904ccac6-3a9d-4568-b273-7ae0ee94963f
title: codex no longer reporting nr of changes
status: design
owner: 
affects:
agents:
  - design/activity/card__904ccac6-3a9d-4568-b273-7ae0ee94963f.json
policy:
---

See the activity file for [F_504_add_support_for_antigravity_cli.md](design/feature_descriptions/F_504_add_support_for_antigravity_cli.md). it performed a large implementation, yet the report says that there are no lines changed or added. this is not correct, so for some reason, we no longer keep track of the changes done by the codex cli. What is going on?