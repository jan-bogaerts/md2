---
author: 
id: B_415
internalId: b5c80716-c68e-4b16-baff-68926e03c359
title: claude no longer reporting changes
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__b5c80716-c68e-4b16-baff-68926e03c359.json
policy:
branch: b_415_claude_no_longer_reporting_changes
worktree: 1
---

We did some recent changes to the cluade agent integration (account usage was updated, detecting the end of the turn, but also specifically about reporting the nr of changes) which seems to have broken something:

After running an action with a claude agent, we no longer see how many lines were changed, added and deleted.

What broke?

## Current state

MD² counts Claude line changes only from the `Edit`, `MultiEdit`, `Write` and `NotebookEdit` tools. In auto permission mode (`approve-for-me`), Claude Code tells the model that it may edit files through the Bash tool. MD² stores those edits as plain `commandExecution` events, without paths or line counts.

Consequences:

* A run that edits only through Bash shows no changes. A mixed run shows a total that is too low and is not marked `(partial)`. Example: B_412 recorded +1 / -1, while its Bash edits were +241 / -18.
* Actions with `trackFileChanges` commit only recorded paths, so files edited only through Bash can be left out of the commit.
* The commit fallback does not help, because the integration commit is stored without a link to the conversation or action.

The J_76 counting changes did not cause this. They only covered the file tools.

Claude Code can report these edits in `tool_use_result.bashEditDiff`. Earlier runs on CLI 2.1.319 and 2.1.337 have this field in their session logs, but MD² never read it. A live check with CLI 2.1.346 gave these results:

* Without extra settings, the field was absent.
* With `--settings '{"bashEditDiffEnabled":true}'`, the field was present in the `stream-json` output.
* For a command that exited with an error, `tool_use_result` was a plain string without a diff, even though the command had changed a file.

Relevant fields of `bashEditDiff`:

* `files`: one item per file, with `filePath` and `hunks`. The hunks have the same `lines` format as `structuredPatch`.
* `moreFiles`: the number of changed files left out of `files`.
* `changedFiles`: absolute paths of the known changed files, including files left out of `files`.

## Implementation details

This replaces the F_241 rule that shell edits stay outside the provider file-change totals. That rule assumed that Claude reports no patch for them.

* **Request the diffs.** In `shared/agent_profiles.mjs`, add `--settings {"bashEditDiffEnabled":true}` to `buildClaudeOutputCommand`. `buildClaudeStreamingCommand` calls this function, so one-shot, streaming and resumed runs all receive it. Codex commands do not change.
* **Decode the diffs.** In `agent_claude_events.js`, `ClaudeFileResultDecoder` creates one extra completed `fileChange` event for a tool result that contains `bashEditDiff`:
  * `providerItemId` is the tool use id with a fixed suffix, so the event does not replace the command row.
  * `label` is `Bash`, and `content` lists the changed file paths.
  * `paths` comes from `changedFiles`, passed through `normalizeChangedPaths`. Paths outside the project are dropped from `paths`.
  * `insertions` and `deletions` are the sums over all `files`, counted with the existing `countStructuredPatch`.
* **Handle incomplete diffs.** If `moreFiles` is above 0 or a hunk is malformed, omit `insertions` and `deletions` but keep the valid paths. The existing aggregation then uses the commit totals or shows `(partial)`.
* **Skip empty diffs.** Create no event when the diff contains no changed files.
* **Keep the existing matching rule.** Read the diff only when the message contains exactly one `tool_result`, because `tool_use_result` cannot otherwise be matched to a tool call.
* **Send the event on both paths.** `AgentProviderProtocolParser` already forwards every decoded event. `ClaudeStreamingAdapter.handleToolResults` only looks up events by tool use id, so it must also send the extra event after the command result. For a sub agent, the event keeps the `parentItemId` of its stream.
* **No other changes.** Persistence, aggregation, the action popup and tracked commits already handle `fileChange` events. Timing is not affected, because an event that is already completed when it first arrives opens no time span.

Known limits:

* Edits made by a Bash command that fails are not counted, because Claude reports no diff for them.
* PowerShell edits are only counted if Claude reports `bashEditDiff` for them. No PowerShell result in the checked session logs contained it.
* `bashEditDiffEnabled` is a Claude Code setting that can change between CLI versions. If the field is missing, MD² behaves as it does today.
* Existing conversations keep their current totals.

Tests:

* `agent_claude_events.test.mjs`: changed, created and deleted files, several files in one diff, `moreFiles` above 0, malformed hunks, an empty diff, a failed command, several tool results in one message, and paths outside the project.
* `agent_streaming_adapter.test.mjs`: the command row is kept and the extra event is sent, for the main agent and for a sub agent.
* `agent_provider_protocol.test.mjs`: the one-shot path gives the same `fileChange` event as the streaming path.
* `agent_profiles.test.mjs` and `agent_profiles_parity.test.mjs`: Claude commands include the setting, and Codex commands are unchanged.

## Acceptance criteria

* A Claude run that edits files only through successful Bash commands shows its added and deleted lines in the action popup.
* A run that mixes Bash edits with `Edit` or `Write` shows the sum of both, and no edit is counted twice.
* The Bash command and its output remain visible in the transcript.
* An incomplete or malformed diff is never shown as an exact total.
* A Bash command that changes no files adds no file-change event.
* Files changed through successful Bash commands are included in the commit of an action with `trackFileChanges`. Files outside the project are not.
* One-shot, streaming and resumed Claude runs all request the diffs, and one-shot and streaming runs report the same counts for the same result.
* Sub-agent Bash edits are counted and stay grouped under their sub agent.
* Runs without `bashEditDiff` still complete normally.
* Codex file-change tracking and existing Claude file-tool counts are unchanged.
