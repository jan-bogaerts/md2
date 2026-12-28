---
internalId: a0f60d17-8c6b-4171-9c3f-8665b3c423ce
---

# Agent provider interfaces

An agent CLI (Claude, Codex, or a later one) is a **provider**: one capability declaration plus one implementation object. Shared code asks what a provider supports and calls its interfaces. It never branches on a provider name.

## Capability declaration

`shared/agent_provider_capabilities.mjs` holds one declaration per provider, shared by the app and desktop:

* Boolean capabilities: `accountUsage`, `accounts`, `cliUpdateBeforeCatalogRefresh`, `compaction`, `fork`, `modelDiscovery`, `resume`, `speedModes`, `streaming`, `taskTracking`.
* List capabilities: `permissionModes` and `thinkingLevels`. `none` is always supported and is never listed.
* Lookups: `agentSupports`, `agentThinkingLevels`, `agentPermissionModes` and `agentProvidersSupporting`.

An unknown agent name is a custom command profile with no capabilities. It runs as a plain batch command.

The app derives its controls from the declaration:

* Unsupported controls are hidden: account, speed, and usage triggers.
* Unsupported options are disabled: thinking levels and permission mode.

## Desktop implementation

`desktop/src/actions/agent/providers/agent_provider_registry.js` maps a provider id to its implementation object:

| Interface | Owns |
|---|---|
| `execution` | Batch and streaming commands; thinking, permission, speed and task-tracking arguments; environment variables |
| `conversation` | Batch decoder, streaming adapter, usage tracker, turn-id rules, authentication-failure and stderr diagnostics |
| `sessions` | Resume command, fork request, fork command and fork protocol |
| `accounts` | Login and status arguments, account directory variable, isolation credential file |
| `models` | Catalog arguments, protocol and reader |
| `usage` | Usage poller, metric windows, reset observations, runtime event publishing, poll mode |

Registration validates that every declared capability has the members it needs. A missing member fails registration. Execution checks capabilities through `requireAgentProviderCapability`, so a request for an unsupported operation fails with code `unsupported-agent-capability` before any CLI process starts.

The registration order is Claude first, then Codex. Account usage is polled and subscribed in that order.

## Rules

* A provider never inherits another provider's arguments, protocol or fallback.
* Generic code owns line buffering, malformed-output reporting, run state, persistence and cancellation. The provider only interprets its own events.
* Catalogs, usage and reset observations are keyed by provider and account.
* Saved accounts load tolerantly. `normalizeAgentAccounts` skips invalid or duplicate accounts with a warning and adds a missing initial account for each account-capable provider. The desktop passes the warnings as `agentAccountWarnings`, and the app shows them through `dialogService`.

## Provider-specific parts kept outside the interfaces

* Status bar usage widgets and the IPC/remote rate-limit channels (`onClaudeRateLimits`, `onCodexRateLimits`). On the app side they are reached through the `AccountUsageProvider` registry in `app/src/services/agents/account_usage_providers.ts`.
* The Codex reset-credit redemption and the Codex CLI update.

## Adding a provider

1. Declare capabilities with `registerAgentProviderCapabilities`, or pass them to `registerAgentProvider`.
2. Implement `execution.buildBatchCommand` and `conversation.createBatchDecoder`, plus the members each declared capability requires.
3. For account usage in the app, add an `AccountUsageProvider`.

`desktop/src/actions/agent/providers/agent_provider_registry.test.mjs` registers a limited `test-agent` and shows the minimum provider.
