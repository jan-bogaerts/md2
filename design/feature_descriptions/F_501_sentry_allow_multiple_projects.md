---
author: 
id: F_501
internalId: a6c386b0-c726-4a37-ac80-eec7166228ef
title: sentry allow multiple projects
status: ready
owner: 
affects:
agents:
  - design/activity/card__a6c386b0-c726-4a37-ac80-eec7166228ef.json
policy:
branch: f_501_sentry_allow_multiple_projects
worktree: 1
after: 116143e4-6136-4ad3-ac46-a0537a754c03
---
Some projects, like for md2, we have multiple (2 for md2) sentry projects, so both should be configurable in the app so we can pull in from both projects

In the config dialog, we have the 'sentry' tab which has a 'project' section. This currently only supports 1 project. instead we should allow the user to add multiple projects. \
I believe we only need to add the possibility to add multiple project slugs? I don't think we need multiple authentications?

When we download the sentry issues, we just loop over every project slug.

## Current state

The Sentry tab stores one project slug per MD2 project. Both connection validation and issue imports use that slug to filter Sentry's organization issues endpoint. Manual and automatic imports share the same polling logic.

MD2 detects previously imported issues by Sentry base URL, organization and issue ID. Event retrieval also works without a project slug.

## Implementation details

* Replace `project: string` with `projects: string[]` in the settings and API request types. Migrate each saved slug to a single-item list and preserve the other settings.
* Let users add and remove slugs in the Sentry tab. Trim entries, reject blanks and duplicates, and require at least one slug. Keep one base URL, organization, token, environment and set of card defaults.
* On Connect, validate each slug with the shared token. Identify any failing slug and save the selection only after all checks pass.
* For imports, use [Sentry's organization issues endpoint](https://docs.sentry.io/api/events/list-an-organizations-issues/) with repeated parameters such as `?project=app&project=desktop`. This replaces the proposed per-project download loop with one paginated query.
* Include the sorted slug list in the polling key. On connect or save, reset first-import confirmation when the selection changes. Discard pending results and confirmations for the previous selection.

## Acceptance criteria

* Existing single-project connections continue to work without re-entering credentials.
* Users can add and remove projects, reconnect and reopen MD2 with the saved selection intact.
* An empty list, blank entry, duplicate or inaccessible project prevents saving and produces a clear error.
* Manual and automatic imports include unresolved issues from all selected projects in the configured environment across all result pages. Repeated imports create no duplicate cards.
* After a selection change, MD2 asks once for confirmation with the combined count of unseen issues before creating cards. Reordering slugs alone does not trigger confirmation.
