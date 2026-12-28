---
author: 
id: F_505
internalId: a3f669b4-956f-415d-b6c7-2021bf3b7060
title: documentation for adding agents
status: ready
owner: 
affects:
agents:
  - design/releases/1.2.0/card__a3f669b4-956f-415d-b6c7-2021bf3b7060.json
policy:
changedFiles:
  - design/architecture/adding_an_agent_provider.md
  - design/feature_descriptions/F_506_define_provider_interfaces_for_agent_clis.md
  - docs/actions/agent-setup.md
after: eea2b1ed-96e7-4480-9c0a-0d48045878b7
---
we need a clear document that explains in detail what is needed to add support for new agents like we currently have claude and codex.

This document will most likely be for llm agents so they can quickly add support for new agents.

This should include as many features as possible, so also getting account-usage data, configuration, updating models,..

See [Add an agent CLI to MD²](../architecture/adding_an_agent_provider.md).
