import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { MultiAgentComparisonReport } from '../shared/compare.js'
import {
  getAgentModelSuggestions,
  normalizeConfiguredModel,
  type AgentLoginLaunchResult,
  type DiscoveredModelsResult,
  type ModelConfigLaunchResult,
} from '../shared/models.js'
import { BUILTIN_CUSTOM_AGENT_PRESETS, toCustomAgentConfig } from '../shared/presets.js'
import type {
  AgentInstallResult,
  ApprovalDecision,
  BridgeInstallResult,
  DelegationRunSnapshot,
  ExplicitDelegationMetadata,
  LocalAgentId,
  LocalAgentProbeStatus,
  LocalAgentSettings,
  LocalAgentStatusReport,
  PollEventsResult,
} from '../shared/protocol.js'
import { AntigravityAdapter } from './adapters/antigravity.js'
import { isAuthErrorText, type LocalAgentAdapter } from './adapters/base.js'
import { ClaudeAdapter } from './adapters/claude.js'
import { CodexAdapter } from './adapters/codex.js'
import { CursorAdapter } from './adapters/cursor.js'
import { CustomCliAdapter } from './adapters/custom-cli.js'
import { DoubaoAdapter } from './adapters/doubao.js'
import { QwenAdapter } from './adapters/qwen.js'
import { WorkBuddyAdapter } from './adapters/workbuddy.js'
import { DefaultBridgeRuntime, type BridgeRuntime } from './bridge-runtime.js'
import { installDelegationContext } from './context.js'
import { installLocalAgentCli, type InstallLocalAgentOptions } from './installer.js'
import { LocalAgentManager } from './manager.js'
import { discoverLocalAgentModels, launchLocalAgentLogin, launchLocalAgentModelConfig } from './model-config.js'
import { LocalAgentProbeService } from './probe.js'
import { collectLocalAgentQuota } from './quota.js'
import { resolveProfileDirectory } from './profile.js'
import { createLocalAgentToolDefinition, registerLocalAgentTool } from './tool.js'

export interface AgentDelegateRemoteOptions {
  profileDir?: string
  bridgeRuntime?: BridgeRuntime
  adapters?: LocalAgentAdapter[]
  probeTimeoutMs?: number
  approvalTimeoutMs?: number
  installOptions?: InstallLocalAgentOptions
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
  private readonly installOptions?: InstallLocalAgentOptions

  constructor(ctx: Context, config?: AgentDelegateRemoteOptions) {
    super(ctx, 'agentDelegate')
    this.installOptions = config?.installOptions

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
      ...BUILTIN_CUSTOM_AGENT_PRESETS.map(
        preset => new CustomCliAdapter(toCustomAgentConfig(preset), { builtin: true }),
      ),
    ]
    for (const adapter of initialAdapters) {
      adapterMap.set(adapter.id, adapter)
    }

    this.manager = new LocalAgentManager({
      profileDir,
      adapters: adapterMap,
      approvalTimeoutMs: config?.approvalTimeoutMs,
      onRunFinished: (result) => {
        if (result.status === 'completed') {
          const cached = this.probeService.getCached()?.agents.find(a => a.id === result.agent)
          if (cached && (cached.state === 'needs-auth' || cached.state === 'unavailable')) {
            this.probeService.markAgentHealth(result.agent, 'ready')
          }
          return
        }
        if (result.status === 'failed') {
          if (result.errorCode === 'AUTH_REQUIRED' || isAuthErrorText(result.error)) {
            this.probeService.markAgentHealth(result.agent, 'needs-auth', result.error)
          } else if (result.errorCode === 'SPAWN_FAILED') {
            this.probeService.markAgentHealth(result.agent, 'unavailable', result.error)
          }
        }
      },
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
    const desiredIds = new Set<LocalAgentId>()
    for (const cfg of settings.customAgents) {
      const bareId = cfg.id.startsWith('custom:') ? cfg.id.slice('custom:'.length) : cfg.id
      // Skip legacy saved preset entries when the same agent is already registered as a built-in
      if (this.manager.getAdapter(bareId as LocalAgentId)) {
        continue
      }
      const adapter = new CustomCliAdapter(cfg)
      desiredIds.add(adapter.id)
      this.manager.registerAdapter(adapter)
    }
    for (const existing of this.manager.listAdapters()) {
      if (existing.id.startsWith('custom:') && !desiredIds.has(existing.id)) {
        this.manager.unregisterAdapter(existing.id)
      }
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

  private async enrichProbeStatus(
    status: LocalAgentProbeStatus,
    forceQuota: boolean = false,
  ): Promise<LocalAgentProbeStatus> {
    const settings = this.manager.getSettings()
    const configuredModel = normalizeConfiguredModel(settings.agentModels?.[status.id])
    const availableModels = getAgentModelSuggestions(
      status.id,
      settings.agentModelPresets?.[status.id],
      status.defaultModel,
      configuredModel,
    )
    const quota = status.quota ?? await collectLocalAgentQuota(status, this.manager.listRuns(), { force: forceQuota })
    return {
      ...status,
      configuredModel,
      availableModels,
      quota,
    }
  }

  private getLiveTestOptions(agentId: LocalAgentId) {
    const settings = this.manager.getSettings()
    const customCfg = agentId.startsWith('custom:')
      ? settings.customAgents.find(c => {
          const fullId = c.id.startsWith('custom:') ? c.id : `custom:${c.id}`
          return fullId === agentId
        })
      : undefined
    return {
      model: normalizeConfiguredModel(settings.agentModels?.[agentId]),
      envPrefixes: customCfg?.envPrefixes ?? [],
    }
  }

  @Remote
  async probeLocalAgents(force?: boolean): Promise<LocalAgentStatusReport> {
    const forceFlag = force ?? false
    const report = await this.probeService.probeAll(
      this.manager.listAdapters(),
      forceFlag,
      (id) => this.getLiveTestOptions(id),
    )
    const agents = await Promise.all(report.agents.map(a => this.enrichProbeStatus(a, forceFlag)))
    return {
      ...report,
      agents,
    }
  }

  @Remote
  async probeLocalAgent(agentId: LocalAgentId): Promise<LocalAgentProbeStatus> {
    const adapter = this.manager.getAdapter(agentId)
    if (!adapter) {
      return {
        id: agentId,
        displayName: agentId,
        state: 'unavailable',
        bridgeTier: 'native-fallback',
        capabilities: { streaming: false, resume: false, approvalBridge: false, readonlySandbox: false },
        diagnostic: `Unknown local agent: ${agentId}`,
        probedAt: new Date().toISOString(),
        latencyMs: 0,
      }
    }
    const status = await this.probeService.probeSingleAndUpdateCache(
      adapter,
      this.getLiveTestOptions(agentId),
    )
    return this.enrichProbeStatus(status, true)
  }

  @Remote
  async testLocalAgent(agentId: LocalAgentId): Promise<LocalAgentProbeStatus> {
    const adapter = this.manager.getAdapter(agentId)
    if (!adapter) {
      return {
        id: agentId,
        displayName: agentId,
        state: 'unavailable',
        bridgeTier: 'native-fallback',
        capabilities: { streaming: false, resume: false, approvalBridge: false, readonlySandbox: false },
        diagnostic: `Unknown local agent: ${agentId}`,
        probedAt: new Date().toISOString(),
        latencyMs: 0,
      }
    }
    const status = await this.probeService.testSingleAndUpdateCache(
      adapter,
      this.getLiveTestOptions(agentId),
    )
    return this.enrichProbeStatus(status, true)
  }

  @Remote
  async discoverLocalAgentModels(agentId: LocalAgentId): Promise<DiscoveredModelsResult> {
    return discoverLocalAgentModels(agentId)
  }

  @Remote
  async launchLocalAgentModelConfig(
    agentId: LocalAgentId,
    target?: 'terminal' | 'config-file',
  ): Promise<ModelConfigLaunchResult> {
    return launchLocalAgentModelConfig(agentId, target ?? 'terminal')
  }

  @Remote
  async launchLocalAgentLogin(agentId: LocalAgentId): Promise<AgentLoginLaunchResult> {
    return launchLocalAgentLogin(agentId)
  }

  @Remote
  async installLocalAgent(agentId: LocalAgentId): Promise<AgentInstallResult> {
    const customCfg = this.manager.getSettings().customAgents.find(
      c => c.id === agentId || `custom:${c.id}` === agentId,
    )
    return installLocalAgentCli(agentId, {
      ...this.installOptions,
      installHint: customCfg?.installHint,
    })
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
  async compareLocalAgentRuns(runIds?: string[], sessionId?: string): Promise<MultiAgentComparisonReport> {
    return this.manager.compareRuns(runIds, sessionId || undefined)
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
    if (!meta.lockedAgent && !meta.cwd && !meta.permissionMode && meta.resumeSession === undefined && !meta.model) {
      this.sessionMeta.delete(sessionId)
    } else {
      this.sessionMeta.set(sessionId, meta)
    }
    return { ok: true }
  }
}
