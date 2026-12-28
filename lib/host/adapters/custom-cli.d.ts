import type { AgentCapabilities, CustomAgentConfig, LocalAgentId, LocalAgentProbeStatus } from '../../shared/protocol.js';
import { type AdapterRunInput, type AdapterRunOutcome, type LocalAgentAdapter } from './base.js';
export declare class CustomCliAdapter implements LocalAgentAdapter {
    private readonly config;
    readonly id: LocalAgentId;
    readonly displayName: string;
    readonly capabilities: AgentCapabilities;
    constructor(config: CustomAgentConfig);
    probe(signal: AbortSignal): Promise<LocalAgentProbeStatus>;
    run(input: AdapterRunInput): Promise<AdapterRunOutcome>;
}
//# sourceMappingURL=custom-cli.d.ts.map