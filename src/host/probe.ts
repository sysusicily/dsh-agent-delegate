import {
  PROBE_TIMEOUT_MS,
  type LocalAgentProbeStatus,
  type LocalAgentStatusReport,
} from '../shared/protocol.js'
import type { LocalAgentAdapter } from './adapters/base.js'

export interface ProbeServiceOptions {
  timeoutMs?: number
  cacheTtlMs?: number
}

/**
 * Runs bounded-timeout health probes across all registered local agent adapters.
 * Never reads or persists any third-party credentials.
 */
export class LocalAgentProbeService {
  private readonly timeoutMs: number
  private readonly cacheTtlMs: number
  private cached?: { report: LocalAgentStatusReport; cachedAt: number }

  constructor(options: ProbeServiceOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS
    this.cacheTtlMs = options.cacheTtlMs ?? 30_000
  }

  getCached(): LocalAgentStatusReport | undefined {
    return this.cached?.report
  }

  async probeAll(adapters: readonly LocalAgentAdapter[], force = false): Promise<LocalAgentStatusReport> {
    if (!force && this.cached && Date.now() - this.cached.cachedAt < this.cacheTtlMs) {
      return this.cached.report
    }

    const agents = await Promise.all(adapters.map(adapter => this.probeOne(adapter)))
    const report: LocalAgentStatusReport = {
      probedAt: new Date().toISOString(),
      agents,
    }
    this.cached = { report, cachedAt: Date.now() }
    return report
  }

  async probeOne(adapter: LocalAgentAdapter): Promise<LocalAgentProbeStatus> {
    const controller = new AbortController()
    const started = Date.now()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    timer.unref?.()

    try {
      const result = await Promise.race<LocalAgentProbeStatus>([
        adapter.probe(controller.signal),
        new Promise<LocalAgentProbeStatus>(resolve => {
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
            })
          }, { once: true })
        }),
      ])
      return result
    } catch (err) {
      return {
        id: adapter.id,
        displayName: adapter.displayName,
        state: 'unavailable',
        bridgeTier: 'native-fallback',
        capabilities: adapter.capabilities,
        diagnostic: err instanceof Error ? err.message : String(err),
        probedAt: new Date().toISOString(),
        latencyMs: Date.now() - started,
      }
    } finally {
      clearTimeout(timer)
    }
  }
}
