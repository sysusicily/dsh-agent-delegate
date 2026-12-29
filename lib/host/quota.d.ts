import type { AgentQuotaInfo, DelegationRunSnapshot, LocalAgentId, LocalAgentProbeStatus } from '../shared/protocol.js';
export interface QuotaCollectorDeps {
    homeDir?: string;
    nowMs?: number;
    force?: boolean;
    findBinary?: (cmd: string) => Promise<string | undefined>;
    execCommand?: (cmd: string, args: string[], timeoutMs: number) => Promise<string | undefined>;
}
export declare function clearQuotaCache(): void;
export declare function toneForUsedPercent(usedPercent: number): 'ok' | 'warn' | 'danger';
export declare function formatCompactTokens(tokens: number): string;
export declare function formatResetTimeHint(resetsAt: unknown, nowMs?: number): {
    label?: string;
    expired: boolean;
};
/**
 * Parse the most recent `rate_limits` snapshot from the tail of a Codex rollout JSONL file.
 */
export declare function parseCodexRateLimitsFromJsonl(tailText: string, nowMs?: number): AgentQuotaInfo | undefined;
/**
 * Parse non-secret JSON output from `claude auth status`.
 */
export declare function parseClaudeAuthStatus(stdout: string): {
    loggedIn?: boolean;
    planLabel?: string;
};
/**
 * Parse non-secret usage/rate-limit telemetry from `~/.claude/stats-cache.json`.
 */
export declare function parseClaudeStatsCache(raw: unknown, planLabel?: string, nowMs?: number): AgentQuotaInfo | undefined;
/**
 * Parse Subscription Tier from `cursor-agent about` stdout (ignoring `Unknown` / empty).
 */
export declare function parseCursorAboutTier(stdout: string): string | undefined;
/**
 * Parse 30-day session/token/cost usage from `opencode stats --days 30` stdout.
 */
export declare function parseOpencodeStatsOutput(stdout: string, nowMs?: number): AgentQuotaInfo | undefined;
/**
 * Build Gemini CLI quota info from non-secret `selectedAuthType` and DSH-tracked daily runs.
 */
export declare function buildGeminiQuotaInfo(selectedAuthType: string | undefined, todayRunCount: number, nowMs?: number): AgentQuotaInfo | undefined;
/**
 * Build a fallback usage window strictly from real runs tracked by LocalAgentManager.
 * Returns `undefined` if this agent has zero tracked runs.
 */
export declare function buildTrackedRunQuotaInfo(agentId: LocalAgentId, runs: readonly DelegationRunSnapshot[], planLabel?: string, nowMs?: number): AgentQuotaInfo | undefined;
/**
 * Collect real quota / subscription / usage information for a single probed local agent.
 * Fast, read-only, 60s-cached, and never touches secrets.
 */
export declare function collectLocalAgentQuota(status: Pick<LocalAgentProbeStatus, 'id' | 'state' | 'executablePath'>, runs: readonly DelegationRunSnapshot[], deps?: QuotaCollectorDeps): Promise<AgentQuotaInfo | undefined>;
//# sourceMappingURL=quota.d.ts.map