/**
 * Safe, shell-free direct CLI installer for locally installable AI agents.
 * - Uses `spawn(..., { shell: false })` with argument arrays (zero shell injection).
 * - Agents requiring desktop installers, interactive curl scripts, or unavailable package
 *   managers return `fallbackToAgent: true` so the UI seamlessly hands off installation
 *   to a DSH Agent chat task.
 */
import { spawn } from 'node:child_process'
import type { AgentInstallMode, AgentInstallResult, LocalAgentId } from '../shared/protocol.js'
import { whichBinary } from './adapters/claude.js'

export interface DirectInstallCandidate {
  command: string
  args: string[]
  displayCommand: string
}

export interface InstallPlan {
  mode: AgentInstallMode
  candidates: DirectInstallCandidate[]
  reason?: string
}

const NPM_CMD = process.platform === 'win32' ? 'npm.cmd' : 'npm'

function npmGlobal(pkg: string, extraArgs: string[] = []): DirectInstallCandidate {
  const args = ['install', '-g', pkg, ...extraArgs]
  return {
    command: NPM_CMD,
    args,
    displayCommand: `npm ${args.join(' ')}`,
  }
}

const DIRECT_INSTALL_PLANS: Readonly<Record<string, InstallPlan>> = {
  workbuddy: {
    mode: 'direct',
    candidates: [npmGlobal('@tencent-ai/codebuddy-code')],
  },
  claude: {
    mode: 'direct',
    candidates: [npmGlobal('@anthropic-ai/claude-code')],
  },
  codex: {
    mode: 'direct',
    candidates: [npmGlobal('@openai/codex')],
  },
  qwen: {
    mode: 'direct',
    candidates: [npmGlobal('@qwen-code/qwen-code')],
  },
  doubao: {
    mode: 'direct',
    candidates: [npmGlobal('@bytedance/doubao-cli', ['--foreground-scripts'])],
  },
  gemini: {
    mode: 'direct',
    candidates: [npmGlobal('@google/gemini-cli')],
  },
  opencode: {
    mode: 'direct',
    candidates: [npmGlobal('opencode-ai')],
  },
  aider: {
    mode: 'direct',
    candidates: [
      { command: 'uv', args: ['tool', 'install', 'aider-chat'], displayCommand: 'uv tool install aider-chat' },
      { command: 'pipx', args: ['install', 'aider-chat'], displayCommand: 'pipx install aider-chat' },
      { command: 'pip3', args: ['install', '--user', 'aider-chat'], displayCommand: 'pip3 install --user aider-chat' },
      { command: 'pip', args: ['install', '--user', 'aider-chat'], displayCommand: 'pip install --user aider-chat' },
    ],
  },
  // Desktop / curl-pipe installers are delegated to DSH Agent chat so the user can review and confirm steps
  cursor: {
    mode: 'agent-chat',
    candidates: [],
    reason: 'Cursor Agent uses a platform shell installer script; delegate to DSH Agent chat to install safely.',
  },
  antigravity: {
    mode: 'agent-chat',
    candidates: [],
    reason: 'Antigravity requires Antigravity Desktop / agy CLI setup; delegate to DSH Agent chat.',
  },
}

/**
 * Parse a safe `npm install -g <pkg>` or `pip install <pkg>` hint for custom agents.
 */
function parseSafeCustomInstallHint(installHint?: string): InstallPlan {
  const hint = installHint?.trim()
  if (!hint) {
    return {
      mode: 'agent-chat',
      candidates: [],
      reason: 'No direct package manager command configured; delegate to DSH Agent chat.',
    }
  }
  const npmMatch = hint.match(/^npm\s+(?:i|install)\s+-g\s+(@?[a-zA-Z0-9._/-]+(?:@[a-zA-Z0-9._-]+)?)$/)
  if (npmMatch) {
    return { mode: 'direct', candidates: [npmGlobal(npmMatch[1])] }
  }
  const pipMatch = hint.match(/^pip3?\s+install\s+([a-zA-Z0-9._-]+(?:==[a-zA-Z0-9._-]+)?)$/)
  if (pipMatch) {
    const pkg = pipMatch[1]
    return {
      mode: 'direct',
      candidates: [
        { command: 'pip3', args: ['install', '--user', pkg], displayCommand: `pip3 install --user ${pkg}` },
        { command: 'pip', args: ['install', '--user', pkg], displayCommand: `pip install --user ${pkg}` },
      ],
    }
  }
  return {
    mode: 'agent-chat',
    candidates: [],
    reason: 'Custom agent install command requires interactive Agent execution.',
  }
}

export function resolveAgentInstallPlan(agentId: LocalAgentId, installHint?: string): InstallPlan {
  const normalized = agentId.startsWith('custom:') ? agentId.slice('custom:'.length) : agentId
  if (!agentId.startsWith('custom:') && DIRECT_INSTALL_PLANS[normalized]) {
    return DIRECT_INSTALL_PLANS[normalized]
  }
  return parseSafeCustomInstallHint(installHint)
}

export function getAgentInstallMode(agentId: LocalAgentId, installHint?: string): AgentInstallMode {
  return resolveAgentInstallPlan(agentId, installHint).mode
}

export interface AgentInstallerRunner {
  (opts: { command: string; args: string[]; signal?: AbortSignal }): Promise<{ ok: boolean; output: string; error?: string }>
}

async function defaultInstallerRunner(opts: {
  command: string
  args: string[]
  signal?: AbortSignal
}): Promise<{ ok: boolean; output: string; error?: string }> {
  return new Promise(resolve => {
    const child = spawn(opts.command, opts.args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      signal: opts.signal,
    })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < 16_000) stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 16_000) stderr += chunk.toString('utf8')
    })
    child.on('error', err => {
      resolve({ ok: false, output: stdout, error: err.message })
    })
    child.on('exit', (code, sig) => {
      if (code === 0) {
        resolve({ ok: true, output: (stdout || stderr).trim() })
      } else {
        const detail = (stderr || stdout).trim().slice(-600)
        resolve({
          ok: false,
          output: stdout.trim(),
          error: detail || `Exited with ${code ?? sig}`,
        })
      }
    })
  })
}

export interface InstallLocalAgentOptions {
  installHint?: string
  timeoutMs?: number
  runner?: AgentInstallerRunner
  which?: (cmd: string, signal?: AbortSignal) => Promise<string | undefined>
}

export async function installLocalAgentCli(
  agentId: LocalAgentId,
  options: InstallLocalAgentOptions = {},
): Promise<AgentInstallResult> {
  const t0 = Date.now()
  const plan = resolveAgentInstallPlan(agentId, options.installHint)

  if (plan.mode !== 'direct' || plan.candidates.length === 0) {
    return {
      agentId,
      ok: false,
      mode: 'agent-chat',
      fallbackToAgent: true,
      error: plan.reason ?? 'Requires Agent chat installation.',
      durationMs: Date.now() - t0,
    }
  }

  const resolveBin = options.which ?? whichBinary
  const runner = options.runner ?? defaultInstallerRunner
  const timeoutMs = options.timeoutMs ?? 180_000
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()

  try {
    let selected: DirectInstallCandidate | undefined
    let resolvedPath: string | undefined

    for (const candidate of plan.candidates) {
      const binPath = await resolveBin(candidate.command, controller.signal)
      if (binPath) {
        selected = candidate
        resolvedPath = binPath
        break
      }
    }

    if (!selected || !resolvedPath) {
      const needed = plan.candidates.map(c => c.command).join(' / ')
      return {
        agentId,
        ok: false,
        mode: 'direct',
        fallbackToAgent: true,
        error: `Required package manager (${needed}) not found on PATH.`,
        durationMs: Date.now() - t0,
      }
    }

    const res = await runner({
      command: resolvedPath,
      args: selected.args,
      signal: controller.signal,
    })

    if (res.ok) {
      return {
        agentId,
        ok: true,
        mode: 'direct',
        command: selected.displayCommand,
        output: res.output.slice(-2000),
        durationMs: Date.now() - t0,
      }
    }

    return {
      agentId,
      ok: false,
      mode: 'direct',
      command: selected.displayCommand,
      output: res.output.slice(-2000),
      error: res.error ?? 'Direct installation failed.',
      fallbackToAgent: true,
      durationMs: Date.now() - t0,
    }
  } catch (err) {
    return {
      agentId,
      ok: false,
      mode: 'direct',
      fallbackToAgent: true,
      error: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - t0,
    }
  } finally {
    clearTimeout(timer)
  }
}
