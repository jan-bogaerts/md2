---
author: 
id: F_502
internalId: d82dafb6-97be-4e8a-a982-4fb7ad46e2cf
title: add about tab
status: ready
owner: 
affects:
agents:
  - design/releases/1.2.0/card__d82dafb6-97be-4e8a-a982-4fb7ad46e2cf.json
policy:
changedFiles:
  - app/package.json
  - app/src/components/shell/menu/about_dialog.tsx
  - app/src/components/shell/menu/app_menu.test.tsx
  - app/src/components/shell/menu/app_menu.tsx
  - desktop/packaging/builder_config.js
  - desktop/packaging/builder_config.test.mjs
after: 4b1d86dd-ca60-4118-8f30-5c70ae902f0c
---

on the app bar we currently have 2 tabs: home & run. we need to add a 3th: about with 2 buttons:

* about: opens a dialog with the image, name, version and copyright of the app (standard about dialog)
* help: link to the docs site

## Current state

`AppMenu` supplies Home and Run to `MainToolbar` in every view. It appends Diagram or Stats only in the corresponding view. The toolbar already displays the MD² icon. Neither About nor Help is available in the app bar.

## Implementation details

* Add `about` to `AppMenuTab` and append About to `MENU_TABS` after Run. Selecting it shows a panel with two controls, About and Help. Only the About button opens the dialog.
* Use the existing menu dialog state and a themed MUI dialog with Close at bottom right. Load `favicon.svg` relative to `import.meta.env.BASE_URL`, as the toolbar does, so the icon also loads in packaged builds.
* Move the product name, copyright and documentation URL from `desktop/packaging/builder_config.js` into `app/package.json` as `productName`, `copyright` and `homepage`. Keep the npm package name `app` unchanged.
* At build time, About reads `productName`, `version` and `copyright` from `app/package.json`. Help uses `homepage`. The release script already updates both app and desktop versions together.
* Render Help as a button linking to [the documentation home page](https://jan-bogaerts.github.io/md2/) with `target="_blank"` and `rel="noopener noreferrer"`. Electron already sends external HTTPS links to the system browser.

## Acceptance criteria

* Home remains selected at startup. About appears third, before Diagram or Stats when present. Both actions work without an open project and in read-only mode.
* About shows the app icon, MD², the running build’s version and “Copyright © 2026 Elastetic”. Close, Escape or clicking outside dismisses the dialog and leaves About selected.
* Help opens the documentation in the system browser on desktop or a new tab in the web app. The current workspace stays open.
* Windows and Linux packages retain their existing product name and copyright. The Linux package homepage matches the Help link.

## Affected files

* `app/src/components/shell/menu/app_menu.tsx` and new `about_dialog.tsx` beside it own the tab, actions and dialog.
* `app/package.json` holds the shared product details. `desktop/packaging/builder_config.js` reads them and keeps its existing packaging logic.
* `app/src/components/shell/menu/app_menu.test.tsx` covers tab order, dialog contents, dismissal and the Help link.
* `desktop/packaging/builder_config.test.mjs` checks both platforms’ package metadata against `app/package.json`.
