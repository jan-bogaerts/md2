---
author: 
id: F_497
internalId: 4b1d86dd-ca60-4118-8f30-5c70ae902f0c
title: diagrams linked to cards
status: ready
owner: 
affects:
agents:
  - design/releases/1.2.0/card__4b1d86dd-ca60-4118-8f30-5c70ae902f0c.json
policy:
after: 9373a454-e5ca-4c81-aaeb-6a6d45135a44
changedFiles:
  - app/src/components/card_view/card_body_popover_editor.test.tsx
  - app/src/components/card_view/card_diagram_menu.tsx
  - app/src/components/card_view/card_diagram_panel.tsx
  - app/src/components/diagram_view/commands/diagram_menu_tab.tsx
  - app/src/components/shell/menu/app_menu.test.tsx
  - app/src/components/shell/menu/app_menu.tsx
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

* Store each diagram's JSON file path once, in link order, relative to the project root. Agents can then read the file directly from the card without looking up an ID. Extend header parsing and serialization for this nested list. Treat absent links as empty and preserve unrelated fields and body edits.

  ```yaml
  metadata:
    diagrams:
      - design/diagrams/test-4962c85c-9383-4fa5-86cc-34cc2ea15407.json
  ```

* Resolve the card by `cardInternalId`. Update only `Card.header.metadata.diagrams` through the card service and its existing save queue. Subscribe the menu to link changes for that card. Match each path to `record.path` in the diagram index for its label and internal ID.
* Place Diagrams between Delete and token usage. List linked diagrams and `+`. Reuse the app bar's type menu. After `createEmptyDiagram` persists both files, append `record.path` and call `startCreation(record.id)`. For an existing link, call `navigateToSavedDiagram(record.id)` and start editing once that source loads. Keep Board active.
* Let `cardPopupService` select either a diff or a diagram per popup. Show `DiagramNewPane` and editing controls over the mounted card body. Only the active editor owns the shared session and diagram shortcuts.
* After each confirmed save, replace the originating card's previous path in place if the saved record's path changed. The first edit creates a copy and later title changes can rename its file. Keep the previous path if the diagram save fails.
* Before switching editors, showing a diff or closing, flush pending edits and link updates. If saving fails or newer edits remain, keep the editor open and report the problem through `dialogService`.

## Acceptance criteria

* A card without links shows only `+` in the menu. Its choices match New diagram. Cancelling leaves the card unchanged.
* Creating two diagrams lists each once on that card only. Selecting either opens it inside the popup. After editing and renaming in the popup, an agent can read the latest JSON directly at the stored path. Reloading shows the current label and content.
* Exiting the diagram restores the card draft. Switching popups never sends edits to another card. Existing diff and app-bar flows still work.
* Read-only cards prevent creation and editing. Failed creation adds no link. If the file or index entry is missing, show the unavailable path and keep other links usable. A failed link write can be retried without creating another diagram.

## Affected files

* `shared/markdown_header_fields.mjs` and `shared/markdown_header_fields.d.mts` for nested lists.
* Under `app/src/`, update `data/data_types.ts` and `services/data/{markdown_parsing_service,card_mutations,card_operations,data_service}.ts` for link persistence and notifications.
* Update `components/card_view/card_body_popover.tsx` and `services/card_popup_service.ts`. Add `card_diagram_menu.tsx` and `card_diagram_panel.tsx` beside the popover.
* Share creation choices from `components/shell/menu/new_diagram_menu.tsx`. Coordinate `components/diagram_view/diagram_view.tsx`, `services/diagrams/diagram_save_service.ts` and `services/shortcuts/keyboard_shortcut_service.ts` with the popup.
* Add colocated tests for header round trips, link updates, popup transitions, save failures and shortcut focus.
