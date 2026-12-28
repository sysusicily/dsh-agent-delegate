import type { AgentCapabilities, LocalAgentProbeStatus, PermissionMode } from '../../shared/protocol.js';
import type { BridgeRuntime } from '../bridge-runtime.js';
import { type AdapterRunInput, type AdapterRunOutcome, type LocalAgentAdapter } from './base.js';
export interface ClaudeAdapterOptions {
    binary?: string;
    bridgeRuntime?: BridgeRuntime;
    /** Force native stream-json mode (useful when testing native fallback directly). */
    preferNative?: boolean;
}
export declare function buildClaudeCliArgs(input: {
    prompt: string;
    permissionMode: PermissionMode;
    resumeSessionId?: string;
    model?: string;
}): string[];
export declare class ClaudeAdapter implements LocalAgentAdapter {
    readonly id: "claude";
    readonly displayName = "Claude Code";
    readonly capabilities: AgentCapabilities;
    private readonly binary;
    private readonly bridgeRuntime?;
    private readonly preferNative;
    constructor(options?: ClaudeAdapterOptions);
    probe(signal: AbortSignal): Promise<LocalAgentProbeStatus>;
    run(input: AdapterRunInput): Promise<AdapterRunOutcome>;
    private runNativeStreamJson;
    private handleStreamEvent;
}
export declare function whichBinary(cmd: string, signal?: AbortSignal): Promise<string | undefined>;
//# sourceMappingURL=claude.d.ts.map