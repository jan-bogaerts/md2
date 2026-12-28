---
author: 
id: J_82
internalId: f69d16ae-41fe-4ca1-8d3f-8d83d14bd298
title: dark theme too blue
status: ready
owner: 
affects:
agents:
  - design/releases/1.2.0/card__f69d16ae-41fe-4ca1-8d3f-8d83d14bd298.json
policy:
changedFiles:
  - app/src/components/actions/run/trigger/card_run_button.tsx
  - app/src/components/card_view/card_accent_colors.node.test.ts
  - app/src/components/card_view/card_accent_colors.ts
  - app/src/components/card_view/card_column.tsx
  - app/src/components/card_view/card_drag_overlay.tsx
  - app/src/components/card_view/mobile_card_view_menu_item.tsx
  - app/src/components/card_view/project_card_drag_container.tsx
  - app/src/components/card_view/project_card_view.tsx
  - app/src/components/shell/menu/app_menu.test.tsx
  - app/src/components/shell/menu/app_menu.tsx
  - app/src/components/shell/menu/neutral_outlined_button_sx.ts
  - app/src/components/shell/menu/new_diagram_menu.tsx
  - app/src/components/shell/mobile_status_row.tsx
  - app/src/components/shell/project_sync_status.tsx
  - app/src/theme/app_theme.node.test.ts
  - app/src/theme/app_theme.ts
  - app/src/theme/mui.d.ts
after: c69e4329-1c96-4d05-a55e-bc731f4b520d
---
## Goal

Give dark mode a neutral graphite base. Card titles should stand out first. Reserve strong color for the primary action, selection, focus and states that need attention. Keep the layout, typography, interactions and light theme unchanged.

The current board combines a green project background with blue-grey surfaces, text and borders. Repeated blue Run outlines compete with the card titles. Both themes use the same bright warning orange.

![Current dark board with blue-grey cards and bright Run outlines](pasted-image-3a55203e-7cbc-461a-963e-c92dbb4b01ab.png)

## Dark palette

| Role | Theme slot | Default |
|---|---|---|
| App and neutral project background | `background.default`, `custom.projectBackground` | `#171717` |
| Columns and control tracks | `custom.column`, `custom.track` | `#1D1D1F` |
| Toolbar, sidebar, dialogs and inputs | `background.paper` | `#222224` |
| Cards and drag preview | `custom.card` | `#272729` |
| Hover fill | `action.hover` | `#313133` |
| Selection tint | `action.selected`, `custom.primaryBg` | `#303640` |
| Resting, strong and hover borders | `divider`, `custom.borderStrong`, `custom.borderHover` | `#38383B`, `#48484C`, `#606064` |
| Titles and values | `text.primary` | `#E4E4E7` |
| Body and labels | `text.secondary` | `#C4C4C8` |
| Column headings | `custom.colHead` | `#ACACB2` |
| Metadata and resting icons | `custom.text3` | `#A1A1AA` |
| Disabled text | `text.disabled`, `custom.text4` | `#71717A` |
| Primary actions, links and focus | `primary.main` | `#82A9DE` |
| Secondary accents and New | `secondary.main` | `#B49AD5` |
| Waiting, dirty and pending push | `warning.main` | `#D6A561` |
| Running, ready and success | `success.main` | `#78B88A` |
| Bugs and errors | `error.main` | `#DC8080` |
| Information and unseen results | `info.main` | `#75B9C9` |

## Implementation

### Shared theme

- In `app/src/theme/app_theme.ts`, apply the palette in `createAppTheme` and declare the new surface slots in `mui.d.ts`. Separate dark column and track fills from hover, and give borders and text their own contrast steps. Preserve existing light values at each call site. Follow the [style guide](../STYLE_GUIDE.md) and keep color literals in the theme.
- Dark primary and secondary currently come from the editable scheme's `light` variants. Resolve the new defaults in dark mode only. Respect user overrides and leave `theme_config.ts` light-mode variants and saved `md2.colorScheme` data intact. Give dark mode its own warning shades, including the darker interaction state.
- Keep all project shade choices. Reduce the saturation of the five colored dark backgrounds around the graphite base. Apply the tint only to `custom.projectBackground` so toolbars, columns, cards and dialogs stay neutral.

### Board and cards

- In `card_column.tsx`, replace the resting `action.hover` fill with the column slot and use `custom.colHead` for headings. Keep drag targets visibly distinct.
- Align the dark `MuiCard` override, `project_card_drag_container.tsx` and `card_drag_overlay.tsx`. The latter two read `background.paper` directly. Use the card surface for both and the hover border for unselected cards. Keep selection and keyboard focus visible on hover.
- In `project_card_view.tsx` and the drag preview, use the same subdued type stripe, faint ID tint and lighter ID text. Keep titles off-white and idle dots, metadata and icons neutral. Card types and column dots read configured colors directly. Map built-in colors to muted dark equivalents at render time and preserve custom hues. Derive readable badge text separately from the stripe. Never rewrite project configuration.

### Controls and status

- In `card_run_button.tsx`, use neutral text and outline at rest, soft blue on idle hover or focus, green for the running animation, amber for waiting and cyan for unseen results. Retain the state icons, accessible labels, queued state, scheduled timer, progress and read-only behavior. Hover must preserve state cues.
- In `app_menu.tsx` and `new_diagram_menu.tsx`, keep **New card** filled blue with dark text. Give **New diagram**, **New action** and **New sequence** neutral outlines and labels. Use a lighter graphite segment for the selected view and keep the active navigation underline blue.
- In `project_sync_status.tsx`, use amber icons with neutral labels for **Dirty** and **Changes ready to push**. Check the mobile status row for the same treatment.

## Verification

- Compare the board with the screenshot using neutral and green project backgrounds. Check all project shades, a custom color scheme and custom card types. Verify readable IDs and consistent card colors while dragging.
- Check Run states, hover, keyboard focus, selection and disabled controls. Review shared surfaces in dialogs, list view and mobile. Toggle back to light mode and confirm the original appearance and saved settings are unchanged.
- Extend `app_theme.node.test.ts` for dark default selection, custom overrides and project shade isolation. Run the affected board tests plus `card_run_button.test.tsx`, `app_menu.test.tsx` and `project_sync_status.test.tsx`. Test behavior and accessible state cues. Review exact colors visually.
