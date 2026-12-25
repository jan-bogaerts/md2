---
author: 
id: F_503
internalId: b1016392-ad47-4655-8940-128ae0b4b4df
title: add support for memory.md
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__b1016392-ad47-4655-8940-128ae0b4b4df.json
policy:
branch: f_503_add_support_for_memory_md
worktree: 2
---

claude uses a file memory.md to store memory notes. Not certain yet where physically on disk. Also not certain how codex does this, but most likely also has something similar.

In list view, we already show a tree node with all the agent instruction files. This should be included in that list

## Current state

F_189 added virtual `agent instructions` tree folder. `findAgentInstructionPaths` (`agent_instruction_paths.ts`) picks instruction files from Git-visible repository index. `AgentInstructionsService.load` reads each one through `StorageService.loadTextFile`, which desktop restricts to paths inside project root (`ensureInsideRoot` in `desktop/src/project/project_files.js`). `AgentInstructionFile` holds only `path` and `content`; path is repository-relative and also serves as open-document identity. Saves go through commit batcher (`scheduleFileCommit`) from `InstructionMarkdownDataSource.commit` and `ProjectPersistenceService.flushPendingChanges`. Desktop `watchProject` watches project root only.

Claude Code auto memory lives outside repository: `<home>/.claude/projects/<slug>/memory/`. Folder holds `MEMORY.md` (index Claude loads each session) plus one `*.md` file per memory. `<slug>` is absolute main-repository root path with every non-alphanumeric character replaced by `-` (example: `C:\Users\me\dev\md2` gives `C--Users-me-dev-md2`). All worktrees of one repository share that folder. Files are per machine and never in Git, so md2 currently cannot see, read, or save them.

Precedent for non-Git writes exists: `DataService.saveLocalJsonFile` writes through storage bridge, then calls `saveReference.acknowledge()`.

Codex memory is out of scope; add later in separate card once its location is verified.

## implementation details

* **Claude memory file**: any `*.md` file directly inside Claude memory folder of current project (no subfolders). Folder missing means no memory files; this is normal, not an error.
* Desktop: add `desktop/src/project/claude_memory_files.js` with `listClaudeMemoryFiles(project)`, `loadClaudeMemoryFile(project, name)`, `saveClaudeMemoryFile(project, file)`, `watchClaudeMemory(project, onChange, onError)`. Module resolves folder from main-repository root (`git rev-parse --path-format=absolute --git-common-dir`, parent folder) plus `os.homedir()`. `name` must be plain file name ending in `.md` with no path separator or `..`; reject anything else with clear error. Absolute folder path never leaves desktop process.
* Expose these four methods through `local_bridge_dispatch.js`, `preload.js`, `electron_data_bridge.ts`, and as optional `StorageService` members implemented by `LocalGitStorageService`. GitHub and remote-control storage do not implement them; memory loading is then skipped without warning because capability is absent by design.
* Extend `AgentInstructionFile` with `source: 'repository' | 'claudeMemory'`. For `claudeMemory`, `path` is file name inside memory folder. Add `agentInstructionDocumentKey(file)` returning `path` for repository files and `claude-memory:<name>` for memory files; use it as open-document identity, tree node id, and event key, so memory names never collide with repository paths.
* `AgentInstructionsService.load` loads repository files as today, then lists and loads memory files when storage supports it. One unreadable memory file reports one warning via `dialogService` and is skipped, same as repository files. Listing failure reports one warning; repository instructions still load. Stale-load rejection and project/branch reset cover memory files too. Published files sort repository files first, then memory files by name.
* File tree: `buildAgentInstructionsFolder` labels memory children `claude memory/<name>`, flat inside `agent instructions` folder, structurally read-only like other children. Tab tooltip shows same label.
* Save: `InstructionMarkdownDataSource.commit` and `ProjectPersistenceService.flushPendingChanges` branch on `source`. `claudeMemory` calls new `DataService.saveClaudeMemoryFile(file, saveReference)` (direct write via storage, then `saveReference.acknowledge()`); no commit batcher, no Git commit. Write failure keeps document dirty and reports through `dialogService.error`. Project read-only mode still blocks editing (`projectAccessService.requireWritable`).
* Watch: after successful load, renderer starts `watchClaudeMemory`; stop it on project switch, branch switch, or clear. Desktop reports `{ changeKind, name }` for `*.md` files directly in folder, debounced like `watchProject`. Renderer routes event to `AgentInstructionsService`: changed file with clean document reloads content; changed file with dirty document keeps local draft and reports existing external-change conflict error; removed file is removed; new file is loaded and added. Own writes must not raise conflict: ignore event when loaded content equals content on disk. When folder does not exist at load time, no watcher starts; folder created later appears on next project load.
* Out of scope: Codex memory, `CLAUDE_CONFIG_DIR` or `autoMemoryDirectory` overrides, memory subfolders, creating or deleting memory files from md2.
* Tests: desktop slug and folder resolution (incl. worktree), name validation, missing folder, list/load/save, watcher filtering; renderer memory loading, partial failure, capability absent, document key uniqueness, tree labels, direct save acknowledge and failure, flush of dirty memory document, watcher clean reload, dirty conflict, add, remove, own-write no conflict.

## acceptance criteria

* Desktop project with Claude memory folder shows every `*.md` file of that folder under `agent instructions` as `claude memory/<name>`, after repository instruction files.
* Worktree of same repository shows same memory files as primary checkout.
* Missing memory folder shows no memory entries and no warning. GitHub and remote-control projects show no memory entries and no warning.
* Absolute home or memory folder path never appears in tree, tab, or renderer state.
* Opening memory file uses existing Markdown editor. Saving writes file directly on disk, creates no Git commit, and clears dirty state. Failed write keeps draft dirty and shows error. Read-only project blocks editing.
* Memory file named like repository instruction (e.g. `MEMORY.md` beside repo `MEMORY.md`) opens as separate document.
* External change by Claude refreshes clean open memory document; never overwrites unsaved draft, shows conflict error instead. New memory file appears and deleted one disappears without project reload. md2's own save raises no conflict.
* One unreadable memory file warns and is skipped; other instruction files stay usable. Project or branch switch cannot publish stale memory results.
* Existing agent-instruction, tree, open-document, persistence, and watcher tests still pass.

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