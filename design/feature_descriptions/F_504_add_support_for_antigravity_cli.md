---
author: 
id: F_504
internalId: eea2b1ed-96e7-4480-9c0a-0d48045878b7
title: add support for antigravity cli
status: ready
owner: 
affects:
agents:
  - design/activity/card__eea2b1ed-96e7-4480-9c0a-0d48045878b7.json
policy:
after: 4a21c801-2683-4752-967a-d71ff6999153
branch: f_504_add_support_for_antigravity_cli
worktree: 1
changedFiles:
  - app/src/data/agent_profiles.node.test.ts
  - app/src/services/agents/agent_capabilities_service.ts
  - desktop/src/actions/action/action_agent_executor.js
  - desktop/src/actions/action/action_agent_executor.test.mjs
  - desktop/src/actions/agent/agent_antigravity_streaming_adapter.js
  - desktop/src/actions/agent/agent_execution.js
  - desktop/src/actions/agent/antigravity.test.mjs
  - desktop/src/actions/agent/antigravity_runtime_service.js
  - desktop/src/actions/agent/antigravity_usage_poller.js
  - desktop/src/actions/agent/providers/antigravity_account_usage.js
  - desktop/src/actions/agent/providers/antigravity_agent_provider.js
  - shared/agent_selection.mjs
---
Lets add support for google's antigravity cli like we have codex and claude.

[https://github.com/google-antigravity/antigravity-cli](https://github.com/google-antigravity/antigravity-cli)

to add new cli's: see [Add an agent CLI to MD²](design/architecture/adding_an_agent_provider.md).

## Current state

MD² registers Codex and Claude. A custom `agy` command can run a single action, but MD² treats its output as plain text. Custom Prompt requires a streaming provider that can handle successive messages in one process.

The desktop runner appends the batch prompt to the command and sends prior messages separately on standard input. [Antigravity headless mode](https://antigravity.google/docs/cli/headless/) accepts complete messages as JSON lines and returns one result per turn.

MD² polls quotas per configured account. Its model refresh currently routes CLI updates to Codex. Antigravity needs its own account and update handling.

## Implementation details

Implement every MD² capability available through Antigravity. Check the target version against Google's [CLI reference](https://antigravity.google/docs/cli/reference/) and [Agent Client Protocol (ACP)](https://antigravity.google/docs/ide/extensions/acp/). ACP lets MD² exchange requests and events with `agy acp` over standard input and output. Verify each operation before exposing it. Document any remaining gap and evidence in the provider checklist.

### Accounts, models and settings

- Register and protect built-in provider `antigravity` (Antigravity), executable `agy`. Preserve existing profiles, selections and history. Keep credentials and processes on the desktop.
- Use `agy login` and check `agy login --status` after login. Start with the desktop user's account. Verify two configuration directories can hold independent sign-ins before offering additional accounts. If credentials are shared, support the initial account alone and separate its login and quota controls from directory management. Apply the same account to runs, sessions, model requests and polls. Removing an account leaves credentials on disk.
- Discover available models at startup and on **Refresh models** through ACP without sending a prompt. Validate IDs against `agy models`. Cache by provider and account, retain the previous list on failure and use configured models before discovery succeeds. Route approved updates to `agy update` through a provider-specific updater. Refresh after success.
- Apply selected model and supported reasoning levels through ACP settings or batch `--model` and `--effort`. Default thinking to `none`. Map speed and permission modes only where behavior matches MD². Keep the selected permission mode when switching agents, as for Claude and Codex. Fall back to Ask for approval only when the new agent lacks that mode. Reserve unrestricted access for explicit full-access selection.

### Actions and conversations

1. For batch actions use `--input-format stream-json --output-format stream-json`. Write one JSON line, `{"event":"user","message":{"content":"…"}}`, then close input. Include prior messages missing from the session once. Both direct runs and action execution need provider-specific batch input. Preserve existing argument handling for other providers. Decode `init`, `step_update` and `result`. Show tool denials even when the process exits successfully.
2. For chat, initialize ACP, create or reopen the session and signal readiness. Send one `session/prompt` per turn. Stream text, tools, edits, task lists and subagent activity using stable item and parent IDs. Finish each turn once. Match approvals and questions to their request IDs. Resolve denial, dismissal and cancellation without leaving pending requests.
3. Store provider session IDs by provider and account under `AgentConversation.id`. Resume with ACP or batch `--conversation <id>`. Verify session IDs work across modes before reuse. Replay prior messages on a confirmed missing session only before work starts, so retries cannot repeat edits.
4. Fork with `session/fork` at the selected message into a distinct session. If the CLI cannot target that point, replay only through the selection. For compaction (summarizing context), reopen the exact session and require confirmation. `agy conversations compact` only reclaims disk space.

### Usage and quotas

- Record each turn once. Subtract previous cumulative counters from the latest result and persist the baseline for resume. Keep cached, reasoning and other tokens disjoint. Record reported cost and context capacity separately. Context changes alone add no billed tokens.
- Poll [`agy usage --json`](https://antigravity.google/docs/cli/commands/usage/) per account for quotas (provider limits on usage over time). Preserve model group, limit, remaining allowance and reset time. Convert remaining amounts to percent used only with a known total. Mark unavailable data explicitly, including Gemini API key sign-ins.
- Publish current limits, warnings and details to local, remote and mobile clients. Record accepted observations in project history after the initial poll. Schedule actions only from current reset times in milliseconds for the selected account and limit. Stop obsolete polls and subscriptions on account removal, project change or disconnect.

## Acceptance criteria

- Fresh and saved configurations offer Antigravity locally and remotely. Existing profiles, active agent and history survive. Unsupported settings are unavailable and explicit unsupported requests fail before launch.
- Action defaults, editor, Custom Prompt, sequences and schedules honor selected settings. Account switching keeps credentials, catalogs, sessions and usage separate. Failed login, refresh or cancelled update preserves existing data.
- Quota displays and history agree across clients. Stale results cannot overwrite a newer account or project after reconnect. Only the matching reset triggers its schedule, once. Missing limits never imply zero usage.
- Approval, denial, question dismissal and cancellation settle once. Tool revisions preserve counts and parent ownership. Forks exclude later messages. Compaction requires confirmation for the requested session.
- A batch action receives the selected model, context and prompt once. Two Custom Prompt turns share one process and persist each answer, tool update and token count once. Finish closes the process. Cancel stops pending work.
- Continuation resumes the correct session without duplicate usage. Tests cover a missing session before and after work starts.
- Missing executable, expired sign-in, malformed output, missing final result and non-success results produce actionable errors without secrets. A zero exit code alone cannot establish batch success.
- Mock processes, clocks and bridges in focused tests. Preserve Claude, Codex and custom runs. Record version, platform and sanitized live evidence separately for every checklist item. Resolve unverified items before completion and document specific CLI limitations for partial or unsupported features.

## Affected files

- `shared/agent_profiles.mjs` and `shared/agent_provider_capabilities.mjs` define defaults and supported controls.
- Under `desktop/src/actions/agent/`, update `providers/agent_provider_registry.js`, `agent_runner_service.js` and `agent_provider_protocol.js` for registration, batch input and final result validation.
- Add `providers/antigravity_agent_provider.js`, `providers/antigravity_batch_decoder.js`, `agent_antigravity_streaming_adapter.js` and `antigravity_usage_tracker.js` there, with adjacent tests.
- In the same folder add ACP, model catalog, fork, updater, quota poller and runtime modules. Integrate with `agent_account_service.js`, `agent_environment.js`, `agent_model_catalog_service.js`, `agent_provider_fork.js`, `agent_usage_poll_service.js` and `agent_runtime_usage.js`.
- Check `shared/agent_accounts.mjs`, `desktop/src/actions/action/action_scheduler_service.js` and `app/src/components/config/agent_accounts_editor.tsx` for initial-account support and reset scheduling.
- Wire updates and quota events through `desktop/main.js`, `desktop/src/shell/{local_bridge_dispatch,preload}.js` and `desktop/src/integrations/remote_control_service.js`.
- Under `app/src/`, connect local and remote bridges in `data/` and `services/data/`, startup in `services/application_startup_service.ts`, discovery and updates in `services/agents/agent_capabilities_service.ts`, and quota tracking in `services/agents/account_usage_providers.ts`. Add status hooks and desktop, mobile and menu displays under `components/`.
- Extend `desktop/src/shell/config.test.mjs`, `desktop/src/actions/agent/providers/agent_provider_registry.test.mjs` and `app/src/data/agent_profiles.node.test.ts`.
