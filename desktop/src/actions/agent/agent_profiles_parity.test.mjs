import { describe, expect, it } from 'vitest';
import {
    BUILTIN_AGENT_PROFILES,
    THINKING_LEVELS,
    buildAgentCommand,
    buildAgentExecutionCommand,
    buildAgentStreamingCommand,
    buildResumeAgentCommand,
    defaultModelForProfile,
    validateAgentProfiles,
} from './agent_profiles.mjs';

const sharedAgentProfiles = await import('../../../../shared/agent_profiles.mjs');

describe('agent_profiles shared adapter', () => {
    it('uses the shared implementation for desktop exports', () => {
        expect(BUILTIN_AGENT_PROFILES).toBe(sharedAgentProfiles.BUILTIN_AGENT_PROFILES);
        expect(validateAgentProfiles).toBe(sharedAgentProfiles.validateAgentProfiles);
        expect(THINKING_LEVELS).toBe(sharedAgentProfiles.THINKING_LEVELS);
    });

    it('keeps validation and command building behavior covered by shared built-ins', () => {
        const profiles = validateAgentProfiles(BUILTIN_AGENT_PROFILES);
        const codex = profiles.find((profile) => profile.name === 'codex');
        if (!codex) throw new Error('Missing codex built-in profile');

        expect(defaultModelForProfile(codex)).toBe('gpt-6-sol');
        expect(buildAgentCommand(codex, 'gpt-5')).toEqual(['codex', '--model', 'gpt-5']);
        expect(buildAgentExecutionCommand(codex, 'gpt-5', 'low')).toEqual([
            'codex', '--model', 'gpt-5', '-c', 'model_reasoning_effort=low',
            '-c', 'tools.update_plan.enabled=true', '--search', 'exec', '--json',
        ]);
        expect(buildAgentStreamingCommand(codex, 'gpt-5', 'none')).toEqual([
            'codex', '--model', 'gpt-5', '-c', 'tools.update_plan.enabled=true', 'app-server', '--stdio',
        ]);
    });

    it('requests Bash edit diffs for every Claude command and for no Codex command', () => {
        const settingsArguments = ['--settings', '{"bashEditDiffEnabled":true}'];
        const claude = BUILTIN_AGENT_PROFILES.find(({ name }) => name === 'claude');
        const codex = BUILTIN_AGENT_PROFILES.find(({ name }) => name === 'codex');
        const claudeCommands = [
            buildAgentExecutionCommand(claude, 'sonnet', 'none'),
            buildAgentStreamingCommand(claude, 'sonnet', 'none'),
            buildResumeAgentCommand(claude, 'session-1'),
        ];
        const codexCommands = [
            buildAgentExecutionCommand(codex, 'gpt-5', 'none'),
            buildAgentStreamingCommand(codex, 'gpt-5', 'none'),
            buildResumeAgentCommand(codex, 'thread-1'),
        ];

        for (const command of claudeCommands) expect(command).toEqual(expect.arrayContaining(settingsArguments));
        for (const command of codexCommands) expect(command).not.toContain('--settings');
    });
});
