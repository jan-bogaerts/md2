---
author: 
id: J_83
internalId: 7c7eafbd-ac7c-4ad3-8236-a5e2ba4f1f17
title: remove affects button and popup
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__7c7eafbd-ac7c-4ad3-8236-a5e2ba4f1f17.json
policy:
branch: j_83_remove_affects_button_and_popup
worktree: 1
---
Move manual file editing to **Properties > Affects**. Remove the card footer button and separate dialog. Keep **Changed files** automatic and read-only.

## Current state

On desktop and mobile, the card details footer shows **Affects** after **Delete**. The button is disabled on read-only cards. On editable cards, it opens a dialog where users add or remove repository paths. Save writes the list to `header.affects`.

Card properties display two separate read-only lists. **Affects** shows manual entries. **Changed files** shows paths the app adds to `header.changedFiles` when an action ends and reports changes for the card.

## Implementation details

- Remove the Affects button, tooltip, icon and `onOpenAffects` callback from `CardBodyPopover`. Keep the card details popup.
- Remove the dialog, its state, save handlers and cleanup on view changes or card removal from both card views.
- Replace the read-only Affects row in `CardPropertiesPanel` with an inline file picker and removable entries. Reuse `useRepositoryFiles` and `filterAffectsSuggestions`. Remove the dialog-only `useCardAffects` and `CardAffectsSnapshot`.
- On each addition or removal, use `CardMarkdownDataSource` to resolve the active list or board document. Verify its `header.internalId` matches the edited card before passing its current path and updated list to `updateCardAffects`. Keep `setCardAffects` and existing save tests.
- Move file selection tests to Properties. Remove obsolete dialog imports, mocks and callback props. Check that the footer no longer offers Affects.

## Acceptance criteria

- Opening editable or read-only card details on desktop or mobile shows no Affects button or dialog. Delete and other footer controls retain their existing behavior.
- In list and board Properties, users can add repository files to an empty or populated Affects list and remove any entry, including the last. Reject duplicates, unknown paths and the card's own file.
- After saving and reopening, Markdown, Properties and search reflect the edited list. Switching cards cannot apply an edit to another card. Read-only cards cannot be edited.
- Editing Affects leaves Changed files unchanged. When an action reports changed paths, only Changed files updates.

## Affected files

Under `app/src/components/card_view/`

- Delete `affects_editor_dialog.tsx` and `affects_editor_dialog.grouped.test.tsx`. Move `affects_suggestions.ts` to `../text_view/`.
- Update `card_body_popover.tsx`, `card_view.tsx`, `mobile_card_view.tsx` and `use_project_card.ts`.
- Update `card_view.test.tsx`, `card_view_no_mock.test.tsx`, `mobile_card_view.grouped.test.tsx`, `card_body_popover.real.test.tsx`, `card_body_popover_state.test.tsx`, `card_body_popover_editor.test.tsx` and `card_body_popover_commit.test.tsx`.

Under `app/src/components/text_view/`, add `card_affects_editor.tsx` and update `card_properties_panel.tsx` and `card_properties_panel.grouped.test.tsx`.

Under `app/src/components/editor/data_sources/`, update `card_markdown_data_source.ts` and `card_markdown_data_source.node.test.ts`.
