import { type MultiAgentComparisonReport } from '../shared/compare.js';
import { type ApprovalDecision, type DelegateToolArgs, type DelegationRunResult, type DelegationRunSnapshot, type LocalAgentId, type LocalAgentSettings, type PollEventsResult } from '../shared/protocol.js';
import type { LocalAgentAdapter } from './adapters/base.js';
export interface LocalAgentManagerOptions {
    profileDir: string;
    adapters: Map<LocalAgentId, LocalAgentAdapter>;
    settings?: Partial<LocalAgentSettings>;
    approvalTimeoutMs?: number;
    /** Optional lifecycle hook invoked whenever a delegation run reaches a terminal state. */
    onRunFinished?: (result: DelegationRunResult) => void;
}
export declare class LocalAgentManager {
    private readonly profileDir;
    private readonly adapters;
    private settings;
    private readonly approvalTimeoutMs;
    private readonly onRunFinished?;
    private readonly semaphore;
    private readonly workspaceWriteLocks;
    private readonly runs;
    private readonly historicalRuns;
    /** Maps `${dshSessionId}::${agentId}` -> localSessionId for resume continuity. */
    private readonly sessionResumeMap;
    constructor(options: LocalAgentManagerOptions);
    getSettings(): LocalAgentSettings;
    saveSettings(patch: Partial<LocalAgentSettings>): LocalAgentSettings;
    private loadSettings;
    registerAdapter(adapter: LocalAgentAdapter): void;
    unregisterAdapter(agentId: LocalAgentId): boolean;
    getAdapter(agentId: LocalAgentId): LocalAgentAdapter | undefined;
    listAdapters(): LocalAgentAdapter[];
    getResumeSessionId(dshSessionId: string, agentId: LocalAgentId): string | undefined;
    listRuns(sessionId?: string): DelegationRunSnapshot[];
    getRun(runId: string): DelegationRunSnapshot | undefined;
    compareRuns(runIds?: readonly string[], sessionId?: string): MultiAgentComparisonReport;
    readRunRawLog(runId: string): string;
    pollEvents(runId: string, afterSeq?: number): PollEventsResult;
    resolveApproval(runId: string, approvalId: string, decision: ApprovalDecision): {
        ok: boolean;
        error?: string;
    };
    extendTimeout(runId: string, extraSeconds?: number): {
        ok: boolean;
        error?: string;
    };
    cancelRun(runId: string): {
        ok: boolean;
        status?: 'aborted';
        error?: string;
    };
    mergeWorktree(runId: string): Promise<{
        ok: boolean;
        error?: string;
    }>;
    disposeAll(): void;
    execute(args: DelegateToolArgs, exec?: {
        sessionId?: string;
        cwd?: string;
        signal?: AbortSignal;
        runId?: string;
    }): Promise<DelegationRunResult>;
    private acquireWorkspaceWriteLock;
    private tryCreateWorktree;
    private cleanupWorktree;
    private handleApprovalRequest;
    private rejectAllPendingApprovals;
    private armTotalWatchdog;
    private armIdleWatchdog;
    private clearRunTimers;
    private abortRunRecord;
    private emitEvent;
    private applyEventToSnapshot;
    private finalizeRun;
    private loadHistoricalRuns;
    private recordHistoricalRun;
    private persistHistoricalRuns;
    private writeLogLine;
    private cloneSnapshot;
}
//# sourceMappingURL=manager.d.ts.map