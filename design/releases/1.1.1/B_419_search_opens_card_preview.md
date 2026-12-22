---
author: 
id: B_419
internalId: 8e2968db-03ec-4d76-ba49-8ba3b6f4bc82
title: search opens card-preview
status: ready
owner: 
affects:
agents:
  - design/releases/1.1.1/card__8e2968db-03ec-4d76-ba49-8ba3b6f4bc82.json
policy:
after: e8185fb1-e77d-4372-b182-873f23cb32fb
changedFiles:
  - app/src/components/actions/run/popup/action_popup.test.tsx
  - app/src/components/card_view/card_body_popover.real.test.tsx
  - app/src/components/card_view/card_body_popover.tsx
  - app/src/components/card_view/use_project_card.ts
  - app/src/components/shell/search/search_card_preview_dialog.grouped.test.tsx
  - app/src/components/shell/search/search_card_preview_dialog.tsx
  - app/src/components/shell/search/search_control.test.tsx
  - app/src/components/shell/search/search_panel.tsx
  - app/src/components/shell/shell_connections_no_mock.test.tsx
---
This is something that was incorrectly implemented by the LLMs: I have no idea where it comes from to show cards in a 'card preview' as a blocking dialog. This is totally wrong.

A search needs to open the card in a way that it also provides access to the conversation logs and actions that were run on it, and this in a non blocking way, using regular card popups.

## Current state

In cards view, `SearchPanel` reveals active cards on the board. For archived and released cards, it opens `SearchCardPreviewDialog`. This dialog blocks the board and shows only card metadata and read-only Markdown.

The regular `CardBodyPopover` looks up metadata and opens documents only for active cards. The action popup already loads historical activity from background cards using their stored log references.

## Implementation details

* Keep the existing folder and internal ID checks in `SearchPanel`. For archived and released cards, call `cardPopupService.showCardDetails(cardInternalId, anchorElement)` before dismissing search. Remove the preview dialog and its state.
* Resolve the popup's metadata and body by `header.internalId` across active and background cards. Preserve active-card subscriptions and editing. Background cards emit no field events, so subscribe to project changes for their data.
* Render archived and released cards read-only. Disable editing and card mutations. Add access from the details popup to the existing action popup for the same card. Reuse its historical activity loader and preserve existing action permissions.
* Replace the dialog tests with search and popup regression tests for both archived and released cards.

## Acceptance criteria

* Selecting an archived or released card in cards view closes search and opens the regular card popup. The board remains usable. Selecting the same card again brings its popup to the front.
* Users can select and copy card text, inspect previous action runs and read their conversation logs without changing the card.
* A card with no recorded activity still opens. If a result no longer exists, search reports the error and opens no popup.
* Active cards still scroll into view and become selected. File results, action results and text-view navigation retain their existing behavior.
