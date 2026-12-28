const initializeParams = { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'md2', version: '1' } };

function sessionParams(cwd) {
    return { cwd, mcpServers: [] };
}

function formatRequest(id, method, params) {
    return { jsonrpc: '2.0', id, method, params };
}

function settleResponse(message, pending) {
    const completion = pending.get(message.id);
    if (!completion || message.method) return;
    pending.delete(message.id);
    if (message.error || !message.result) {
        completion.reject(new Error('Antigravity ACP request failed. Check agy login --status and the installed CLI version.'));
        return;
    }
    completion.resolve(message.result);
}

function availableModels(session) {
    const models = session.models?.availableModels;
    if (models) return models.map(({ modelId, name }) => ({ id: modelId, displayName: name, hidden: false }));
    const option = session.configOptions?.find(({ id }) => id === 'model');

    return option?.options.flatMap((group) => group.options ?? [group])
        .map(({ value, name }) => ({ id: value, displayName: name, hidden: false })) ?? [];
}

async function readCatalog(probe, cwd) {
    await probe.request('initialize', initializeParams);
    const session = await probe.request('session/new', sessionParams(cwd));
    const models = availableModels(session);
    if (!models.length) throw new Error('Antigravity reported no models. Check agy models.');

    return { models };
}

module.exports = { availableModels, formatRequest, initializeParams, readCatalog, sessionParams, settleResponse };
