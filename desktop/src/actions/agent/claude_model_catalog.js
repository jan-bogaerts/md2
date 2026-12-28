const { redactSecrets } = require('./agent_secret_redaction');

function claudeModel(model) {
    if (!model || typeof model !== 'object') throw new Error('Claude returned a malformed model catalog');

    return {
        id: model.value,
        displayName: model.displayName,
        ...(typeof model.description === 'string' ? { description: model.description } : {}),
        ...(model.resolvedModel !== undefined ? { resolvedModel: model.resolvedModel } : {}),
        hidden: false,
    };
}

/** Initialize Claude without a prompt; the response carries its configured model picker. */
async function readClaudeModelCatalog(probe) {
    const response = await probe.request('initialize', { hooks: null });
    if (!Array.isArray(response.models)) throw new Error('Claude does not expose a model catalog; check its installed version');

    return { models: response.models.map(claudeModel) };
}

const CLAUDE_CATALOG_ARGUMENTS = [
    '--print', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json',
    '--no-session-persistence', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--tools', '', '--settings', '{"disableAllHooks":true}',
];

/** Claude control-request framing of the catalog process; responses settle the pending request with their ID. */
const claudeCatalogProtocol = {
    formatRequest: (identifier, method, params) => (
        { type: 'control_request', request_id: String(identifier), request: { subtype: method, ...params } }
    ),
    settleResponse(message, pending, secretValues) {
        if (message.type !== 'control_response') return;
        const response = message.response;
        if (!response || typeof response.request_id !== 'string') throw new Error('Malformed Claude catalog response');
        const completion = pending.get(Number(response.request_id));
        if (!completion) return;
        pending.delete(Number(response.request_id));
        if (response.subtype === 'error') {
            completion.reject(new Error(redactSecrets(response.error ?? 'Claude model discovery failed', secretValues)));
        }
        else if (response.subtype === 'success' && response.response) completion.resolve(response.response);
        else completion.reject(new Error('Claude model discovery response is missing its result'));
    },
};

module.exports = { CLAUDE_CATALOG_ARGUMENTS, claudeCatalogProtocol, readClaudeModelCatalog };
