---
author: 
id: F_484
internalId: 4a77fb7e-a00b-4201-bab0-44c590475d91
title: file diff files list show operation with color
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__4a77fb7e-a00b-4201-bab0-44c590475d91.json
policy:
branch: f_484_file_diff_files_list_show_operation_with_color
worktree: 1
---

We currently show a list of files that were changed in a diff-view. this works, but we just list the files, we don't indicate if they were added, deleted or changed. best if we do this with color? red \= deleted, green \= new

## Current state

`DiffWorkspaceFilesTab` renders every changed file as a path-only text button. Worktree manifests already provide `added`, `deleted`, `modified`, or `renamed` through `DiffWorkspaceEntry.changeType`; renamed entries display `oldPath -> path`. Commit manifests contain only `CardCommit.filePaths`, so `CommitDiffWorkspaceSource` cannot classify a file until its full diff is loaded.

## Implementation details

* Define **operation** as Git's classification of one changed path: `Added`, `Deleted`, `Modified`, or `Renamed`.
* Add a compact operation label before each path in `DiffWorkspaceFilesTab`. Use `success.main` for `Added`, `error.main` for `Deleted`, and `text.secondary` for `Modified` and `Renamed`. Keep the label text visible so color is not the only indication. Color only the label; keep paths at normal link color.
* Keep renamed paths formatted as `oldPath -> path`. The `Renamed` label describes the operation; selection and tab identity continue using the new `path`.
* Make `DiffWorkspaceEntry.changeType` required. Worktree manifests already satisfy this contract.
* Add a commit-manifest bridge operation that runs Git name-status output for the selected commit and returns `{ changeType, oldPath?, path }[]` without loading file contents or the full patch. Handle spaces and rename pairs with null-separated output, matching worktree manifest parsing. Expose the operation through Electron preload, local dispatch, renderer bridge types, and remote-control bridge.
* Change `CommitDiffWorkspaceSource.loadManifest` to use this commit-manifest operation. Keep `generateFileDiff` unchanged for lazy loading after selection; its existing callers retain current behavior.
* If manifest loading fails, preserve existing scoped error state and `dialogService` report. Empty manifests still show `No changed files`.
* Add focused tests for all four labels and colors, renamed path display and selection, commit name-status parsing, bridge routing, manifest failure, and confirmation that listing files does not load full patches.

## Acceptance criteria

* Commit and worktree file lists show `Added`, `Deleted`, `Modified`, or `Renamed` beside every path as soon as the manifest loads.
* `Added` uses theme `success.main`; `Deleted` uses theme `error.main`; `Modified` and `Renamed` use theme `text.secondary`.
* Operation text remains visible in light and dark themes, and file meaning does not depend on color alone.
* Renamed entries show `oldPath -> path`; opening one loads and activates the new path exactly once.
* Commit manifest loading reads name-status metadata only. It does not load file contents or a full commit patch.
* File selection still loads only the selected diff. Existing tab reuse, search, empty, loading, and error behavior remains unchanged.
* Added, deleted, modified, renamed, empty-manifest, and manifest-error tests pass for affected diff services and components. App lint and typecheck pass.
