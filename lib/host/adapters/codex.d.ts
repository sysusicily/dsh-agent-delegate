import type { AgentCapabilities, LocalAgentProbeStatus, PermissionMode } from '../../shared/protocol.js';
import type { BridgeRuntime } from '../bridge-runtime.js';
import { type AdapterRunInput, type AdapterRunOutcome, type LocalAgentAdapter } from './base.js';
export interface CodexAdapterOptions {
    binary?: string;
    bridgeRuntime?: BridgeRuntime;
    preferNative?: boolean;
    /** Explicitly control Tier-1 `codex app-server` JSON-RPC stdio transport. */
    preferAppServer?: boolean;
}
export declare function buildCodexCliArgs(input: {
    prompt: string;
    cwd: string;
    permissionMode: PermissionMode;
    resumeSessionId?: string;
    model?: string;
}): string[];
export declare class CodexAdapter implements LocalAgentAdapter {
    readonly id: "codex";
    readonly displayName = "Codex (ChatGPT)";
    readonly capabilities: AgentCapabilities;
    private readonly binary;
    private readonly bridgeRuntime?;
    private readonly preferNative;
    private readonly preferAppServer;
    constructor(options?: CodexAdapterOptions);
    probe(signal: AbortSignal): Promise<LocalAgentProbeStatus>;
    run(input: AdapterRunInput): Promise<AdapterRunOutcome>;
    private supportsAppServer;
    /**
     * Tier-1 native Codex Harness JSON-RPC 2.0 over stdio (`codex app-server`).
     * Supports persistent threads (`thread/start` / `thread/resume`), streaming turns,
     * and bidirectional approval requests (`approval/request`).
     */
    private runViaAppServer;
    private runNativeJsonl;
}
//# sourceMappingURL=codex.d.ts.map