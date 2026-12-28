import { rehydratedPreloadBridge } from './bridge_error_rehydration'

export interface AntigravityRateLimitWindow {
    id: string
    group: string
    limitId: string
    name: string
    remaining: number | null
    resetsAt: number | null
    usedPercent: number | null
}

export interface AntigravityRateLimitSnapshot {
    /** Agent account whose usage this snapshot describes. */
    accountId: string
    available: boolean
    observedAt: number
    windows: AntigravityRateLimitWindow[]
}

export interface ElectronAntigravityRuntimeBridge {
    updateAntigravityCli(): Promise<void>
    getAntigravityRateLimits(accountId: string): Promise<AntigravityRateLimitSnapshot | null>
    onAntigravityRateLimits(callback: (snapshot: AntigravityRateLimitSnapshot) => void): () => void
    onConnectionChanged?(callback: (connected: boolean) => void): () => void
}

declare global {
    interface Window {
        md2AntigravityRuntime?: ElectronAntigravityRuntimeBridge
    }
}

let antigravityRuntimeBridgeOverride: ElectronAntigravityRuntimeBridge | null = null

export function setAntigravityRuntimeBridgeOverride(bridge: ElectronAntigravityRuntimeBridge | null) {
    antigravityRuntimeBridgeOverride = bridge
}

export function getElectronAntigravityRuntimeBridge() {
    if (antigravityRuntimeBridgeOverride) return antigravityRuntimeBridgeOverride

    return window.md2AntigravityRuntime ? rehydratedPreloadBridge(window.md2AntigravityRuntime) : null
}
