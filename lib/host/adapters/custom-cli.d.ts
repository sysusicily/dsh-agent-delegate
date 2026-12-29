import type { AgentCapabilities, CustomAgentConfig, LocalAgentId, LocalAgentProbeStatus } from '../../shared/protocol.js';
import { type AdapterRunInput, type AdapterRunOutcome, type LocalAgentAdapter } from './base.js';
export declare function normalizeCliVersion(raw: string): string | undefined;
export declare class CustomCliAdapter implements LocalAgentAdapter {
    private readonly config;
    readonly id: LocalAgentId;
    readonly displayName: string;
    readonly capabilities: AgentCapabilities;
    constructor(config: CustomAgentConfig, options?: {
        builtin?: boolean;
    });
    probe(signal: AbortSignal): Promise<LocalAgentProbeStatus>;
    private bareId;
    private geminiAcpSupportCache;
    private checkGeminiAcpSupport;
    run(input: AdapterRunInput): Promise<AdapterRunOutcome>;
    private runSpawnedPlainOrNdjson;
}
export declare function checkPresetAuth(bareId: string, executablePath: string, env: Record<string, string | undefined>, signal: AbortSignal, options?: {
    homeDir?: string;
    pathExists?: (p: string) => boolean;
    execFileFn?: (cmd: string, args: string[], opts: {
        signal?: AbortSignal;
        encoding: 'utf8';
        env?: Record<string, string | undefined>;
    }) => Promise<{
        stdout: string;
        stderr: string;
    }>;
}): Promise<{
    authenticated: boolean;
    diagnostic?: string;
}>;
//# sourceMappingURL=custom-cli.d.ts.map