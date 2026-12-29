import type { AgentCapabilities, ApprovalDecision, ApprovalPrompt, LocalAgentId, LocalAgentProbeStatus, PermissionMode, RunMetrics, TerminalRunStatus, UaepEventPayload } from '../../shared/protocol.js';
export interface AdapterRunInput {
    runId: string;
    prompt: string;
    cwd: string;
    permissionMode: PermissionMode;
    resumeSessionId?: string;
    model?: string;
    env: Record<string, string>;
    signal: AbortSignal;
    emit: (event: UaepEventPayload) => void;
    onRawLine?: (stream: 'stdout' | 'stderr', line: string) => void;
    requestApproval: (req: ApprovalPrompt) => Promise<ApprovalDecision>;
}
export interface AdapterRunOutcome {
    status: TerminalRunStatus;
    summary: string;
    error?: string;
    errorCode?: string;
    localSessionId?: string;
    model?: string;
    metrics?: Partial<RunMetrics>;
}
export interface LocalAgentAdapter {
    readonly id: LocalAgentId;
    readonly displayName: string;
    readonly capabilities: AgentCapabilities;
    /** Bounded-timeout health probe (never reads or exposes local credentials). */
    probe(signal: AbortSignal): Promise<LocalAgentProbeStatus>;
    /** Run a delegation task, emitting normalized UAEP events via `emit`. */
    run(input: AdapterRunInput): Promise<AdapterRunOutcome>;
}
/**
 * Shared classifier for authentication/login failures emitted by local CLI / ACP agents.
 */
export declare function isAuthErrorText(text?: string): boolean;
/**
 * Resilient chunked NDJSON / JSONL line parser that handles partial UTF-8 chunks
 * and gracefully passes non-JSON diagnostic lines without throwing.
 */
export declare class NdjsonLineParser {
    private readonly onJson;
    private readonly onNonJson?;
    private buffer;
    constructor(onJson: (obj: Record<string, unknown>, rawLine: string) => void, onNonJson?: ((rawLine: string) => void) | undefined);
    push(chunk: Buffer | string): void;
    flush(): void;
    private handleLine;
}
/**
 * Terminate a child process and its entire Unix process group cleanly using
 * SIGINT -> SIGTERM -> SIGKILL cascade so grandchild processes do not leak.
 */
export declare function killProcessTree(pid: number | undefined, graceMs?: number): Promise<void>;
//# sourceMappingURL=base.d.ts.map