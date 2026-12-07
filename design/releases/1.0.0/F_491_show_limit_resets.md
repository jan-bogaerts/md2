---
author: 
id: F_491
internalId: d9bb1934-d988-4967-a890-6c7a10ae5bf5
title: show limit resets
status: ready
owner: 
affects:
agents:
  - design/releases/1.0.0/card__d9bb1934-d988-4967-a890-6c7a10ae5bf5.json
policy:
changedFiles:
  - app/src/components/actions/run/schedule/action_schedule_options.node.test.ts
  - app/src/components/actions/run/schedule/action_schedule_owner.test.tsx
  - app/src/components/shell/claude_rate_limit_details.tsx
  - app/src/components/shell/claude_rate_limit_status.grouped.test.tsx
  - app/src/components/shell/codex_rate_limit_details.tsx
  - app/src/components/shell/codex_rate_limit_status.grouped.test.tsx
  - app/src/components/shell/codex_rate_limit_status.tsx
  - app/src/components/shell/codex_reset_credit_section.tsx
  - app/src/data/electron_codex_runtime_bridge.ts
  - app/src/data/electron_runtime_bridges.node.test.ts
  - app/src/services/agents/agent_capabilities_service.service.test.ts
  - app/src/services/agents/codex_cli_update_service.service.test.ts
  - app/src/services/agents/codex_rate_limit_service.service.test.ts
  - app/src/services/agents/codex_rate_limit_service.ts
  - app/src/services/data/remote_control_codex_runtime_bridge.node.test.ts
  - app/src/services/data/remote_control_codex_runtime_bridge.ts
  - desktop/src/actions/agent/agent_usage_poll_context.js
  - desktop/src/actions/agent/agent_usage_poll_service.js
  - desktop/src/actions/agent/agent_usage_poll_service.test.mjs
  - desktop/src/actions/agent/codex_reset_credit_redeemer.js
  - desktop/src/actions/agent/codex_reset_credit_redeemer.test.mjs
  - desktop/src/shell/local_bridge_dispatch.js
  - desktop/src/shell/local_bridge_dispatch.test.mjs
  - desktop/src/shell/preload.js
  - desktop/src/shell/preload.test.mjs
after: 81945bc3-4379-47cc-aba7-01dc2a40d9fb
---

Claude and codex sometimes offer limit resets that a user can apply.&#x20;

Can we provide a link that would trigger an account reset? Perhaps this is an api call or something?

## Current state

Codex already returns banked reset offers through `account/rateLimits/read`. The desktop runtime normalizes `rateLimitResetCredits` per agent account and exposes them through the renderer bridge, but the Codex limit details only render usage buckets and reset times. The installed Codex app-server protocol also supports `account/rateLimitResetCredit/consume` with a reset-credit ID and an idempotency key.

Claude usage is collected by running and parsing Claude Code's `/usage` output. That output contains usage windows and automatic reset times, but it does not expose available limit-reset offers or a redemption operation. Anthropic requires users to redeem these offers from Claude Usage settings in the web, desktop, or mobile application.

Banked resets are different from paid reset offers and usage credits. The Codex consume operation must only be used for banked reset credits.

## Implementation details

- Add a Codex reset-credit operation to the desktop runtime and preload bridge. Run it with the configured Codex executable and the environment of the requested agent account.
- Initialize Codex app-server, call `account/rateLimitResetCredit/consume` with the selected credit ID and one idempotency key per logical attempt, and handle `reset`, `nothingToReset`, `noCredit`, and `alreadyRedeemed` outcomes.
- After a successful or already completed redemption, read the rate limits again and publish the refreshed snapshot for the same account.
- Add redemption state to the Codex rate-limit service. Show available reset details and expiry in the existing desktop and mobile limit surfaces, require confirmation, disable duplicate submissions, and report failures through `dialogService`.
- Add a `Manage limits in Claude` link to `https://claude.ai/settings/usage`. Do not claim that a Claude reset is available because the current integration cannot determine that.
- Keep paid reset purchases and usage-credit management in the providers' own billing interfaces.
- Add focused tests for Codex protocol outcomes and failures, account isolation, bridge exposure, refreshed snapshots, confirmation and disabled states, and the Claude external link.

## Acceptance criteria

- An available Codex banked reset is shown only for the agent account that owns it, including its provider-supplied title, description, and expiry when present.
- Confirming redemption consumes the selected reset once and refreshes the displayed limits and available-reset count without reloading the application.
- Retries of the same logical attempt reuse its idempotency key, and the UI cannot start a second redemption while one is active.
- `nothingToReset`, `noCredit`, `alreadyRedeemed`, protocol failures, and process failures produce clear results without leaving the UI busy or consuming another reset.
- Codex reset state and refreshed usage never appear on another account.
- Claude limit details provide an external link to Claude Usage settings without claiming that a reset is available.
- Paid resets and usage credits are not presented as banked reset credits or redeemed through the Codex consume operation.
- The behavior is covered on both desktop and mobile limit surfaces by focused tests.
