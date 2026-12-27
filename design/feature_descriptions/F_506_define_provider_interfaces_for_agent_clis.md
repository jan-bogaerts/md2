---
author:
id: F_506
internalId: 544f8690-8d72-45e6-a5ab-1ab53b99fc80
title: Define provider interfaces for agent CLIs
status: ready for implementation
owner:
affects:
agents:
  - design/activity/card__544f8690-8d72-45e6-a5ab-1ab53b99fc80.json
policy:
branch: f_506_define_provider_interfaces_for_agent_clis
worktree: 1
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
