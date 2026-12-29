/**
 * Pure, isomorphic multi-agent result comparison & consensus synthesis engine.
 * Shared safely between Host (`src/host/`) and Shell (`src/shell/`).
 */
import type { DelegationRunSnapshot, LocalAgentId, RunStatus } from './protocol.js';
export interface AgentRef {
    runId: string;
    agent: LocalAgentId;
    displayName: string;
}
export interface AgentComparisonEntry {
    runId: string;
    agent: LocalAgentId;
    displayName: string;
    status: RunStatus;
    model?: string;
    durationMs: number;
    filesChanged: number;
    totalTokens: number;
    costUsd?: number;
    stepsTotal: number;
    stepsFailed: number;
    summary: string;
    keyPoints: string[];
    changedFiles: string[];
    error?: string;
    worktreePath?: string;
    worktreeBranch?: string;
    startedAt: string;
}
export interface FileOverlapAgentEdit extends AgentRef {
    additions: number;
    deletions: number;
    patch: string;
}
export interface FileOverlapEntry {
    path: string;
    agents: FileOverlapAgentEdit[];
    /** True when >=2 agents modified the same file with differing patches. */
    conflict: boolean;
    /** True when >=2 agents modified the same file with identical normalized patches. */
    identical: boolean;
}
export interface ConsensusTheme {
    text: string;
    supportingAgents: AgentRef[];
    agreementRatio: number;
}
export interface DivergenceItem extends AgentRef {
    uniquePoints: string[];
    uniqueFiles: string[];
}
export interface ComparableRunGroup {
    groupId: string;
    prompt: string;
    sessionId?: string;
    runs: DelegationRunSnapshot[];
}
export interface MultiAgentComparisonReport {
    comparedAt: string;
    prompt?: string;
    runs: AgentComparisonEntry[];
    /** 0–100 heuristic consensus score combining completion, shared points, and file alignment. */
    consensusScore: number;
    statusBreakdown: {
        completed: number;
        failed: number;
        active: number;
        aborted: number;
    };
    sharedConclusions: ConsensusTheme[];
    divergences: DivergenceItem[];
    fileOverlaps: FileOverlapEntry[];
    recommendedRunId?: string;
    recommendedReason?: string;
    synthesizedMarkdown: string;
}
/**
 * Extract concise bullet points / key sentences from an agent's markdown summary.
 */
export declare function extractKeyPoints(summary: string, maxPoints?: number): string[];
/**
 * Group runs that are naturally comparable (same session + normalized prompt with >=2 runs).
 */
export declare function groupComparableRuns(runs: readonly DelegationRunSnapshot[]): ComparableRunGroup[];
/**
 * Build a deterministic multi-agent comparison & consensus synthesis report from 1+ run snapshots.
 */
export declare function buildMultiAgentComparison(runs: readonly DelegationRunSnapshot[]): MultiAgentComparisonReport;
//# sourceMappingURL=compare.d.ts.map