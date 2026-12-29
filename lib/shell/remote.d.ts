import type { RemoteResult, TypertRemoteContribution, TypertRemoteNamespace } from '@deepseek-ai/dsh-typert-protocol';
import type { MultiAgentComparisonReport } from '../shared/compare.js';
import type { AgentLoginLaunchResult, DiscoveredModelsResult, ModelConfigLaunchResult } from '../shared/models.js';
import type { AgentInstallResult, ApprovalDecision, BridgeInstallResult, DelegationRunSnapshot, ExplicitDelegationMetadata, LocalAgentId, LocalAgentProbeStatus, LocalAgentSettings, LocalAgentStatusReport, PollEventsResult } from '../shared/protocol.js';
declare module '@deepseek-ai/dsh-typert-protocol' {
    interface TypertRemoteMap {
        'agentDelegate/probeLocalAgents'(force?: boolean, signal?: AbortSignal): Promise<RemoteResult<LocalAgentStatusReport>>;
        'agentDelegate/probeLocalAgent'(agentId: LocalAgentId, signal?: AbortSignal): Promise<RemoteResult<LocalAgentProbeStatus>>;
        'agentDelegate/testLocalAgent'(agentId: LocalAgentId, signal?: AbortSignal): Promise<RemoteResult<LocalAgentProbeStatus>>;
        'agentDelegate/discoverLocalAgentModels'(agentId: LocalAgentId, signal?: AbortSignal): Promise<RemoteResult<DiscoveredModelsResult>>;
        'agentDelegate/launchLocalAgentModelConfig'(agentId: LocalAgentId, target?: 'terminal' | 'config-file', signal?: AbortSignal): Promise<RemoteResult<ModelConfigLaunchResult>>;
        'agentDelegate/launchLocalAgentLogin'(agentId: LocalAgentId, signal?: AbortSignal): Promise<RemoteResult<AgentLoginLaunchResult>>;
        'agentDelegate/installLocalAgent'(agentId: LocalAgentId, signal?: AbortSignal): Promise<RemoteResult<AgentInstallResult>>;
        'agentDelegate/installLocalAgentBridge'(agentId: LocalAgentId, signal?: AbortSignal): Promise<RemoteResult<BridgeInstallResult>>;
        'agentDelegate/listLocalAgentRuns'(sessionId?: string, signal?: AbortSignal): Promise<RemoteResult<DelegationRunSnapshot[]>>;
        'agentDelegate/compareLocalAgentRuns'(runIds?: string[], sessionId?: string, signal?: AbortSignal): Promise<RemoteResult<MultiAgentComparisonReport>>;
        'agentDelegate/pollLocalAgentEvents'(runId: string, afterSeq?: number, signal?: AbortSignal): Promise<RemoteResult<PollEventsResult>>;
        'agentDelegate/resolveLocalAgentApproval'(runId: string, approvalId: string, decision: ApprovalDecision, signal?: AbortSignal): Promise<RemoteResult<{
            ok: boolean;
            error?: string;
        }>>;
        'agentDelegate/cancelLocalAgentRun'(runId: string, signal?: AbortSignal): Promise<RemoteResult<{
            ok: boolean;
            status?: 'aborted';
            error?: string;
        }>>;
        'agentDelegate/saveLocalAgentConfig'(config: Partial<LocalAgentSettings>, signal?: AbortSignal): Promise<RemoteResult<LocalAgentSettings>>;
        'agentDelegate/getLocalAgentConfig'(signal?: AbortSignal): Promise<RemoteResult<LocalAgentSettings>>;
        'agentDelegate/extendLocalAgentTimeout'(runId: string, extraSeconds?: number, signal?: AbortSignal): Promise<RemoteResult<{
            ok: boolean;
            error?: string;
        }>>;
        'agentDelegate/readLocalAgentRunLog'(runId: string, signal?: AbortSignal): Promise<RemoteResult<string>>;
        'agentDelegate/mergeLocalAgentWorktree'(runId: string, signal?: AbortSignal): Promise<RemoteResult<{
            ok: boolean;
            error?: string;
        }>>;
        'agentDelegate/setSessionDelegationMeta'(sessionId: string, meta: ExplicitDelegationMetadata, signal?: AbortSignal): Promise<RemoteResult<{
            ok: boolean;
        }>>;
    }
    interface TypertRemoteNamespaceMap {
        agentDelegate: TypertRemoteNamespace<'agentDelegate'>;
    }
}
export declare const agentDelegateRemote: TypertRemoteContribution;
export interface AgentDelegateApi {
    probeLocalAgents(force?: boolean): Promise<LocalAgentStatusReport>;
    probeLocalAgent?(agentId: LocalAgentId): Promise<LocalAgentProbeStatus>;
    testLocalAgent?(agentId: LocalAgentId): Promise<LocalAgentProbeStatus>;
    discoverLocalAgentModels?(agentId: LocalAgentId): Promise<DiscoveredModelsResult>;
    launchLocalAgentModelConfig?(agentId: LocalAgentId, target?: 'terminal' | 'config-file'): Promise<ModelConfigLaunchResult>;
    launchLocalAgentLogin?(agentId: LocalAgentId): Promise<AgentLoginLaunchResult>;
    installLocalAgent?(agentId: LocalAgentId): Promise<AgentInstallResult>;
    installLocalAgentBridge(agentId: LocalAgentId): Promise<BridgeInstallResult>;
    listLocalAgentRuns(sessionId?: string): Promise<DelegationRunSnapshot[]>;
    compareLocalAgentRuns?(runIds?: string[], sessionId?: string): Promise<MultiAgentComparisonReport>;
    pollLocalAgentEvents(runId: string, afterSeq?: number): Promise<PollEventsResult>;
    resolveLocalAgentApproval(runId: string, approvalId: string, decision: ApprovalDecision): Promise<{
        ok: boolean;
        error?: string;
    }>;
    cancelLocalAgentRun(runId: string): Promise<{
        ok: boolean;
        status?: 'aborted';
        error?: string;
    }>;
    saveLocalAgentConfig(config: Partial<LocalAgentSettings>): Promise<LocalAgentSettings>;
    getLocalAgentConfig(): Promise<LocalAgentSettings>;
    extendLocalAgentTimeout(runId: string, extraSeconds?: number): Promise<{
        ok: boolean;
        error?: string;
    }>;
    readLocalAgentRunLog(runId: string): Promise<string>;
    mergeLocalAgentWorktree(runId: string): Promise<{
        ok: boolean;
        error?: string;
    }>;
    setSessionDelegationMeta(sessionId: string, meta: ExplicitDelegationMetadata): Promise<{
        ok: boolean;
    }>;
}
//# sourceMappingURL=remote.d.ts.map