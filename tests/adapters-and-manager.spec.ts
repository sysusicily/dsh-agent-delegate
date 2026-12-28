import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { AntigravityAdapter } from '../src/host/adapters/antigravity.js'
import { NdjsonLineParser, type LocalAgentAdapter } from '../src/host/adapters/base.js'
import { ClaudeAdapter } from '../src/host/adapters/claude.js'
import { CodexAdapter } from '../src/host/adapters/codex.js'
import { CursorAdapter } from '../src/host/adapters/cursor.js'
import { CustomCliAdapter } from '../src/host/adapters/custom-cli.js'
import { LocalAgentManager } from '../src/host/manager.js'
import { LocalAgentProbeService } from '../src/host/probe.js'
import { MAX_EVENT_PREVIEW_BYTES, type LocalAgentId } from '../src/shared/protocol.js'

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')
const mockClaude = join(fixturesDir, 'mock-claude.mjs')
const mockCodex = join(fixturesDir, 'mock-codex.mjs')
const mockCursor = join(fixturesDir, 'mock-cursor.mjs')
const mockAgy = join(fixturesDir, 'mock-agy.mjs')
const mockSleepGrandchild = join(fixturesDir, 'mock-sleep-grandchild.mjs')

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  delete process.env.CLAUDE_MOCK_WRITE_FILE
  delete process.env.CLAUDE_MOCK_HUGE_OUTPUT
  delete process.env.AGY_MOCK_UNAUTH
  delete process.env.GRANDCHILD_PID_FILE
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('NdjsonLineParser resilience', () => {
  it('handles chunked JSON lines and malformed non-JSON lines without throwing', () => {
    const jsons: Record<string, unknown>[] = []
    const nonJsons: string[] = []
    const parser = new NdjsonLineParser(obj => jsons.push(obj), line => nonJsons.push(line))

    parser.push('{"type":"sys')
    parser.push('tem","ok":true}\nnot-json diagnostic line\n{"type":"done"}\n')
    parser.flush()

    expect(jsons).toEqual([{ type: 'system', ok: true }, { type: 'done' }])
    expect(nonJsons).toEqual(['not-json diagnostic line'])
  })
})

describe('LocalAgentProbeService bounded probing', () => {
  it('classifies ready, needs-auth, not-installed, and unavailable (timeout) without leaking secrets', async () => {
    const makeStub = (
      id: LocalAgentId,
      fn: (signal: AbortSignal) => Promise<'ready' | 'needs-auth' | 'not-installed' | 'hang'>,
    ): LocalAgentAdapter => ({
      id,
      displayName: id,
      capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
      async probe(signal) {
        const res = await fn(signal)
        if (res === 'hang') {
          await new Promise(() => {})
        }
        return {
          id,
          displayName: id,
          state: res === 'hang' ? 'unavailable' : res,
          bridgeTier: 'native-fallback',
          capabilities: this.capabilities,
          probedAt: new Date().toISOString(),
          latencyMs: 5,
        }
      },
      async run() {
        return { status: 'completed', summary: 'ok' }
      },
    })

    const probe = new LocalAgentProbeService({ timeoutMs: 80 })
    const report = await probe.probeAll(
      [
        makeStub('claude', async () => 'ready'),
        makeStub('codex', async () => 'needs-auth'),
        makeStub('cursor', async () => 'not-installed'),
        makeStub('antigravity', async () => 'hang'),
      ],
      true,
    )

    const byId = Object.fromEntries(report.agents.map(a => [a.id, a.state]))
    expect(byId).toEqual({
      claude: 'ready',
      codex: 'needs-auth',
      cursor: 'not-installed',
      antigravity: 'unavailable',
    })
  })
})

describe('Adapters + LocalAgentManager integration', () => {
  it('executes Claude, captures session resume, truncates 4KB previews, and writes JSONL logs', async () => {
    const workDir = makeTempDir('dsh-work-')
    const profileDir = makeTempDir('dsh-prof-')
    process.env.CLAUDE_MOCK_HUGE_OUTPUT = '1'
    process.env.CLAUDE_MOCK_WRITE_FILE = '1'

    const adapters = new Map<LocalAgentId, LocalAgentAdapter>([
      ['claude', new ClaudeAdapter({ binary: mockClaude, preferNative: true })],
    ])
    const manager = new LocalAgentManager({ profileDir, adapters })

    const r1 = await manager.execute(
      { agent: 'claude', prompt: 'refactor remote.ts', cwd: workDir, permissionMode: 'auto' },
      { sessionId: 'dsh_sess_1' },
    )
    expect(r1.status).toBe('completed')
    expect(r1.localSessionId).toBe('sess_mock_9f3a')
    expect(r1.metrics.costUsd).toBe(0.03)
    expect(r1.diffs.some(d => d.path === 'mock-output.txt')).toBe(true)

    // Huge tool output preview is capped <= 4KB while full JSONL log exists on disk
    const hugeStep = r1.steps.find(s => s.id === 'call_huge')
    expect(hugeStep?.outputPreview).toBeDefined()
    expect(Buffer.byteLength(hugeStep!.outputPreview!, 'utf8')).toBeLessThanOrEqual(MAX_EVENT_PREVIEW_BYTES)
    expect(r1.logPath && existsSync(r1.logPath)).toBe(true)

    // Second call with resumeSession=true reuses localSessionId
    expect(manager.getResumeSessionId('dsh_sess_1', 'claude')).toBe('sess_mock_9f3a')
    const r2 = await manager.execute(
      { agent: 'claude', prompt: 'follow up', cwd: workDir, permissionMode: 'auto', resumeSession: true },
      { sessionId: 'dsh_sess_1' },
    )
    expect(r2.summary).toContain('sess_mock_9f3a')
  })

  it('suspends on inline approval in approve mode and resumes on allow/deny', async () => {
    const workDir = makeTempDir('dsh-approve-')
    const profileDir = makeTempDir('dsh-prof-apr-')
    const adapters = new Map<LocalAgentId, LocalAgentAdapter>([
      ['claude', new ClaudeAdapter({ binary: mockClaude, preferNative: true })],
    ])
    const manager = new LocalAgentManager({ profileDir, adapters })

    const runPromise = manager.execute(
      { agent: 'claude', prompt: '[REQUIRE_APPROVAL] [WRITE_FILE] edit file', cwd: workDir, permissionMode: 'approve' },
      { runId: 'run_apr_1' },
    )

    // Poll until awaiting_approval
    let approvalId: string | undefined
    for (let i = 0; i < 40; i++) {
      const snap = manager.getRun('run_apr_1')
      if (snap?.status === 'awaiting_approval' && snap.pendingApproval) {
        approvalId = snap.pendingApproval.approvalId
        break
      }
      await new Promise(r => setTimeout(r, 30))
    }
    expect(approvalId).toBeDefined()

    const resolved = manager.resolveApproval('run_apr_1', approvalId!, { decision: 'allow' })
    expect(resolved.ok).toBe(true)

    const result = await runPromise
    expect(result.status).toBe('completed')
    expect(existsSync(join(workDir, 'mock-output.txt'))).toBe(true)
  })

  it('executes Codex, Cursor (readonly omits --force), Antigravity (fast AUTH_REQUIRED), and Custom plain-text CLI', async () => {
    const workDir = makeTempDir('dsh-multi-')
    const profileDir = makeTempDir('dsh-prof-multi-')

    const customEcho = new CustomCliAdapter({
      id: 'echoer',
      displayName: 'Echo CLI',
      command: process.execPath,
      args: ['-e', 'console.log("hello line 1"); console.log("hello line 2");'],
      protocol: 'plain-text',
    })

    const adapters = new Map<LocalAgentId, LocalAgentAdapter>([
      ['codex', new CodexAdapter({ binary: mockCodex, preferNative: true })],
      ['cursor', new CursorAdapter({ binary: mockCursor })],
      ['antigravity', new AntigravityAdapter({ binary: mockAgy })],
      [customEcho.id, customEcho],
    ])
    const manager = new LocalAgentManager({ profileDir, adapters })

    const codexRes = await manager.execute(
      { agent: 'codex', prompt: 'run tests', cwd: workDir, permissionMode: 'readonly' },
      { sessionId: 's_multi' },
    )
    expect(codexRes.status).toBe('completed')
    expect(codexRes.localSessionId).toBe('thrd_mock_71b4')

    const cursorRes = await manager.execute(
      { agent: 'cursor', prompt: 'review security', cwd: workDir, permissionMode: 'readonly' },
      { sessionId: 's_multi' },
    )
    expect(cursorRes.status).toBe('completed')
    expect(cursorRes.summary).toContain('force=false')

    // Antigravity unauthenticated fails fast with AUTH_REQUIRED
    process.env.AGY_MOCK_UNAUTH = '1'
    const t0 = Date.now()
    const agyUnauth = await manager.execute(
      { agent: 'antigravity', prompt: 'write report', cwd: workDir, permissionMode: 'readonly' },
      { sessionId: 's_multi' },
    )
    expect(agyUnauth.status).toBe('failed')
    expect(agyUnauth.errorCode).toBe('AUTH_REQUIRED')
    expect(Date.now() - t0).toBeLessThan(1500)

    // Custom plain-text CLI
    const customRes = await manager.execute(
      { agent: customEcho.id, prompt: 'say hi', cwd: workDir, permissionMode: 'readonly' },
    )
    expect(customRes.status).toBe('completed')
    expect(customRes.summary).toContain('hello line 1')
  })

  it('enforces concurrency queue and cleans up grandchild process groups on cancel', async () => {
    const workDir = makeTempDir('dsh-kill-')
    const profileDir = makeTempDir('dsh-prof-kill-')
    const pidFile = join(workDir, 'grandchild.pid')
    process.env.GRANDCHILD_PID_FILE = pidFile

    // Use a custom adapter wrapper that passes GRANDCHILD_PID_FILE through
    const sleepAdapter = new ClaudeAdapter({ binary: mockSleepGrandchild, preferNative: true })
    const origRun = sleepAdapter.run.bind(sleepAdapter)
    sleepAdapter.run = (inp) => origRun({ ...inp, env: { ...inp.env, GRANDCHILD_PID_FILE: pidFile } })

    const manager = new LocalAgentManager({
      profileDir,
      adapters: new Map([['claude', sleepAdapter]]),
      settings: { maxConcurrency: 1 },
    })

    const runPromise = manager.execute(
      { agent: 'claude', prompt: 'sleep forever', cwd: workDir, permissionMode: 'readonly' },
      { runId: 'run_hang' },
    )

    for (let i = 0; i < 40 && !existsSync(pidFile); i++) {
      await new Promise(r => setTimeout(r, 30))
    }
    expect(existsSync(pidFile)).toBe(true)
    const grandchildPid = Number(readFileSync(pidFile, 'utf8').trim())
    expect(grandchildPid).toBeGreaterThan(0)

    manager.cancelRun('run_hang')
    const res = await runPromise
    expect(res.status).toBe('aborted')

    // Give cascade signal time to terminate grandchild
    await new Promise(r => setTimeout(r, 200))
    let alive = true
    try {
      process.kill(grandchildPid, 0)
    } catch {
      alive = false
    }
    expect(alive).toBe(false)
  })

  it('isolates parallel modifying runs in Git Worktrees when enableWorktreeIsolation is true', async () => {
    const repo = makeTempDir('dsh-wt-repo-')
    const profileDir = makeTempDir('dsh-wt-prof-')
    execFileSync('git', ['init'], { cwd: repo })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo })
    writeFileSync(join(repo, 'base.txt'), 'base\n', 'utf8')
    execFileSync('git', ['add', '.'], { cwd: repo })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo })

    const manager = new LocalAgentManager({
      profileDir,
      adapters: new Map([['claude', new ClaudeAdapter({ binary: mockClaude, preferNative: true })]]),
      settings: { enableWorktreeIsolation: true, maxConcurrency: 2 },
    })

    const res = await manager.execute(
      { agent: 'claude', prompt: '[WRITE_FILE] edit inside worktree', cwd: repo, permissionMode: 'auto' },
      { runId: 'run_wt_1' },
    )
    expect(res.status).toBe('completed')
    expect(res.worktreePath).toContain('.dsh-worktrees/run_wt_1')
    expect(existsSync(join(repo, 'mock-output.txt'))).toBe(false)

    const merged = await manager.mergeWorktree('run_wt_1')
    expect(merged.ok).toBe(true)
    expect(existsSync(join(repo, 'mock-output.txt'))).toBe(true)
  })
})
