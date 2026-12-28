import type { AntigravityRateLimitSnapshot, ElectronAntigravityRuntimeBridge } from '../../data/electron_antigravity_runtime_bridge';
import {
    startCallbackSubscription,
    type RemoteControlCallbackSubscriptionOptions,
    type RemoteControlSubscriptionPayload,
} from './remote_control_callback_subscription';
import type { RemoteControlClient } from './remote_control_client';

interface AntigravityRateLimitsPayload extends RemoteControlSubscriptionPayload {
    snapshot: AntigravityRateLimitSnapshot;
}

const ANTIGRAVITY_RATE_LIMITS_SUBSCRIPTION: RemoteControlCallbackSubscriptionOptions<
    AntigravityRateLimitsPayload, AntigravityRateLimitSnapshot
> = {
    eventName: 'antigravityRateLimits',
    method: 'onAntigravityRateLimits',
    select: (payload) => payload.snapshot,
};

/** Antigravity runtime bridge backed by one remote-control client. */
export class RemoteControlAntigravityRuntimeBridge implements ElectronAntigravityRuntimeBridge {
    private readonly client: RemoteControlClient;

    constructor(client: RemoteControlClient) {
        this.client = client;
    }

    async updateAntigravityCli() {
        await this.client.request<void>('updateAntigravityCli', []);
    }

    async getAntigravityRateLimits(accountId: string): Promise<AntigravityRateLimitSnapshot | null> {
        return this.client.request<AntigravityRateLimitSnapshot | null>('getAntigravityRateLimits', [accountId]);
    }

    onAntigravityRateLimits(callback: (snapshot: AntigravityRateLimitSnapshot) => void): () => void {
        return startCallbackSubscription(this.client, ANTIGRAVITY_RATE_LIMITS_SUBSCRIPTION, callback);
    }

    onConnectionChanged(callback: (connected: boolean) => void): () => void {
        return this.client.onConnectionChanged(callback);
    }
}
