---
author: 
id: B_409
internalId: cf4b2996-457a-46ac-8121-58d3fb500cd8
title: Error: Active card element was not found: design/f
status: ready
owner: 
affects:
agents:
  - design/activity/card__cf4b2996-457a-46ac-8121-58d3fb500cd8.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 165067286
sentryOrganization: elastetic
branch: b_409_error_active_card_element_was_not_found_design_f
worktree: 1
changedFiles:
  - app/src/components/project/card_status_resolution_dialog.test.tsx
  - app/src/components/project/card_status_resolution_dialog.tsx
  - app/src/services/project/card_status_resolution_service.test.ts
  - app/src/services/project/card_status_resolution_service.ts
  - app/src/services/project/project_loading_card_status.test.ts
---

## Sentry issue

**Title:** Error: Active card element was not found: design/feature descriptions/B_57_recording_custom_fields_resolved_at_read_time.md

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/165067286/)

**First seen:** 2026-12-01T16:34:51Z

**Last seen:** 2026-12-01T16:42:35Z

**Occurrences:** 2

**Release:** desktop@0.12.2

**Environment:** production

**Culprit:** ?(desktop/renderer/assets/index-B9ciuZQ1)

**Event ID:** ef04731dcfff464eb2ca6ad1a245983b

### Application stack frames

- `app:///desktop/renderer/assets/index-B9ciuZQ1.js:28:1487` — r
- `app:///desktop/renderer/assets/index-B9ciuZQ1.js:2575:126549` — unknown function

## Current state

- The reported card existed and had a valid `internalId`, but its status was `draft`. The project did not configure a `draft` column.
- Active cards whose status is absent from `ProjectConfig.states` remain in the project snapshot but are intentionally omitted from the card board.
- Search treats such a card as active and requests that `ProjectWorkspace` reveal it. `ProjectWorkspace` then searches for a `[data-card-path]` element that was never rendered and reports `Active card element was not found`.
- The reported card is now released with status `ready`, so this specific occurrence is stale. The same failure remains possible for any newly detected card with a missing or unconfigured status.
- Newly detected external cards are handled by the watcher flow in `ProjectLoading`. The generic `cardAdded` event is unsuitable for prompting because it also fires for cards published during project loading.

## Implementation details

- During watcher processing, identify newly detected active cards after they have been parsed and added to the snapshot. Compare each card status with the current `ProjectConfig.states`.
- Queue each new card with a missing or unconfigured status by `cardInternalId`. Show one resolution dialog at a time and discard queued entries when the card disappears or its status becomes valid.
- The dialog identifies the card and invalid status and provides these choices:
  - **Ignore card:** Keep the card out of the board for this detection. Do not change the card or project configuration.
  - **Add status:** Append the status to `ProjectConfig.states` with the next default column color and `alwaysVisible: false`, then persist the project configuration. Disable this choice when the status is missing. Remove queued prompts for other cards resolved by the new status.
  - **Change card status:** Show the configured statuses and move the card to the selected status through `CardOperations.moveCard`, placing it at the end of that column.
- Resolve the card's current path from `cardInternalId` immediately before changing it. Paths remain persistence locations and must not become the queued card identity.
- Keep the dialog open when configuration or card persistence fails and report the error through `dialogService`.
- When search or another reveal request targets an active card whose status has no configured board column, switch to text view and open that card instead of searching for a nonexistent card element. Keep the existing board reveal behavior for configured statuses.
- Add focused tests for watcher detection, queue deduplication and cleanup, all three dialog choices, persistence failures, and the text-view reveal fallback. Update the existing card-ordering coverage only if its intentional exclusion of unconfigured statuses changes; this feature does not require that behavior to change.

## Acceptance criteria

- Detecting a new active card with a configured status does not show a resolution dialog.
- Detecting a new active card with a missing or unconfigured status shows one dialog identifying the card and status.
- Opening a project does not show new-card status dialogs for existing cards.
- Ignoring the card leaves its content, status, and project configuration unchanged and keeps it out of the board.
- Adding the status persists one new configured column and makes every active card with that status visible on the board.
- A missing status cannot be added as a configured column.
- Changing the status persists the selected configured status and makes the card visible at the end of that column.
- Multiple invalid cards are queued without duplicate prompts. Resolving one status removes any queued prompts that are no longer invalid.
- A queued card that is deleted or corrected externally is dismissed without changing another card.
- Searching for an ignored or otherwise unconfigured active card opens it in text view and does not report `Active card element was not found`.
- Configuration and card-save failures are shown to the user and leave the unresolved dialog available for retry.
