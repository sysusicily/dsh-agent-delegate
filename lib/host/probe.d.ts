import { type LocalAgentProbeStatus, type LocalAgentStatusReport } from '../shared/protocol.js';
import type { LocalAgentAdapter } from './adapters/base.js';
export interface ProbeServiceOptions {
    timeoutMs?: number;
    cacheTtlMs?: number;
}
/**
 * Runs bounded-timeout health probes across all registered local agent adapters.
 * Never reads or persists any third-party credentials.
 */
export declare class LocalAgentProbeService {
    private readonly timeoutMs;
    private readonly cacheTtlMs;
    private cached?;
    constructor(options?: ProbeServiceOptions);
    getCached(): LocalAgentStatusReport | undefined;
    probeAll(adapters: readonly LocalAgentAdapter[], force?: boolean): Promise<LocalAgentStatusReport>;
    probeOne(adapter: LocalAgentAdapter): Promise<LocalAgentProbeStatus>;
}
//# sourceMappingURL=probe.d.ts.map