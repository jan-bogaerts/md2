---
author: 
id: J_85
internalId: a57db5c9-117c-43e3-bedb-99332685883f
title: multi account usage antigravity
status: ready
owner: 
affects:
agents:
  - design/releases/1.2.0/card__a57db5c9-117c-43e3-bedb-99332685883f.json
policy:
changedFiles:
  - app/src/components/config/agent_accounts_editor.grouped.test.tsx
  - app/src/components/config/agent_accounts_section.tsx
---

it seems our app config for antigravity does not allow for multiple accounts but only 1 default (there is no add account button for the antigravity section on the 'desktop' tab of the config dialog). Is this because antigravity cli does not allow this or we don't support it?