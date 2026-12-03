---
author: 
id: B_408
internalId: 1c4867f1-54ea-411c-b87d-39d8dfba5d49
title: ui looses worktree assignment
status: ready
owner: 
affects:
agents:
  - design/activity/card__1c4867f1-54ea-411c-b87d-39d8dfba5d49.json
policy:
branch: b_408_ui_looses_worktree_assignment
worktree: 1
changedFiles:
  - app/src/services/data/card_archive_operations.ts
  - app/src/services/data/card_operation_context.ts
  - app/src/services/data/card_operations.test.ts
  - app/src/services/data/data_service.ts
  - app/src/services/project/project_state.node.test.ts
  - app/src/services/project/project_state.ts
---

I think we an issue with stale data. here's what's happening:

* I assign a card to a worktree. the UI updates ok
* do something else, run an agent task for instance
* go back to the card and it no longer seems to be assigned to a worktree.
* close the app,
* open it again
* card is assigned to worktree again.

so the UI somehow reverts back to an older version of those card objects I think.

This did not happen in the past, so I think we did an optimization recently that destroyed something.

## Current state

`ProjectState` owns parsed `Card` objects in `currentCardsByPath` and keeps the loaded Markdown in `currentFiles`. Card operations mutate the owned `Card` and serialize it at a persistence boundary.

Internal persistence still uses full file reconciliation in several places. `mergeCommittedFiles`, `replaceFiles`, and `deleteFile` can pass the complete `currentFiles` collection through `replaceProjectFiles` and `reconcileCards`. Any cached Markdown that differs from the parser's acknowledged source is parsed into a new `Card`, including files unrelated to the operation.

Action preparation exposes the failure. `CommitBatcher.writePending` writes the assigned card and acknowledges its new serialized source, but the corresponding `currentFiles` entry remains old. A later internal reconciliation interprets that old cache entry as a file change and replaces the owned card with a stale parsed card. The persisted file remains correct, so reopening the project restores the assignment.

Full parsing is valid when opening or explicitly reloading a project. Filesystem watcher changes must continue to parse only the externally changed paths. Internal writes, commits, moves, and deletions must update the file cache and the directly affected model entries without reconciling unrelated cards.

## Implementation details

* Add targeted `ProjectState` operations for merging internally written or committed files, applying moves, and removing files. These operations must update `currentFiles`, content hashes, repository paths, and persistence metadata without calling `replaceProjectFiles` or `reconcileCards` for the complete collection.
* After `CommitBatcher.writePending` successfully writes serialized in-place files, merge those exact files into `currentFiles`. Keep the existing owned `Card` objects and acknowledge the serialized card source only after the cache contains the same content.
* Change `mergeCommittedFiles` to merge returned content and SHA values into the cache. For an existing card, update persistence metadata on that same object; do not parse or replace it.
* Change internal file updates to update only their target. A Markdown document without a card internal ID may be parsed when that document itself changes, but unrelated cards must remain untouched.
* Change internal deletion and move handling to remove or relocate only the targeted cache, repository, and model entries. Do not rebuild the remaining card collection.
* Keep `replaceProjectFiles` and full reconciliation for initial project loading and explicit full project reloads. Keep watcher handling targeted to the paths reported as externally changed.
* Add regression coverage for pending action preparation followed by an internal save or commit, committed-file merging, and deletion. Assert both field values and object identity for unaffected cards.

## Acceptance criteria

* Assigning a card to a worktree, starting an agent action, and performing later saves or commits does not remove the assignment from the UI.
* After a successful pending write, the card's `currentFiles` entry contains the same serialized content acknowledged by the parser.
* Automatic and manual commit completion do not parse or replace unaffected `Card` objects.
* Saving one internal Markdown file does not parse or replace other cards.
* Deleting or moving one file does not parse or replace unaffected cards.
* Initial project loading and explicit full reloads still parse the complete loaded Markdown set.
* External watcher changes update only the reported paths and preserve unrelated local card state.
* Restarting the application shows the same worktree assignment and card data that were visible before shutdown.
