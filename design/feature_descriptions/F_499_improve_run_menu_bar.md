---
author: 
id: F_499
internalId: f9721fff-dfa1-43d0-9c16-054f7ada7ec3
title: improve run menu bar
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__f9721fff-dfa1-43d0-9c16-054f7ada7ec3.json
policy:
branch: f_499_improve_run_menu_bar
worktree: 2
---
On the run menu bar, we currently have an input for every part of the default settings for actions, like agent, account, model, the refresh button,...

Instead, all of those should be moved to a new dialog (make the design nice and follow the standards of this application). Replace the inputs with a button to open the dialog.

## Current state

`AppMenu` renders `AgentMenuControls` inline in the Run tab's Setup section. Agent, account, model, Refresh models, reasoning level, speed and permission mode share the row with the Actions section.

Each selection immediately updates `desktop.agentSelection` through `configService` and requests a desktop configuration write. Actions use these defaults where saved run settings and the action definition leave a choice unspecified.

## Implementation details

* Replace the Setup controls with one **Action defaults** button. Use `AppMenu`'s existing dialog handling to open `ActionDefaultsDialog` in `action_defaults_dialog.tsx`. Leave Run's Actions section unchanged.
* Move the controls and their subscriptions into the dialog. Follow [the style guide](../STYLE_GUIDE.md) with labels above stacked fields, Refresh models beside Model, a scrollable body and fixed, right-aligned footer actions.
* Reuse the selection helpers and validation. Remember account, model, reasoning level and speed per agent. Permission mode stays shared across agents that support it.
* Keep `useAgentModelCatalog` scoped to the selected agent and account. Preserve loading and error feedback and the Codex CLI update prompt before refresh.
* Keep immediate saving through `configService` and `writeDesktopConfigToBridge`. Explain that changes save automatically. Provide a **Close** button at bottom right.
* Update `app_menu.test.tsx` to open the dialog. Cover selection, persistence, refresh and validation in `action_defaults_dialog.test.tsx`.

## Acceptance criteria

* Run shows one Action defaults button in Setup. Opening it shows current defaults. Without desktop configuration, editing and refresh are disabled.
* Switching agents restores their settings. Account appears only for supported agents, speed only for Codex. Unsupported reasoning levels are disabled. Unsupported permissions show “Permissions unsupported”.
* Refresh targets the selected agent and account. A failed refresh leaves the previous model list visible and reports the error. Unavailable saved values remain visible with validation feedback.
* In light and dark themes, keyboard users can reach every available control and dismiss the dialog. On short screens, the body scrolls while the title and footer stay visible.
* Each selection updates the defaults immediately and starts a desktop save. Close, Escape and backdrop clicks dismiss the dialog without reverting changes. Reopening shows the latest settings.
* Actions that inherit defaults use the new values and retain any explicit overrides.
