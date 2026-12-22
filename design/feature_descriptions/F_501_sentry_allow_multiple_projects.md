---
author: 
id: F_501
internalId: a6c386b0-c726-4a37-ac80-eec7166228ef
title: sentry allow multiple projects
status: design
owner: 
affects:
agents:
policy:
after: 4a21c801-2683-4752-967a-d71ff6999153
---
In the config dialog, we have the 'sentry' tab which has a 'project' section. This currently only supports 1 project. instead we should allow the user to add multiple projects. \
Each project should be displayed as a horizontal tab, so for each project we have a tab. the user can add and delete tabs. the content of each tab is the same:&#x20;



for md2, we have 2 sentry projects, so both should be configurable in the app so we can pull in from both projects