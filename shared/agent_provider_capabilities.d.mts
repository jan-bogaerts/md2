import type { PermissionMode, ThinkingLevel } from './agent_profiles.mjs';

export type AgentProviderBooleanCapability =
    | 'accountUsage'
    | 'accounts'
    | 'cliUpdateBeforeCatalogRefresh'
    | 'compaction'
    | 'fork'
    | 'initialAccountOnly'
    | 'modelDiscovery'
    | 'resume'
    | 'speedModes'
    | 'streaming'
    | 'taskTracking';

export interface AgentProviderCapabilities {
    readonly id: string;
    readonly label: string;
    readonly accountUsage: boolean;
    readonly accounts: boolean;
    readonly cliUpdateBeforeCatalogRefresh: boolean;
    readonly compaction: boolean;
    readonly fork: boolean;
    readonly initialAccountOnly: boolean;
    readonly modelDiscovery: boolean;
    readonly permissionModes: readonly PermissionMode[];
    readonly resume: boolean;
    readonly speedModes: boolean;
    readonly streaming: boolean;
    readonly taskTracking: boolean;
    readonly thinkingLevels: readonly Exclude<ThinkingLevel, 'none'>[];
}

export type AgentProviderCapabilitiesInput = Partial<AgentProviderCapabilities> & { id: string; label: string };

export const BUILTIN_AGENT_PROVIDER_CAPABILITIES: AgentProviderCapabilities[];
export function registerAgentProviderCapabilities(capabilities: AgentProviderCapabilitiesInput): AgentProviderCapabilities;
export function unregisterAgentProviderCapabilities(id: string): void;
export function findAgentProviderCapabilities(id: string): AgentProviderCapabilities | null;
export function listAgentProviderCapabilities(): AgentProviderCapabilities[];
export function agentSupports(agent: string, capability: AgentProviderBooleanCapability): boolean;
export function agentThinkingLevels(agent: string): readonly ThinkingLevel[];
export function agentPermissionModes(agent: string): readonly PermissionMode[];
export function agentProvidersSupporting(capability: AgentProviderBooleanCapability): AgentProviderCapabilities[];
export function agentProviderLabel(agent: string): string;
