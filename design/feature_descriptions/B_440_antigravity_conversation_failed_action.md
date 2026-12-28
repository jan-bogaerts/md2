---
author: 
id: B_440
internalId: 777398d3-77d2-4f22-bc22-a533f8708a53
title: antigravity conversation failed action
status: ready
owner: 
affects:
agents:
  - design/activity/card__777398d3-77d2-4f22-bc22-a533f8708a53.json
policy:
after: 4971d84a-a76b-4dd7-83c3-5fba921e1f3a
branch: b_440_antigravity_conversation_failed_action
worktree: 2
changedFiles:
  - desktop/src/actions/action/action_run.test.mjs
  - desktop/src/actions/agent/agent_antigravity_streaming_adapter.js
  - desktop/src/actions/agent/antigravity.test.mjs
  - desktop/src/actions/agent/antigravity_events.js
  - desktop/src/actions/agent/providers/antigravity_batch_decoder.js
---
See the activity logs for [B_439_about_and_diagram_order.md](design/feature_descriptions/B_439_about_and_diagram_order.md). we got an error at the end of the conversation:

> complete (main): Local Git path escapes project root

what is going on? why are we getting this error, how to fix it?

## Current state

Antigravity updated B_439 and completed the conversation. The `complete` action then failed while preparing the Git commit. Antigravity reported the card as `/C:/Users/janbo/Documents/dev/md2/...`. Windows resolves that path to `C:\C:\Users\...`, so `ensureInsideRoot()` rejected it. The raw path also bypassed the card’s own-file exclusion and was saved in `changedFiles`.

## Implementation details

* Normalize Antigravity file changes from both ACP `locations` and batch `TargetFile` before emitting them. Pass the project root to both decoders.
* On Windows, strip the leading slash only from paths beginning with a slash, drive letter, colon and slash, such as `/C:/`. Then call `normalizeChangedPaths()` to produce unique repository-relative paths and exclude files outside the project.
* Preserve earlier paths when a partial ACP update omits `locations`. Leave Git’s root check unchanged.

## Acceptance criteria

* Repeating the B_439 edit completes the action and commits the card without adding the card itself to `changedFiles`.
* Regression tests cover streaming and batch edits. Equivalent `/C:/...`, `C:/...` and repository-relative paths yield one relative path per file. Files outside the project never reach Git or `changedFiles`.
* A partial ACP completion event retains the normalized paths from the initial edit.
