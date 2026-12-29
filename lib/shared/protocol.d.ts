/**
 * Cross-runtime protocol contracts shared between Host (`src/host/`) and Shell (`src/shell/`).
 * Shell modules MUST import shared types exclusively from here and NEVER import `src/host/`.
 */
export type BuiltinLocalAgentId = 'workbuddy' | 'claude' | 'codex' | 'cursor' | 'antigravity' | 'qwen' | 'doubao' | 'gemini' | 'opencode' | 'aider';
export type LocalAgentId = BuiltinLocalAgentId | 'custom' | `custom:${string}`;
export type PermissionMode = 'readonly' | 'approve' | 'auto';
export type AgentHealthState = 'ready' | 'needs-auth' | 'not-installed' | 'unavailable';
export type BridgeTier = 'bundled-acp' | 'managed-acp' | 'native-fallback';
export type BridgeResolution = {
    tier: 'bundled-acp';
    entryPath: string;
    version: string;
    packageName?: string;
} | {
    tier: 'managed-acp';
    entryPath: string;
    version: string;
    packageName?: string;
} | {
    tier: 'native-fallback';
    reason: string;
    installablePackage?: string;
};
export interface BridgeInstallResult {
    agentId: LocalAgentId;
    ok: boolean;
    resolution: BridgeResolution;
    error?: string;
    durationMs: number;
}
export interface AgentCapabilities {
    streaming: boolean;
    resume: boolean;
    approvalBridge: boolean;
    readonlySandbox: boolean;
}
export type AgentInstallMode = 'direct' | 'agent-chat';
export interface AgentInstallResult {
    agentId: LocalAgentId;
    ok: boolean;
    mode: AgentInstallMode;
    command?: string;
    output?: string;
    error?: string;
    /** When true, the UI should hand off installation to a DSH Agent chat task. */
    fallbackToAgent?: boolean;
    durationMs: number;
}
export interface AgentQuotaWindow {
    /** Short human-readable window title (e.g., "5h 窗口", "7 天窗口", "今日额度", "30 天消耗"). */
    label: string;
    /** Percentage of quota already consumed (0–100) when a bounded cap is known. */
    usedPercent?: number;
    /** Percentage of quota remaining (0–100) when a bounded cap is known. */
    remainingPercent?: number;
    /** Concise formatted readout (e.g., "剩余 82%", "12 / 1,000 次", "12.4k tokens · $0.08"). */
    valueText: string;
    /** Optional reset timestamp or formatted reset hint (e.g., "14:30 重置"). */
    resetsAt?: string;
    tone?: 'ok' | 'warn' | 'danger' | 'neutral';
}
export interface AgentQuotaInfo {
    /** Subscription or billing mode badge (e.g., "Pro", "Google OAuth", "API Key 按量"). */
    planLabel?: string;
    /** Primary quota / usage windows to display prominently on the card. */
    windows: AgentQuotaWindow[];
    source: 'native-quota' | 'native-stats' | 'session-tracked';
    /** Optional CLI slash command for viewing full billing details natively (e.g., "/usage"). */
    checkHint?: string;
    updatedAt: string;
}
export interface LocalAgentProbeStatus {
    id: LocalAgentId;
    displayName: string;
    state: AgentHealthState;
    executablePath?: string;
    version?: string;
    defaultModel?: string;
    /** User-configured default model override from plugin settings (undefined = follow agent local default). */
    configuredModel?: string;
    /** Merged candidate model IDs available for quick selection in the UI. */
    availableModels?: string[];
    /** Optional friendly quota / usage snapshot when available for this CLI. */
    quota?: AgentQuotaInfo;
    bridgeTier: BridgeTier;
    bridgePackage?: string;
    bridgeInstallable?: boolean;
    installMode?: AgentInstallMode;
    capabilities: AgentCapabilities;
    installHint?: string;
    loginHint?: string;
    diagnostic?: string;
    probedAt: string;
    latencyMs: number;
}
export interface LocalAgentStatusReport {
    probedAt: string;
    agents: LocalAgentProbeStatus[];
}
export type ApprovalAction = 'write_file' | 'run_command' | 'outside_cwd';
export type ApprovalDecisionKind = 'allow' | 'allow_all' | 'deny';
export interface ApprovalDecision {
    decision: ApprovalDecisionKind;
    reason?: string;
}
export interface ApprovalPrompt {
    action: ApprovalAction;
    summary: string;
    detail: string;
    destructive?: boolean;
}
export interface RunMetrics {
    durationMs: number;
    inputTokens?: number;
    outputTokens?: number;
    costUsd?: number;
    filesChanged: number;
}
export type RunStatus = 'queued' | 'starting' | 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'aborted' | 'timeout';
export type TerminalRunStatus = 'completed' | 'failed' | 'aborted' | 'timeout';
export type UaepToolKind = 'read' | 'edit' | 'shell' | 'search' | 'mcp' | 'other';
export type UaepEventPayload = {
    type: 'run.started';
    model?: string;
    localSessionId?: string;
    bridgeTier?: BridgeTier;
    worktreePath?: string;
} | {
    type: 'thinking';
    text: string;
    ephemeral?: boolean;
} | {
    type: 'tool.start';
    callId: string;
    kind: UaepToolKind;
    title: string;
    inputPreview?: string;
} | {
    type: 'tool.end';
    callId: string;
    ok: boolean;
    durationMs: number;
    outputPreview?: string;
    exitCode?: number;
} | {
    type: 'file.diff';
    path: string;
    additions: number;
    deletions: number;
    patch?: string;
} | {
    type: 'approval.request';
    approvalId: string;
    action: ApprovalAction;
    summary: string;
    detail: string;
    destructive?: boolean;
} | {
    type: 'approval.resolved';
    approvalId: string;
    decision: ApprovalDecisionKind;
    reason?: string;
} | {
    type: 'message.delta';
    text: string;
} | {
    type: 'run.finished';
    status: TerminalRunStatus;
    summary: string;
    error?: string;
    errorCode?: string;
    metrics: RunMetrics;
};
export type UaepEvent = UaepEventPayload & {
    seq: number;
    ts: string;
};
export interface FileDiffEntry {
    path: string;
    additions: number;
    deletions: number;
    patch: string;
    status?: 'added' | 'modified' | 'deleted' | 'renamed';
}
export interface PendingApprovalState {
    approvalId: string;
    action: ApprovalAction;
    summary: string;
    detail: string;
    destructive?: boolean;
    requestedAt: string;
}
export interface DelegationRunStep {
    id: string;
    kind: 'thinking' | UaepToolKind | 'approval';
    title: string;
    status: 'running' | 'done' | 'failed' | 'denied';
    durationMs?: number;
    inputPreview?: string;
    outputPreview?: string;
    exitCode?: number;
}
export interface DelegationRunSnapshot {
    runId: string;
    sessionId?: string;
    agent: LocalAgentId;
    displayName: string;
    prompt: string;
    cwd: string;
    permissionMode: PermissionMode;
    status: RunStatus;
    model?: string;
    localSessionId?: string;
    bridgeTier?: BridgeTier;
    startedAt: string;
    finishedAt?: string;
    summary: string;
    error?: string;
    errorCode?: string;
    metrics: RunMetrics;
    steps: DelegationRunStep[];
    diffs: FileDiffEntry[];
    pendingApproval?: PendingApprovalState;
    timeoutWarning?: {
        remainingSeconds: number;
        warnedAt: string;
    };
    worktreePath?: string;
    worktreeBranch?: string;
    baseCommit?: string;
    logPath?: string;
}
export interface DelegationRunResult extends DelegationRunSnapshot {
    status: TerminalRunStatus;
}
export interface PollEventsResult {
    events: UaepEvent[];
    done: boolean;
    cursor: number;
    snapshot?: DelegationRunSnapshot;
}
export type CustomAgentProtocol = 'acp' | 'ndjson' | 'plain-text';
export interface CustomAgentFieldMap {
    typeField?: string;
    textField?: string;
    toolNameField?: string;
    sessionIdField?: string;
}
export interface CustomAgentConfig {
    id: string;
    displayName: string;
    command: string;
    args?: string[];
    probeArgs?: string[];
    resumeArgs?: string[];
    protocol: CustomAgentProtocol;
    fieldMap?: CustomAgentFieldMap;
    defaultModel?: string;
    installHint?: string;
    loginHint?: string;
    /** Optional allowlisted environment variable prefixes for this custom agent. */
    envPrefixes?: string[];
}
export interface LocalAgentSettings {
    defaultPermissionMode: PermissionMode;
    totalTimeoutSeconds: number;
    idleTimeoutSeconds: number;
    maxConcurrency: number;
    autoInstallBridges: boolean;
    enableWorktreeIsolation: boolean;
    customAgents: CustomAgentConfig[];
    /** Optional per-agent default model override (agentId -> model string; omit or 'auto' for local default). */
    agentModels?: Record<string, string>;
    /** Optional user-defined candidate model lists per agent (agentId -> model IDs). */
    agentModelPresets?: Record<string, string[]>;
}
export declare const DEFAULT_LOCAL_AGENT_SETTINGS: LocalAgentSettings;
export interface DelegateToolArgs {
    agent: LocalAgentId;
    prompt: string;
    cwd?: string;
    permissionMode?: PermissionMode;
    resumeSession?: boolean;
    model?: string;
    timeoutSeconds?: number;
}
export interface ExplicitDelegationMetadata {
    lockedAgent?: LocalAgentId | null;
    cwd?: string;
    permissionMode?: PermissionMode;
    resumeSession?: boolean;
    model?: string;
}
export declare const LOCAL_AGENT_TOOL_NAME: "delegate_local_agent";
export declare const MAX_EVENT_PREVIEW_BYTES: number;
export declare const MAX_RENDER_CHARS = 4000;
export declare const DEFAULT_APPROVAL_TIMEOUT_MS: number;
export declare const PRE_TIMEOUT_WARNING_SECONDS = 30;
export declare const TIMEOUT_EXTENSION_SECONDS = 300;
export declare const PROBE_TIMEOUT_MS = 5000;
export interface AgentVisualToken {
    accent: string;
    soft: string;
    line: string;
    mark: string;
}
export declare const AGENT_BRAND_TOKENS: Record<string, AgentVisualToken>;
export declare const STATUS_TOKENS: {
    readonly warn: {
        readonly fg: "#8a4b12";
        readonly bg: "#fff5e8";
        readonly line: "#ecd3b4";
    };
    readonly danger: {
        readonly fg: "#a63d2f";
        readonly bg: "#f9ecea";
        readonly line: "#ebc5bf";
    };
};
export declare function getAgentBrandToken(agentId: string): AgentVisualToken;
export declare function truncateUtf8Bytes(input: string, maxBytes: number): string;
export declare function formatCompactSummaryForDsh(result: DelegationRunResult): string;
//# sourceMappingURL=protocol.d.ts.map