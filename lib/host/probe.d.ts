import { type AgentHealthState, type LocalAgentId, type LocalAgentProbeStatus, type LocalAgentStatusReport } from '../shared/protocol.js';
import { type LocalAgentAdapter } from './adapters/base.js';
export declare const LIVE_TEST_TIMEOUT_MS = 25000;
export declare const DEFAULT_PROBE_CACHE_TTL_MS: number;
export interface ProbeServiceOptions {
    timeoutMs?: number;
    cacheTtlMs?: number;
    liveTestTimeoutMs?: number;
}
export interface LiveConnectivityTestOptions {
    cwd?: string;
    model?: string;
    envPrefixes?: readonly string[];
    timeoutMs?: number;
}
export type LiveTestOptionsResolver = (agentId: LocalAgentId) => LiveConnectivityTestOptions | undefined;
/**
 * Runs bounded-timeout health probes AND live end-to-end connectivity verification
 * across all registered local agent adapters.
 * Never reads or persists any third-party credentials.
 */
export declare class LocalAgentProbeService {
    private readonly timeoutMs;
    private readonly cacheTtlMs;
    private readonly liveTestTimeoutMs;
    private cached?;
    private inFlightProbeAll?;
    constructor(options?: ProbeServiceOptions);
    getCached(): LocalAgentStatusReport | undefined;
    private upsertCachedStatus;
    /**
     * Synchronize a runtime execution outcome (e.g., AUTH_REQUIRED or SPAWN_FAILED during
     * actual delegation) back into the cached probe report so UI & pickers never keep
     * showing a stale `ready` badge after a failed execution.
     */
    markAgentHealth(agentId: LocalAgentId, state: AgentHealthState, diagnostic?: string): LocalAgentProbeStatus | undefined;
    /**
     * Probe all adapters AND live-test every adapter that passes static probing (`state === 'ready'`),
     * in parallel, so automatic probing guarantees real end-to-end execution readiness.
     */
    probeAll(adapters: readonly LocalAgentAdapter[], force?: boolean, resolveTestOptions?: LiveTestOptionsResolver): Promise<LocalAgentStatusReport>;
    /**
     * Probe and live-verify a single adapter without re-probing all other agents,
     * updating the cached report in place if present.
     */
    probeSingleAndUpdateCache(adapter: LocalAgentAdapter, options?: LiveConnectivityTestOptions): Promise<LocalAgentProbeStatus>;
    /**
     * End-to-end connectivity & authentication test for a single adapter.
     * Runs static probe first; if it reports `ready`, executes a bounded read-only
     * smoke prompt via `adapter.run()` using the exact same `buildSanitizedEnv()`
     * environment as real delegation so both automatic probe and manual test match
     * real `$`/`¥` execution.
     */
    testSingleAndUpdateCache(adapter: LocalAgentAdapter, options?: LiveConnectivityTestOptions): Promise<LocalAgentProbeStatus>;
    private runLiveConnectivityTest;
    probeOne(adapter: LocalAgentAdapter): Promise<LocalAgentProbeStatus>;
}
//# sourceMappingURL=probe.d.ts.map