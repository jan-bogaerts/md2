---
author: 
id: J_81
internalId: 116143e4-6136-4ad3-ac46-a0537a754c03
title: actions and agents documentation
status: ready
owner: 
affects:
agents:
  - design/releases/1.2.0/card__116143e4-6136-4ad3-ac46-a0537a754c03.json
policy:
changedFiles:
  - docs/concepts/actions-and-agents.md
after: ddade00d-6fb2-4025-9cbd-dbe107606742
---

## Goal

Rewrite [Actions and agents](../../docs/concepts/actions-and-agents.md) (`concepts/actions-and-agents.html`) so a first-time user can run an existing action, then create and configure one entirely in the UI.

The current page opens with file formats and validation rules. Start with a task the reader can try on a card. Give each scenario a short heading, explain when to use it, then show where to click and what to expect. Use the labels shown in the app. Keep JSON examples and storage details in the linked [Action definition](../../docs/actions/action-definition.md) reference.

## Scenarios to cover

### Run an action on a card

Open **Run** on a card, choose an action, check the target and agent, add instructions for this run, and review the result. Explain what the action supplies and what the agent does. Show how to answer a question, send a follow-up, finish or cancel a run, and reopen a previous conversation.

### Find, edit or create an action

Show where to find the project's actions in **List** view and how to open one in the editor. Explain which actions are built in and read-only. Walk through **Home → New action**, how to correct validation errors, and how to find the saved action again.

### Choose what the action does

In **Definition**, explain how the label, description and icon help users identify an action. Show when to choose an agent or a command under **Type**, where to enter the command, how **Output kind** affects the result, and how **Ask user for** can request a version at run time.

### Decide where the action appears

Use **Availability** to limit an action to cards, then narrow it by card type or state. Explain what happens with no filters and how to check why an action is missing or disabled. Point out where to run actions for other targets, such as files, folders, diagrams and the project.

### Write a reusable prompt

Build a **Review card** action with card availability. In **Prompt**, type `{{` to see suggestions and enter a prompt such as `Read {{card-file}} and list any missing acceptance criteria. {{card-prompt}}`. Explain that the first placeholder supplies the card's file path and the second supplies optional instructions for this run. Show how to add predefined phrases and attach files.

### Choose an agent and its defaults

Show how to set defaults under **Run → Action defaults**, override them for one action, and change them for one run. Explain which choice wins and when account, model, reasoning, permissions and speed controls are available.

### Control when and how an action runs

Walk through **Run settings**. Explain when to require a worktree, start an action on a card state change, enable automatic commits, use streaming or show a command window. Show how an automatic finish trigger can change the card's state. Identify which controls depend on the action type.

### Run several steps or repeat a task

Use **Action sequence** to show how to run a check before the main action, react to matching output, and run a follow-up afterward. Explain what happens if a step fails or is cancelled. Help readers choose between linked actions, a card sequence, a schedule and **For each**, with links to the detailed guides.

## Acceptance criteria

* A reader can follow the **Review card** example from creation through execution and find the review in the conversation without editing a configuration file.
* A reader can change the instructions or agent for a single run and tell which settings will apply next time.
* The guide explains how to distinguish an availability filter from a missing worktree, read-only access or an unavailable desktop backend.
* The published page displays the placeholder examples literally and its links to the detailed guides work.
