import { getElectronAntigravityRuntimeBridge, type ElectronAntigravityRuntimeBridge } from '../../data/electron_antigravity_runtime_bridge';
import { dialogService } from '../dialog_service';

async function updateAndRefresh(bridge: ElectronAntigravityRuntimeBridge | null, refresh: () => Promise<void>) {
    try {
        if (bridge !== getElectronAntigravityRuntimeBridge()) return;
        if (!bridge) throw new Error('Antigravity update requires the desktop host');
        await bridge.updateAntigravityCli();
        if (bridge === getElectronAntigravityRuntimeBridge()) await refresh();
    } catch (error) {
        dialogService.error(error, { fallbackMessage: 'Antigravity update failed' });
    }
}

export function requestAntigravityUpdate(refresh: () => Promise<void>) {
    const bridge = getElectronAntigravityRuntimeBridge();
    dialogService.warning('Update the Antigravity CLI before refreshing models?', {
        action: { callback: () => updateAndRefresh(bridge, refresh), label: 'Update Antigravity' },
        title: 'Update Antigravity before refresh',
    });
}
