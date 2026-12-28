const { normalizeAntigravityChangedPaths } = require('../antigravity_events');
const { AntigravityUsageTracker } = require('../antigravity_usage_tracker');

function toolEvent(step, rootPath) {
    const { state, tool_info: info, tool_name: label } = step;
    const content = info?.output ?? '';
    const denied = state === 'DENIED' || /permission denied|tool (?:use )?denied|rejected by user/iu.test(content);
    const status = denied ? 'declined' : state === 'DONE' ? 'completed' : state === 'ERROR' ? 'failed' : 'inProgress';
    const command = info?.parameters?.CommandLine;
    const path = info?.parameters?.TargetFile;
    const type = command ? 'commandExecution' : path ? 'fileChange' : 'tool.call';

    return {
        content: denied ? `Permission denied: ${label}` : String(content), label, status, type,
        providerItemId: `${step.conversation_id}:${step.step_index}`,
        ...(command ? { command } : {}), ...(path ? { paths: normalizeAntigravityChangedPaths(rootPath, [path]) } : {}),
    };
}

class AntigravityBatchDecoder {
    constructor({ rootPath, usageTracker }) {
        this.rootPath = rootPath;
        this.tracker = usageTracker ?? new AntigravityUsageTracker();
        this.requestedId = this.tracker.conversationId;
        this.failure = null;
        this.finished = false;
        this.steps = new Map();
    }

    malformed() {
        this.failure = 'Malformed Antigravity JSON output. Check the installed agy version.';
    }

    finish() {
        return this.failure ?? (this.finished ? null : 'Antigravity returned no final result. Check agy login --status.');
    }

    decode(event, turnStarted) {
        if (this.finished) return null;
        const decoded = {
            assistantText: '', conversationId: null, errorText: '', missingSession: false,
            providerEvents: [], taskListEvents: [], transcriptEvents: [], turnEvent: false, usage: null,
        };
        if (event.event === 'init') {
            if (typeof event.conversation_id !== 'string' || !event.conversation_id) throw new Error('Missing Antigravity session ID');
            if (this.requestedId && event.conversation_id !== this.requestedId) throw new Error('Antigravity session mismatch');
            this.initialId = event.conversation_id;
            decoded.conversationId = event.conversation_id;
        } else if (event.event === 'step_update') {
            const step = event.step_update;
            if (!Number.isInteger(step.step_index)) throw new Error('Invalid Antigravity step');
            decoded.turnEvent = true;
            if (step.usage) this.steps.set(step.step_index, step.usage);
            if (step.step_type === 'tool') decoded.providerEvents.push(toolEvent(step, this.rootPath));
        } else if (event.event === 'result') {
            const result = event.result;
            this.finished = true;
            if (result.status !== 'SUCCESS') {
                decoded.missingSession = !turnStarted && !this.failure && !!this.requestedId
                    && result.status === 'ERROR' && result.num_turns === 0 && result.conversation_id === this.requestedId
                    && result.error === `conversation "${this.requestedId}" not found`;
                this.failure = decoded.missingSession ? 'Antigravity conversation not found'
                    : 'Antigravity turn failed. Check agy login --status and agy models.';
                return decoded;
            }
            const expected = this.initialId ?? this.requestedId;
            if (expected && expected !== result.conversation_id) throw new Error('Antigravity session mismatch');
            if (typeof result.conversation_id !== 'string' || !result.conversation_id || typeof result.response !== 'string') {
                throw new Error('Invalid Antigravity result');
            }
            if (result.denied_actions?.length) {
                decoded.transcriptEvents.push({ toolType: 'error', content: `Antigravity denied ${result.denied_actions.length} tool action(s).` });
            }
            decoded.assistantText = result.response;
            decoded.conversationId = result.conversation_id;
            decoded.turnEvent = true;
            this.tracker.conversationId = result.conversation_id;
            decoded.usage = this.tracker.read(result.usage, this.steps);
        } else this.malformed();

        return decoded;
    }
}

module.exports = { AntigravityBatchDecoder };
