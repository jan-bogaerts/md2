const { formatRequest, initializeParams, sessionParams, settleResponse } = require('./antigravity_acp');

const forkProtocol = {
    createSignals: () => ({}),
    formatRequest,
    supportsRequests: true,
    handleMessage(process, message) {
        if (message.method === 'session/request_permission') {
            process.write({ jsonrpc: '2.0', id: message.id, result: { outcome: { outcome: 'cancelled' } } });
            return;
        }
        settleResponse(message, process.pendingRequests);
    },
};

function forkRequest({ messageId, providerSession, selectedMessage }) {
    const providerTurnId = selectedMessage?.agent === 'antigravity' ? selectedMessage.providerTurnId : undefined;
    if (providerTurnId) return { nativeFork: true, providerTurnId };

    return { nativeFork: messageId === providerSession.synchronizedThroughMessageId };
}

async function forkSession(process, request) {
    const { nativeFork, sourceConversationId, rootPath, contextInput } = request;
    await process.request('initialize', initializeParams);
    const params = sessionParams(rootPath);
    if (request.providerTurnId) params._meta = { jetbrains: { air: { fork: { messageId: request.providerTurnId } } } };
    const result = nativeFork
        ? await process.request('session/fork', { ...params, sessionId: sourceConversationId })
        : await process.request('session/new', params);
    const { sessionId } = result;
    if (!sessionId || sessionId === sourceConversationId) throw new Error('Antigravity did not create a distinct session');
    if (!nativeFork) {
        if (!contextInput) throw new Error('Missing selected Antigravity conversation context');
        const prompt = [{ type: 'text', text: `Import this transcript as context only. Do not run tools. Reply "Imported".\n\n${contextInput}` }];
        const response = await process.request('session/prompt', { sessionId, prompt });
        if (response.stopReason !== 'end_turn') throw new Error('Antigravity context import failed');
    }

    return sessionId;
}

module.exports = { forkProtocol, forkRequest, forkSession };
