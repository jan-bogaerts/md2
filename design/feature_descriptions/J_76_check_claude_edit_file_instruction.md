---
author: 
id: J_76
internalId: 335539c6-e989-42e5-a915-4bd397f93db8
title: check claude edit file instruction
status: ready
owner: 
affects:
agents:
  - design/activity/card__335539c6-e989-42e5-a915-4bd397f93db8.json
policy:
branch: j_76_check_claude_edit_file_instruction
worktree: 1
changedFiles:
  - app/src/components/actions/run/popup/action_usage_summary.grouped.test.tsx
  - app/src/components/actions/run/popup/action_usage_summary.tsx
  - app/src/components/actions/run/popup/action_usage_summary_data.node.test.ts
  - app/src/components/actions/run/popup/action_usage_summary_data.ts
  - app/src/components/actions/run/popup/action_usage_values_service.ts
  - app/src/services/agents/agent_usage.node.test.ts
  - app/src/services/agents/agent_usage.ts
  - desktop/src/actions/agent/agent_claude_events.js
  - desktop/src/actions/agent/agent_claude_events.test.mjs
---

I have the impression that the total file changes reported by claude are on the low side.

Claude reports using the `edit` tool when doing the file changes. can we check if we track the file changes correctly when receiving this message from claude?

## Current state

Claude `Edit`, `MultiEdit`, and `Write` tool calls are normalized to completed `fileChange` events. `Edit` results are tracked correctly: MD² counts additions and deletions from Claude's `structuredPatch` and persists them on the conversation event.

The low total comes from `Write`. Claude Code returns an empty `structuredPatch` for every newly created file and can also return one when an update diff times out or the previous content is too large. MD² currently treats an empty patch as an exact `0` insertions and `0` deletions. Project activity contains 11 zero-change Claude `Write` events, and all 11 report successful file creation.

The renderer accepts these zero counts as provider-reported changes. This suppresses the existing Git commit fallback and can present a partial total as the complete total. The decoder also ignores Claude's `staged` flag, so a staged but unapplied change can be counted.

## Implementation details

* Keep the current `structuredPatch` counting for successful, applied `Edit` and `MultiEdit` results.
* Decode `Write` results by operation. For `type: "create"`, count the lines in `content` as insertions. For `type: "update"` with `originalFile`, calculate the whole-line difference between `originalFile` and `content`. Use a non-empty valid `structuredPatch` when the complete contents are unavailable.
* Treat `staged: true` as no applied file change.
* Do not convert an unavailable or ambiguous result into `0 / 0`. Preserve it as an uncounted completed file change.
* Update provider-neutral aggregation so an uncounted completed file change cannot make a partial provider sum appear complete. Use captured commit totals when available; otherwise indicate that the provider total is partial.
* Keep persistence and UI logic provider-neutral. Do not infer changes from tool input or read the filesystem after execution.
* Add targeted decoder tests for `Edit`, created and updated `Write` results, empty ambiguous patches, staged results, and malformed results. Add aggregation and usage-summary tests for incomplete provider totals and commit fallback.

## Acceptance criteria

* Successful applied Claude `Edit` and `MultiEdit` operations retain their current exact patch counts.
* A created file reports every content line as an insertion instead of `0 / 0`.
* A `Write` update reports the whole-line difference when its previous and new contents are available.
* Staged but unapplied changes contribute zero changes.
* Missing or ambiguous result data is not persisted or displayed as an exact zero-change operation.
* The action popup never presents a partial provider sum as the complete change total. It uses captured commit totals when available and otherwise identifies the provider total as partial.
* Existing Codex file-change tracking remains unchanged.
