---
author: 
id: F_487
internalId: 5c0dc6f7-bb95-4a76-a91e-d5015deb3ce5
title: for-each add start and item prompts
status: ready
owner: 
affects:
agents:
  - design/activity/card__5c0dc6f7-bb95-4a76-a91e-d5015deb3ce5.json
policy:
branch: f_487_for_each_add_start_and_item_prompts
worktree: 1
changedFiles:
  - app/src/components/actions/agent/action_agent_preset_name_owner.tsx
  - app/src/components/actions/agent/action_agent_prompt.test.tsx
  - app/src/components/actions/agent/action_agent_prompt.tsx
  - app/src/components/actions/run/popup/action_popup_operations.node.test.ts
  - app/src/components/actions/run/popup/action_popup_operations.ts
  - app/src/components/actions/run/popup/action_popup_run_controls.tsx
  - app/src/components/actions/run/popup/action_popup_runtime.ts
  - app/src/components/actions/run/popup/action_popup_session_service.node.test.ts
  - app/src/components/actions/run/popup/action_popup_types.ts
  - app/src/components/actions/run/popup/action_prompt_split_layout_store.test.ts
  - app/src/components/actions/run/popup/action_prompt_split_layout_store.ts
  - app/src/components/actions/run/popup/action_prompt_splitter.tsx
  - app/src/data/action_run_types.ts
  - app/src/services/actions/action_prompt_draft_service.node.test.ts
  - app/src/services/actions/action_prompt_draft_service.ts
  - app/src/test/action_popup_runtime_fixture.ts
  - desktop/src/actions/action/action_run.js
  - desktop/src/actions/action/action_run.test.mjs
  - desktop/src/actions/action/action_run_request.js
  - desktop/src/actions/action/action_run_request.test.mjs
---

In a loop, we don't always need to include the same text for every item.

A better approach would be to allow for a 'start' prompt, sent as the very first prompt of a conversation, so if the user configured the for-each loop to restart after x items, the first first prompt is also sent the first time for each new conversation.

the 'item' prompt is sent for every item after the first prompt.

for the rest, both prompts are the same.

for the ui: we currently have the input box. this should be split into 2 sections horizontally, with a splitter in between, so the splitter looks a bit in-line.

## Current state

The prompt box in `ActionAgentPrompt` (`app/src/components/actions/agent/action_agent_prompt.tsx`) has one editor. Its text lives in one `ActionPromptDraft`, which `ActionPromptDraftService` stores per action, context, and conversation. For a new conversation, the draft is prefilled with the action's prepared prompt.

On Send, `runWithPrompt` in `action_popup_operations.ts` puts the draft text into `runInput.prompt`. It also adds the conversation-owned `forEach` configuration. The draft is then cleared with `clearForSend`. The desktop validates the run input in `action_run_request.js`, which accepts only the fields listed in `ALLOWED_RUN_INPUT_FIELDS`.

`ActionRun.executeAgentForEach` (`desktop/src/actions/action/action_run.js`) runs one agent turn per record, using the same `runInput.prompt` for every record. `action_agent_executor.js` replaces `{{data}}` placeholders in that prompt with values from the current record. A record starts a new conversation in two cases:

* It is the first processed record and no `continueFrom` was given. `continueFrom` is the path of an existing conversation to continue, for example when resuming after Stop.
* In `newConversation` mode, it is the first record after a completed batch.

In `addPrompt` and `compact` mode, all later records stay in the same conversation.

`ActionInputSplitter` and `ActionInputLayoutStore` already resize the whole prompt box against the conversation area above it. Nothing splits the prompt box itself.

## Implementation details

* **Run input:** add an optional `startPrompt: string` to `ActionRunInput` (`app/src/data/action_run_types.ts`). Add it to `ALLOWED_RUN_INPUT_FIELDS` and validate it with `readOptionalString` in `action_run_request.js`. `startPrompt` is never added to `ActionForEachConfig`. It travels only in the run request.
* **Choosing the prompt for each record:** in `executeAgentForEach`, a record is a *conversation-start record* when it is the first processed record and no `continueFrom` was given, or when it starts a later batch (`startsLaterBatch`). For a conversation-start record, if `startPrompt` is not empty, the per-record `runInput.prompt` is set to `startPrompt`. All other records use the item prompt (`runInput.prompt`). An empty `startPrompt` keeps today's behavior. `{{data}}` placeholders in both prompts resolve against the current record through the existing executor path. A conversation-start record consumes its record; it is not sent twice.
* **Modes:**
  * `addPrompt` and `compact`: only the first record of a fresh run uses the start prompt. Records after a compact do not, because the conversation continues.
  * `newConversation`: the first record of each new batch conversation uses the start prompt.
  * A resume with `continueFrom`: the first record continues the existing conversation and uses the item prompt.
* **Drafts:** the existing `ActionPromptDraft` stays the top editor. It receives the prepared prompt as it does today. When a for-each is attached, it acts as the **start** section. Add a second draft for the **item** section, obtained from `ActionPromptDraftService` with the same action, context, and conversation key plus an item suffix. The item draft is never prepared. On Send, `runWithPrompt` sends the top draft as `startPrompt` and the item draft as `prompt`, and clears both drafts. Without a for-each, the run input and draft behavior stay unchanged.
* **UI:** when a for-each is attached and no agent session is active, `ActionAgentPrompt` renders both editors inside the same bordered prompt box: start on top, item below. A thin in-line horizontal splitter (a separator role element, styled like `ActionInputSplitter`) sits between them. The phrase buttons and bottom row stay below the item editor. Each editor gets an accessible label ("Start prompt" / "Item prompt"). The split ratio is owned by a new store in its own file (one class per file), persisted in application storage under its own key. Without a for-each, the box shows one editor as it does today.
* **Sending during an active session:** while an agent session is active, prompts sent into the run (interjections) use the single top editor as they do today. The split is shown again after the run stops.
* **Run readiness:** `actionPopupRunDisabled` applies its existing empty-prompt rules to the item prompt when a for-each is attached, and to the single prompt otherwise. Ctrl/Cmd+Enter works from both editors.
* **Unchanged:** schedules keep using the top draft and do not carry a for-each. For-each setup, progress, failure policy, step-by-step mode, and compaction are not changed.
* **Tests:**
  * Desktop `action_run_request` validation of `startPrompt`.
  * `action_run.test.mjs`: which prompt each record receives, across all three modes, with `continueFrom`, with an empty start prompt, and with a non-zero start index.
  * App `action_popup_operations` test: `startPrompt` and `prompt` in the run input, and both drafts cleared.
  * `action_agent_prompt.test.tsx`: the split appears only when a for-each is attached and no session is active, the splitter works with the keyboard, and the prefill lands in the start editor.

## Acceptance criteria

* With a for-each attached and no active session, the prompt box shows a start editor above an item editor, separated by a resizable in-line splitter. The split size persists across popups.
* Without a for-each, the prompt box, Send, and the run input are unchanged.
* The prepared action prompt for a new conversation appears in the start editor. The item editor starts empty.
* The first record of every new loop conversation is sent with only the start prompt, with `{{data}}` resolved from that record. Every later record in that conversation is sent with only the item prompt.
* In `newConversation` mode, each batch's new conversation starts with the start prompt. In `addPrompt` and `compact` mode, the start prompt is sent once per run.
* A resumed loop (`continueFrom`) sends the item prompt to the continued conversation. Any later new batch conversation uses the start prompt from that send.
* An empty start prompt makes every record use the item prompt, matching today's behavior.
* Send clears both editors. `startPrompt` is not persisted in the conversation's for-each configuration.
* Run input with an invalid `startPrompt` type is rejected by the desktop.
* Interjections during an active session, schedules, progress, failure policy, step-by-step mode, and compaction behave as before.
