---
author: 
id: J_83
internalId: 7c7eafbd-ac7c-4ad3-8236-a5e2ba4f1f17
title: remove affects button and popup
status: design
owner: 
affects:
agents:
  - design/activity/card__7c7eafbd-ac7c-4ad3-8236-a5e2ba4f1f17.json
policy:
---
On cards, at the bottom left, after the delete button, we have an 'affects' button that opens a popup which the user can add/remove file references.

This needs to be removed. all of it. We already have a 'changed files' section in the properties of the card, which is the same thing, but at a better location.

So, lets clean up all the code related to this feature.