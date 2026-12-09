---
author: 
id: J_77
internalId: e213cb2e-8290-46f5-bc4a-f2e14ddedfdd
title: reorganize layout of available resets
status: ready
owner: 
affects:
agents:
  - design/activity/card__e213cb2e-8290-46f5-bc4a-f2e14ddedfdd.json
policy:
branch: j_77_reorganize_layout_of_available_resets
worktree: 1
changedFiles:
  - app/src/components/shell/codex_rate_limit_status.grouped.test.tsx
  - app/src/components/shell/codex_reset_credit_section.tsx
---
codex provides banked resets, we show this in the popup, but we create a large space for each reset, all of which is identical text, just the date differs. looks bad. Instead, we should group them together: all of the same in 1 group, for each item a link to use the reset

## Current state

`CodexRateLimitDetails` uses `CodexResetCreditSection` in both the desktop popover and mobile dialog. The section shows the available count, then gives every available credit its own padded row containing the provider title, description, expiry, and contained `Use reset` button. Credits with the same reset type and descriptive text therefore repeat most content and make the popup unnecessarily tall.

Each credit already has its own ID, reset type, title, description, grant time, expiry, and status. Selecting a row opens the shared confirmation dialog; confirmation passes that credit ID to `CodexRateLimitService`. The service owns account-scoped redemption state, blocks concurrent redemption, and refreshes limits after success.

## implementation details

* In `codex_reset_credit_section.tsx`, group available credits by reset type, displayed title, and description. “Displayed title” means the trimmed provider title or the existing `Banked Codex reset` fallback. Keep credits with a different reset type or descriptive text in separate groups.
* Render each group's title and optional description once. Below it, render a compact list with one expiry and one `Use reset` text action per credit. A text action is a MUI `Button` with `variant="text"`; it starts redemption and is not a navigation link, so do not use an anchor.
* Keep each action bound to its credit object and ID. Selecting an action must open the existing confirmation dialog for that exact credit; confirmation and service behavior stay unchanged.
* Preserve provider order for groups and credits. Do not derive identity from dates: credit ID remains item identity, while expiry is display data only.
* Keep the available-count summary and redemption result message once above all groups. When `availableCount` is positive but `credits` is `null`, show the count without fabricating credit actions.
* While redemption is active, disable every reset action to preserve the existing one-redemption-at-a-time rule. Show `Redeeming…` only on the action for `activeCreditId` while that credit remains present.
* Use theme-backed spacing, typography, dividers, and text-button styling. Keep the compact grouped layout usable in the existing 360-pixel desktop popover and mobile dialog.
* Extend `codex_rate_limit_status.grouped.test.tsx` with multiple identical credits, different groups, exact credit selection, provider ordering, missing optional text or expiry, pending redemption, desktop rendering, and mobile rendering. Keep service and bridge contracts unchanged.

## acceptance criteria

* Available credits with the same reset type, displayed title, and description appear in one group; shared title and description render once.
* Credits with different reset types, titles, or descriptions appear in separate groups.
* Every available credit has one compact `Use reset` text action beside its expiry when present. Credits without expiry remain usable without a fabricated date.
* Selecting any action and confirming redemption consumes that exact credit ID.
* During redemption, all reset actions are disabled and only the active credit shows `Redeeming…`; duplicate redemption cannot start.
* Available count, success feedback, confirmation text, account isolation, refreshed limits, and error handling keep existing behavior.
* Positive counts with unavailable credit details show no fabricated groups or actions.
* Grouped layout works in desktop and mobile limit surfaces, focused component tests pass, and `npm run lint` passes.
