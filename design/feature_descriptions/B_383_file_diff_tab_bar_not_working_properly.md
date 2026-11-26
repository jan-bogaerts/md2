---
author: 
id: B_383
internalId: aae9f896-aee7-48df-86f2-f6e3bb55e28a
title: file diff tab bar not working properly
status: ready
owner: 
affects:
agents:
  - design/activity/card__aae9f896-aee7-48df-86f2-f6e3bb55e28a.json
policy:
branch: b_383_file_diff_tab_bar_not_working_properly
worktree: 2
changedFiles:
  - app/package-lock.json
  - app/src/components/card_view/diff_workspace/diff_workspace_tabs.test.tsx
  - app/src/components/card_view/diff_workspace/diff_workspace_tabs.tsx
---

we can show a list of file - diffs for a card. this works ok. When we click on a file in the list, we open a tab for that file. when there are too many tabs, we get a button to scroll to the right. however, there is something wrong with the button to scroll to the right: this is not visible.

also, the mouse wheel does not scroll the tabs either, so something is not working ok.

## Current state

`DiffWorkspaceTabs` renders the `Files` tab and open file tabs with MUI `Tabs` using `variant="scrollable"` and `scrollButtons="auto"`. MUI hides its scroll buttons below the `sm` viewport breakpoint unless `allowScrollButtonsMobile` is enabled. It also makes the button for an unavailable direction transparent, so activating the newest tab at the right edge intentionally leaves only the left direction available.

The MUI scroller accepts horizontal input but does not convert a normal mouse wheel's vertical movement into horizontal movement. Its native scrollbar is hidden, which leaves mouse users without a reliable way to move through overflowing tabs. The existing `HorizontalScrollArea` implements the required vertical-wheel conversion, but `DiffWorkspaceTabs` does not use that behavior.

## Implementation details

* Keep the existing MUI `Tabs`, tab semantics, active-tab behavior, and `DiffWorkspaceService` state unchanged.
* Enable `allowScrollButtonsMobile` so an available scroll direction remains visible at narrow viewport widths.
* Attach a ref to the MUI scroller slot and register a native `wheel` listener with `{ passive: false }`.
* When the tab strip overflows and vertical wheel movement is dominant, prevent the default vertical scroll and add `event.deltaY` to the scroller's `scrollLeft`. Leave horizontal wheel movement and wheel events on a non-overflowing strip unchanged.
* Keep `scrollButtons="auto"`. The right button is visible only while tabs remain beyond the right edge, and the left button is visible only while tabs remain beyond the left edge.
* Add focused component tests for overflowing and non-overflowing strips, both directional button states, vertical-wheel scrolling, and preservation of horizontal wheel input. Keep the existing tab opening, reuse, selection, and file loading tests unchanged.

## Acceptance criteria

* When tabs overflow, the button for every available scroll direction is visible and usable, including below the MUI `sm` viewport breakpoint.
* The right button is visible while tabs remain beyond the right edge and disappears at the right edge. The left button follows the equivalent behavior at the left edge.
* A vertical mouse-wheel gesture over an overflowing tab strip scrolls the tabs horizontally and prevents the surrounding page from scrolling for that gesture.
* Horizontal wheel or touchpad input continues to use the browser's native horizontal scrolling.
* Wheel input is not captured when all tabs fit in the available width.
* Opening or selecting a tab still brings the active tab into view and does not load a file more than once.
* Existing file-tab identity, selection, lazy loading, search, error handling, and keyboard behavior remain unchanged.
* Focused diff-tab tests, app lint, and typecheck pass.
