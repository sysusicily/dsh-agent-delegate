import { tmpdir } from 'node:os';
import { PROBE_TIMEOUT_MS, } from '../shared/protocol.js';
import { isAuthErrorText } from './adapters/base.js';
import { getAgentInstallMode } from './installer.js';
import { buildSanitizedEnv } from './sandbox.js';
const ANSI_ESCAPE_RE = /\x1B\[[0-9;]*[a-zA-Z]/g;
export const LIVE_TEST_TIMEOUT_MS = 25_000;
export const DEFAULT_PROBE_CACHE_TTL_MS = 5 * 60_000;
function compactDiagnostic(raw, maxLen = 180) {
    const clean = (raw ?? '')
        .replace(ANSI_ESCAPE_RE, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!clean)
        return '';
    return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}
/**
 * Runs bounded-timeout health probes AND live end-to-end connectivity verification
 * across all registered local agent adapters.
 * Never reads or persists any third-party credentials.
 */
export class LocalAgentProbeService {
    timeoutMs;
    cacheTtlMs;
    liveTestTimeoutMs;
    cached;
    inFlightProbeAll;
    constructor(options = {}) {
        this.timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
        this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_PROBE_CACHE_TTL_MS;
        this.liveTestTimeoutMs = options.liveTestTimeoutMs ?? LIVE_TEST_TIMEOUT_MS;
    }
    getCached() {
        return this.cached?.report;
    }
    upsertCachedStatus(status) {
        if (!this.cached)
            return;
        const idx = this.cached.report.agents.findIndex(a => a.id === status.id);
        const nextAgents = [...this.cached.report.agents];
        if (idx >= 0)
            nextAgents[idx] = status;
        else
            nextAgents.push(status);
        this.cached = {
            report: {
                probedAt: new Date().toISOString(),
                agents: nextAgents,
            },
            cachedAt: Date.now(),
        };
    }
    /**
     * Synchronize a runtime execution outcome (e.g., AUTH_REQUIRED or SPAWN_FAILED during
     * actual delegation) back into the cached probe report so UI & pickers never keep
     * showing a stale `ready` badge after a failed execution.
     */
    markAgentHealth(agentId, state, diagnostic) {
        if (!this.cached)
            return undefined;
        const existing = this.cached.report.agents.find(a => a.id === agentId);
        if (!existing)
            return undefined;
        const updated = {
            ...existing,
            state,
            diagnostic: state === 'ready' ? undefined : (compactDiagnostic(diagnostic) || existing.diagnostic),
            probedAt: new Date().toISOString(),
        };
        this.upsertCachedStatus(updated);
        return updated;
    }
    /**
     * Probe all adapters AND live-test every adapter that passes static probing (`state === 'ready'`),
     * in parallel, so automatic probing guarantees real end-to-end execution readiness.
     */
    async probeAll(adapters, force = false, resolveTestOptions) {
        if (!force && this.cached && Date.now() - this.cached.cachedAt < this.cacheTtlMs) {
            return this.cached.report;
        }
        if (!force && this.inFlightProbeAll) {
            return this.inFlightProbeAll;
        }
        const work = (async () => {
            const agents = await Promise.all(adapters.map(async (adapter) => {
                const base = await this.probeOne(adapter);
                if (base.state !== 'ready')
                    return base;
                return this.runLiveConnectivityTest(adapter, base, resolveTestOptions?.(adapter.id));
            }));
            const report = {
                probedAt: new Date().toISOString(),
                agents,
            };
            this.cached = { report, cachedAt: Date.now() };
            return report;
        })();
        if (!force) {
            this.inFlightProbeAll = work;
        }
        try {
            return await work;
        }
        finally {
            if (this.inFlightProbeAll === work) {
                this.inFlightProbeAll = undefined;
            }
        }
    }
    /**
     * Probe and live-verify a single adapter without re-probing all other agents,
     * updating the cached report in place if present.
     */
    async probeSingleAndUpdateCache(adapter, options) {
        return this.testSingleAndUpdateCache(adapter, options);
    }
    /**
     * End-to-end connectivity & authentication test for a single adapter.
     * Runs static probe first; if it reports `ready`, executes a bounded read-only
     * smoke prompt via `adapter.run()` using the exact same `buildSanitizedEnv()`
     * environment as real delegation so both automatic probe and manual test match
     * real `$`/`¥` execution.
     */
    async testSingleAndUpdateCache(adapter, options = {}) {
        const base = await this.probeOne(adapter);
        if (base.state !== 'ready') {
            this.upsertCachedStatus(base);
            return base;
        }
        const verified = await this.runLiveConnectivityTest(adapter, base, options);
        this.upsertCachedStatus(verified);
        return verified;
    }
    async runLiveConnectivityTest(adapter, base, options = {}) {
        const started = Date.now();
        const timeoutMs = options.timeoutMs ?? this.liveTestTimeoutMs;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        timer.unref?.();
        let verifiedByDelta = false;
        const env = buildSanitizedEnv(adapter.id, process.env, [], options.envPrefixes ?? []);
        const cwd = options.cwd ?? tmpdir();
        try {
            const outcome = await adapter.run({
                runId: `test_${adapter.id}_${Date.now()}`,
                prompt: 'Reply with OK only.',
                cwd,
                permissionMode: 'readonly',
                model: options.model,
                env,
                signal: controller.signal,
                emit: (ev) => {
                    if (ev.type === 'message.delta' && ev.text.trim().length > 0 && !verifiedByDelta) {
                        // Receiving real assistant text proves binary, flags, transport, and backend auth all work.
                        // Short-circuit teardown immediately to keep automatic live probing fast.
                        verifiedByDelta = true;
                        controller.abort();
                    }
                },
                requestApproval: async () => ({
                    decision: 'deny',
                    reason: 'Connectivity test runs strictly read-only.',
                }),
            });
            const latencyMs = Date.now() - started;
            const probedAt = new Date().toISOString();
            if (outcome.status === 'completed' || verifiedByDelta) {
                return {
                    ...base,
                    state: 'ready',
                    diagnostic: undefined,
                    probedAt,
                    latencyMs,
                };
            }
            if ((outcome.status === 'aborted' || outcome.status === 'timeout') && controller.signal.aborted) {
                return {
                    ...base,
                    state: 'unavailable',
                    diagnostic: `实测连通超时（>${Math.round(timeoutMs / 1000)}s 无响应），请检查网络代理或登录态`,
                    probedAt,
                    latencyMs,
                };
            }
            const rawErr = outcome.error || outcome.summary || '实测执行失败';
            const isAuthFailure = outcome.errorCode === 'AUTH_REQUIRED' || isAuthErrorText(rawErr);
            return {
                ...base,
                state: isAuthFailure ? 'needs-auth' : 'unavailable',
                diagnostic: compactDiagnostic(rawErr) || (isAuthFailure ? '实测鉴权失败，请重新登录' : '实测连通失败'),
                probedAt,
                latencyMs,
            };
        }
        catch (err) {
            if (verifiedByDelta) {
                return {
                    ...base,
                    state: 'ready',
                    diagnostic: undefined,
                    probedAt: new Date().toISOString(),
                    latencyMs: Date.now() - started,
                };
            }
            const rawErr = err instanceof Error ? err.message : String(err);
            const isAuthFailure = isAuthErrorText(rawErr);
            return {
                ...base,
                state: isAuthFailure ? 'needs-auth' : 'unavailable',
                diagnostic: compactDiagnostic(rawErr) || '实测连通失败',
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - started,
            };
        }
        finally {
            clearTimeout(timer);
        }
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
                            installMode: getAgentInstallMode(adapter.id),
                            capabilities: adapter.capabilities,
                            diagnostic: `Probe timed out (> ${this.timeoutMs}ms)`,
                            probedAt: new Date().toISOString(),
                            latencyMs: Date.now() - started,
                        });
                    }, { once: true });
                }),
            ]);
            return {
                ...result,
                installMode: result.installMode ?? getAgentInstallMode(result.id, result.installHint),
            };
        }
        catch (err) {
            return {
                id: adapter.id,
                displayName: adapter.displayName,
                state: 'unavailable',
                bridgeTier: 'native-fallback',
                installMode: getAgentInstallMode(adapter.id),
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