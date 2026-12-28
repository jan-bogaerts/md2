---
internalId: a82c72a9-3d05-4820-9c16-2a78a81ec69f
---

# Add an agent CLI to MD²

Use this guide to add a built-in provider alongside Claude and Codex. Start with a working batch action, then implement the capabilities the CLI supports. **The built-in custom prompt requires streaming.** A passing batch test alone does not establish that users can chat with the agent.

Read [Agent provider interfaces](agent_provider_interfaces.md) for ownership rules. MD² owns process management, persistence, retry decisions and scheduling. The provider translates commands, messages and account data. Keep credentials and CLI execution on the desktop.

Paths below are relative to the repository root. Desktop agent filenames are relative to [desktop/src/actions/agent/](../../desktop/src/actions/agent/).

## 1. Check the CLI before choosing capabilities

Record the executable, version, supported platforms and evidence for each row in the [completion checklist](#completion-checklist). Use the CLI's documentation, help and sanitized examples from the target version. Check these assumptions first.

| Check | What MD² currently does |
| --- | --- |
| Batch input | [AgentRunnerService](../../desktop/src/actions/agent/agent_runner_service.js) appends the prompt as the final argument, writes any replay context to stdin and closes stdin. |
| Batch output | A registered provider receives one parsed JSON object per stdout line. An unregistered custom command profile can run a plain-text batch action. |
| Streaming | The runner parses JSON lines. The adapter writes protocol messages and handles multiple turns in one process. |
| Accounts | Directory accounts need a configuration directory override. The status command signals success with exit code zero. |
| Discovery | The catalog process sends requests and correlates responses. Verify the CLI can list models without submitting a user prompt. |
| Quotas | Identify where limits come from, how to select the account, timestamp units and whether updates are complete snapshots or deltas. |

If a required operation cannot fit the current contract, identify the affected callers and document the gap before changing shared code. Leave unsupported capabilities off. Never borrow another CLI's flags, permissions or decoder.

## 2. Register a minimal built-in provider

Use one stable ID for the profile name, capability ID and provider ID. The following example assumes a fictitious `example-cli` that accepts `--model <id> --json <prompt>` and emits lines such as `{"text":"Hello"}`. Replace the protocol with verified CLI behavior.

1. Append this profile to `BUILTIN_AGENT_PROFILES` in [shared/agent_profiles.mjs](../../shared/agent_profiles.mjs).

```javascript
{
    command: ['example-cli'],
    defaultModel: 'standard',
    defaultThinkingLevel: 'none',
    modelArgument: '--model',
    models: ['standard'],
    name: 'example',
}
```

2. Append `{ id: 'example', label: 'Example' }` to `BUILTIN_AGENT_PROVIDER_CAPABILITIES` in [shared/agent_provider_capabilities.mjs](../../shared/agent_provider_capabilities.mjs). Omitted booleans default to false and lists to empty. The app and desktop both load this file. Registering capabilities dynamically in a desktop test only affects that process.
3. Create `providers/example_agent_provider.js`. This small example handles a text-only JSON protocol. Add mappings for errors, session IDs, tools and usage when the CLI reports them.

```javascript
function decodeExampleEvent(event) {
    if (typeof event.text !== 'string') throw new Error('Expected Example text');

    return {
        assistantText: event.text,
        conversationId: null,
        errorText: null,
        missingSession: false,
        providerEvents: [],
        taskListEvents: [],
        transcriptEvents: [],
        turnEvent: true,
        usage: null,
    };
}

const exampleAgentProvider = {
    id: 'example',
    execution: { buildBatchCommand: (command) => [...command, '--json'] },
    conversation: { createBatchDecoder: () => ({ decode: decodeExampleEvent }) },
};

module.exports = { exampleAgentProvider };
```

4. In [providers/agent_provider_registry.js](../../desktop/src/actions/agent/providers/agent_provider_registry.js), import the export with `require('./example_agent_provider')`, call `registerAgentProvider(exampleAgentProvider)` alongside the built-ins and include it in the built-in guard in `unregisterAgentProvider`. Registration order determines usage polling and subscription order.
5. Test a non-streaming action using the profile. Follow [the limited test provider](../../desktop/src/actions/agent/providers/agent_provider_registry.test.mjs). Assert the arguments, decoded answer and rejection of unsupported operations before spawn.

[AgentProviderProtocolParser](../../desktop/src/actions/agent/agent_provider_protocol.js) calls `decode(event, turnStarted)` on a decoder created per run. Return `null` for known irrelevant events. Throw on invalid payloads so the parser reports malformed output. Return all three event arrays, even when empty. Mark `turnEvent` when work starts. A session handshake alone must not count as work.

## 3. Configure defaults and execution settings

[Desktop configuration](../../desktop/src/shell/config.js) adds missing built-in profiles and fills missing or empty built-in model lists. Existing profiles with the same name keep their overrides. Check a fresh configuration and one saved before the provider existed. Preserve the active agent, account selections, custom profiles and history.

- Set `defaultModel` or let the first configured model supply the default. Use `modelArgument` for a separate flag and value, or put `{{model}}` in the command template. The placeholder takes precedence. Without either, the model selection adds no argument.
- Set `defaultThinkingLevel` to `none` or a declared level. Set `monthlySubscriptionCostUsd` only when a positive subscription cost is known and appropriate.
- Trace selection through [agent_profiles.mjs](../../desktop/src/actions/agent/agent_profiles.mjs), [agent_execution.js](../../desktop/src/actions/agent/agent_execution.js) and [agent_commands.js](../../desktop/src/actions/agent/agent_commands.js). Check explicit action settings and remembered settings separately.

Add each supported capability to the shared declaration and its implementation to the provider. The registry checks for missing members. Tests must verify their signatures and behavior.

| Capability | Provider implementation |
| --- | --- |
| `thinkingLevels` | List supported values from `low`, `medium`, `high`, `max`. `execution.buildThinkingArguments(command, level)` returns the **whole command**. Optionally map protocol effort with `providerThinkingLevel(level)`. MD² skips arguments for `none`. |
| `permissionModes` | List supported values from `ask-for-approval`, `approve-for-me`, `full-access`. `execution.permissionArguments(mode)` returns **extra arguments**. Test switching from an agent with a different global permission selection. Never silently broaden access. |
| `speedModes` | Map explicit `standard` and `fast` through `execution.serviceTier(mode)` and return extra arguments from `buildSpeedArguments(mode, tier)`. The default adds nothing. |
| `taskTracking` | Return extra arguments from `execution.buildTaskTrackingArguments(enabled)`. The setting is active only for streaming runs. Map task events and restore the initial task list. |
| `streaming` | Return the whole command from `execution.buildStreamingCommand(command)`. Implement the adapter below. |

The builder applies model, thinking, permission, speed and task settings before output mode and resume. Ignore the Codex-specific search setting for unrelated providers. Optional `execution.environmentVariables(taskTrackingEnabled)` supplies defaults without replacing inherited values. Use [agent_environment.js](../../desktop/src/actions/agent/agent_environment.js) for account isolation.

## 4. Implement streaming and interactions

Create a provider adapter in its own file. Compare [Claude's streaming adapter](../../desktop/src/actions/agent/agent_claude_streaming_adapter.js) and [Codex's streaming adapter](../../desktop/src/actions/agent/agent_streaming_adapter.js). The [factory](../../desktop/src/actions/agent/agent_streaming_adapter_factory.js) passes these inputs to `conversation.createStreamingAdapter(options)`.

- Use `writeLine` for outgoing protocol messages, `onEvent` for conversation events and `onRuntimeEvent` for account updates.
- Read `rootPath`, `providerConversationId`, `executionSettings`, `usageTracker`, `taskTrackingEnabled` and `initialTaskList` as applicable.
- Implement `start(initialPrompt)`, `handleMessage(message)` and `sendMessage(message)`. The runner already prepends replay context to the initial prompt. Release pending requests and timers in `dispose()`.

Await events in protocol order. [Streaming event handlers](../../desktop/src/actions/agent/agent_streaming_event_handlers.js) dispatch by `type` and ignore unknown types. Use the following sequence for a normal turn.

| Phase | Event fields and behavior |
| --- | --- |
| Open | Emit `sessionStarted` with `conversationId` before the first normal `turnStarted`. Signal `sessionReady` when the session can accept input. |
| Start work | Emit `turnStarted`. Set `conversation.capturesTurnIds` when each start supplies a stable `turnId`. |
| Stream text | Emit `assistant` with incremental `content`. For item-based output, emit `assistantStarted` with `itemId`, reuse the ID on deltas and send final full text in `assistantCompleted` with the same ID. Set `conversation.requiresAssistantItemIds` when required. |
| Report work | Send `event` with a normalized `event` object. Reuse `providerItemId` for revisions. Preserve parent ownership and unique child IDs for subagents. Use `transcript` with `toolType` and `content` for transcript entries. |
| Finish | Emit `turnCompleted` once with final `usage` when available and accurate `error` and `missingSession` values. Check that the next message starts a new turn without duplicating output. |
| Fail | Use `error` with `content` for stderr, `fatal` for terminal failures and `sessionFailed` with `content` and `missingSession` for session failures. Redact sensitive details. |

For questions, emit `question` with `requestId` and `questions`. Implement `answerQuestion(requestId, answers)` and `dismissQuestion(requestId)`. For approvals, emit `approval` with a unique `approval.requestId`, implement `answerApproval(requestId, decision)` and correlate `approvalSubmitted` and `approvalResolved` by request ID. See [agent_run_interactions.js](../../desktop/src/actions/agent/agent_run_interactions.js). Test dismissal, denial, duplicate requests and cancellation while waiting.

Map file edits, tool results and subagents using [agent_provider_event.js](../../desktop/src/actions/agent/agent_provider_event.js) and [shared event categories](../../shared/agent_event_categories.mjs). Verify both transcript rendering and tool counts. For recognizable authentication failures, compare `conversation.authenticationFailure` in the [Claude provider](../../desktop/src/actions/agent/providers/claude_agent_provider.js) and `stderrDiagnostic` in the [Codex provider](../../desktop/src/actions/agent/providers/codex_agent_provider.js).

## 5. Continue, fork and compact sessions

Preserve `Card.header.internalId` / `cardInternalId` and `AgentConversation.id`. Paths locate persisted data. Provider session and turn IDs only identify CLI state. Use [ActionAgentExecutor](../../desktop/src/actions/action/action_agent_executor.js) and [agent_conversation.js](../../desktop/src/actions/agent/agent_conversation.js) for lookup and persistence.

- **Resume.** Declare `resume` and implement `sessions.buildResumeCommand(command, sessionId, streaming)`. Return the unchanged streaming command if the adapter resumes during its handshake. Match sessions by provider and account. Without native resume or a profile resume template, MD² replays context. Report a missing session only on a verified missing-session response. Recovery requires a requested session and no started turn. Test both sides of that boundary.
- **Fork.** [ActionRunnerService](../../desktop/src/actions/action/action_runner_service.js) resolves a streaming command for a split. Implement `sessions.forkRequest({ messageId, providerSession, selectedMessage })` returning `nativeFork` and optional `providerTurnId`. MD² supplies truncated context when `nativeFork` is false. Use the actual split point. Claude checks synchronization and Codex requires a turn ID. Implement `buildForkCommand(command, request)`, `forkProtocol` with `createSignals`, `supportsRequests` and `handleMessage`, and `forkSession(process, request)` returning a distinct session ID. See [agent_provider_fork.js](../../desktop/src/actions/agent/agent_provider_fork.js).
- **Compaction.** Verify streaming and resume work before declaring `compaction`. Implement adapter `startSession()` to reopen the exact session without a prompt and `compact()` to request compaction. Report `turnCompleted` with `compaction.confirmed` set to true only after confirmation, or `compactRejected` with an error on rejection. Test a mismatched session and unconfirmed completion.

## 6. Support accounts and authentication

Enable `accounts` only after verifying that two account directories can authenticate independently. [Shared accounts](../../shared/agent_accounts.mjs) adds a missing initial account during normalization and warns about invalid or duplicate records. The initial account inherits the user's environment.

Implement these members under `accounts` in the provider.

| Member | Contract |
| --- | --- |
| `directoryVariable` | Name of the environment variable pointing to the isolated config directory. Verify it applies to runs, login, status, discovery, fork and quota polling. |
| `buildLoginArguments(account)` | Return arguments for the visible login process. MD² checks status after it exits. |
| `buildStatusArguments(account)` | Return arguments for a bounded, non-interactive check. [AgentAccountService](../../desktop/src/actions/agent/agent_account_service.js) ignores output and checks the exit code. |
| `isolationCredentialFile` | Optional file relative to the directory account that must exist after a successful check. Use only if the CLI stores credentials there. |

Check [the accounts editor](../../app/src/components/config/agent_accounts_editor.tsx) with an initial account and a directory account. Test failed login, an unavailable directory, account switching and removal. Removing a record must leave credentials on disk. Keep credentials, account status output and secrets out of fixtures, events and logs.

## 7. List and refresh models

Configured models work without discovery. To update the built-in list, edit the profile's `models` and check its `defaultModel`. Existing nonempty saved lists remain intact. To fetch a live catalog, declare `modelDiscovery` and implement the following under `models`.

1. Set `catalogArguments` to the arguments for the discovery process. [AgentModelCatalogService](../../desktop/src/actions/agent/agent_model_catalog_service.js) appends them to the profile command built with its default model in the selected account's environment.
2. Implement `catalogProtocol.formatRequest(identifier, method, params)` and `settleResponse(message, pending, secretValues)`. Match each response to its pending request, remove the entry and settle it. Redact errors. See [AgentCatalogProcess](../../desktop/src/actions/agent/agent_catalog_process.js).
3. Implement async `readCatalog(probe)` returning `{ models }`. Each model needs a stable wire `id`, a `displayName` and boolean `hidden`. Use optional `resolvedModel` for aliases. Compare [Claude initialization](../../desktop/src/actions/agent/claude_model_catalog.js) with [Codex discovery](../../desktop/src/actions/agent/codex_model_catalog.js).
4. Verify startup for an available CLI, **Refresh models**, switching accounts, concurrent refreshes and failed refresh with a previous catalog. Check local and remote selectors. The app validates provider and account, retains the previous catalog on failure and reports the error. A run uses the selected settings without probing the CLI again.

**CLI updates are separate.** Leave `cliUpdateBeforeCatalogRefresh` off for a new provider. [AgentCapabilitiesService.refreshCatalog](../../app/src/services/agents/agent_capabilities_service.ts) currently calls the Codex updater for any provider with this flag. If updates are in scope, implement provider-specific dispatch and test cancellation, failure and refresh after success. See [codex_cli_update_service.ts](../../app/src/services/agents/codex_cli_update_service.ts) and [codex_cli_update.js](../../desktop/src/actions/agent/codex_cli_update.js).

## 8. Report tokens and context

[Shared usage math](../../shared/agent_usage_math.mjs) expects disjoint, finite, nonnegative `inputTokens`, `cachedInputTokens`, `outputTokens` and `reasoningTokens`. Supply `costUsd` only when reported. If the CLI includes 20 cached tokens in 100 input tokens, report 80 input and 20 cached. Apply the same rule to reasoning included in output. Validate the sum against a comparable provider total.

Return batch usage through the decoder. Streaming `usage` events are provisional. Put the authoritative turn amount on successful `turnCompleted`. For cumulative counters, implement `conversation.createUsageTracker(providerConversationId, usageBaseline)` and preserve the session baseline across resume. See [ClaudeUsageTracker](../../desktop/src/actions/agent/claude_usage_tracker.js). Test repeated results and a resumed turn for double counting.

Send `contextUsage` with `contextWindowUsage: { usedTokens, capacityTokens }` for a context-only update. Use nonnegative integer usage and a positive integer capacity. A context change after compaction must not add billed tokens.

## 9. Connect account limits, history and reset schedules

Account quotas have a separate data flow from token accounting. The poll service iterates configured accounts, so verify `accounts` first. Enable `accountUsage` once the desktop and app can both consume the snapshots.

### Desktop

1. Implement `usage.createUsagePoller({ onRuntimeEvent, terminateProcessTree })` returning a poller with `requestPoll(request)` and async `stop()`. Use `pollMode: 'initial'` for one observation followed by live protocol updates, or `'repeating'` for periodic and run-triggered polls. Honor the request-specific callback for the initial observation. Follow [AgentUsagePollContext](../../desktop/src/actions/agent/agent_usage_poll_context.js).
2. Create a runtime service with per-account snapshots, availability, timestamps, `getSnapshot(accountId)` and `subscribe(callback)`. Reject obsolete updates. Compare [Claude](../../desktop/src/actions/agent/claude_runtime_service.js) and [Codex](../../desktop/src/actions/agent/codex_runtime_service.js). Set `usage.runtimeServiceName` to the injected dependency key.
3. Instantiate the service in [desktop/main.js](../../desktop/main.js). Pass it to the runner, usage poll service, scheduler and local bridge. Include it in the runtime service collections in `agent_runner_service.js` and [agent_usage_poll_service.js](../../desktop/src/actions/agent/agent_usage_poll_service.js). Registration alone does not inject it.
4. Implement `usage.publishRuntimeEvent(services, accountId, event, recordUsage)`. Publish unavailable states or accepted snapshots using `observedAt`. Record accepted measurements through `usageMetricsService.recordAccountUsage` only when `recordUsage` is true. Initial observations must not create project history. See [agent_runtime_usage.js](../../desktop/src/actions/agent/agent_runtime_usage.js).
5. Implement `usage.metricWindows(snapshot)` returning records with `limitId`, `windowId`, `windowDurationMinutes`, `usedPercent` and `resetsAt`. Implement `usage.resetObservations(snapshot)` returning `{ agent, accountId, limitId, windowId, resetsAt }` records with reset times in **milliseconds**. Skip unavailable or invalid reset observations. See [Claude's mappings](../../desktop/src/actions/agent/providers/claude_account_usage.js) and [Codex's mappings](../../desktop/src/actions/agent/providers/codex_account_usage.js).

### Electron, remote clients and React

Trace the existing Claude snapshot getter and subscription through these files. Each row covers a separate connection that a provider declaration cannot establish.

| Location | Integration |
| --- | --- |
| `desktop/src/shell/local_bridge_dispatch.js`, `preload.js`, `desktop/main.js` | Expose a getter and subscription, include the bridge in dispatch and register the subscription method. |
| `desktop/src/integrations/remote_control_service.js` | Forward subscription events and clean up when a client disconnects. |
| `app/src/data/electron_claude_runtime_bridge.ts` | Define the new snapshot type, window bridge and remote override in a sibling module. |
| `app/src/services/data/` | Add a sibling of `remote_control_claude_runtime_bridge.ts`, expose it on `remote_control_storage_service.ts` and install or clear the override in `remote_connection_service.ts`. |
| `app/src/services/application_startup_service.ts`, `app/src/data/project_storage_activation.ts` | Start the rate-limit service and restore the local bridge when switching back. Release previous subscriptions. |
| `app/src/services/agents/` | Implement an account-scoped rate-limit service and [AccountUsageProvider](../../app/src/services/agents/account_usage_provider.ts). Register it in [account_usage_providers.ts](../../app/src/services/agents/account_usage_providers.ts). |
| `app/src/components/shell/` | Add the provider's status and details to `status_bar.tsx` and `mobile_project_status.tsx`. Check `menu/mobile_menu_button.tsx` if near-limit warnings are in scope. |

Implement `source.getState`, `source.requestSnapshot`, `changedEvent`, `trackerOptions` and `describeWindow`. Match desktop limit and window IDs exactly. Only offer current observations as schedule triggers. Verify [the scheduler](../../desktop/src/actions/action/action_scheduler_service.js) fires for the intended account and window. Test stale snapshots, unavailable limits, project changes, account removal, disconnect and reconnect. A late response must never update a replacement account or project.

## 10. Verify the integration

Check action defaults, the action editor, custom prompt, sequences and schedules. Unsupported options should be hidden or disabled, and explicit unsupported requests should fail before launch. Verify both desktop and remote behavior. If the provider has separate instruction files or memory, review [instruction path classification](../../app/src/services/agent_instructions/agent_instruction_paths.ts) and [project loading](../../app/src/services/project/project_loading.ts) before proposing changes. These features are independent of CLI registration.

Add focused tests beside the new code. Mock processes, clocks, files and bridges. Keep real CLIs, credentials and network calls out of automated tests. Run each affected test file independently. Example starting points from `desktop/` follow.

```powershell
npm run test -- src/actions/agent/providers/agent_provider_registry.test.mjs
npm run test -- src/actions/agent/agent_profiles.test.mjs
npm run test -- src/actions/agent/agent_model_catalog_service.test.mjs
npm run test -- src/actions/agent/agent_usage_poll_service.test.mjs
npm run lint
```

From `app/`, check the affected configuration, service and UI tests.

```powershell
npm run test -- src/data/agent_profiles.node.test.ts
npm run test -- src/data/agent_accounts.node.test.ts
npm run test -- src/services/agents/agent_capabilities_service.service.test.ts
npm run lint
```

Include the new tests and other affected files in the verification report. Review assertions that enumerate all built-ins, especially usage polling order. Preserve coverage for Claude, Codex and custom command profiles.

## Completion checklist

Copy this table into the implementation report. Fill each result with **supported**, **partial**, **unsupported** or **unverified**. Include CLI version, test evidence and any remaining limitation. Distinguish mocked checks from observed CLI behavior.

| Capability | Check | Result and evidence |
| --- | --- | --- |
| Profile and settings | Fresh and saved config, overrides, executable missing, unsupported settings | |
| Batch | Prompt and replay input, malformed lines, error exit, cancellation | |
| Streaming | Two turns, item ordering, questions, approvals, cleanup | |
| Tools and tasks | File edits, task updates, subagent ownership, transcript and counts | |
| Sessions | Resume by account, missing session before and after work starts, fork, compact | |
| Accounts | Login, status, isolation, removal, invalid saved account | |
| Models | Defaults, refresh, failed discovery, account switch, CLI update if applicable | |
| Usage | Per-turn totals, baseline after resume, context after compaction | |
| Quotas | Snapshot freshness, history, reset schedule, polling cleanup | |
| Clients | Local and remote selection, desktop and mobile status, reconnect | |
