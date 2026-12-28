import type { AgentCapabilities, LocalAgentProbeStatus, PermissionMode } from '../../shared/protocol.js';
import { type AdapterRunInput, type AdapterRunOutcome, type LocalAgentAdapter } from './base.js';
export interface AntigravityAdapterOptions {
    binary?: string;
    /** Optional local Conversations HTTP+JSON base URL (e.g., from AGY_CONVERSATIONS_URL). */
    httpEndpoint?: string;
    /** Prefer Local Conversations HTTP+JSON API over CLI when httpEndpoint is configured. */
    preferHttp?: boolean;
}
export declare function buildAntigravityCliArgs(input: {
    prompt: string;
    cwd: string;
    permissionMode: PermissionMode;
    resumeSessionId?: string;
    model?: string;
}): string[];
export declare class AntigravityAdapter implements LocalAgentAdapter {
    readonly id: "antigravity";
    readonly displayName = "Antigravity";
    readonly capabilities: AgentCapabilities;
    private readonly binary;
    private readonly httpEndpoint?;
    private readonly preferHttp;
    constructor(options?: AntigravityAdapterOptions);
    probe(signal: AbortSignal): Promise<LocalAgentProbeStatus>;
    run(input: AdapterRunInput): Promise<AdapterRunOutcome>;
    /**
     * Tier-1 Local Antigravity Conversations HTTP+JSON / SSE transport.
     */
    private runViaHttpConversationsApi;
    private runViaCli;
}
//# sourceMappingURL=antigravity.d.ts.map