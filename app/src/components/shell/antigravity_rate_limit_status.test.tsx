import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    setAntigravityRuntimeBridgeOverride,
    type AntigravityRateLimitSnapshot,
    type ElectronAntigravityRuntimeBridge,
} from '../../data/electron_antigravity_runtime_bridge';
import { antigravityRateLimitService } from '../../services/agents/antigravity_rate_limit_service';
import { createAntigravityAccountUsageProvider } from '../../services/agents/antigravity_account_usage_provider';
import { AntigravityRateLimitStatus } from './antigravity_rate_limit_status';

const account = { agent: 'antigravity', id: 'antigravity-initial', kind: 'initial' as const, name: 'Default' };

function snapshot(): AntigravityRateLimitSnapshot {
    const observedAt = Date.now();
    const window = {
        group: 'Gemini', name: 'Session', limitId: 'gemini-5h', id: '5h',
        remaining: null, usedPercent: 85, resetsAt: observedAt + 60_000,
    };

    return { accountId: account.id, available: true, observedAt, windows: [window] };
}

function bridge() {
    const value: ElectronAntigravityRuntimeBridge = {
        getAntigravityRateLimits: vi.fn(async () => snapshot()),
        onAntigravityRateLimits: vi.fn(() => vi.fn()),
        onConnectionChanged: vi.fn(() => vi.fn()),
        updateAntigravityCli: vi.fn(),
    };
    setAntigravityRuntimeBridgeOverride(value);

    return value;
}

describe('Antigravity account usage', () => {
    afterEach(() => {
        cleanup();
        antigravityRateLimitService.stop();
        setAntigravityRuntimeBridgeOverride(null);
    });

    it.each([true, false])('opens the current group and limit details on mobile=%s', async (mobile) => {
        bridge();
        antigravityRateLimitService.start();
        const user = userEvent.setup();
        render(<AntigravityRateLimitStatus mobile={mobile} />);
        const button = await screen.findByRole('button', { name: /Antigravity usage 85% used, near limit/u });
        await user.click(button);
        expect(await screen.findByText(/Gemini \/ Session \/ 5h/u)).toBeInTheDocument();
    });

    it('ignores a delayed response across reconnect and offers only current reset times', async () => {
        const value = bridge();
        let resolveSnapshot!: (value: AntigravityRateLimitSnapshot) => void;
        const delayed = new Promise<AntigravityRateLimitSnapshot>((resolve) => {
            resolveSnapshot = resolve;
        });
        vi.mocked(value.getAntigravityRateLimits).mockReturnValueOnce(delayed);
        const service = antigravityRateLimitService;
        service.requestSnapshot(account.id);
        service.start();
        const connected = vi.mocked(value.onConnectionChanged!).mock.calls[0][0];
        connected(false);
        connected(true);
        await act(async () => {
            resolveSnapshot({ ...snapshot(), observedAt: Date.now() + 500, available: false, windows: [] });
            await delayed;
        });
        const provider = createAntigravityAccountUsageProvider(service);
        const state = service.getState(account.id);
        expect(provider.trackerOptions(account, state)).toMatchObject([{ limitId: 'gemini-5h', windowId: '5h', usedPercent: 85 }]);
        connected(false);
        expect(provider.trackerOptions(account, service.getState(account.id))).toEqual([]);
    });
});
