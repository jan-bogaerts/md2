import ShieldOutlined from '@mui/icons-material/ShieldOutlined'
import {
    Box,
    Button,
    Divider,
    IconButton,
    ListItemText,
    Menu,
    MenuItem,
    Tooltip,
} from '@mui/material'
import ChevronRight from 'mdi-material-ui/ChevronRight'
import { useState, type KeyboardEvent, type MouseEvent } from 'react'
import type { ActionDefinition } from '../../../data/action_types'
import {
    PERMISSION_MODE_OPTIONS,
    permissionModeOptions,
    THINKING_LEVELS,
    SPEED_MODE_OPTIONS,
    validateSpeedMode,
    validatePermissionMode,
    validateThinkingLevel,
    type PermissionMode,
    type ThinkingLevel,
    supportsSpeedMode,
} from '../../../data/agent_profiles'
import {
    selectAgent,
    selectAccount,
    selectModel,
    selectPermissionMode,
    selectThinkingLevel,
    selectSpeedMode,
} from '../../../data/agent_selection'
import { initialAgentAccountId, supportsAgentAccounts } from '../../../data/agent_accounts'
import type { ActionRun } from '../../../services/actions/action_run_registry'
import type { ActionRunSettingsStore } from '../../../services/actions/action_run_settings_service'
import { useBoundRunId, useRunSelector } from '../../hooks/use_action_runs'
import { useActionRunSettings } from '../shared/use_action_run_settings'
import type { ActionRunBindingStore } from '../run/state/action_run_binding_store'

interface ActionAgentSelectorsProps {
    action: ActionDefinition
    bindingStore: ActionRunBindingStore
    settingsStore: ActionRunSettingsStore
}

const PERMISSION_MODE_COLORS: Record<PermissionMode, string> = {
    'ask-for-approval': 'success.main',
    'approve-for-me': 'warning.main',
    'full-access': 'error.main',
}

const COMPACT_THINKING_LEVEL_LABELS: Record<ThinkingLevel, string> = {
    high: 'h',
    low: 'l',
    max: 'max',
    medium: 'm',
    none: 'none',
}

type AgentSettingsSubmenu = 'account' | 'agent' | 'model' | 'thinkingLevel' | 'speedMode';

function selectRunStatus(run: ActionRun | null) {
    return run?.status ?? null
}

/** Agent run settings exposed as compact model and security menus. */
export function ActionAgentSelectors(props: ActionAgentSelectorsProps) {
    const { action, bindingStore, settingsStore } = props
    const [modelMenuAnchor, setModelMenuAnchor] = useState<HTMLElement | null>(null)
    const [submenuAnchor, setSubmenuAnchor] = useState<HTMLElement | null>(null)
    const [submenu, setSubmenu] = useState<AgentSettingsSubmenu | null>(null)
    const [securityMenuAnchor, setSecurityMenuAnchor] = useState<HTMLElement | null>(null)
    const boundRunId = useBoundRunId(bindingStore)
    const runStatus = useRunSelector(boundRunId, selectRunStatus)
    const settings = useActionRunSettings(action, settingsStore)
    const disabled = !settings.desktopConfigAvailable
        || settings.availabilityLoading
        || settings.settingsLoading
        || runStatus === 'queued'
        || runStatus === 'running'
    const changedWhileWaiting = runStatus === 'waitingForInput'
    const permissionOption = PERMISSION_MODE_OPTIONS.find(({ value }) => value === settings.permissionMode)
    const securityTooltip = settings.permissionModeSupported
        ? permissionOption?.label ?? 'Security'
        : 'Permission controls are unsupported by this agent'
    const selectedProfile = settings.agentProfiles.find(({ name }) => name === settings.agent) ?? null
    const selectedAgentAccounts = settings.accounts.filter(({ agent, kind }) => agent === settings.agent && kind !== 'initial')
    const accountAvailable = !settings.accountId
        || settings.accountId === initialAgentAccountId(settings.agent)
        || selectedAgentAccounts.some(({ id }) => id === settings.accountId)
    const selectedModel = settings.modelOptions.find(({ id }) => id === settings.model);

    const handleOpenModelMenu = (event: MouseEvent<HTMLButtonElement>) => setModelMenuAnchor(event.currentTarget)
    const handleCloseSubmenu = () => {
        const anchor = submenuAnchor
        setSubmenu(null)
        setSubmenuAnchor(null)
        anchor?.focus()
    }
    const handleCloseModelMenu = () => {
        setSubmenu(null)
        setSubmenuAnchor(null)
        setModelMenuAnchor(null)
    }
    const handleOpenSecurityMenu = (event: MouseEvent<HTMLButtonElement>) => setSecurityMenuAnchor(event.currentTarget)
    const handleCloseSecurityMenu = () => setSecurityMenuAnchor(null)

    const openSubmenu = (anchor: HTMLElement) => {
        const nextSubmenu = anchor.dataset.submenu as AgentSettingsSubmenu | undefined
        if (!nextSubmenu) throw new Error('Agent settings menu item is missing its submenu')
        setSubmenu(nextSubmenu)
        setSubmenuAnchor(anchor)
    }

    const handleOpenSubmenu = (event: MouseEvent<HTMLElement>) => openSubmenu(event.currentTarget)

    const handleSubmenuKeyDown = (event: KeyboardEvent<HTMLElement>) => {
        if (event.key !== 'ArrowRight') return
        event.preventDefault()
        openSubmenu(event.currentTarget)
    }

    const handleNestedMenuKeyDown = (event: KeyboardEvent<HTMLElement>) => {
        if (event.key !== 'ArrowLeft') return
        event.preventDefault()
        event.stopPropagation()
        handleCloseSubmenu()
    }

    const handleAgentChange = (event: MouseEvent<HTMLElement>) => {
        const agent = event.currentTarget.dataset.agent
        if (agent === undefined) throw new Error('Agent menu item is missing its agent')
        const nextSettings = selectAgent(settings.selection, agent, settings.agentProfiles, settings.selectionSources)
        settingsStore.setSettings(nextSettings, changedWhileWaiting)
        handleCloseModelMenu()
    }

    const handleModelChange = (event: MouseEvent<HTMLElement>) => {
        const model = event.currentTarget.dataset.model
        if (model === undefined) throw new Error('Model menu item is missing its model')
        settingsStore.setSettings(selectModel(settings.selection, model), changedWhileWaiting)
        handleCloseModelMenu()
    }

    const handleAccountChange = (event: MouseEvent<HTMLElement>) => {
        const accountId = event.currentTarget.dataset.accountId || undefined
        settingsStore.setSettings(selectAccount(settings.selection, accountId, settings.accounts), changedWhileWaiting)
        handleCloseModelMenu()
    }

    const handleThinkingLevelChange = (event: MouseEvent<HTMLElement>) => {
        const thinkingLevel = validateThinkingLevel(event.currentTarget.dataset.thinkingLevel, 'action run input')
        settingsStore.setSettings(selectThinkingLevel(settings.selection, thinkingLevel), changedWhileWaiting)
        handleCloseModelMenu()
    }

    const handlePermissionModeChange = (event: MouseEvent<HTMLElement>) => {
        const permissionMode = validatePermissionMode(event.currentTarget.dataset.permissionMode, 'action run input')
        settingsStore.setSettings(selectPermissionMode(settings.selection, permissionMode), changedWhileWaiting)
        handleCloseSecurityMenu()
    }

    const handleSpeedModeChange = (event: MouseEvent<HTMLElement>) => {
        const speedMode = validateSpeedMode(event.currentTarget.dataset.speedMode, 'action run input');
        settingsStore.setSettings(selectSpeedMode(settings.selection, speedMode), changedWhileWaiting);
        handleCloseModelMenu();
    };

    return (
        <Box aria-label="Agent settings" role="group" sx={{ alignItems: 'center', display: 'flex', flexShrink: 1, gap: 0.5, minWidth: 0 }}>
            <Button
                aria-controls={modelMenuAnchor ? 'action-agent-model-menu' : undefined}
                aria-expanded={!!modelMenuAnchor}
                aria-haspopup="menu"
                aria-label="Model"
                disabled={disabled}
                onClick={handleOpenModelMenu}
                size="small"
                sx={{
                    borderColor: 'divider', color: 'text.secondary', flexShrink: 1, fontSize: 12, gap: 0.5, height: 28,
                    justifyContent: 'flex-start', minWidth: 0, overflow: 'hidden', px: 1, textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap', '&:hover': { borderColor: 'primary.main', color: 'primary.main' },
                }}
                variant="outlined"
            >
                <Box
                    component="span"
                    data-model-label
                    sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                    {(selectedModel?.displayName ?? settings.model) || 'Default'}
                </Box>
                <Box component="span" data-thinking-level sx={{ flexShrink: 0 }}>
                    <Box
                        component="span"
                        data-full-thinking-level
                        sx={{ '@container (max-width: 420px)': { display: 'none' } }}
                    >
                        {settings.thinkingLevel}
                    </Box>
                    <Box
                        component="span"
                        data-compact-thinking-level
                        sx={{ display: 'none', '@container (max-width: 420px)': { display: 'inline' } }}
                    >
                        {COMPACT_THINKING_LEVEL_LABELS[settings.thinkingLevel]}
                    </Box>
                </Box>
            </Button>
            <Tooltip title={securityTooltip}>
                <span>
                    <IconButton
                        aria-controls={securityMenuAnchor ? 'action-agent-security-menu' : undefined}
                        aria-expanded={!!securityMenuAnchor}
                        aria-haspopup="menu"
                        aria-label="Permission mode"
                        data-permission-mode={settings.permissionMode || 'unsupported'}
                        disabled={disabled || !settings.permissionModeSupported}
                        onClick={handleOpenSecurityMenu}
                        size="small"
                        sx={{
                            border: '1px solid', borderColor: 'divider', borderRadius: 1,
                            color: settings.permissionModeSupported
                                ? PERMISSION_MODE_COLORS[settings.permissionMode as PermissionMode]
                                : 'custom.text4',
                            height: 28, width: 28,
                            '&:hover': { bgcolor: 'custom.track', borderColor: 'custom.borderHover' },
                        }}
                    >
                        <ShieldOutlined sx={{ fontSize: 18 }} />
                    </IconButton>
                </span>
            </Tooltip>
            <Menu
                anchorEl={modelMenuAnchor}
                id="action-agent-model-menu"
                onClose={handleCloseModelMenu}
                open={!!modelMenuAnchor}
                slotProps={{ list: { 'aria-label': 'Agent model settings' } }}
            >
                <MenuItem
                    aria-haspopup="menu"
                    data-submenu="agent"
                    onClick={handleOpenSubmenu}
                    onKeyDown={handleSubmenuKeyDown}
                >
                    <ListItemText>Agent</ListItemText>
                    <ChevronRight fontSize="small" />
                </MenuItem>
                {supportsAgentAccounts(settings.agent) ? (
                    <MenuItem
                        aria-haspopup="menu"
                        data-submenu="account"
                        onClick={handleOpenSubmenu}
                        onKeyDown={handleSubmenuKeyDown}
                    >
                        <ListItemText>Account</ListItemText>
                        <ChevronRight fontSize="small" />
                    </MenuItem>
                ) : null}
                <MenuItem
                    aria-haspopup="menu"
                    data-submenu="model"
                    onClick={handleOpenSubmenu}
                    onKeyDown={handleSubmenuKeyDown}
                >
                    <ListItemText>Model</ListItemText>
                    <ChevronRight fontSize="small" />
                </MenuItem>
                <MenuItem
                    aria-haspopup="menu"
                    data-submenu="thinkingLevel"
                    onClick={handleOpenSubmenu}
                    onKeyDown={handleSubmenuKeyDown}
                >
                    <ListItemText>Thinking level</ListItemText>
                    <ChevronRight fontSize="small" />
                </MenuItem>
                {supportsSpeedMode({ name: settings.agent }) ? (
                    <MenuItem aria-haspopup="menu" data-submenu="speedMode" onClick={handleOpenSubmenu} onKeyDown={handleSubmenuKeyDown}>
                        <ListItemText primary="Speed" />
                        <ChevronRight fontSize="small" />
                    </MenuItem>
                ) : null}
                {settings.modelCatalog.error ? <MenuItem disabled>{settings.modelCatalog.error}</MenuItem> : null}
                <Divider />
                <MenuItem disabled={settings.modelCatalog.loading} onClick={settings.modelCatalog.refresh}>Refresh models</MenuItem>
            </Menu>
            <Menu
                anchorEl={submenuAnchor}
                anchorOrigin={{ horizontal: 'right', vertical: 'top' }}
                onClose={handleCloseSubmenu}
                open={submenu === 'account'}
                slotProps={{ list: { 'aria-label': 'Account choices', onKeyDown: handleNestedMenuKeyDown } }}
                transformOrigin={{ horizontal: 'left', vertical: 'top' }}
            >
                <MenuItem
                    data-account-id=""
                    onClick={handleAccountChange}
                    selected={!settings.accountId || settings.accountId === initialAgentAccountId(settings.agent)}
                >
                    Initial
                </MenuItem>
                {!accountAvailable ? (
                    <MenuItem data-account-id={settings.accountId} disabled selected>
                        {settings.accountId} — uses default
                    </MenuItem>
                ) : null}
                {selectedAgentAccounts.map(({ id, name }) => (
                    <MenuItem data-account-id={id} key={id} onClick={handleAccountChange} selected={id === settings.accountId}>
                        {name}
                    </MenuItem>
                ))}
            </Menu>
            <Menu
                anchorEl={submenuAnchor}
                anchorOrigin={{ horizontal: 'right', vertical: 'top' }}
                onClose={handleCloseSubmenu}
                open={submenu === 'agent'}
                slotProps={{ list: { 'aria-label': 'Agent choices', onKeyDown: handleNestedMenuKeyDown } }}
                transformOrigin={{ horizontal: 'left', vertical: 'top' }}
            >
                {!selectedProfile ? (
                    <MenuItem data-agent={settings.agent} disabled selected>
                        <ListItemText primary={`${settings.agent} — unavailable`} secondary={settings.selectionValidationError} />
                    </MenuItem>
                ) : null}
                {settings.agentProfiles.map((profile) => {
                    const availability = settings.agentAvailability[profile.name]
                    const available = availability?.available === true

                    return (
                        <MenuItem
                            data-agent={profile.name}
                            disabled={!available}
                            key={profile.name}
                            onClick={handleAgentChange}
                            selected={profile.name === settings.agent}
                        >
                            <ListItemText
                                primary={available ? profile.name : `${profile.name} — unavailable`}
                                secondary={availability?.error}
                            />
                        </MenuItem>
                    )
                })}
            </Menu>
            <Menu
                anchorEl={submenuAnchor}
                anchorOrigin={{ horizontal: 'right', vertical: 'top' }}
                onClose={handleCloseSubmenu}
                open={submenu === 'model'}
                slotProps={{ list: { 'aria-label': 'Model choices', onKeyDown: handleNestedMenuKeyDown } }}
                transformOrigin={{ horizontal: 'left', vertical: 'top' }}
            >
                {settings.modelOptions.map(({ description, displayName, id }) => (
                    <MenuItem
                        data-model={id}
                        key={id}
                        onClick={handleModelChange}
                        selected={id === settings.model}
                    >
                        <ListItemText primary={displayName} secondary={description} />
                    </MenuItem>
                ))}
            </Menu>
            <Menu
                anchorEl={submenuAnchor}
                anchorOrigin={{ horizontal: 'right', vertical: 'top' }}
                onClose={handleCloseSubmenu}
                open={submenu === 'thinkingLevel'}
                slotProps={{ list: { 'aria-label': 'Thinking level choices', onKeyDown: handleNestedMenuKeyDown } }}
                transformOrigin={{ horizontal: 'left', vertical: 'top' }}
            >
                {THINKING_LEVELS.map((thinkingLevel) => {
                    const available = settings.thinkingLevelOptions.includes(thinkingLevel);

                    return (
                        <MenuItem
                            data-thinking-level={thinkingLevel}
                            disabled={!available}
                            key={thinkingLevel}
                            onClick={handleThinkingLevelChange}
                            selected={thinkingLevel === settings.thinkingLevel}
                        >
                            {thinkingLevel === settings.thinkingLevel && !available
                                ? `${thinkingLevel} — unavailable`
                                : thinkingLevel}
                        </MenuItem>
                    )
                })}
            </Menu>
            <Menu
                anchorEl={submenuAnchor}
                anchorOrigin={{ horizontal: 'right', vertical: 'top' }}
                onClose={handleCloseSubmenu}
                open={submenu === 'speedMode'}
                slotProps={{ list: { 'aria-label': 'Speed choices', onKeyDown: handleNestedMenuKeyDown } }}
                transformOrigin={{ horizontal: 'left', vertical: 'top' }}
            >
                {SPEED_MODE_OPTIONS.map(({ label, value }) => (
                    <MenuItem data-speed-mode={value} key={value} onClick={handleSpeedModeChange}
                        selected={value === (settings.speedMode ?? 'default')}>
                        <ListItemText primary={label} secondary={value === 'fast' ? 'Higher provider usage' : undefined} />
                    </MenuItem>
                ))}
            </Menu>
            <Menu
                anchorEl={securityMenuAnchor}
                id="action-agent-security-menu"
                onClose={handleCloseSecurityMenu}
                open={!!securityMenuAnchor}
                slotProps={{ list: { 'aria-label': 'Security settings' } }}
            >
                {permissionModeOptions(settings.agent).map(({ description, label, value }) => (
                    <MenuItem
                        data-permission-mode={value}
                        key={value}
                        onClick={handlePermissionModeChange}
                        selected={value === settings.permissionMode}
                    >
                        <ListItemText primary={label} secondary={description} />
                    </MenuItem>
                ))}
            </Menu>
        </Box>
    )
}
