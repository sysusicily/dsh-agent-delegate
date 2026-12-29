import { execFile, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type {
  AgentCapabilities,
  LocalAgentProbeStatus,
  PermissionMode,
  RunMetrics,
  UaepToolKind,
} from '../../shared/protocol.js'
import { buildSanitizedEnv } from '../sandbox.js'
import { runViaAcp } from './acp-client.js'
import { isAuthErrorText, killProcessTree, NdjsonLineParser, type AdapterRunInput, type AdapterRunOutcome, type LocalAgentAdapter } from './base.js'
import { whichBinary } from './claude.js'

const execFileAsync = promisify(execFile)

export interface QwenAdapterOptions {
  binary?: string
  preferNative?: boolean
}

function mapQwenToolKind(name: string): UaepToolKind {
  const n = name.toLowerCase()
  if (n.includes('read') || n.includes('view')) return 'read'
  if (n.includes('edit') || n.includes('write') || n.includes('replace')) return 'edit'
  if (n.includes('shell') || n.includes('bash') || n.includes('run')) return 'shell'
  if (n.includes('grep') || n.includes('glob') || n.includes('search') || n.includes('web')) return 'search'
  if (n.includes('mcp')) return 'mcp'
  return 'other'
}

export function buildQwenCliArgs(input: {
  prompt: string
  permissionMode: PermissionMode
  resumeSessionId?: string
  model?: string
}): string[] {
  const args = ['-p', input.prompt, '--output-format', 'stream-json']
  if (input.permissionMode === 'readonly') {
    args.push('--approval-mode', 'plan')
  } else if (input.permissionMode === 'auto') {
    args.push('--approval-mode', 'auto-edit')
  } else {
    args.push('--approval-mode', 'default')
  }
  if (input.resumeSessionId) {
    args.push('--resume', input.resumeSessionId)
  }
  if (input.model) {
    args.push('--model', input.model)
  }
  return args
}

/**
 * Qwen Code (千问) local CLI adapter.
 * - Tier 1: Built-in `--acp` mode over stdio JSON-RPC (`qwen --acp`).
 * - Tier 2: Headless stream-json mode (`qwen -p <prompt> --output-format stream-json --resume <id>`).
 */
export class QwenAdapter implements LocalAgentAdapter {
  readonly id = 'qwen' as const
  readonly displayName = '千问 (Qwen Code)'
  readonly capabilities: AgentCapabilities = {
    streaming: true,
    resume: true,
    approvalBridge: true,
    readonlySandbox: true,
  }

  private readonly binary?: string
  private readonly preferNative: boolean

  constructor(options: QwenAdapterOptions = {}) {
    this.binary = options.binary
    this.preferNative = options.preferNative ?? false
  }

  private async resolveBinary(signal?: AbortSignal): Promise<string | undefined> {
    if (this.binary) return whichBinary(this.binary, signal)
    return (await whichBinary('qwen', signal)) ?? (await whichBinary('qwen-code', signal))
  }

  async probe(signal: AbortSignal): Promise<LocalAgentProbeStatus> {
    const t0 = Date.now()
    const executablePath = await this.resolveBinary(signal)
    if (!executablePath) {
      return {
        id: this.id,
        displayName: this.displayName,
        state: 'not-installed',
        bridgeTier: 'native-fallback',
        capabilities: this.capabilities,
        installHint: 'npm install -g @qwen-code/qwen-code',
        loginHint: 'qwen (complete Qwen OAuth or configure DASHSCOPE_API_KEY)',
        probedAt: new Date().toISOString(),
        latencyMs: Date.now() - t0,
      }
    }

    let version: string | undefined
    try {
      const { stdout } = await execFileAsync(executablePath, ['--version'], { signal, encoding: 'utf8' })
      version = stdout.trim().split(/\s+/).pop() || stdout.trim()
    } catch (err) {
      return {
        id: this.id,
        displayName: this.displayName,
        state: 'unavailable',
        executablePath,
        bridgeTier: 'native-fallback',
        capabilities: this.capabilities,
        diagnostic: signal.aborted ? 'Probe timed out (> 5000ms)' : (err instanceof Error ? err.message : String(err)),
        probedAt: new Date().toISOString(),
        latencyMs: Date.now() - t0,
      }
    }

    const authenticated = checkQwenAuthPresence(buildSanitizedEnv(this.id, process.env))
    return {
      id: this.id,
      displayName: this.displayName,
      state: authenticated ? 'ready' : 'needs-auth',
      executablePath,
      version,
      defaultModel: 'qwen3-coder-plus',
      bridgeTier: this.preferNative ? 'native-fallback' : 'bundled-acp',
      capabilities: this.capabilities,
      diagnostic: authenticated ? undefined : '未检测到 Qwen 登录凭证（请先在终端运行 qwen 登录或配置 DASHSCOPE_API_KEY）',
      installHint: 'npm install -g @qwen-code/qwen-code',
      loginHint: 'qwen (or export DASHSCOPE_API_KEY)',
      probedAt: new Date().toISOString(),
      latencyMs: Date.now() - t0,
    }
  }

  async run(input: AdapterRunInput): Promise<AdapterRunOutcome> {
    const bin = await this.resolveBinary(input.signal)
    if (!bin) {
      return {
        status: 'failed',
        summary: '',
        error: 'Qwen Code CLI not found. Install with `npm install -g @qwen-code/qwen-code`.',
        errorCode: 'SPAWN_FAILED',
      }
    }

    if (!this.preferNative) {
      const acpArgs = ['--acp']
      if (input.model) acpArgs.push('--model', input.model)
      const acpRes = await runViaAcp(
        { command: bin, args: acpArgs, bridgeTier: 'bundled-acp' },
        input,
      )
      if (acpRes.status === 'failed' && !acpRes.localSessionId && (acpRes.errorCode === 'AUTH_REQUIRED' || isAuthErrorText(acpRes.error))) {
        return { ...acpRes, errorCode: 'AUTH_REQUIRED' }
      }
      if (acpRes.status === 'completed' || acpRes.status === 'aborted' || acpRes.localSessionId) {
        return acpRes
      }
    }

    return this.runStreamJson(bin, input)
  }

  private async runStreamJson(bin: string, input: AdapterRunInput): Promise<AdapterRunOutcome> {
    const args = buildQwenCliArgs({
      prompt: input.prompt,
      permissionMode: input.permissionMode,
      resumeSessionId: input.resumeSessionId,
      model: input.model,
    })

    const child = spawn(bin, args, {
      cwd: input.cwd,
      env: input.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    })

    let localSessionId: string | undefined = input.resumeSessionId
    let model: string | undefined = input.model
    let finalSummary = ''
    let errorMsg: string | undefined
    let errorCode: string | undefined
    const metrics: Partial<RunMetrics> = {}
    const toolStarts = new Map<string, number>()
    const textParts: string[] = []
    let startedEmitted = false
    const stderrChunks: string[] = []
    let lineChain = Promise.resolve()

    const parser = new NdjsonLineParser(
      (obj, rawLine) => {
        input.onRawLine?.('stdout', rawLine)
        lineChain = lineChain.then(async () => {
          const type = String(obj.type ?? '')

          if (type === 'system' || type === 'init') {
            if (typeof obj.session_id === 'string') localSessionId = obj.session_id
            if (typeof obj.model === 'string') model = obj.model
            if (!startedEmitted) {
              startedEmitted = true
              input.emit({ type: 'run.started', localSessionId, model, bridgeTier: 'native-fallback' })
            }
            return
          }

          if (type === 'permission_request') {
            const decision = await input.requestApproval({
              action: obj.action === 'run_command' ? 'run_command' : 'write_file',
              summary: typeof obj.summary === 'string' ? obj.summary : 'Qwen permission request',
              detail: typeof obj.detail === 'string' ? obj.detail : '',
            })
            try {
              ;(child.stdin as NodeJS.WritableStream | null)?.write(`${JSON.stringify({ type: 'permission_response', id: obj.id, decision: decision.decision, reason: decision.reason })}\n`)
            } catch {
              // Ignore closed stdin
            }
            return
          }

          if (type === 'thinking' || type === 'thought') {
            const text = typeof obj.text === 'string' ? obj.text : ''
            if (text) input.emit({ type: 'thinking', text })
            return
          }

          if (type === 'assistant') {
            const message = obj.message as { content?: unknown[]; model?: string } | undefined
            if (Array.isArray(message?.content)) {
              for (const rawBlock of message.content) {
                if (!rawBlock || typeof rawBlock !== 'object') continue
                const block = rawBlock as Record<string, unknown>
                if (block.type === 'thinking' && typeof block.thinking === 'string') {
                  input.emit({ type: 'thinking', text: block.thinking })
                } else if (block.type === 'text' && typeof block.text === 'string') {
                  textParts.push(block.text)
                  input.emit({ type: 'message.delta', text: block.text })
                } else if (block.type === 'tool_use') {
                  const callId = typeof block.id === 'string' ? block.id : `qwen_tool_${Date.now()}`
                  const name = typeof block.name === 'string' ? block.name : 'tool'
                  toolStarts.set(callId, Date.now())
                  input.emit({
                    type: 'tool.start',
                    callId,
                    kind: mapQwenToolKind(name),
                    title: name,
                    inputPreview: block.input ? JSON.stringify(block.input) : undefined,
                  })
                }
              }
            } else if (typeof obj.text === 'string') {
              textParts.push(obj.text)
              input.emit({ type: 'message.delta', text: obj.text })
            }
            return
          }

          if (type === 'user') {
            const message = obj.message as { content?: unknown[] } | undefined
            const blocks = Array.isArray(message?.content) ? message.content : []
            for (const rawBlock of blocks) {
              if (!rawBlock || typeof rawBlock !== 'object') continue
              const block = rawBlock as Record<string, unknown>
              if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
                const callId = block.tool_use_id
                const started = toolStarts.get(callId) ?? Date.now()
                toolStarts.delete(callId)
                input.emit({
                  type: 'tool.end',
                  callId,
                  ok: block.is_error !== true,
                  durationMs: Math.max(0, Date.now() - started),
                  outputPreview: typeof block.content === 'string' ? block.content : JSON.stringify(block.content ?? ''),
                })
              }
            }
            return
          }

          if (type === 'result') {
            const usage = obj.usage as { input_tokens?: number; output_tokens?: number } | undefined
            if (usage?.input_tokens !== undefined) metrics.inputTokens = usage.input_tokens
            if (usage?.output_tokens !== undefined) metrics.outputTokens = usage.output_tokens
            if (typeof obj.session_id === 'string') localSessionId = obj.session_id
            if (typeof obj.result === 'string') finalSummary = obj.result
            if (obj.is_error === true) {
              const rawErr = obj.error
              if (typeof rawErr === 'string') {
                errorMsg = rawErr
              } else if (rawErr && typeof rawErr === 'object') {
                const errObj = rawErr as { message?: unknown; code?: unknown }
                errorMsg = typeof errObj.message === 'string' ? errObj.message : 'Qwen execution error'
                if (typeof errObj.code === 'string') errorCode = errObj.code
              } else {
                errorMsg = 'Qwen execution error'
              }
              if (typeof obj.error_code === 'string') errorCode = obj.error_code
            }
          }
        })
      },
      (rawLine) => {
        input.onRawLine?.('stdout', rawLine)
      },
    )

    const onAbort = () => {
      void killProcessTree(child.pid)
    }
    input.signal.addEventListener('abort', onAbort, { once: true })

    child.stdout?.on('data', (chunk: Buffer) => parser.push(chunk))
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      stderrChunks.push(text)
      for (const line of text.split(/\r?\n/)) {
        if (line) input.onRawLine?.('stderr', line)
      }
    })

    const exitResult = await new Promise<{ code: number | null; signal: NodeJS.Signals | null; spawnErr?: Error }>(
      (resolve) => {
        child.on('error', err => resolve({ code: null, signal: null, spawnErr: err }))
        child.on('close', (code, sig) => resolve({ code, signal: sig }))
      },
    )

    input.signal.removeEventListener('abort', onAbort)
    parser.flush()
    await lineChain

    if (exitResult.spawnErr) {
      return {
        status: 'failed',
        summary: '',
        error: `Failed to spawn Qwen CLI (${bin}): ${exitResult.spawnErr.message}`,
        errorCode: 'SPAWN_FAILED',
      }
    }

    if (input.signal.aborted) {
      return { status: 'aborted', summary: finalSummary || textParts.join('').trim(), localSessionId, model, metrics }
    }

    const stderrText = stderrChunks.join('').trim()
    const combinedErr = `${errorMsg ?? ''}\n${stderrText}`
    if (!errorCode && isAuthErrorText(combinedErr)) {
      errorCode = 'AUTH_REQUIRED'
    }

    const ok = exitResult.code === 0 && !errorMsg
    return {
      status: ok ? 'completed' : 'failed',
      summary: finalSummary || textParts.join('').trim(),
      error: ok ? undefined : (errorMsg || stderrText || `Qwen CLI exited with code ${exitResult.code ?? exitResult.signal}`),
      errorCode: ok ? undefined : errorCode,
      localSessionId,
      model,
      metrics,
    }
  }
}

export function checkQwenAuthPresence(
  env: Record<string, string | undefined> = process.env,
  options?: {
    homeDir?: string
    pathExists?: (p: string) => boolean
    readJson?: (p: string) => unknown
  },
): boolean {
  if (env.DASHSCOPE_API_KEY?.trim() || env.QWEN_API_KEY?.trim()) return true
  const home = options?.homeDir ?? homedir()
  const fileExists = options?.pathExists ?? existsSync
  if (fileExists(join(home, '.qwen', 'oauth_creds.json'))) {
    return true
  }
  const settingsPath = join(home, '.qwen', 'settings.json')
  if (!fileExists(settingsPath)) return false
  try {
    const parsed = options?.readJson
      ? options.readJson(settingsPath)
      : (JSON.parse(readFileSync(settingsPath, 'utf8')) as unknown)
    if (!parsed || typeof parsed !== 'object') return false
    const obj = parsed as Record<string, unknown>
    // Only structural auth selection keys (never read or expose secret values)
    const security = obj.security as { auth?: { selectedType?: unknown } } | undefined
    if (typeof security?.auth?.selectedType === 'string' && security.auth.selectedType.trim().length > 0) {
      return true
    }
    if (typeof obj.authType === 'string' && obj.authType.trim().length > 0) {
      return true
    }
    if (obj.modelProviders && typeof obj.modelProviders === 'object' && Object.keys(obj.modelProviders as object).length > 0) {
      return true
    }
    return false
  } catch {
    return false
  }
}
