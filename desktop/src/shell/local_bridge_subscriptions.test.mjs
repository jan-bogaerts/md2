import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { LOCAL_BRIDGE_EVENT_CHANNEL } = require('./ipc_channels');
const { LocalBridgeSubscriptions, sendLocalBridgeEvent } = require('./local_bridge_subscriptions');

function createWebContents(id = 1) {
    const webContents = new EventEmitter();
    webContents.id = id;
    webContents.state = { crashed: false, destroyed: false, detached: false };
    webContents.isCrashed = () => webContents.state.crashed;
    webContents.isDestroyed = () => webContents.state.destroyed;
    webContents.send = vi.fn();
    Object.defineProperty(webContents, 'mainFrame', { get: () => ({ detached: webContents.state.detached }) });

    return webContents;
}

function subscribeRecorder(subscriptions, webContents, subscriptionId) {
    const subscription = { cleanup: vi.fn(), sendEvent: null };
    subscriptions.subscribe(webContents, subscriptionId, (sendEvent) => {
        subscription.sendEvent = sendEvent;
        return subscription.cleanup;
    });

    return subscription;
}

describe('sendLocalBridgeEvent', () => {
    it('sends the event to a live renderer', () => {
        const webContents = createWebContents();

        sendLocalBridgeEvent(webContents, 'event-1', { value: 1 });

        expect(webContents.send).toHaveBeenCalledWith(LOCAL_BRIDGE_EVENT_CHANNEL, { eventId: 'event-1', payload: { value: 1 } });
    });

    it.each(['crashed', 'destroyed', 'detached'])('skips a %s renderer', (stateName) => {
        const webContents = createWebContents();
        webContents.state[stateName] = true;

        sendLocalBridgeEvent(webContents, 'event-1', { value: 1 });

        expect(webContents.send).not.toHaveBeenCalled();
    });
});

describe('LocalBridgeSubscriptions', () => {
    it('forwards subscription events under the subscription id', () => {
        const subscriptions = new LocalBridgeSubscriptions();
        const webContents = createWebContents();
        const subscription = subscribeRecorder(subscriptions, webContents, 'subscription-1');

        subscription.sendEvent({ kind: 'update' });

        expect(webContents.send).toHaveBeenCalledWith(LOCAL_BRIDGE_EVENT_CHANNEL, { eventId: 'subscription-1', payload: { kind: 'update' } });
    });

    it('replaces an existing subscription with the same id', () => {
        const subscriptions = new LocalBridgeSubscriptions();
        const webContents = createWebContents();
        const first = subscribeRecorder(subscriptions, webContents, 'subscription-1');
        const second = subscribeRecorder(subscriptions, webContents, 'subscription-1');

        expect(first.cleanup).toHaveBeenCalledOnce();
        subscriptions.unsubscribe(webContents, 'subscription-1');
        expect(second.cleanup).toHaveBeenCalledOnce();
    });

    it.each(['render-process-gone', 'destroyed'])('removes every renderer subscription on %s', (eventName) => {
        const subscriptions = new LocalBridgeSubscriptions();
        const webContents = createWebContents(1);
        const otherWebContents = createWebContents(2);
        const first = subscribeRecorder(subscriptions, webContents, 'subscription-1');
        const second = subscribeRecorder(subscriptions, webContents, 'subscription-2');
        const other = subscribeRecorder(subscriptions, otherWebContents, 'subscription-1');

        webContents.emit(eventName, {}, { exitCode: 1, reason: 'crashed' });

        expect(first.cleanup).toHaveBeenCalledOnce();
        expect(second.cleanup).toHaveBeenCalledOnce();
        expect(other.cleanup).not.toHaveBeenCalled();
    });

    it('registers renderer listeners once per renderer', () => {
        const subscriptions = new LocalBridgeSubscriptions();
        const webContents = createWebContents();
        subscribeRecorder(subscriptions, webContents, 'subscription-1');
        subscribeRecorder(subscriptions, webContents, 'subscription-2');

        expect(webContents.listenerCount('render-process-gone')).toBe(1);
        expect(webContents.listenerCount('destroyed')).toBe(1);
    });

    it('keeps subscriptions of a renderer reloaded after termination', () => {
        const subscriptions = new LocalBridgeSubscriptions();
        const webContents = createWebContents();
        subscribeRecorder(subscriptions, webContents, 'subscription-1');
        webContents.emit('render-process-gone', {}, { exitCode: 1, reason: 'crashed' });
        const reloaded = subscribeRecorder(subscriptions, webContents, 'subscription-1');

        reloaded.sendEvent({ kind: 'update' });

        expect(reloaded.cleanup).not.toHaveBeenCalled();
        expect(webContents.send).toHaveBeenCalledOnce();
    });
});
