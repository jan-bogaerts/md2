---
author: 
id: B_386
internalId: d1f4b465-5211-49e9-9e19-5f4ff6e48a5b
title: refresh models no longer working
status: ready
owner: 
affects:
agents:
  - design/activity/card__d1f4b465-5211-49e9-9e19-5f4ff6e48a5b.json
policy:
branch: b_386_refresh_models_no_longer_working
worktree: 3
changedFiles:
  - app/src/services/agents/codex_cli_update_service.ts
---

We have the 'refresh models' function that checks the codex and claude agents to see if there are new models and updates our internal list.

This worked last time, but now it no longer is working. we know that codex has new models (gpt-6.2 sol) but the refresh does nothing.

this needs fixing.

## Current state

The refresh controls correctly request a forced catalog reload. The desktop host starts the configured Codex or Claude executable and reads the models exposed by that installed client.

Codex model discovery currently uses the installed Codex CLI without checking whether a newer CLI is available. The investigated installation runs Codex CLI `0.160.0`, whose catalog does not contain GPT-6.2. GPT-6.2 Sol and Astra were added to the Codex catalog in `0.171.0`. Refresh therefore succeeds but returns the same model list, which makes the control appear to do nothing.

MD2 already has a fixed, user-initiated Codex update operation and reports update failures through `dialogService`. That operation is currently offered only when a model-cache incompatibility is detected. Claude discovery is not affected by this Codex version issue.

## Implementation details

- When the user requests a Codex model refresh, ask whether Codex should be upgraded first. Provide an `Update Codex` action and a cancel option. Do not install anything without confirmation.
- On confirmation, use the existing Codex update bridge, which runs the fixed `npm install --global @openai/codex@latest` command. Do not accept a command or package name from the renderer.
- After a successful upgrade, start a new Codex catalog discovery and publish the returned catalog through the existing `AgentCapabilitiesService` flow.
- If the user cancels, do not update Codex or refresh the catalog.
- If the upgrade fails, report the error through `dialogService`, retain the existing catalog, and do not start discovery with the old CLI.
- Keep the update-and-refresh workflow shared by every Codex refresh control. Do not duplicate it in individual components.
- Keep Claude refresh behavior unchanged because Claude discovery does not use the Codex updater.
- Prevent concurrent update or refresh requests for the same Codex account while the workflow is active.
- Add focused tests for confirmation, cancellation, successful update followed by discovery, update failure, duplicate requests, and unchanged Claude behavior.

## Acceptance criteria

- Requesting a Codex model refresh asks the user whether to upgrade Codex before making any installation change.
- Cancelling leaves the installed Codex version and current model catalog unchanged.
- Confirming runs the existing fixed Codex update operation exactly once.
- A successful update is followed by a fresh catalog discovery for the selected Codex account.
- Models exposed by the upgraded Codex catalog, including GPT-6.2 when available to the account, appear in every model selector.
- An update failure is shown to the user, preserves the previous catalog, and does not run catalog discovery.
- Repeated refresh requests cannot start concurrent Codex updates or catalog probes for the same account.
- Refreshing Claude does not show a Codex update prompt and continues to refresh Claude directly.
- Existing startup discovery, account-specific catalogs, configured custom profiles, and catalog error handling remain unchanged.
- Focused app and desktop tests and their respective linters pass.
