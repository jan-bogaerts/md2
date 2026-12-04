---
author: 
id: F_493
internalId: c256d775-8ff7-4185-a402-12e72a360cb3
title: add codex file citations support
status: ready
owner: 
affects:
agents:
  - design/activity/card__c256d775-8ff7-4185-a402-12e72a360cb3.json
policy:
branch: f_493_add_codex_file_citations_support
worktree: 1
changedFiles:
  - app/package-lock.json
  - app/package.json
  - app/src/components/actions/conversation/messages/action_conversation_link.tsx
  - app/src/components/actions/conversation/messages/action_conversation_message.test.tsx
  - app/src/components/actions/conversation/messages/action_conversation_message.tsx
  - app/src/components/actions/conversation/messages/remark_codex_file_citations.ts
---

sometimes, codex produces these strings: `:codex-file-citation{path="xxx", artifact_kind: "xx", purpose="xx"}` in the output.

we just print the raw text. can we improve this in any way?

## Current state

Codex file citations are stored as ordinary assistant message content. Completed messages are rendered by `ActionConversationMessage` with React Markdown and the GFM plugin, but neither parser recognizes the Codex-specific directive. The complete directive is therefore displayed as text. Streaming assistant content intentionally bypasses Markdown parsing and is also displayed as plain text until the message is complete.

Normal Markdown links already use `ActionConversationLink`. It opens repository Markdown in md2, routes JSON files through the managed JSON editor, opens other repository or worktree files in the configured editor, opens validated files outside those roots with the operating system, and leaves web links to the browser. The full message content is retained for persistence and Copy message.

The canonical directive uses space-separated `key="value"` attributes, for example `:codex-file-citation{path="C:\\repo\\report.pdf" artifact_kind="document" purpose="output"}`. The commas and colon in the introductory example are not part of that syntax.

## Implementation details

* Add `remark-directive` as a direct app dependency and add a dedicated React Markdown remark plugin for Codex file citations. The plugin recognizes `codex-file-citation` text directives and transforms valid directives into standard Markdown link nodes before React renders the message.
* Require a non-empty `path` attribute. Use the path's final segment as the visible link text and retain the complete path as the link target and title. Treat `purpose`, `artifact_kind`, and other attributes as optional metadata; they must not change file-opening behavior.
* Register the directive parser and citation plugin only in `ActionConversationMessage`. Keep the stored message content unchanged so persistence, continuation, search, and Copy message retain the provider's original response.
* Reuse `ActionConversationLink`, `actionConversationUrlTransform`, and the existing navigation validation. Do not add a second file-opening path or change desktop bridge behavior.
* Parse directives only in Markdown text. Directive-looking content in inline code or fenced code blocks must remain literal. A malformed directive or one without a usable path must remain visible as its original text instead of being removed.
* Keep the existing plain-text streaming behavior. Once streaming completes, the normal Markdown render converts complete valid citations into links.
* Add focused tests beside the conversation message renderer for standalone and inline citations, Windows and repository-relative paths, optional metadata, malformed directives, code spans and blocks, completed streaming output, and preservation of the original copied message.

## Acceptance criteria

* A valid Codex file citation in a completed assistant message is shown as a link labeled with the cited file name; the raw directive is not shown.
* Standalone citations and citations embedded in prose render without changing the surrounding Markdown structure or text.
* Repository-relative, absolute Windows, web, worktree, JSON, and outside-repository citation targets follow the same navigation and validation rules as equivalent Markdown links.
* The link tooltip retains the complete target path.
* Optional citation metadata does not appear as raw text and does not affect navigation.
* Malformed citations and citations without a non-empty path remain visible as literal text.
* Citation syntax inside inline code and fenced code blocks remains literal.
* Streaming messages retain the current plain-text behavior and render valid citations as links after streaming completes.
* Persisted conversation content and Copy message preserve the exact original directive.
* Existing Markdown links and non-citation message rendering remain unchanged.
* The focused conversation-message tests and the app linter pass.
