import type { AgentInstallMode, AgentInstallResult, LocalAgentId } from '../shared/protocol.js';
export interface DirectInstallCandidate {
    command: string;
    args: string[];
    displayCommand: string;
}
export interface InstallPlan {
    mode: AgentInstallMode;
    candidates: DirectInstallCandidate[];
    reason?: string;
}
export declare function resolveAgentInstallPlan(agentId: LocalAgentId, installHint?: string): InstallPlan;
export declare function getAgentInstallMode(agentId: LocalAgentId, installHint?: string): AgentInstallMode;
export interface AgentInstallerRunner {
    (opts: {
        command: string;
        args: string[];
        signal?: AbortSignal;
    }): Promise<{
        ok: boolean;
        output: string;
        error?: string;
    }>;
}
export interface InstallLocalAgentOptions {
    installHint?: string;
    timeoutMs?: number;
    runner?: AgentInstallerRunner;
    which?: (cmd: string, signal?: AbortSignal) => Promise<string | undefined>;
}
export declare function installLocalAgentCli(agentId: LocalAgentId, options?: InstallLocalAgentOptions): Promise<AgentInstallResult>;
//# sourceMappingURL=installer.d.ts.map