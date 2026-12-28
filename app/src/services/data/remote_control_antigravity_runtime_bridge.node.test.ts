import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestClient, flushPromises, installWebSocket, lastSocket, openConnection } from '../test_support/mock_web_socket';
import { RemoteControlAntigravityRuntimeBridge } from './remote_control_antigravity_runtime_bridge';

describe('RemoteControlAntigravityRuntimeBridge', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('reads the current rate limits of one account', async () => {
        installWebSocket();
        const client = createTestClient();
        const bridge = new RemoteControlAntigravityRuntimeBridge(client);
        const socket = await openConnection(client);
        const snapshot = { accountId: 'antigravity-initial', available: true, observedAt: 10, windows: [] };
        const load = bridge.getAntigravityRateLimits('antigravity-initial');
        await flushPromises();

        expect(socket.request(0)).toMatchObject({ method: 'getAntigravityRateLimits', params: ['antigravity-initial'] });
        socket.receive({ id: socket.request(0).id, result: snapshot });
        await expect(load).resolves.toEqual(snapshot);
    });

    it('drops stale snapshots after reconnect and delivers the restored subscription once', async () => {
        installWebSocket();
        const client = createTestClient();
        const bridge = new RemoteControlAntigravityRuntimeBridge(client);
        const callback = vi.fn();
        bridge.onAntigravityRateLimits(callback);
        const firstSocket = lastSocket();
        firstSocket.open();
        await flushPromises();
        expect(firstSocket.request(0).method).toBe('onAntigravityRateLimits');
        firstSocket.receive({ id: firstSocket.request(0).id, result: { subscriptionId: 'antigravity-limits-1' } });
        await flushPromises();
        firstSocket.close();

        const secondSocket = await openConnection(client);
        await vi.waitFor(() => expect(secondSocket.methods()).toEqual(['onAntigravityRateLimits']));
        secondSocket.receive({ id: secondSocket.request(0).id, result: { subscriptionId: 'antigravity-limits-2' } });
        await flushPromises();
        const snapshot = { available: true, observedAt: 11, windows: [] };
        secondSocket.receive({ event: 'antigravityRateLimits', payload: { requestId: 'other', snapshot: { stale: true }, subscriptionId: 'antigravity-limits-1' } });
        secondSocket.receive({ event: 'antigravityRateLimits', payload: { requestId: 'other', snapshot, subscriptionId: 'antigravity-limits-2' } });

        expect(callback).toHaveBeenCalledExactlyOnceWith(snapshot);
    });

    it('requests the provider-specific desktop updater', async () => {
        installWebSocket();
        const client = createTestClient();
        const bridge = new RemoteControlAntigravityRuntimeBridge(client);
        const socket = await openConnection(client);
        const request = bridge.updateAntigravityCli();
        await flushPromises();
        expect(socket.request(0)).toMatchObject({ method: 'updateAntigravityCli', params: [] });
        socket.receive({ id: socket.request(0).id, result: null });
        await request;
    });

    it('reports connection changes of the shared client', async () => {
        installWebSocket();
        const client = createTestClient();
        const bridge = new RemoteControlAntigravityRuntimeBridge(client);
        const listener = vi.fn();
        bridge.onConnectionChanged(listener);
        const socket = await openConnection(client);
        socket.close();

        expect(listener.mock.calls).toEqual([[true], [false]]);
    });
});
