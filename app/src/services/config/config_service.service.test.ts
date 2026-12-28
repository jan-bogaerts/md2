import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { DEFAULT_CARD_TYPES, DEFAULT_DIAGRAM_FOOTER, DEFAULT_STATES, defaultColumnAccent, resolveProjectConfigPaths } from '../../data/data_types'
import { BUILTIN_AGENT_PROFILES, type AgentProfile } from '../../data/agent_profiles'
import { DEFAULT_AGENT_ACCOUNTS, type AgentAccount } from '../../data/agent_accounts'
import { CONFIG_ENTRIES, ConfigService } from './config_service'
import { dialogService } from '../dialog_service'

function agentSelection(activeAgent: string, model = '', thinkingLevel: 'none' | 'high' = 'none') {
    return { activeAgent, permissionMode: 'ask-for-approval' as const, settingsByAgent: { [activeAgent]: { model, thinkingLevel } } }
}

describe('ConfigService', () => {
    let service = new ConfigService()

    afterEach(() => {
        service.clear()
        service = new ConfigService()
        window.localStorage.clear()
    })

    it('merges project config over defaults', () => {
        service.init()
        service.loadProjectConfig({ actionsFolder: 'ops', backgroundShade: 'green', pushMode: 'manual', workingFolder: 'docs' })

        expect(service.getProjectConfig()).toMatchObject({
            actionsFolder: 'ops',
            archivedFolder: 'archived',
            backgroundShade: 'green',
            cardSeparator: '-',
            diagramFooter: DEFAULT_DIAGRAM_FOOTER,
            diagramsFolder: 'diagrams',
            projectFolder: 'design',
            pushMode: 'manual',
            releasesFolder: 'history',
            workingFolder: 'docs',
        })
        expect(service.getProjectConfig().cardTypes).toEqual(DEFAULT_CARD_TYPES)
        expect(service.getProjectConfig().states).toEqual(DEFAULT_STATES)
        expect(service.getProjectConfig().diagramFooter).toContain('Save exactly one valid JSON object')
        expect(service.getProjectConfig().diagramFooter).toContain('Supported diagram types:')
        expect(service.getProjectConfig().diagramFooter).toContain('sourceAttachment and targetAttachment: { nodeId, side, offset }')
        expect(service.getProjectConfig().diagramFooter).toContain('sourceAttachment.nodeId must equal edge.from')
    })

    it('ignores obsolete card body templates and omits them from saved project config', () => {
        service.init()
        const existingConfig = { cardBodyTemplate: '# Legacy template', workingFolder: 'docs' }

        service.loadProjectConfig(existingConfig)

        expect(service.getEntries().some(({ key }) => String(key) === 'project.cardBodyTemplate')).toBe(false)
        expect(service.getProjectConfig()).not.toHaveProperty('cardBodyTemplate')
    })

    it('narrows config values by key at compile time', () => {
        service.init()

        expectTypeOf(service.get('desktop.agentSelection').activeAgent).toEqualTypeOf<string>()
        expectTypeOf(service.get('desktop.agentProfiles')).toEqualTypeOf<AgentProfile[]>()
        expectTypeOf(service.get('project.autoCommitDelayMs')).toEqualTypeOf<number>()
        if (import.meta.env.MODE === 'typecheck') {
            // @ts-expect-error desktop.agentSelection must stay selection typed.
            service.set('desktop.agentSelection', BUILTIN_AGENT_PROFILES)
        }
    })

    it('replaces desktop values without clearing project values', () => {
        service.init()
        service.loadProjectConfig({ actionsFolder: 'ops', workingFolder: 'docs' })
        service.replaceDesktopConfig({
            agentSelection: agentSelection('custom', 'custom-model', 'high'),
            agentProfiles: [{ command: ['custom'], defaultThinkingLevel: 'none', models: ['custom-model'], name: 'custom' }],
            agentTaskTrackingEnabled: true,
            codexSearchEnabled: false,
            editorCommand: 'code "{{file}}"',
            mergeConflictResolverCommand: '',
        })

        expect(service.hasDesktopConfig()).toBe(true)
        expect(service.getDesktopValues()).toMatchObject({ agentSelection: agentSelection('custom', 'custom-model', 'high') })
        expect(service.getProjectConfig()).toMatchObject({ actionsFolder: 'ops', workingFolder: 'docs' })
    })

    it('defaults desktop agent accounts to the initial accounts when none are stored', () => {
        service.init({ desktopConfig: { agentSelection: agentSelection('claude') } })

        expect(service.get('desktop.agentAccounts')).toEqual(DEFAULT_AGENT_ACCOUNTS)
        expect(service.getDesktopValues().agentAccounts).toEqual(DEFAULT_AGENT_ACCOUNTS)
    })

    it('warns about saved agent accounts the desktop skipped', () => {
        const warning = vi.spyOn(dialogService, 'warning')
        const agentAccountWarnings = ['Skipped agent account: Invalid agent account field: desktop.agentAccounts[1].id']

        service.init({ desktopConfig: { agentAccountWarnings, agentAccounts: DEFAULT_AGENT_ACCOUNTS } })

        expect(warning).toHaveBeenCalledWith(`Some saved agent accounts were skipped:\n${agentAccountWarnings[0]}`)
        expect(service.get('desktop.agentAccounts')).toEqual(DEFAULT_AGENT_ACCOUNTS)
        warning.mockRestore()
    })

    it('restores the application-wide diff view from desktop config', () => {
        service.init({ desktopConfig: { diffViewType: 'unified' } })

        expect(service.get('desktop.diffViewType')).toBe('unified')
        expect(service.getDesktopValues().diffViewType).toBe('unified')
    })

    it('loads validated desktop agent accounts and rejects invalid collections', () => {
        const workAccount: AgentAccount = {
            id: '0f8fad5b-d9cb-469f-a165-70867728950e',
            agent: 'codex',
            kind: 'directory',
            name: 'Work',
            configDirectory: 'C:\\codex-work',
        }
        service.init({ desktopConfig: { agentAccounts: [...DEFAULT_AGENT_ACCOUNTS, workAccount] } })

        expect(service.get('desktop.agentAccounts')[2]).toEqual({ ...workAccount, configDirectory: 'C:/codex-work' })
        const duplicateId = { ...workAccount, name: 'Other', configDirectory: 'D:/codex-other' }
        expect(() => service.replaceDesktopConfig({ agentAccounts: [...DEFAULT_AGENT_ACCOUNTS, workAccount, duplicateId] }))
            .toThrow('Duplicate agent account ID')
    })

    it('applies persisted agent accounts to values and draft and drops selections of removed accounts', () => {
        const workAccount: AgentAccount = {
            id: '0f8fad5b-d9cb-469f-a165-70867728950e',
            agent: 'codex',
            kind: 'directory',
            name: 'Work',
            configDirectory: 'C:/codex-work',
        }
        const selection = {
            activeAgent: 'codex',
            permissionMode: 'ask-for-approval' as const,
            settingsByAgent: { codex: { model: '', thinkingLevel: 'none' as const, accountId: workAccount.id } },
        }
        service.init({ desktopConfig: { agentAccounts: [...DEFAULT_AGENT_ACCOUNTS, workAccount], agentSelection: selection } })
        service.loadDraft()
        service.setDraftValue('desktop.editorCommand', 'code "{{file}}"')

        service.replaceAgentAccounts([...DEFAULT_AGENT_ACCOUNTS, { ...workAccount, name: 'Renamed' }])

        expect(service.get('desktop.agentAccounts')[2]?.name).toBe('Renamed')
        expect(service.getDraft()?.['desktop.agentAccounts'][2]?.name).toBe('Renamed')
        expect(service.getDraft()?.['desktop.agentSelection'].settingsByAgent.codex?.accountId).toBe(workAccount.id)

        service.replaceAgentAccounts(DEFAULT_AGENT_ACCOUNTS)

        expect(service.get('desktop.agentSelection').settingsByAgent.codex).toEqual({ model: '', thinkingLevel: 'none' })
        expect(service.getDraft()?.['desktop.agentSelection'].settingsByAgent.codex).toEqual({ model: '', thinkingLevel: 'none' })
        expect(service.getDraft()?.['desktop.editorCommand']).toBe('code "{{file}}"')
        expect(service.hasDraftChangesForSource('desktop')).toBe(true)
    })

    it('clears only desktop values and marks them unavailable', () => {
        service.init({ desktopConfig: { agentSelection: agentSelection('claude') } })
        service.loadProjectConfig({ actionsFolder: 'ops', workingFolder: 'docs' })
        service.loadDraft()
        service.clearDesktopConfig()

        expect(service.hasDesktopConfig()).toBe(false)
        expect(service.get('desktop.agentSelection').activeAgent).toBe('codex')
        expect(service.getDraft()?.['desktop.agentSelection'].activeAgent).toBe('codex')
        expect(service.getProjectConfig()).toMatchObject({ actionsFolder: 'ops', workingFolder: 'docs' })
    })

    it('defaults the actions folder when project config omits it', () => {
        service.init()
        service.loadProjectConfig(null)

        expect(service.getProjectConfig().actionsFolder).toBe('actions')
    })

    it('defaults push mode to manual and preserves explicit values', () => {
        service.init()
        service.loadProjectConfig(null)

        expect(service.getProjectConfig().pushMode).toBe('manual')

        service.loadProjectConfig({ workingFolder: 'docs' })

        expect(service.getProjectConfig().pushMode).toBe('manual')

        service.loadProjectConfig({ pushMode: 'auto' })

        expect(service.getProjectConfig().pushMode).toBe('auto')

        service.loadProjectConfig({ pushMode: 'manual' })

        expect(service.getProjectConfig().pushMode).toBe('manual')
    })

    it('defaults new projects to underscore and identifies existing configs without the key as legacy hyphen projects', () => {
        service.init()
        service.loadProjectConfig(null)

        expect(service.getProjectConfig().cardSeparator).toBe('_')

        service.loadProjectConfig({ workingFolder: 'design' })

        expect(service.getProjectConfig().cardSeparator).toBe('-')
    })

    it('loads a configured card separator and rejects unsupported values', () => {
        service.init()
        service.loadProjectConfig({ cardSeparator: '-' })

        expect(service.getProjectConfig().cardSeparator).toBe('-')
        expect(() => service.loadProjectConfig({ cardSeparator: '.' as never })).toThrow('Invalid config value')
    })

    it('loads the configured project folder', () => {
        service.init()
        service.loadProjectConfig({ backgroundShade: 'blue', projectFolder: 'projects/demo' })

        expect(service.getProjectConfig().projectFolder).toBe('projects/demo')
    })

    it('rejects folder paths that escape the project folder', () => {
        service.init()

        expect(() => service.loadProjectConfig({ backgroundShade: 'blue', projectFolder: '../outside' })).toThrow('must stay inside the project folder')
        expect(() => service.loadProjectConfig({ backgroundShade: 'blue', workingFolder: '../outside' })).toThrow('must stay inside the project folder')
        expect(() => service.loadProjectConfig({ archivedFolder: '/outside' })).toThrow('must be repository-relative')
        expect(() => service.loadProjectConfig({ releasesFolder: '' })).toThrow('Missing config field')
    })

    it('normalizes and resolves configured project subfolders', () => {
        service.init()
        service.loadProjectConfig({
            actionsFolder: 'automation',
            archivedFolder: 'records\\archived',
            diagramsFolder: 'visuals',
            projectFolder: 'projects/demo',
            releasesFolder: 'records//releases',
            workingFolder: 'active',
        })

        expect(resolveProjectConfigPaths(service.getProjectConfig())).toMatchObject({
            actionsFolder: 'projects/demo/automation',
            archivedFolder: 'projects/demo/records/archived',
            diagramsFolder: 'projects/demo/visuals',
            releasesFolder: 'projects/demo/records/releases',
            workingFolder: 'projects/demo/active',
        })
    })

    it('rejects conflicting project subfolder paths', () => {
        service.init()

        expect(() => service.loadProjectConfig({ archivedFolder: 'records', releasesFolder: 'RECORDS' })).toThrow('must not overlap')
        expect(() => service.loadProjectConfig({ archivedFolder: 'records/archived', releasesFolder: 'records' })).toThrow('must not overlap')
        expect(() => service.loadProjectConfig({ diagramsFolder: 'records', releasesFolder: 'records/releases' })).toThrow('must not overlap')
    })

    it('loads and validates diagram output config', () => {
        service.init()
        service.loadProjectConfig({
            diagramFooter: 'Render requested view. Save SVG to {{diagram-file}}.',
            diagramsFolder: 'generated/diagrams',
        })

        expect(service.getProjectConfig()).toMatchObject({
            diagramFooter: 'Render requested view. Save SVG to {{diagram-file}}.',
            diagramsFolder: 'generated/diagrams',
        })
        expect(() => service.loadProjectConfig({ diagramFooter: '' })).toThrow('project.diagramFooter')
        expect(() => service.loadProjectConfig({ diagramFooter: 'Render SVG.' })).toThrow('requires {{diagram-file}} placeholder')
        expect(() => service.loadProjectConfig({ diagramsFolder: '../outside' })).toThrow('must stay inside the project folder')
    })

    it('rejects invalid project config values', () => {
        service.init()

        expect(() => service.loadProjectConfig({ backgroundShade: 'blue', pushMode: 'sometimes' as never })).toThrow('Invalid config value')
        expect(() => service.loadProjectConfig({ backgroundShade: 'blue', states: [{ alwaysVisible: true, state: 'new' }, { alwaysVisible: false, state: 'new' }] })).toThrow('duplicate states')
    })

    it('uses the default background shade when stored project config omits it', () => {
        service.init()

        service.loadProjectConfig({ workingFolder: 'docs' })

        expect(service.getProjectConfig().backgroundShade).toBe('neutral')
    })

    it('loads and validates project-owned pinned conversation identities', () => {
        service.init()
        const pinnedConversations = [
            { cardInternalId: 'card-1', contextKind: 'card' as const, conversationId: 'conversation-1' },
            { activityPath: 'design/releases/v1/project.json', contextKind: 'project' as const, conversationId: 'conversation-2' },
        ]
        service.loadProjectConfig({ pinnedConversations })

        expect(service.getProjectConfig().pinnedConversations).toEqual(pinnedConversations)
        expect(() => service.loadProjectConfig({ pinnedConversations: [pinnedConversations[0], pinnedConversations[0]] }))
            .toThrow('contains duplicate conversation identities')
        expect(() => service.loadProjectConfig({ pinnedConversations: [{ contextKind: 'project', conversationId: '' }] }))
            .toThrow('requires conversationId')
        expect(() => service.loadProjectConfig({ pinnedConversations: [{ activityPath: '', contextKind: 'project', conversationId: 'conversation-2' }] }))
            .toThrow('contains invalid activityPath')
        expect(() => service.loadProjectConfig({ pinnedConversations: [{ activityPath: '../project.json', contextKind: 'project', conversationId: 'conversation-2' }] }))
            .toThrow('requires a repository-relative activityPath')
    })

    it('defaults a missing pinned conversation identity list to empty', () => {
        service.init()
        service.loadProjectConfig({ workingFolder: 'docs' })

        expect(service.getProjectConfig().pinnedConversations).toEqual([])
    })

    it('retains reloaded pin identities when an open settings draft is saved', () => {
        service.init()
        const firstLocator = { contextKind: 'project' as const, conversationId: 'conversation-1' }
        const secondLocator = { contextKind: 'diagram' as const, conversationId: 'conversation-2' }
        service.loadProjectConfig({ pinnedConversations: [firstLocator] })
        service.loadDraft()

        service.loadProjectConfig({ pinnedConversations: [secondLocator] })
        service.saveDraft()

        expect(service.getProjectConfig().pinnedConversations).toEqual([secondLocator])
    })

    it('serializes pin and settings saves using latest canonical config', async () => {
        service.init()
        service.loadProjectConfig({ pinnedConversations: [], pushMode: 'auto' })
        let releaseFirstSave: () => void = () => undefined
        const firstSavePending = new Promise<void>((resolve) => {
            releaseFirstSave = resolve
        })
        const persistedConfigs = [] as ReturnType<ConfigService['getProjectConfig']>[]
        service.connectProjectConfigPersistence({
            saveProjectConfig: vi.fn(async (config) => {
                persistedConfigs.push(config)
                if (persistedConfigs.length === 1) await firstSavePending
            }),
            saveProjectFolderGitInclusion: vi.fn(),
        })
        const locator = { contextKind: 'project' as const, conversationId: 'conversation-1' }
        const pinSave = service.setConversationPinned(locator, true)
        await vi.waitFor(() => expect(persistedConfigs).toHaveLength(1))
        service.loadDraft()
        service.setDraftValue('project.pushMode', 'manual')
        service.saveDraft()
        const settingsSave = service.saveProjectConfig()

        releaseFirstSave()
        await Promise.all([pinSave, settingsSave])

        expect(persistedConfigs[1]).toMatchObject({ pinnedConversations: [locator], pushMode: 'manual' })
    })

    it('rejects unsupported project background shades', () => {
        service.init()

        expect(() => service.loadProjectConfig({ backgroundShade: 'cyan' as never })).toThrow('Invalid config value')
    })

    it('loads project states in their configured order', () => {
        service.init()
        const states = [
            { alwaysVisible: true, color: '#123456', defaultActionId: 'refine', state: 'backlog' },
            { alwaysVisible: false, state: 'shipped' },
        ]

        service.loadProjectConfig({ backgroundShade: 'purple', states })

        expect(service.getProjectConfig().states).toEqual([
            states[0],
            { ...states[1], color: defaultColumnAccent(1) },
        ])
    })

    it('omits absent default action ids from project states', () => {
        service.init()
        service.loadProjectConfig({ states: [{ alwaysVisible: true, state: 'backlog' }] })

        expect(service.getProjectConfig().states[0]).not.toHaveProperty('defaultActionId')
    })

    it.each([null, '', 7])('rejects invalid project state default action id %j', (defaultActionId) => {
        service.init()
        const states = [{ alwaysVisible: true, defaultActionId, state: 'backlog' }]

        expect(() => service.loadProjectConfig({ states } as never)).toThrow('project.states[0].defaultActionId')
    })

    it('keeps active values unchanged when a draft is discarded', () => {
        service.init()
        service.loadProjectConfig(null)
        service.loadDraft()
        service.setDraftValue('project.pushMode', 'auto')
        service.discardDraft()

        expect(service.getProjectConfig().pushMode).toBe('manual')
    })

    it('applies validated draft values on save', () => {
        service.init()
        service.loadProjectConfig(null)
        service.loadDraft()
        service.setDraftValue('project.pushMode', 'auto')
        service.saveDraft()

        expect(service.getProjectConfig().pushMode).toBe('auto')
    })

    it('detects draft changes by config source', () => {
        service.init()
        service.loadProjectConfig(null)
        service.loadDraft()

        expect(service.hasDraftChangesForSource('desktop')).toBe(false)
        expect(service.hasDraftChangesForSource('project')).toBe(false)

        service.setDraftValue('desktop.editorCommand', 'notepad "{{file}}"')

        expect(service.hasDraftChangesForSource('desktop')).toBe(true)
        expect(service.hasDraftChangesForSource('project')).toBe(false)

        service.setDraftValue('project.pushMode', 'auto')

        expect(service.hasDraftChangesForSource('project')).toBe(true)
    })

    it('shows desktop entries and loads desktop values when desktop config is available', () => {
        service.init()
        expect(service.getEntries().some((entry) => entry.source === 'desktop')).toBe(true)

        service.init({
            desktopConfig: {
                agentSelection: agentSelection('claude', '', 'high'),
                agentProfiles: BUILTIN_AGENT_PROFILES,
                editorCommand: 'notepad "{{file}}"',
                mergeConflictResolverCommand: 'merge-tool "{{file}}"',
            },
        })

        expect(service.getEntries().some((entry) => entry.source === 'desktop')).toBe(true)
        expect(service.get('desktop.agentSelection').activeAgent).toBe('claude')
        expect(service.get('desktop.editorCommand')).toBe('notepad "{{file}}"')
        expect(service.get('desktop.mergeConflictResolverCommand')).toBe('merge-tool "{{file}}"')
        expect(service.get('desktop.agentSelection').settingsByAgent.claude.thinkingLevel).toBe('high')
    })

    it('normalizes legacy profiles when remote desktop config replaces renderer config', () => {
        service.init()

        service.replaceDesktopConfig({agentProfiles: [{ command: ['remote-agent'], models: ['remote-model'], name: 'remote' }] as never})

        expect(service.get('desktop.agentProfiles')).toEqual([{
            command: ['remote-agent'],
            defaultThinkingLevel: 'none',
            models: ['remote-model'],
            name: 'remote',
        }])
    })

    it('defaults branch cleanup and auto commit delay when the project config file omits them', () => {
        service.init()
        service.loadProjectConfig({ workingFolder: 'docs' })

        expect(service.get('project.deleteBranchAfterIntegration')).toBe(false)
        expect(service.get('project.deleteBranchesAfterRelease')).toBe(false)
        expect(service.get('project.autoCommitDelayMs')).toBe(30000)
    })

    it('persists one project preference through the project config boundary and into an open draft', async () => {
        const saveProjectConfig = vi.fn(async () => undefined)
        service.init()
        service.connectProjectConfigPersistence({ saveProjectConfig, saveProjectFolderGitInclusion: vi.fn() })
        service.loadProjectConfig(null)
        service.loadDraft()

        await service.setProjectPreference('project.deleteBranchesAfterRelease', true)

        expect(saveProjectConfig).toHaveBeenCalledWith(expect.objectContaining({ deleteBranchesAfterRelease: true }))
        expect(service.get('project.deleteBranchesAfterRelease')).toBe(true)
        expect(service.getDraft()?.['project.deleteBranchesAfterRelease']).toBe(true)
    })

    it('includes the project folder in Git when the project config file omits the field', () => {
        service.init()
        service.loadProjectConfig({ workingFolder: 'docs' })

        expect(service.get('project.includeProjectFolderInGit')).toBe(true)
    })

    it('rejects keeping the repository root out of Git', () => {
        service.init()

        expect(() => service.loadProjectConfig({ includeProjectFolderInGit: false, projectFolder: '' }))
            .toThrow('The project folder cannot be kept out of Git when it is the repository root')
    })

    it('publishes the project folder Git inclusion only after the host saved it', async () => {
        const saveProjectFolderGitInclusion = vi.fn(async () => undefined)
        service.init()
        service.connectProjectConfigPersistence({ saveProjectConfig: vi.fn(), saveProjectFolderGitInclusion })
        service.loadProjectConfig(null)
        service.loadDraft()

        await service.setProjectFolderGitInclusion('design', false, true)

        expect(saveProjectFolderGitInclusion).toHaveBeenCalledWith(
            expect.objectContaining({ includeProjectFolderInGit: false, projectFolder: 'design' }),
            true,
        )
        expect(service.get('project.includeProjectFolderInGit')).toBe(false)
        expect(service.getDraft()?.['project.includeProjectFolderInGit']).toBe(false)
    })

    it('keeps the last persisted Git inclusion when the host operation fails', async () => {
        const saveProjectFolderGitInclusion = vi.fn(async () => { throw new Error('git rm failed') })
        service.init()
        service.connectProjectConfigPersistence({ saveProjectConfig: vi.fn(), saveProjectFolderGitInclusion })
        service.loadProjectConfig(null)

        await expect(service.setProjectFolderGitInclusion('design', false, false)).rejects.toThrow('git rm failed')

        expect(service.get('project.includeProjectFolderInGit')).toBe(true)
    })

    it('persists last confirmed version and restores it from project config', async () => {
        const saveProjectConfig = vi.fn(async () => undefined)
        service.init()
        service.connectProjectConfigPersistence({ saveProjectConfig, saveProjectFolderGitInclusion: vi.fn() })
        service.loadProjectConfig(null)

        await service.setProjectPreference('project.lastVersion', 'candidate 1')
        expect(saveProjectConfig).toHaveBeenCalledWith(expect.objectContaining({ lastVersion: 'candidate 1' }))
        service.loadProjectConfig({ lastVersion: 'candidate 1' })
        expect(service.get('project.lastVersion')).toBe('candidate 1')
    })

    it('ignores a project preference write while no project is open', async () => {
        const saveProjectConfig = vi.fn(async () => undefined)
        service.init()
        service.connectProjectConfigPersistence({ saveProjectConfig, saveProjectFolderGitInclusion: vi.fn() })

        await service.setProjectPreference('project.deleteBranchAfterIntegration', true)

        expect(saveProjectConfig).not.toHaveBeenCalled()
        expect(service.get('project.deleteBranchAfterIntegration')).toBe(false)
    })

    it('returns the current desktop values from getDesktopValues', () => {
        service.init({
            desktopConfig: {
                agentSelection: agentSelection('claude', '', 'high'),
                agentProfiles: BUILTIN_AGENT_PROFILES,
                editorCommand: 'notepad "{{file}}"',
                mergeConflictResolverCommand: 'merge-tool "{{file}}"',
            },
        })

        expect(service.getDesktopValues()).toEqual({
            agentSelection: agentSelection('claude', '', 'high'),
            agentAccounts: DEFAULT_AGENT_ACCOUNTS,
            agentProfiles: BUILTIN_AGENT_PROFILES,
            agentTaskTrackingEnabled: false,
            codexSearchEnabled: true,
            diffViewType: 'split',
            editorCommand: 'notepad "{{file}}"',
            mergeConflictResolverCommand: 'merge-tool "{{file}}"',
            remoteControlPort: 20877,
        })
    })

    it('requires editor command to contain file placeholder', () => {
        service.init()
        service.loadDraft()

        expect(() => service.setDraftValue('desktop.editorCommand', 'notepad')).toThrow('requires {{file}} placeholder')
    })

    it('allows an empty merge resolver command and requires file placeholder when configured', () => {
        service.init()
        service.loadDraft()

        expect(() => service.setDraftValue('desktop.mergeConflictResolverCommand', '')).not.toThrow()
        expect(() => service.setDraftValue('desktop.mergeConflictResolverCommand', 'merge-tool')).toThrow('requires {{file}} placeholder')
        expect(() => service.setDraftValue('desktop.mergeConflictResolverCommand', 'merge-tool "{{file}}"')).not.toThrow()
    })

    it('requires slider number entries to define min and max', () => {
        const sliderEntries = CONFIG_ENTRIES.filter((entry) => entry.type === 'number' && entry.input === 'slider')

        expect(sliderEntries.length).toBeGreaterThan(0)
        expect(sliderEntries.every((entry) => entry.min !== undefined && entry.max !== undefined)).toBe(true)
    })
})
