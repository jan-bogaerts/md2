---
author: 
id: B_403
internalId: 62a28719-8dd7-41e8-bcc9-442e46f77cb9
title: Error: Worktree patch generation exceeded complexi
status: ready
owner: 
affects:
agents:
  - design/activity/card__62a28719-8dd7-41e8-bcc9-442e46f77cb9.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 164179565
sentryOrganization: elastetic
branch: b_403_error_worktree_patch_generation_exceeded_complexi
worktree: 1
changedFiles:
  - desktop/package-lock.json
  - desktop/package.json
  - desktop/src/git/diff_service.js
  - desktop/src/git/diff_service.test.mjs
---

## Current state

Commit reviews use the patch from `git show`. Worktree reviews list changes with Git, then load the selected file from the merge base and disk. Electron generates the patch synchronously with the JavaScript `diff` package.

The generator aborts after 250 ms or 100,000 edits. Comparing the French translation file before and after Vidsy commit `099237dbb` reproduced the timeout on all three attempts. The viewer could not open the file.

## Implementation details

1. Keep commit reviews on `git show`. In `desktop/src/git/diff_service.js`, keep the live worktree manifest check and distinguish untracked paths from tracked additions using `context.untracked`.
2. For tracked files, run `git --literal-pathspecs diff --find-renames <baseCommit> -- <path>` in the assigned worktree. Include both paths for renames. This compares the merge base with the current working tree, including staged and unstaged edits.
3. For untracked files, run `git diff --no-index -- /dev/null <path>`. Treat exit code 1 with a complete patch as success only for this command.
4. Run both commands asynchronously with argument arrays, `--no-ext-diff`, `--no-textconv`, and the existing output limit. Return Git's patch unchanged. Preserve guarded reads of complete old and new contents for Markdown review and keep the bridge response unchanged.
5. Remove the JavaScript patch generator, its limits, and the direct `diff` dependency from the desktop package and lockfile. Replace the complexity-bound test in `desktop/src/git/diff_service.test.mjs` with mocked Git regression tests.

## Acceptance criteria

- The translation change from `099237dbb` opens in worktree review without the complexity error. Commit review still displays the original Git patch.
- Selecting a modified, added, deleted, renamed, or untracked file displays only that file's changes. Paths with spaces or Git pathspec characters work literally.
- Markdown review still receives complete file contents. Review leaves HEAD, the index, and working files unchanged.
- Tests cover both Git commands, untracked exit code 1, and genuine failures. Stale paths, Git errors, and output overflows show the existing unavailable state without displaying a partial patch.

## Sentry issue

**Title:** Error: Worktree patch generation exceeded complexity bound: vidsy_ai_electron/src/locales/fr/translation.json

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/164179565/)

**First seen:** 2026-11-27T13:00:17Z

**Last seen:** 2026-11-27T13:00:17Z

**Occurrences:** 1

**Release:** desktop@0.12.1

**Environment:** production

**Culprit:** Wre(desktop/renderer/assets/index-uWHIILnx)

**Event ID:** d6489aea5da8490a80eb12a246c42399

### Application stack frames

- `app:///desktop/renderer/assets/index-uWHIILnx.js:2561:125835` — async yYt.loadFile
- `app:///desktop/renderer/assets/index-uWHIILnx.js:2561:127029` — async xYt.loadFile
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2555` — Kre
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2423` — rh
- `app:///desktop/renderer/assets/index-uWHIILnx.js:151:2275` — Wre
