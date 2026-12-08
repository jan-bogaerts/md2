---
author: 
id: J_78
internalId: 3d489f9a-3992-4057-a81d-991600acb629
title: improve docs
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__3d489f9a-3992-4057-a81d-991600acb629.json
policy:
after: e213cb2e-8290-46f5-bc4a-f2e14ddedfdd
---
## Goal

Make Cards, Actions, and Sentry easy to discover and understand without requiring users to infer workflows from several pages. Each topic must have one in-depth canonical page, concise navigation text, and links to narrower reference pages where needed.

This is a documentation change only. It must describe current behavior and must not imply new synchronization or automation.

## Audience and writing approach

Write for users who can work with Markdown and Git but may be new to md². Start each page with the purpose and the shortest successful workflow, then cover configuration, advanced behavior, limitations, and troubleshooting. Use the UI labels as written in the application. Include focused screenshots only where they clarify controls or layout.

## Information architecture

### Cards

Use `docs/concepts/cards-and-files.md` as the canonical in-depth Cards page. Keep `docs/guide/board-view.md`, `docs/tutorials/working-with-cards.md`, worktree documentation, and Git/diff documentation as task-specific pages. Update their introductions and cross-links so they point to the canonical page instead of repeating the same explanations.

The Cards page must cover:

* Purpose: a card is a Markdown-backed unit of work that keeps its specification, state, agent conversations, worktree assignment, changed files, commits, and usage together.
* Where cards live, which Markdown files count as active cards, and how cards differ from ordinary Markdown documents, archived cards, and released cards.
* Creating cards from a column and from the application menu, including type, target state, title, body, attachments, generated ID, file name, and initial save/commit behavior.
* Configuring card types: `type`, label, ID prefix, color, adding/editing/reordering/deleting types, and the effect a type change has on the card ID and file name.
* Configuring states/columns: state name, color, visibility, order, and default action. Explain that column order is workflow order, not a dependency between cards.
* Managing cards on the board: inline title editing, opening the popup or file mode, moving between states, reordering within a state, archive, delete, worktree assignment, policies, and mobile behavior.
* Editing card properties: title, type, author, status, affects, policy, changed files, body, and attachments. Distinguish editable values from values managed by md².
* Card header/frontmatter, with a field table for `id`, `internalId`, `title`, `status`, `author`, `owner`, `after`, `affects`, `policy`, `agents`, `references`, `changedFiles`, worktree assignment fields, and Sentry identity fields. State that `internalId` is the card identity and must not be edited; paths are storage locations, not identity.
* Ordering through `after`, including what happens when cards move or are deleted and how invalid or cross-column links are treated.
* Agent-created cards: an agent or external tool can create a Markdown file directly in the root of the configured working folder. Explain the import requirements and outcome: Markdown only, not already following the card naming convention, imported as the configured `feature` type into the initial configured state, title taken from frontmatter, first H1, or file name, then assigned an ID/internal ID and renamed. Mention that nested Markdown files are ordinary documents and that a configured `feature` type is required.
* Conversations and actions attached to a card, including the one-active-action-per-card rule and where previous conversations are opened.
* Reviewing work: changed-files tracking, recorded commits, commit diffs, worktree diff, conversation tool/diff events, and the difference between changes that are merely detected and changes associated with a recorded commit.
* Save, auto-commit, manual push, read-only, remote-control, and web-only limitations where they affect card operations.
* Failure and recovery cases: missing/invalid frontmatter, unknown type or state, invalid worktree assignment, deletion consequences, and external file changes.

Add one compact end-to-end example that creates a card, moves it to the implementation state, runs its default action, and reviews the result.

### Actions

Use `docs/concepts/actions-and-agents.md` as the canonical in-depth Actions page. Keep `docs/actions/action-definition.md`, `running-actions.md`, `placeholders.md`, `agent-setup.md`, `for-each.md`, and `cookbook.md` as detailed references. The canonical page must explain the whole workflow and link to those pages at the point where a reader needs more detail.

The Actions page must cover:

* Purpose: an action is a reusable, versioned agent prompt or command that runs against a card, file, folder, diagram, merge conflict, or project.
* Storage and lifecycle: one JSON file per editable action in the configured actions folder, built-in actions, loading/validation, editing in the action editor, saving, renaming, and deleting.
* Creating an action from **New action**, from the action editor, and by converting a custom prompt. Include the required fields and a minimal working example.
* Action types: `agent` and `command`. Explain one-shot versus streaming agent actions. Describe diagram actions accurately as agent or command actions with diagram applicability/output, not as a third action type.
* Applicability filters and where actions appear, including card type/state, files/folders, project, worktree, diagrams, and merge conflicts.
* Inputs: saved `prompt` or `command`, run-specific prompt text, `userInput` for a version, placeholders, attached files, for-each JSON data, diagram-change input, merge-conflict input, and phrase buttons. Explain which inputs are stored in the definition, conversation, or only the run.
* Agent settings and precedence: per-run popup choice, action-specific `agent`, `accountId`, `model`, and `thinkingLevel`, project defaults from the Run tab, profile defaults, and the provider's Initial account. Include permission/speed controls where the selected profile supports them and explain which settings persist.
* Worktree selection, `needsWorkTree`, execution folder, and the difference between repository, project, active-cards, actions, and worktree placeholders.
* Chaining: `onBefore`, conditional `on`, and `onAfter`, ordering, shared version input, output matching, cycle validation, success/failure behavior for each phase, cancellation, and how **Finish** affects remaining linked actions.
* Automatic execution: `onState`, scheduled actions, account-reset triggers, another-card state triggers, and card sequences. Clearly separate a chain of actions from a sequence of cards.
* For-each execution: attaching data, record selection/mapping, batching, conversation mode, failure policy, step-by-step operation, progress, stop, and resume. Link to the dedicated reference rather than duplicating every option.
* Conversations: one-shot and streaming behavior, waiting for input, continuing, switching agent/account, persisted history, pinning, search, compaction, approvals, agent questions, task lists, tool activity, usage, commits, and errors.
* Desktop execution boundary: definitions can be edited without an execution backend, but actions run only through the desktop backend. Explain remote-control and web-only behavior.

#### Action popup reference

Add a labeled screenshot and explain the popup from top to bottom:

* target and card ID, worktree selector, current/previous conversation picker, pinning, search, expand/collapse, resize, move, and close;
* action selector, applicable/all-action visibility, description, and default selection from the card state;
* transcript and command output, live status, questions, approvals, task/for-each progress, tool calls, file diffs, commits, usage, and errors;
* prompt editor, placeholders/typeahead, file attachment, for-each data, compact, and phrase buttons;
* agent, account, model, reasoning, permission, and speed selectors, including inherited versus action-specific versus run-specific values;
* **Run**, send/continue, **Finish**, **Cancel**, **Schedule**, commit-related controls, disabled states, and validation messages;
* behavior for agent versus command actions, active versus historical conversations, read-only projects, mobile full-screen layout, and multiple open popups/Ctrl+Tab navigation.

Include three examples: a minimal agent action, a command action, and a diagram-producing action. Include one short chain example and link to the cookbook for larger recipes.

### Sentry

Create `docs/guide/sentry.md` as the canonical in-depth Sentry page and add it to `docs/README.md` under **Using md²**. Link it from configuration, Cards, and troubleshooting.

The Sentry page must cover:

* Purpose and scope: import unresolved Sentry issue groups from one configured Sentry project/environment as md² cards. Distinguish this inbound integration from md²'s own outbound Sentry error reporting.
* Prerequisites: an open editable project, configured card type/state, network access, and a Sentry Personal Auth Token with `event:read`. Explain that a DSN, client key, client secret, and Organization Auth Token are not accepted for this workflow.
* Configuration fields: SaaS or self-hosted API base URL without `/api/0`, organization slug, project slug, exact environment, token, target card type, and target state.
* Connection lifecycle: **Connect**, **Reconnect**, validation, **Disconnect**, expired/unauthorized credentials, forbidden access, and where settings are stored. Emphasize that the token is local per md² project and is not written to project files.
* Manual import from the Sentry configuration page and the conditional **Import Sentry issues** menu command.
* Automatic import: enable/disable, initial poll, 15-minute interval while the project is open and editable, first-import confirmation, last import count, last successful poll, and background error display.
* Import selection: unresolved issues from the exact organization/project/environment, pagination, one card per Sentry issue group, and no duplicate card when the same issue is seen again.
* Created card contents: configured type/state, compact issue title, message, Sentry link, first/last seen, count, release, environment, culprit, event ID, and in-app stack frames. State that request bodies, cookies, authorization data, complete user payloads, and attachments are not copied.
* Sentry identity in card frontmatter: `sentryBaseUrl`, `sentryOrganization`, and `sentryIssueId`; identity is the normalized base URL + organization + issue ID and remains with a renamed, archived, or released card.
* Completing an imported issue: open **Open issue in Sentry** from the card and resolve/mark the issue done in Sentry. Then move, archive, release, or delete the md² card according to the project workflow.
* Current limitation: resolving or deleting an issue in Sentry does not automatically change, archive, or delete its md² card. Changing the md² card does not resolve the Sentry issue. Existing imported cards are not refreshed or overwritten by later polls.
* Edge cases and troubleshooting: no new issues, first import cancelled, read-only project, target type/state removed, 401/403/429 responses, self-hosted URL errors, malformed or missing event data, project change during import, and two md² installations importing before repository synchronization.

Add one setup screenshot, one imported-card screenshot, and a short setup-to-resolution walkthrough.

## Root README

Keep the README as a product overview, not a second manual. Split combined feature bullets so each major feature has its own bullet and direct documentation link. At minimum, list these separately:

* cards;
* board view;
* agents and accounts;
* reusable actions and conversations;
* Git worktrees;
* commits and diffs;
* scheduling;
* card sequences;
* for-each actions;
* JSON data editing;
* diagrams and mindmaps;
* usage, performance, and cost statistics;
* search;
* list view;
* Sentry import;
* mobile remote control.

Keep each bullet to one capability and one outcome. Avoid joining two independent links with “and” when each deserves its own entry.

## Navigation and consistency updates

* Update `docs/README.md` summaries and links for the three canonical pages.
* Add reciprocal **See also** links between Cards, Actions, Sentry, configuration, worktrees, Git/diffs, and troubleshooting where relevant.
* Use “card state” for the persisted value and “column” for its board representation.
* Use “action” for the saved definition, “run” for one execution, “conversation” for persisted agent interaction, “chain” for linked actions, and “sequence” for one action across ordered cards.
* Use `internalId` as card identity and conversation `id` as conversation identity. Do not describe a file path as identity.
* Check all UI labels, field names, examples, anchors, and relative links against the current application.
* Do not copy large reference tables into several pages. Link from the canonical overview to the authoritative reference.

## Verification

* Build the documentation site and fix broken Markdown, Liquid/raw blocks, anchors, images, and internal links.
* Check the three canonical pages at desktop and mobile widths.
* Follow the card example, action examples, and Sentry walkthrough against the current UI.
* Confirm every documented action field against action validation and every Sentry field against the connection/import services.
* Confirm screenshots contain no tokens, personal paths, account details, or private issue data.

## Acceptance criteria

* Cards, Actions, and Sentry each have one discoverable in-depth canonical page.
* Every coverage item above is documented or linked to an authoritative reference from its canonical page.
* The Actions page describes only the two actual action types and explains diagram output separately.
* The action popup is documented control by control, including inherited settings, inputs, execution states, and limitations.
* The Sentry page provides a complete setup, import, deduplication, and manual resolution workflow without implying two-way synchronization.
* The root README uses one capability per feature bullet and includes Sentry.
* Documentation navigation and cross-links expose all three topics without duplicate or contradictory guidance.
* Documentation builds without broken internal links and the documented workflows match the current application.
