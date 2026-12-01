---
author: 
id: J_75
internalId: 5365fb1c-5624-4014-bf7e-0e0afe71f526
title: analyze trace
status: ready
owner: 
affects:
agents:
  - design/activity/card__5365fb1c-5624-4014-bf7e-0e0afe71f526.json
policy:
changedFiles:
  - app/src/components/actions/conversation/messages/action_conversation_message.tsx
  - app/src/components/actions/conversation/transcript/action_conversation_chatlog_tracker.node.test.ts
  - app/src/components/actions/conversation/transcript/action_conversation_chatlog_tracker.ts
  - app/src/components/actions/conversation/transcript/action_conversation_evolving_groups.tsx
  - app/src/components/actions/conversation/transcript/action_conversation_group_list.tsx
  - app/src/components/actions/conversation/transcript/action_conversation_rendering.test.tsx
  - app/src/components/actions/run/trigger/card_run_button.test.tsx
  - app/src/components/card_view/card_view.test.tsx
  - app/src/components/editor/links/markdown_link_dialog_state_plugin.ts
  - app/src/components/editor/markdown_editor.tsx
  - app/src/components/editor/markdown_editor_link_dialog.real.test.tsx
  - app/src/components/hooks/use_active_card_count.ts
  - app/src/components/hooks/use_active_cards.ts
  - app/src/components/hooks/use_background_card_count.ts
  - app/src/components/hooks/use_background_cards.ts
  - app/src/components/hooks/use_project_reference.ts
  - app/src/components/shell/search/search_control.test.tsx
  - app/src/services/data/data_service.service.test.ts
  - app/src/test/mdx_editor_stub.tsx
  - trace_analyze.mjs
branch: j_75_analyze_trace
worktree: 1
---

check this performance trace: [Trace-type while processing.json](file:///C:/Users/janbo/Documents/dev/Trace-type%20while%20processing.json)

At the end of the trace, there is a larger processing peak. what exactly is going on?

What we notice: sometimes the markdown editor component starts to lack a little bit while typing. this seems to occur mostly when an agent is running an action on a task.&#x20;

Can you see what is going on?

## Current state

Typing and agent output compete for the renderer thread. In the inspected ten-second interval, `ActionConversationEvolvingGroups` caused 58 synchronous updates that consumed 1.46 seconds, while MDXEditor's `LinkDialog` caused 158 updates that consumed 0.50 seconds. The final peak was a 140 ms React task with 1,059 component timing events.

The agent transcript reparses the evolving message with `ReactMarkdown` and synchronously scrolls after each published group change. MDXEditor 4.3.3 also publishes a new inactive link-dialog state for ordinary selection changes, so the link dialog rerenders while typing outside a link. Project watcher updates dispatch the composite `DataService` `changed` event, and `useProjectState` consequently rerenders consumers whose selected project data did not change.

## Implementation details

* Coalesce content-only evolving conversation changes in `ActionConversationChatlogTracker` so it publishes at most one evolving-groups update per animation frame. Identity, status, structural, and completed-message changes remain immediate.
* Render an evolving assistant message as lightweight pre-wrapped text. Render it through `ReactMarkdown` when it moves into stable conversation history. Preserve stable group and entry references so unchanged transcript rows do not rerender.
* Do not patch `@mdxeditor/editor`. Pass a gated link dialog component through the public `linkDialogPlugin({ LinkDialog })` parameter. The gated component subscribes only to a derived boolean cell (`linkDialogState$` type is not `inactive`) and renders the stock `LinkDialog` only while that value is true. Inactive-to-inactive state publications therefore do not rerender the gated component, and the stock dialog and its window listeners are not mounted while no link is active. Preview, edit, removal, Ctrl+K, toolbar Create Link, and external-link opening keep using the stock MDXEditor link-dialog logic.
* Memoize the Markdown editor plugin list and presentation objects. Recreate them only when their actual configuration changes.
* Replace composite `useProjectState` subscriptions with focused snapshots and granular events. `ProjectWindowTitle` and `ProjectNameLabel` use `useProjectReference`; card collections, counts, usage summaries, search, and toolbar controls subscribe only to the stable values they render. Do not add a compatibility mode to `useProjectState`.
* Keep Markdown draft updates synchronous. Do not debounce canonical editor content or saving.
* Add regression tests for coalesced evolving-group publication, the transition from lightweight evolving text to stable Markdown, no gated link-dialog rerender during normal typing, complete link create/edit/remove/open behavior, and project-only consumers remaining unchanged after snapshot-only updates.

## Acceptance criteria

* Normal typing outside a link does not rerender the gated link dialog or mount the stock `LinkDialog`.
* The toolbar Create Link action, Ctrl+K, link preview, editing, removal, external-link opening, and existing JSON-link routing continue to work.
* Multiple content chunks received within one animation frame cause one evolving-groups publication and one transcript render.
* Evolving assistant content remains readable while streaming and renders as full Markdown when it becomes stable.
* A card or repository snapshot update does not rerender project-reference-only components or unrelated status and toolbar consumers.
* Markdown draft content remains current after every edit and flushes through the existing save path without delay or data loss.
* A follow-up performance trace no longer shows repeated `LinkDialog` work for ordinary keystrokes and shows substantially less `ActionConversationEvolvingGroups` work while an agent runs.
