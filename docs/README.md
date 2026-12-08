# md² documentation

md² is a local, Git-native workspace for coordinating coding agents, features, worktrees, prompts, commits, and automations.
Every card is a Markdown file, every action and log a json file, all in your repository — agents read and write the same files you do.

Open linked JSON as structured fields and editable tables, navigate nested data, and prepare agent datasets without leaving the feature context.

Know what AI-assisted work costs by agent, action, feature, and release. Stats connects project activity with measured time, tokens, tool calls, account usage, and estimated subscription cost, with filtered CSV export for further analysis.

![md² board with a card and the action popup open](screenshots/Screenshot%202026-07-23%20180206.jpg)

## Getting started

| Page | What it covers |
| --- | --- |
| [Install](getting-started/install.md) | Windows installer, running from source, which agent CLIs to have |
| [Open your first project](getting-started/first-project.md) | Local folder, GitHub repository, or a remote desktop app |
| [Your first card](getting-started/your-first-card.md) | Create a card, add an action, run an agent on it |

## Tutorials

Step-by-step walkthroughs of one workflow each. They link to the reference pages for details.

| Tutorial | What it covers |
| --- | --- |
| [Getting started](tutorials/getting-started.md) | Install, first run, GitHub token, open a project, special folders, `md2.config.json` |
| [Working with cards](tutorials/working-with-cards.md) | The standard process from idea to release, editor features, actions, conversations, reviewing results |
| [Git worktrees](tutorials/git-worktrees.md) | Set up worktrees, assign them to cards, commit, merge back, resolve merge conflicts with an agent |
| [Sequencing and scheduling cards](tutorials/sequencing-and-scheduling.md) | Card order, state triggers, chains, schedules, card sequences |
| [Working with diagrams](tutorials/working-with-diagrams.md) | Render diagrams from code, drill down, create, edit and review, implement diagram changes |

## Concepts

| Page | What it covers |
| --- | --- |
| [Cards and files](concepts/cards-and-files.md) | Complete card lifecycle: creation, properties, ordering, conversations, review, and recovery |
| [Project layout](concepts/project-layout.md) | Project, working, actions, releases, archive, activity folders |
| [Storage modes](concepts/storage-modes.md) | Desktop, remote control, GitHub — and what each can do |
| [Actions and agents](concepts/actions-and-agents.md) | Complete action workflow, inputs, settings, chains, conversations, popup, and examples |
| [Usage and cost](concepts/usage-and-cost.md) | How time, tokens, account usage, and subscription-cost estimates are calculated |

## Using md²

| Page | What it covers |
| --- | --- |
| [Board view](guide/board-view.md) | Columns, cards, drag and drop, policies, card popup |
| [List view](guide/text-view.md) | Tree, tabs, editors, conversation panel |
| [JSON data editor](guide/json-data-editor.md) | Edit objects and arrays, navigate nested data, and manage table rows |
| [Diagrams](guide/diagrams.md) | Create, explore, edit, review, and save diagrams |
| [Stats](guide/stats.md) | Compare activity, agents, models, tokens, account usage, and estimated cost |
| [Search](guide/search.md) | Text and RegExp search, scopes, results |
| [Git and commits](guide/git-and-commits.md) | Auto-save, commit, push, pull, per-card commit diffs |
| [Worktrees](guide/worktrees.md) | Register worktrees, assign to cards, commit, integrate, resolve merge conflicts |
| [Sentry import](guide/sentry.md) | Connect Sentry, import and deduplicate issues, resolve them, and troubleshoot |
| [Remote control](guide/remote-control.md) | Drive the desktop app from a phone, and its security limits |
| [Configuration](guide/configuration.md) | Every setting, and where it is stored |

## Actions reference

| Page | What it covers |
| --- | --- |
| [Action definition](actions/action-definition.md) | Every field, `appliesTo` filters, validation rules |
| [Placeholders](actions/placeholders.md) | {% raw %}Card, folder, diagram, conflict, and for-each data placeholders such as `{{card-file}}`, `{{worktree-folder}}`, and `{{data}}`{% endraw %} |
| [Running actions](actions/running-actions.md) | Entry points, popup, conversations, chains, state triggers, scheduling, card sequences |
| [For-each actions](actions/for-each.md) | Run one agent action across JSON records with data placeholders, progress, batching, and failure controls |
| [Agent setup](actions/agent-setup.md) | Profiles, models, reasoning levels, conversation logs |
| [Cookbook](actions/cookbook.md) | Copy-paste action definitions |

## Contributing

| Page | What it covers |
| --- | --- |
| [Development setup](contributing/development-setup.md) | Repo layout, install, run, test, package |
| [Architecture](contributing/architecture.md) | Layers, storage services, the renderer-never-executes rule |
| [Release process](contributing/release-process.md) | Completing a release, release notes, shipping a build |

## Help

- [Troubleshooting](troubleshooting.md) — disabled run buttons, Stats data, Git locks, worktree errors, and remote connections.
