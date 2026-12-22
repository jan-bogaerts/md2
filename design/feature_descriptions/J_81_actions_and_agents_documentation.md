---
author: 
id: J_81
internalId: 116143e4-6136-4ad3-ac46-a0537a754c03
title: actions and agents documentation
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__116143e4-6136-4ad3-ac46-a0537a754c03.json
policy:
---

We have a doc page on actions and agents (concepts/actions-and-agents.html).&#x20;

it is written very poorly. it starts with a bunch of technical stuff like definition and lifecycle with a whole bunch of json definitions.&#x20;

A user will never normally come into contact with all that stuff.

This is a UI application, users don't need to manually edit anything json or similar like that in order to configure the system.&#x20;

This page should explain all the features, how to configure them from the UI. This should be told from the user's perspective: what does he want to do. so we should probably best include a title and short description for every scenario the user wants to do, like:&#x20;

* how actions are used
* where the list of actions can be found for editing (list view),
* the definition: type, output kind, ask user for,...
* run settings&#x20;
* availability (filtering)
* the prompt (what can go in the prompt, like placeholders),&#x20;