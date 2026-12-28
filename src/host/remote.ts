import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  ApprovalDecision,
  BridgeInstallResult,
  DelegationRunSnapshot,
  ExplicitDelegationMetadata,
  LocalAgentId,
  LocalAgentSettings,
  LocalAgentStatusReport,
  PollEventsResult,
} from '../shared/protocol.js'
import { AntigravityAdapter } from './adapters/antigravity.js'
import type { LocalAgentAdapter } from './adapters/base.js'
import { ClaudeAdapter } from './adapters/claude.js'
import { CodexAdapter } from './adapters/codex.js'
import { CursorAdapter } from './adapters/cursor.js'
import { CustomCliAdapter } from './adapters/custom-cli.js'
import { DoubaoAdapter } from './adapters/doubao.js'
import { QwenAdapter } from './adapters/qwen.js'
import { WorkBuddyAdapter } from './adapters/workbuddy.js'
import { DefaultBridgeRuntime, type BridgeRuntime } from './bridge-runtime.js'
import { installDelegationContext } from './context.js'
import { LocalAgentManager } from './manager.js'
import { LocalAgentProbeService } from './probe.js'
import { resolveProfileDirectory } from './profile.js'
import { createLocalAgentToolDefinition, registerLocalAgentTool } from './tool.js'

export interface AgentDelegateRemoteOptions {
  profileDir?: string
  bridgeRuntime?: BridgeRuntime
  adapters?: LocalAgentAdapter[]
  probeTimeoutMs?: number
  approvalTimeoutMs?: number
}

/**
 * Host Typert Remote service (`remote.agentDelegate`) for `@sysusicily/dsh-agent-delegate`.
 * Mounts all 7 specification RPC methods, registers `delegate_local_agent`, and installs
 * the explicit-only `agent/pre-step` routing hook.
 */
export class AgentDelegateRemote extends TypertRemoteService {
  readonly manager: LocalAgentManager
  readonly bridgeRuntime: BridgeRuntime
  readonly probeService: LocalAgentProbeService
  private readonly sessionMeta = new Map<string, ExplicitDelegationMetadata>()
  private readonly cleanups: (() => void)[] = []

  constructor(ctx: Context, config?: AgentDelegateRemoteOptions) {
    super(ctx, 'agentDelegate')

    const profileDir = config?.profileDir ?? resolveProfileDirectory(ctx)
    this.bridgeRuntime = config?.bridgeRuntime ?? new DefaultBridgeRuntime({ profileDir })
    this.probeService = new LocalAgentProbeService({ timeoutMs: config?.probeTimeoutMs })

    const adapterMap = new Map<LocalAgentId, LocalAgentAdapter>()
    const initialAdapters: LocalAgentAdapter[] = config?.adapters ?? [
      new WorkBuddyAdapter(),
      new ClaudeAdapter({ bridgeRuntime: this.bridgeRuntime }),
      new CodexAdapter({ bridgeRuntime: this.bridgeRuntime }),
      new CursorAdapter(),
      new AntigravityAdapter(),
      new QwenAdapter(),
      new DoubaoAdapter(),
    ]
    for (const adapter of initialAdapters) {
      adapterMap.set(adapter.id, adapter)
    }

    this.manager = new LocalAgentManager({
      profileDir,
      adapters: adapterMap,
      approvalTimeoutMs: config?.approvalTimeoutMs,
    })

    // Sync any persisted custom agents from settings
    this.syncCustomAdapters(this.manager.getSettings())

    // Register `delegate_local_agent` host tool (immediately if available, or lazily once `tools` injects)
    const toolDef = createLocalAgentToolDefinition(this.manager)
    const unregisterTool = registerLocalAgentTool(ctx, toolDef)
    if (unregisterTool) {
      this.cleanups.push(unregisterTool)
    } else if (typeof (ctx as { inject?: unknown }).inject === 'function') {
      let registered = false
      ;(ctx as { inject(deps: string[], cb: (subCtx: Context) => void): void }).inject(['tools'], (toolsCtx) => {
        if (registered) return
        const unreg = registerLocalAgentTool(toolsCtx, toolDef)
        if (unreg) {
          registered = true
          this.cleanups.push(unreg)
        }
      })
    }

    // Install explicit-only `agent/pre-step` routing hook
    const unregisterPreStep = installDelegationContext(ctx, {
      getKnownAgentIds: () => new Set(this.manager.listAdapters().map(a => a.id)),
      getSessionMeta: (sessionId) => this.sessionMeta.get(sessionId),
    })
    if (unregisterPreStep) this.cleanups.push(unregisterPreStep)

    // Ensure all active child process trees are cleaned up on plugin dispose
    if (typeof (ctx as { on?: unknown }).on === 'function') {
      ;(ctx as { on(event: string, cb: () => void): void }).on('dispose', () => {
        this.dispose()
      })
    }
  }

  private syncCustomAdapters(settings: LocalAgentSettings): void {
    for (const cfg of settings.customAgents) {
      const adapter = new CustomCliAdapter(cfg)
      this.manager.registerAdapter(adapter)
    }
  }

  dispose(): void {
    this.manager.disposeAll()
    for (const fn of this.cleanups.splice(0)) {
      try {
        fn()
      } catch {
        // Ignore cleanup errors during dispose
      }
    }
  }

  @Remote
  async probeLocalAgents(force?: boolean): Promise<LocalAgentStatusReport> {
    return this.probeService.probeAll(this.manager.listAdapters(), force ?? false)
  }

  @Remote
  async installLocalAgentBridge(agentId: LocalAgentId): Promise<BridgeInstallResult> {
    const t0 = Date.now()
    const resolution = await this.bridgeRuntime.install(agentId)
    const ok = resolution.tier === 'bundled-acp' || resolution.tier === 'managed-acp'
    return {
      agentId,
      ok,
      resolution,
      error: ok ? undefined : resolution.reason,
      durationMs: Date.now() - t0,
    }
  }

  @Remote
  async listLocalAgentRuns(sessionId?: string): Promise<DelegationRunSnapshot[]> {
    return this.manager.listRuns(sessionId || undefined)
  }

  @Remote
  async pollLocalAgentEvents(runId: string, afterSeq?: number): Promise<PollEventsResult> {
    return this.manager.pollEvents(runId, afterSeq ?? 0)
  }

  @Remote
  async resolveLocalAgentApproval(
    runId: string,
    approvalId: string,
    decision: ApprovalDecision | ApprovalDecision['decision'],
  ): Promise<{ ok: boolean; error?: string }> {
    const normalized: ApprovalDecision =
      typeof decision === 'string' ? { decision } : decision
    return this.manager.resolveApproval(runId, approvalId, normalized)
  }

  @Remote
  async cancelLocalAgentRun(runId: string): Promise<{ ok: boolean; status?: 'aborted'; error?: string }> {
    return this.manager.cancelRun(runId)
  }

  @Remote
  async saveLocalAgentConfig(config: Partial<LocalAgentSettings>): Promise<LocalAgentSettings> {
    const saved = this.manager.saveSettings(config)
    this.syncCustomAdapters(saved)
    return saved
  }

  @Remote
  async getLocalAgentConfig(): Promise<LocalAgentSettings> {
    return this.manager.getSettings()
  }

  @Remote
  async extendLocalAgentTimeout(runId: string, extraSeconds?: number): Promise<{ ok: boolean; error?: string }> {
    return this.manager.extendTimeout(runId, extraSeconds ?? 300)
  }

  @Remote
  async readLocalAgentRunLog(runId: string): Promise<string> {
    return this.manager.readRunRawLog(runId)
  }

  @Remote
  async mergeLocalAgentWorktree(runId: string): Promise<{ ok: boolean; error?: string }> {
    return this.manager.mergeWorktree(runId)
  }

  @Remote
  async setSessionDelegationMeta(sessionId: string, meta: ExplicitDelegationMetadata): Promise<{ ok: boolean }> {
    if (!sessionId) return { ok: false }
    if (!meta.lockedAgent && !meta.cwd && !meta.permissionMode && meta.resumeSession === undefined) {
      this.sessionMeta.delete(sessionId)
    } else {
      this.sessionMeta.set(sessionId, meta)
    }
    return { ok: true }
  }
}
