---
author: 
id: B_407
internalId: 8f577c41-4011-4e2a-b4ee-d5cd4287e037
title: prompts no longer prepared correctly
status: ready
owner: 
affects:
agents:
  - design/activity/card__8f577c41-4011-4e2a-b4ee-d5cd4287e037.json
policy:
branch: b_407_prompts_no_longer_prepared_correctly
worktree: 2
changedFiles:
  - app/src/components/actions/agent/action_agent_prompt.tsx
  - app/src/components/actions/run/popup/action_popup.test.tsx
---

When we open the action popup and an action becomes active that has a predefined prompt that needs to be resolved (placeholders need to be replaced), no longer seems to happen correctly. the '{{ worktree-folder }}' replacement string no longer uses the worktree folder assigned to the card. this used to work.

what broke and how to fix it ?
