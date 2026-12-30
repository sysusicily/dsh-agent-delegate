// @vitest-environment happy-dom
import type { Context } from '@deepseek-ai/cordis'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  extractDelegationAssignments,
  extractExplicitMentions,
  installDelegationContext,
  resolveExplicitRoute,
  type PreStepPayload,
  type StepDecision,
} from '../src/host/context.js'
import {
  DEFAULT_LOCAL_AGENT_SETTINGS,
  type DelegationRunSnapshot,
  type LocalAgentId,
  type LocalAgentProbeStatus,
} from '../src/shared/protocol.js'
import { detectAtTrigger } from '../src/shell/DelegateBar.js'
import {
  ActiveDelegationDock,
  agentDelegateUserTextRule,
  detectDollarTrigger,
  DollarAgentOverlay,
  findAllDraftDelegatedAgents,
  findDollarTokenSpanInDraft,
  insertNativeAgentReference,
  readTextBeforeCaret,
  registerDynamicAgentMeta,
  type DraftChipSpan,
} from '../src/shell/index.js'
import type { AgentDelegateApi } from '../src/shell/remote.js'

afterEach(() => {
  cleanup()
})

function makeProbeAgent(
  id: LocalAgentId,
  displayName: string,
  state: LocalAgentProbeStatus['state'] = 'ready',
): LocalAgentProbeStatus {
  return {
    id,
    displayName,
    state,
    defaultModel: 'default-model',
    bridgeTier: 'bundled-acp',
    capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
    probedAt: '2026-12-30T06:00:00.000Z',
    latencyMs: 18,
  }
}

function makeRunSnapshot(
  overrides: Partial<DelegationRunSnapshot> & { runId: string; agent: LocalAgentId; displayName: string },
): DelegationRunSnapshot {
  return {
    prompt: 'task',
    cwd: '/Users/demo/project',
    permissionMode: 'approve',
    status: 'running',
    startedAt: new Date().toISOString(),
    summary: '',
    metrics: { durationMs: 0, filesChanged: 0 },
    steps: [],
    diffs: [],
    ...overrides,
  }
}

describe('Multi-invocation $ / ¥ / ￥ trigger detection and Lexical editor DOM handling', () => {
  it('detects $ / ¥ / ￥ after Chinese punctuation, CJK text, newlines, and opaque chips while rejecting currency & ASCII mid-word', () => {
    // Punctuation & CJK boundaries
    expect(detectDollarTrigger('$claude 写前端，¥')).toEqual({ query: '', startIndex: 12, triggerChar: '¥' })
    expect(detectDollarTrigger('$claude 写前端，￥co')).toEqual({ query: 'co', startIndex: 12, triggerChar: '￥' })
    expect(detectDollarTrigger('请¥wb')).toEqual({ query: 'wb', startIndex: 1, triggerChar: '¥' })
    expect(detectDollarTrigger('写前端；再让$cl')).toEqual({ query: 'cl', startIndex: 6, triggerChar: '$' })
    expect(detectDollarTrigger('\uFFFC$')).toEqual({ query: '', startIndex: 1, triggerChar: '$' })
    expect(detectDollarTrigger('\uFFFC¥qwen')).toEqual({ query: 'qwen', startIndex: 1, triggerChar: '¥' })
    expect(detectDollarTrigger('fix auth.ts\n$codex')).toEqual({ query: 'codex', startIndex: 12, triggerChar: '$' })

    // Still rejects ASCII mid-word, repeated symbols, and numeric currency
    expect(detectDollarTrigger('foo$claude')).toBeNull()
    expect(detectDollarTrigger('foo¥claude')).toBeNull()
    expect(detectDollarTrigger('$$')).toBeNull()
    expect(detectDollarTrigger('¥¥')).toBeNull()
    expect(detectDollarTrigger('价格¥100')).toBeNull()
    expect(detectDollarTrigger('预算 $250')).toBeNull()
    expect(detectDollarTrigger('花了 ￥99')).toBeNull()

    // DelegateBar detectAtTrigger also supports ¥ / ￥ while protecting emails
    expect(detectAtTrigger('写前端，¥cl')).toEqual({ query: 'cl', startIndex: 4 })
    expect(detectAtTrigger('请￥千问')).toEqual({ query: '千问', startIndex: 1 })
    expect(detectAtTrigger('user@claude.com')).toBeNull()
    expect(detectAtTrigger('foo¥claude')).toBeNull()
    expect(detectAtTrigger('¥100')).toBeNull()
  })

  it('collapses opaque Lexical ReferenceChips to U+FFFC and preserves <br>/<p> line breaks in readTextBeforeCaret', () => {
    const editor = document.createElement('div')
    editor.setAttribute('contenteditable', 'true')
    editor.innerHTML =
      '<p><span data-composer-chip="agent-delegate" contenteditable="false"><span>⚡</span><span>$WorkBuddy</span></span><span> fix auth.ts</span><br><span>¥co</span></p>'
    document.body.appendChild(editor)

    // Caret at end of editor -> chip collapses to U+FFFC and <br> emits \n
    const text = readTextBeforeCaret(editor)
    expect(text).toBe('\uFFFC fix auth.ts\n¥co')
    expect(detectDollarTrigger(text)).toEqual({ query: 'co', startIndex: 14, triggerChar: '¥' })

    // Moving caret right after the opaque chip does NOT leak `$WorkBuddy` and does NOT trigger popover
    const sel = window.getSelection()!
    const p = editor.querySelector('p')!
    const range = document.createRange()
    range.setStart(p, 1)
    range.collapse(true)
    sel.removeAllRanges()
    sel.addRange(range)
    const afterChip = readTextBeforeCaret(editor)
    expect(afterChip).toBe('\uFFFC')
    expect(detectDollarTrigger(afterChip)).toBeNull()

    // Two paragraph blocks separated by <p> boundary also emit \n
    editor.innerHTML = '<p>fix auth.ts</p><p>$claude</p>'
    sel.removeAllRanges()
    expect(readTextBeforeCaret(editor)).toBe('fix auth.ts\n$claude')
    expect(detectDollarTrigger(readTextBeforeCaret(editor))).toEqual({ query: 'claude', startIndex: 12, triggerChar: '$' })

    editor.remove()
  })

  it('allows invoking $ and ¥ multiple times in the same DollarAgentOverlay session across inserted chips', async () => {
    const insertedCalls: Array<{ id: LocalAgentId; query: string; triggerChar?: string }> = []
    const agents = [
      makeProbeAgent('claude', 'Claude Code'),
      makeProbeAgent('codex', 'Codex'),
      makeProbeAgent('workbuddy', 'WorkBuddy'),
      makeProbeAgent('custom:goose', 'Goose'),
    ]
    const api = {
      probeLocalAgents: vi.fn(async () => ({ probedAt: '2026-12-30T06:00:00.000Z', agents })),
    }

    render(
      <div data-composer-card="">
        <div data-composer-input="" contentEditable suppressContentEditableWarning />
        <DollarAgentOverlay
          api={api}
          sessionId="sess_multi"
          onInsertNativeReference={(agent, query, triggerChar) => {
            insertedCalls.push({ id: agent.id, query, triggerChar })
            return true
          }}
        />
      </div>,
    )

    await waitFor(() => expect(api.probeLocalAgents).toHaveBeenCalled())
    const editor = document.querySelector('[data-composer-input]') as HTMLElement

    // 1st invocation: `$cl` -> Claude Code
    editor.innerHTML = '<p>$cl</p>'
    fireEvent.input(editor)
    await waitFor(() => expect(screen.getByTestId('dollar-option-claude')).toBeTruthy())
    fireEvent.keyDown(editor, { key: 'Enter' })
    expect(insertedCalls[0]).toEqual({ id: 'claude', query: 'cl', triggerChar: '$' })
    expect(screen.queryByTestId('dollar-agent-popover')).toBeNull()

    // Simulate Lexical inserting chip #1, user typing task #1 with Chinese comma, then `¥co`
    editor.innerHTML =
      '<p><span data-composer-chip="agent-delegate" contenteditable="false">$Claude Code</span><span> 写前端页面，¥co</span></p>'
    fireEvent.input(editor)
    await waitFor(() => {
      expect(screen.getByTestId('dollar-agent-popover')).toBeTruthy()
      expect(screen.getByTestId('dollar-option-codex')).toBeTruthy()
    })
    fireEvent.keyDown(editor, { key: 'Enter' })
    expect(insertedCalls[1]).toEqual({ id: 'codex', query: 'co', triggerChar: '¥' })
    expect(screen.queryByTestId('dollar-agent-popover')).toBeNull()

    // Simulate Lexical inserting chip #2, user pressing newline after English word, then `￥wb` via IME compositionend
    editor.innerHTML =
      '<p><span data-composer-chip="agent-delegate" contenteditable="false">$Claude Code</span><span> 写前端，</span><span data-composer-chip="agent-delegate" contenteditable="false">$Codex</span><span> write api.ts</span><br><span>￥wb</span></p>'
    fireEvent.compositionStart(editor)
    fireEvent.input(editor)
    // Popover stays closed while composing
    expect(screen.queryByTestId('dollar-agent-popover')).toBeNull()
    fireEvent.compositionEnd(editor)
    await waitFor(() => {
      expect(screen.getByTestId('dollar-agent-popover')).toBeTruthy()
      expect(screen.getByTestId('dollar-option-workbuddy')).toBeTruthy()
    })
    fireEvent.click(screen.getByTestId('dollar-option-workbuddy'))
    expect(insertedCalls[2]).toEqual({ id: 'workbuddy', query: 'wb', triggerChar: '￥' })
    expect(screen.queryByTestId('dollar-agent-popover')).toBeNull()
  })

  it('computes exact detect spans when inserting 2nd and 3rd ReferenceChips (both at end and between existing chips)', () => {
    // Chip 1: $claude (0..7) already exists; user typed ` 写前端，¥co` at end
    const draft2 = '$claude 写前端，¥co'
    const chips1: DraftChipSpan[] = [{ offset: 0, length: 7 }]
    // detectText = `\uFFFC 写前端，¥co` (length 9)
    expect(findDollarTokenSpanInDraft(draft2, 'co', chips1, 9, '¥')).toEqual({ start: 6, end: 9 })

    // Chip 1 ($claude at 0..7) and Chip 2 ($codex at 13..19) exist; user inserts `$wb` BETWEEN them
    const draftMid = '$claude 写前端，$wb $codex 写后端'
    const chips2: DraftChipSpan[] = [
      { offset: 0, length: 7 },
      { offset: 16, length: 6 },
    ]
    // detectText = `\uFFFC 写前端，$wb \uFFFC 写后端` -> `$wb` is at detect [6, 9)
    expect(findDollarTokenSpanInDraft(draftMid, 'wb', chips2, 9, '$')).toEqual({ start: 6, end: 9 })

    // Full sequential insertNativeAgentReference calls simulating 2 insertions in one session
    let currentDraft = '$cl'
    let currentRev = 1
    let currentOccurrences: DraftChipSpan[] = []
    let currentCaretDetect = 3
    const insertReference = vi.fn((ref: { ref: string }, span: { start: number; end: number; draftRev: number }) => {
      expect(span.draftRev).toBe(currentRev)
      if (currentRev === 1) {
        currentDraft = `${ref.ref} 写前端，¥co`
        currentOccurrences = [{ offset: 0, length: ref.ref.length }]
        currentCaretDetect = 1 + ' 写前端，¥co'.length
        currentRev = 2
      } else if (currentRev === 2) {
        currentDraft = `$claude 写前端，${ref.ref} `
        currentOccurrences = [
          { offset: 0, length: 7 },
          { offset: 12, length: ref.ref.length },
        ]
        currentRev = 3
      }
      return true
    })
    const fakeServices: Record<string, unknown> = {
      inputTriggers: { registerSource: vi.fn() },
      sessions: { scope: () => ({ id: 'actx' }) },
      conversation: {
        input: {
          for: () => ({
            state: { getSnapshot: () => ({ draft: currentDraft, draftRev: currentRev, occurrences: currentOccurrences }) },
            caretSpan: () => ({ start: currentCaretDetect, end: currentCaretDetect }),
            insertReference,
            focus: vi.fn(),
          }),
        },
      },
    }
    const fakeCtx = { get: (k: string) => fakeServices[k] } as unknown as Context

    expect(insertNativeAgentReference(fakeCtx, 's1', { id: 'claude', displayName: 'Claude Code' }, 'cl', '$')).toBe(true)
    expect(insertNativeAgentReference(fakeCtx, 's1', { id: 'codex', displayName: 'Codex' }, 'co', '¥')).toBe(true)
    expect(insertReference).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ ref: '$claude', label: '$Claude Code' }),
      { start: 0, end: 3, draftRev: 1 },
    )
    expect(insertReference).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ ref: '$codex', label: '$Codex' }),
      { start: 6, end: 9, draftRev: 2 },
    )
  })
})

describe('Multi-agent inline mention highlighting and ActiveDelegationDock', () => {
  it('extracts and highlights ALL $ / ¥ / ￥ agent mentions in a message (including without spaces and dynamic custom agents)', () => {
    registerDynamicAgentMeta([{ id: 'custom:goose', displayName: 'Goose' }])

    const text = '让$claude写前端，¥codex写后端，￥千问写文档，$goose跑检查，预算¥100不读$HOME也不匹配foo$claude'
    const all = findAllDraftDelegatedAgents(text)
    expect(all.map(m => m.agentId)).toEqual(['claude', 'codex', 'qwen', 'custom:goose'])

    // Sequential forward matching via agentDelegateUserTextRule finds all 4 chips cleanly
    const nodes = []
    let cursor = 0
    while (cursor < text.length) {
      const node = agentDelegateUserTextRule.match(text, cursor)
      if (!node) break
      nodes.push(node)
      cursor = node.end
    }
    expect(nodes.map(n => n.data.agentId)).toEqual(['claude', 'codex', 'qwen', 'custom:goose'])
    expect(nodes.map(n => text.slice(n.start, n.end))).toEqual(['$claude', '¥codex', '￥千问', '$goose'])
  })

  it('renders multi-agent draft preview and multi-agent concurrent active runs in ActiveDelegationDock', async () => {
    const cancelRun = vi.fn(async () => ({ ok: true as const, status: 'aborted' as const }))
    const activeRuns = [
      makeRunSnapshot({ runId: 'run_fe', agent: 'claude', displayName: 'Claude Code', status: 'running' }),
      makeRunSnapshot({ runId: 'run_be', agent: 'codex', displayName: 'Codex', status: 'queued' }),
    ]
    const api: Pick<AgentDelegateApi, 'listLocalAgentRuns' | 'cancelLocalAgentRun'> = {
      listLocalAgentRuns: vi.fn(async () => activeRuns),
      cancelLocalAgentRun: cancelRun,
    }

    // 1. Multi-agent draft preview with 3 agents (including ¥ and $)
    render(
      <ActiveDelegationDock
        api={api}
        sessionId="s_multi"
        session={{ sessionId: 's_multi', running: false }}
        input={{ draft: '$claude 写前端，¥codex 写后端，￥workbuddy 写测试' }}
      />,
    )
    const draftMulti = screen.getByTestId('draft-delegation-dock-multi')
    expect(draftMulti.textContent).toContain('3 项任务')
    expect(screen.getByTestId('draft-delegation-badge-claude').textContent).toContain('Claude Code')
    expect(screen.getByTestId('draft-delegation-badge-codex').textContent).toContain('Codex')
    expect(screen.getByTestId('draft-delegation-badge-workbuddy').textContent).toContain('WorkBuddy')
    cleanup()

    // 2. Repeated same agent in draft displays count badge ×2
    render(
      <ActiveDelegationDock
        api={api}
        sessionId="s_multi"
        session={{ sessionId: 's_multi', running: false }}
        input={{ draft: '$claude 检查 auth.ts，¥claude 翻译 README.md' }}
      />,
    )
    expect(screen.getByTestId('draft-delegation-badge-claude').textContent).toContain('×2')
    cleanup()

    // 3. Concurrent active runs display every running/queued agent with per-run stop control
    render(
      <ActiveDelegationDock
        api={api}
        sessionId="s_multi"
        session={{ sessionId: 's_multi', running: true }}
        input={{ draft: '' }}
      />,
    )
    await waitFor(() => {
      const dock = screen.getByTestId('active-delegation-dock-multi')
      expect(dock.textContent).toContain('2 个第三方智能体')
      expect(screen.getByTestId('active-delegation-run-run_fe').textContent).toContain('Claude Code')
      expect(screen.getByTestId('active-delegation-run-run_be').textContent).toContain('Codex')
      expect(screen.getByTestId('active-delegation-run-run_be').textContent).toContain('排队中')
    })

    fireEvent.click(screen.getByTestId('active-delegation-dock-stop-run_be'))
    expect(cancelRun).toHaveBeenCalledWith('run_be')
  })
})

describe('Host split-task multi-agent routing & pre-step directive', () => {
  const known = new Set(['workbuddy', 'claude', 'codex', 'qwen', 'doubao', 'cursor', 'antigravity'])

  it('parses distinct per-agent tasks (split mode) across $, ¥, ￥ with Chinese punctuation and shared context', () => {
    const plan = extractDelegationAssignments(
      '针对 #需求文档：¥workbuddy 整理接口设计，¥claude 实现前端页面，再让$codex 补充后端单元测试',
      known,
    )
    expect(plan).toEqual({
      mode: 'split',
      sharedContext: '针对 #需求文档',
      assignments: [
        { agent: 'workbuddy', handle: 'workbuddy', task: '整理接口设计' },
        { agent: 'claude', handle: 'claude', task: '实现前端页面' },
        { agent: 'codex', handle: 'codex', task: '补充后端单元测试' },
      ],
    })

    // Works even with no spaces between handle and Chinese task text
    const noSpacePlan = extractDelegationAssignments('请$claude写前端，¥codex写后端，￥千问写文档', known)
    expect(noSpacePlan).toEqual({
      mode: 'split',
      assignments: [
        { agent: 'claude', handle: 'claude', task: '写前端' },
        { agent: 'codex', handle: 'codex', task: '写后端' },
        { agent: 'qwen', handle: '千问', task: '写文档' },
      ],
    })

    // Mixed conjunction group + separate task: claude & codex share backend, workbuddy does frontend
    const mixed = extractDelegationAssignments('$claude 和 $codex 写后端，$workbuddy 写前端', known)
    expect(mixed).toEqual({
      mode: 'split',
      assignments: [
        { agent: 'claude', handle: 'claude', task: '写后端' },
        { agent: 'codex', handle: 'codex', task: '写后端' },
        { agent: 'workbuddy', handle: 'workbuddy', task: '写前端' },
      ],
    })

    // Same agent delegated twice for two different tasks
    const sameAgentTwice = extractDelegationAssignments('$claude 重构 auth.ts；另外 ¥claude 翻译 README.md', known)
    expect(sameAgentTwice).toEqual({
      mode: 'split',
      assignments: [
        { agent: 'claude', handle: 'claude', task: '重构 auth.ts' },
        { agent: 'claude', handle: 'claude', task: '翻译 README.md' },
      ],
    })
  })

  it('keeps shared-task multi-agent prompts in shared comparison mode and still ignores emails & currency', () => {
    const shared1 = extractDelegationAssignments('$claude $codex 帮我 review src/auth.ts', known)
    expect(shared1?.mode).toBe('shared')
    expect(shared1?.assignments).toEqual([
      { agent: 'claude', handle: 'claude', task: '帮我 review src/auth.ts' },
      { agent: 'codex', handle: 'codex', task: '帮我 review src/auth.ts' },
    ])

    const shared2 = extractDelegationAssignments('并行让 $wb 和 ￥千问 检查代码，预算 ¥100', known)
    expect(shared2?.mode).toBe('shared')
    expect(shared2?.assignments.map(a => a.agent)).toEqual(['workbuddy', 'qwen'])

    expect(extractExplicitMentions('contact user@claude.com and foo$codex price ¥100', known)).toEqual([])
    expect(resolveExplicitRoute('contact user@claude.com and foo¥codex price $100', known).targets).toEqual([])
  })

  it('injects per-agent task-split directive in agent/pre-step when different agents have different tasks', async () => {
    let listener: ((p: PreStepPayload, next: () => Promise<StepDecision>) => Promise<StepDecision>) | undefined
    installDelegationContext(
      {
        on(ev: string, fn: typeof listener) {
          if (ev === 'agent/pre-step') listener = fn
          return () => {}
        },
      },
      {
        getKnownAgentIds: () => known,
        getSessionMeta: () => ({ permissionMode: 'approve' }),
      },
    )
    expect(listener).toBeDefined()

    // Split-task turn
    const splitTurn = await listener!(
      {
        agent: { session: { id: 's_split' } },
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: '基于本次需求：$claude 写前端页面，¥codex 写后端接口' }],
            source: { kind: 'user' },
          },
        ],
        turn: 1,
        step: 1,
      },
      async () => ({ kind: 'enter', messages: [] }),
    )
    expect(splitTurn.messages).toHaveLength(1)
    const splitText = splitTurn.messages[0].content[0].text
    expect(splitText).toContain('multiple distinct tasks')
    expect(splitText).toContain('Shared context from the user\'s message: 基于本次需求')
    expect(splitText).toContain('1. `agent: "claude"` -> 写前端页面')
    expect(splitText).toContain('2. `agent: "codex"` -> 写后端接口')
    expect(splitText).toContain('do NOT mix unrelated subtasks from other agents')
    expect(splitText).toContain('Use `permissionMode: "approve"`.')

    // Shared-task comparison turn still gets side-by-side comparison directive
    const sharedTurn = await listener!(
      {
        agent: { session: { id: 's_shared' } },
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: '$claude $codex 对比审查 src/auth.ts' }],
            source: { kind: 'user' },
          },
        ],
        turn: 1,
        step: 1,
      },
      async () => ({ kind: 'enter', messages: [] }),
    )
    expect(sharedTurn.messages).toHaveLength(1)
    const sharedText = sharedTurn.messages[0].content[0].text
    expect(sharedText).toContain('compare their outputs side-by-side')
  })
})

// Keep unused import check satisfied
void DEFAULT_LOCAL_AGENT_SETTINGS
