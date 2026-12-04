---
author: 
id: B_410
internalId: 8dd2b550-248d-4983-8f72-432aa6461b9d
title: failed to send prompt
status: ready
owner: 
affects:
agents:
  - design/activity/card__8dd2b550-248d-4983-8f72-432aa6461b9d.json
policy:
branch: b_410_failed_to_send_prompt
worktree: 3
changedFiles:
  - desktop/src/actions/activity/card_activity_reference.js
  - desktop/src/actions/activity/card_activity_reference.test.mjs
  - desktop/src/actions/agent/agent_conversation_persistence.js
  - desktop/src/actions/agent/agent_conversation_persistence.test.mjs
---

from the action popup of a card, we tried to send a prompt, but we got this error:

> Failed to send
> Card agents field must be a list: design/feature descriptions/J_78_refresh_managed_excel_report_template.md

this makes little sense to me. what is going on?

## Current state

Before starting an agent process, `persistInitialCardConversation()` writes the initial conversation to the card activity file and calls `appendCardActivityReference()` to add that file's path to the card frontmatter.

`appendReferenceToContent()` accepts only the block-list form of `agents`. The affected card contains `agents: []`, so the desktop treats the same-line value as invalid even though it represents an empty list. The renderer hides this mismatch because its parser converts every non-list `agents` value to an empty `agentLogReferences` array.

The persistence failure prevents the agent process from starting. Because the activity file is written before the card is validated, the failed attempt can remain in an activity file that the card does not reference.

## Implementation details

* Handle the normalization in `desktop/src/actions/activity/card_activity_reference.js`, where the activity reference is written from the latest card content on disk.
* Treat exactly `agents: []` as an empty list. Replace it with the canonical block form and append the new activity path.
* Continue rejecting other same-line values, such as `agents: invalid`. Do not add general inline-list support to the frontmatter format.
* Preflight the card content with the same validation before writing the initial conversation, while keeping the activity file write before the final card reference write so the card never points to a missing activity file.
* Keep renderer parsing and serialization unchanged. New cards already serialize an empty field as `agents:`, and renderer state does not retain enough information to distinguish `agents: []` from an invalid scalar.
* Add focused desktop tests for normalization, invalid scalar rejection, byte preservation, repeated linking, and initial persistence failure before process startup.

## Acceptance criteria

* Sending the first prompt from a card containing `agents: []` starts the agent normally.
* The card is updated to `agents:` with the activity path as a block-list item.
* Existing block-list references are preserved and the activity path is not duplicated.
* Unsupported scalar values still produce a clear error and do not start an agent process.
* A card validation failure does not write a new initial conversation to an unreferenced activity file.
* The normalization preserves unrelated frontmatter, body content, and existing line endings.
* Existing card conversation loading, continuation, scheduling, and release behavior remain unchanged.
