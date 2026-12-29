import type { Context } from '@deepseek-ai/cordis';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import type { MultiAgentComparisonReport } from '../shared/compare.js';
import { type AgentLoginLaunchResult, type DiscoveredModelsResult, type ModelConfigLaunchResult } from '../shared/models.js';
import type { AgentInstallResult, ApprovalDecision, BridgeInstallResult, DelegationRunSnapshot, ExplicitDelegationMetadata, LocalAgentId, LocalAgentProbeStatus, LocalAgentSettings, LocalAgentStatusReport, PollEventsResult } from '../shared/protocol.js';
import { type LocalAgentAdapter } from './adapters/base.js';
import { type BridgeRuntime } from './bridge-runtime.js';
import { type InstallLocalAgentOptions } from './installer.js';
import { LocalAgentManager } from './manager.js';
import { LocalAgentProbeService } from './probe.js';
export interface AgentDelegateRemoteOptions {
    profileDir?: string;
    bridgeRuntime?: BridgeRuntime;
    adapters?: LocalAgentAdapter[];
    probeTimeoutMs?: number;
    approvalTimeoutMs?: number;
    installOptions?: InstallLocalAgentOptions;
}
/**
 * Host Typert Remote service (`remote.agentDelegate`) for `@sysusicily/dsh-agent-delegate`.
 * Mounts all 7 specification RPC methods, registers `delegate_local_agent`, and installs
 * the explicit-only `agent/pre-step` routing hook.
 */
export declare class AgentDelegateRemote extends TypertRemoteService {
    readonly manager: LocalAgentManager;
    readonly bridgeRuntime: BridgeRuntime;
    readonly probeService: LocalAgentProbeService;
    private readonly sessionMeta;
    private readonly cleanups;
    private readonly installOptions?;
    constructor(ctx: Context, config?: AgentDelegateRemoteOptions);
    private syncCustomAdapters;
    dispose(): void;
    private enrichProbeStatus;
    private getLiveTestOptions;
    probeLocalAgents(force?: boolean): Promise<LocalAgentStatusReport>;
    probeLocalAgent(agentId: LocalAgentId): Promise<LocalAgentProbeStatus>;
    testLocalAgent(agentId: LocalAgentId): Promise<LocalAgentProbeStatus>;
    discoverLocalAgentModels(agentId: LocalAgentId): Promise<DiscoveredModelsResult>;
    launchLocalAgentModelConfig(agentId: LocalAgentId, target?: 'terminal' | 'config-file'): Promise<ModelConfigLaunchResult>;
    launchLocalAgentLogin(agentId: LocalAgentId): Promise<AgentLoginLaunchResult>;
    installLocalAgent(agentId: LocalAgentId): Promise<AgentInstallResult>;
    installLocalAgentBridge(agentId: LocalAgentId): Promise<BridgeInstallResult>;
    listLocalAgentRuns(sessionId?: string): Promise<DelegationRunSnapshot[]>;
    compareLocalAgentRuns(runIds?: string[], sessionId?: string): Promise<MultiAgentComparisonReport>;
    pollLocalAgentEvents(runId: string, afterSeq?: number): Promise<PollEventsResult>;
    resolveLocalAgentApproval(runId: string, approvalId: string, decision: ApprovalDecision | ApprovalDecision['decision']): Promise<{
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