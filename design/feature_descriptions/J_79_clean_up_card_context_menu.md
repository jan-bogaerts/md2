---
author: 
id: J_79
internalId: 2fbc2499-c1ce-43d4-9ac6-d6a0634e9846
title: clean up card context menu
status: ready
owner: 
affects:
agents:
  - design/activity/card__2fbc2499-c1ce-43d4-9ac6-d6a0634e9846.json
policy:
branch: j_79_clean_up_card_context_menu
worktree: 3
changedFiles:
  - app/src/components/card_view/card_view.test.tsx
  - app/src/components/card_view/project_card_view.tsx
---
* remove the actions from the menu list
* group the menu commands in a meaningful way, put a divider between them

## Current state

`CardViewContent` renders one MUI `Menu` for both the card's three-dot button and desktop right-click. The menu currently mixes matching agent actions, policy toggles, path-copy commands, open commands, title editing, and destructive commands without dividers. Matching actions come from `ActionEntryPoints`; the card also keeps the separate inline `Run` button.

Local projects show `Copy path`, `Copy relative path`, and `Open in file explorer`. Remote projects omit commands that require a local root path. Read-only projects keep viewing and copying commands available but disable policy changes, title editing, archive, and delete. Selecting a command closes the menu before its existing operation or dialog continues.

## implementation details

* In `project_card_view.tsx`, remove the menu's `ActionEntryPoints` entry and unused action-selection handler and import. Keep `CardRunButton` and its action-selection popup unchanged.
* Order remaining commands into four groups: open (`Open body`, then `Open in file explorer`), copy (`Copy path`, then `Copy relative path`), edit (policy toggles, then `Edit title`), and destructive (`Archive`, then `Delete`).
* Render a horizontal MUI `Divider` between adjacent non-empty groups. A hidden optional command or empty policy list must not create a leading, trailing, or duplicate divider.
* Preserve one shared menu for three-dot and right-click entry points. Keep command handlers, dialogs, menu-closing behavior, local-versus-remote visibility, read-only disabling, and card identity unchanged.
* Update focused `card_view.test.tsx` coverage to verify dynamic actions are absent from both menu entry points, command order and dividers match the four groups, optional groups do not leave stray dividers, and existing commands still work. Run that test file and `npm run lint` during implementation.

## acceptance criteria

* Neither three-dot nor right-click card menu lists matching agent actions; inline `Run` remains available and opens existing action selection.
* Menu order is open commands, copy commands, edit commands, then destructive commands.
* One divider separates each adjacent non-empty group; no divider appears at menu start or end, and optional missing commands produce no duplicate divider.
* `Archive` remains directly above `Delete` in final group.
* Local and remote projects keep existing path-command visibility. Read-only projects keep existing disabled states.
* Both menu entry points run same commands, close at same time as before, and preserve existing dialogs and error handling.
* Focused card-view tests pass and `npm run lint` passes.
