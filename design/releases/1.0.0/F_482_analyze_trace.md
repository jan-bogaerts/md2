---
author: 
id: F_482
internalId: 76b09967-dbc4-4659-80fe-776b01d6a527
title: analyze trace
status: ready
owner: 
affects:
agents:
  - design/releases/1.0.0/card__76b09967-dbc4-4659-80fe-776b01d6a527.json
policy:
changedFiles:
  - app/src/components/actions/editor/action_definition_fields.grouped.test.tsx
  - app/src/components/actions/editor/action_definition_fields.tsx
  - app/src/components/card_view/affects_editor_dialog.grouped.test.tsx
  - app/src/components/card_view/affects_editor_dialog.tsx
  - app/src/components/editor/file_search/markdown_file_search_config_cell.ts
  - app/src/components/editor/file_search/markdown_file_search_realm_plugin.ts
  - app/src/components/editor/file_search/markdown_file_search_typeahead_plugin.tsx
  - app/src/components/editor/markdown_editor.tsx
  - app/src/components/editor/markdown_editor_file_search.test.tsx
  - app/src/components/editor/markdown_editor_reliability.real.test.tsx
  - app/src/components/hooks/use_repository_files.test.ts
  - app/src/components/hooks/use_repository_files.ts
  - app/src/components/text_view/file_tree_view.grouped.test.tsx
  - app/src/components/text_view/file_tree_view.tsx
  - app/src/services/data/data_service.ts
  - app/src/services/project/project_loading.test.ts
  - app/src/services/project/project_loading.ts
after: 255739ac-b987-4ed0-97da-788772827592
---

check this trace: [Trace-20261125T134807.json](file:///C:/Users/janbo/Documents/dev/Trace-20261125T134807.json)

what we experience: sometimes the markdown editor hampers a little bit. it can't always follow the typing. but it is hard to capture, most of the time it is ok, just sometimes.  Perhaps it is visible in this performance trace?

What we did change recently: if the files in the repository change, we rebuild the list of files and i notice the most problems when agents are also running and thus, file changes can occur.

## Current state

The trace does not contain keyboard or input events and does not capture the reported delay. Apart from profiler startup, its longest renderer task is 6.1 ms, so it neither confirms nor excludes the intermittent typing problem.

`ProjectLoading.handleProjectWatchEvent` treats a removed path or a path absent from the current repository list as structural. It debounces structural events for 250 ms, then calls `storage.listRepositoryFiles`. Local storage runs two Git commands, returns the complete repository list, and replaces `ProjectSnapshot.repositoryFiles`.

When the list changes, `ProjectLoading.refreshRepositoryList` calls the broad `DataService.changed` event. Every `useProjectState` subscriber receives a new snapshot although only `repositoryFiles` changed. `MarkdownEditor` is one such subscriber; it uses the list only for file-search typeahead but rerenders the complete editor and rebuilds its MDXEditor plugin configuration. Other UI consumers include the file tree, affects editor, and action-definition fields.

The watcher already reports settled changes per path. It reports an existing path as `changed` and a missing path as `removed`; the renderer can distinguish an addition from a content change by checking whether the path is already in the repository list. A full repository listing remains necessary for initial project loading and recovery after the watcher was unavailable.

## implementation details

* Replace the debounced full repository-list refresh with a debounced map of repository-file outcomes keyed by normalized path. Store the latest outcome per path so a create/delete or delete/recreate sequence has one final result. Keep the debounce bounded by the existing 250 ms timeout.
* Treat `removed` as absent. Treat a settled non-removed event for a path missing from the current list, including the pending outcomes, as present. Existing-path content changes must not change or republish the repository file list.
* Apply the accumulated additions and removals to `ProjectState.repositoryFiles` once per batch. Exclude agent instruction paths, remove duplicates, preserve sorted repository-relative paths, and retain the existing array reference when the effective list is unchanged.
* Do not call `storage.listRepositoryFiles` for normal watcher events. Keep a full listing during initial/full project loading and add it to watcher recovery before applying later events, so changes missed while watching was unavailable are reconciled.
* Add a specific `repositoryFilesChanged` event to `DataService`. Dispatch it only after the effective repository file array changes. A repository-file-only watcher batch must not call the broad `changed` event. Keep the existing per-path `repositoryChanged` event for consumers that react to the changed file itself.
* Add a `useRepositoryFiles` hook backed by `useSyncExternalStore`. Its snapshot must be the stable service-owned repository file array, not a revision counter.
* Move UI subscriptions that render repository-file data from `useProjectState` to `useRepositoryFiles`. This includes markdown file search, the file tree, the affects editor, and action-definition fields. Place the markdown subscription inside `MarkdownFileSearchTypeaheadPlugin`, so a repository-list update does not rerender `MarkdownEditor` or recreate its MDXEditor plugin array.
* Keep `ProjectSnapshot.repositoryFiles` as the canonical list used by non-React services and persistence operations. This change separates its notification path; it does not introduce another source of truth.
* Add focused tests for batched add/remove ordering, unchanged-path events, missed-event recovery, stable array identity, scoped event dispatch, and repository-file UI subscriptions. Add a markdown-editor regression test proving a repository-list change updates file-search results without rerendering or replacing the active editor document.

## acceptance criteria

* A burst of repository additions and removals produces one repository-file update after the debounce period and does not call `listRepositoryFiles`.
* The latest settled outcome wins when the same path is created and removed, or removed and recreated, within one batch.
* Editing the contents of an existing repository file does not replace or republish the repository file array.
* Initial project loading and watcher recovery still obtain a complete repository listing. Recovery reconciles paths changed while the watcher was unavailable.
* Repository files remain normalized, unique, sorted, and free of agent instruction paths.
* An effective repository-list change emits `repositoryFilesChanged` and does not emit the broad `changed` event solely for that change.
* React components interested in repository files update through `useRepositoryFiles`; unrelated `useProjectState` consumers do not rerender.
* Repository-list changes do not rerender `MarkdownEditor`, replace its active document, disturb its selection, or delay typing. File-search typeahead sees the updated list.
* Existing per-path repository handling, markdown reloads, action reloads, configuration reloads, persistence-outcome classification, and merge-conflict handling remain unchanged.
* Focused project-loading, project-state, repository-file hook, file-search, and markdown-editor tests pass, and `npm run lint` passes.
