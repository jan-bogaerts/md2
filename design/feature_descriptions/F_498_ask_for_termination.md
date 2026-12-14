---
author: 
id: F_498
internalId: a595f206-e60b-4839-ad56-9b7a3f63cad5
title: ask for termination
status: design
owner: 
affects:
agents:
  - design/activity/card__a595f206-e60b-4839-ad56-9b7a3f63cad5.json
policy:
after: 4b1d86dd-ca60-4118-8f30-5c70ae902f0c
---

When the user tries to close the app and there are still agents running, first inform and ask the user that there are still agents running and if he really wants to quit. block the termination if the user cancels the operation.