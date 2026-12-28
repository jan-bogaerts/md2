---
author: 
id: F_504
internalId: eea2b1ed-96e7-4480-9c0a-0d48045878b7
title: add support for antigravity cli
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__eea2b1ed-96e7-4480-9c0a-0d48045878b7.json
policy:
after: 4a21c801-2683-4752-967a-d71ff6999153
---
Lets add support for google's antigravity cli like we have codex and claude.

[https://github.com/google-antigravity/antigravity-cli](https://github.com/google-antigravity/antigravity-cli)

to add new cli's: see [Add an agent CLI to MD²](design/architecture/adding_an_agent_provider.md).

## Current state

MD² registers Codex and Claude. A custom `agy` command can run a single action, but MD² treats its output as plain text. Custom Prompt requires a streaming provider that can handle successive messages in one process.

The desktop runner appends the batch prompt to the command and sends prior messages separately on standard input. [Antigravity headless mode](https://antigravity.google/docs/cli/headless/) accepts complete messages as JSON lines and returns one result per turn.

## Implementation details

1. Register and protect built-in provider `antigravity` (Antigravity). Use desktop executable `agy` and its existing sign-in. Seed configured models from verified `agy models` IDs, pass the selection with `--model` and default thinking to `none`. Preserve existing selections and overrides.
2. Use `--input-format stream-json --output-format stream-json` for both modes. Send each prompt as one JSON line, `{"event":"user","message":{"content":"…"}}`. Prefix the first prompt once with replay context (prior messages the CLI session lacks).
3. Let providers supply batch input. For Antigravity, omit the prompt argument, write one message and close standard input. Keep existing input handling for Claude, Codex and custom commands. Both action execution and direct desktop runs use this runner.
4. For chat, keep input open until Finish. Map `init` to session start and readiness, the first work update to turn start, and `step_update` to assistant text changes and tool activity. Update each tool by step index. On `result`, complete the turn once without repeating streamed text. Only then send the next prompt.
5. Save `conversation_id` as provider session data under the existing `AgentConversation.id`. Resume the matching session with `--conversation <id>`. Allow replay after a confirmed missing session only before work starts, so a retry cannot repeat edits.
6. Calculate turn usage from successive cumulative results. Save the last counters with the session for resume. Count cached and reasoning tokens separately only when their inclusion in input and output totals is verified. Never add step counts to result totals.
7. Keep CLI permission checks enabled. Headless mode can deny a tool and still exit successfully. Surface the diagnostic and never auto-approve. Leave interactive approvals, accounts, quotas, live model discovery, fork, compaction and other unverified capabilities disabled.

## Acceptance criteria

- Fresh and saved configurations offer Antigravity locally and remotely. Existing profiles, active agent and history survive. Unsupported settings are unavailable and explicit unsupported requests fail before launch.
- A batch action receives the selected model, context and prompt once. Two Custom Prompt turns share one process and persist each answer, tool update and token count once. Finish closes the process. Cancel stops pending work.
- Continuation resumes the correct session without duplicate usage. Tests cover a missing session before and after work starts.
- Missing executable, expired sign-in, malformed output, missing final result and non-success results produce actionable errors without secrets. A zero exit code alone cannot establish batch success.
- Mock processes in focused regression tests, including unchanged Claude, Codex and custom runs. Record the tested `agy` version, platform and sanitized live examples separately using the provider guide checklist.

## Affected files

- `shared/agent_profiles.mjs` and `shared/agent_provider_capabilities.mjs` define defaults and supported controls.
- Under `desktop/src/actions/agent/`, update `providers/agent_provider_registry.js`, `agent_runner_service.js` and `agent_provider_protocol.js` for registration, batch input and final result validation.
- Add `providers/antigravity_agent_provider.js`, `providers/antigravity_batch_decoder.js`, `agent_antigravity_streaming_adapter.js` and `antigravity_usage_tracker.js` there, with adjacent tests.
- Extend `desktop/src/shell/config.test.mjs`, `desktop/src/actions/agent/providers/agent_provider_registry.test.mjs` and `app/src/data/agent_profiles.node.test.ts`.
