/**
 * Cross-runtime protocol contracts shared between Host (`src/host/`) and Shell (`src/shell/`).
 * Shell modules MUST import shared types exclusively from here and NEVER import `src/host/`.
 */

export type BuiltinLocalAgentId =
  | 'workbuddy'
  | 'claude'
  | 'codex'
  | 'cursor'
  | 'antigravity'
  | 'qwen'
  | 'doubao'
  | 'gemini'
  | 'opencode'
  | 'aider'
export type LocalAgentId = BuiltinLocalAgentId | 'custom' | `custom:${string}`

export type PermissionMode = 'readonly' | 'approve' | 'auto'

export type AgentHealthState = 'ready' | 'needs-auth' | 'not-installed' | 'unavailable'

export type BridgeTier = 'bundled-acp' | 'managed-acp' | 'native-fallback'

export type BridgeResolution =
  | { tier: 'bundled-acp'; entryPath: string; version: string; packageName?: string }
  | { tier: 'managed-acp'; entryPath: string; version: string; packageName?: string }
  | { tier: 'native-fallback'; reason: string; installablePackage?: string }

export interface BridgeInstallResult {
  agentId: LocalAgentId
  ok: boolean
  resolution: BridgeResolution
  error?: string
  durationMs: number
}

export interface AgentCapabilities {
  streaming: boolean
  resume: boolean
  approvalBridge: boolean
  readonlySandbox: boolean
}

export type AgentInstallMode = 'direct' | 'agent-chat'

export interface AgentInstallResult {
  agentId: LocalAgentId
  ok: boolean
  mode: AgentInstallMode
  command?: string
  output?: string
  error?: string
  /** When true, the UI should hand off installation to a DSH Agent chat task. */
  fallbackToAgent?: boolean
  durationMs: number
}

export interface AgentQuotaWindow {
  /** Short human-readable window title (e.g., "5h 窗口", "7 天窗口", "今日额度", "30 天消耗"). */
  label: string
  /** Percentage of quota already consumed (0–100) when a bounded cap is known. */
  usedPercent?: number
  /** Percentage of quota remaining (0–100) when a bounded cap is known. */
  remainingPercent?: number
  /** Concise formatted readout (e.g., "剩余 82%", "12 / 1,000 次", "12.4k tokens · $0.08"). */
  valueText: string
  /** Optional reset timestamp or formatted reset hint (e.g., "14:30 重置"). */
  resetsAt?: string
  tone?: 'ok' | 'warn' | 'danger' | 'neutral'
}

export interface AgentQuotaInfo {
  /** Subscription or billing mode badge (e.g., "Pro", "Google OAuth", "API Key 按量"). */
  planLabel?: string
  /** Primary quota / usage windows to display prominently on the card. */
  windows: AgentQuotaWindow[]
  source: 'native-quota' | 'native-stats' | 'session-tracked'
  /** Optional CLI slash command for viewing full billing details natively (e.g., "/usage"). */
  checkHint?: string
  updatedAt: string
}

export interface LocalAgentProbeStatus {
  id: LocalAgentId
  displayName: string
  state: AgentHealthState
  executablePath?: string
  version?: string
  defaultModel?: string
  /** User-configured default model override from plugin settings (undefined = follow agent local default). */
  configuredModel?: string
  /** Merged candidate model IDs available for quick selection in the UI. */
  availableModels?: string[]
  /** Optional friendly quota / usage snapshot when available for this CLI. */
  quota?: AgentQuotaInfo
  bridgeTier: BridgeTier
  bridgePackage?: string
  bridgeInstallable?: boolean
  installMode?: AgentInstallMode
  capabilities: AgentCapabilities
  installHint?: string
  loginHint?: string
  diagnostic?: string
  probedAt: string
  latencyMs: number
}

export interface LocalAgentStatusReport {
  probedAt: string
  agents: LocalAgentProbeStatus[]
}

export type ApprovalAction = 'write_file' | 'run_command' | 'outside_cwd'
export type ApprovalDecisionKind = 'allow' | 'allow_all' | 'deny'

export interface ApprovalDecision {
  decision: ApprovalDecisionKind
  reason?: string
}

export interface ApprovalPrompt {
  action: ApprovalAction
  summary: string
  detail: string
  destructive?: boolean
}

export interface RunMetrics {
  durationMs: number
  inputTokens?: number
  outputTokens?: number
  costUsd?: number
  filesChanged: number
}

export type RunStatus =
  | 'queued'
  | 'starting'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'aborted'
  | 'timeout'

export type TerminalRunStatus = 'completed' | 'failed' | 'aborted' | 'timeout'

export type UaepToolKind = 'read' | 'edit' | 'shell' | 'search' | 'mcp' | 'other'

export type UaepEventPayload =
  | { type: 'run.started'; model?: string; localSessionId?: string; bridgeTier?: BridgeTier; worktreePath?: string }
  | { type: 'thinking'; text: string; ephemeral?: boolean }
  | { type: 'tool.start'; callId: string; kind: UaepToolKind; title: string; inputPreview?: string }
  | { type: 'tool.end'; callId: string; ok: boolean; durationMs: number; outputPreview?: string; exitCode?: number }
  | { type: 'file.diff'; path: string; additions: number; deletions: number; patch?: string }
  | { type: 'approval.request'; approvalId: string; action: ApprovalAction; summary: string; detail: string; destructive?: boolean }
  | { type: 'approval.resolved'; approvalId: string; decision: ApprovalDecisionKind; reason?: string }
  | { type: 'message.delta'; text: string }
  | {
      type: 'run.finished'
      status: TerminalRunStatus
      summary: string
      error?: string
      errorCode?: string
      metrics: RunMetrics
    }

export type UaepEvent = UaepEventPayload & {
  seq: number
  ts: string
}

export interface FileDiffEntry {
  path: string
  additions: number
  deletions: number
  patch: string
  status?: 'added' | 'modified' | 'deleted' | 'renamed'
}

export interface PendingApprovalState {
  approvalId: string
  action: ApprovalAction
  summary: string
  detail: string
  destructive?: boolean
  requestedAt: string
}

export interface DelegationRunStep {
  id: string
  kind: 'thinking' | UaepToolKind | 'approval'
  title: string
  status: 'running' | 'done' | 'failed' | 'denied'
  durationMs?: number
  inputPreview?: string
  outputPreview?: string
  exitCode?: number
}

export interface DelegationRunSnapshot {
  runId: string
  sessionId?: string
  agent: LocalAgentId
  displayName: string
  prompt: string
  cwd: string
  permissionMode: PermissionMode
  status: RunStatus
  model?: string
  localSessionId?: string
  bridgeTier?: BridgeTier
  startedAt: string
  finishedAt?: string
  summary: string
  error?: string
  errorCode?: string
  metrics: RunMetrics
  steps: DelegationRunStep[]
  diffs: FileDiffEntry[]
  pendingApproval?: PendingApprovalState
  timeoutWarning?: {
    remainingSeconds: number
    warnedAt: string
  }
  worktreePath?: string
  worktreeBranch?: string
  baseCommit?: string
  logPath?: string
}

export interface DelegationRunResult extends DelegationRunSnapshot {
  status: TerminalRunStatus
}

export interface PollEventsResult {
  events: UaepEvent[]
  done: boolean
  cursor: number
  snapshot?: DelegationRunSnapshot
}

export type CustomAgentProtocol = 'acp' | 'ndjson' | 'plain-text'

export interface CustomAgentFieldMap {
  typeField?: string
  textField?: string
  toolNameField?: string
  sessionIdField?: string
}

export interface CustomAgentConfig {
  id: string
  displayName: string
  command: string
  args?: string[]
  probeArgs?: string[]
  resumeArgs?: string[]
  protocol: CustomAgentProtocol
  fieldMap?: CustomAgentFieldMap
  defaultModel?: string
  installHint?: string
  loginHint?: string
  /** Optional allowlisted environment variable prefixes for this custom agent. */
  envPrefixes?: string[]
}

export interface LocalAgentSettings {
  defaultPermissionMode: PermissionMode
  totalTimeoutSeconds: number
  idleTimeoutSeconds: number
  maxConcurrency: number
  autoInstallBridges: boolean
  enableWorktreeIsolation: boolean
  customAgents: CustomAgentConfig[]
  /** Optional per-agent default model override (agentId -> model string; omit or 'auto' for local default). */
  agentModels?: Record<string, string>
  /** Optional user-defined candidate model lists per agent (agentId -> model IDs). */
  agentModelPresets?: Record<string, string[]>
}

export const DEFAULT_LOCAL_AGENT_SETTINGS: LocalAgentSettings = {
  defaultPermissionMode: 'approve',
  totalTimeoutSeconds: 600,
  idleTimeoutSeconds: 120,
  maxConcurrency: 2,
  autoInstallBridges: false,
  enableWorktreeIsolation: false,
  customAgents: [],
  agentModels: {},
  agentModelPresets: {},
}

export interface DelegateToolArgs {
  agent: LocalAgentId
  prompt: string
  cwd?: string
  permissionMode?: PermissionMode
  resumeSession?: boolean
  model?: string
  timeoutSeconds?: number
}

export interface ExplicitDelegationMetadata {
  lockedAgent?: LocalAgentId | null
  cwd?: string
  permissionMode?: PermissionMode
  resumeSession?: boolean
  model?: string
}

export const LOCAL_AGENT_TOOL_NAME = 'delegate_local_agent' as const
export const MAX_EVENT_PREVIEW_BYTES = 4 * 1024
export const MAX_RENDER_CHARS = 4000
export const DEFAULT_APPROVAL_TIMEOUT_MS = 5 * 60 * 1000
export const PRE_TIMEOUT_WARNING_SECONDS = 30
export const TIMEOUT_EXTENSION_SECONDS = 300
export const PROBE_TIMEOUT_MS = 5000

export interface AgentVisualToken {
  accent: string
  soft: string
  line: string
  mark: string
}

export const AGENT_BRAND_TOKENS: Record<string, AgentVisualToken> = {
  dsh: { accent: '#11654f', soft: '#e1f3ea', line: '#bcdcc9', mark: 'D' },
  workbuddy: { accent: '#006eff', soft: '#eaf3ff', line: '#bdd7ff', mark: '⚡' },
  claude: { accent: '#c96442', soft: '#fdf1ec', line: '#efc9ba', mark: '🟠' },
  codex: { accent: '#0f8a6c', soft: '#e6f6f1', line: '#b4e2d5', mark: '🟢' },
  cursor: { accent: '#3b5bdb', soft: '#edf1fe', line: '#c5d1fa', mark: '🔵' },
  antigravity: { accent: '#6d4aff', soft: '#f2efff', line: '#d4c8ff', mark: '🟣' },
  qwen: { accent: '#615ced', soft: '#f0effe', line: '#cfcdfb', mark: '✦' },
  doubao: { accent: '#0084ff', soft: '#e8f4ff', line: '#b8dcff', mark: '◉' },
  gemini: { accent: '#1a73e8', soft: '#e8f0fe', line: '#aecbfa', mark: '✦' },
  opencode: { accent: '#0b7285', soft: '#e3fafc', line: '#99e9f2', mark: '⌘' },
  aider: { accent: '#2b8a3e', soft: '#ebfbee', line: '#b2f2bb', mark: '◈' },
  'custom:gemini': { accent: '#1a73e8', soft: '#e8f0fe', line: '#aecbfa', mark: '✦' },
  'custom:opencode': { accent: '#0b7285', soft: '#e3fafc', line: '#99e9f2', mark: '⌘' },
  'custom:aider': { accent: '#2b8a3e', soft: '#ebfbee', line: '#b2f2bb', mark: '◈' },
  custom: { accent: '#11654f', soft: '#eaf0ec', line: '#dce5e0', mark: '◆' },
}

export const STATUS_TOKENS = {
  warn: { fg: '#8a4b12', bg: '#fff5e8', line: '#ecd3b4' },
  danger: { fg: '#a63d2f', bg: '#f9ecea', line: '#ebc5bf' },
} as const

export function getAgentBrandToken(agentId: string): AgentVisualToken {
  return AGENT_BRAND_TOKENS[agentId] ?? AGENT_BRAND_TOKENS.custom
}

export function truncateUtf8Bytes(input: string, maxBytes: number): string {
  if (input.length === 0) return input
  const encoder = new TextEncoder()
  const bytes = encoder.encode(input)
  if (bytes.byteLength <= maxBytes) return input
  const suffix = '\n…[truncated]'
  const suffixBytes = encoder.encode(suffix).byteLength
  const budget = Math.max(0, maxBytes - suffixBytes)
  const decoder = new TextDecoder('utf-8', { fatal: false })
  return decoder.decode(bytes.slice(0, budget)).replace(/\uFFFD+$/, '') + suffix
}

export function formatCompactSummaryForDsh(result: DelegationRunResult): string {
  const lines: string[] = [
    `[${result.displayName} (${result.agent}) · ${result.status}]`,
    `Run ID: ${result.runId} | Duration: ${(result.metrics.durationMs / 1000).toFixed(1)}s | Files changed: ${result.metrics.filesChanged}`,
  ]
  if (result.localSessionId) {
    lines.push(`Local Session: ${result.localSessionId}`)
  }
  if (result.worktreePath) {
    lines.push(`Worktree: ${result.worktreePath}`)
  }
  if (result.summary.trim().length > 0) {
    lines.push('', '### Summary', result.summary.trim())
  }
  if (result.diffs.length > 0) {
    lines.push('', '### Changed Files')
    for (const d of result.diffs) {
      lines.push(`- ${d.path} (+${d.additions} / -${d.deletions})`)
    }
  }
  if (result.error) {
    lines.push('', '### Error', result.error)
  }
  const full = lines.join('\n')
  if (full.length <= MAX_RENDER_CHARS) return full
  const tailNotice = '\n…[truncated to fit DSH context budget]'
  return full.slice(0, MAX_RENDER_CHARS - tailNotice.length) + tailNotice
}
