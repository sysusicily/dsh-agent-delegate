import type { AgentCapabilities, LocalAgentProbeStatus, PermissionMode } from '../../shared/protocol.js';
import { type AdapterRunInput, type AdapterRunOutcome, type LocalAgentAdapter } from './base.js';
export interface QwenAdapterOptions {
    binary?: string;
    preferNative?: boolean;
}
export declare function buildQwenCliArgs(input: {
    prompt: string;
    permissionMode: PermissionMode;
    resumeSessionId?: string;
    model?: string;
}): string[];
/**
 * Qwen Code (千问) local CLI adapter.
 * - Tier 1: Built-in `--acp` mode over stdio JSON-RPC (`qwen --acp`).
 * - Tier 2: Headless stream-json mode (`qwen -p <prompt> --output-format stream-json --resume <id>`).
 */
export declare class QwenAdapter implements LocalAgentAdapter {
    readonly id: "qwen";
    readonly displayName = "\u5343\u95EE (Qwen Code)";
    readonly capabilities: AgentCapabilities;
    private readonly binary?;
    private readonly preferNative;
    constructor(options?: QwenAdapterOptions);
    private resolveBinary;
    probe(signal: AbortSignal): Promise<LocalAgentProbeStatus>;
    run(input: AdapterRunInput): Promise<AdapterRunOutcome>;
    private runStreamJson;
}
export declare function checkQwenAuthPresence(env?: Record<string, string | undefined>, options?: {
    homeDir?: string;
    pathExists?: (p: string) => boolean;
    readJson?: (p: string) => unknown;
}): boolean;
//# sourceMappingURL=qwen.d.ts.map