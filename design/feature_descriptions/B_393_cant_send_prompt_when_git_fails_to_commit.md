---
author: 
id: B_393
internalId: f15847fa-e21d-461f-a3d1-03cdd9487e46
title: cant send prompt when git fails to commit
status: ready
owner: 
affects:
agents:
  - design/activity/card__f15847fa-e21d-461f-a3d1-03cdd9487e46.json
policy:
branch: b_393_cant_send_prompt_when_git_fails_to_commit
worktree: 3
changedFiles:
  - app/src/services/actions/electron_action_runner.node.test.ts
  - app/src/services/actions/electron_action_runner.ts
  - app/src/services/project/project_persistence_service.node.test.ts
  - app/src/services/project/project_persistence_service.ts
  - design/architecture/data_saving_and_commits.md
---

There was a problem with the git repo (merge conflict) which was blocking the commit batcher with the error:

> Command failed: git commit -m Add missing card internal IDs error: Committing is not possible because you have unmerged files. hint: Fix them up in the work tree, and then use 'git add/rm <file>' hint: as appropriate to mark resolution and make a commit. fatal: Exiting because of an unresolved conflict.

Then, tried to send a prompt to an agent from the project-agent's popup but that failed as well cause the save failed, not because files could not be saved but because of the commit that failed.&#x20;

this is an invalid reason. just because the commit fails, doesn't mean we can't do anything else.

## Current state

Prompt preparation flushes pending action drafts and calls `DataService.writePendingFiles()`. This writes the current batch content to the working tree without staging or committing it, so the desktop can prepare a prompt from current files even when Git cannot commit.

Starting or restarting an action then checks `projectPersistenceService.getSnapshot().hasPendingSave` and calls `flushPendingChanges()`. That operation stages dirty documents and requires `CommitBatcher` to create a Git commit before the action starts. An unresolved merge conflict makes `git commit` fail, restores the batch for retry, and prevents `ActionRunRegistry` from starting the action even though the files were written successfully.

The same forced commit applies to project actions, card actions, command actions, and restarted agent conversations. Sending another message to an already-running agent uses a different path and does not perform this flush.

## Implementation details

* Add a `ProjectPersistenceService` operation for preparing current project data for action execution. It must stage Markdown editor content, flush action drafts, schedule dirty registered documents, write pending batch files to disk, and wait for active storage writes without flushing the Git commit batch.
* Share the existing document-staging logic between this operation and `flushPendingChanges()`. Keep the final persistence step explicit: action preparation writes current files, while a full flush commits them.
* Use the new operation in both `runElectronAction()` and `restartElectronAction()` before starting the run. A disk-write or draft-staging failure must still prevent the action from starting.
* Leave the pending commit batch intact after the files are written. Existing save state and commit-error reporting must continue to show that Git persistence is pending or failed.
* Keep full commit flushing unchanged for manual commit, automatic commit, project or branch changes, application close, and other workflows that require durable repository state.
* Keep prompt preparation and active-agent message submission behavior unchanged except where shared staging code removes duplication.
* Update focused tests for `ProjectPersistenceService` and the Electron action runner. Cover new runs, restarted runs, pending-batch retention, operation ordering, and disk-write failure.
* Update `design/architecture/data_saving_and_commits.md` so action execution requires current working-tree data rather than a successful Git commit.

## Acceptance criteria

* A project-agent prompt can start while the repository contains unresolved merge conflicts that prevent Git commits.
* Starting or restarting an action writes the latest staged editor, action, card, instruction, and repository-file content before the action process starts.
* A Git commit failure does not prevent a project action, card action, command action, or restarted agent conversation from starting.
* Pending changes remain in `CommitBatcher` after action preparation and can be committed later after the Git problem is resolved.
* The project save state continues to report pending work, and existing commit failures remain visible to the user.
* Failure to stage a draft or write current content to disk prevents the action from starting and uses existing action error reporting.
* Manual commits, automatic commits, project and branch changes, and application-close flushing retain their current commit requirements.
