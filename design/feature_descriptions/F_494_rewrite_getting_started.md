---
author: 
id: F_494
internalId: 252b7bb9-de5a-47f0-83d2-f656e50e4cd5
title: rewrite getting started
status: design
owner: 
affects:
agents:
  - design/activity/card__252b7bb9-de5a-47f0-83d2-f656e50e4cd5.json
policy:
branch: f_494_rewrite_getting_started
worktree: 2
---

## Problem

`docs/tutorials/getting-started.md` stops after opening a project. It spends most of its space on the GitHub token, project folders, and `md2.config.json`, but does not walk a new desktop user through the main mdÂ² workflow.

The tutorial must instead take one card through a complete agent-assisted change: create the card, open its action popup, assign a worktree, run an action, inspect the changes, and integrate them into the project.

## Current behavior

Project creation installs default actions, including `implement`. A card action popup contains the worktree selector. After an assigned worktree has changes, that selector offers **View diff** and **Integrate into project**. The card popup also exposes current worktree changes and recorded action commits through **Card commit history**.

Actions and worktrees require the desktop execution backend. They are available in the desktop app and through remote control, but not in web-only GitHub mode.

## Documentation changes

### Rewrite the tutorial

Replace the body of `docs/tutorials/getting-started.md` with a short, desktop-first walkthrough. Keep installation and opening a project as prerequisites, then cover this sequence:

1. Create a card from a board column. Briefly explain the type, title, state, and body fields.
2. Open the card's action popup with **Run** and select the bundled `implement` action.
3. Assign a registered linked worktree with the worktree selector in the action popup. Include the minimal registration path: configuration â†’ **Project** â†’ **Linked worktrees** â†’ **Add linked worktree**.
4. Start the action and explain that output and status remain attached to the card. Mention **Finish** only where the selected streaming action requires it.
5. Open the worktree selector and choose **View diff**. Explain that **Files** lists the changes, selecting a file opens its diff, and the viewer supports search plus split and unified layouts.
6. Open the worktree selector again and choose **Integrate into project**. Explain the commit-message prompt for uncommitted changes, the optional branch deletion, and that conflicts open the merge-conflict workflow.

The tutorial must remain a guided happy path. Put only the instruction needed to complete each step in the tutorial, followed by links to the detailed documentation.

### Use the existing detail pages

Do not duplicate reference material or create new pages for topics that already have a dedicated page.

| Tutorial topic | Detailed page |
| --- | --- |
| Installation and opening a project | `docs/getting-started/install.md`, `docs/getting-started/first-project.md` |
| Card types, states, editing, and configuration | `docs/concepts/cards-and-files.md`, `docs/guide/board-view.md`, `docs/guide/configuration.md` |
| Action popup, agent settings, conversations, and run states | `docs/actions/running-actions.md`, `docs/concepts/actions-and-agents.md` |
| Registering, assigning, updating, integrating, and resolving conflicts in worktrees | `docs/tutorials/git-worktrees.md`, `docs/guide/worktrees.md` |
| Commit and worktree diff entry points and viewer controls | `docs/guide/git-and-commits.md` |
| Project folders | `docs/concepts/project-layout.md` |
| `md2.config.json` and configuration fields | `docs/guide/configuration.md` |
| GitHub token and web-only limitations | `docs/concepts/storage-modes.md`, `docs/getting-started/first-project.md` |

Remove the GitHub-token setup, folder tree, folder descriptions, and `md2.config.json` explanation from the tutorial. Their dedicated pages already own that information. The tutorial may link to storage modes for readers who are not using the desktop app, but the token is not part of the main walkthrough.

### Complete the linked reference material

Update `docs/guide/worktrees.md` so its card command table includes **View diff** and explains when it is available.

Update `docs/guide/git-and-commits.md` to identify the supported diff entry points:

- **View diff** in the assigned card's worktree selector, including the selector inside the action popup;
- **Card commit history** in the card popup, for current worktree changes and recorded commits; and
- **Show diff** on commit entries in action conversations and action commit history.

Document the relevant viewer controls without implying that every entry point uses the same surface. The card popup workspace has a changed-file list, per-file tabs, search, and split/unified layout. Inline action commit diffs can be shown and hidden and share the split/unified layout preference.

Update the Getting started row in `docs/README.md` so its summary describes the new card-to-integration workflow rather than the removed token, folder, and configuration material.

## Scope

This is a documentation-only change. Do not change application behavior, configuration defaults, bundled actions, or the documentation navigation structure.

## Acceptance criteria

- The getting-started tutorial leads a desktop user from an open project to an integrated worktree change.
- The walkthrough explicitly covers card creation, the action popup, worktree assignment, running, diff review, and **Integrate into project**.
- A reader can complete the walkthrough without first creating an action or manually editing configuration files.
- The tutorial does not contain GitHub-token setup, a project-folder inventory, or a `md2.config.json` field overview.
- Each workflow step links to the existing detailed page for advanced behavior and failure cases.
- The worktree guide documents **View diff**.
- The Git and commits guide documents the verified diff entry points and the controls available on each diff surface.
- The documentation index accurately summarizes the rewritten tutorial.
- All links use repository-relative paths and resolve to existing documentation files.
