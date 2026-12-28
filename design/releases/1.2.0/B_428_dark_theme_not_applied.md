---
author: 
id: B_428
internalId: aaff7faf-2431-480c-8024-dabf532e08dd
title: dark theme not applied
status: ready
owner: 
affects:
agents:
  - design/releases/1.2.0/card__aaff7faf-2431-480c-8024-dabf532e08dd.json
policy:
changedFiles:
  - app/src/theme/app_theme.ts
  - app/src/theme/theme_provider.test.tsx
  - app/src/theme/theme_provider.tsx
after: 598217eb-a3cb-4a1f-8ac6-c991a69bb308
---

When we switch to dark theme (even after restarting, so dark is loaded from the start), some elements still remain in the light theme. What i can find already:

* on the markdown editor
  * the select box to set the block type
  * the popup shown when on a link
* on the action popup, the conversation log's scrollbar doesn't follow the dark style

## Current state

`MarkdownEditor` passes `dark-theme` to MDXEditor, which applies it to both the editor and its separate popup container. The block type selector and link popup still use `--basePageBg`, which MDXEditor sets to white in both modes.

`ActionConversationTranscript` uses a native scrollbar. The app renders MUI's `CssBaseline` without `enableColorScheme`, so the browser does not receive the selected palette mode for native controls.

## Implementation details

* In `app/src/theme/app_theme.ts`, add a global rule under `MuiCssBaseline.styleOverrides` for `.mdxeditor.dark-theme, .mdxeditor-popup-container.dark-theme`. Set `--basePageBg` to `palette.background.paper`. The popup can render under `document.body`, outside the editor wrapper.
* In `app/src/theme/theme_provider.tsx`, render `<CssBaseline enableColorScheme />`. This lets native scrollbars and other browser controls follow the app theme across the document.

## Acceptance criteria

* Switching to dark mode immediately gives the block type selector and link popup dark backgrounds with readable text.
* In the action popup, a conversation long enough to scroll shows a dark native scrollbar in dark mode.
* All three elements also use dark styling when the app starts with dark mode saved.
* Switching back to light mode restores light styling for all three elements without restarting.
