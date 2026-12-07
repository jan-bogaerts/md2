---
author: 
id: F_488
internalId: 8db9883f-e0ca-41aa-ab68-ca05d56b5b07
title: add tooltips to links
status: ready
owner: 
affects:
agents:
  - design/releases/1.0.0/card__8db9883f-e0ca-41aa-ab68-ca05d56b5b07.json
policy:
changedFiles:
  - app/src/components/actions/conversation/messages/action_conversation_link_navigation.node.test.ts
  - app/src/components/actions/conversation/messages/action_conversation_link_navigation.ts
after: 436d391a-89dc-49f2-aeab-19814112fab7
---

In the conversation log of an action-popup, we show links as underlined text. this is ok. We should also add a tooltip that shows the full path of the link.

## Current state

`ActionConversationMessage` renders message markdown with `ReactMarkdown` and maps every anchor to `ActionConversationLink` (`app/src/components/actions/conversation/messages/action_conversation_link.tsx`). The link is a plain `<a>` without `title` or tooltip. `ActionConversationLinkContext` supplies the conversation's `cardInternalId`.

Local file links (as decided by `isLocalFileLink`) are often relative to the repository, e.g. `app/src/app.tsx:12`. On click, `openActionConversationLink` resolves them against the conversation repository root from `resolveConversationRepositoryRoot`. That root is the assigned worktree folder when the card has a worktree, otherwise the project root. Resolution can throw (no project loaded, invalid worktree assignment). Today errors only surface on click through `dialogService`. Web links (`http(s)://`, `//`) open in a new window; `#` anchors use browser navigation.

## Implementation details

- Add `resolveActionConversationLinkTooltip(href, cardInternalId)` to `action_conversation_link_navigation.ts`:
  - Non-local link (`isLocalFileLink` false): return `href` unchanged (full URL or anchor).
  - Local link: decode, strip `file://` prefix and the leading slash before a drive letter, convert `\` to `/`. Relative path: join with `resolveConversationRepositoryRoot(...)` from the current `dataService` state and `worktreeService.getRecords()`. Normalize `.` and `..` segments. Keep a numeric `:line` suffix.
  - Absolute Windows path: normalize only, no root join.
  - Resolution failure (no project/snapshot, invalid worktree, invalid encoding): return raw `href`. Do not show a dialog on hover. The same error still reaches `dialogService` on click, as today.
- `ActionConversationLink`: wrap the `<a>` in MUI `Tooltip` (theme default `arrow: true`). Compute the title when the tooltip opens (`onOpen` handler constant), not during render. Reason: resolution reads service state and may throw, and the worktree assignment can change after the message renders. Hold the title in local component state. It is transient display data, not application state.
- No tooltip when `href` is empty.
- Click, `rel`, and `target` behavior stays unchanged.
- No change to `ActionConversationMessage`, `actionConversationUrlTransform`, or the existing navigation functions.

### Tests

- `action_conversation_link_navigation.node.test.ts`: relative link with project root; relative link with card worktree root; absolute Windows path; `file:///C:/...` URL; `../` segment; `:line` suffix kept; web URL and `#anchor` returned unchanged; resolution failure returns raw href.
- `action_conversation_link.test.tsx`: hovering a link shows a tooltip with the resolved text (mock the new function); clicking still routes as before.

## Acceptance criteria

- Hovering any link in an action-popup conversation message shows a tooltip.
- A local file link tooltip shows the absolute path that a click would open, including the `:line` suffix. Relative links resolve against the card's worktree folder when assigned, else the project root.
- A web link tooltip shows the full URL. An anchor link tooltip shows the href.
- When the path cannot be resolved, the tooltip shows the raw href and no error dialog appears on hover.
- Links remain underlined and click behavior is unchanged.