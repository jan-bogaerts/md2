---
author: 
id: B_432
internalId: 002704d6-9b22-4162-9902-374ad58de247
title: sentry button disapeared after clicking
status: ready
owner: 
affects:
agents:
  - design/activity/card__002704d6-9b22-4162-9902-374ad58de247.json
policy:
branch: b_432_sentry_button_disapeared_after_clicking
worktree: 3
changedFiles:
  - app/src/components/config/config_page.test.tsx
  - app/src/components/config/config_page.tsx
  - app/src/components/config/sentry_config_section.grouped.test.tsx
  - app/src/components/config/sentry_config_section.tsx
  - app/src/components/hooks/use_sentry_draft.ts
  - app/src/components/shell/menu/app_menu.test.tsx
  - app/src/components/shell/menu/app_menu.tsx
  - app/src/services/sentry/sentry_connection_service.node.test.ts
  - app/src/services/sentry/sentry_connection_service.ts
  - app/src/services/sentry/sentry_import_service.node.test.ts
  - app/src/services/sentry/sentry_import_service.ts
after: 7c7eafbd-ac7c-4ad3-8236-a5e2ba4f1f17
---
I changed the token for the sentry configuration. Saved the changes, then clicked on the 'import sentry issues' button on the 'run' tab of the app-menu-bar. This just made the button disapear.

Several things went wrong here:

* after saving the new config, it seems the app closes the connection and the user needs to create the connection again from the config menu. this makes 0 sense. user should not have to connect/reconnect/close any connection to sentry. there can be a 'test' connection button to see if all config is ok, but there is no need for connecting anything.&#x20;
* if there is a problem with the config, show an error when the user saves the config.
* if the new sentry config is not valid, don't hide the button, disable it. and not when user clicks on it, when the config is saved!

## Current state

`SentryConfigForm` keeps token edits in a local draft. Only **Connect** or **Reconnect** validates and stores them. The configuration page can report **Config saved** while imports still use the old token.

If Sentry returns 401 or 403 during import, `SentryConnectionService` marks the configuration as unauthenticated. `AppMenu` then removes the button. The Run tab shows no error. Sentry authenticates each request with a token and requires no persistent connection.

## Implementation details

* Move the project-specific draft into `SentryConnectionService`. Remove Connect, Reconnect and Disconnect. Keep the token in local application storage, outside project files.
* In `ConfigPage`, validate changed Sentry settings before applying other changes. Check required fields and call `validateProject` for each configured project, including after a token-only change.
* On failure, keep the draft open, report the error through `dialogService` and block manual and automatic imports. Preserve the last saved settings. Cancel discards the draft and restores the previous import state.
* On success, save the validated settings and update import availability immediately. Use the same state for both import controls and automatic polling. Keep the Run button visible for an open project.
* If an import returns 401 or 403, report the access error and disable further imports until validation succeeds.

## Acceptance criteria

* Saving a valid replacement token makes the next import use it without a separate connection step.
* Saving incomplete settings, an invalid token or a project without access shows an error immediately. No success message appears, and **Import Sentry issues** is visible but disabled.
* Correcting and saving the settings enables imports again. Saving unrelated settings works when Sentry is unconfigured.
* If access expires after a successful save, the user sees the import error and the button remains visible but disabled.
* Regression tests cover token replacement, failed validation, cancellation and authorization failures. The menu test checks that the button stays visible and disabled when imports are unavailable.
