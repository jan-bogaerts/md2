---
author: 
id: B_416
internalId: ee95bbbd-5bf7-458e-828f-cbca511a8691
title: markdown editor code block issues
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__ee95bbbd-5bf7-458e-828f-cbca511a8691.json
policy:
branch: b_416_markdown_editor_code_block_issues
worktree: 1
---

Whenever we paste something in the code block of the markdown editor, we also add the pasted text below the code block, so the same text gets pasted 2 times. I am not certain if this is our bug or something in the markdown editor.

What is causing this?

## Current state

Code blocks use CodeMirror inside MDXEditor's Lexical editor. CodeMirror handles a paste at its own caret, but the same event bubbles to the app's `MarkdownPastePlugin`. The plugin handles it a second time and calls the shared `insertMarkdown` callback.

CodeMirror clears the Lexical selection while it has focus. The shared callback therefore focuses the main editor with its fallback selection at the end of the document. The second copy is inserted below the code block.

The existing paste tests cover the main editor and Source mode, but not a paste originating inside a real CodeMirror code block.

## Implementation details

* In `MarkdownPastePlugin`, detect paste events whose target is inside CodeMirror before processing clipboard content.
* Mark those events as handled by the Lexical command without calling `insertMarkdown` and without preventing CodeMirror's paste behavior. CodeMirror remains the sole owner of text pasted into a code block.
* Keep Markdown-aware paste, literal `Ctrl+Shift+V`, image paste, read-only behavior and Source mode unchanged outside CodeMirror.
* Add a real-editor regression test that focuses a CodeMirror code block, pastes text at its caret and verifies the serialized Markdown.

## Acceptance criteria

* Text pasted into a code block is inserted once at the CodeMirror caret.
* Pasted code is not duplicated below the code block.
* Pasting into the normal rich-text editor keeps the current Markdown-aware behavior.
* `Ctrl+Shift+V`, image paste, read-only editors and Source mode keep their current behavior.
* A regression test covers paste from a real CodeMirror code block and verifies the saved Markdown.
