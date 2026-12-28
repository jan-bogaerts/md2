---
author:
id: F_506
internalId: 544f8690-8d72-45e6-a5ab-1ab53b99fc80
title: Define provider interfaces for agent CLIs
status: ready
owner:
affects:
agents:
  - design/activity/card__544f8690-8d72-45e6-a5ab-1ab53b99fc80.json
policy:
branch: f_506_define_provider_interfaces_for_agent_clis
worktree: 1
changedFiles:
  - app/src/components/actions/agent/action_agent_capability_fields.grouped.test.tsx
  - app/src/components/actions/agent/action_agent_capability_fields.tsx
  - app/src/components/actions/agent/action_agent_selectors.tsx
  - app/src/components/actions/conversation/errors/agent_authentication_required_error.test.tsx
  - app/src/components/actions/conversation/errors/agent_authentication_required_error.tsx
  - app/src/components/actions/conversation/errors/agent_authentication_required_event.ts
  - app/src/components/actions/conversation/errors/claude_authentication_required_error.test.tsx
  - app/src/components/actions/conversation/errors/claude_authentication_required_error.tsx
  - app/src/components/actions/conversation/errors/claude_authentication_required_event.ts
  - app/src/components/actions/conversation/events/action_conversation_event_row.tsx
  - app/src/components/actions/run/popup/action_prompt_menu.test.tsx
  - app/src/components/actions/run/popup/action_prompt_menu.tsx
  - app/src/components/actions/run/schedule/action_schedule_options.node.test.ts
  - app/src/components/actions/run/schedule/action_schedule_options.ts
  - app/src/components/actions/run/schedule/action_schedule_popover.tsx
  - app/src/components/actions/run/schedule/schedule_trigger_fields.tsx
  - app/src/components/actions/run/sequence/card_sequence_agent_selection.tsx
  - app/src/components/actions/run/sequence/card_sequence_dialog.tsx
  - app/src/components/config/agent_accounts_editor.tsx
  - app/src/components/config/config_value_editor.tsx
  - app/src/components/hooks/use_account_rate_limits.ts
  - app/src/components/shell/menu/action_defaults_dialog.tsx
  - app/src/data/action_run_types.ts
  - app/src/data/agent_accounts.node.test.ts
  - app/src/data/agent_accounts.ts
  - app/src/data/agent_profiles.node.test.ts
  - app/src/data/agent_profiles.ts
  - app/src/data/agent_provider_capabilities.ts
  - app/src/services/actions/active_schedule_projection.node.test.ts
  - app/src/services/actions/active_schedule_projection.ts
  - app/src/services/actions/active_schedule_service.node.test.ts
  - app/src/services/actions/active_schedule_service.ts
  - app/src/services/agents/account_usage_provider.ts
  - app/src/services/agents/account_usage_providers.ts
  - app/src/services/agents/agent_capabilities_service.ts
  - app/src/services/agents/claude_account_usage_provider.ts
  - app/src/services/agents/codex_account_usage_provider.ts
  - app/src/services/agents/project_usage_metrics_service.ts
  - app/src/services/config/config_entries.ts
  - app/src/services/config/config_service.service.test.ts
  - app/src/services/config/config_service.ts
  - design/architecture/agent_provider_interfaces.md
  - desktop/src/actions/action/action_agent_executor.js
  - desktop/src/actions/action/action_agent_executor.test.mjs
  - desktop/src/actions/action/action_runner_service.js
  - desktop/src/actions/action/action_runner_service.test.mjs
  - desktop/src/actions/action/action_scheduler_service.js
  - desktop/src/actions/agent/agent_account_environment.js
  - desktop/src/actions/agent/agent_account_service.js
  - desktop/src/actions/agent/agent_catalog_process.js
  - desktop/src/actions/agent/agent_claude_streaming_adapter.js
  - desktop/src/actions/agent/agent_commands.js
  - desktop/src/actions/agent/agent_compact.test.mjs
  - desktop/src/actions/agent/agent_conversation.js
  - desktop/src/actions/agent/agent_environment.js
  - desktop/src/actions/agent/agent_execution.js
  - desktop/src/actions/agent/agent_model_catalog_service.js
  - desktop/src/actions/agent/agent_profiles.mjs
  - desktop/src/actions/agent/agent_profiles.test.mjs
  - desktop/src/actions/agent/agent_provider_errors.js
  - desktop/src/actions/agent/agent_provider_fork.js
  - desktop/src/actions/agent/agent_provider_fork.test.mjs
  - desktop/src/actions/agent/agent_provider_protocol.js
  - desktop/src/actions/agent/agent_provider_protocol.test.mjs
  - desktop/src/actions/agent/agent_run_state.js
  - desktop/src/actions/agent/agent_run_state.test.mjs
  - desktop/src/actions/agent/agent_runner_service.js
  - desktop/src/actions/agent/agent_runner_state.test.mjs
  - desktop/src/actions/agent/agent_streaming_adapter.js
  - desktop/src/actions/agent/agent_streaming_adapter.test.mjs
  - desktop/src/actions/agent/agent_streaming_adapter_factory.js
  - desktop/src/actions/agent/agent_streaming_event_handlers.js
  - desktop/src/actions/agent/agent_usage_poll_context.js
  - desktop/src/actions/agent/agent_usage_poll_service.js
  - desktop/src/actions/agent/agent_usage_poll_service.test.mjs
  - desktop/src/actions/agent/claude_model_catalog.js
  - desktop/src/actions/agent/claude_usage_accounting.test.mjs
  - desktop/src/actions/agent/codex_model_catalog.js
  - desktop/src/actions/agent/providers/agent_provider_registry.js
  - desktop/src/actions/agent/providers/agent_provider_registry.test.mjs
  - desktop/src/actions/agent/providers/claude_account_usage.js
  - desktop/src/actions/agent/providers/claude_agent_provider.js
  - desktop/src/actions/agent/providers/claude_batch_decoder.js
  - desktop/src/actions/agent/providers/codex_account_usage.js
  - desktop/src/actions/agent/providers/codex_agent_provider.js
  - desktop/src/actions/agent/providers/codex_batch_decoder.js
  - desktop/src/actions/agent/usage_metrics_service.js
  - desktop/src/actions/schedule/schedule_account_snapshots.js
  - desktop/src/shell/config.js
  - desktop/src/shell/config.test.mjs
  - shared/action_definitions.mjs
  - shared/agent_accounts.d.mts
  - shared/agent_accounts.mjs
  - shared/agent_profiles.d.mts
  - shared/agent_profiles.mjs
  - shared/agent_provider_capabilities.d.mts
  - shared/agent_provider_capabilities.mjs
  - shared/agent_selection.mjs
---

## Goal

Make it possible to add an agent CLI by registering a provider and implementing the capabilities it supports. Use Claude and Codex to establish and verify the interfaces before adding [Antigravity CLI](F_504_add_support_for_antigravity_cli.md). The resulting interfaces will be the basis for [the integration guide](F_505_documentation_for_adding_agents.md).

## Current problem

MD2 already shares process management, conversation persistence and event handling. Provider selection is scattered across command builders, protocol parsers, account services, usage tracking, scheduling and the UI. Several branches assume that any provider other than Codex is Claude, or vice versa. A new provider can therefore receive incorrect commands or have its events silently ignored.

## Proposed design

Register each built-in provider under a stable ID matching its profile name. Share capability definitions between the app and desktop. Keep executable code, credentials and CLI protocol handling on the desktop. Validate that each advertised capability has an implementation.

| Interface | Responsibilities |
| --- | --- |
| Profile and execution | Define defaults, supported settings and command construction. Map model, reasoning, permissions, speed and other supported options to CLI arguments. |
| Conversation | Decode batch output and define the streaming lifecycle, event payloads, ordering, errors and cleanup. Support follow-up messages, questions, approvals, tools, tasks and subagents where available. |
| Sessions | Capture provider session and turn IDs. Declare support for resume, fork and compaction independently. |
| Accounts | Resolve the account environment, isolate credentials, launch login and check authentication. |
| Models | Discover and refresh models per account. |
| Usage | Normalize turn token counts and context usage separately from account quotas, reset windows and polling or live updates. |

Keep process lifecycle, persistence, retries and scheduling in MD2's existing services. Route provider operations through the interfaces. Use the same capability information for desktop and remote clients, including action defaults, sequences, account configuration, usage displays and reset triggers.

## Acceptance criteria

- Claude and Codex use the interfaces and retain their existing behavior. Custom command profiles still work for non-streaming actions.
- Unsupported controls are hidden or disabled. Explicit requests for unsupported operations fail clearly before launching the CLI. No provider inherits another provider's commands or protocol by default.
- Existing configurations load when a built-in provider is added. Preserve user overrides, selected accounts and conversation history. Invalid or incomplete saved accounts never block loading or other accounts. MD2 warns, skips the invalid account and adds a missing initial account for a newly supported provider.
- Continuation preserves MD2 conversation and card identities. Provider sessions stay scoped to the agent and account. Missing-session recovery never repeats a turn that already started.
- Model catalogs, usage snapshots, metrics and reset schedules stay isolated by provider and account. Switching projects or disconnecting releases obsolete subscriptions and polling resources.
- In-process tests register a third test provider with a limited set of capabilities. Verify selection, execution, event handling and unsupported operations without adding provider-name branches to shared workflows. Cover malformed events, cancellation, account switching and local and remote behavior with mocked boundaries.

Adding a production CLI and writing the integration guide remain separate features.
