---
author: 
id: F_503
internalId: b1016392-ad47-4655-8940-128ae0b4b4df
title: add support for memory.md
status: ready
owner: 
affects:
agents:
  - design/activity/card__b1016392-ad47-4655-8940-128ae0b4b4df.json
policy:
branch: f_503_add_support_for_memory_md
worktree: 2
after: 544f8690-8d72-45e6-a5ab-1ab53b99fc80
changedFiles:
  - app/src/components/editor/data_sources/instruction_markdown_data_source.node.test.ts
  - app/src/components/editor/data_sources/instruction_markdown_data_source.ts
  - app/src/components/hooks/use_active_document.ts
  - app/src/components/text_view/agent_instruction_file_tree.test.tsx
  - app/src/components/text_view/file_tree_node_row.tsx
  - app/src/components/text_view/file_tree_view.tsx
  - app/src/components/text_view/instruction_editor.test.tsx
  - app/src/components/text_view/tab_bar.tsx
  - app/src/data/commit_batcher.test.ts
  - app/src/data/commit_batcher.ts
  - app/src/data/data_types.ts
  - app/src/data/electron_data_bridge.ts
  - app/src/data/file_tree.node.test.ts
  - app/src/data/file_tree.ts
  - app/src/services/agent_instructions/agent_instruction_file.ts
  - app/src/services/agent_instructions/agent_instructions_service.node.test.ts
  - app/src/services/agent_instructions/agent_instructions_service.ts
  - app/src/services/data/data_service.ts
  - app/src/services/data/local_git_storage_service.node.test.ts
  - app/src/services/data/local_git_storage_service.ts
  - app/src/services/data/remote_control_project_watch.node.test.ts
  - app/src/services/data/remote_control_project_watch.ts
  - app/src/services/data/remote_control_storage_service.node.test.ts
  - app/src/services/data/remote_control_storage_service.ts
  - app/src/services/open_files_service.node.test.ts
  - app/src/services/open_files_service.ts
  - app/src/services/project/agent_instruction_project_loading.test.ts
  - app/src/services/project/expected_persistence_storage.service.test.ts
  - app/src/services/project/expected_persistence_storage.ts
  - app/src/services/project/project_loading.test.ts
  - app/src/services/project/project_loading.ts
  - app/src/services/project/project_persistence_service.node.test.ts
  - app/src/services/project/project_persistence_service.ts
  - desktop/main.js
  - desktop/src/git/local_git_service.js
  - desktop/src/integrations/remote_control_service.js
  - desktop/src/integrations/remote_control_service.test.mjs
  - desktop/src/project/claude_memory_files.js
  - desktop/src/project/claude_memory_files.test.mjs
  - desktop/src/project/project_files.js
  - desktop/src/shell/local_bridge_dispatch.js
  - desktop/src/shell/local_bridge_dispatch.test.mjs
  - desktop/src/shell/preload.js
---

Show Claude Code auto memory alongside repository instructions in list view. Electron and remote-control users work with the same files on the connected desktop host.

## Current state

F_189 discovers instructions from the Git-visible repository index. Repository reads, writes and watches are rooted in the checkout. Claude memory lives outside it. Instruction lookup, open documents and pending file changes currently use paths, so a memory filename alone could target a repository file.

Both editor saves and ProjectPersistenceService.stageCurrentChanges schedule instruction edits through DataService.scheduleFileCommit. CommitBatcher already groups repeated edits and separates local-only writes from Git commits. Its current local-only rule checks project folders. Action preparation uses writePending(), which can turn written files into paths for a later Git commit. Both paths need to recognize memory. See [Data saving and commits](../architecture/data_saving_and_commits.md).

## Implementation details

### Desktop and storage

* Resolve `<home>/.claude/projects/<slug>/memory/` on the desktop host using `os.homedir()` and the parent of `git rev-parse --path-format=absolute --git-common-dir`. Replace each non-alphanumeric character in the absolute main checkout path with `-`. For example, `C:\Users\me\dev\md2` becomes `C--Users-me-dev-md2`. Linked worktrees share this folder.
* List, load, update and watch existing direct `*.md` files, including `MEMORY.md`. Accept only plain Markdown filenames without separators or `..`. Reject invalid names clearly and prevent access outside the folder. Keep absolute home and memory paths out of bridge responses, events and errors. Preserve repository root checks.
* Support listing, reading, saving and watching through both LocalGitStorageService and RemoteControlStorageService. Use the existing Electron bridge and remote-control request and subscription mechanisms. The connected desktop resolves the folder once during listing and reuses it for reads, writes and watching. GitHub storage skips memory silently.
* A missing folder gives an empty list without warning or watcher. If created later, discover it on the next project load. An existing empty folder still needs a watcher.

### Loading and display

* Add `source: 'repository' | 'claudeMemory'` to AgentInstructionFile. Keep repository paths unchanged. Memory paths contain only the filename. Use `agentInstructionDocumentKey(file)` for lookup, open documents, tree IDs and scoped events. It returns the repository path or `claude-memory:<name>`. Keep memory out of repository discovery and watch classification.
* AgentInstructionsService loads repository instructions first, then memory when supported. Warn once through dialogService for a failed listing or once per unreadable file. Keep other files usable. Reject stale results after project or branch changes or clear.
* Show memory files sorted by name after repository instructions, flat under `agent instructions`. Use `claude memory/<name>` for each label and tab tooltip. Open in the existing Markdown editor. Keep tree operations disabled and enforce project read-only mode.

### Saving

* Keep the existing instruction save flow for editor changes and dirty documents staged by ProjectPersistenceService. Preserve source, document identity and save reference through scheduling. Make the persistence decision once in the shared batch flow. Keep the existing delay, coalescing, save state, explicit flush and retry behavior.
* Treat memory as local-only regardless of project folder settings. Reuse the batcher's non-Git write flow and StorageService.writeFiles. Distinguish memory by source so desktop can route it to the memory folder. Keep memory separate from repository files in pending keys, write tracking and state reconciliation. Never send memory to Git, merge it into the repository index or trigger a push for it. Mixed batches retain normal behavior for all other changes.
* Capture the host project before starting asynchronous writes. Write each memory file independently through StorageService.writeFiles and acknowledge each success independently of Git.
* Before writing, compare disk content with the last loaded or saved version. If the file already matches the draft, accept the save. Otherwise, if disk content changed, preserve both the external file and the draft and report a conflict.
* During action preparation, write pending memory before execution. A successful memory write completes that revision without leaving a commit-only path. Preserve newer edits. Keep existing repository staging behavior. A failed write blocks execution.
* Use existing save references to acknowledge persisted revisions. A failed write leaves the draft dirty and retryable and reports through dialogService. Completion of an older save cannot clear a newer draft.

### Watching

* After loading, watch direct Markdown children using the existing project watch debounce behavior. Deliver `{ changeKind, name }`. Stop subscriptions on project or branch replacement and clear. Clean up disconnected remote subscriptions and resynchronize after reconnect, including changes missed while disconnected.
* Reuse expected persistence outcomes keyed separately for memory. Wait for in-flight writes to settle before comparing disk content with the expected saved revision. Ignore matching local writes even if the user has typed again.
* Recheck the active project, branch and draft after every watcher read, including failed reads.
* Route external changes through AgentInstructionsService. Refresh clean documents, add new files and remove deleted files. If an external change or deletion would discard unsaved edits, preserve the draft and report the existing conflict error.

Out of scope are Codex memory, `CLAUDE_CONFIG_DIR` and `autoMemoryDirectory` overrides, subfolders, and creating or deleting memory files from md2.

## Test plan

* Desktop tests cover slug resolution for primary and linked checkouts, invalid names, folder containment, missing and empty folders, list, load, update, watcher filtering and path-free errors.
* Test Electron and remote-control requests, host-side writes, event delivery, unsubscribe, disconnect, reconnect and missed changes. Verify GitHub skips memory silently.
* Test ordering, labels, tooltips, same-name documents, partial failures, stale loads and watcher cleanup across project and branch switches.
* Test delayed and explicit saves, dirty document staging, action preparation, mixed batches, independent memory and Git failures, external edits before a write, already matching saves, same-name repository files, failed writes and retry, newer drafts during saves and read-only access. Verify memory never reaches Git or repository state.
* Test clean reload, dirty conflict, additions, deletions and local write events before and after save completion. Run related instruction, tree, open-document, batcher, persistence, bridge and watcher tests only.

## Acceptance criteria

* Electron and remote-control sessions show the same host memory files across worktrees. Every direct Markdown file appears after repository instructions with the specified label and tooltip. Same-name files open and save independently.
* Missing folders and GitHub projects add no entries or warnings. Listing or read failures warn without blocking other instructions. Absolute memory and home paths stay on desktop.
* Normal Markdown saves and action preparation persist memory through existing batching without Git activity for memory. Successful saves clear only the saved revision. Failed writes preserve drafts and report errors. Read-only projects block editing.
* External changes refresh clean documents and update the tree without reload. Unsaved drafts survive conflicts. Local saves raise no conflict. Remote reconnect catches missed changes. No stale results appear after project or branch switches.
* Related regression tests pass.

## affected files

* `desktop/src/project/claude_memory_files.js` (new) and `claude_memory_files.test.mjs` (new)
* `desktop/src/shell/local_bridge_dispatch.js`, `local_bridge_dispatch.test.mjs`
* `desktop/src/shell/preload.js`
* `app/src/data/data_types.ts`
* `app/src/data/electron_data_bridge.ts`
* `app/src/services/data/local_git_storage_service.ts`, `local_git_storage_service.node.test.ts`
* `app/src/services/data/data_service.ts`
* `app/src/services/agent_instructions/agent_instruction_file.ts`
* `app/src/services/agent_instructions/agent_instructions_service.ts`, `agent_instructions_service.node.test.ts`
* `app/src/services/project/project_loading.ts`, `agent_instruction_project_loading.test.ts`
* `app/src/services/project/project_persistence_service.ts`, `project_persistence_service.node.test.ts`
* `app/src/services/open_files_service.ts`, `open_files_service.node.test.ts`
* `app/src/components/editor/data_sources/instruction_markdown_data_source.ts`, `instruction_markdown_data_source.node.test.ts`
* `app/src/data/file_tree.ts`, `file_tree.node.test.ts`
* `app/src/components/text_view/file_tree_view.tsx`, `agent_instruction_file_tree.test.tsx`
* `desktop/src/project/project_files.js`, `project_files.test.mjs`
* `desktop/src/integrations/remote_control_service.js`, `remote_control_service.test.mjs`
* `app/src/services/data/remote_control_storage_service.ts`, `remote_control_storage_service.node.test.ts`
* `app/src/services/data/remote_control_project_watch.ts`, `remote_control_project_watch.node.test.ts`
* `app/src/data/commit_batcher.ts`, `commit_batcher.test.ts`
* `app/src/services/data/card_operation_context.ts`, `card_operations.ts`
* `app/src/services/project/expected_persistence_storage.ts`, `expected_persistence_outcomes.ts` and related tests
* `app/src/components/text_view/tab_bar.tsx`
