---
author: 
id: F_486
internalId: 436d391a-89dc-49f2-aeab-19814112fab7
title: file-diff allow closing tabs
status: ready
owner: 
affects:
agents:
  - design/activity/card__436d391a-89dc-49f2-aeab-19814112fab7.json
policy:
branch: f_486_file_diff_allow_closing_tabs
worktree: 1
changedFiles:
  - app/src/components/card_view/card_commit_diff_panel.test.tsx
  - app/src/components/card_view/diff_workspace/diff_workspace_service.node.test.ts
  - app/src/components/card_view/diff_workspace/diff_workspace_service.ts
  - app/src/components/card_view/diff_workspace/diff_workspace_tabs.tsx
---
We recently improved the diff-view (on cards) by splitting it up in tabs: each file that is opened is shown in a tab. this works good, but there is currently no way to close the tab again, which is not ok, user should be able to close the tab. When mouse is over tab, show a close button at end of tab.

## Current state

`DiffWorkspaceService` (`app/src/components/card_view/diff_workspace/diff_workspace_service.ts`) owns the open file tabs (`openPaths`), the active tab (`activePath`, where `null` means the `Files` tab), and a per-path cache of loaded diffs (`fileStates`). It can open a tab (`openFile`), show the `Files` tab (`showFiles`), and drop everything (`reset`). It has no operation that removes a single tab.

`DiffWorkspaceTabs` (`diff_workspace_tabs.tsx`) renders the fixed `Files` tab followed by one MUI `Tab` per open path, labelled with the filename and a full-path tooltip. Selecting a file tab calls `openFile`, which also retries a file whose cached state is `error`. No tab has a close control.

The editor tab bar (`app/src/components/text_view/tab_bar.tsx`) already has a close pattern: an `IconButton` rendered as a `span` inside the tab label, labelled `Close <name>`, whose click handler stops propagation so the tab is not selected.

B_383 (`ready for implementation`, branch `b_383_file_diff_tab_bar_not_working_properly`) also changes `diff_workspace_tabs.tsx` (scroll buttons and mouse-wheel scrolling). Both changes must coexist.

## Implementation details

* `DiffWorkspaceService.closeFile(path)`:
  * Return without events when `path` is not in `openPaths`.
  * Remove `path` from `openPaths` and publish `open-paths-changed`.
  * When `path` is the active tab, activate the tab that was right of it; if none, the tab left of it; if no file tab remains, the `Files` tab. Activate a file neighbor through `openFile`, so the existing rule (retry on activation when the cached state is `error`) applies. Activate the `Files` tab through `showFiles`. `active-path-changed` fires only through these calls.
  * When `path` is not active, the active tab does not change and no `active-path-changed` event fires.
  * Keep the cached `fileStates` entry. Reopening the path from the `Files` list reuses a `ready` or `empty` result without a new load.
* `DiffWorkspaceTabs`:
  * Render a close `IconButton` (`component="span"`, `size="small"`, `mdi-material-ui/Close` icon) after the filename in each file tab label, matching the `tab_bar.tsx` sizing. The `Files` tab has no close button.
  * `aria-label` is `Close <full path>`; the path is passed via `data-path`.
  * One constant click handler reads `data-path`, calls `event.stopPropagation()` so MUI `Tabs` does not select the tab, then calls `workspace.closeFile(path)`.
  * Hide the button with `opacity: 0` so its space stays reserved and the tab width does not change on hover. Show it (`opacity: 1`) while the pointer is over the tab (`:hover`) or the tab or the button has keyboard focus (`.Mui-focusVisible`, `:focus-within`).
* Tests:
  * Service tests in `diff_workspace_service.node.test.ts`: closing a non-active tab keeps the active tab; closing the active tab activates the right neighbor, then the left neighbor for the last tab, then `Files` for the only tab; reopening a closed `ready` path does not call `loadFile` again; closing an unknown path publishes no event.
  * Component tests in `card_commit_diff_panel.test.tsx`: clicking `Close <path>` removes that tab without selecting it first; closing the active tab shows the neighbor's diff; the `Files` tab has no close button. Keep existing tab tests unchanged.

## Acceptance criteria

* Each file tab in the card diff view has a close button at the end of the tab. The `Files` tab has none.
* The close button is visible while the mouse is over its tab or while the tab or button has keyboard focus, and is hidden otherwise. Showing or hiding it does not change the tab width.
* Clicking the close button, or activating it with Enter or Space when focused, closes only that tab.
* Closing a non-active tab keeps the current tab and its content.
* Closing the active tab activates the tab to its right; if none, the tab to its left; if no file tab remains, the `Files` tab.
* Reopening a closed file from the `Files` list shows its previously loaded diff without loading it again. A file whose load failed is retried when it is activated again.
* Existing tab opening, reuse, selection, lazy loading, search, error handling, and B_383 scrolling behavior remain unchanged.
* Focused diff-workspace tests, app lint, and typecheck pass.
