export type AgentInstructionSource = 'claudeMemory' | 'repository'

/**
 * Agent guidance loaded outside normal card state.
 * Repository files use their repository path; Claude memory files use only their file name.
 */
export interface AgentInstructionFile {
    content: string
    path: string
    source: AgentInstructionSource
}

const CLAUDE_MEMORY_DOCUMENT_KEY_PREFIX = 'claude-memory:'
const CLAUDE_MEMORY_LABEL_PREFIX = 'claude memory/'

/** Document key of one Claude memory file name. */
export function claudeMemoryDocumentKey(name: string) {
    return `${CLAUDE_MEMORY_DOCUMENT_KEY_PREFIX}${name}`
}

export function isClaudeMemoryDocumentKey(key: string) {
    return key.startsWith(CLAUDE_MEMORY_DOCUMENT_KEY_PREFIX)
}

/** Claude memory file name of a memory document key. */
export function claudeMemoryName(key: string) {
    return key.slice(CLAUDE_MEMORY_DOCUMENT_KEY_PREFIX.length)
}

/** Identity for lookup, open documents, tree IDs and scoped events, keeping same-name sources apart. */
export function agentInstructionDocumentKey(file: Pick<AgentInstructionFile, 'path' | 'source'>) {
    return file.source === 'claudeMemory' ? claudeMemoryDocumentKey(file.path) : file.path
}

/** Display label and tooltip, e.g. `claude memory/MEMORY.md` for memory files. */
export function agentInstructionLabel(file: Pick<AgentInstructionFile, 'path' | 'source'>) {
    return file.source === 'claudeMemory' ? claudeMemoryLabel(file.path) : file.path
}

export function claudeMemoryLabel(name: string) {
    return `${CLAUDE_MEMORY_LABEL_PREFIX}${name}`
}
