import { createServer, type Server } from 'node:http'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { AntigravityAdapter } from '../src/host/adapters/antigravity.js'
import type { LocalAgentAdapter } from '../src/host/adapters/base.js'
import { CodexAdapter } from '../src/host/adapters/codex.js'
import { CustomCliAdapter } from '../src/host/adapters/custom-cli.js'
import { LocalAgentManager } from '../src/host/manager.js'
import { AgentDelegateRemote } from '../src/host/remote.js'
import { createLocalAgentToolDefinition } from '../src/host/tool.js'
import type { LocalAgentId } from '../src/shared/protocol.js'

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')
const mockAcpAgent = join(fixturesDir, 'mock-acp-agent.mjs')
const mockCodexAppServer = join(fixturesDir, 'mock-codex-appserver.mjs')
const mockCustomNdjson = join(fixturesDir, 'mock-custom-ndjson.mjs')

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Tier-1 transports: ACP stdio, Codex app-server, Antigravity HTTP/SSE, Custom NDJSON', () => {
  it('runs CustomCliAdapter(protocol: acp) over stdio JSON-RPC with approval bridge and session/load resume', async () => {
    const workDir = makeTempDir('dsh-acp-work-')
    const profileDir = makeTempDir('dsh-acp-prof-')

    const acpAdapter = new CustomCliAdapter({
      id: 'gemini',
      displayName: 'Gemini ACP',
      command: mockAcpAgent,
      args: [],
      protocol: 'acp',
    })
    const manager = new LocalAgentManager({
      profileDir,
      adapters: new Map([[acpAdapter.id, acpAdapter]]),
    })

    // Turn 1: triggers ACP session/request_permission -> allow_once
    const runPromise = manager.execute(
      { agent: acpAdapter.id, prompt: '[ACP_APPROVAL] edit app.ts', cwd: workDir, permissionMode: 'approve' },
      { sessionId: 'sess_acp', runId: 'run_acp_1' },
    )

    let approvalId: string | undefined
    for (let i = 0; i < 60; i++) {
      const snap = manager.getRun('run_acp_1')
      if (snap?.status === 'awaiting_approval' && snap.pendingApproval) {
        approvalId = snap.pendingApproval.approvalId
        break
      }
      await new Promise(r => setTimeout(r, 25))
    }
    expect(approvalId).toBeDefined()
    expect(manager.resolveApproval('run_acp_1', approvalId!, { decision: 'allow' }).ok).toBe(true)

    const r1 = await runPromise
    expect(r1.status).toBe('completed')
    expect(r1.localSessionId).toBe('acp_sess_001')
    expect(r1.summary).toContain('perm=opt_allow_once')
    expect(r1.steps.some(s => s.kind === 'thinking' && s.title === 'ACP thinking step')).toBe(true)
    expect(r1.steps.some(s => s.id === 'acp_tc_1' && s.status === 'done')).toBe(true)

    // Turn 2: resumes via session/load
    const r2 = await manager.execute(
      { agent: acpAdapter.id, prompt: 'continue', cwd: workDir, permissionMode: 'readonly', resumeSession: true },
      { sessionId: 'sess_acp', runId: 'run_acp_2' },
    )
    expect(r2.status).toBe('completed')
    expect(r2.summary).toContain('acp_sess_001')
  })

  it('runs CustomCliAdapter(protocol: ndjson) with configurable fieldMap', async () => {
    const workDir = makeTempDir('dsh-ndjson-work-')
    const profileDir = makeTempDir('dsh-ndjson-prof-')
    const adapter = new CustomCliAdapter({
      id: 'mycli',
      displayName: 'My NDJSON CLI',
      command: mockCustomNdjson,
      args: [],
      protocol: 'ndjson',
      fieldMap: { typeField: 'kind', textField: 'msg', toolNameField: 'fn', sessionIdField: 'sid' },
    })
    const manager = new LocalAgentManager({ profileDir, adapters: new Map([[adapter.id, adapter]]) })

    const res = await manager.execute({ agent: adapter.id, prompt: 'search', cwd: workDir, permissionMode: 'readonly' })
    expect(res.status).toBe('completed')
    expect(res.localSessionId).toBe('cust_sess_42')
    expect(res.steps.some(s => s.title === 'custom_search' && s.status === 'done')).toBe(true)
    expect(res.summary).toContain('Custom NDJSON summary result.')
  })

  it('runs CodexAdapter Tier-1 codex app-server JSON-RPC with approval bridge and thread/resume', async () => {
    const workDir = makeTempDir('dsh-codex-app-work-')
    const profileDir = makeTempDir('dsh-codex-app-prof-')
    const adapter = new CodexAdapter({ binary: mockCodexAppServer, preferAppServer: true })
    const manager = new LocalAgentManager({ profileDir, adapters: new Map([['codex', adapter]]) })

    const p1 = manager.execute(
      { agent: 'codex', prompt: '[APP_APPROVAL] fix failing test', cwd: workDir, permissionMode: 'approve' },
      { sessionId: 's_app', runId: 'run_codex_app_1' },
    )

    let aprId: string | undefined
    for (let i = 0; i < 60; i++) {
      const snap = manager.getRun('run_codex_app_1')
      if (snap?.status === 'awaiting_approval' && snap.pendingApproval) {
        aprId = snap.pendingApproval.approvalId
        break
      }
      await new Promise(r => setTimeout(r, 25))
    }
    expect(aprId).toBeDefined()
    manager.resolveApproval('run_codex_app_1', aprId!, { decision: 'allow_all' })

    const r1 = await p1
    expect(r1.status).toBe('completed')
    expect(r1.localSessionId).toBe('thrd_app_8812')
    expect(r1.metrics.inputTokens).toBe(210)
    expect(r1.summary).toContain('approval=acceptForSession')

    // Resume via thread/resume
    const r2 = await manager.execute(
      { agent: 'codex', prompt: 'verify again', cwd: workDir, permissionMode: 'readonly', resumeSession: true },
      { sessionId: 's_app' },
    )
    expect(r2.status).toBe('completed')
    expect(r2.summary).toContain('thrd_app_8812')
  })

  it('runs AntigravityAdapter over Local Conversations HTTP+SSE API (probe, SSE stream, resume, 401 AUTH_REQUIRED)', async () => {
    const workDir = makeTempDir('dsh-agy-http-work-')
    const profileDir = makeTempDir('dsh-agy-http-prof-')
    let forceUnauth = false

    const server: Server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname === '/health') {
        res.writeHead(forceUnauth ? 401 : 200)
        res.end('ok')
        return
      }
      if (forceUnauth) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'unauthorized' }))
        return
      }
      if (url.pathname === '/conversations' && req.method === 'POST') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(`data: ${JSON.stringify({ type: 'conversation.started', conversationId: 'conv_http_99', model: 'gemini-3-pro' })}\n\n`)
        res.write(`data: ${JSON.stringify({ type: 'thinking', text: 'HTTP SSE reasoning' })}\n\n`)
        res.write(`data: ${JSON.stringify({ type: 'tool.start', callId: 't1', kind: 'read', title: 'Read docs' })}\n\n`)
        res.write(`data: ${JSON.stringify({ type: 'tool.end', callId: 't1', ok: true, durationMs: 25 })}\n\n`)
        res.write(`data: ${JSON.stringify({ type: 'result', conversationId: 'conv_http_99', summary: 'HTTP SSE done.' })}\n\n`)
        res.end()
        return
      }
      if (url.pathname === '/conversations/conv_http_99/messages' && req.method === 'POST') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ conversationId: 'conv_http_99', summary: 'Resumed HTTP conversation.' }))
        return
      }
      res.writeHead(404)
      res.end()
    })

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    const { port } = server.address() as { port: number }
    const endpoint = `http://127.0.0.1:${port}`

    try {
      const adapter = new AntigravityAdapter({ binary: '/nonexistent/agy', httpEndpoint: endpoint, preferHttp: true })
      const probeOk = await adapter.probe(new AbortController().signal)
      expect(probeOk.state).toBe('ready')

      const manager = new LocalAgentManager({ profileDir, adapters: new Map([['antigravity', adapter]]) })
      const r1 = await manager.execute(
        { agent: 'antigravity', prompt: 'analyze', cwd: workDir, permissionMode: 'readonly' },
        { sessionId: 's_http' },
      )
      expect(r1.status).toBe('completed')
      expect(r1.localSessionId).toBe('conv_http_99')
      expect(r1.summary).toContain('HTTP SSE done.')

      const r2 = await manager.execute(
        { agent: 'antigravity', prompt: 'follow up', cwd: workDir, permissionMode: 'readonly', resumeSession: true },
        { sessionId: 's_http' },
      )
      expect(r2.status).toBe('completed')
      expect(r2.summary).toContain('Resumed HTTP conversation.')

      forceUnauth = true
      const rUnauth = await manager.execute(
        { agent: 'antigravity', prompt: 'fail auth', cwd: workDir, permissionMode: 'readonly' },
        { sessionId: 's_http2' },
      )
      expect(rUnauth.status).toBe('failed')
      expect(rUnauth.errorCode).toBe('AUTH_REQUIRED')
    } finally {
      server.close()
    }
  })
})

describe('Governance edge cases: concurrency, write mutex, approvals, timeouts, resumeSession=false, Remote RPC', () => {
  it('enforces maxConcurrency=2 across 3 queued runs and workspace write mutex for overlapping writes', async () => {
    const workDir1 = realpathSync(makeTempDir('dsh-conc-1-'))
    const workDir2 = realpathSync(makeTempDir('dsh-conc-2-'))
    const workDir3 = realpathSync(makeTempDir('dsh-conc-3-'))
    const profileDir = makeTempDir('dsh-conc-prof-')

    let activeCount = 0
    let maxActive = 0
    let activeSameDirWrites = 0
    let maxSameDirWrites = 0

    const slowStub: LocalAgentAdapter = {
      id: 'claude',
      displayName: 'Stub',
      capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
      async probe() {
        return { id: 'claude', displayName: 'Stub', state: 'ready', bridgeTier: 'native-fallback', capabilities: this.capabilities, probedAt: '', latencyMs: 1 }
      },
      async run(input) {
        activeCount++
        maxActive = Math.max(maxActive, activeCount)
        if (input.permissionMode !== 'readonly' && input.cwd === workDir1) {
          activeSameDirWrites++
          maxSameDirWrites = Math.max(maxSameDirWrites, activeSameDirWrites)
        }
        await new Promise(r => setTimeout(r, 80))
        if (input.permissionMode !== 'readonly' && input.cwd === workDir1) {
          activeSameDirWrites--
        }
        activeCount--
        return { status: 'completed', summary: 'done' }
      },
    }

    const manager = new LocalAgentManager({
      profileDir,
      adapters: new Map([['claude', slowStub]]),
      settings: { maxConcurrency: 2 },
    })

    // 3 concurrent readonly runs in separate dirs -> peak active === 2
    await Promise.all([
      manager.execute({ agent: 'claude', prompt: '1', cwd: workDir1, permissionMode: 'readonly' }),
      manager.execute({ agent: 'claude', prompt: '2', cwd: workDir2, permissionMode: 'readonly' }),
      manager.execute({ agent: 'claude', prompt: '3', cwd: workDir3, permissionMode: 'readonly' }),
    ])
    expect(maxActive).toBe(2)

    // 2 concurrent write-capable runs in same cwd without Worktree -> serialized by mutex (peak === 1)
    await Promise.all([
      manager.execute({ agent: 'claude', prompt: 'w1', cwd: workDir1, permissionMode: 'auto' }),
      manager.execute({ agent: 'claude', prompt: 'w2', cwd: workDir1, permissionMode: 'auto' }),
    ])
    expect(maxSameDirWrites).toBe(1)
  })

  it('handles allow_all, destructive command escalation in auto mode, deny with reason, approval timeout, and resumeSession=false', async () => {
    const workDir = makeTempDir('dsh-apr-edge-')
    const profileDir = makeTempDir('dsh-apr-edge-prof-')
    const decisions: string[] = []
    const receivedResumeIds: (string | undefined)[] = []

    const aprStub: LocalAgentAdapter = {
      id: 'claude',
      displayName: 'AprStub',
      capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
      async probe() {
        return { id: 'claude', displayName: 'AprStub', state: 'ready', bridgeTier: 'native-fallback', capabilities: this.capabilities, probedAt: '', latencyMs: 1 }
      },
      async run(input) {
        receivedResumeIds.push(input.resumeSessionId)
        if (input.prompt === 'allow_all_then_destructive') {
          const d1 = await input.requestApproval({ action: 'write_file', summary: 'Write a.ts', detail: 'a.ts' })
          const d2 = await input.requestApproval({ action: 'write_file', summary: 'Write b.ts', detail: 'b.ts' })
          const d3 = await input.requestApproval({ action: 'run_command', summary: 'Push', detail: 'git push origin main --force' })
          decisions.push(d1.decision, d2.decision, `${d3.decision}:${d3.reason ?? ''}`)
          return { status: 'completed', summary: 'ok', localSessionId: 'sess_keep' }
        }
        if (input.prompt === 'timeout_approval') {
          const d = await input.requestApproval({ action: 'write_file', summary: 'Write slow.ts', detail: 'slow.ts' })
          decisions.push(`${d.decision}:${d.reason ?? ''}`)
          return { status: 'completed', summary: 'timed-out-approval' }
        }
        return { status: 'completed', summary: 'fresh', localSessionId: 'sess_fresh' }
      },
    }

    const manager = new LocalAgentManager({
      profileDir,
      adapters: new Map([['claude', aprStub]]),
      approvalTimeoutMs: 80,
    })

    // Test allow_all -> auto-allows d2, STILL prompts on destructive d3 -> deny with reason
    const p1 = manager.execute(
      { agent: 'claude', prompt: 'allow_all_then_destructive', cwd: workDir, permissionMode: 'approve' },
      { sessionId: 's_edge', runId: 'run_edge_1' },
    )
    // Wait for first approval (a.ts)
    for (let i = 0; i < 40; i++) {
      const snap = manager.getRun('run_edge_1')
      if (snap?.pendingApproval?.summary === 'Write a.ts') {
        manager.resolveApproval('run_edge_1', snap.pendingApproval.approvalId, { decision: 'allow_all' })
        break
      }
      await new Promise(r => setTimeout(r, 15))
    }
    // d2 (b.ts) auto-allows; wait for destructive d3
    for (let i = 0; i < 40; i++) {
      const snap = manager.getRun('run_edge_1')
      if (snap?.pendingApproval?.destructive) {
        manager.resolveApproval('run_edge_1', snap.pendingApproval.approvalId, { decision: 'deny', reason: 'no force push' })
        break
      }
      await new Promise(r => setTimeout(r, 15))
    }
    await p1
    expect(decisions.slice(0, 3)).toEqual(['allow_all', 'allow', 'deny:no force push'])

    // Test approval timeout auto-deny
    await manager.execute(
      { agent: 'claude', prompt: 'timeout_approval', cwd: workDir, permissionMode: 'approve' },
      { sessionId: 's_edge', runId: 'run_edge_2' },
    )
    expect(decisions[3]).toContain('deny:Approval timed out')

    // Test resumeSession=false omits prior localSessionId
    await manager.execute(
      { agent: 'claude', prompt: 'fresh_run', cwd: workDir, permissionMode: 'readonly', resumeSession: false },
      { sessionId: 's_edge' },
    )
    expect(receivedResumeIds[receivedResumeIds.length - 1]).toBeUndefined()
  })

  it('handles exec.signal abort, extendTimeout, AgentDelegateRemote unknown runId, pollLocalAgentEvents cursor, and dispose cleanup', async () => {
    const workDir = makeTempDir('dsh-rpc-edge-')
    const profileDir = makeTempDir('dsh-rpc-edge-prof-')
    let disposedCalled = false

    const cordisCtx = new Context()

    const hangStub: LocalAgentAdapter = {
      id: 'claude',
      displayName: 'HangStub',
      capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
      async probe() {
        return { id: 'claude', displayName: 'HangStub', state: 'ready', bridgeTier: 'native-fallback', capabilities: this.capabilities, probedAt: '', latencyMs: 1 }
      },
      async run(input) {
        input.emit({ type: 'run.started', model: 'm1' })
        input.emit({ type: 'thinking', text: 'step-a' })
        await new Promise<void>(resolve => {
          input.signal.addEventListener('abort', () => {
            disposedCalled = true
            resolve()
          }, { once: true })
        })
        return { status: 'aborted', summary: '' }
      },
    }

    const remote = new AgentDelegateRemote(cordisCtx, { profileDir, adapters: [hangStub] })
    const toolDef = createLocalAgentToolDefinition(remote.manager)

    // Unknown runId returns structured error without throwing
    expect((await remote.cancelLocalAgentRun('nonexistent')).ok).toBe(false)
    expect((await remote.resolveLocalAgentApproval('nonexistent', 'apr_x', 'allow')).ok).toBe(false)

    // Test exec.signal abort propagation & incremental poll cursor
    const ac = new AbortController()
    const execPromise = toolDef.execute(
      { agent: 'claude', prompt: 'wait', cwd: workDir, permissionMode: 'readonly' },
      { callId: 'run_sig_1', signal: ac.signal },
    )
    await new Promise(r => setTimeout(r, 40))

    const poll1 = await remote.pollLocalAgentEvents('run_sig_1', 0)
    expect(poll1.events.length).toBeGreaterThanOrEqual(2)
    const poll2 = await remote.pollLocalAgentEvents('run_sig_1', poll1.cursor)
    expect(poll2.events).toHaveLength(0)

    expect((await remote.extendLocalAgentTimeout('run_sig_1', 300)).ok).toBe(true)

    ac.abort()
    const abortedRes = (await execPromise) as { status: string }
    expect(abortedRes.status).toBe('aborted')

    // Test Cordis dispose event terminates active runs
    disposedCalled = false
    const pDispose = remote.manager.execute(
      { agent: 'claude', prompt: 'wait-dispose', cwd: workDir, permissionMode: 'readonly' },
      { runId: 'run_disp_1' },
    )
    await new Promise(r => setTimeout(r, 40))
    cordisCtx.emit('dispose')
    const dispRes = await pDispose
    expect(disposedCalled).toBe(true)
    expect(dispRes.status).toBe('aborted')
  })
})
