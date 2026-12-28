import {
    defaultColumnAccent,
    type CardTypeConfig,
    type PinnedConversationLocator,
    type ProjectConfig,
    type StateConfig,
} from '../../data/data_types'
import { LEGACY_CARD_SEPARATOR } from '../../data/card_identifiers'
import { migrateAgentProfiles, validateAgentProfiles, type AgentProfile } from '../../data/agent_profiles'
import { validateAgentSelectionState, type AgentSelectionState } from '../../data/agent_selection'
import { validateAgentAccounts, type AgentAccount } from '../../data/agent_accounts'
import {
    CONFIG_ENTRIES,
    createDefaultValues,
    DESKTOP_KEYS,
    PROJECT_KEYS,
    requireConfigEntry,
    type ConfigEntry,
    type ConfigKey,
    type ConfigSource,
    type ConfigValue,
    type ConfigValueTypes,
    type ConfigValues,
    type DesktopConfigValues,
} from './config_entries'
import { register } from '../service_injector'
import { dialogService } from '../dialog_service'

export {
    CONFIG_ENTRIES,
    CONFIG_SECTIONS,
    type ConfigEntry,
    type ConfigKey,
    type ConfigOption,
    type ConfigSource,
    type ConfigValue,
    type ConfigValueTypes,
    type ConfigValues,
    type ConfigValueType,
    type DesktopConfigValues,
    type DiffViewType,
} from './config_entries'

interface ConfigServiceInitDependencies {
    desktopConfig?: Partial<DesktopConfigValues> | null
}

interface ProjectConfigPersistence {
    saveProjectConfig(config: ProjectConfig): Promise<void>
    saveProjectFolderGitInclusion(config: ProjectConfig, removeTrackedFiles: boolean): Promise<void>
}

interface DeferredSave {
    promise: Promise<void>
    release(): void
}

function createDeferredSave(): DeferredSave {
    let release: () => void = () => undefined
    const promise = new Promise<void>((resolve) => {
        release = resolve
    })

    return { promise, release }
}

type ProjectConfigKey = Extract<ConfigKey, `project.${string}`>

function requireString(value: unknown, fieldName: string) {
    if (typeof value !== 'string' || value.length === 0) throw new Error(`Missing config field: ${fieldName}`)

    return value
}

function requireNumber(value: unknown, fieldName: string) {
    if (typeof value !== 'number' || Number.isNaN(value)) throw new Error(`Missing config field: ${fieldName}`)

    return value
}

function requireBoolean(value: unknown, fieldName: string) {
    if (typeof value !== 'boolean') throw new Error(`Missing config field: ${fieldName}`)

    return value
}

function normalizeConfigPath(value: string, fieldName: string, allowEmpty = false) {
    const normalized = value.replace(/\\/gu, '/').replace(/\/+/gu, '/').replace(/^\/+|\/+$/gu, '')
    if (!allowEmpty && normalized.length === 0) throw new Error(`Missing config field: ${fieldName}`)
    if (/^[a-zA-Z]:/u.test(value) || value.startsWith('/') || value.startsWith('\\')) {
        throw new Error(`Config path ${fieldName} must be repository-relative`)
    }
    if (normalized.split('/').some((segment) => segment === '.' || segment === '..')) {
        throw new Error(`Config path ${fieldName} must stay inside the project folder`)
    }

    return normalized
}

const PROJECT_SUBFOLDER_KEYS = [
    'project.workingFolder',
    'project.actionsFolder',
    'project.releasesFolder',
    'project.archivedFolder',
    'project.diagramsFolder',
] as const

function validateProjectFolderPaths(values: ConfigValues) {
    const configuredPaths: Array<{ key: ConfigKey; path: string }> = []

    for (const key of PROJECT_SUBFOLDER_KEYS) {
        const path = values[key].toLowerCase()
        const conflict = configuredPaths.find(({ path: configuredPath }) => (
            path === configuredPath
            || path.startsWith(`${configuredPath}/`)
            || configuredPath.startsWith(`${path}/`)
        ))
        if (conflict) throw new Error(`Config folders ${conflict.key} and ${key} must not overlap`)

        configuredPaths.push({ key, path })
    }
}

/** Rejects keeping the repository root out of Git; only a separate project folder can stay local. */
function validateProjectFolderGitInclusion(values: ConfigValues) {
    if (!values['project.includeProjectFolderInGit'] && values['project.projectFolder'].length === 0) {
        throw new Error('The project folder cannot be kept out of Git when it is the repository root')
    }
}

function validateCardTypes(value: unknown): CardTypeConfig[] {
    if (!Array.isArray(value) || value.length === 0) throw new Error('Missing config field: project.cardTypes')

    return value.map((cardType, index) => {
        const item = cardType as Partial<CardTypeConfig>

        return {
            color: requireString(item.color, `project.cardTypes[${index}].color`),
            idPrefix: requireString(item.idPrefix, `project.cardTypes[${index}].idPrefix`),
            label: requireString(item.label, `project.cardTypes[${index}].label`),
            type: requireString(item.type, `project.cardTypes[${index}].type`) as CardTypeConfig['type'],
        }
    })
}

function validateStates(value: unknown): StateConfig[] {
    if (!Array.isArray(value) || value.length === 0) throw new Error('Missing config field: project.states')

    const states = value.map((stateConfig, index) => {
        const item = stateConfig as Partial<StateConfig>
        const color = item.color === undefined || item.color === null || item.color === ''
            ? defaultColumnAccent(index)
            : requireString(item.color, `project.states[${index}].color`)

        return {
            alwaysVisible: requireBoolean(item.alwaysVisible, `project.states[${index}].alwaysVisible`),
            color,
            ...(item.defaultActionId === undefined
                ? {}
                : { defaultActionId: requireString(item.defaultActionId, `project.states[${index}].defaultActionId`) }),
            state: requireString(item.state, `project.states[${index}].state`),
        }
    })
    const uniqueStates = new Set(states.map(({ state }) => state))
    if (uniqueStates.size !== states.length) throw new Error('Config field project.states contains duplicate states')

    return states
}

const ACTION_CONTEXT_KINDS = new Set(['card', 'diagram', 'file', 'folder', 'merge-conflict', 'project'])

function validatePinnedConversations(value: unknown): PinnedConversationLocator[] {
    if (!Array.isArray(value)) throw new Error('Missing config field: project.pinnedConversations')
    const locators = value.map((candidate) => {
        if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
            throw new Error('Config field project.pinnedConversations must contain objects')
        }
        const { activityPath, cardInternalId, contextKind, conversationId } = candidate as Partial<PinnedConversationLocator>
        if (typeof conversationId !== 'string' || conversationId.length === 0) {
            throw new Error('Config field project.pinnedConversations requires conversationId')
        }
        if (typeof contextKind !== 'string' || !ACTION_CONTEXT_KINDS.has(contextKind)) {
            throw new Error('Config field project.pinnedConversations contains invalid contextKind')
        }
        if (cardInternalId !== undefined && (typeof cardInternalId !== 'string' || cardInternalId.length === 0)) {
            throw new Error('Config field project.pinnedConversations contains invalid cardInternalId')
        }
        if (contextKind === 'card' && !cardInternalId) {
            throw new Error('Config field project.pinnedConversations requires cardInternalId for card context')
        }
        if (activityPath !== undefined && (typeof activityPath !== 'string' || activityPath.length === 0)) {
            throw new Error('Config field project.pinnedConversations contains invalid activityPath')
        }
        if (activityPath) {
            const pathSegments = activityPath.replace(/\\/gu, '/').split('/')
            if (activityPath.startsWith('/') || /^[A-Za-z]:/u.test(activityPath) || pathSegments.includes('..')) {
                throw new Error('Config field project.pinnedConversations requires a repository-relative activityPath')
            }
        }

        return {
            ...(activityPath ? { activityPath } : {}),
            ...(cardInternalId ? { cardInternalId } : {}),
            contextKind,
            conversationId,
        } as PinnedConversationLocator
    })
    const conversationIds = locators.map(({ conversationId }) => conversationId)
    if (new Set(conversationIds).size !== locators.length) {
        throw new Error('Config field project.pinnedConversations contains duplicate conversation identities')
    }

    return locators
}

function validateDesktopAgentProfiles(value: unknown): AgentProfile[] {
    return validateAgentProfiles(migrateAgentProfiles(value))
}

function validateOption(value: string, entry: ConfigEntry) {
    if (!entry.options) return value
    if (!entry.options.some((option) => option.value === value)) throw new Error(`Invalid config value for ${entry.key}: ${value}`)

    return value
}

function validateValue<K extends ConfigKey>(key: K, value: unknown): ConfigValueTypes[K] {
    const entry = requireConfigEntry(key)

    if (entry.type === 'boolean') return requireBoolean(value, entry.key) as ConfigValueTypes[K]
    if (entry.type === 'number') {
        const numberValue = requireNumber(value, entry.key)
        if (entry.integer && !Number.isInteger(numberValue)) throw new Error(`Config value ${entry.key} must be an integer`)
        if (entry.min !== undefined && numberValue < entry.min) throw new Error(`Config value ${entry.key} is below ${entry.min}`)
        if (entry.max !== undefined && numberValue > entry.max) throw new Error(`Config value ${entry.key} is above ${entry.max}`)

        return numberValue as ConfigValueTypes[K]
    }
    if (entry.type === 'json' && key === 'project.cardTypes') return validateCardTypes(value) as ConfigValueTypes[K]
    if (entry.type === 'json' && key === 'project.states') return validateStates(value) as ConfigValueTypes[K]
    if (entry.type === 'json' && key === 'project.pinnedConversations') {
        return validatePinnedConversations(value) as ConfigValueTypes[K]
    }
    if (entry.type === 'json' && key === 'desktop.agentProfiles') return validateDesktopAgentProfiles(value) as ConfigValueTypes[K]
    if (entry.type === 'json' && key === 'desktop.agentAccounts') return validateAgentAccounts(value, entry.key) as ConfigValueTypes[K]
    if (entry.type === 'json' && key === 'desktop.agentSelection') {
        return validateAgentSelectionState(value, entry.key) as ConfigValueTypes[K]
    }
    if (key === 'project.lastVersion') {
        if (typeof value !== 'string') throw new Error(`Invalid config field: ${key}`)

        return value as ConfigValueTypes[K]
    }
    if (key === 'project.projectFolder') {
        if (typeof value !== 'string') throw new Error(`Missing config field: ${entry.key}`)

        return normalizeConfigPath(value, entry.key, true) as ConfigValueTypes[K]
    }
    if (
        key === 'project.workingFolder'
        || key === 'project.actionsFolder'
        || key === 'project.releasesFolder'
        || key === 'project.archivedFolder'
        || key === 'project.diagramsFolder'
    ) {
        return normalizeConfigPath(requireString(value, entry.key), entry.key) as ConfigValueTypes[K]
    }
    if (key === 'project.diagramFooter') {
        const diagramFooter = requireString(value, entry.key)
        if (!diagramFooter.includes('{{diagram-file}}')) {
            throw new Error('Config field project.diagramFooter requires {{diagram-file}} placeholder')
        }

        return diagramFooter as ConfigValueTypes[K]
    }
    if (key === 'desktop.editorCommand') {
        const editorCommand = requireString(value, entry.key)
        if (!editorCommand.includes('{{file}}')) throw new Error('Config field desktop.editorCommand requires {{file}} placeholder')

        return editorCommand as ConfigValueTypes[K]
    }
    if (key === 'desktop.mergeConflictResolverCommand') {
        if (typeof value !== 'string') throw new Error(`Missing config field: ${entry.key}`)
        if (value.length > 0 && !value.includes('{{file}}')) {
            throw new Error('Config field desktop.mergeConflictResolverCommand requires {{file}} placeholder when configured')
        }

        return value as ConfigValueTypes[K]
    }

    return validateOption(requireString(value, entry.key), entry) as ConfigValueTypes[K]
}

function mergeValue<K extends ConfigKey>(values: ConfigValues, key: K, value: unknown): ConfigValues {
    return { ...values, [key]: validateValue(key, value) }
}

function readProjectConfig(values: ConfigValues): ProjectConfig {
    return {
        lastVersion: values['project.lastVersion'],
        actionsFolder: values['project.actionsFolder'],
        archivedFolder: values['project.archivedFolder'],
        autoCommitDelayMs: values['project.autoCommitDelayMs'],
        backgroundShade: values['project.backgroundShade'],
        cardSeparator: values['project.cardSeparator'],
        cardTypes: values['project.cardTypes'],
        deleteBranchAfterIntegration: values['project.deleteBranchAfterIntegration'],
        deleteBranchesAfterRelease: values['project.deleteBranchesAfterRelease'],
        diagramFooter: values['project.diagramFooter'],
        diagramsFolder: values['project.diagramsFolder'],
        includeProjectFolderInGit: values['project.includeProjectFolderInGit'],
        pinnedConversations: values['project.pinnedConversations'],
        projectFolder: values['project.projectFolder'],
        pushMode: values['project.pushMode'],
        releasesFolder: values['project.releasesFolder'],
        states: values['project.states'],
        workingFolder: values['project.workingFolder'],
    }
}

function readDesktopConfig(values: ConfigValues): DesktopConfigValues {
    return {
        agentSelection: values['desktop.agentSelection'],
        agentAccounts: values['desktop.agentAccounts'],
        agentProfiles: values['desktop.agentProfiles'],
        agentTaskTrackingEnabled: values['desktop.agentTaskTrackingEnabled'],
        codexSearchEnabled: values['desktop.codexSearchEnabled'],
        diffViewType: values['desktop.diffViewType'],
        editorCommand: values['desktop.editorCommand'],
        mergeConflictResolverCommand: values['desktop.mergeConflictResolverCommand'],
        remoteControlPort: values['desktop.remoteControlPort'],
    }
}

function isConfigValueEqual(first: ConfigValue, second: ConfigValue) {
    if (Object.is(first, second)) return true

    return JSON.stringify(first) === JSON.stringify(second)
}

/** Drops remembered account selections that no longer exist; a missing account ID resolves to the initial account. */
function withoutRemovedAccountSelections(selection: AgentSelectionState, accounts: AgentAccount[]): AgentSelectionState {
    const settingsByAgent = Object.fromEntries(Object.entries(selection.settingsByAgent).map(([agent, settings]) => {
        const { accountId, ...remainingSettings } = settings
        if (accountId === undefined || accounts.some(({ id }) => id === accountId)) return [agent, settings]

        return [agent, remainingSettings]
    }))

    return { ...selection, settingsByAgent }
}

function replaceAccountValues(values: ConfigValues, accounts: AgentAccount[]) {
    const selection = withoutRemovedAccountSelections(values['desktop.agentSelection'], accounts)
    const nextValues = mergeValue(values, 'desktop.agentAccounts', accounts)

    return mergeValue(nextValues, 'desktop.agentSelection', selection)
}

/** The desktop skips invalid saved accounts while loading; the user learns which ones instead of losing them silently. */
function reportAgentAccountWarnings(desktopConfig: Partial<DesktopConfigValues> | null | undefined) {
    const warnings = desktopConfig?.agentAccountWarnings ?? []
    if (warnings.length === 0) return
    dialogService.warning(`Some saved agent accounts were skipped:\n${warnings.join('\n')}`)
}

function replaceDesktopValues(values: ConfigValues, desktopConfig: Partial<DesktopConfigValues> | null) {
    const defaults = createDefaultValues()
    let nextValues = values
    for (const key of DESKTOP_KEYS) nextValues = { ...nextValues, [key]: defaults[key] }

    if (!desktopConfig) return nextValues
    if (desktopConfig.agentSelection !== undefined) {
        nextValues = mergeValue(nextValues, 'desktop.agentSelection', desktopConfig.agentSelection)
    }
    if (desktopConfig.agentAccounts !== undefined) nextValues = mergeValue(nextValues, 'desktop.agentAccounts', desktopConfig.agentAccounts)
    if (desktopConfig.agentProfiles !== undefined) nextValues = mergeValue(nextValues, 'desktop.agentProfiles', desktopConfig.agentProfiles)
    if (desktopConfig.agentTaskTrackingEnabled !== undefined) {
        nextValues = mergeValue(nextValues, 'desktop.agentTaskTrackingEnabled', desktopConfig.agentTaskTrackingEnabled)
    }
    if (desktopConfig.codexSearchEnabled !== undefined) {
        nextValues = mergeValue(nextValues, 'desktop.codexSearchEnabled', desktopConfig.codexSearchEnabled)
    }
    if (desktopConfig.diffViewType !== undefined) nextValues = mergeValue(nextValues, 'desktop.diffViewType', desktopConfig.diffViewType)
    if (desktopConfig.editorCommand !== undefined) nextValues = mergeValue(nextValues, 'desktop.editorCommand', desktopConfig.editorCommand)
    if (desktopConfig.mergeConflictResolverCommand !== undefined) {
        nextValues = mergeValue(nextValues, 'desktop.mergeConflictResolverCommand', desktopConfig.mergeConflictResolverCommand)
    }

    return nextValues
}

export class ConfigService extends EventTarget {
    private desktopAvailable: boolean
    private draftValues: ConfigValues | null
    private initialized: boolean
    private projectConfigPersistence: ProjectConfigPersistence | null = null
    private projectConfigSaveTail: Promise<void> = Promise.resolve()
    private projectLoaded: boolean
    private values: ConfigValues

    constructor() {
        super()
        this.desktopAvailable = false
        this.draftValues = null
        this.initialized = false
        this.projectLoaded = false
        this.values = createDefaultValues()
        register('configService', this)
    }

    init(dependencies: ConfigServiceInitDependencies = {}) {
        let nextValues = createDefaultValues()
        const { desktopConfig } = dependencies
        this.desktopAvailable = !!desktopConfig
        this.projectConfigPersistence = null
        this.projectConfigSaveTail = Promise.resolve()
        this.projectLoaded = false
        this.draftValues = null

        nextValues = replaceDesktopValues(nextValues, desktopConfig ?? null)

        this.initialized = true
        this.values = nextValues
        this.dispatchChanged()
        reportAgentAccountWarnings(desktopConfig)
    }

    getEntries(): ConfigEntry[] {
        this.requireInitialized()

        return CONFIG_ENTRIES.filter((entry) => {
            if (entry.source === 'desktop') return true
            if (entry.source === 'project') return this.projectLoaded

            return true
        })
    }

    get<K extends ConfigKey>(key: K): ConfigValueTypes[K] {
        this.requireInitialized()

        return this.values[key]
    }

    set<K extends ConfigKey>(key: K, value: ConfigValueTypes[K]) {
        this.requireInitialized()
        this.values = mergeValue(this.values, key, value)
        this.dispatchChanged()
    }

    connectProjectConfigPersistence(projectConfigPersistence: ProjectConfigPersistence) {
        this.projectConfigPersistence = projectConfigPersistence
    }

    async drainProjectConfigSaves() {
        await this.projectConfigSaveTail
    }

    /** Serializes current canonical project config through its active storage boundary. */
    async saveProjectConfig() {
        return this.withProjectConfigSave(async () => {
            await this.requireProjectConfigPersistence().saveProjectConfig(this.getProjectConfig())
        })
    }

    /** Persists one pin mutation against latest canonical config before publishing it. */
    async setConversationPinned(locator: PinnedConversationLocator, pinned: boolean) {
        return this.withProjectConfigSave(async () => {
            const current = this.getProjectConfig().pinnedConversations
            const pinnedConversations = pinned
                ? [...current.filter(({ conversationId }) => conversationId !== locator.conversationId), locator]
                : current.filter(({ conversationId }) => conversationId !== locator.conversationId)
            const validated = validatePinnedConversations(pinnedConversations)
            const nextValues = mergeValue(this.values, 'project.pinnedConversations', validated)
            await this.requireProjectConfigPersistence().saveProjectConfig(readProjectConfig(nextValues))
            this.values = mergeValue(this.values, 'project.pinnedConversations', validated)
            if (this.draftValues) {
                this.draftValues = mergeValue(this.draftValues, 'project.pinnedConversations', validated)
            }
            this.dispatchChanged()

            return validated
        })
    }

    /** Persists one project preference set outside the config dialog, ignored while no project is open. */
    async setProjectPreference<K extends ProjectConfigKey>(key: K, value: ConfigValueTypes[K]) {
        this.requireInitialized()
        if (!this.projectLoaded) return

        return this.withProjectConfigSave(async () => {
            const validated = validateValue(key, value)
            const nextValues = mergeValue(this.values, key, validated)
            await this.requireProjectConfigPersistence().saveProjectConfig(readProjectConfig(nextValues))
            this.values = mergeValue(this.values, key, validated)
            if (this.draftValues) this.draftValues = mergeValue(this.draftValues, key, validated)
            this.dispatchChanged()
        })
    }

    /**
     * Persists the project folder and its Git inclusion together with the matching ignore rule,
     * then publishes both values. A failed host operation leaves the published values unchanged.
     */
    async setProjectFolderGitInclusion(projectFolder: string, included: boolean, removeTrackedFiles: boolean) {
        this.requireInitialized()

        return this.withProjectConfigSave(async () => {
            const folderValues = mergeValue(this.values, 'project.projectFolder', projectFolder)
            const nextValues = mergeValue(folderValues, 'project.includeProjectFolderInGit', included)
            validateProjectFolderPaths(nextValues)
            validateProjectFolderGitInclusion(nextValues)
            await this.requireProjectConfigPersistence().saveProjectFolderGitInclusion(readProjectConfig(nextValues), removeTrackedFiles)
            this.values = nextValues
            if (this.draftValues) {
                const draftFolderValues = mergeValue(this.draftValues, 'project.projectFolder', projectFolder)
                this.draftValues = mergeValue(draftFolderValues, 'project.includeProjectFolderInGit', included)
            }
            this.dispatchChanged()
        })
    }

    clear() {
        this.values = createDefaultValues()
        this.draftValues = null
        this.desktopAvailable = false
        this.projectLoaded = false
        this.initialized = false
        this.dispatchChanged()
    }

    replaceDesktopConfig(desktopConfig: Partial<DesktopConfigValues>) {
        this.requireInitialized()
        this.values = replaceDesktopValues(this.values, desktopConfig)
        if (this.draftValues) this.draftValues = replaceDesktopValues(this.draftValues, desktopConfig)
        this.desktopAvailable = true
        this.dispatchChanged()
        reportAgentAccountWarnings(desktopConfig)
    }

    /** Applies accounts already persisted by the desktop account service to the canonical values and the open draft. */
    replaceAgentAccounts(accounts: AgentAccount[]) {
        this.requireInitialized()
        this.values = replaceAccountValues(this.values, accounts)
        if (this.draftValues) this.draftValues = replaceAccountValues(this.draftValues, accounts)
        this.dispatchChanged()
    }

    clearDesktopConfig() {
        this.requireInitialized()
        this.values = replaceDesktopValues(this.values, null)
        if (this.draftValues) this.draftValues = replaceDesktopValues(this.draftValues, null)
        this.desktopAvailable = false
        this.dispatchChanged()
    }

    loadProjectConfig(projectConfig: Partial<ProjectConfig> | null) {
        this.requireInitialized()
        let nextValues = this.values
        for (const key of PROJECT_KEYS) {
            nextValues = { ...nextValues, [key]: requireConfigEntry(key).defaultValue }
        }

        if (projectConfig && projectConfig.cardSeparator === undefined) {
            nextValues = mergeValue(nextValues, 'project.cardSeparator', LEGACY_CARD_SEPARATOR)
        }

        if (projectConfig?.workingFolder !== undefined) nextValues = mergeValue(nextValues, 'project.workingFolder', projectConfig.workingFolder)
        if (projectConfig?.actionsFolder !== undefined) nextValues = mergeValue(nextValues, 'project.actionsFolder', projectConfig.actionsFolder)
        if (projectConfig?.archivedFolder !== undefined) {
            nextValues = mergeValue(nextValues, 'project.archivedFolder', projectConfig.archivedFolder)
        }
        if (projectConfig?.backgroundShade !== undefined) {
            nextValues = mergeValue(nextValues, 'project.backgroundShade', projectConfig.backgroundShade)
        }
        if (projectConfig?.projectFolder !== undefined) nextValues = mergeValue(nextValues, 'project.projectFolder', projectConfig.projectFolder)
        if (projectConfig?.diagramFooter !== undefined) nextValues = mergeValue(nextValues, 'project.diagramFooter', projectConfig.diagramFooter)
        if (projectConfig?.diagramsFolder !== undefined) {
            nextValues = mergeValue(nextValues, 'project.diagramsFolder', projectConfig.diagramsFolder)
        }
        if (projectConfig?.includeProjectFolderInGit !== undefined) {
            nextValues = mergeValue(nextValues, 'project.includeProjectFolderInGit', projectConfig.includeProjectFolderInGit)
        }
        if (projectConfig?.pushMode !== undefined) nextValues = mergeValue(nextValues, 'project.pushMode', projectConfig.pushMode)
        if (projectConfig?.autoCommitDelayMs !== undefined) {
            nextValues = mergeValue(nextValues, 'project.autoCommitDelayMs', projectConfig.autoCommitDelayMs)
        }
        if (projectConfig?.deleteBranchAfterIntegration !== undefined) {
            nextValues = mergeValue(nextValues, 'project.deleteBranchAfterIntegration', projectConfig.deleteBranchAfterIntegration)
        }
        if (projectConfig?.deleteBranchesAfterRelease !== undefined) {
            nextValues = mergeValue(nextValues, 'project.deleteBranchesAfterRelease', projectConfig.deleteBranchesAfterRelease)
        }
        if (projectConfig?.releasesFolder !== undefined) {
            nextValues = mergeValue(nextValues, 'project.releasesFolder', projectConfig.releasesFolder)
        }
        if (projectConfig?.cardSeparator !== undefined) {
            nextValues = mergeValue(nextValues, 'project.cardSeparator', projectConfig.cardSeparator)
        }
        if (projectConfig?.cardTypes !== undefined) nextValues = mergeValue(nextValues, 'project.cardTypes', projectConfig.cardTypes)
        if (projectConfig?.states !== undefined) nextValues = mergeValue(nextValues, 'project.states', projectConfig.states)
        if (projectConfig?.pinnedConversations !== undefined) {
            nextValues = mergeValue(nextValues, 'project.pinnedConversations', projectConfig.pinnedConversations)
        }
        if (projectConfig?.lastVersion !== undefined) nextValues = mergeValue(nextValues, 'project.lastVersion', projectConfig.lastVersion)

        validateProjectFolderPaths(nextValues)
        validateProjectFolderGitInclusion(nextValues)
        this.values = nextValues
        if (this.draftValues) {
            this.draftValues = mergeValue(
                this.draftValues,
                'project.pinnedConversations',
                nextValues['project.pinnedConversations'],
            )
        }
        this.projectLoaded = true
        this.dispatchChanged()
    }

    getProjectConfig(): ProjectConfig {
        this.requireInitialized()

        return readProjectConfig(this.values)
    }

    getDesktopValues(): DesktopConfigValues {
        this.requireInitialized()

        return readDesktopConfig(this.values)
    }

    getDraftDesktopValues(): DesktopConfigValues {
        return readDesktopConfig(this.requireDraft())
    }

    loadDraft() {
        this.requireInitialized()
        this.draftValues = { ...this.values }
        this.dispatchChanged()

        return this.requireDraft()
    }

    getDraft(): ConfigValues | null {
        return this.draftValues
    }

    setDraftValue(key: ConfigKey, value: unknown) {
        const draft = this.requireDraft()
        this.draftValues = mergeValue(draft, key, value)
        this.dispatchChanged()
    }

    hasDraftChangesForSource(source: ConfigSource) {
        const draft = this.requireDraft()

        return CONFIG_ENTRIES.some((entry) => entry.source === source && !isConfigValueEqual(draft[entry.key], this.values[entry.key]))
    }

    saveDraft() {
        const draft = this.requireDraft()
        for (const key of PROJECT_KEYS) validateValue(key, draft[key])
        validateProjectFolderPaths(draft)
        validateProjectFolderGitInclusion(draft)
        this.values = draft
        this.draftValues = null
        this.dispatchChanged()

        return this.values
    }

    discardDraft() {
        this.draftValues = null
        this.dispatchChanged()
    }

    hasProjectConfig() {
        return this.projectLoaded
    }

    hasDesktopConfig() {
        return this.desktopAvailable
    }

    isInitialized() {
        return this.initialized
    }

    private requireDraft() {
        if (!this.draftValues) throw new Error('Config draft is not loaded')

        return this.draftValues
    }

    private requireInitialized() {
        if (!this.initialized) throw new Error('Config service is not initialized')
    }

    private requireProjectConfigPersistence() {
        if (!this.projectConfigPersistence) throw new Error('Project config persistence is not connected')

        return this.projectConfigPersistence
    }

    private async withProjectConfigSave<T>(operation: () => Promise<T>): Promise<T> {
        const previousSave = this.projectConfigSaveTail
        const deferredSave = createDeferredSave()
        this.projectConfigSaveTail = deferredSave.promise
        await previousSave
        try {
            return await operation()
        } finally {
            deferredSave.release()
        }
    }

    private dispatchChanged() {
        this.dispatchEvent(new CustomEvent('changed'))
    }
}

export const configService = new ConfigService()
