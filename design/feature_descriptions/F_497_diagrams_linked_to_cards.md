---
author: 
id: F_497
internalId: 4b1d86dd-ca60-4118-8f30-5c70ae902f0c
title: diagrams linked to cards
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__4b1d86dd-ca60-4118-8f30-5c70ae902f0c.json
policy:
after: 2775052a-2e84-4466-a320-155c8ec05bac
branch: f_497_diagrams_linked_to_cards
worktree: 2
---
In the lower left corner of the card popup we currently have a trash can to delete the card and a label with total tokens used.&#x20;

In between these 2, we need to add a button that opens a context menu listing all the diagrams linked to the card and a + sign to add a new diagram. When user clicks on the +, we show the same menu as used on the app-bar's `new diagram` button.\
When the user clicks on an existing diagram menu item or adds a new one, we open the diagram inside the card (similar like we show the diff inside the card). The user can then edit the diagram from within the card popup on the 'board' view.

Internally, we should add a 'metadata' field that contains the list of the diagrams linked to the card.

example of a diagram file:

[test-4962c85c-9383-4fa5-86cc-34cc2ea15407.json](design/diagrams/test-4962c85c-9383-4fa5-86cc-34cc2ea15407.json)

## Current state

On Board, `CardBodyPopover` keeps the Markdown editor mounted while a commit or worktree diff covers it. The footer has Delete and token usage. Cards have no diagram links. The Markdown header parser supports lists and flat maps, but cannot read a list inside a map.

The app bar creates a diagram, writes its JSON and project index, then switches to Diagrams. One shared edit session queues changes to a copy. The example above is a copy labeled `Test` in `design/diagrams/diagram-view.json`, the index mapping diagram IDs to labels and file paths.

## Implementation details

* Store unique diagram IDs in link order in the card's Markdown header. Extend header parsing and serialization for this nested list. Treat absent links as empty and preserve unrelated fields and body edits.

  ```yaml
  metadata:
    diagrams:
      - 4962c85c-9383-4fa5-86cc-34cc2ea15407
  ```

* Resolve the card by `cardInternalId`. Update only `Card.header.metadata.diagrams` through the card service and its existing save queue. Subscribe the menu to link changes for that card and resolve current labels from the index.
* Place Diagrams between Delete and token usage. List linked diagrams and `+`. Reuse the app bar's type menu. After `createEmptyDiagram` persists both files, append the returned ID and call `startCreation`. For an existing link, load its record with `navigateToSavedDiagram` and start editing once that source loads. Keep Board active.
* Let `cardPopupService` select either a diff or a diagram per popup. Show `DiagramNewPane` and editing controls over the mounted card body. Only the active editor owns the shared session and diagram shortcuts.
* When a saved copy is confirmed, replace the originating card's link with the copy ID in place. Subsequent saves reuse that copy during the session. Before switching editors, showing a diff or closing, flush pending edits and link updates. If saving fails or newer edits remain, keep the editor open and report the problem through `dialogService`.

## Acceptance criteria

* A card without links shows only `+` in the menu. Its choices match New diagram. Cancelling leaves the card unchanged.
* Creating two diagrams lists each once on that card only. Selecting either opens it inside the popup. After editing, renaming and reloading, the link opens the latest saved content under its current label.
* Exiting the diagram restores the card draft. Switching popups never sends edits to another card. Existing diff and app-bar flows still work.
* Read-only cards prevent creation and editing. Failed creation adds no link. Missing diagrams remain identifiable and leave other links usable. A failed link write can be retried without creating another diagram.

## Affected files

* `shared/markdown_header_fields.mjs` and `shared/markdown_header_fields.d.mts` for nested lists.
* Under `app/src/`, update `data/data_types.ts` and `services/data/{markdown_parsing_service,card_mutations,card_operations,data_service}.ts` for link persistence and notifications.
* Update `components/card_view/card_body_popover.tsx` and `services/card_popup_service.ts`. Add `card_diagram_menu.tsx` and `card_diagram_panel.tsx` beside the popover.
* Share creation choices from `components/shell/menu/new_diagram_menu.tsx`. Coordinate `components/diagram_view/diagram_view.tsx`, `services/diagrams/diagram_save_service.ts` and `services/shortcuts/keyboard_shortcut_service.ts` with the popup.
* Add colocated tests for header round trips, link updates, popup transitions, save failures and shortcut focus.
