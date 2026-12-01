---
author: 
id: B_394
internalId: 6d1574d2-25c6-4f6d-a109-39b6819485da
title: systems keeps assigning a new id
status: design
owner: 
affects:
agents:
  - design/activity/card__6d1574d2-25c6-4f6d-a109-39b6819485da.json
policy:
---

check this file: "C:\Users\janbo\Documents\dev\vidsy\design\feature descriptions\F_376_investigate_support_for_3d_videos.md"

it is a card in another project. it already has a header, yet every time I open md2, it assigns a new header with internalId to the card. I remove the new header and it adds it again automatically.

We have a system to assign new ids to new cards, but this is not a new card. it already has a header.

what is wrong here? does it silently fail perhaps when reading the header or something?