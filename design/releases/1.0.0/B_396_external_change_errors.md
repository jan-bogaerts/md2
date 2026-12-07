---
author: 
id: B_396
internalId: 2da5d990-cf8b-4935-ac21-50ad9f73d230
title: external change errors
status: ready
owner: 
affects:
agents:
  - design/releases/1.0.0/card__2da5d990-cf8b-4935-ac21-50ad9f73d230.json
policy:
changedFiles:
  - app/src/data/commit_batcher.test.ts
  - app/src/data/commit_batcher.ts
  - app/src/services/project/project_loading.test.ts
  - app/src/services/project/zz_b396_repro.test.ts
after: a898e028-fc62-431c-8776-b26e453f10b6
---

We broke something with the latest changes. Now when we open the action popup for a card and try to start a conversation, we get this error:

> External change ignored for design/feature descriptions/F_389_inspection_data_and_time_default_values.md because the file has unsaved local edits

what is going on?

## Current state

Prompt preparation writes pending card edits to the working tree through `CommitBatcher.writePending()`. The write succeeds, but the batch keeps the original content-writing change and its save reference remains dirty until the later Git commit.

Starting the conversation stages the same dirty document and writes the same content again. The file watcher can then handle the duplicate filesystem notification as an external change because the file still appears to have an unsaved content change, producing the incorrect conflict error.

The saved content still needs a Git commit, but it no longer needs another file write. `CommitBatcher` already supports commit-only path changes for files whose current working-tree content should be staged and committed without being rewritten.

## Implementation details

* After `CommitBatcher.writePending()` successfully writes an in-place content change, replace that pending change with a commit-only path change and acknowledge the written save reference. Preserve its commit messages.
* Do not convert a change when a newer edit for the same domain object was scheduled while the write was in progress. Acknowledging the older save reference must leave the newer document revision dirty.
* When a new content edit is scheduled for a path that currently has a commit-only entry, replace the commit-only entry with the new content-writing change. The next action preparation must then write the new content before execution.
* Leave failed writes as content-writing changes so they remain dirty and retryable. Do not mark them commit-only or acknowledge their save references.
* Keep Git commit behavior unchanged. A commit-only entry stages and commits the file's existing working-tree content without rewriting it.
* Add focused `CommitBatcher` coverage and an action-start regression test that includes the watcher echo.

## Acceptance criteria

* Preparing an action writes each unchanged pending card edit to the working tree once.
* A successfully written edit becomes clean in the editor while the file remains pending for Git commit.
* Starting the conversation does not rewrite an unchanged file or report its watcher notification as an external change.
* An edit made after the first write becomes dirty again and is written before the conversation starts.
* A newer edit made while a write is in progress is not replaced by the commit-only entry for the older revision.
* A failed working-tree write leaves the edit dirty and retryable and prevents action execution through the existing error flow.
* The later Git commit stages the existing file content and does not perform another content write.
