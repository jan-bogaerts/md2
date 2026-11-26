---
author: 
id: B_388
internalId: 05742478-deae-4616-af34-52d507cc8b8c
title: view for-each data with json editor
status: ready
owner: 
affects:
agents:
  - design/activity/card__05742478-deae-4616-af34-52d507cc8b8c.json
policy:
branch: b_388_view_for_each_data_with_json_editor
worktree: 1
changedFiles:
  - app/src/components/actions/run/popup/action_prompt_menu.tsx
  - app/src/components/json_data_editor/json_data_popup.test.tsx
  - app/src/services/card_popup_service.test.ts
  - app/src/services/card_popup_service.ts
---

We have a context menu item to 'view' the data in a for-each loop. This still opens the file in an external editor, we should open it with our own json editor popup

## Current state

`ActionForEachMenu` exposes a View item for attached for-each data. `ActionPromptMenu` sends the stored filename and complete parsed JSON value through `viewActionForEachData`. The desktop host writes that value to a uniquely named temporary file and asks the operating system to open it with the associated external application.

The app already has a managed JSON popup: an in-app popup owned by `cardPopupService`. It renders a `JsonDataDocument` through `JsonDataEditor`, supports arrays, objects, and scalar values, and can make a document read-only. The for-each View path bypasses this popup and its stack, focus, resize, and close behavior.

The displayed for-each value can belong to a new-action draft or a persisted conversation. Its `fileName` is a label from the uploaded file, not a current persistence path. Editing the temporary external file does not update the for-each configuration.

## Implementation details

- Pass the clicked View menu item to `ActionPromptMenu` as the popup anchor before the menu closes. The popup service retains a fallback anchor after that menu item unmounts.
- Build a read-only `JsonDataDocument` from the current `forEach.fileName` and full `forEach.value`, then open it through `cardPopupService`. Do not load, save, or watch a repository or local file because the attached value is already held in the for-each configuration.
- Keep transient for-each documents separate from persisted JSON documents. A matching filename must not reuse an open project document or show stale data. Existing project and local JSON popups must keep reusing their service-owned document instance.
- Remove the renderer bridge method, preload allowlist entry, local bridge dispatch entry, desktop dependency, temporary-file writer, and external-open function used only by `viewActionForEachData`. Keep unrelated external-file opening unchanged.
- Keep View available while a loop runs. Viewing must not change for-each configuration, progress, selected conversation, or action-run state.
- Add focused renderer tests for opening the managed popup from View, displaying the current filename and JSON value, read-only behavior, filename collisions, menu-anchor removal, and error reporting if popup creation fails.

## Acceptance criteria

- Selecting View opens the app's managed JSON popup and does not open an external application.
- The popup title shows the attached filename and the editor shows the complete current `forEach.value`, including array, object, and scalar roots.
- The popup is read-only. User interaction cannot change the attached value or mark a document dirty.
- A for-each filename matching an open project or local JSON document still shows the for-each value in a separate popup.
- The popup remains positioned after the context menu closes and participates in existing popup focus, stacking, resizing, keyboard closing, and mobile behavior.
- Closing the popup releases its transient document without saving, file watching, or temporary-file cleanup.
- View works for draft and persisted-conversation for-each configurations, including while the loop is running.
- Existing JSON link popups, JSON editor behavior, for-each setup, removal, execution, progress, and persistence remain unchanged.
- Focused app tests and app and desktop linters pass.
