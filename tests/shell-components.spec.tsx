// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_LOCAL_AGENT_SETTINGS,
  type DelegationRunResult,
  type DelegationRunSnapshot,
  type LocalAgentId,
  type LocalAgentProbeStatus,
} from '../src/shared/protocol.js'
import { DelegateBar } from '../src/shell/DelegateBar.js'
import { DelegationRunCard } from '../src/shell/DelegationRunCard.js'
import { DiffDrawer, formatJsonlRecords, parseReadableLogEntries } from '../src/shell/DiffDrawer.js'
import { createTranslator } from '../src/shell/i18n.js'
import { LocalAgentsPage, clearLocalAgentsViewCache } from '../src/shell/LocalAgentsPage.js'
import { applyUaepEvents, toDelegationMirrorRow, useDelegationRun, type DelegationMirrorRow } from '../src/shell/mirror.js'
import type { AgentDelegateApi } from '../src/shell/remote.js'

afterEach(() => {
  cleanup()
  clearLocalAgentsViewCache()
})

function makeAgents(count: number): LocalAgentProbeStatus[] {
  const base: { id: LocalAgentId; name: string; state: LocalAgentProbeStatus['state'] }[] = [
    { id: 'claude', name: 'Claude Code', state: 'ready' },
    { id: 'codex', name: 'Codex', state: 'ready' },
    { id: 'cursor', name: 'Cursor', state: 'ready' },
    { id: 'antigravity', name: 'Antigravity', state: 'needs-auth' },
    { id: 'custom:gemini', name: 'Gemini CLI', state: 'ready' },
    { id: 'custom:opencode', name: 'OpenCode', state: 'ready' },
    { id: 'custom:aider', name: 'Aider', state: 'not-installed' },
    { id: 'custom:goose', name: 'Goose', state: 'unavailable' },
  ]
  return base.slice(0, count).map(item => ({
    id: item.id,
    displayName: item.name,
    state: item.state,
    executablePath: item.state === 'not-installed' ? undefined : `/usr/local/bin/${item.id}`,
    version: item.state === 'not-installed' ? undefined : '1.0.0',
    bridgeTier: item.id === 'claude' ? 'bundled-acp' : 'native-fallback',
    bridgeInstallable: item.id === 'codex',
    capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
    installHint: `npm i -g ${item.id}`,
    loginHint: `${item.id} login`,
    probedAt: new Date().toISOString(),
    latencyMs: 12,
  }))
}

describe('DelegateBar component', () => {
  it('renders 3 favorite pills + overflow picker for 8 agents, promotes chosen agent, and handles @ autocomplete + atomic Backspace', () => {
    const agents = makeAgents(8)
    const onLock = vi.fn()
    const onOpenManage = vi.fn()
    const onSubmit = vi.fn()

    render(
      <DelegateBar
        agents={agents}
        lockedAgent={null}
        onLockAgent={onLock}
        onOpenManage={onOpenManage}
        cwd="/Users/demo/project"
        onChangeCwd={vi.fn()}
        permissionMode="approve"
        onChangePermissionMode={vi.fn()}
        resumeSession={true}
        onChangeResumeSession={vi.fn()}
        onSubmit={onSubmit}
      />,
    )

    // Overflow pill shows 更多 +5
    const moreBtn = screen.getByTestId('pill-more')
    expect(moreBtn.textContent).toContain('更多 +5')

    // Open overflow picker, search for gemini, select it
    fireEvent.click(moreBtn)
    const search = screen.getByTestId('overflow-search-input')
    fireEvent.change(search, { target: { value: 'gemini' } })
    fireEvent.click(screen.getByTestId('overflow-item-custom:gemini'))
    expect(onLock).toHaveBeenCalledWith('custom:gemini')

    // Email must NOT trigger @ popover
    const input = screen.getByTestId('delegate-composer-input') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'user@claude.com' } })
    expect(screen.queryByTestId('mention-popover')).toBeNull()

    // Token-boundary @cl triggers popover and inserts atomic chip
    fireEvent.change(input, { target: { value: '@cl' } })
    expect(screen.getByTestId('mention-popover')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByTestId('mention-chip-claude')).toBeTruthy()

    // Backspace at position 0 deletes entire atomic chip
    input.setSelectionRange(0, 0)
    fireEvent.keyDown(input, { key: 'Backspace' })
    expect(screen.queryByTestId('mention-chip-claude')).toBeNull()
  })

  it('rejects forbidden system cwd like /', () => {
    const onChangeCwd = vi.fn()
    render(
      <DelegateBar
        agents={makeAgents(3)}
        lockedAgent={null}
        onLockAgent={vi.fn()}
        onOpenManage={vi.fn()}
        cwd="/Users/demo/app"
        onChangeCwd={onChangeCwd}
        permissionMode="approve"
        onChangePermissionMode={vi.fn()}
        resumeSession={false}
        onChangeResumeSession={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('cwd-selector-btn'))
    fireEvent.change(screen.getByTestId('cwd-input'), { target: { value: '/' } })
    fireEvent.click(screen.getByTestId('cwd-apply-btn'))
    expect(screen.getByTestId('cwd-error')).toBeTruthy()
    expect(onChangeCwd).not.toHaveBeenCalled()
  })
})

describe('DelegationRunCard & mirror replay', () => {
  const baseSnapshot: DelegationRunSnapshot = {
    runId: 'run_ui_1',
    agent: 'claude',
    displayName: 'Claude Code',
    prompt: 'Refactor remote.ts',
    cwd: '/tmp/app',
    permissionMode: 'approve',
    status: 'awaiting_approval',
    startedAt: new Date().toISOString(),
    summary: '',
    metrics: { durationMs: 2400, filesChanged: 0 },
    steps: [
      { id: 's1', kind: 'thinking', title: 'Analyzing RPC methods', status: 'done' },
      { id: 's2', kind: 'read', title: 'Read src/host/remote.ts', status: 'done', durationMs: 300 },
    ],
    diffs: [],
    pendingApproval: {
      approvalId: 'apr_1',
      action: 'write_file',
      summary: 'Write src/host/remote.ts (+38 -14)',
      detail: 'src/host/remote.ts',
      requestedAt: new Date().toISOString(),
    },
  }

  it('renders awaiting_approval inline approval bar and invokes allow / deny callbacks', () => {
    const onResolve = vi.fn()
    render(<DelegationRunCard snapshot={baseSnapshot} onResolveApproval={onResolve} />)
    expect(screen.getByTestId('inline-approval-bar')).toBeTruthy()

    fireEvent.click(screen.getByTestId('approval-allow-btn'))
    expect(onResolve).toHaveBeenCalledWith('run_ui_1', 'apr_1', { decision: 'allow' })
  })

  it('renders AUTH_REQUIRED recovery actions on failed card', () => {
    const onLogin = vi.fn()
    const onFallback = vi.fn()
    const failedSnap: DelegationRunSnapshot = {
      ...baseSnapshot,
      agent: 'antigravity',
      displayName: 'Antigravity',
      status: 'failed',
      pendingApproval: undefined,
      error: 'Not logged in',
      errorCode: 'AUTH_REQUIRED',
    }

    render(
      <DelegationRunCard
        snapshot={failedSnap}
        fallbackAgent={{ id: 'claude', displayName: 'Claude Code' }}
        onOpenLoginGuide={onLogin}
        onFallbackExecute={onFallback}
      />,
    )

    fireEvent.click(screen.getByTestId('action-open-login-guide'))
    expect(onLogin).toHaveBeenCalledWith('antigravity')
    fireEvent.click(screen.getByTestId('action-fallback-agent'))
    expect(onFallback).toHaveBeenCalledWith('claude', 'Refactor remote.ts')
  })

  it('auto-collapses >3 steps 500ms after completion and replays identically from mirror presentationMeta', async () => {
    const doneResult: DelegationRunResult = {
      ...baseSnapshot,
      status: 'completed',
      pendingApproval: undefined,
      summary: 'Refactored remote.ts cleanly.',
      steps: [
        { id: '1', kind: 'thinking', title: 'Step 1', status: 'done' },
        { id: '2', kind: 'read', title: 'Step 2', status: 'done' },
        { id: '3', kind: 'edit', title: 'Step 3', status: 'done' },
        { id: '4', kind: 'shell', title: 'Step 4', status: 'done' },
      ],
      diffs: [{ path: 'src/host/remote.ts', additions: 38, deletions: 14, patch: '+ok' }],
      metrics: { durationMs: 3200, filesChanged: 1, costUsd: 0.03 },
    }

    const row = toDelegationMirrorRow({
      toolName: 'delegate_local_agent',
      callId: 'run_ui_1',
      presentationMeta: doneResult,
    })
    expect(row?.staticResult).toEqual(doneResult)

    render(<DelegationRunCard snapshot={row!.staticResult!} />)
    await waitFor(() => {
      expect(screen.getByTestId('collapsed-indicator')).toBeTruthy()
    }, { timeout: 1500 })

    // Verify incremental UAEP merge by callId
    const merged = applyUaepEvents(baseSnapshot, [
      { seq: 1, ts: new Date().toISOString(), type: 'tool.start', callId: 'c9', kind: 'shell', title: 'pnpm test' },
      { seq: 2, ts: new Date().toISOString(), type: 'tool.end', callId: 'c9', ok: true, durationMs: 450, outputPreview: '6 passed' },
    ])
    const c9 = merged.steps.find(s => s.id === 'c9')
    expect(c9?.status).toBe('done')
    expect(c9?.outputPreview).toBe('6 passed')
  })
})

describe('DiffDrawer & LocalAgentsPage', () => {
  it('folds single-file diffs > 500 lines and switches to raw stdout log tab', async () => {
    const bigPatch = Array.from({ length: 540 }, (_, i) => `+line ${i + 1}`).join('\n')
    const snap: DelegationRunSnapshot = {
      runId: 'run_diff_1',
      agent: 'claude',
      displayName: 'Claude Code',
      prompt: 'big edit',
      cwd: '/tmp/app',
      permissionMode: 'auto',
      status: 'completed',
      startedAt: new Date().toISOString(),
      summary: 'Big diff done',
      metrics: { durationMs: 1000, filesChanged: 1 },
      steps: [],
      diffs: [{ path: 'src/big.ts', additions: 540, deletions: 0, patch: bigPatch }],
    }

    render(
      <DiffDrawer
        snapshot={snap}
        readRawLog={async () => '{"line":"raw-log-content"}'}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByTestId('expand-oversized-diff-btn')).toBeTruthy()
    fireEvent.click(screen.getByTestId('expand-oversized-diff-btn'))
    expect(screen.queryByTestId('expand-oversized-diff-btn')).toBeNull()

    fireEvent.click(screen.getByTestId('drawer-tab-logs'))
    await waitFor(() => {
      expect(screen.getByTestId('raw-log-pre').textContent).toContain('raw-log-content')
    })

    // Readable log parser coalesces streaming deltas, pairs tools, and filters protocol JSON noise
    const formatted = parseReadableLogEntries([
      JSON.stringify({ stream: 'stdout', ts: '2026-12-29T05:43:41.307Z', line: '{"event":"step_update","step_update":{"state":"ACTIVE"}}' }),
      JSON.stringify({ event: { type: 'run.started', model: 'gemini-3-pro', bridgeTier: 'native-fallback', localSessionId: 'sess_abc123', seq: 1, ts: '2026-12-29T05:43:41.309Z' } }),
      JSON.stringify({ event: { type: 'message.delta', text: '你好，', seq: 2, ts: '2026-12-29T05:43:42.000Z' } }),
      JSON.stringify({ event: { type: 'message.delta', text: '世界！', seq: 3, ts: '2026-12-29T05:43:42.100Z' } }),
      JSON.stringify({ event: { type: 'run.finished', status: 'completed', summary: '你好，世界！', metrics: { durationMs: 1200, inputTokens: 100, outputTokens: 20, filesChanged: 0 }, seq: 4, ts: '2026-12-29T05:43:42.500Z' } }),
    ].join('\n'))
    expect(formatted.some(e => e.kind === 'output' && e.body === '你好，世界！')).toBe(true)
    expect(formatted.some(e => e.body?.includes('step_update'))).toBe(false)

    // Raw JSONL formatter pretty-prints and unwraps nested JSON inside `line`
    const prettyRecords = formatJsonlRecords(
      JSON.stringify({ stream: 'stdout', ts: '2026-12-29T05:43:41.307Z', line: '{"event":"init","ok":true}' }),
    )
    expect(prettyRecords).toHaveLength(1)
    expect(prettyRecords[0].tag).toBe('stdout')
    expect(prettyRecords[0].pretty).toContain('"event": "init"')
    expect(prettyRecords[0].pretty).not.toContain('\\"event\\"')
  })

  it('renders all 4 agent states on LocalAgentsPage and triggers bridge install & use-in-chat', async () => {
    const agents = makeAgents(8)
    const onUseInChat = vi.fn()
    const installMock = vi.fn(async (id: LocalAgentId) => ({
      agentId: id,
      ok: true,
      resolution: { tier: 'managed-acp' as const, entryPath: '/tmp/codex-acp', version: '1.0.0' },
      durationMs: 20,
    }))
    const api: AgentDelegateApi = {
      probeLocalAgents: vi.fn(async () => ({ probedAt: new Date().toISOString(), agents })),
      installLocalAgentBridge: installMock,
      listLocalAgentRuns: vi.fn(async () => []),
      pollLocalAgentEvents: vi.fn(async () => ({ events: [], done: true, cursor: 0 })),
      resolveLocalAgentApproval: vi.fn(async () => ({ ok: true })),
      cancelLocalAgentRun: vi.fn(async () => ({ ok: true, status: 'aborted' as const })),
      saveLocalAgentConfig: vi.fn(async (cfg) => ({ ...DEFAULT_LOCAL_AGENT_SETTINGS, ...cfg })),
      getLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      extendLocalAgentTimeout: vi.fn(async () => ({ ok: true })),
      readLocalAgentRunLog: vi.fn(async () => ''),
      mergeLocalAgentWorktree: vi.fn(async () => ({ ok: true })),
      setSessionDelegationMeta: vi.fn(async () => ({ ok: true })),
    }

    render(<LocalAgentsPage api={api} onUseInChat={onUseInChat} />)
    await waitFor(() => {
      expect(screen.getByTestId('agent-card-claude')).toBeTruthy()
    })

    expect(screen.getByTestId('agent-card-claude').getAttribute('data-state')).toBe('ready')
    expect(screen.getByTestId('agent-card-antigravity').getAttribute('data-state')).toBe('needs-auth')
    expect(screen.getByTestId('agent-card-custom:aider').getAttribute('data-state')).toBe('not-installed')
    expect(screen.getByTestId('agent-card-custom:goose').getAttribute('data-state')).toBe('unavailable')

    // Grouped compact list view renders status sections and expands details on demand
    expect(screen.getByTestId('agents-list-view')).toBeTruthy()
    expect(screen.getByTestId('agent-group-ready')).toBeTruthy()
    expect(screen.getByTestId('agent-group-needs-auth')).toBeTruthy()
    expect(screen.getByTestId('agent-group-not-installed')).toBeTruthy()
    expect(screen.getByTestId('agent-group-unavailable')).toBeTruthy()
    expect(screen.queryByTestId('agent-details-claude')).toBeNull()
    fireEvent.click(screen.getByTestId('toggle-details-claude'))
    expect(screen.getByTestId('agent-details-claude').textContent).toContain('/usr/local/bin/claude')

    fireEvent.click(screen.getByTestId('install-bridge-codex'))
    await waitFor(() => {
      expect(installMock).toHaveBeenCalledWith('codex')
    })

    fireEvent.click(screen.getByTestId('use-in-chat-claude'))
    expect(onUseInChat).toHaveBeenCalledWith('claude')
  })

  it('pauses auto-follow on upward scroll in DelegationRunCard and renders jump-to-latest button', () => {
    const runningSnap: DelegationRunSnapshot = {
      runId: 'run_scroll_1',
      agent: 'claude',
      displayName: 'Claude Code',
      prompt: 'long task',
      cwd: '/tmp/app',
      permissionMode: 'approve',
      status: 'running',
      startedAt: new Date().toISOString(),
      summary: '',
      metrics: { durationMs: 1200, filesChanged: 0 },
      steps: [
        { id: '1', kind: 'thinking', title: 'Step 1', status: 'done' },
        { id: '2', kind: 'read', title: 'Step 2', status: 'done' },
      ],
      diffs: [],
    }
    render(<DelegationRunCard snapshot={runningSnap} />)
    const list = screen.getByTestId('run-steps-list')
    Object.defineProperty(list, 'scrollHeight', { value: 600, configurable: true })
    Object.defineProperty(list, 'clientHeight', { value: 280, configurable: true })
    Object.defineProperty(list, 'scrollTop', { value: 20, writable: true, configurable: true })

    fireEvent.scroll(list)
    const jumpBtn = screen.getByTestId('jump-to-latest-btn')
    expect(jumpBtn).toBeTruthy()

    fireEvent.click(jumpBtn)
    expect(screen.queryByTestId('jump-to-latest-btn')).toBeNull()
  })

  it('hydrates live events via useDelegationRun and stops polling once completed', async () => {
    let calls = 0
    const pollApi = {
      pollLocalAgentEvents: vi.fn(async (_runId: string, afterSeq = 0) => {
        calls++
        if (calls === 1) {
          return {
            cursor: 2,
            done: false,
            events: [
              { seq: 1, ts: new Date().toISOString(), type: 'run.started' as const, model: 'sonnet' },
              { seq: 2, ts: new Date().toISOString(), type: 'tool.start' as const, callId: 'c1', kind: 'read' as const, title: 'Read app.ts' },
            ],
          }
        }
        return {
          cursor: 4,
          done: true,
          events: [
            { seq: 3, ts: new Date().toISOString(), type: 'tool.end' as const, callId: 'c1', ok: true, durationMs: 80 },
            {
              seq: 4,
              ts: new Date().toISOString(),
              type: 'run.finished' as const,
              status: 'completed' as const,
              summary: 'Hydrated complete.',
              metrics: { durationMs: 200, filesChanged: 0 },
            },
          ],
        }
      }),
    }

    const row: DelegationMirrorRow = {
      kind: 'delegation',
      runId: 'run_live_1',
      agent: 'claude',
      prompt: 'hydrate me',
      cwd: '/tmp/app',
      permissionMode: 'readonly',
    }

    function LiveHarness() {
      const snap = useDelegationRun(pollApi, row, 25)
      return <DelegationRunCard snapshot={snap} />
    }

    render(<LiveHarness />)
    await waitFor(() => {
      expect(screen.getByTestId('run-summary-box').textContent).toContain('Hydrated complete.')
    }, { timeout: 1500 })
    expect(pollApi.pollLocalAgentEvents).toHaveBeenCalledTimes(2)
  })

  it('renders English locale strings when createTranslator("en") is supplied', async () => {
    const tEn = createTranslator('en')
    render(
      <DelegateBar
        agents={makeAgents(5)}
        lockedAgent={null}
        onLockAgent={vi.fn()}
        onOpenManage={vi.fn()}
        cwd="/Users/demo/app"
        onChangeCwd={vi.fn()}
        permissionMode="approve"
        onChangePermissionMode={vi.fn()}
        resumeSession={true}
        onChangeResumeSession={vi.fn()}
        t={tEn}
      />,
    )
    expect(screen.getByTestId('pill-dsh').textContent).toBe('DSH Main Chat')
    expect(screen.getByTestId('pill-more').textContent).toContain('More +2')
    expect(screen.getByTestId('pill-manage').textContent).toContain('Manage…')
  })
})
