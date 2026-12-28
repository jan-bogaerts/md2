const { normalizeChangedPaths } = require('./agent_event_utils');

/** Antigravity can prefix Windows drive paths with a slash. */
function normalizeAntigravityChangedPaths(rootPath, paths) {
    const filePaths = process.platform === 'win32'
        ? paths.map((path) => typeof path === 'string' ? path.replace(/^\/(?=[A-Za-z]:\/)/u, '') : path)
        : paths;

    return normalizeChangedPaths(rootPath, filePaths);
}

/** Keep the initial tool metadata when ACP sends a partial revision. */
function toolRevision(update, previous, rootPath) {
    const { toolCallId, kind, locations, title, status } = update;
    if (!toolCallId) throw new Error('Missing ACP tool ID');
    const types = { edit: 'fileChange', execute: 'commandExecution', agent: 'collabAgentToolCall', search: 'tool.search' };
    const type = update.name === 'invoke_subagent' ? 'collabAgentToolCall' : types[kind] ?? previous?.type ?? 'tool.call';
    const reportedPaths = locations?.map(({ path }) => path);
    const paths = reportedPaths && type === 'fileChange' ? normalizeAntigravityChangedPaths(rootPath, reportedPaths) : reportedPaths;
    const parentItemId = update._meta?.parentToolCallId ?? previous?.parentItemId;
    const content = update.content?.map(({ content: block, newText }) => block?.text ?? newText ?? '').join('\n');
    const label = title ?? previous?.label ?? 'Antigravity tool';

    return {
        ...previous, providerItemId: toolCallId, label, content: content || previous?.content || label,
        status: status === 'completed' || status === 'failed' ? status : previous?.status ?? 'inProgress',
        type,
        ...(paths ? { paths } : {}), ...(parentItemId ? { parentItemId } : {}),
    };
}

function taskListEvent(entries) {
    const statuses = { done: 'completed', completed: 'completed', in_progress: 'inProgress' };
    const tasks = entries.map(({ content, status }, index) => ({ id: String(index), subject: content, status: statuses[status] ?? 'pending' }));

    return { type: 'taskList', taskList: { tasks, updatedAt: new Date().toISOString() } };
}

function approvalEvent(requestId, { options, toolCall }) {
    const availableDecisions = ['decline'];
    if (options.some(({ kind }) => kind === 'allow_once')) availableDecisions.unshift('accept');
    const approval = {
        approvalId: String(requestId), availableDecisions, command: null, cwd: null,
        filePaths: toolCall.locations?.map(({ path }) => path) ?? [], input: {},
        itemId: toolCall.toolCallId, kind: 'toolUse', permissionSuggestions: [],
        provider: 'antigravity', reason: null, requestId, startedAtMs: Date.now(), toolName: toolCall.title,
    };

    return { type: 'approval', approval };
}

function formQuestions(params) {
    if (params.mode !== 'form' || !params.requestedSchema?.properties) return [];

    return Object.entries(params.requestedSchema.properties).map(([id, field]) => {
        if (field.type !== 'string') throw new Error('Unsupported Antigravity form field');
        const options = field.enum?.map((label) => ({ label })) ?? field.oneOf?.map((option) => ({ label: option.title }));

        return { id, header: field.title ?? id, question: field.description ?? field.title ?? params.message, options, isSecret: field.format === 'password' };
    });
}

module.exports = { approvalEvent, formQuestions, normalizeAntigravityChangedPaths, taskListEvent, toolRevision };
