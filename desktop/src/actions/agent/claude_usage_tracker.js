const { sumAgentTokenUsage, validateAgentTokenUsage } = require('../../../../shared/agent_usage_math.mjs');
const { claudeUsage, claudeUsageSinceLastResult } = require('./agent_claude_events');

const EMPTY_USAGE = { cachedInputTokens: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, totalTokens: 0 };
const BASELINE_TOKEN_FIELDS = ['cachedInputTokens', 'inputTokens', 'outputTokens', 'reasoningTokens'];

/** True when any reported cumulative counter is lower than the baseline it is compared with. */
function isBelowBaseline(baseline, tokens, costUsd) {
    if (!baseline.tokens) return false;
    if (BASELINE_TOKEN_FIELDS.some((field) => tokens[field] < baseline.tokens[field])) return true;

    return costUsd !== undefined && baseline.costUsd !== undefined && costUsd < baseline.costUsd;
}

/** Turn usage as the growth of Claude's cumulative counters since `baseline`. */
function cumulativeTurnUsage(baseline, reportedUsage, event, fallbackUsage) {
    const { costUsd, ...tokens } = reportedUsage;
    const turnTokens = event.modelUsage !== undefined
        ? modelUsageIncrement(baseline.tokens, tokens, event, fallbackUsage)
        : tokens;
    const turnCost = costUsd !== undefined && baseline.costUsd !== undefined ? costUsd - baseline.costUsd : undefined;
    const turnUsage = turnTokens ? { ...turnTokens, ...(turnCost !== undefined ? { costUsd: turnCost } : {}) } : null;

    return turnUsage ? validateAgentTokenUsage(turnUsage) : null;
}

function modelUsageIncrement(baseline, tokens, event, fallbackUsage) {
    if (!baseline) {
        // Existing resumed sessions have no raw baseline. Keep their per-turn main-loop usage,
        // then baseline the whole-tree snapshot; previously displayed totals are not trustworthy.
        const turnResult = { ...event, modelUsage: undefined, total_cost_usd: undefined };

        return claudeUsage(turnResult, fallbackUsage);
    }

    const turnUsage = {
        cachedInputTokens: tokens.cachedInputTokens - baseline.cachedInputTokens,
        inputTokens: tokens.inputTokens - baseline.inputTokens,
        outputTokens: tokens.outputTokens - baseline.outputTokens,
        reasoningTokens: tokens.reasoningTokens - baseline.reasoningTokens,
    };

    return validateAgentTokenUsage(turnUsage);
}

/** Convert cumulative whole-tree Claude results into newly accounted turn increments. */
class ClaudeUsageTracker {
    constructor(conversationId = null, usageBaseline = null) {
        this.conversationId = conversationId;
        this.usageBaseline = usageBaseline ?? (conversationId ? {} : { costUsd: 0, tokens: EMPTY_USAGE });
        this.lastResultId = this.usageBaseline.resultId ?? null;
        // A baseline persisted by an earlier Claude process. A resumed process restarts its cumulative
        // counters at zero, so the first result below this baseline starts a new accounting baseline.
        this.restoredBaseline = !!usageBaseline?.tokens;
    }

    observe(event) {
        if (event.parent_tool_use_id) return;
        if (event.type === 'conversation_reset') {
            if (typeof event.new_conversation_id !== 'string' || event.new_conversation_id.length === 0) {
                throw new Error('Missing Claude reset conversation id');
            }
            this.reset(event.new_conversation_id);
            return;
        }
        if (event.type === 'system' && event.subtype === 'init' && typeof event.session_id === 'string') {
            this.useConversation(event.session_id);
        }
    }

    useConversation(conversationId) {
        if (this.conversationId && this.conversationId !== conversationId) this.reset(conversationId);
        this.conversationId = conversationId;
    }

    reset(conversationId) {
        this.conversationId = conversationId;
        this.usageBaseline = { costUsd: 0, tokens: EMPTY_USAGE };
        this.lastResultId = null;
        this.restoredBaseline = false;
    }

    isDuplicateResult(event) {
        return event.type === 'result' && !event.parent_tool_use_id && typeof event.uuid === 'string' && event.uuid === this.lastResultId;
    }

    read(event, fallbackUsage = null) {
        if (event.type !== 'result' || event.parent_tool_use_id) return null;
        if (typeof event.session_id === 'string') this.useConversation(event.session_id);
        if (this.isDuplicateResult(event)) return null;
        const reportedUsage = claudeUsage(event, fallbackUsage);
        if (!reportedUsage) return null;
        const { costUsd, ...tokens } = reportedUsage;
        // A crash can erase the provider's counters. It does not reset the accounting session.
        if (event.is_error && event.subtype === 'error_during_execution' && tokens.totalTokens === 0 && costUsd === 0) return null;
        const hasModelUsage = event.modelUsage !== undefined;
        const baseline = this.restoredBaseline && hasModelUsage && isBelowBaseline(this.usageBaseline, tokens, costUsd)
            ? { costUsd: 0, tokens: EMPTY_USAGE }
            : this.usageBaseline;
        this.restoredBaseline = false;
        const usage = claudeUsageSinceLastResult(event)
            ?? cumulativeTurnUsage(baseline, reportedUsage, event, fallbackUsage);
        const cumulativeTokens = hasModelUsage ? tokens : baseline.tokens ? sumAgentTokenUsage([baseline.tokens, tokens]) : undefined;
        this.usageBaseline = {
            ...(costUsd !== undefined || baseline.costUsd !== undefined ? { costUsd: costUsd ?? baseline.costUsd } : {}),
            ...(typeof event.uuid === 'string' ? { resultId: event.uuid } : {}),
            ...(cumulativeTokens ? { tokens: cumulativeTokens } : {}),
        };
        this.lastResultId = this.usageBaseline.resultId ?? null;

        return usage;
    }

    /**
     * Counts a turn completed without a `result` frame into the token baseline, so the next cumulative
     * result does not report that turn again. A late `result` still replaces the baseline with its own figure.
     */
    recordFallbackUsage(usage) {
        const { tokens } = this.usageBaseline;
        if (!tokens) return;
        this.usageBaseline = { ...this.usageBaseline, tokens: sumAgentTokenUsage([tokens, usage]) };
    }
}

module.exports = { ClaudeUsageTracker };
