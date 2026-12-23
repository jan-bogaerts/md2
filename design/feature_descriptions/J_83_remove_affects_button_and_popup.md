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
worktree: 2
---
On cards, at the bottom left, after the delete button, we have an 'affects' button that opens a popup which the user can add/remove file references.

This needs to be removed. all of it. We already have a 'changed files' section in the properties of the card, which is the same thing, but at a better location.

So, lets clean up all the code related to this feature.

## Current state

On desktop and mobile, the card details footer shows **Affects** after **Delete**. The button is disabled on read-only cards. On editable cards, it opens a dialog where users add or remove repository paths. Save writes the list to `header.affects`.

Card properties display two separate read-only lists. **Affects** shows manual entries. **Changed files** shows paths the app adds to `header.changedFiles` when an action ends and reports changes for the card.

## Implementation details

- Remove the Affects button, tooltip, icon and `onOpenAffects` callback from `CardBodyPopover`. Keep the card details popup.
- Remove the dialog, its state, save handlers and cleanup on view changes or card removal from both card views.
- Delete the suggestion filter, `useCardAffects`, `CardAffectsSnapshot`, `updateCardAffects` and `setCardAffects`. Keep the shared repository file hook because other editors and the file tree use it.
- Remove dialog tests, their grouped import, obsolete mocks and callback props. Replace button visibility tests with absence checks. In the test for saving several edits together, use `addCardChangedFiles` instead of `updateCardAffects` and retain the single-save assertion.

## Acceptance criteria

- Opening editable or read-only card details on desktop or mobile shows no Affects button or dialog. Delete and other footer controls retain their existing behavior.
- After an unrelated edit and reload, existing `affects` entries remain in Markdown, card properties and search. No entries are copied to Changed files.
- When an action reports changed paths for the card, Changed files still updates independently. Cards without manual entries still open normally.

## Affected files

Under `app/src/components/card_view/`

- Delete `affects_editor_dialog.tsx`, `affects_suggestions.ts` and `affects_editor_dialog.grouped.test.tsx`.
- Update `card_body_popover.tsx`, `card_view.tsx`, `mobile_card_view.tsx` and `use_project_card.ts`.
- Update `card_view.test.tsx`, `card_view_no_mock.test.tsx`, `mobile_card_view.grouped.test.tsx`, `card_body_popover.real.test.tsx`, `card_body_popover_state.test.tsx`, `card_body_popover_editor.test.tsx` and `card_body_popover_commit.test.tsx`.

Under `app/src/services/data/`, update `card_operations.ts`, `card_mutations.ts` and `card_operations.test.ts`.
