---
author: 
id: B_395
internalId: a898e028-fc62-431c-8776-b26e453f10b6
title: card title changes keep getting undone
status: ready
owner: 
affects:
agents:
  - design/activity/card__a898e028-fc62-431c-8776-b26e453f10b6.json
policy:
branch: b_395_card_title_changes_keep_getting_undone
worktree: 1
changedFiles:
  - app/src/services/data/card_operations.test.ts
  - app/src/services/data/card_rename_operations.ts
---

I changed the title of a card. this should also change the filename of the card when saved. I manually press the `commit` button, which appears to save everything ok.

Then all of a sudden, a little bit later, the title changes back to the original value all  of a sudden.

Then I change it again and now it seems to remain ok.

so there seems to be some kind of rase condition issue.

## Current state

When a title change also changes the card filename, `CardRenameOperations.renameCard` first flushes the commit batch. The owned card title is changed only after that commit finishes. This makes a Git commit part of preparing the rename and leaves the old title in application state while the commit is running.

`CommitBatcher` already supports the required separation. `deferAutomaticFlush` pauses the automatic commit timer, and `writePending` writes the current batch to the working tree without committing or removing it from the batch.

## Implementation details

For a title change that requires a filename change:

1. Pause automatic batch flushing.
2. Write the pending batch to the working tree without committing it.
3. Update the owned card title and queue its filename move in the existing batch.
4. Flush the complete batch immediately. The flush commits the buffered changes and the filename move together.
5. Reconcile the card path after the move succeeds.
6. Resume automatic flushing so changes added during the operation receive a new full commit delay.

Do not add an isolated rename commit or path-based card identity. The batch continues to identify the card by `cardInternalId`; the old and new paths describe only the persistence move. Keep the existing per-card rename serialization so consecutive title changes resolve against the latest committed card path.

This save-before-commit flow applies to storage with working-tree `writeFiles` support, including local and remote-desktop storage. Storage without a writable working tree cannot separate saving from committing and keeps its existing persistence behavior.

## Acceptance criteria

* A filename-changing title edit writes already-buffered files before changing the title or moving the file, without creating an initial Git commit.
* The owned card title is updated and the filename move is queued after the write succeeds.
* The pending batch, including the filename move, is committed immediately in one flush.
* The card remains identified by `cardInternalId`, and its internal path changes to the new filename only after the move succeeds.
* The automatic commit timer cannot fire during the save-and-rename sequence and restarts with a full delay for changes queued during that sequence.
* A title change that does not change the filename keeps the existing batched-save behavior.
* A regression test covers buffered card changes followed by a filename-changing title edit and verifies the write, title update, move, commit, and path reconciliation order.
