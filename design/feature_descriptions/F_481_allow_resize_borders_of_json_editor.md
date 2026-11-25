---
author: 
id: F_481
internalId: 255739ac-b987-4ed0-97da-788772827592
title: allow resize borders of json editor
status: ready
owner: 
affects:
agents:
  - design/activity/card__255739ac-b987-4ed0-97da-788772827592.json
policy:
branch: f_481_allow_resize_borders_of_json_editor
worktree: 3
changedFiles:
  - app/src/components/json_data_editor/json_data_popup.test.tsx
  - app/src/components/json_data_editor/json_data_popup.tsx
---

We have a json editor popup which is resizable. but it appears to be only resizable from the corners, not from the edges - borders. This should also work, just like with the card popup.

## Current state

* `JsonDataPopupEntryView` in `app/src/components/json_data_editor/json_data_popup.tsx` renders each JSON data editor inside `ResizablePopper`. It enables dragging, viewport size limits, and size persistence under `md2.jsonDataPopup.size`.
* The JSON popup does not pass `resizeFromAllSides`, so `ResizablePopper` renders only its default lower-right corner handle.
* `ResizablePopper` already supports eight resize handles: four corners and four edge handles. An edge handle is the six-pixel pointer target along one popup side. Card details enable this existing behavior with `resizeFromAllSides={!isFullscreen}`.
* Edge resizing already changes only the matching axis. Left and top resizing also move a draggable popup so its opposite edge stays fixed. Existing minimum size, viewport clamping, and persistence apply to every handle.

## implementation details

* Pass `resizeFromAllSides` to the `ResizablePopper` in `JsonDataPopupEntryView`. Do not duplicate resize logic in the JSON editor or change `ResizablePopper`.
* Keep all four corner handles. Add the existing top, right, bottom, and left edge handles whenever the JSON popup is in its current non-full-height resizable mode.
* Preserve popup dragging, activation, close behavior, size storage, viewport limits, minimum size, stacking, and JSON editing behavior.
* Add focused `json_data_popup` regression coverage proving the popup exposes all eight direction-labelled handles. Existing `resizable_popper` tests remain responsible for shared pointer-resize calculations and limits.

## acceptance criteria

* JSON data popup can be resized from top, right, bottom, and left edges, plus all four corners.
* Dragging top or bottom edge changes height only; dragging left or right edge changes width only.
* Left and top edge resizing keeps opposite edge fixed by repositioning draggable popup.
* Minimum size, viewport limits, and persisted size continue to apply after edge resizing.
* Header dragging, popup activation and closing, stacked popup behavior, and JSON editor behavior remain unchanged.
* Focused JSON popup tests and `npm run lint` pass.
