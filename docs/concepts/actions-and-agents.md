# Actions and agents

An action is a reusable, versioned agent prompt or command. It can run against a card, file, folder, diagram, merge conflict, worktree, or project.

Shortest workflow: choose an action, check its target and agent settings, add run-specific input, press **Run**, then review the persisted conversation.

## Definitions and lifecycle

Editable actions are one JSON file each in the configured actions folder. Built-in actions have no project file and cannot be edited or deleted. md² loads and validates the whole action graph; invalid files are reported without becoming runnable actions.

Create an action with **New action**, create another from the action editor, or use **Convert to action** after writing a custom prompt. The required fields are `id`, `label`, `description`, `type`, and either `prompt` or `command`. **Save** validates and writes the JSON file. Renaming a label is safe; changing an `id` requires updating every chain reference. Delete an editable action from its editor.

{% raw %}
```json
{
  "id": "review-card",
  "label": "Review",
  "description": "Review the selected card",
  "type": "agent",
  "prompt": "Review {{card-file}} and report concrete issues.",
  "appliesTo": { "kind": "card" }
}
```
{% endraw %}

See [Action definition](../actions/action-definition.md) for every field and validation rule.

## Two action types

- `agent` runs a configured coding-agent profile. One-shot actions start a process for each turn. Streaming actions keep a live session so you can steer, answer questions, and explicitly finish.
- `command` runs a command line and streams its output without chat controls.

A diagram action is still an `agent` or `command` action. Diagram applicability and `output: { "kind": "diagram" }` describe its context and result; there is no third action type.

## Where actions appear

`appliesTo` filters action entry points. Filters can match context kind, card type or state, file, folder, worktree assignment or error, root/child diagram, merge conflict, or project. An action without filters is offered in every supported context.

Entry points include card **Run**, card and editor menus, file-tree menus, the **Run** tab for project actions, diagram controls, and the merge-conflict dialog. The popup can show only applicable actions or all actions; unavailable choices explain why they cannot run.

## Inputs and where they live

| Input | Storage |
| --- | --- |
| `prompt`, `command`, phrases, placeholders, and action-specific agent settings | Action definition JSON. |
| `userInput: { "type": "version" }` answer | Confirmed for the run, shared by linked actions, and the latest value is remembered in project configuration. |
| Text typed for this run | Draft, then the conversation when sent. Available as {% raw %}`{{card-prompt}}`{% endraw %}. |
| Attached files | Added to the run prompt/draft; copied card attachments remain project files. |
| For-each JSON and loop settings | Draft or conversation, not the action definition. |
| Reviewed diagram changes or merge-conflict context | Supplied only to that run. |
| Phrase-button text | The phrase is defined in the action; pressing it adds run/conversation input. |

Type `{% raw %}{{{% endraw %}` in a prompt for placeholder suggestions. See [Placeholders](../actions/placeholders.md) for card, repository, project, active-cards, actions, worktree, diagram, conflict, version, and data values.

## Agent settings and precedence

The effective selection is resolved in this order:

1. Popup choices for this draft or run.
2. Action fields: `agent`, `accountId`, `model`, `thinkingLevel`, `permissionMode`, and `speedMode`.
3. Project defaults on the **Run** tab.
4. Agent-profile defaults and the provider's **Initial** account.

Action overrides persist in the action JSON. **Run** tab defaults persist in desktop configuration. Popup changes do not rewrite either; they belong to the run/conversation. Account, model, reasoning, permission, and speed controls appear only when the selected profile supports them. Switching agent or account in a conversation preserves md² history and uses a separate provider session.

See [Agent setup](../actions/agent-setup.md) for profiles, accounts, models, and capabilities.

## Worktrees and execution folders

An assigned card runs in its linked worktree. `needsWorkTree: true` rejects a run without a valid assignment. Otherwise an unassigned card or project action uses the opened repository checkout.

Folder placeholders are intentionally different:

- `repository-folder`: opened repository root;
- `project-folder`: configured md² project folder;
- `active-cards-folder`: configured working folder;
- `actions-folder`: configured action-definition folder;
- `worktree-folder`: checkout where the action executes.

Only `worktree-folder` changes for an assigned linked worktree. See [Worktrees](../guide/worktrees.md).

## Chains

A chain links actions around one main action:

1. `onBefore` actions run in order.
2. The selected action runs.
3. Each `on` rule whose regular expression matches the successful output runs in order.
4. `onAfter` actions run in order.

For an agent, matching uses its latest response; for a command, it uses command output. Linked actions share the target, worktree, and confirmed version input. Definitions are rejected when links are missing or form a cycle.

An `onBefore`, main, or conditional failure stops the chain as failed. An `onAfter` failure skips later after-actions and records partial success. **Cancel** stops the active process and remaining chain. For a streaming action, **Finish** continues linked actions; Ctrl+click or long-press it to finish the conversation but stop the remaining chain.

{% raw %}
```json
{
  "id": "implement",
  "label": "Implement",
  "description": "Implement, then test",
  "type": "agent",
  "prompt": "Implement {{card-file}}.",
  "onBefore": ["prepare"],
  "onAfter": ["test"]
}
```
{% endraw %}

See the [Cookbook](../actions/cookbook.md) for larger recipes.

## Automatic execution

- `onState` runs when the open app sees a card enter a card state.
- **Schedule** can run at a date/time, an account reset, or another card's state change.
- A chain runs linked actions around one action.
- A card sequence runs one selected action across an ordered list of cards, advancing only after each run completes and its card reaches the configured ready state.

These are separate mechanisms. External edits to `status` do not fire `onState`. Schedules and sequences need the desktop backend; see [Running actions](../actions/running-actions.md#scheduling).

## For-each execution

Attach JSON from the prompt menu to run one agent action over selected records. Choose a root array or map a nested array, set the start index, batch size, conversation mode, failure policy, and optional **Step by step** operation. Progress shows processed records; **Stop** cancels the current turn and remaining records. Resume by setting **Start index** to the retained completed count.

The data and settings belong to the draft or conversation. For selection, mapping, **Next**, compaction, failure handling, and resume details, see [For-each actions](../actions/for-each.md).

## Conversations

Agent runs persist as conversations under the activity folder. A conversation has its own `id`; its file path is only a storage location.

The transcript can contain prompts, responses, reasoning, questions, approvals, task lists, tool activity, commands, file diffs, commits, usage, compaction, and errors. One-shot conversations accept another turn after the process ends. Streaming conversations wait for input and remain active until **Finish**, cancellation, auto-finish, or provider exit.

Use the conversation picker for history, pin important conversations, search the current transcript, compact long context, or switch agent/account. Historical conversations are viewable but not active runs.

## Action popup reference

![Action popup beside a card editor](../screenshots/Screenshot%202026-07-23%20180206.jpg)

*Figure 1. The action popup keeps target, action, transcript, input, settings, and execution controls in one surface.*

From top to bottom:

1. **Target toolbar** — target badge and card ID, worktree selector, **New conversation**/history picker, pinning, transcript search, **Expand upward**/**Collapse downward**, resize, drag, and **Close**.
2. **Action selector** — applicable actions, with a context menu for applicable/all visibility. The action description appears with its content. A card column's **Default action** is initially selected when applicable.
3. **Transcript/output** — agent transcript or command output, live status, questions, approvals, tasks or for-each progress, tool calls, file diffs, commits, usage, compaction state, and errors.
4. **Prompt area** — run text, placeholder typeahead, file attachment, **For each**, **Compact**, and configured phrase buttons. Command actions omit chat input.
5. **Agent controls** — agent, account, model, reasoning, permission, and speed where supported. Values may be inherited, action-specific, or overridden for this run.
6. **Execution controls** — **Run**, **Send**/continue, **Finish**, **Cancel**, **Schedule**, and commit controls when available. Invalid context, missing worktree, read-only access, unresolved interaction, or missing backend disables the affected control and shows a validation message.

The current conversation remains interactive; historical conversations are read-only. Read-only projects disable writes and execution. Mobile uses a full-screen popup. Multiple card, action, and sequence popups can remain open; Ctrl+Tab and Ctrl+Shift+Tab cycle them.

## Examples

{% raw %}

### Minimal agent action

```json
{
  "id": "explain",
  "label": "Explain",
  "description": "Explain the selected file",
  "type": "agent",
  "prompt": "Explain {{card-file}} in plain language.",
  "appliesTo": { "kind": "card" }
}
```

### Command action

```json
{
  "id": "status",
  "label": "Git status",
  "description": "Show checkout changes",
  "type": "command",
  "command": "git -C {{worktree-folder}} status --short",
  "appliesTo": { "kind": "project" }
}
```

### Diagram-producing action

```json
{
  "id": "architecture",
  "label": "Architecture",
  "description": "Generate a project architecture diagram",
  "type": "agent",
  "prompt": "Map the main components and connections.",
  "appliesTo": { "kind": "diagram", "type": "root" },
  "output": { "kind": "diagram" }
}
```

{% endraw %}

## Desktop execution boundary

Definitions can be viewed and edited without an execution backend. Runs, schedules, sequences, commands, and agent processes execute only through the desktop backend. Remote control uses its connected desktop. Web-only GitHub mode disables run controls.

## See also

[Action definition](../actions/action-definition.md) · [Running actions](../actions/running-actions.md) · [Placeholders](../actions/placeholders.md) · [Agent setup](../actions/agent-setup.md) · [For-each actions](../actions/for-each.md) · [Cookbook](../actions/cookbook.md) · [Cards and files](cards-and-files.md) · [Sentry import](../guide/sentry.md) · [Troubleshooting](../troubleshooting.md)
