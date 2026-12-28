---
author: 
id: B_438
internalId: 990f26d1-4d35-4b1d-bd74-5f9f353c6197
title: claude account usage is broken again
status: design
owner: 
affects:
agents:
  - design/activity/card__990f26d1-4d35-4b1d-bd74-5f9f353c6197.json
policy:
---
This issue keeps recurring. Clearly our parser for this feature is far to restrict. Why is this again broken?

We need a better solution for this. I think we are currently doing a parse where we want an exact match and everything else fails. We should be more flexible in our parsing.

Also, we need to be informed through sentry when parses fail (1 time, not every parse)