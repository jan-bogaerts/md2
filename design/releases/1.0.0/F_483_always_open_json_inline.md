---
author: 
id: F_483
internalId: 8a024100-0699-4481-8894-3eb51bc2ee12
title: always open json inline
status: ready
owner: 
affects:
agents:
  - design/releases/1.0.0/card__8a024100-0699-4481-8894-3eb51bc2ee12.json
policy:
changedFiles:
  - app/src/components/actions/conversation/messages/action_conversation_link.test.tsx
  - app/src/components/actions/conversation/messages/action_conversation_link.tsx
  - app/src/components/actions/conversation/messages/action_conversation_link_navigation.node.test.ts
  - app/src/components/actions/conversation/messages/action_conversation_link_navigation.ts
  - app/src/services/json/json_link_navigation.ts
  - app/src/services/json/json_link_path.node.test.ts
  - app/src/services/json/json_link_path.ts
after: 76b09967-dbc4-4659-80fe-776b01d6a527
---

we recently introduced a json editor popup in the app which works ok. this opens when you click on a json link, when in a card, but apparantly not when the link is in a conversation log.

this is not ok. any links to json, where they can be, should be opened with our json editor.

## Current state

* Markdown card links use `openMarkdownLink`, which delegates local `.json` links to `routeJsonLink`. That route opens a `JsonDataPopup` in card view or a JSON editor tab in text view.
* Conversation Markdown uses `ActionConversationLink`. It sends every local link to `openActionConversationLink`, which opens known Markdown and action files in text view and sends other files to the configured editor or operating system.
* Conversation JSON links therefore bypass `jsonDataService`, `openFilesService`, and `cardPopupService`. A loaded action definition ending in `.json` also follows action-file navigation instead of JSON data navigation.
* Existing JSON navigation already handles project-relative and absolute local JSON paths, reuses an open document, reports load or parse failures through `dialogService`, and leaves HTTP, HTTPS, anchor, and non-JSON links unchanged.

## implementation details

* Route a local conversation link ending in `.json`, case-insensitively, through existing JSON data navigation before generic conversation-file navigation. This includes action definition JSON files. Keep web URLs, anchors, query or fragment links, and non-JSON links on their current path.
* Reuse one shared operation for loading a resolved JSON target and opening it for current workspace view. `openMarkdownLink` must keep its current behavior; `ActionConversationLink` becomes second caller. Do not duplicate JSON loading, popup/tab selection, or error handling in conversation components.
* Resolve conversation paths with current conversation rules: repository-relative links start at repository root, absolute paths stay absolute, and card conversations use card's current worktree assignment. A primary-repository target remains project JSON; a worktree or outside-repository target is local JSON.
* Pass clicked anchor to JSON navigation so card view popup remains anchored to link. Prevent browser and generic file navigation only when JSON route accepts link.
* Preserve popup/tab reuse, read-only handling for local JSON, JSON editing and persistence, and all non-JSON conversation-link behavior.
* Add focused regression tests for conversation link routing and shared JSON navigation. Cover project JSON, action JSON, absolute local JSON, current worktree resolution, text-view tab routing, card-view popup routing, load failure, and unchanged web, anchor, query/fragment, and non-JSON links.

## acceptance criteria

* Clicking local `.json` link in conversation log opens JSON data editor: popup in card view, tab in text view.
* Project JSON, action definition JSON, absolute local JSON, and JSON in card's currently assigned worktree use JSON data editor.
* Reopening same JSON target activates existing popup or tab instead of creating duplicate.
* Card-view popup anchors to clicked conversation link.
* Missing, unreadable, or malformed JSON shows clear error through `dialogService` and does not fall through to external editor or operating system.
* HTTP, HTTPS, anchor, query or fragment, and non-JSON links retain current behavior.
* Existing Markdown card JSON routing, JSON editing, saving, read-only behavior, popup/tab lifecycle, and generic conversation-file navigation remain unchanged.
* Focused conversation-link and JSON-navigation tests, plus `npm run lint`, pass.
