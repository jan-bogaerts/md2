---
author: 
id: F_485
internalId: 0bb68e1f-19fe-4682-b63e-61255c98ccbf
title: indicate on action button of card when scheduled
status: ready
owner: 
affects:
agents:
  - design/activity/card__0bb68e1f-19fe-4682-b63e-61255c98ccbf.json
policy:
branch: f_485_indicate_on_action_button_of_card_when_scheduled
worktree: 1
changedFiles:
  - app/src/components/actions/run/trigger/card_run_button.test.tsx
  - app/src/components/actions/run/trigger/card_run_button.tsx
---

We can schedule an action on a card in which case it will run in the future when a condition is met.

There is currently little UI feedback though to show that an action on a card is already scheduled for execution. this should be improved.

Lets show a small timer somewhere on the action button of the cards.

## Current state

* F_400 (release 0.8.0) added a scheduled marker to `CardRunButton` (`app/src/components/actions/run/trigger/card_run_button.tsx`). `usePendingActionScheduleForCard` reads `activeScheduleService.hasPendingActionForCard(cardInternalId)`, which is true when a pending single-action schedule targets the card through `context.cardInternalId`. The marker is a 12px `TimerOutlined` icon, `warning.main`, labelled `Action scheduled`, placed absolutely at the button's top-right corner.
* The marker only renders through `showScheduled = scheduled && !isQueued && !isWaiting && !isRunning && !isUnseen`. A card that is running, queued, waiting for input, or has an unseen result shows no timer, even while another action is scheduled for it. Unseen result is common after any completed agent run, so the timer is often hidden.
* The waiting marker (`HelpCircleOutline`) and the unseen marker (`Circle`) use the same top-right corner as the timer. Showing them together there would overlap.

## implementation details

* In `CardRunButton`, render the timer whenever `scheduled` is true. Remove `showScheduled` and its state exclusions.
* Move the timer to the bottom-right corner of the button wrapper (`bottom: 0`, `right: 0`) so it does not overlap the top-right waiting or unseen markers. Keep icon, size, `warning.main` color, `zIndex: 2`, and `aria-label="Action scheduled"`. The icon stays absolute, so button width and board layout do not change.
* Running state keeps its rotating conic border; the timer sits above it through `zIndex`.
* No service, hook, tooltip, or accessible-name change. `ActionSelectorButton` in the action popup keeps its current behavior.
* Out of scope: cards in pending sequence schedules, countdown text.

## acceptance criteria

* A card with a pending scheduled action shows the timer on its Run button when idle, queued, running, waiting for input, or with an unseen result.
* With waiting or unseen state, both the state marker (top-right) and the timer (bottom-right) are visible and do not overlap.
* A card with no pending schedule targeting it shows no timer in any state.
* Deleting or completing the last pending matching schedule removes the timer.
* Tests in `card_run_button.test.tsx`: timer visible together with waiting, running, and unseen states; timer absent without a pending schedule.