import { PROBE_TIMEOUT_MS, } from '../shared/protocol.js';
/**
 * Runs bounded-timeout health probes across all registered local agent adapters.
 * Never reads or persists any third-party credentials.
 */
export class LocalAgentProbeService {
    timeoutMs;
    cacheTtlMs;
    cached;
    constructor(options = {}) {
        this.timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
        this.cacheTtlMs = options.cacheTtlMs ?? 30_000;
    }
    getCached() {
        return this.cached?.report;
    }
    async probeAll(adapters, force = false) {
        if (!force && this.cached && Date.now() - this.cached.cachedAt < this.cacheTtlMs) {
            return this.cached.report;
        }
        const agents = await Promise.all(adapters.map(adapter => this.probeOne(adapter)));
        const report = {
            probedAt: new Date().toISOString(),
            agents,
        };
        this.cached = { report, cachedAt: Date.now() };
        return report;
    }
    async probeOne(adapter) {
        const controller = new AbortController();
        const started = Date.now();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        timer.unref?.();
        try {
            const result = await Promise.race([
                adapter.probe(controller.signal),
                new Promise(resolve => {
                    controller.signal.addEventListener('abort', () => {
                        resolve({
                            id: adapter.id,
                            displayName: adapter.displayName,
                            state: 'unavailable',
                            bridgeTier: 'native-fallback',
                            capabilities: adapter.capabilities,
                            diagnostic: `Probe timed out (> ${this.timeoutMs}ms)`,
                            probedAt: new Date().toISOString(),
                            latencyMs: Date.now() - started,
                        });
                    }, { once: true });
                }),
            ]);
            return result;
        }
        catch (err) {
            return {
                id: adapter.id,
                displayName: adapter.displayName,
                state: 'unavailable',
                bridgeTier: 'native-fallback',
                capabilities: adapter.capabilities,
                diagnostic: err instanceof Error ? err.message : String(err),
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - started,
            };
        }
        finally {
            clearTimeout(timer);
        }
    }
}
//# sourceMappingURL=probe.js.map