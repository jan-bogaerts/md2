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

MD2 stores one Sentry project slug per MD2 project in local settings. A slug is the project identifier in its Sentry URL. Connect checks access to that project. Manual imports and automatic checks every 15 minutes use the same project filter.

MD2 detects previously imported issues by Sentry base URL, organization and issue ID. Event retrieval also works without a project slug.

## Implementation details

* Replace `project: string` with `projects: string[]` in settings and API requests. When reading `md2.sentry.connections`, convert each saved slug to a one-item list. Preserve all other settings, including first-import confirmation.
* Let users add and remove slugs in the Sentry tab. Require at least one slug. Trim entries and reject blanks, duplicates and `-1` (Sentry's filter for all accessible projects). Share one base URL, organization, token, environment and set of card defaults.
* On Connect or Reconnect, validate each slug separately with the shared token. Name the failing slug on error. Save the list only after all checks pass. On HTTP 401, clear the token and disable automatic imports without saving the attempted list.
* For imports, use [Sentry's organization issues endpoint](https://docs.sentry.io/api/events/list-an-organizations-issues/) with repeated parameters such as `?project=app&project=desktop`. This replaces the proposed per-project download loop with one paginated query.
* On connect or save, compare the sorted slugs with the last saved selection. Reset first-import confirmation when membership changes. Include the sorted list in the key MD2 uses to check whether an import still matches current settings. Ignore results, errors and confirmations from an obsolete selection.

## Acceptance criteria

* Existing single-project connections continue to work without re-entering credentials.
* Users can add and remove projects, reconnect and reopen MD2 with the saved selection intact.
* An empty list, blank entry, duplicate, `-1` or inaccessible project produces a clear error. The saved project list stays unchanged.
* Manual and automatic imports include unresolved issues from all selected projects in the configured environment across all result pages. Repeated imports create no duplicate cards.
* After adding or removing a project, the first import that finds unseen issues shows their combined count. MD2 creates no cards until the user confirms. Reordering slugs alone does not reset confirmation.
* If the selection changes during an import, the old request cannot create cards, disable the new connection or authorize a new import.

## Affected files

* `app/src/components/config/sentry_config_section.tsx` and `sentry_config_section.grouped.test.tsx` cover slug editing, validation and reconnecting.
* `app/src/services/sentry/sentry_types.ts` and `sentry_connection_service.ts` define settings, migrate saved connections and validate access.
* `app/src/services/sentry/sentry_api_client.ts` and `sentry_import_service.ts` build project filters, collect pages and guard pending imports.
* Update each service file's adjacent `.node.test.ts` tests and the connection fixture in `app/src/components/shell/menu/app_menu.test.tsx`.
