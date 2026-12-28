import { cleanup, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeAgentProfiles } from '../../../data/agent_profiles';
import { loadActionDefinitions } from '../../../services/actions/action_definition_loader';
import { ActionRunSettingsStore } from '../../../services/actions/action_run_settings_service';
import { agentCapabilitiesService } from '../../../services/agents/agent_capabilities_service';
import { configService } from '../../../services/config/config_service';
import { agentCatalogFixture } from '../../../test/agent_catalog_fixture';
import { useActionRunSettings } from '../../actions/shared/use_action_run_settings';
import { ActionDefaultsDialog } from './action_defaults_dialog';

const WORK = '11111111-1111-4111-8111-111111111111';
const codex = mergeAgentProfiles([])[0];
const desktopConfig = {
    agentAccounts: [
        { agent: 'antigravity', id: 'antigravity-initial', kind: 'initial' as const, name: 'Default' },
        { agent: 'codex', id: 'codex-initial', kind: 'initial' as const, name: 'Default' },
        { agent: 'claude', id: 'claude-initial', kind: 'initial' as const, name: 'Default' },
        { agent: 'codex', configDirectory: 'C:/accounts/work', id: WORK, kind: 'directory' as const, name: 'Work' },
    ],
    agentProfiles: [
        { command: ['local-agent'], defaultThinkingLevel: 'none' as const, models: ['local-model'], name: 'local' },
    ],
    agentSelection: {
        activeAgent: 'codex', permissionMode: 'ask-for-approval' as const,
        settingsByAgent: {
            codex: { model: 'first', thinkingLevel: 'high' as const },
            local: { model: 'local-model', thinkingLevel: 'low' as const },
        },
    },
};

function field(label: string) {
    return screen.getByRole('combobox', { name: 'Default ' + label });
}

async function choose(user: ReturnType<typeof userEvent.setup>, label: string, name: string | RegExp) {
    await user.click(field(label));
    await user.click(screen.getByRole('option', { name }));
}

describe('ActionDefaultsDialog', () => {
    beforeEach(() => {
        configService.init({ desktopConfig });
        window.md2Config = { getDesktopConfig: () => desktopConfig, setDesktopConfig: vi.fn(async values => values) };
        const snapshot = { catalog: agentCatalogFixture(codex, ['first', 'second']), error: null, loading: false };
        vi.spyOn(agentCapabilitiesService, 'getCatalogSnapshot').mockReturnValue(snapshot);
    });

    afterEach(() => {
        cleanup();
        configService.clear();
        delete window.md2Config;
        vi.restoreAllMocks();
    });

    it('saves every choice immediately and restores agent settings with shared permissions', async () => {
        const user = userEvent.setup();
        render(<ActionDefaultsDialog onClose={vi.fn()} />);
        expect(field('account')).toHaveTextContent('Initial');
        expect(field('model')).toHaveTextContent('first');
        expect(field('reasoning level')).toHaveTextContent('high');
        expect(field('permission mode')).toHaveTextContent('Ask for approval');
        await choose(user, 'account', 'Work');
        await choose(user, 'model', 'second');
        await choose(user, 'reasoning level', 'max');
        await choose(user, 'speed', 'Fast');
        await choose(user, 'permission mode', /Full access/);
        expect(window.md2Config?.setDesktopConfig).toHaveBeenCalledTimes(5);
        expect(window.md2Config?.setDesktopConfig).toHaveBeenLastCalledWith(expect.objectContaining({
            agentSelection: expect.objectContaining({
                permissionMode: 'full-access',
                settingsByAgent: expect.objectContaining({codex: { accountId: WORK, model: 'second', thinkingLevel: 'max', speedMode: 'fast' }}),
            }),
        }));
        await choose(user, 'agent', 'claude');
        expect(field('permission mode')).toHaveTextContent('Full access');
        expect(screen.queryByRole('combobox', { name: 'Default speed' })).toBeNull();
        await choose(user, 'agent', 'codex');
        expect(field('account')).toHaveTextContent('Work');
        expect(field('model')).toHaveTextContent('second');
        expect(field('reasoning level')).toHaveTextContent('max');
        expect(field('speed')).toHaveTextContent('Fast');
        expect(window.md2Config?.setDesktopConfig).toHaveBeenCalledTimes(7);
    });

    it('shows unsupported remembered reasoning and disables unavailable options', async () => {
        const user = userEvent.setup();
        render(<ActionDefaultsDialog onClose={vi.fn()} />);
        await choose(user, 'agent', 'local');
        expect(screen.queryByRole('combobox', { name: 'Default account' })).toBeNull();
        expect(screen.getByDisplayValue('Permissions unsupported')).toBeDisabled();
        expect(field('reasoning level')).toHaveTextContent(/low.*unavailable/);
        expect(screen.getByText(/does not support thinking level/)).toBeInTheDocument();
        await user.click(field('reasoning level'));
        expect(screen.getByRole('option', { name: 'high' })).toHaveAttribute('aria-disabled', 'true');
    });

    it('keeps removed agents and models visible with validation feedback', () => {
        configService.set('desktop.agentSelection', {
            activeAgent: 'removed', permissionMode: 'ask-for-approval',
            settingsByAgent: { removed: { model: 'removed-model', thinkingLevel: 'high' } },
        });
        render(<ActionDefaultsDialog onClose={vi.fn()} />);
        expect(field('agent')).toHaveTextContent(/removed.*unavailable/);
        expect(field('model')).toHaveTextContent('removed-model');
        expect(screen.getByText(/Unknown agent profile in desktop agent selection: removed/)).toBeVisible();
    });

    it('disables editing and refresh without desktop configuration', () => {
        configService.clear();
        configService.init({ desktopConfig: null });
        render(<ActionDefaultsDialog onClose={vi.fn()} />);
        for (const control of screen.getAllByRole('combobox')) {
            expect(control).toHaveAttribute('aria-disabled', 'true');
        }
        expect(screen.getByRole('button', { name: 'Refresh models' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled();
    });

    it('refreshes the selected account and keeps the previous list when refresh fails', async () => {
        const user = userEvent.setup();
        const refresh = vi.spyOn(agentCapabilitiesService, 'refreshCatalog').mockResolvedValue();
        const dialog = <ActionDefaultsDialog onClose={vi.fn()} />;
        const view = render(dialog);
        await choose(user, 'account', 'Work');
        await user.click(screen.getByRole('button', { name: 'Refresh models' }));
        expect(refresh).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'codex' }), WORK);
        const catalog = agentCatalogFixture(codex, ['second'], WORK);
        vi.mocked(agentCapabilitiesService.getCatalogSnapshot).mockReturnValue({ catalog, loading: false, error: 'Discovery failed' });
        view.rerender(<ActionDefaultsDialog onClose={vi.fn()} />);
        expect(screen.getByText('Discovery failed')).toBeVisible();
        expect(screen.getByText('Saved model first is unavailable.')).toBeVisible();
        await user.click(field('model'));
        expect(screen.getByRole('option', { name: 'second' })).toBeVisible();
    });

    it.each(['Escape', 'backdrop', 'Close'])('retains changes after dismissal via %s', async method => {
        const user = userEvent.setup();
        const onClose = vi.fn();
        render(<ActionDefaultsDialog onClose={onClose} />);
        await choose(user, 'speed', 'Fast');
        if (method === 'Escape') await user.keyboard('{Escape}');
        else if (method === 'backdrop') await user.click(screen.getByRole('dialog').parentElement!);
        else await user.click(screen.getByRole('button', { name: 'Close' }));
        expect(onClose).toHaveBeenCalledOnce();
        expect(configService.get('desktop.agentSelection').settingsByAgent.codex.speedMode).toBe('fast');
    });

    it('applies changed defaults to actions while preserving explicit choices', async () => {
        const user = userEvent.setup();
        const definition = { description: 'Review', id: 'review', label: 'Review', prompt: 'Review', type: 'agent' };
        const [action] = loadActionDefinitions([{ content: JSON.stringify(definition), path: 'actions/review.json' }]);
        const store = new ActionRunSettingsStore('review', null, 'project');
        const inherited = renderHook(() => useActionRunSettings(action, store));
        const explicit = renderHook(() => useActionRunSettings({ ...action, agent: 'codex', model: 'first' }, store));
        render(<ActionDefaultsDialog onClose={vi.fn()} />);
        await choose(user, 'model', 'second');
        expect(inherited.result.current.model).toBe('second');
        expect(explicit.result.current.model).toBe('first');
    });
});
