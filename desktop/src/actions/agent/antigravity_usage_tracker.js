const { sumAgentTokenUsage, validateAgentTokenUsage } = require('../../../../shared/agent_usage_math.mjs');

/** Batch total_tokens omits cache hits. output_tokens includes reasoning. */
function batchTokens(usage) {
    const cachedInputTokens = usage.cache_read_tokens ?? 0;
    const reasoningTokens = usage.thinking_tokens ?? 0;

    return validateAgentTokenUsage({
        cachedInputTokens, inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens - reasoningTokens, reasoningTokens,
    }, usage.total_tokens === undefined ? undefined : usage.total_tokens + cachedInputTokens);
}

/** Batch results contain cumulative counters. ACP turnUsage reports one turn. */
class AntigravityUsageTracker {
    constructor(conversationId, usageBaseline) {
        this.conversationId = conversationId;
        this.usageBaseline = usageBaseline;
        this.inheritedHistory = !!conversationId && !usageBaseline?.tokens;
    }

    /** Convert per-turn ACP usage to the cumulative baseline needed by a later batch process. */
    recordTurn(usage) {
        if (!usage || this.inheritedHistory) return;
        const { costUsd, ...tokens } = usage;
        const cumulative = sumAgentTokenUsage([this.usageBaseline?.tokens, tokens]);
        const cost = costUsd === undefined ? this.usageBaseline?.costUsd : (this.usageBaseline?.costUsd ?? 0) + costUsd;
        this.usageBaseline = { tokens: cumulative, ...(cost !== undefined ? { costUsd: cost } : {}) };
    }

    read(usage, steps) {
        if (!usage) return null;
        const tokens = batchTokens(usage);
        // A fork copies counters from its source. Only new steps belong to the first batch turn.
        if (this.inheritedHistory) {
            this.usageBaseline = { tokens, ...(usage.cost_usd !== undefined ? { costUsd: usage.cost_usd } : {}) };
            this.inheritedHistory = false;

            return steps.size ? sumAgentTokenUsage(Array.from(steps.values(), batchTokens)) : null;
        }
        const previous = this.usageBaseline?.tokens;
        const costUsd = usage.cost_usd;
        const delta = {
            cachedInputTokens: tokens.cachedInputTokens - (previous?.cachedInputTokens ?? 0),
            inputTokens: tokens.inputTokens - (previous?.inputTokens ?? 0),
            outputTokens: tokens.outputTokens - (previous?.outputTokens ?? 0),
            reasoningTokens: tokens.reasoningTokens - (previous?.reasoningTokens ?? 0),
            ...(costUsd !== undefined ? { costUsd: costUsd - (this.usageBaseline?.costUsd ?? 0) } : {}),
        };
        const result = validateAgentTokenUsage(delta);
        this.usageBaseline = { tokens, ...(costUsd !== undefined ? { costUsd } : {}) };

        return result;
    }
}

module.exports = { AntigravityUsageTracker };
