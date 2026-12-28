import type { AgentCapabilities, LocalAgentProbeStatus, PermissionMode } from '../../shared/protocol.js';
import { type AdapterRunInput, type AdapterRunOutcome, type LocalAgentAdapter } from './base.js';
export interface CursorAdapterOptions {
    binary?: string;
}
export declare function buildCursorCliArgs(input: {
    prompt: string;
    cwd: string;
    permissionMode: PermissionMode;
    resumeSessionId?: string;
    model?: string;
}): string[];
export declare class CursorAdapter implements LocalAgentAdapter {
    readonly id: "cursor";
    readonly displayName = "Cursor Agent";
    readonly capabilities: AgentCapabilities;
    private readonly binary?;
    constructor(options?: CursorAdapterOptions);
    private resolveBinary;
    probe(signal: AbortSignal): Promise<LocalAgentProbeStatus>;
    run(input: AdapterRunInput): Promise<AdapterRunOutcome>;
}
//# sourceMappingURL=cursor.d.ts.map