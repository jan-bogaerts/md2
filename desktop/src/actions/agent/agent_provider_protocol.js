const { JsonLineBuffer } = require('./agent_event_utils');
const { findAgentProvider } = require('./providers/agent_provider_registry');

/**
 * Parses the JSON lines of one batch run. The provider's decoder interprets each event; this class
 * owns line buffering, malformed-output reporting and the turn-started state shared by all providers.
 */
class AgentProviderProtocolParser {
    constructor(agent, decoder, onEvent, onMalformed) {
        this.decoder = decoder;
        this.lines = new JsonLineBuffer(agent, (line) => this.parseLine(line));
        this.onEvent = onEvent;
        this.onMalformed = onMalformed;
        this.turnStarted = false;
    }

    push(chunk) {
        this.lines.push(chunk);
    }

    finish() {
        this.lines.finish();

        return this.decoder.finish?.();
    }

    malformed(line) {
        if (this.decoder.malformed) this.decoder.malformed();
        else this.onMalformed(line);
    }

    parseLine(line) {
        let event;
        try {
            event = JSON.parse(line);
        } catch {
            this.malformed(line);
            return;
        }
        if (!event || typeof event !== 'object' || Array.isArray(event)) {
            this.malformed(line);
            return;
        }
        let decoded;
        try {
            decoded = this.decoder.decode(event, this.turnStarted);
        } catch (error) {
            // A well-formed JSON line with an unexpected payload shape is reported like malformed output.
            console.error('[agent:event-decode-failed]', error);
            this.malformed(line);
            return;
        }
        if (!decoded) return;
        this.turnStarted = this.turnStarted || decoded.turnEvent;
        for (const taskListEvent of decoded.taskListEvents) this.onEvent(taskListEvent);
        this.onEvent({
            assistantText: decoded.assistantText,
            conversationId: decoded.conversationId,
            errorText: decoded.errorText,
            missingSession: decoded.missingSession,
            providerEvents: decoded.providerEvents,
            transcriptEvents: decoded.transcriptEvents,
            turnStarted: this.turnStarted,
            usage: decoded.usage,
        });
    }
}

/** Null for a custom command profile: its output is recorded as plain text. */
function createAgentProviderProtocolParser(agent, onEvent, onMalformed, rootPath, usageTracker = null, initialTaskList = null) {
    const provider = findAgentProvider(agent);
    if (!provider) return null;
    const decoderOptions = { initialTaskList, rootPath, usageTracker };
    const decoder = provider.conversation.createBatchDecoder(decoderOptions);

    return new AgentProviderProtocolParser(agent, decoder, onEvent, onMalformed);
}

module.exports = { createAgentProviderProtocolParser };
