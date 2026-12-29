import type {
  AgentCapabilities,
  ApprovalDecision,
  ApprovalPrompt,
  LocalAgentId,
  LocalAgentProbeStatus,
  PermissionMode,
  RunMetrics,
  TerminalRunStatus,
  UaepEventPayload,
} from '../../shared/protocol.js'

export interface AdapterRunInput {
  runId: string
  prompt: string
  cwd: string
  permissionMode: PermissionMode
  resumeSessionId?: string
  model?: string
  env: Record<string, string>
  signal: AbortSignal
  emit: (event: UaepEventPayload) => void
  onRawLine?: (stream: 'stdout' | 'stderr', line: string) => void
  requestApproval: (req: ApprovalPrompt) => Promise<ApprovalDecision>
}

export interface AdapterRunOutcome {
  status: TerminalRunStatus
  summary: string
  error?: string
  errorCode?: string
  localSessionId?: string
  model?: string
  metrics?: Partial<RunMetrics>
}

export interface LocalAgentAdapter {
  readonly id: LocalAgentId
  readonly displayName: string
  readonly capabilities: AgentCapabilities

  /** Bounded-timeout health probe (never reads or exposes local credentials). */
  probe(signal: AbortSignal): Promise<LocalAgentProbeStatus>

  /** Run a delegation task, emitting normalized UAEP events via `emit`. */
  run(input: AdapterRunInput): Promise<AdapterRunOutcome>
}

const AUTH_ERROR_PATTERNS: readonly RegExp[] = [
  /\bAUTH_REQUIRED\b/i,
  /authentication\s+required/i,
  /\bnot\s+logged\s+in\b/i,
  /\bnot\s+authenticated\b/i,
  /\bunauthenticated\b/i,
  /\bunauthorized\b/i,
  /please\s+(?:use\s+\/login|log\s*in|sign\s*in)/i,
  /\bagent\s+login\b/i,
  /no\s+auth\s+type\s+is\s+selected/i,
  /login\s+required/i,
  /(?:invalid|missing|expired)\s+(?:api[\s_-]?key|token|credentials?)/i,
  /api[\s_-]?key\s+(?:is\s+)?(?:required|not\s+set|missing)/i,
  /(?:api[\s_-]?key|token)[^\n]*(?:not\s+found|missing|not\s+set)/i,
  /environment\s+variable\s+not\s+found/i,
  /no\s+authenticated\s+integrations/i,
  /\binvalid_grant\b/i,
  /AtRestEncryption.*missing-key/i,
  /未登录|请先登录|需要登录|登录已过期|需要身份验证|身份验证失败|认证失败|鉴权失败|鉴权未完成|凭证无效|无有效凭证/,
]

/**
 * Shared classifier for authentication/login failures emitted by local CLI / ACP agents.
 */
export function isAuthErrorText(text?: string): boolean {
  if (!text) return false
  return AUTH_ERROR_PATTERNS.some(pattern => pattern.test(text))
}

/**
 * Resilient chunked NDJSON / JSONL line parser that handles partial UTF-8 chunks
 * and gracefully passes non-JSON diagnostic lines without throwing.
 */
export class NdjsonLineParser {
  private buffer = ''

  constructor(
    private readonly onJson: (obj: Record<string, unknown>, rawLine: string) => void,
    private readonly onNonJson?: (rawLine: string) => void,
  ) {}

  push(chunk: Buffer | string): void {
    this.buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    let newlineIndex = this.buffer.indexOf('\n')
    while (newlineIndex !== -1) {
      const line = this.buffer.slice(0, newlineIndex).replace(/\r$/, '')
      this.buffer = this.buffer.slice(newlineIndex + 1)
      this.handleLine(line)
      newlineIndex = this.buffer.indexOf('\n')
    }
  }

  flush(): void {
    const remaining = this.buffer.replace(/\r$/, '')
    this.buffer = ''
    if (remaining.trim().length > 0) {
      this.handleLine(remaining)
    }
  }

  private handleLine(line: string): void {
    const trimmed = line.trim()
    if (trimmed.length === 0) return
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          this.onJson(parsed as Record<string, unknown>, line)
          return
        }
      } catch {
        // Fall through to non-JSON handler
      }
    }
    this.onNonJson?.(line)
  }
}

/**
 * Terminate a child process and its entire Unix process group cleanly using
 * SIGINT -> SIGTERM -> SIGKILL cascade so grandchild processes do not leak.
 */
export function killProcessTree(pid: number | undefined, graceMs = 600): Promise<void> {
  if (!pid || pid <= 0) return Promise.resolve()
  return new Promise<void>(resolve => {
    const send = (sig: NodeJS.Signals): boolean => {
      try {
        if (process.platform !== 'win32') {
          process.kill(-pid, sig)
        } else {
          process.kill(pid, sig)
        }
        return true
      } catch {
        try {
          process.kill(pid, sig)
          return true
        } catch {
          return false
        }
      }
    }

    if (!send('SIGINT')) {
      resolve()
      return
    }
    const t1 = setTimeout(() => {
      if (!send('SIGTERM')) {
        resolve()
        return
      }
      const t2 = setTimeout(() => {
        send('SIGKILL')
        resolve()
      }, graceMs)
      t2.unref?.()
    }, graceMs)
    t1.unref?.()
  })
}
