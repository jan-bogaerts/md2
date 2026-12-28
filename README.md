# md²

**Plan, run, and track AI coding work feature by feature—with local Markdown cards and Git worktrees.**

> **Download:** [Get the latest Windows x64 installer](https://github.com/jan-bogaerts/md2/releases/latest) · [Installation guide](https://jan-bogaerts.github.io/md2/getting-started/install.html)
>
> **Platforms:** md² is an Electron desktop app. Windows x64 has a signed installer; macOS and Linux can run from source, but do not have prebuilt packages yet.

[https://github.com/user-attachments/assets/260ec55c-2905-47fa-9952-8f07b8c31c13](https://github.com/user-attachments/assets/260ec55c-2905-47fa-9952-8f07b8c31c13)

## What md² does

md² organizes AI-assisted development around feature cards and diagrams instead of disconnected chats, terminals, and worktree folders. Cards, designs actions and conversations stay in your Git repository, where both you and your coding agents can use them.

md² runs [Codex CLI](https://github.com/openai/codex), [Claude Code](https://docs.anthropic.com/en/docs/claude-code), or [Google Antigravity CLI](https://github.com/google-antigravity/antigravity-cli) using your local installation and login. It does not call model APIs directly. You can use the Markdown-backed project board without an agent CLI.

## Features

- [Cards](https://jan-bogaerts.github.io/md2/concepts/cards-and-files.html) — Keep each specification, conversation, worktree, and result in one Markdown-backed unit of work.
- [Board view](https://jan-bogaerts.github.io/md2/guide/board-view.html) — Move and order cards through configurable workflow columns.
- [Agents and accounts](https://jan-bogaerts.github.io/md2/actions/agent-setup.html) — Choose Codex, Claude, Antigravity, or a custom profile and configure the supported account and model settings.
- [Reusable actions and conversations](https://jan-bogaerts.github.io/md2/concepts/actions-and-agents.html) — Run versioned prompts or commands and keep their history with the target.
- [Git worktrees](https://jan-bogaerts.github.io/md2/guide/worktrees.html) — Give parallel card work its own branch and checkout.
- [Commits and diffs](https://jan-bogaerts.github.io/md2/guide/git-and-commits.html) — Save, review, push, and compare the work recorded for a card.
- [Scheduling](https://jan-bogaerts.github.io/md2/actions/running-actions.html#scheduling) — Start an action by time, account reset, or another card's state.
- [Card sequences](https://jan-bogaerts.github.io/md2/actions/running-actions.html#card-sequences) — Run one action across ordered cards with a ready-state gate.
- [For-each actions](https://jan-bogaerts.github.io/md2/actions/for-each.html) — Apply one agent action across JSON records with progress and failure controls.
- [JSON data editing](https://jan-bogaerts.github.io/md2/guide/json-data-editor.html) — Edit linked objects and tables without leaving the feature context.
- [Diagrams and mindmaps](https://jan-bogaerts.github.io/md2/guide/diagrams.html) — Create, explore, edit, and review architecture, dependency, sequence, flowchart, state, entity, and mindmap diagrams.
- [Usage, performance, and cost statistics](https://jan-bogaerts.github.io/md2/guide/stats.html) — Compare time, tokens, tool calls, account usage, performance, and estimated subscription cost.
- [Search](https://jan-bogaerts.github.io/md2/guide/search.html) — Find text or regular expressions across project content.
- [List view](https://jan-bogaerts.github.io/md2/guide/text-view.html) — Work with files, editors, properties, and conversations in tabs.
- [Sentry import](https://jan-bogaerts.github.io/md2/guide/sentry.html) — Turn unresolved Sentry issue groups into deduplicated cards.
- [Mobile remote control](https://jan-bogaerts.github.io/md2/guide/remote-control.html) — Use a phone, tablet, or another computer to control the desktop app over a trusted network.

## Getting started

1. [Install md²](https://jan-bogaerts.github.io/md2/getting-started/install.html).
2. [Open your first project](https://jan-bogaerts.github.io/md2/getting-started/first-project.html).

## Videos

- [Merge an agent's worktree branch](https://github.com/user-attachments/assets/8d9b4f55-6d97-42ff-bba4-ef36c5a64513) — Merge a branch back into the main working branch after an agent finishes implementing a card.
- [Resolve merge conflicts between worktrees](https://github.com/user-attachments/assets/c04324ce-273d-43b7-b739-02c7011cefad) — Let an agent resolve conflicts when multiple worktrees change the same files.
- [Switch agents during a conversation](https://github.com/user-attachments/assets/5078f4b6-3434-44f7-94ea-3b831d998eab) — Assign another agent and automatically migrate the active conversation.
- [Open link in VS Code](https://github.com/user-attachments/assets/05484930-e84f-437e-9baa-a83e8822c97f) — Open links to source-code files from cards or agent responses.

## Screenshots

### Run agents from a feature

![A Codex action conversation alongside active feature cards and worktree controls](screenshots/Screenshot%202026-09-06%20145934.jpg)

*Run reusable actions from a card, follow the agent conversation, and commit or integrate the assigned worktree without losing the feature context.*

### Keep the specification beside the work

![A feature card open in the Markdown editor while its agent is running](screenshots/Screenshot%202026-09-06%20150456.jpg)

*The card remains the shared source of truth for its definition, agent activity, worktree, and resulting changes.*

### Configure an agent action

![The list view showing the prompt configuration for an agent action](screenshots/Screenshot%202026-09-06%20150101.jpg)

*Predefine the prompt for an action that will be run by an agent.*

### Review cost per feature

![Release statistics showing the estimated cost per feature](screenshots/Screenshot%202026-09-06%20150204.jpg)

*Use release statistics to compare estimated costs across the features included in the current release.*

### Explore the project diagram

![The project diagram view](screenshots/Screenshot%202026-09-06%20150258.jpg)

*Create or generate diagrams, explore saved child diagrams, and edit them with a visual toolbox.*

### Control md² from a mobile browser

<img width="220" alt="Mobile board with feature cards" src="screenshots/mobile2/Screenshot_20260921_201056_Chrome.jpg" /> <img width="220" alt="Mobile card editor" src="screenshots/mobile2/Screenshot_20260921_201336_Chrome.jpg" /> <img width="220" alt="Mobile agent conversation" src="screenshots/mobile2/Screenshot_20260921_201401_Chrome.jpg" />

*Keep the desktop app running and use the same project from another device. See [Mobile remote control](https://jan-bogaerts.github.io/md2/guide/remote-control.html) for setup and security limitations.*

## Learn more

- [Full documentation](https://jan-bogaerts.github.io/md2/)
- [Tutorials](https://jan-bogaerts.github.io/md2/#tutorials)
- [Troubleshooting](https://jan-bogaerts.github.io/md2/troubleshooting.html)
- [Contributing and development setup](https://jan-bogaerts.github.io/md2/contributing/development-setup.html)
