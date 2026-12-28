import type { AgentCapabilities, LocalAgentProbeStatus, PermissionMode } from '../../shared/protocol.js';
import { type AdapterRunInput, type AdapterRunOutcome, type LocalAgentAdapter } from './base.js';
export interface DoubaoAdapterOptions {
    binary?: string;
    /** Optional platform backend flag (e.g. `headless`). */
    platform?: 'default' | 'headless';
}
export declare function buildDoubaoCliArgs(input: {
    prompt: string;
    permissionMode: PermissionMode;
    resumeSessionId?: string;
    model?: string;
    platform?: 'default' | 'headless';
}): string[];
/**
 * ByteDance Doubao CLI (豆包, `@bytedance/doubao-cli`) adapter.
 *
 * Supports both structured NDJSON events (when emitted by newer Doubao CLI / bridge builds)
 * and resilient plain-text streaming fallback (for standard `doubao -p` text output).
 */
export declare class DoubaoAdapter implements LocalAgentAdapter {
    readonly id: "doubao";
    readonly displayName = "\u8C46\u5305 (Doubao CLI)";
    readonly capabilities: AgentCapabilities;
    private readonly binary?;
    private readonly platform;
    constructor(options?: DoubaoAdapterOptions);
    private resolveBinary;
    probe(signal: AbortSignal): Promise<LocalAgentProbeStatus>;
    run(input: AdapterRunInput): Promise<AdapterRunOutcome>;
}
//# sourceMappingURL=doubao.d.ts.map