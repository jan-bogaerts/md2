const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');

const AGENT_LOGGING_ENABLED = false;

const AGENT_LOG_PATH = path.join(process.cwd(), 'md2-agent-debug.log');

let agentLogStream = null;

function formatAgentLogEntry(values, timestamp = new Date()) {
    const content = util.formatWithOptions({ colors: false, depth: null }, ...values);

    return `${timestamp.toISOString()} ${content}`;
}

function handleAgentLogError(error) {
    console.error('[agent:log-error]', error);
}

function getAgentLogStream() {
    if (agentLogStream) return agentLogStream;

    agentLogStream = fs.createWriteStream(AGENT_LOG_PATH, { flags: 'a' });
    agentLogStream.on('error', handleAgentLogError);

    return agentLogStream;
}

/** Writes agent diagnostics to the working folder when agent logging is enabled. */
function logAgentEvent(...values) {
    if (!AGENT_LOGGING_ENABLED) return;

    console.log(...values);
    getAgentLogStream().write(`${formatAgentLogEntry(values)}\n`);
}

module.exports = { formatAgentLogEntry, logAgentEvent };
