const fs = require('node:fs');
const path = require('node:path');

const {
    addSummaryUsage,
    agentTokenUsageFilePath,
    createAgentTokenUsageSummary,
    emptySummaryUsage,
    legacySummaryUsage,
    parseAgentTokenUsageSummary,
    parseSummaryUsage,
} = require('../../../../shared/agent_token_usage_summary.mjs');
const {
    loadActivityValue,
    queueActivityUpdate,
    resolveActivityPath,
    upsertConversation,
    writeActivityFile,
} = require('../activity/activity_files');
const { ensureInsideRoot, pathExists, requireRootPath } = require('../../git/git_commands');
const { captureError } = require('../../integrations/telemetry');
const { uncommittedProjectWrites } = require('../../project/uncommitted_project_writes');

const projectUsageWriteQueues = new Map();

function queueProjectUsageUpdate(filePath, update) {
    const previousWrite = projectUsageWriteQueues.get(filePath) ?? Promise.resolve();
    const write = previousWrite.then(update);
    const queueTail = write.catch(() => undefined);
    projectUsageWriteQueues.set(filePath, queueTail);
    void queueTail.finally(() => {
        if (projectUsageWriteQueues.get(filePath) === queueTail) projectUsageWriteQueues.delete(filePath);
    });

    return write;
}

function conversationSummaryUsage(conversation) {
    const usage = conversation?.usage;
    if (!usage) return emptySummaryUsage();
    if (conversation.usageSchemaVersion === undefined) return legacySummaryUsage(usage.totalTokens, usage.costUsd);

    return parseSummaryUsage({
        cachedInputTokens: usage.cachedInputTokens,
        ...(usage.costUsd !== undefined ? { costUsd: usage.costUsd } : {}),
        inputTokens: usage.inputTokens,
        legacyTotalTokens: usage.legacyTotalTokens ?? 0,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.reasoningTokens,
        totalTokens: usage.totalTokens,
    }, 'conversation usage');
}

function usageDelta(previous, next) {
    const delta = {
        cachedInputTokens: next.cachedInputTokens - previous.cachedInputTokens,
        inputTokens: next.inputTokens - previous.inputTokens,
        legacyTotalTokens: next.legacyTotalTokens - previous.legacyTotalTokens,
        outputTokens: next.outputTokens - previous.outputTokens,
        reasoningTokens: next.reasoningTokens - previous.reasoningTokens,
        totalTokens: next.totalTokens - previous.totalTokens,
    };
    const invalidField = Object.entries(delta).find(([, value]) => !Number.isFinite(value) || value < 0);
    if (invalidField) throw new Error(`Agent conversation usage decreased: ${invalidField[0]}`);
    if (next.costUsd !== undefined || previous.costUsd !== undefined) {
        delta.costUsd = (next.costUsd ?? 0) - (previous.costUsd ?? 0);
        if (!Number.isFinite(delta.costUsd) || delta.costUsd < 0) throw new Error('Agent conversation cost decreased');
    }

    return delta;
}

async function reportTokenUsageFailure(error, dependencies) {
    const reportError = dependencies.reportError ?? captureError;
    try {
        await reportError(error);
    } catch {
        // Token usage and its error reporting must not affect conversation persistence.
    }
}

async function persistConversationAndProjectUsage(run, dependencies = {}) {
    const { activityOrigin, activityProject, projectFolder } = run.request;
    if (!activityProject) throw new Error('Missing agent activityProject');
    if (!activityOrigin) throw new Error('Missing agent activityOrigin');
    if (typeof projectFolder !== 'string') throw new Error('Missing agent projectFolder');
    const rootPath = requireRootPath(activityProject);
    const deferProjectWriteQueue = run.request.deferProjectWriteQueue === true;
    const projectWrites = dependencies.uncommittedProjectWrites ?? uncommittedProjectWrites;
    const summaryRelativePath = agentTokenUsageFilePath(projectFolder);
    const summaryPath = ensureInsideRoot(rootPath, path.join(rootPath, summaryRelativePath));
    const { absolutePath: activityPath, relativePath: activityRelativePath } = resolveActivityPath(
        rootPath,
        projectFolder,
        activityOrigin,
    );

    return queueProjectUsageUpdate(summaryPath, () => queueActivityUpdate(rootPath, activityPath, async () => {
        const currentActivity = await loadActivityValue(activityPath, activityOrigin);
        const storedConversation = currentActivity.conversations.find(({ id }) => id === run.conversation.id) ?? null;
        const nextActivity = upsertConversation(currentActivity, run.conversation);
        let nextSummary;
        let tokenUsageError;
        try {
            const previousUsage = conversationSummaryUsage(storedConversation);
            const nextUsage = conversationSummaryUsage(run.conversation);
            const delta = usageDelta(previousUsage, nextUsage);
            const summary = await pathExists(summaryPath)
                ? parseAgentTokenUsageSummary(await fs.promises.readFile(summaryPath, 'utf8'))
                : createAgentTokenUsageSummary();
            nextSummary = {
                ...summary,
                projectUsage: addSummaryUsage([summary.projectUsage, delta]),
            };
        } catch (error) {
            tokenUsageError = error;
        }
        await writeActivityFile(activityPath, nextActivity);
        if (tokenUsageError) {
            await reportTokenUsageFailure(tokenUsageError, dependencies);

            return { activity: nextActivity, relativePath: activityRelativePath, summary: null };
        }
        try {
            await writeActivityFile(summaryPath, nextSummary);
            if (!deferProjectWriteQueue) projectWrites.mark(rootPath, [summaryRelativePath]);
        } catch (error) {
            await reportTokenUsageFailure(error, dependencies);

            return { activity: nextActivity, relativePath: activityRelativePath, summary: null };
        }
        return { activity: nextActivity, relativePath: activityRelativePath, summary: nextSummary };
    }, { markProjectWrite: !deferProjectWriteQueue }));
}

module.exports = { conversationSummaryUsage, persistConversationAndProjectUsage, usageDelta };
