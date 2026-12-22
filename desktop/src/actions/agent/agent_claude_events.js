const { sumAgentTokenUsage, validateAgentTokenUsage } = require('../../../../shared/agent_usage_math.mjs');
const { boundedAgentResult } = require('../../../../shared/agent_conversations.mjs');
const { normalizeChangedPaths, normalizedContent } = require('./agent_event_utils');
const { countFileContentLines, countLineChanges, countPatchLines } = require('./agent_file_change');
const { isClaudeTaskToolName } = require('./claude_task_list_decoder');

const CLAUDE_FILE_TOOLS = new Set(['Edit', 'MultiEdit', 'NotebookEdit', 'Write']);
const CLAUDE_PATCH_FILE_TOOLS = new Set(['Edit', 'MultiEdit']);
const BASH_EDIT_DIFF_ITEM_SUFFIX = ':bashEditDiff';

function claudeFilePath(block) {
    if (!block || !CLAUDE_FILE_TOOLS.has(block.name)) return null;
    const filePath = block.name === 'NotebookEdit' ? block.input?.notebook_path : block.input?.file_path;

    return typeof filePath === 'string' && filePath.length > 0 ? filePath : null;
}

function claudeFileToolEvent(block, status = 'inProgress', rootPath) {
    const filePath = claudeFilePath(block);
    if (typeof block?.id !== 'string' || block.id.length === 0 || !filePath) return null;

    return {
        content: filePath,
        label: block.name,
        paths: rootPath ? normalizeChangedPaths(rootPath, [filePath]) : [],
        providerItemId: block.id,
        status,
        type: 'fileChange',
    };
}

function countStructuredPatch(structuredPatch) {
    if (!Array.isArray(structuredPatch)) return null;

    const total = { deletions: 0, insertions: 0 };
    for (const hunk of structuredPatch) {
        if (!hunk || typeof hunk !== 'object' || Array.isArray(hunk)) return null;
        const usage = countPatchLines(hunk.lines);
        if (!usage) return null;
        total.deletions += usage.deletions;
        total.insertions += usage.insertions;
    }

    return total;
}

function countNotebookEdit(result) {
    if (result.edit_mode === 'insert') return countLineChanges('', result.new_source);
    if (result.edit_mode === 'delete') return countLineChanges(result.old_source, '');
    if (result.edit_mode === 'replace') return countLineChanges(result.old_source, result.new_source);

    return null;
}

function countWrite(result) {
    if (result.type === 'create') {
        const insertions = countFileContentLines(result.content);

        return insertions === null ? null : { deletions: 0, insertions };
    }
    if (result.type !== 'update') return null;
    const completeContentUsage = countLineChanges(result.originalFile, result.content);
    if (completeContentUsage) return completeContentUsage;
    if (!Array.isArray(result.structuredPatch) || result.structuredPatch.length === 0) return null;

    return countStructuredPatch(result.structuredPatch);
}

function claudeFileResultUsage(toolName, result) {
    if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
    if (result.staged === true) return { deletions: 0, insertions: 0 };
    if (CLAUDE_PATCH_FILE_TOOLS.has(toolName)) return countStructuredPatch(result.structuredPatch);
    if (toolName === 'Write') return countWrite(result);
    if (toolName === 'NotebookEdit') return countNotebookEdit(result);

    return null;
}

/** Item id of the file change reported next to a command, distinct so it never replaces the command row. */
function claudeBashEditItemId(toolUseId) {
    return `${toolUseId}${BASH_EDIT_DIFF_ITEM_SUFFIX}`;
}

/** Sum a Bash edit diff, or return null when it does not describe every changed file exactly. */
function countBashEditDiff({ changedFiles, files, moreFiles }) {
    if (moreFiles !== 0 || !Array.isArray(files) || files.length < changedFiles.length) return null;

    const total = { deletions: 0, insertions: 0 };
    for (const file of files) {
        const usage = countStructuredPatch(file?.hunks);
        if (!usage) return null;
        total.deletions += usage.deletions;
        total.insertions += usage.insertions;
    }

    return total;
}

/** Report files edited by a Bash command. A diff without known changed files yields no event. */
function claudeBashEditEvent(toolUseId, bashEditDiff, rootPath) {
    if (typeof toolUseId !== 'string' || !Array.isArray(bashEditDiff?.changedFiles)) return null;
    const changedFiles = bashEditDiff.changedFiles.filter((filePath) => typeof filePath === 'string' && filePath.length > 0);
    if (changedFiles.length === 0) return null;

    return {
        content: changedFiles.join('\n'),
        label: 'Bash',
        paths: rootPath ? normalizeChangedPaths(rootPath, changedFiles) : [],
        providerItemId: claudeBashEditItemId(toolUseId),
        status: 'completed',
        type: 'fileChange',
        ...countBashEditDiff(bashEditDiff),
    };
}

class ClaudeFileResultDecoder {
    constructor(rootPath) {
        this.fileTools = new Map();
        this.rootPath = rootPath;
    }

    decode(event) {
        if (event.type === 'assistant') return this.decodeToolUses(event);
        if (event.type === 'user') return this.decodeToolResults(event);

        return [];
    }

    decodeToolUses(event) {
        if (!Array.isArray(event.message?.content)) return [];

        return event.message.content
            .filter((block) => block?.type === 'tool_use')
            .map((block) => {
                const fileEvent = claudeFileToolEvent(block, 'inProgress', this.rootPath);
                if (fileEvent) this.fileTools.set(block.id, structuredClone(block));

                return fileEvent;
            })
            .filter((fileEvent) => fileEvent !== null);
    }

    decodeToolResults(event) {
        if (!Array.isArray(event.message?.content)) return [];
        const resultBlocks = event.message.content.filter((block) => block?.type === 'tool_result');
        const appliedResult = resultBlocks.length === 1 ? event.tool_use_result : null;

        const fileEvents = resultBlocks.map((block) => this.decodeToolResult(block, appliedResult));
        if (appliedResult) {
            const [{ tool_use_id: toolUseId }] = resultBlocks;
            fileEvents.push(claudeBashEditEvent(toolUseId, appliedResult.bashEditDiff, this.rootPath));
        }

        return fileEvents.filter((fileEvent) => fileEvent !== null);
    }

    decodeToolResult(block, appliedResult) {
        if (typeof block.tool_use_id !== 'string') return null;
        const tool = this.fileTools.get(block.tool_use_id);
        if (!tool) return null;
        this.fileTools.delete(block.tool_use_id);
        const status = block.is_error === true ? 'failed' : 'completed';
        const fileEvent = claudeFileToolEvent(tool, status, this.rootPath);
        const output = normalizedContent(block.content);
        if (output !== null) fileEvent.output = boundedAgentResult(output);
        if (status !== 'completed') return fileEvent;
        const usage = claudeFileResultUsage(tool.name, appliedResult);
        if (appliedResult?.staged === true) fileEvent.paths = [];

        return usage ? { ...fileEvent, ...usage } : fileEvent;
    }

    reset() {
        this.fileTools.clear();
    }
}

/**
 * Claude speaks the same stream-json wire format on both the one-shot and the streaming path, so
 * every decoder here is shared by `agent_provider_protocol` and `ClaudeStreamingAdapter`. Keep it
 * that way: a decoder that lives in only one of them silently gives the two paths different output
 * for identical agent behaviour.
 */
function claudeAssistantText(event) {
    if (event.type !== 'assistant' || !Array.isArray(event.message?.content)) return '';

    return event.message.content
        .filter(({ type }) => type === 'text')
        .map(({ text }) => text)
        .filter((text) => typeof text === 'string')
        .join('');
}

/** Tool calls and their results, so the transcript shows what ran as well as what came back. */
function claudeTranscriptEvents(event, taskListDecoder = null) {
    if (!Array.isArray(event.message?.content)) return [];
    if (event.type === 'assistant') {
        return event.message.content
            .filter((block) => block?.type === 'tool_use' && !isClaudeTaskToolName(block.name))
            .map((block) => ({ content: JSON.stringify(block.input ?? {}), toolType: `tool.${block.name}` }));
    }
    if (event.type === 'user') {
        return event.message.content
            .filter((block) => block?.type === 'tool_result' && !taskListDecoder?.isTaskToolResult(event, block))
            .map((block) => ({ content: normalizedContent(block.content), toolType: 'tool.result' }))
            .filter(({ content }) => content !== null);
    }

    return [];
}

const CLAUDE_TOKEN_FIELDS = [
    'cache_creation_input_tokens',
    'cache_read_input_tokens',
    'input_tokens',
    'output_tokens',
];
const CLAUDE_USAGE_FIELD_NAMES = {
    cache_creation_input_tokens: 'cachedInputTokens',
    cache_read_input_tokens: 'cachedInputTokens',
    input_tokens: 'inputTokens',
    output_tokens: 'outputTokens',
};

function validatePresentClaudeUsageFields(usage) {
    if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return;
    for (const fieldName of CLAUDE_TOKEN_FIELDS) {
        if (!Object.hasOwn(usage, fieldName)) continue;
        const value = usage[fieldName];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
            throw new Error(`Invalid provider token usage ${CLAUDE_USAGE_FIELD_NAMES[fieldName]}`);
        }
    }
}

function hasCompleteClaudeUsage(usage) {
    return !!usage
        && typeof usage === 'object'
        && !Array.isArray(usage)
        && CLAUDE_TOKEN_FIELDS.every((fieldName) => Object.hasOwn(usage, fieldName));
}

// Claude folds thinking into output_tokens, so reasoningTokens is always 0, and reports cache
// creation and cache reads as buckets alongside a cache-free input_tokens.
function normalizeClaudeUsage(usage, costUsd, providerTotalTokens) {
    return validateAgentTokenUsage({
        cachedInputTokens: usage.cache_creation_input_tokens + usage.cache_read_input_tokens,
        ...(costUsd !== undefined ? { costUsd } : {}),
        inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens,
        reasoningTokens: 0,
    }, providerTotalTokens);
}

function recordClaudeAssistantUsage(messageUsages, event) {
    validatePresentClaudeUsageFields(event.message?.usage);
    if (event.type !== 'assistant' || !hasCompleteClaudeUsage(event.message?.usage)) return;
    const messageId = event.message.id;
    if (typeof messageId !== 'string' || messageId.length === 0) return;
    const streamKey = typeof event.parent_tool_use_id === 'string' ? event.parent_tool_use_id : 'root';
    messageUsages.set(`${streamKey}:${messageId}`, normalizeClaudeUsage(event.message.usage));
}

function accumulatedClaudeUsage(messageUsages) {
    if (messageUsages.size === 0) return null;

    return sumAgentTokenUsage([...messageUsages.values()]);
}

/** Normalize one model's disjoint input/cache buckets; output already includes thinking. */
function normalizeClaudeModelUsage(usage) {
    if (!usage || typeof usage !== 'object' || Array.isArray(usage)) throw new Error('Invalid Claude model usage');
    const providerUsage = {
        cache_creation_input_tokens: usage.cacheCreationInputTokens,
        cache_read_input_tokens: usage.cacheReadInputTokens,
        input_tokens: usage.inputTokens,
        output_tokens: usage.outputTokens,
    };
    validatePresentClaudeUsageFields(providerUsage);

    return normalizeClaudeUsage(providerUsage);
}

/**
 * Reads `model_usage_since_last_result`: Claude's own per-result usage, so no baseline subtraction is
 * needed. Cost is included only when every model reports one. Returns null when the field is absent.
 */
function claudeUsageSinceLastResult(event) {
    const usageSinceLastResult = event.model_usage_since_last_result;
    if (event.type !== 'result' || usageSinceLastResult === undefined) return null;
    if (!usageSinceLastResult || typeof usageSinceLastResult !== 'object' || Array.isArray(usageSinceLastResult)) {
        throw new Error('Invalid Claude model usage since last result');
    }
    const modelUsages = Object.values(usageSinceLastResult);
    const tokens = sumAgentTokenUsage(modelUsages.map(normalizeClaudeModelUsage));
    const hasCost = modelUsages.length > 0 && modelUsages.every(({ costUSD }) => typeof costUSD === 'number');
    const costUsd = hasCost ? modelUsages.reduce((total, { costUSD }) => total + costUSD, 0) : undefined;

    return validateAgentTokenUsage({ ...tokens, ...(costUsd !== undefined ? { costUsd } : {}) });
}

/** Read whole-tree cumulative model counters when present; otherwise retain per-turn usage. */
function claudeUsage(event, fallbackUsage = null) {
    if (event.type !== 'result') return null;
    validatePresentClaudeUsageFields(event.usage);
    // Only modelUsage includes subagents. Its outputTokens already includes thinking.
    // https://code.claude.com/docs/en/agent-sdk/cost-tracking#track-costs-in-streaming-input-mode
    if (event.modelUsage !== undefined) {
        if (!event.modelUsage || typeof event.modelUsage !== 'object' || Array.isArray(event.modelUsage)) {
            throw new Error('Invalid Claude model usage');
        }
        const modelUsages = Object.values(event.modelUsage).map(normalizeClaudeModelUsage);
        const wholeTreeUsage = {
            ...sumAgentTokenUsage(modelUsages),
            ...(event.total_cost_usd !== undefined ? { costUsd: event.total_cost_usd } : {}),
        };

        return validateAgentTokenUsage(wholeTreeUsage);
    }
    if (hasCompleteClaudeUsage(event.usage)) {
        return normalizeClaudeUsage(event.usage, event.total_cost_usd, event.usage.total_tokens);
    }
    if (!fallbackUsage) return null;

    return validateAgentTokenUsage({
        ...fallbackUsage,
        ...(event.total_cost_usd !== undefined ? { costUsd: event.total_cost_usd } : {}),
    }, fallbackUsage.totalTokens);
}

module.exports = {
    ClaudeFileResultDecoder,
    accumulatedClaudeUsage,
    claudeAssistantText,
    claudeBashEditItemId,
    claudeFileResultUsage,
    claudeFileToolEvent,
    claudeTranscriptEvents,
    claudeUsage,
    claudeUsageSinceLastResult,
    recordClaudeAssistantUsage,
};
