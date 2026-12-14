---
author: 
id: B_414
internalId: 065258eb-e199-4953-8e87-a46ca3ce44c9
title: Error: JSON file does not exist in active project:
status: ready
owner: 
affects:
agents:
  - design/activity/card__065258eb-e199-4953-8e87-a46ca3ce44c9.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 167959050
sentryOrganization: elastetic
branch: b_414_error_json_file_does_not_exist_in_active_project
worktree: 3
changedFiles:
  - app/src/services/json/json_link_navigation.test.ts
  - app/src/services/json/json_link_path.node.test.ts
  - app/src/services/json/json_link_path.ts
---
## Sentry issue

**Title:** Error: JSON file does not exist in active project: design/feature_descriptions/app/src/project_template/actions/architecture.json

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/167959050/)

**First seen:** 2026-12-14T09:27:07Z

**Last seen:** 2026-12-14T09:27:07Z

**Occurrences:** 1

**Release:** desktop@1.0.0

**Environment:** production

**Culprit:** EventTarget.open(desktop/renderer/assets/index-CnfiXCaT)

**Event ID:** 3f9c1c9ede1347c38524718d3eda0462

### Application stack frames

* `app:///desktop/renderer/assets/index-CnfiXCaT.js:28:1487` — HTMLDivElement.r
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:11:28331` — vf
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:11:28510` — yf
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:10:127820` — Gu
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:10:15085` — $t
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:10:131597` — unknown function
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:10:126590` — zu
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:886:94806` — onClick
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:2555:21678` — unknown function
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:2555:14995` — Gzt
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:796:22693` — n2e
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:796:22558` — t2e
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:796:22244` — e2e
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:522:62372` — EventTarget.open

&#x20;

1: Tried to open a file that was in the same repository

2: this is not a valid excuse to not open a json file. any valid file should be opened. if it is a relative path, resolve it to the repository path, otherwise use the full path.

## Current state

`resolveJsonLink` resolves every non-absolute JSON link relative to the Markdown document containing it. A repository-relative link such as `app/src/project_template/actions/architecture.json`, clicked from a card under `design/feature_descriptions`, therefore becomes `design/feature_descriptions/app/src/project_template/actions/architecture.json`.

The requested file exists in the repository, but the derived path does not. `JsonDataService.open` correctly rejects that nonexistent path before loading it. Absolute JSON paths already remain absolute and are opened as project documents when they are inside the active repository or as local documents otherwise.

## implementation details

* Update `resolveJsonLink` to first match a decoded relative JSON path directly against `ProjectSnapshot.repositoryFiles`. Use the canonical repository path when a match exists.
* If there is no direct repository match, keep the existing Markdown-document-relative resolution. This preserves links such as `../data/config.json`. A direct repository match takes precedence when both interpretations exist.
* Keep absolute path handling unchanged. Paths inside the active repository resolve to project JSON; paths outside it use the full path and resolve to local JSON.
* Keep missing-file and malformed-JSON reporting in `JsonDataService`; the defect is in path resolution, not loading.
* Add focused resolver and navigation tests for repository-relative links from nested Markdown files, existing document-relative links, absolute paths, path casing, and missing files.

## acceptance criteria

* Clicking `app/src/project_template/actions/architecture.json` from a Markdown file under `design/feature_descriptions` opens the existing repository JSON file.
* Existing document-relative JSON links continue to resolve from the directory containing the Markdown file when no repository-relative match exists.
* When both repository-relative and document-relative targets exist, the repository-relative target opens.
* Absolute JSON paths inside the active repository open as project documents, while absolute paths outside it open as local documents using the full path.
* Missing, unreadable, and malformed JSON files still show an error and do not open an editor.
* HTTP, anchor, query, fragment, and non-JSON links retain their current behavior.
