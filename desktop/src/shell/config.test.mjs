import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_ACCOUNTS } from '../actions/agent/agent_accounts.mjs';
import { BUILTIN_AGENT_PROFILES } from '../actions/agent/agent_profiles.mjs';

const require = createRequire(import.meta.url);
const {
    registerAgentProviderCapabilities,
    unregisterAgentProviderCapabilities,
} = require('../../../shared/agent_provider_capabilities.mjs');
const {
    DEFAULT_AGENT_TASK_TRACKING_ENABLED,
    DEFAULT_CODEX_SEARCH_ENABLED,
    DEFAULT_DIFF_VIEW_TYPE,
    DEFAULT_DESKTOP_AGENT_SELECTION,
    DEFAULT_EDITOR_COMMAND,
    DEFAULT_MERGE_CONFLICT_RESOLVER_COMMAND,
    DEFAULT_REMOTE_CONTROL_PORT,
    DESKTOP_CONFIG_STORE_KEY,
    readDesktopConfig,
    resolveAppUrl,
    resolveDesktopConfig,
    saveDesktopConfig,
    writeDesktopConfig,
} = require('./config');

function createFakeStore(initial = {}) {
    let data = initial;

    return {
        get: (key) => data[key],
        set: (key, value) => {
            data = { ...data, [key]: value };
        },
    };
}

function selection(activeAgent, model = '', thinkingLevel = 'none', permissionMode = 'ask-for-approval') {
    return { activeAgent, permissionMode, settingsByAgent: { [activeAgent]: { model, thinkingLevel } } };
}

describe('resolveAppUrl', () => {
    it('requires an app URL for the unpackaged renderer', () => {
        expect(() => resolveAppUrl({})).toThrow('MD2_APP_URL is required for the unpackaged renderer');
    });

    it('uses MD2_APP_URL when configured', () => {
        expect(resolveAppUrl({ MD2_APP_URL: 'https://md2.example.test' })).toBe('https://md2.example.test');
    });
});

describe('resolveDesktopConfig', () => {
    it('defaults desktop config values', () => {
        expect(resolveDesktopConfig({})).toEqual({
            agentSelection: DEFAULT_DESKTOP_AGENT_SELECTION,
            agentAccounts: DEFAULT_AGENT_ACCOUNTS,
            agentProfiles: expect.arrayContaining([expect.objectContaining({ command: ['codex'], name: 'codex' })]),
            agentTaskTrackingEnabled: DEFAULT_AGENT_TASK_TRACKING_ENABLED,
            codexSearchEnabled: DEFAULT_CODEX_SEARCH_ENABLED,
            diffViewType: DEFAULT_DIFF_VIEW_TYPE,
            editorCommand: DEFAULT_EDITOR_COMMAND,
            mergeConflictResolverCommand: DEFAULT_MERGE_CONFLICT_RESOLVER_COMMAND,
            remoteControlPort: DEFAULT_REMOTE_CONTROL_PORT,
        });
    });

    it('uses configured desktop values', () => {
        expect(resolveDesktopConfig({MD2_AGENT: 'custom-codex'})).toEqual({
            agentSelection: DEFAULT_DESKTOP_AGENT_SELECTION,
            agentAccounts: DEFAULT_AGENT_ACCOUNTS,
            agentProfiles: expect.arrayContaining([expect.objectContaining({ command: ['custom-codex'], name: 'codex' })]),
            agentTaskTrackingEnabled: DEFAULT_AGENT_TASK_TRACKING_ENABLED,
            codexSearchEnabled: DEFAULT_CODEX_SEARCH_ENABLED,
            diffViewType: DEFAULT_DIFF_VIEW_TYPE,
            editorCommand: DEFAULT_EDITOR_COMMAND,
            mergeConflictResolverCommand: DEFAULT_MERGE_CONFLICT_RESOLVER_COMMAND,
            remoteControlPort: DEFAULT_REMOTE_CONTROL_PORT,
        });
    });
});

describe('readDesktopConfig', () => {
    it('returns env defaults when nothing is stored', () => {
        const store = createFakeStore();

        expect(readDesktopConfig(store, {})).toEqual({
            agentSelection: DEFAULT_DESKTOP_AGENT_SELECTION,
            agentAccounts: DEFAULT_AGENT_ACCOUNTS,
            agentProfiles: expect.arrayContaining([expect.objectContaining({ name: 'codex' })]),
            agentTaskTrackingEnabled: DEFAULT_AGENT_TASK_TRACKING_ENABLED,
            codexSearchEnabled: DEFAULT_CODEX_SEARCH_ENABLED,
            diffViewType: DEFAULT_DIFF_VIEW_TYPE,
            editorCommand: DEFAULT_EDITOR_COMMAND,
            mergeConflictResolverCommand: DEFAULT_MERGE_CONFLICT_RESOLVER_COMMAND,
            remoteControlPort: DEFAULT_REMOTE_CONTROL_PORT,
        });
    });

    it('lets a stored value override the env default for one field while the other falls back', () => {
        const store = createFakeStore({ [DESKTOP_CONFIG_STORE_KEY]: { agent: 'claude' } });

        expect(readDesktopConfig(store, {})).toEqual({
            agentSelection: selection('claude', 'default', 'medium'),
            agentAccounts: DEFAULT_AGENT_ACCOUNTS,
            agentProfiles: expect.arrayContaining([expect.objectContaining({ name: 'claude' })]),
            agentTaskTrackingEnabled: DEFAULT_AGENT_TASK_TRACKING_ENABLED,
            codexSearchEnabled: DEFAULT_CODEX_SEARCH_ENABLED,
            diffViewType: DEFAULT_DIFF_VIEW_TYPE,
            editorCommand: DEFAULT_EDITOR_COMMAND,
            mergeConflictResolverCommand: DEFAULT_MERGE_CONFLICT_RESOLVER_COMMAND,
            remoteControlPort: DEFAULT_REMOTE_CONTROL_PORT,
        });
    });

    it('resolves missing agent accounts to the initial accounts without rewriting stored config', () => {
        const stored = { agentSelection: selection('claude', 'opus', 'high'), editorCommand: 'code "{{file}}"' };
        const store = createFakeStore({ [DESKTOP_CONFIG_STORE_KEY]: stored });

        expect(readDesktopConfig(store, {}).agentAccounts).toEqual(DEFAULT_AGENT_ACCOUNTS);
        expect(store.get(DESKTOP_CONFIG_STORE_KEY)).toBe(stored);
    });

    it('skips invalid saved accounts with warnings and keeps the valid ones', () => {
        const workAccount = {agent: 'codex', configDirectory: 'C:/accounts/work', id: '11111111-1111-4111-8111-111111111111', kind: 'directory', name: 'Work'};
        const invalidAccount = { agent: 'codex', kind: 'directory' };
        const store = createFakeStore({ [DESKTOP_CONFIG_STORE_KEY]: { agentAccounts: [workAccount, invalidAccount, workAccount] } });

        const config = readDesktopConfig(store, {});

        expect(config.agentAccounts).toEqual([workAccount, ...DEFAULT_AGENT_ACCOUNTS]);
        expect(config.agentAccountWarnings).toHaveLength(2);
        expect(config.agentAccountWarnings.every((warning) => warning.startsWith('Skipped agent account: '))).toBe(true);
    });

    it('adds the initial account of a newly supported account provider', () => {
        registerAgentProviderCapabilities({ accounts: true, id: 'test-agent', label: 'Test agent' });
        try {
            const store = createFakeStore({ [DESKTOP_CONFIG_STORE_KEY]: { agentAccounts: DEFAULT_AGENT_ACCOUNTS } });

            const config = readDesktopConfig(store, {});

            expect(config.agentAccounts).toEqual([
                ...DEFAULT_AGENT_ACCOUNTS,
                expect.objectContaining({ agent: 'test-agent', kind: 'initial' }),
            ]);
            expect(config.agentAccountWarnings).toBeUndefined();
        } finally {
            unregisterAgentProviderCapabilities('test-agent');
        }
    });

    it('migrates the legacy flat selection without losing active values', () => {
        const store = createFakeStore({
            [DESKTOP_CONFIG_STORE_KEY]: {
                agent: 'claude',
                model: 'opus',
                permissionMode: 'full-access',
                thinkingLevel: 'max',
            },
        });

        expect(readDesktopConfig(store, {}).agentSelection).toEqual(selection('claude', 'opus', 'max', 'full-access'));
        expect(store.get(DESKTOP_CONFIG_STORE_KEY)).toEqual({agentSelection: selection('claude', 'opus', 'max', 'full-access')});
    });

    it('keeps MD2_AGENT scoped to the built-in default profile command', () => {
        const store = createFakeStore({
            [DESKTOP_CONFIG_STORE_KEY]: {
                agent: 'custom',
                agentProfiles: [
                    { command: ['stored-codex'], models: ['GPT 5.5'], name: 'codex' },
                    { command: ['stored-custom'], models: ['custom-model'], name: 'custom' },
                ],
            },
        });

        expect(readDesktopConfig(store, { MD2_AGENT: 'env-codex' })).toEqual({
            agentSelection: selection('custom', 'custom-model'),
            agentAccounts: DEFAULT_AGENT_ACCOUNTS,
            agentProfiles: expect.arrayContaining([
                expect.objectContaining({ command: ['env-codex'], name: 'codex' }),
                expect.objectContaining({ command: ['stored-custom'], name: 'custom' }),
            ]),
            agentTaskTrackingEnabled: DEFAULT_AGENT_TASK_TRACKING_ENABLED,
            codexSearchEnabled: DEFAULT_CODEX_SEARCH_ENABLED,
            diffViewType: DEFAULT_DIFF_VIEW_TYPE,
            editorCommand: DEFAULT_EDITOR_COMMAND,
            mergeConflictResolverCommand: DEFAULT_MERGE_CONFLICT_RESOLVER_COMMAND,
            remoteControlPort: DEFAULT_REMOTE_CONTROL_PORT,
        });
    });


    it('keeps custom profiles with optional empty model suggestions', () => {
        const store = createFakeStore({
            [DESKTOP_CONFIG_STORE_KEY]: {
                agentProfiles: [
                    { command: ['custom-agent'], models: [], name: 'custom' },
                    { command: ['other-agent'], models: ['other-model'], name: 'other' },
                ],
            },
        });

        expect(readDesktopConfig(store, {})).toMatchObject({
            agentProfiles: [
                { command: ['custom-agent'], defaultThinkingLevel: 'none', models: [], name: 'custom' },
                { command: ['other-agent'], defaultThinkingLevel: 'none', models: ['other-model'], name: 'other' },
                ...BUILTIN_AGENT_PROFILES,
            ],
        });
    });

    it('falls back to the built-in profiles when no stored profile is valid', () => {
        const store = createFakeStore({[DESKTOP_CONFIG_STORE_KEY]: {agentProfiles: [{ command: 'legacy-string-command', models: ['custom-model'], name: 'custom' }]}});

        expect(readDesktopConfig(store, {})).toMatchObject({
            agentProfiles: [
                expect.objectContaining({ command: ['codex'], name: 'codex' }),
                expect.objectContaining({ command: ['claude'], name: 'claude' }),
                expect.objectContaining({ command: ['agy'], name: 'antigravity' }),
            ],
        });
    });
});

describe('writeDesktopConfig', () => {
    it('removes obsolete permission keys from stored desktop config', () => {
        const store = createFakeStore({[DESKTOP_CONFIG_STORE_KEY]: {accessLevel: 'read-only', approvalPolicy: 'never', model: 'gpt-5'}});

        writeDesktopConfig(store, { agentSelection: selection('codex', 'gpt-5', 'none', 'full-access') });

        expect(store.get(DESKTOP_CONFIG_STORE_KEY)).toEqual({ agentSelection: selection('codex', 'gpt-5', 'none', 'full-access') });
        expect(readDesktopConfig(store, {})).not.toHaveProperty('accessLevel');
        expect(readDesktopConfig(store, {})).not.toHaveProperty('approvalPolicy');
    });

    it('persists values so a subsequent readDesktopConfig reflects them', () => {
        const store = createFakeStore();

        writeDesktopConfig(store, { agentSelection: selection('claude') });

        expect(readDesktopConfig(store, {})).toEqual({
            agentSelection: selection('claude'),
            agentAccounts: DEFAULT_AGENT_ACCOUNTS,
            agentProfiles: expect.arrayContaining([expect.objectContaining({ name: 'claude' })]),
            agentTaskTrackingEnabled: DEFAULT_AGENT_TASK_TRACKING_ENABLED,
            codexSearchEnabled: DEFAULT_CODEX_SEARCH_ENABLED,
            diffViewType: DEFAULT_DIFF_VIEW_TYPE,
            editorCommand: DEFAULT_EDITOR_COMMAND,
            mergeConflictResolverCommand: DEFAULT_MERGE_CONFLICT_RESOLVER_COMMAND,
            remoteControlPort: DEFAULT_REMOTE_CONTROL_PORT,
        });
    });

    it('merges with a previous write instead of overwriting it', () => {
        const store = createFakeStore();

        writeDesktopConfig(store, { agentSelection: selection('claude') });
        writeDesktopConfig(store, { agentSelection: selection('claude', 'custom-model') });

        expect(readDesktopConfig(store, {})).toEqual({
            agentSelection: selection('claude', 'custom-model'),
            agentAccounts: DEFAULT_AGENT_ACCOUNTS,
            agentProfiles: expect.arrayContaining([expect.objectContaining({ name: 'claude' })]),
            agentTaskTrackingEnabled: DEFAULT_AGENT_TASK_TRACKING_ENABLED,
            codexSearchEnabled: DEFAULT_CODEX_SEARCH_ENABLED,
            diffViewType: DEFAULT_DIFF_VIEW_TYPE,
            editorCommand: DEFAULT_EDITOR_COMMAND,
            mergeConflictResolverCommand: DEFAULT_MERGE_CONFLICT_RESOLVER_COMMAND,
            remoteControlPort: DEFAULT_REMOTE_CONTROL_PORT,
        });
    });

    it('persists disabled Codex web search', () => {
        const store = createFakeStore();

        writeDesktopConfig(store, { codexSearchEnabled: false });

        expect(readDesktopConfig(store, {})).toMatchObject({ codexSearchEnabled: false });
    });

    it('persists the application-wide diff view', () => {
        const store = createFakeStore();

        writeDesktopConfig(store, { diffViewType: 'unified' });

        expect(readDesktopConfig(store, {})).toMatchObject({ diffViewType: 'unified' });
    });

    it('persists enabled agent task tracking', () => {
        const store = createFakeStore();

        writeDesktopConfig(store, { agentTaskTrackingEnabled: true });

        expect(readDesktopConfig(store, {})).toMatchObject({ agentTaskTrackingEnabled: true });
    });

    it('persists custom editor command globally', () => {
        const store = createFakeStore();

        writeDesktopConfig(store, { editorCommand: 'notepad "{{file}}"' });

        expect(readDesktopConfig(store, {})).toMatchObject({ editorCommand: 'notepad "{{file}}"' });
    });

    it('persists merge conflict resolver command globally', () => {
        const store = createFakeStore();

        writeDesktopConfig(store, { mergeConflictResolverCommand: 'merge-tool "{{file}}"' });

        expect(readDesktopConfig(store, {})).toMatchObject({ mergeConflictResolverCommand: 'merge-tool "{{file}}"' });
    });
});

describe('saveDesktopConfig legacy profiles', () => {
    it('normalizes a remote legacy profile before strict host validation', () => {
        const store = createFakeStore();
        const values = {
            ...resolveDesktopConfig({}),
            agentProfiles: [{ command: ['remote-agent'], models: ['remote-model'], name: 'remote' }],
        };

        expect(saveDesktopConfig(store, values, {}).agentProfiles).toEqual([{
            command: ['remote-agent'],
            defaultThinkingLevel: 'none',
            models: ['remote-model'],
            name: 'remote',
        }, ...BUILTIN_AGENT_PROFILES]);
    });
});

const WORK_ACCOUNT_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const PRIVATE_ACCOUNT_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

function codexAccountSelection(accountId) {
    return { activeAgent: 'codex', permissionMode: 'full-access', settingsByAgent: { codex: { model: 'gpt-5.5', thinkingLevel: 'high', accountId } } };
}

describe('saveDesktopConfig', () => {
    const validConfig = {
        agentSelection: selection('custom', 'custom-model', 'high', 'full-access'),
        agentAccounts: DEFAULT_AGENT_ACCOUNTS,
        agentProfiles: [
            { command: ['custom-agent'], defaultThinkingLevel: 'none', monthlySubscriptionCostUsd: 100, models: ['custom-model'], name: 'custom' },
            ...BUILTIN_AGENT_PROFILES,
        ],
        agentTaskTrackingEnabled: false,
        codexSearchEnabled: false,
        diffViewType: 'unified',
        editorCommand: 'code "{{file}}"',
        mergeConflictResolverCommand: '',
        remoteControlPort: 20877,
    };

    it('validates, persists, and returns normalized complete desktop config', () => {
        const store = createFakeStore();

        expect(saveDesktopConfig(store, validConfig, {})).toEqual(validConfig);
        expect(readDesktopConfig(store, {})).toEqual(validConfig);
    });

    it('persists additional accounts and remembered account selections', () => {
        const store = createFakeStore();
        const workAccount = { id: WORK_ACCOUNT_ID, agent: 'codex', kind: 'directory', name: 'Work', configDirectory: 'C:/codex-work' };
        const agentAccounts = [...DEFAULT_AGENT_ACCOUNTS, workAccount];
        const config = { ...validConfig, agentAccounts, agentSelection: codexAccountSelection(WORK_ACCOUNT_ID) };

        expect(saveDesktopConfig(store, config, {})).toEqual(config);
        expect(readDesktopConfig(store, {}).agentAccounts).toEqual(config.agentAccounts);
    });

    it.each([
        ['missing agent accounts', { ...validConfig, agentAccounts: undefined }, 'Invalid agent accounts'],
        ['duplicate account directory', {
            ...validConfig,
            agentAccounts: [
                ...DEFAULT_AGENT_ACCOUNTS,
                { id: WORK_ACCOUNT_ID, agent: 'codex', kind: 'directory', name: 'Work', configDirectory: 'C:/codex-work' },
                { id: PRIVATE_ACCOUNT_ID, agent: 'claude', kind: 'directory', name: 'Private', configDirectory: 'c:\\Codex-Work' },
            ],
        }, 'Duplicate agent account directory'],
        ['cross-agent account selection', { ...validConfig, agentSelection: codexAccountSelection('claude-initial') }, 'belongs to claude'],
        ['custom-profile account selection', {
            ...validConfig,
            agentSelection: { ...validConfig.agentSelection, settingsByAgent: { custom: { model: 'custom-model', thinkingLevel: 'high', accountId: 'codex-initial' } } },
        }, 'does not support accounts'],
    ])('rejects %s before persistence', (_field, config, message) => {
        const store = createFakeStore();

        expect(() => saveDesktopConfig(store, config, {})).toThrow(message);
        expect(store.get(DESKTOP_CONFIG_STORE_KEY)).toBeUndefined();
    });

    it('preserves a removed default account reference for runtime fallback', () => {
        const store = createFakeStore();
        const config = { ...validConfig, agentSelection: codexAccountSelection(WORK_ACCOUNT_ID) };

        expect(saveDesktopConfig(store, config, {})).toEqual(config);
    });

    it.each([
        ['agent', { ...validConfig, agentSelection: { ...validConfig.agentSelection, activeAgent: '' } }, 'activeAgent'],
        ['agent profiles', { ...validConfig, agentProfiles: null }, 'Missing config field: desktop.agentProfiles'],
        ['zero subscription cost', { ...validConfig, agentProfiles: [{ ...validConfig.agentProfiles[0], monthlySubscriptionCostUsd: 0 }] }, 'monthlySubscriptionCostUsd'],
        ['missing task tracking', { ...validConfig, agentTaskTrackingEnabled: undefined }, 'Missing config field: desktop.agentTaskTrackingEnabled'],
        ['invalid task tracking', { ...validConfig, agentTaskTrackingEnabled: 'yes' }, 'Missing config field: desktop.agentTaskTrackingEnabled'],
        ['web search', { ...validConfig, codexSearchEnabled: 'yes' }, 'Missing config field: desktop.codexSearchEnabled'],
        ['diff view', { ...validConfig, diffViewType: 'columns' }, 'must be split or unified'],
        ['editor command', { ...validConfig, editorCommand: 'code file.txt' }, 'requires {{file}} placeholder'],
        ['merge command', { ...validConfig, mergeConflictResolverCommand: 'merge file.txt' }, 'requires {{file}} placeholder'],
        ['model', { ...validConfig, agentSelection: selection('custom', null, 'high', 'full-access') }, 'model'],
        ['permission mode', { ...validConfig, agentSelection: selection('custom', 'custom-model', 'high', 'invalid') }, 'Invalid permission mode'],
        ['remote-control port below range', { ...validConfig, remoteControlPort: 0 }, 'must be an integer from 1 through 65535'],
        ['remote-control port above range', { ...validConfig, remoteControlPort: 65536 }, 'must be an integer from 1 through 65535'],
        ['remote-control port decimal', { ...validConfig, remoteControlPort: 20877.5 }, 'must be an integer from 1 through 65535'],
        ['thinking level', { ...validConfig, agentSelection: selection('custom', 'custom-model', 'extreme', 'full-access') }, 'Invalid thinking level'],
    ])('rejects invalid %s before persistence', (_field, config, message) => {
        const store = createFakeStore();

        expect(() => saveDesktopConfig(store, config, {})).toThrow(message);
        expect(store.get(DESKTOP_CONFIG_STORE_KEY)).toBeUndefined();
    });
});
