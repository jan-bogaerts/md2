const { LOCAL_BRIDGE_EVENT_CHANNEL } = require('./ipc_channels');

/**
 * Tell whether a renderer can still receive IPC messages.
 * A crashed renderer keeps its webContents alive while its main frame is already disposed.
 */
function canSendToRenderer(webContents) {
    if (webContents.isDestroyed() || webContents.isCrashed()) return false;

    return !webContents.mainFrame?.detached;
}

/**
 * Send one local-bridge event to a renderer, skipping renderers that are gone.
 */
function sendLocalBridgeEvent(webContents, eventId, payload) {
    if (!canSendToRenderer(webContents)) return;

    const message = { eventId, payload };
    webContents.send(LOCAL_BRIDGE_EVENT_CHANNEL, message);
}

/**
 * Owns renderer local-bridge subscriptions and removes them when their renderer is destroyed or terminated.
 */
class LocalBridgeSubscriptions {
    constructor() {
        this.cleanups = new Map();
        this.watchedWebContentsIds = new Set();
    }

    /**
     * Register a subscription; `register` receives the event sender and returns the cleanup function.
     */
    subscribe(webContents, subscriptionId, register) {
        this.unsubscribe(webContents, subscriptionId);
        const sendEvent = (payload) => sendLocalBridgeEvent(webContents, subscriptionId, payload);
        const cleanup = register(sendEvent);
        this.cleanups.set(subscriptionKey(webContents.id, subscriptionId), cleanup);
        this.watchRenderer(webContents);
    }

    unsubscribe(webContents, subscriptionId) {
        this.removeByKey(subscriptionKey(webContents.id, subscriptionId));
    }

    /** Removes every subscription owned by one renderer. */
    removeAll(webContentsId) {
        const prefix = subscriptionKey(webContentsId, '');
        const keys = [...this.cleanups.keys()].filter((key) => key.startsWith(prefix));
        for (const key of keys) this.removeByKey(key);
    }

    removeByKey(key) {
        const cleanup = this.cleanups.get(key);
        if (!cleanup) return;

        this.cleanups.delete(key);
        cleanup();
    }

    watchRenderer(webContents) {
        const webContentsId = webContents.id;
        if (this.watchedWebContentsIds.has(webContentsId)) return;

        this.watchedWebContentsIds.add(webContentsId);
        const handleRendererGone = () => this.removeAll(webContentsId);
        const handleDestroyed = () => {
            this.removeAll(webContentsId);
            this.watchedWebContentsIds.delete(webContentsId);
        };
        webContents.on('render-process-gone', handleRendererGone);
        webContents.once('destroyed', handleDestroyed);
    }
}

function subscriptionKey(webContentsId, subscriptionId) {
    return `${webContentsId}:${subscriptionId}`;
}

module.exports = { LocalBridgeSubscriptions, sendLocalBridgeEvent };
