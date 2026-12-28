---
author: 
id: B_439
internalId: 3bf2c6c1-ff57-40ad-953c-886fbdbcfc68
title: about and diagram order
status: ready
owner: 
affects:
agents:
  - design/releases/1.2.0/card__3bf2c6c1-ff57-40ad-953c-886fbdbcfc68.json
policy:
changedFiles:
  - /C:/Users/janbo/Documents/dev/md2/design/feature_descriptions/B_439_about_and_diagram_order.md
  - app/src/components/shell/menu/app_menu.test.tsx
  - app/src/components/shell/menu/app_menu.tsx
---

We currently show the 'diagram' tab after the 'about' tab. this is not ok. the about tab should always be last.

## Current state

`AppMenu` builds `availableMenuTabs` (the tab-order list passed to `MainToolbar`) in `app/src/components/shell/menu/app_menu.tsx` with `Home`, `Run`, and `About` before optional `Diagram` (`cards` and `diagrams` views) and `Stats` (`stats` view) tabs. `MainToolbar` renders tabs in that exact array order, so `Diagram` and `Stats` appear after `About` (matching the original `F_502` spec).

## Implementation details

* In `AppMenu` (`app/src/components/shell/menu/app_menu.tsx`), move `{ label: 'About', value: 'about' }` to the end of `availableMenuTabs`, after the conditional `DIAGRAM_MENU_TAB` and `STATS_MENU_TAB` entries.
* Leave `MainToolbar`, `visibleCurrentTab` fallback logic, and `role="tabpanel"` rendering unchanged; only `availableMenuTabs` controls header tab order.
* Update the tab-order assertions in `app/src/components/shell/menu/app_menu.test.tsx` (lines 252, 657, and 712) so `About` is expected last for Board (`cards`), `diagrams`, and `stats` views. Add or extend a `text`-view assertion confirming `['Home', 'Run', 'About']` when neither `Diagram` nor `Stats` is shown.

## Acceptance criteria

* Board (`cards`) and `diagrams` views render tabs in order: `Home`, `Run`, `Diagram`, `About`.
* `stats` view renders tabs in order: `Home`, `Run`, `Stats`, `About`.
* `text` (List) view renders tabs in order: `Home`, `Run`, `About`.
* Switching between views keeps active-tab fallback to `Home` when the selected tab leaves view, and keeps `Diagram`, `Stats`, and `About` tab behavior unchanged.

## Affected files

* `app/src/components/shell/menu/app_menu.tsx` owns `availableMenuTabs` and tab order.
* `app/src/components/shell/menu/app_menu.test.tsx` asserts rendered tab order across workspace views.
