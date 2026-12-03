---
author: 
id: F_490
internalId: 81945bc3-4379-47cc-aba7-01dc2a40d9fb
title: include horizontal progress bars in acount usage popup
status: ready
owner: 
affects:
agents:
  - design/activity/card__81945bc3-4379-47cc-aba7-01dc2a40d9fb.json
policy:
branch: f_490_include_horizontal_progress_bars_in_acount_usage_popup
worktree: 2
changedFiles:
  - app/src/components/shell/account_usage_details.test.tsx
  - app/src/components/shell/account_usage_progress_bar.test.tsx
  - app/src/components/shell/account_usage_progress_bar.tsx
  - app/src/components/shell/claude_rate_limit_details.tsx
  - app/src/components/shell/claude_rate_limit_status.grouped.test.tsx
  - app/src/components/shell/codex_rate_limit_details.tsx
  - app/src/components/shell/codex_rate_limit_status.grouped.test.tsx
---

We have the account usage popup for each agent. This shows the % used per account type. this works ok.

We should improve the ui: include a linear progress bar to indicate % used. Use the same colors as the label/button already uses on the status bar.

## Current state

`ClaudeRateLimitStatus` and `CodexRateLimitStatus` show the highest account-usage percentage in the status bar. Their button or mobile row uses `text.secondary` below 80%, `warning.main` from 80% through 99%, and `error.main` at 100%.

The shared desktop and mobile detail content is rendered by `ClaudeRateLimitDetails` and `CodexRateLimitDetails`. Claude lists its session and weekly windows. Codex lists every visible limit bucket and its primary and secondary windows. Each row shows the percentage, window duration where available, and reset information as text; no row has a visual usage indicator.

Rate-limit services already supply each window's `usedPercent`. This change needs no new service state, bridge data, persistence, or polling behavior.

## Implementation details

* Add a shell component for one determinate MUI `LinearProgress`. Give it a descriptive accessible name and pass the window's `usedPercent` as its value.
* Derive each bar's tone from its own percentage: `text.secondary` below 80%, `warning.main` from 80% through 99%, and `error.main` at 100%. Use `custom.track` for the unfilled track. Do not use the highest percentage or overall reached state to recolor other bars.
* Render the shared component below every Claude window detail and every visible Codex primary or secondary window detail. Keep each text line and its bar in one stacked row, while preserving existing bucket grouping and dividers.
* Keep existing percentage text, reset formatting, duration formatting, reached message, popup dimensions, scrolling, status-bar controls, and mobile dialog behavior unchanged.
* Keep `ClaudeRateLimitSnapshot` and `CodexRateLimitSnapshot` as the source of truth. Do not add component state or normalize values again in the view.
* Add focused component coverage for bar count, accessible names and values, all three tones, mixed-tone windows, and rendering through both desktop popovers and mobile dialogs. Retain existing status and detail assertions.

## Acceptance criteria

* Claude detail content shows one horizontal progress bar for each displayed session or weekly window.
* Codex detail content shows one horizontal progress bar for each displayed primary or secondary window in every visible bucket.
* Each bar's filled length represents that row's `usedPercent`, and its accessible value reports the same percentage.
* A bar below 80% uses the neutral status tone, a bar from 80% through 99% uses the warning tone, and a bar at 100% uses the error tone.
* Each bar chooses its tone independently. In a popup containing neutral, warning, or reached windows together, each retains its own tone.
* Existing textual percentages, durations, reset information, reached messages, bucket labels, and status-bar summaries remain unchanged.
* Bars appear in both desktop popovers and mobile dialogs without introducing horizontal overflow or hiding existing details.
* Focused account-usage component tests, app lint, and app typecheck pass.
