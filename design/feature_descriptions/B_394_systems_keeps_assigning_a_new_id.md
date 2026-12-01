---
author: 
id: B_394
internalId: 6d1574d2-25c6-4f6d-a109-39b6819485da
title: systems keeps assigning a new id
status: ready
owner: 
affects:
agents:
  - design/activity/card__6d1574d2-25c6-4f6d-a109-39b6819485da.json
policy:
branch: b_394_systems_keeps_assigning_a_new_id
worktree: 2
changedFiles:
  - app/src/services/data/card_operations.test.ts
  - app/src/services/data/markdown_header_fields.node.test.ts
  - shared/markdown_header_fields.mjs
---

check this file: "C:\Users\janbo\Documents\dev\vidsy\design\feature descriptions\F_376_investigate_support_for_3d_videos.md"

it is a card in another project. it already has a header, yet every time I open md2, it assigns a new header with internalId to the card. I remove the new header and it adds it again automatically.

We have a system to assign new ids to new cards, but this is not a new card. it already has a header.

what is wrong here? does it silently fail perhaps when reading the header or something?

## Current state

The affected file starts its original frontmatter with a UTF-8 byte order mark before the opening `---` delimiter. `splitHeader` only recognizes frontmatter when `---` is the first character, so it treats the complete file as body text and does not read the existing `internalId`.

During project loading, `CardInternalIdOperations.ensureCardInternalIds` sees an active card without an identity. It generates an `internalId` and serializes a new frontmatter block before the unrecognized original block. If that generated block is removed while the byte order mark remains, the same process repeats the next time the project is loaded.

## Implementation details

- Update the shared `splitHeader` function to accept one UTF-8 byte order mark at the start of a document before the opening frontmatter delimiter.
- Keep frontmatter recognition strict after the optional byte order mark. Do not ignore other leading whitespace or arbitrary characters.
- Return the body and raw header without including the byte order mark. Existing serialization may emit the canonical document without a byte order mark when the card is next changed.
- Keep missing-ID generation unchanged. It must still assign an identity when a card genuinely has no `internalId`.
- Add focused shared parser tests for BOM-prefixed LF and CRLF frontmatter, ordinary frontmatter, body-only Markdown, and invalid leading content.
- Add a project-loading regression test proving that a BOM-prefixed card retains its existing `internalId` and does not schedule an `Add missing card internal IDs` commit.
- Repair the affected card once by removing the generated outer frontmatter and retaining the original `internalId`.

## Acceptance criteria

- A card whose frontmatter begins after one UTF-8 byte order mark is parsed with its existing `internalId`.
- Opening or reloading a project containing that card does not generate a replacement identity or commit an `Add missing card internal IDs` change for it.
- LF and CRLF frontmatter behave the same with and without a byte order mark.
- Content with leading whitespace or arbitrary characters before `---` is not treated as frontmatter.
- Cards that genuinely lack an `internalId` continue to receive and persist a generated identity.
- The affected Vidsy card contains one frontmatter block and retains `c164f4d4-eb82-4332-aa5d-f88eb62ff5b2` as its canonical identity.
- Focused parser and card-loading tests pass.
