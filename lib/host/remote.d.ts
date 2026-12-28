import type { Context } from '@deepseek-ai/cordis';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import type { ApprovalDecision, BridgeInstallResult, DelegationRunSnapshot, ExplicitDelegationMetadata, LocalAgentId, LocalAgentSettings, LocalAgentStatusReport, PollEventsResult } from '../shared/protocol.js';
import type { LocalAgentAdapter } from './adapters/base.js';
import { type BridgeRuntime } from './bridge-runtime.js';
import { LocalAgentManager } from './manager.js';
import { LocalAgentProbeService } from './probe.js';
export interface AgentDelegateRemoteOptions {
    profileDir?: string;
    bridgeRuntime?: BridgeRuntime;
    adapters?: LocalAgentAdapter[];
    probeTimeoutMs?: number;
    approvalTimeoutMs?: number;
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
    constructor(ctx: Context, config?: AgentDelegateRemoteOptions);
    private syncCustomAdapters;
    dispose(): void;
    probeLocalAgents(force?: boolean): Promise<LocalAgentStatusReport>;
    installLocalAgentBridge(agentId: LocalAgentId): Promise<BridgeInstallResult>;
    listLocalAgentRuns(sessionId?: string): Promise<DelegationRunSnapshot[]>;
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