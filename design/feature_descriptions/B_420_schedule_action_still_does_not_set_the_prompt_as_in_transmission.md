---
author: 
id: B_420
internalId: 2d0dbfda-bbd8-4e5a-a353-108a300ff660
title: schedule action still does not set the prompt as in transmission
status: design
owner: 
affects:
agents:
  - design/activity/card__2d0dbfda-bbd8-4e5a-a353-108a300ff660.json
policy:
---

When we have a conversation that was halted because the user-account's limit was reached, we want to send a next prompt a soon as the account's usage is reset. We have the scheduler for this. however, when we click on 'schedule task', the prompt that the user entered, just remains in the input. this is not ok, the user must have a visual indicator that the prompt is in transmission.

to check: the user must be able to close the action popup. or even close the react app if it was remote. the action must be scheduled in the desktop electron part and the prompt must be included, so it is `in transmission`