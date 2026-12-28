---
author: 
id: F_508
internalId: 3c890830-0ff2-499f-9133-bf1dcbd3f87e
title: antigravity account usage popup styling
status: ready
owner: 
affects:
agents:
  - design/activity/card__3c890830-0ff2-499f-9133-bf1dcbd3f87e.json
policy:
branch: f_508_antigravity_account_usage_popup_styling
worktree: 1
changedFiles:
  - app/src/components/shell/antigravity_rate_limit_details.tsx
  - app/src/components/shell/antigravity_rate_limit_status.test.tsx
after: 990f26d1-4d35-4b1d-bd74-5f9f353c6197
---
We need to fix the styling and layout of the antigravity's popup for showing the account usage. it does not look ok at the moment. See:

![pasted image](pasted-image-b9e81f3b-19e2-44ed-b6f1-352d97566aca.png)

look at how the one for claude is styled:&#x20;

![pasted image](pasted-image-ff2dfd8c-79ea-4458-8cec-2b7191be6c56.png)

much better. apply similar styling. note: we use orange and red when thresholds have been crossed.

## Current state

The desktop popover and mobile dialog share `AntigravityRateLimitDetails`. Its unpadded stack puts each quota window (one model group's limit for a period) on one long line. The status button reflects the highest usage, but the popup has no bars to show which limit triggered the warning.

## Implementation details

* Follow `ClaudeRateLimitDetails` for layout. Use a 360 px desktop width capped to the available space, theme padding (`p: 2`), a bold `Antigravity usage` heading and dividers between sections. Keep the heading ID and the `Updated` footer showing receipt time.
* Give each window its own section. Let `group / name / id` wrap above a secondary caption with usage and reset time. Keep existing reset logic and the 30-second clock.
* When `usedPercent` is present, round only the caption. Pass the raw percentage to `AccountUsageProgressBar` below it. Include Antigravity, group, limit name and period in the bar's accessible name.

## Acceptance criteria

* On desktop and mobile, long labels wrap and many windows scroll vertically without clipping or horizontal scrolling. Check both themes against the Claude reference.
* Each bar reflects its own usage. Below 80% stays neutral, 80% to below 100% is orange, and 100% is red. Zero shows an empty bar. A remaining count alone shows text without a bar.
* Missing or elapsed reset times show `Reset unavailable` while data is current. When data becomes stale or unavailable, `Quota unavailable` replaces all rows and bars. The update time stays visible.

## Affected files

* `app/src/components/shell/antigravity_rate_limit_details.tsx` contains the shared popup content.
* `app/src/components/shell/antigravity_rate_limit_status.test.tsx` covers both surfaces. Extend it to check named bars and values across multiple windows, remaining counts and unavailable data.
