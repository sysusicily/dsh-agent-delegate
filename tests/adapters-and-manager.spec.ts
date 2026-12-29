import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { AntigravityAdapter, buildAntigravityCliArgs } from '../src/host/adapters/antigravity.js'
import { isAuthErrorText, NdjsonLineParser, type LocalAgentAdapter } from '../src/host/adapters/base.js'
import { ClaudeAdapter } from '../src/host/adapters/claude.js'
import { CodexAdapter } from '../src/host/adapters/codex.js'
import { CursorAdapter, parseCursorAuthStatus } from '../src/host/adapters/cursor.js'
import { checkPresetAuth, CustomCliAdapter } from '../src/host/adapters/custom-cli.js'
import { checkQwenAuthPresence } from '../src/host/adapters/qwen.js'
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

  it('rejects false-positive Cursor CLI status when user details cannot be fetched or about reports Not logged in', () => {
    const staleStatus = 'Tip: You can start the Cursor CLI with `agent`.\n✓ Login successful!\nLogged in (unable to fetch user details)\n'
    const unauthAbout = 'About Cursor CLI\nUser Email          Not logged in\nSubscription Tier   Unknown\n'
    const authAbout = 'About Cursor CLI\nUser Email          alice@example.com\nSubscription Tier   Pro\n'

    expect(parseCursorAuthStatus(staleStatus)).toBe(false)
    expect(parseCursorAuthStatus(staleStatus, unauthAbout)).toBe(false)
    expect(parseCursorAuthStatus(staleStatus, authAbout)).toBe(true)
    expect(parseCursorAuthStatus('Logged in as alice@example.com')).toBe(true)
    expect(parseCursorAuthStatus('Not logged in')).toBe(false)
  })

  it('builds real agy CLI print/stream-json arguments (never legacy `chat`)', () => {
    const readonlyArgs = buildAntigravityCliArgs({
      prompt: '你是谁',
      cwd: '/tmp/ws',
      permissionMode: 'readonly',
    })
    expect(readonlyArgs).not.toContain('chat')
    expect(readonlyArgs).toEqual(['-p', '你是谁', '--output-format', 'stream-json', '--mode', 'plan'])

    const autoArgs = buildAntigravityCliArgs({
      prompt: 'fix bug',
      cwd: '/tmp/ws',
      permissionMode: 'auto',
      resumeSessionId: 'conv_123',
      model: 'gemini-4-neon-high',
    })
    expect(autoArgs).toEqual([
      '-p', 'fix bug',
      '--output-format', 'stream-json',
      '--mode', 'auto',
      '--dangerously-skip-permissions',
      '--conversation', 'conv_123',
      '--model', 'gemini-4-neon-high',
    ])
  })

  it('live connectivity test downgrades false-positive ready agents to needs-auth or unavailable and syncs runtime AUTH_REQUIRED to probe cache', async () => {
    const makeStubAdapter = (
      id: LocalAgentId,
      runResult: { status: 'completed' | 'failed'; summary: string; error?: string; errorCode?: string },
    ): LocalAgentAdapter => ({
      id,
      displayName: id,
      capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
      async probe() {
        return {
          id,
          displayName: id,
          state: 'ready',
          bridgeTier: 'native-fallback',
          capabilities: this.capabilities,
          probedAt: new Date().toISOString(),
          latencyMs: 10,
        }
      },
      async run() {
        return runResult
      },
    })

    const unauthAdapter = makeStubAdapter('cursor', {
      status: 'failed',
      summary: '',
      error: 'Authentication required. Run `agent login` first.',
      errorCode: 'AUTH_REQUIRED',
    })
    const cliErrAdapter = makeStubAdapter('antigravity', {
      status: 'failed',
      summary: '',
      error: 'unexpected argument "chat"',
    })
    const okAdapter = makeStubAdapter('claude', {
      status: 'completed',
      summary: 'OK',
    })

    const probeService = new LocalAgentProbeService({ timeoutMs: 2000, liveTestTimeoutMs: 2000 })
    // Automatic probeAll ALSO runs live verification on statically-ready adapters
    const autoReport = await probeService.probeAll([unauthAdapter, cliErrAdapter, okAdapter], true)
    expect(autoReport.agents.find(a => a.id === 'cursor')?.state).toBe('needs-auth')
    expect(autoReport.agents.find(a => a.id === 'cursor')?.diagnostic).toContain('Authentication required')
    expect(autoReport.agents.find(a => a.id === 'antigravity')?.state).toBe('unavailable')
    expect(autoReport.agents.find(a => a.id === 'antigravity')?.diagnostic).toContain('unexpected argument')
    expect(autoReport.agents.find(a => a.id === 'claude')?.state).toBe('ready')

    // Explicit testSingleAndUpdateCache matches automatic live probe results
    const testedUnauth = await probeService.testSingleAndUpdateCache(unauthAdapter)
    expect(testedUnauth.state).toBe('needs-auth')
    expect(probeService.getCached()?.agents.find(a => a.id === 'cursor')?.state).toBe('needs-auth')

    const testedCliErr = await probeService.testSingleAndUpdateCache(cliErrAdapter)
    expect(testedCliErr.state).toBe('unavailable')

    const testedOk = await probeService.testSingleAndUpdateCache(okAdapter)
    expect(testedOk.state).toBe('ready')
    expect(testedOk.diagnostic).toBeUndefined()

    // Runtime execution AUTH_REQUIRED immediately downgrades a previously-ready agent in probe cache
    let expireNextRun = false
    const expiringAdapter: LocalAgentAdapter = {
      ...okAdapter,
      id: 'cursor',
      displayName: 'cursor',
      async probe() {
        return {
          id: 'cursor',
          displayName: 'cursor',
          state: 'ready',
          bridgeTier: 'native-fallback',
          capabilities: this.capabilities,
          probedAt: new Date().toISOString(),
          latencyMs: 5,
        }
      },
      async run() {
        if (!expireNextRun) return { status: 'completed', summary: 'OK' }
        return {
          status: 'failed',
          summary: '',
          error: 'GEMINI_API_KEY environment variable not found',
        }
      },
    }
    await probeService.probeAll([expiringAdapter], true)
    expect(probeService.getCached()?.agents.find(a => a.id === 'cursor')?.state).toBe('ready')

    expireNextRun = true
    const workDir = makeTempDir('dsh-sync-work-')
    const profileDir = makeTempDir('dsh-sync-prof-')
    const manager = new LocalAgentManager({
      profileDir,
      adapters: new Map([['cursor', expiringAdapter]]),
      onRunFinished: (result) => {
        if (result.status === 'failed' && (result.errorCode === 'AUTH_REQUIRED' || isAuthErrorText(result.error))) {
          probeService.markAgentHealth(result.agent, 'needs-auth', result.error)
        }
      },
    })
    const runRes = await manager.execute({ agent: 'cursor', prompt: 'hi', cwd: workDir, permissionMode: 'readonly' })
    expect(runRes.status).toBe('failed')
    expect(probeService.getCached()?.agents.find(a => a.id === 'cursor')?.state).toBe('needs-auth')
  })

  it('rejects false-positive auth for Qwen (bare settings.json), OpenCode (No authenticated integrations), Gemini, and Aider', async () => {
    const home = '/Users/demo'
    const settingsOnly = new Set([join(home, '.qwen', 'settings.json')])

    // Qwen with bare { ui: {} } settings.json MUST NOT report logged in
    expect(
      checkQwenAuthPresence({}, {
        homeDir: home,
        pathExists: p => settingsOnly.has(p),
        readJson: () => ({ ui: { theme: 'dark' } }),
      }),
    ).toBe(false)

    // Qwen with selected auth type OR oauth_creds.json OR DASHSCOPE_API_KEY reports logged in
    expect(
      checkQwenAuthPresence({}, {
        homeDir: home,
        pathExists: p => settingsOnly.has(p),
        readJson: () => ({ security: { auth: { selectedType: 'qwen-oauth' } } }),
      }),
    ).toBe(true)
    expect(
      checkQwenAuthPresence({ DASHSCOPE_API_KEY: 'sk-test' }, { homeDir: home, pathExists: () => false }),
    ).toBe(true)

    const sig = new AbortController().signal
    // OpenCode with `No authenticated integrations`
    const openCodeUnauth = await checkPresetAuth('opencode', '/usr/bin/opencode', {}, sig, {
      execFileFn: async () => ({ stdout: 'No authenticated integrations\n', stderr: '' }),
    })
    expect(openCodeUnauth.authenticated).toBe(false)

    // Gemini without oauth_creds.json or GEMINI_API_KEY
    const geminiUnauth = await checkPresetAuth('gemini', '/usr/bin/gemini', {}, sig, {
      homeDir: home,
      pathExists: () => false,
    })
    expect(geminiUnauth.authenticated).toBe(false)
    const geminiAuth = await checkPresetAuth('gemini', '/usr/bin/gemini', { GEMINI_API_KEY: 'gm-test' }, sig, {
      homeDir: home,
      pathExists: () => false,
    })
    expect(geminiAuth.authenticated).toBe(true)

    // Aider without API keys or ~/.aider.conf.yml
    const aiderUnauth = await checkPresetAuth('aider', '/usr/bin/aider', {}, sig, {
      homeDir: home,
      pathExists: () => false,
    })
    expect(aiderUnauth.authenticated).toBe(false)
  })

  it('persists run history across LocalAgentManager restarts and backfills legacy local-agent-runs JSONL files', async () => {
    const workDir = makeTempDir('dsh-hist-work-')
    const profileDir = makeTempDir('dsh-hist-prof-')

    // 1. Simulate a legacy JSONL run log created before runs-history.json existed
    const legacyDir = join(profileDir, 'local-agent-runs')
    execFileSync('mkdir', ['-p', legacyDir])
    writeFileSync(
      join(legacyDir, 'call_legacy_wb_01.jsonl'),
      [
        JSON.stringify({ stream: 'stdout', ts: '2026-12-29T01:00:00.000Z', line: '{"apiKeySource":"www.workbuddy.cn"}' }),
        JSON.stringify({ event: { type: 'run.started', localSessionId: 'wb_old', model: 'auto', bridgeTier: 'bundled-acp', seq: 1, ts: '2026-12-29T01:00:01.000Z' } }),
        JSON.stringify({ event: { type: 'run.finished', status: 'completed', summary: '总结完成：项目结构清晰', metrics: { durationMs: 4200, inputTokens: 1200, outputTokens: 300, filesChanged: 0 }, seq: 2, ts: '2026-12-29T01:00:05.000Z' } }),
      ].join('\n') + '\n',
      'utf8',
    )

    // 2. First manager instance recovers legacy JSONL and executes a new run
    const claudeAdapter = new ClaudeAdapter({ binary: mockClaude, preferNative: true })
    const m1 = new LocalAgentManager({
      profileDir,
      adapters: new Map([['claude', claudeAdapter]]),
    })
    expect(m1.listRuns().some(r => r.runId === 'call_legacy_wb_01' && r.agent === 'workbuddy')).toBe(true)

    const liveRun = await m1.execute(
      { agent: 'claude', prompt: 'check persistence', cwd: workDir, permissionMode: 'readonly' },
      { runId: 'run_persist_02' },
    )
    expect(liveRun.status).toBe('completed')

    // 3. Brand new manager instance (simulating dsh restart) loads BOTH runs from disk
    const m2 = new LocalAgentManager({
      profileDir,
      adapters: new Map([['claude', claudeAdapter]]),
    })
    const recovered = m2.listRuns()
    expect(recovered.length).toBe(2)
    expect(recovered[0].runId).toBe('run_persist_02')
    expect(recovered[0].prompt).toBe('check persistence')
    expect(recovered[1].runId).toBe('call_legacy_wb_01')
    expect(recovered[1].metrics.inputTokens).toBe(1200)
    expect(m2.getRun('run_persist_02')?.summary).toBeTruthy()
  })
})
