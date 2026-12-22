---
author: 
id: F_501
internalId: a6c386b0-c726-4a37-ac80-eec7166228ef
title: sentry allow multiple projects
status: design
owner: 
affects:
agents:
  - design/activity/card__a6c386b0-c726-4a37-ac80-eec7166228ef.json
policy:
after: 4a21c801-2683-4752-967a-d71ff6999153
---
Some projects, like for md2, we have multiple (2 for md2) sentry projects, so both should be configurable in the app so we can pull in from both projects

In the config dialog, we have the 'sentry' tab which has a 'project' section. This currently only supports 1 project. instead we should allow the user to add multiple projects. \
I believe we only need to add the possibility to add multiple project slugs? I don't think we need multiple authentications?

When we download the sentry issues, we just loop over every project slug.