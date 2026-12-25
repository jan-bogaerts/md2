---
author: 
id: B_430
internalId: 9373a454-e5ca-4c81-aaeb-6a6d45135a44
title: Account usage dialog on mobile too big
status: ready
owner: 
affects:
agents:
  - design/activity/card__9373a454-e5ca-4c81-aaeb-6a6d45135a44.json
policy:
branch: b_430_account_usage_dialog_on_mobile_too_big
worktree: 1
changedFiles:
  - app/b430_check.cjs
  - app/b430_check.html
  - app/b430_check.jsx
  - app/src/components/shell/status_details_surface.tsx
---

On mobile, when opening an account usage dialog, the content of the dialog is just a little too big causing the dialog to show a hor scrollbox. This needs fixing.

## Current state

On mobile, the Claude and Codex status rows open their account limit details in `StatusDetailsSurface`, which renders a MUI `Dialog` with `fullWidth` and `maxWidth="xs"`. Its paper `sx` overrides the margin to `m: 1` (8px per side) and sets `maxWidth: 'calc(100vw - 16px)'`, but it does not override the width. `fullWidth` still applies MUI's default paper width of `calc(100% - 64px)`, which assumes the default 32px margin.

`ClaudeRateLimitDetails` and `CodexRateLimitDetails` wrap their content in a box with `width: 360` and `maxWidth: 'calc(100vw - 16px)'`. On a 375px viewport, the paper is 311px wide but the content is 359px. The paper has `overflow-y: auto`, so the browser also scrolls it horizontally. That is the 48px horizontal scrollbar from this bug. Desktop uses `Popover` and is not affected.

`ProjectAgentUsageDetails` (`maxWidth: '100%'`) and `RunningAgentsDetails` (no fixed width) use the same mobile dialog. They fit, but they are also limited to the 64px-narrower paper.

## Implementation details

* In `StatusDetailsSurface`, add `width: 'calc(100% - 16px)'` to the mobile dialog paper `sx`, so the paper width matches its `m: 1` margin. The `xs` max width of 444px still applies on wider screens. No change to the details components is needed: at most, their content is `calc(100vw - 16px)` wide, which now equals the paper width.
* Side effect: on narrow screens, the project agent usage and running agents dialogs become 48px wider, which is consistent with the account limit dialogs. The desktop popover branch and `pinned_conversations_indicator.tsx` (always `mobile={false}`) are unchanged.
* Testing: jsdom does not compute layout, so a width assertion would only check a style constant, which `AGENTS.md` says not to keep. Verify the fix manually in the mobile layout at 360px and 375px viewport widths. The existing `account_usage_details.test.tsx` must still pass.

## Acceptance criteria

* On a 360px or 375px wide viewport, the Claude and Codex account limit dialogs show no horizontal scrollbar. All text and progress bars are visible, with an 8px gap to both screen edges.
* On viewports wider than 460px, the mobile dialog is still at most 444px wide and centered.
* Vertical scrolling still works when the content is taller than the viewport.
* The project agent usage and running agents dialogs on mobile show no horizontal scrollbar either.
* The desktop popovers look and behave as before.

## Affected files

* `app/src/components/shell/status_details_surface.tsx`