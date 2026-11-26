---
author: 
id: F_489
internalId: 09061db2-cfdc-4ba7-811d-65db1e3dca7c
title: for-each continue from last index
status: ready
owner: 
affects:
agents:
  - design/activity/card__09061db2-cfdc-4ba7-811d-65db1e3dca7c.json
policy:
branch: f_489_for_each_continue_from_last_index
worktree: 2
changedFiles:
  - desktop/src/actions/action/action_run.js
  - desktop/src/actions/action/action_run.test.mjs
  - desktop/src/actions/activity/activity_files.js
  - desktop/src/actions/activity/activity_files.test.mjs
---

When an agent is running a for-each action, the user is able to stop the conversation. When he sends a new prompt, the loop continues. this is ok, but the loop seems to start from the original 'start from index' value, not from the index value at which the loop was stopped. this is not ok.

When the loop is stopped, the 'start from index' config value should automatically be set to the last fully run index position.

## Current state

`ActionRun.executeAgentForEach` initializes progress from `forEach.startIndex` and processes `records.slice(startIndex)`. When a user stops the run, `persistCancelledForEachProgress` saves the completed-record count as `forEachProgress`, but it leaves `forEach.startIndex` unchanged.

When the user sends another prompt, the renderer builds the new run input from the selected conversation's unchanged for-each configuration. The desktop therefore starts from the original index and immediately publishes that index as progress. The progress bar jump reflects actual repeated processing, not only a display error.

The completed-record count is the next unprocessed zero-based index. The record interrupted by cancellation is not counted and must be retried.

## Implementation details

* Replace the cancellation progress write with one atomic conversation checkpoint update that saves both `forEachProgress` and a copy of `forEach` whose `startIndex` equals `forEachProgress.processedCount`.
* Keep the update on the active conversation reference so the next prompt reads the checkpoint through the existing conversation-owned configuration flow.
* Do not advance the index when the active record is interrupted. Only the progress published after a completed or logged-failed record may become the next start index.
* Keep normal completion, stop-on-first-failure, loop modes, batching, and step-by-step behavior unchanged.
* Add desktop tests proving that cancellation persists the progress and updated configuration together, including cancellation during the first selected record and after one or more completed records.
* Add continuation coverage proving that the next run starts at the persisted checkpoint and does not process earlier records again.

## Acceptance criteria

* Stopping a for-each run sets the conversation's `forEach.startIndex` to the number of fully processed records.
* Sending a new prompt after cancellation starts with the first unprocessed record.
* The interrupted record is retried because it is not counted as processed.
* Records before the persisted start index are not processed again.
* The progress bar resumes from the persisted checkpoint instead of the original configured start index.
* The checkpoint update persists across closing and reopening the conversation.
* Add prompt, Compact, New conversation, batching, failure handling, and step-by-step behavior remain unchanged.
