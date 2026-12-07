---
author: 
id: B_407
internalId: 8f577c41-4011-4e2a-b4ee-d5cd4287e037
title: prompts no longer prepared correctly
status: ready
owner: 
affects:
agents:
  - design/releases/1.0.0/card__8f577c41-4011-4e2a-b4ee-d5cd4287e037.json
policy:
changedFiles:
  - app/src/components/actions/agent/action_agent_prompt.test.tsx
  - app/src/components/actions/agent/action_agent_prompt.tsx
  - app/src/components/actions/conversation/state/action_conversation_store.node.test.ts
  - app/src/components/actions/run/popup/action_popup.test.tsx
  - app/src/services/actions/action_prompt_draft_service.node.test.ts
  - app/src/services/actions/action_prompt_draft_service.ts
  - app/src/services/actions/action_run_registry.node.test.ts
  - app/src/services/actions/action_service.node.test.ts
after: 2da5d990-cf8b-4935-ac21-50ad9f73d230
---

When we open the action popup and an action becomes active that has a predefined prompt that needs to be resolved (placeholders need to be replaced), no longer seems to happen correctly. the '{{ worktree-folder }}' replacement string no longer uses the worktree folder assigned to the card. this used to work.

what broke and how to fix it ?
