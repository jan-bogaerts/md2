# Agent setup

{% raw %}

md² does not talk to model APIs. It starts the agent CLI you already have installed and reads its structured output, so the selected account's login, config, and permissions apply.

## Defaults

The **Run** tab of the application menu sets the defaults used by every agent action that does not override them:

| Control | Config key |
| --- | --- |
| Default agent | `desktop.agentSelection.activeAgent` |
| Default account | `desktop.agentSelection.settingsByAgent.<agent>.accountId` (empty = initial account) |
| Default model | `desktop.agentSelection.settingsByAgent.<agent>.model` (empty = the profile's default) |
| Default reasoning level | `desktop.agentSelection.settingsByAgent.<agent>.thinkingLevel` |
| Default permission mode | `desktop.agentSelection.settingsByAgent.<agent>.permissionMode` when supported |
| Default speed | `desktop.agentSelection.settingsByAgent.<agent>.speedMode` for Codex |

The selectors are disabled when there is no desktop backend.

An individual action can override agent, account, model, reasoning, permission, and speed. The action popup can override supported values again for one draft or run. Popup settings take precedence over the action, then desktop defaults, then profile defaults and the selected provider's **Initial** account.

## Accounts

Open **Agent accounts** in the configuration dialog to manage logins. Each built-in provider has an **Initial** account that uses the CLI login inherited from the desktop environment.

Antigravity uses only the **Initial** account. Sign in with `agy login` and verify the login with `agy login --status`. For Codex and Claude, **Add account** lets you choose a separate configuration folder and complete the provider's login flow.

Each account row shows its login status. You can rename an account, log in or reauthenticate, and choose a replacement folder when its configured folder is missing or unreadable. Removing an additional account removes it from md² but leaves its folder and credentials on disk. The Initial account cannot be removed or moved.

Choose a provider's default account on the **Run** tab, store an override in an action definition, or choose an account for one run, schedule, or sequence. Model discovery, live usage, provider sessions, and account-reset schedules stay isolated by account. Switching accounts in an existing md² conversation starts or resumes the provider session belonging to that agent and account.

## Built-in profiles

| Profile | Executable | Models |
| --- | --- | --- |
| `codex` | `codex` | `gpt-5.5`, `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna` |
| `claude` | `claude` | `default`, `sonnet`, `fable`, `opus`, `haiku` |
| `antigravity` | `agy` | `default` until md² discovers the models available to your account |

At startup md² checks whether these executables are on the PATH and enables or disables them accordingly. Model catalogs are loaded separately for each account. No API key is configured in md².

To use Antigravity, select **Antigravity** on the **Run** tab. md² discovers models at startup. Choose **Refresh models** to reload the list after signing in or changing your subscription. If md² offers a CLI update, you can approve it before the refresh.

`desktop.codexSearchEnabled` adds `--search` to Codex runs.

## Reasoning levels

Choose an agent and model before setting a reasoning level. Codex and Claude support `none`, `low`, `medium`, `high` and `max`. The `max` setting selects the provider's highest level (`xhigh` for Codex).

Antigravity defaults to `none`, which leaves the model's own reasoning setting in place. Choose `low`, `medium` or `high` to override it. Antigravity supports **Ask for approval** and **Full access**. Full access disables approvals. **Approve for me** and speed selection are unavailable.

## Custom profiles

For batch actions, you can configure a custom profile below. To add built-in support for a new CLI, including streaming conversations, model discovery and account usage, see [Add an agent CLI to MD²](https://github.com/jan-bogaerts/md2/blob/main/design/architecture/adding_an_agent_provider.md).

`desktop.agentProfiles` in the config dialog (section **Desktop**) holds the profile list. Built-in profiles are merged in; a profile with the same name replaces the built-in one.

```json
{
  "name": "my-agent",
  "command": ["my-agent", "--flag"],
  "models": ["fast", "smart"],
  "defaultModel": "smart",
  "monthlySubscriptionCostUsd": 100,
  "modelArgument": "--model",
  "resumeCommand": ["my-agent", "resume", "{{sessionId}}"]
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | yes | Unique profile name, shown in the selectors. |
| `command` | yes | Executable and arguments, as an array. |
| `models` | yes | Non-empty list of model names offered for this profile. |
| `defaultModel` | no | One of `models`. Defaults to the first entry. |
| `monthlySubscriptionCostUsd` | no | Monthly subscription price in USD, used for estimated-cost Stats. Must be greater than zero. |
| `modelArgument` | no | Argument used to pass the model, for example `--model`. |
| `resumeCommand` | no | Command used to resume a session; may contain `{{sessionId}}`. |

If `command` contains `{{model}}`, the model is substituted there instead of being appended with `modelArgument`.

The monthly subscription cost is optional. It does not affect agent execution or token/time statistics. When configured, md² combines the price with observed account-limit usage to estimate cost per agent, action, and card. These are subscription-cost estimates, not provider invoices or API token prices. See [How usage and cost are calculated](../concepts/usage-and-cost.md).

Invalid profiles are dropped when configuration is read rather than blocking startup; if nothing valid remains, the built-ins are used.

## How turns are executed

| Mode | Codex | Claude | Antigravity |
| --- | --- | --- | --- |
| One-shot | `exec --json` | `--print --verbose --output-format stream-json` | `--input-format stream-json --output-format stream-json` |
| Streaming | `app-server --stdio` | adds `--input-format stream-json` and a stdio permission prompt tool | `agy acp` (Agent Client Protocol) |

The conversation panel and saved log show assistant messages, reasoning, tool and command activity, commits, token usage, account identity and Codex rate-limit status. Antigravity can also report task progress when task tracking is enabled.

You can monitor Antigravity account limits and [schedule an action](running-actions.md) for a reported quota reset. See [How usage and cost are calculated](../concepts/usage-and-cost.md) for which limits appear in Stats.

## Conversation logs

Transcripts are JSON files under `<projectFolder>/activity`, one per card plus one for project-level runs, referenced from the card's `agents` header field. Each log stores the full ordered transcript, which agent produced each assistant message, and the provider session id used to resume.

Resuming uses the provider session recorded for the same agent and account. Switching to another provider or account starts a separate provider session and sends the normalized transcript as context, so the md² conversation is not lost or resumed under the wrong login.

With Antigravity, you can resume a conversation across one-shot and streaming runs or fork it at an earlier message. Session compaction is unavailable.

Closing the project or quitting the app ends live streaming sessions; a streaming process that dies before **Finish** fails the action.

{% endraw %}

See also: [Actions and agents](../concepts/actions-and-agents.md), [Running actions](running-actions.md).
