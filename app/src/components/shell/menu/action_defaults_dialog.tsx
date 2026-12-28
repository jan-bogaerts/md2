import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import Refresh from '@mui/icons-material/Refresh';
import type { SelectChangeEvent } from '@mui/material';
import { useEffect } from 'react';
import {
    findAgentProfile,
    mergeAgentProfiles,
    permissionModeOptions,
    supportsPermissionMode,
    supportsThinkingLevel,
    THINKING_LEVELS,
    validateAgentSelection,
    validatePermissionMode,
    validateThinkingLevel,
    SPEED_MODE_OPTIONS,
    validateSpeedMode,
    supportsSpeedMode,
} from '../../../data/agent_profiles';
import {
    projectAgentSelection,
    selectAgent,
    selectAccount,
    selectModel,
    selectPermissionMode,
    selectThinkingLevel,
    selectSpeedMode,
    type AgentSelectionState,
} from '../../../data/agent_selection';
import { initialAgentAccountId, resolveAgentAccount, supportsAgentAccounts } from '../../../data/agent_accounts';
import type { AgentAccount } from '../../../data/agent_accounts';
import { configService } from '../../../services/config/config_service';
import { writeDesktopConfigToBridge } from '../../../services/config/config_persistence';
import { dialogService } from '../../../services/dialog_service';
import { useConfigValue, useHasDesktopConfig } from '../../hooks/use_config_value';
import { useAgentModelCatalog } from '../../hooks/use_agent_model_catalog';
import { agentModelOptions } from '../../../data/agent_model_options';
import { findCatalogModel } from '../../../data/agent_model_catalog';
import { ActionDefaultSelect } from './action_default_select';

const DIALOG_WIDTH = 480;

function desktopSelectionError(
    accounts: AgentAccount[],
    selection: AgentSelectionState,
    profiles: ReturnType<typeof mergeAgentProfiles>,
) {
    try {
        const projected = projectAgentSelection(selection, profiles);
        validateAgentSelection(profiles, projected, 'desktop agent selection');
        resolveAgentAccount(accounts, projected.agent, projected.accountId);

        return null;
    } catch (error) {
        return error instanceof Error ? error.message : 'Invalid desktop agent selection';
    }
}

function saveSelection(selection: AgentSelectionState) {
    if (!configService.hasDesktopConfig()) return;

    configService.set('desktop.agentSelection', selection);
    writeDesktopConfigToBridge(configService.getDesktopValues());
}

/** Owns desktop-agent configuration subscriptions and controls. */
export function ActionDefaultsDialog({ onClose }: { onClose: () => void }) {
    const agentProfiles = mergeAgentProfiles(useConfigValue('desktop.agentProfiles'));
    const agentSelection = useConfigValue('desktop.agentSelection');
    const accounts = useConfigValue('desktop.agentAccounts');
    const selectedAgent = agentSelection.activeAgent;
    const selectedProfile = findAgentProfile(agentProfiles, selectedAgent);
    const activeAgentSettings = agentSelection.settingsByAgent[selectedAgent];
    const selectedThinkingLevel = activeAgentSettings?.thinkingLevel ?? 'none';
    const selectedPermissionMode = agentSelection.permissionMode;
    const desktopAvailable = useHasDesktopConfig();
    const selectedModel = activeAgentSettings?.model ?? '';
    const modelCatalog = useAgentModelCatalog(desktopAvailable ? selectedProfile : null, activeAgentSettings?.accountId);
    const modelUnavailable = modelCatalog.catalog && selectedModel && !findCatalogModel(modelCatalog.catalog, selectedModel);
    const selectedModels = agentModelOptions(modelCatalog.catalog, selectedModel);
    const selectedSpeedMode = activeAgentSettings?.speedMode ?? 'default';
    const selectedAccountId = activeAgentSettings?.accountId ?? '';
    const selectedAgentAccounts = accounts.filter(({ agent, kind }) => agent === selectedAgent && kind !== 'initial');
    const selectedInitialAccount = selectedAccountId === initialAgentAccountId(selectedAgent);
    const accountAvailable = !selectedAccountId || selectedInitialAccount
        || selectedAgentAccounts.some(({ id }) => id === selectedAccountId);
    const renderAccountValue = (accountId: string) => accountId
        ? accountId === initialAgentAccountId(selectedAgent)
            ? 'Initial'
            : selectedAgentAccounts.find(({ id }) => id === accountId)?.name ?? `${accountId} — uses default`
        : 'Initial';
    const selectionError = activeAgentSettings
        ? desktopSelectionError(accounts, agentSelection, agentProfiles)
        : null;

    useEffect(() => {
        if (activeAgentSettings) return;

        const error = new Error(`Missing desktop settings for active agent: ${selectedAgent}`);
        dialogService.error(error, { fallbackMessage: 'Desktop agent settings are invalid' });
    }, [activeAgentSettings, selectedAgent]);

    const handleAgentChange = (event: SelectChangeEvent) => {
        saveSelection(selectAgent(agentSelection, event.target.value, agentProfiles));
    };
    const handleAccountChange = (event: SelectChangeEvent) => {
        const accountId = event.target.value || undefined;
        saveSelection(selectAccount(agentSelection, accountId, accounts));
    };
    const handleModelSelectChange = (event: SelectChangeEvent) => {
        saveSelection(selectModel(agentSelection, event.target.value));
    };
    const handleThinkingLevelChange = (event: SelectChangeEvent) => {
        const thinkingLevel = validateThinkingLevel(event.target.value, 'Default reasoning level');
        saveSelection(selectThinkingLevel(agentSelection, thinkingLevel));
    };
    const handlePermissionModeChange = (event: SelectChangeEvent) => {
        const permissionMode = validatePermissionMode(event.target.value, 'Default permission mode');
        saveSelection(selectPermissionMode(agentSelection, permissionMode));
    };

    const handleSpeedModeChange = (event: SelectChangeEvent) => {
        saveSelection(selectSpeedMode(agentSelection, validateSpeedMode(event.target.value, 'Default speed')));
    };

    return (
        <Dialog open onClose={onClose} aria-labelledby="action-defaults-title" maxWidth={false}
            slotProps={{
                backdrop: { sx: { backdropFilter: 'blur(2px)', bgcolor: 'rgba(16,24,40,0.45)' } },
                paper: {
                    sx: {
                        width: DIALOG_WIDTH, m: 2, maxWidth: 'calc(100% - 32px)', borderRadius: '14px',
                        border: 1, borderColor: 'divider', boxShadow: '0 24px 60px rgba(16,24,40,0.28)',
                    },
                },
            }}>
            <DialogTitle id="action-defaults-title" sx={{ flexShrink: 0 }}>Action defaults</DialogTitle>
            <DialogContent dividers sx={{ minHeight: 0, p: 2.5 }}>
                <Stack spacing={2}>
                    <Typography color="text.secondary" variant="body2">
                        {desktopAvailable
                            ? 'Actions use these defaults unless they have their own settings. Changes save automatically.'
                            : 'Open the desktop app to change action defaults.'}
                    </Typography>
                    {selectionError ? <Alert severity="warning">{selectionError}</Alert> : null}
                    <ActionDefaultSelect
                        autoFocus={desktopAvailable}
                        disabled={!desktopAvailable}
                        label="Default agent"
                        onChange={handleAgentChange}
                        value={selectedAgent}
                    >
                        {!selectedProfile ? <MenuItem disabled value={selectedAgent}>{selectedAgent} — unavailable</MenuItem> : null}
                        {agentProfiles.map((profile) => <MenuItem key={profile.name} value={profile.name}>{profile.name}</MenuItem>)}
                    </ActionDefaultSelect>
                    {supportsAgentAccounts(selectedAgent) ? (
                        <ActionDefaultSelect
                            disabled={!desktopAvailable}
                            label="Default account"
                            onChange={handleAccountChange}
                            renderValue={renderAccountValue}
                            value={selectedInitialAccount ? '' : selectedAccountId}
                        >
                            <MenuItem value="">Initial</MenuItem>
                            {!accountAvailable ? (
                                <MenuItem disabled value={selectedAccountId}>{selectedAccountId} — uses default</MenuItem>
                            ) : null}
                            {selectedAgentAccounts.map(({ id, name }) => <MenuItem key={id} value={id}>{name}</MenuItem>)}
                        </ActionDefaultSelect>
                    ) : null}
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-end' }}>
                        <ActionDefaultSelect disabled={!desktopAvailable} label="Default model" onChange={handleModelSelectChange} value={selectedModel}>
                            {!selectedModel ? <MenuItem value="">Profile default</MenuItem> : null}
                            {selectedModels.map(({ displayName, id }) => (
                                <MenuItem key={id} value={id}>{displayName}</MenuItem>
                            ))}
                        </ActionDefaultSelect>
                        <Tooltip title="Refresh models">
                            <span>
                                <IconButton aria-label="Refresh models" disabled={!desktopAvailable || !selectedProfile || modelCatalog.loading}
                                    onClick={modelCatalog.refresh} sx={{ height: 42, width: 42, border: 1, borderColor: 'divider', borderRadius: 1 }}>
                                    <Refresh fontSize="small" />
                                </IconButton>
                            </span>
                        </Tooltip>
                    </Stack>
                    {modelCatalog.loading ? <Typography role="status" variant="body2">Loading models...</Typography> : null}
                    {modelCatalog.error ? <Alert severity="error">{modelCatalog.error}</Alert> : null}
                    {modelUnavailable ? <Alert severity="warning">Saved model {selectedModel} is unavailable.</Alert> : null}
                    <ActionDefaultSelect
                        disabled={!desktopAvailable}
                        label="Default reasoning level"
                        onChange={handleThinkingLevelChange}
                        value={selectedThinkingLevel}
                    >
                        {THINKING_LEVELS.map((level) => {
                            const available = !!selectedProfile && supportsThinkingLevel(selectedProfile, level);

                            const label = level === selectedThinkingLevel && !available ? `${level} — unavailable` : level;

                            return <MenuItem disabled={!available} key={level} value={level}>{label}</MenuItem>;
                        })}
                    </ActionDefaultSelect>
                    {supportsSpeedMode({ name: selectedAgent }) ? (
                        <ActionDefaultSelect disabled={!desktopAvailable} label="Default speed"
                            onChange={handleSpeedModeChange} value={selectedSpeedMode}>
                            {SPEED_MODE_OPTIONS.map(({ label, value }) => (
                                <MenuItem key={value} value={value}>{label}</MenuItem>
                            ))}
                        </ActionDefaultSelect>
                    ) : null}
                    {selectedProfile && supportsPermissionMode(selectedProfile) ? (
                        <ActionDefaultSelect
                            disabled={!desktopAvailable}
                            label="Default permission mode"
                            onChange={handlePermissionModeChange}
                            value={selectedPermissionMode}
                        >
                            {permissionModeOptions(selectedProfile.name).map(({ label, value }) => (
                                <MenuItem key={value} value={value}>{label}</MenuItem>
                            ))}
                        </ActionDefaultSelect>
                    ) : <TextField disabled size="small" value="Permissions unsupported" />}
                </Stack>
            </DialogContent>
            <DialogActions sx={{ flexShrink: 0, bgcolor: 'background.default', px: 2.5, py: 2 }}>
                <Button variant="contained" onClick={onClose}>Close</Button>
            </DialogActions>
        </Dialog>
    );
}
