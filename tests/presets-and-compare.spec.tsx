// @vitest-environment happy-dom
import { Context } from '@deepseek-ai/cordis'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CustomCliAdapter, normalizeCliVersion } from '../src/host/adapters/custom-cli.js'
import { extractExplicitMentions, installDelegationContext, resolveExplicitRoute } from '../src/host/context.js'
import { getAgentInstallMode, installLocalAgentCli } from '../src/host/installer.js'
import {
  discoverLocalAgentModels,
  launchLocalAgentLogin,
  launchLocalAgentModelConfig,
  parseLineModelsOutput,
  parseWorkBuddyHelpModels,
} from '../src/host/model-config.js'
import { AgentDelegateRemote } from '../src/host/remote.js'
import { toLosslessJson } from '../src/host/tool.js'
import {
  clearQuotaCache,
  collectLocalAgentQuota,
  parseClaudeAuthStatus,
  parseClaudeStatsCache,
  parseCodexRateLimitsFromJsonl,
  parseCursorAboutTier,
  parseOpencodeStatsOutput,
} from '../src/host/quota.js'
import { buildSanitizedEnv } from '../src/host/sandbox.js'
import {
  buildMultiAgentComparison,
  extractKeyPoints,
  groupComparableRuns,
} from '../src/shared/compare.js'
import { getAgentModelSuggestions } from '../src/shared/models.js'
import { BUILTIN_CUSTOM_AGENT_PRESETS } from '../src/shared/presets.js'
import {
  DEFAULT_LOCAL_AGENT_SETTINGS,
  getAgentBrandToken,
  type DelegationRunSnapshot,
  type LocalAgentId,
  type LocalAgentProbeStatus,
  type LocalAgentSettings,
} from '../src/shared/protocol.js'
import { DelegateBar } from '../src/shell/DelegateBar.js'
import {
  detectDollarTrigger,
  DollarAgentOverlay,
} from '../src/shell/DollarAgentOverlay.js'
import {
  ActiveDelegationDock,
  agentDelegateUserTextRule,
  AgentMentionChip,
  clearLocalAgentsViewCache,
  DelegationToolView,
  findDollarTokenSpanInDraft,
  insertNativeAgentReference,
  launchAgentChatTask,
} from '../src/shell/index.js'
import { LocalAgentsPage } from '../src/shell/LocalAgentsPage.js'
import { groupModelsForDisplay } from '../src/shell/ModelConfigModal.js'
import { MultiAgentCompareView } from '../src/shell/MultiAgentCompareView.js'
import type { AgentDelegateApi } from '../src/shell/remote.js'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  cleanup()
  clearLocalAgentsViewCache()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore cleanup error
    }
  }
})

function makeSnapshot(overrides: Partial<DelegationRunSnapshot> & { runId: string; agent: DelegationRunSnapshot['agent']; displayName: string }): DelegationRunSnapshot {
  return {
    prompt: 'Audit auth module and fix token refresh race condition',
    cwd: '/Users/demo/project',
    permissionMode: 'approve',
    status: 'completed',
    startedAt: '2026-12-28T10:00:00.000Z',
    finishedAt: '2026-12-28T10:00:08.000Z',
    summary: '- Fixed token refresh mutex lock in src/auth.ts\n- Added unit test for concurrent refresh requests',
    metrics: { durationMs: 8000, inputTokens: 1200, outputTokens: 450, costUsd: 0.012, filesChanged: 1 },
    steps: [
      { id: 's1', kind: 'read', title: 'Read src/auth.ts', status: 'done', durationMs: 120 },
      { id: 's2', kind: 'edit', title: 'Edit src/auth.ts', status: 'done', durationMs: 320 },
    ],
    diffs: [
      {
        path: 'src/auth.ts',
        additions: 12,
        deletions: 3,
        patch: '--- a/src/auth.ts\n+++ b/src/auth.ts\n@@ -1,3 +1,5 @@\n+let refreshInFlight: Promise<string> | null = null\n',
      },
    ],
    ...overrides,
  }
}

describe('Built-in Gemini CLI, OpenCode & Aider + Direct Installer', () => {
  it('registers Gemini CLI, OpenCode, and Aider as default built-in adapters, deduplicates legacy custom configs, and isolates env', async () => {
    const profileDir = makeTempDir('dsh-builtin-agents-')
    const cordisCtx = new Context()
    const remote = new AgentDelegateRemote(cordisCtx, { profileDir })

    const ids = new Set(remote.manager.listAdapters().map(a => a.id))
    expect(ids.has('gemini')).toBe(true)
    expect(ids.has('opencode')).toBe(true)
    expect(ids.has('aider')).toBe(true)
    expect(ids.size).toBe(10)

    // Saving legacy preset ids in customAgents does not create duplicate custom:gemini cards
    await remote.saveLocalAgentConfig({
      customAgents: [
        { id: 'gemini', displayName: 'Gemini CLI', command: 'gemini', protocol: 'acp' },
        { id: 'goose', displayName: 'Goose', command: 'goose', protocol: 'acp' },
      ],
    })
    expect(remote.manager.getAdapter('custom:gemini')).toBeUndefined()
    expect(remote.manager.getAdapter('custom:goose')).toBeDefined()

    // Explicit mention routing
    const updatedIds = new Set(remote.manager.listAdapters().map(a => a.id))
    expect(extractExplicitMentions('@gemini @opencode @aider @goose check repo', updatedIds)).toEqual([
      'gemini',
      'opencode',
      'aider',
      'custom:goose',
    ])
    expect(resolveExplicitRoute('@aider fix tests', updatedIds).targets).toEqual(['aider'])

    // Brand tokens and version normalization
    expect(getAgentBrandToken('gemini').accent).toBe('#1a73e8')
    expect(normalizeCliVersion('opencode 2.4.1')).toBe('2.4.1')
    expect(normalizeCliVersion('v0.1.7')).toBe('0.1.7')

    // Env isolation for built-in gemini & aider
    const sourceEnv: NodeJS.ProcessEnv = {
      PATH: '/usr/bin',
      GEMINI_API_KEY: 'gem-secret',
      GOOGLE_CLOUD_PROJECT: 'proj-1',
      AIDER_MODEL: 'gpt-4.1',
      DSH_SECRET_TOKEN: 'blocked-dsh',
      DEEPSEEK_API_KEY: 'blocked-ds',
    }
    const geminiEnv = buildSanitizedEnv('gemini', sourceEnv)
    expect(geminiEnv.GEMINI_API_KEY).toBe('gem-secret')
    expect(geminiEnv.GOOGLE_CLOUD_PROJECT).toBe('proj-1')
    expect(geminiEnv.AIDER_MODEL).toBeUndefined()
    expect(geminiEnv.DSH_SECRET_TOKEN).toBeUndefined()
    expect(geminiEnv.DEEPSEEK_API_KEY).toBeUndefined()

    const aiderEnv = buildSanitizedEnv('aider', sourceEnv)
    expect(aiderEnv.AIDER_MODEL).toBe('gpt-4.1')
    expect(aiderEnv.DSH_SECRET_TOKEN).toBeUndefined()

    // Empty compareLocalAgentRuns RPC works
    const emptyCompare = await remote.compareLocalAgentRuns()
    expect(emptyCompare.runs).toEqual([])
    expect(emptyCompare.consensusScore).toBe(0)

    remote.dispose()
  })

  it('installs direct-installable agents via Host and flags non-direct or failed installs for Agent chat handoff', async () => {
    expect(BUILTIN_CUSTOM_AGENT_PRESETS.map(p => p.presetId)).toEqual(['gemini', 'opencode', 'aider'])
    expect(getAgentInstallMode('codex')).toBe('direct')
    expect(getAgentInstallMode('gemini')).toBe('direct')
    expect(getAgentInstallMode('aider')).toBe('direct')
    expect(getAgentInstallMode('antigravity')).toBe('agent-chat')
    expect(getAgentInstallMode('cursor')).toBe('agent-chat')

    // Direct install succeeds via mocked npm runner
    const runner = vi.fn(async () => ({ ok: true, output: 'added 1 package' }))
    const directOk = await installLocalAgentCli('codex', {
      which: async cmd => (cmd === 'npm' || cmd === 'npm.cmd' ? '/usr/local/bin/npm' : undefined),
      runner,
    })
    expect(directOk.ok).toBe(true)
    expect(directOk.mode).toBe('direct')
    expect(runner).toHaveBeenCalledWith(expect.objectContaining({
      command: '/usr/local/bin/npm',
      args: ['install', '-g', '@openai/codex'],
    }))

    // Non-direct agent (antigravity) immediately requests Agent chat fallback
    const nonDirect = await installLocalAgentCli('antigravity')
    expect(nonDirect.ok).toBe(false)
    expect(nonDirect.mode).toBe('agent-chat')
    expect(nonDirect.fallbackToAgent).toBe(true)

    // Direct install failure triggers automatic fallbackToAgent
    const failedDirect = await installLocalAgentCli('qwen', {
      which: async () => '/usr/local/bin/npm',
      runner: async () => ({ ok: false, output: '', error: 'EACCES permission denied' }),
    })
    expect(failedDirect.ok).toBe(false)
    expect(failedDirect.fallbackToAgent).toBe(true)
    expect(failedDirect.error).toContain('EACCES')
  })
})

describe('Multi-agent comparison & consensus synthesis engine', () => {
  it('computes shared agreements, divergences, file overlaps/conflicts, winner, and Markdown synthesis', () => {
    const runClaude = makeSnapshot({
      runId: 'run_claude',
      agent: 'claude',
      displayName: 'Claude Code',
      summary: [
        '- Fixed token refresh mutex lock in src/auth.ts',
        '- Added unit test for concurrent refresh requests in tests/auth.spec.ts',
        '- Recommended rotating refresh cookies every 24h',
      ].join('\n'),
      metrics: { durationMs: 6200, inputTokens: 1100, outputTokens: 400, costUsd: 0.011, filesChanged: 2 },
      diffs: [
        {
          path: 'src/auth.ts',
          additions: 12,
          deletions: 3,
          patch: '--- a/src/auth.ts\n+++ b/src/auth.ts\n+const mutex = new Mutex()\n',
        },
        {
          path: 'tests/auth.spec.ts',
          additions: 28,
          deletions: 0,
          patch: '--- /dev/null\n+++ b/tests/auth.spec.ts\n+test("concurrent refresh", () => {})\n',
        },
      ],
    })

    const runCodex = makeSnapshot({
      runId: 'run_codex',
      agent: 'codex',
      displayName: 'Codex (ChatGPT)',
      summary: [
        '- Fixed token refresh mutex lock in src/auth.ts to eliminate race condition',
        '- Added unit test for concurrent refresh requests',
        '- Added exponential backoff retry on HTTP 429',
      ].join('\n'),
      metrics: { durationMs: 9100, inputTokens: 1500, outputTokens: 500, costUsd: 0.015, filesChanged: 2 },
      diffs: [
        {
          path: 'src/auth.ts',
          additions: 15,
          deletions: 4,
          patch: '--- a/src/auth.ts\n+++ b/src/auth.ts\n+let inflightPromise: Promise<void> | undefined\n',
        },
        {
          path: 'src/retry.ts',
          additions: 19,
          deletions: 0,
          patch: '--- /dev/null\n+++ b/src/retry.ts\n+export function retryWithBackoff() {}\n',
        },
      ],
    })

    expect(extractKeyPoints(runClaude.summary).length).toBe(3)
    const groups = groupComparableRuns([runClaude, runCodex])
    expect(groups.length).toBe(1)

    const report = buildMultiAgentComparison([runClaude, runCodex])
    expect(report.runs.length).toBe(2)
    expect(report.statusBreakdown.completed).toBe(2)
    expect(report.sharedConclusions.length).toBeGreaterThanOrEqual(2)
    expect(report.consensusScore).toBeGreaterThan(40)
    expect(report.fileOverlaps[0].path).toBe('src/auth.ts')
    expect(report.fileOverlaps[0].conflict).toBe(true)
    expect(report.recommendedRunId).toBe('run_claude')
    expect(report.synthesizedMarkdown).toContain('CONFLICT')
  })

  it('marks identical overlapping patches as non-conflicting', () => {
    const identicalPatch = '--- a/src/util.ts\n+++ b/src/util.ts\n+export const VERSION = 2\n'
    const r1 = makeSnapshot({
      runId: 'r1',
      agent: 'workbuddy',
      displayName: 'WorkBuddy',
      diffs: [{ path: 'src/util.ts', additions: 1, deletions: 0, patch: identicalPatch }],
    })
    const r2 = makeSnapshot({
      runId: 'r2',
      agent: 'qwen',
      displayName: '千问 (Qwen Code)',
      diffs: [{ path: 'src/util.ts', additions: 1, deletions: 0, patch: identicalPatch }],
    })
    const report = buildMultiAgentComparison([r1, r2])
    expect(report.fileOverlaps[0].identical).toBe(true)
    expect(report.fileOverlaps[0].conflict).toBe(false)
    expect(report.consensusScore).toBeGreaterThanOrEqual(90)
  })
})

describe('Redesigned LocalAgentsPage & MultiAgentCompareView UI', () => {
  it('renders unified agent cards without separate presets section or copy-install buttons, supports direct install & Agent chat handoff', async () => {
    let persistedSettings: LocalAgentSettings = { ...DEFAULT_LOCAL_AGENT_SETTINGS, customAgents: [] }
    const agents: LocalAgentProbeStatus[] = [
      {
        id: 'gemini',
        displayName: 'Gemini CLI',
        state: 'ready',
        executablePath: '/usr/local/bin/gemini',
        version: '0.1.7',
        defaultModel: 'gemini-2.5-pro',
        bridgeTier: 'bundled-acp',
        installMode: 'direct',
        capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
        probedAt: new Date().toISOString(),
        latencyMs: 120,
      },
      {
        id: 'codex',
        displayName: 'Codex (ChatGPT)',
        state: 'not-installed',
        bridgeTier: 'native-fallback',
        installMode: 'direct',
        installHint: 'npm install -g @openai/codex',
        capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
        probedAt: new Date().toISOString(),
        latencyMs: 10,
      },
      {
        id: 'antigravity',
        displayName: 'Antigravity',
        state: 'not-installed',
        bridgeTier: 'native-fallback',
        installMode: 'agent-chat',
        installHint: 'Install Antigravity Desktop / agy CLI',
        capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
        probedAt: new Date().toISOString(),
        latencyMs: 10,
      },
    ]

    const runs = [
      makeSnapshot({ runId: 'run_a', agent: 'claude', displayName: 'Claude Code' }),
      makeSnapshot({
        runId: 'run_b',
        agent: 'codex',
        displayName: 'Codex (ChatGPT)',
        summary: '- Fixed token refresh mutex lock in src/auth.ts\n- Added 429 retry helper',
      }),
    ]

    const installLocalAgent = vi.fn(async (id: LocalAgentId) => ({
      agentId: id,
      ok: true,
      mode: 'direct' as const,
      command: 'npm install -g @openai/codex',
      durationMs: 25,
    }))
    const onStartChatTask = vi.fn(async () => ({
      ok: true,
      mode: 'submitted' as const,
      message: '已自动发起 DSH 对话任务',
    }))

    const api: AgentDelegateApi = {
      probeLocalAgents: vi.fn(async () => ({ probedAt: new Date().toISOString(), agents })),
      installLocalAgent,
      installLocalAgentBridge: vi.fn(),
      listLocalAgentRuns: vi.fn(async () => runs),
      compareLocalAgentRuns: vi.fn(async () => buildMultiAgentComparison(runs)),
      pollLocalAgentEvents: vi.fn(),
      resolveLocalAgentApproval: vi.fn(),
      cancelLocalAgentRun: vi.fn(),
      saveLocalAgentConfig: vi.fn(async patch => {
        persistedSettings = { ...persistedSettings, ...patch }
        return persistedSettings
      }),
      getLocalAgentConfig: vi.fn(async () => persistedSettings),
      extendLocalAgentTimeout: vi.fn(),
      readLocalAgentRunLog: vi.fn(async () => '{"stream":"stdout","line":"ok"}'),
      mergeLocalAgentWorktree: vi.fn(async () => ({ ok: true })),
      setSessionDelegationMeta: vi.fn(async () => ({ ok: true })),
    }

    render(<LocalAgentsPage api={api} onStartChatTask={onStartChatTask} />)

    await waitFor(() => {
      expect(screen.getByTestId('agent-card-gemini')).toBeTruthy()
      expect(screen.getByTestId('agent-card-codex')).toBeTruthy()
      expect(screen.getByTestId('agent-card-antigravity')).toBeTruthy()
    })

    // Separate quick-presets section and copy-install buttons must NOT exist
    expect(screen.queryByTestId('quick-presets-panel')).toBeNull()
    expect(screen.queryByText('复制安装命令')).toBeNull()

    // Direct install button invokes Host installLocalAgent
    fireEvent.click(screen.getByTestId('install-agent-codex'))
    await waitFor(() => {
      expect(installLocalAgent).toHaveBeenCalledWith('codex')
    })

    // Non-direct agent (antigravity) jumps directly to DSH Agent chat
    fireEvent.click(screen.getByTestId('install-agent-antigravity'))
    await waitFor(() => {
      expect(onStartChatTask).toHaveBeenCalledTimes(1)
      expect(onStartChatTask.mock.calls[0][0]).toContain('Antigravity')
    })

    // Filter pill narrows to ready agents only
    fireEvent.click(screen.getByTestId('filter-ready'))
    expect(screen.getByTestId('agent-card-gemini')).toBeTruthy()
    expect(screen.queryByTestId('agent-card-codex')).toBeNull()

    // Run history records are rendered cleanly without comparison checkboxes/buttons
    expect(screen.getByTestId('run-history-row-run_a')).toBeTruthy()
    expect(screen.getByTestId('run-history-row-run_b')).toBeTruthy()
    expect(screen.queryByTestId('compare-latest-btn')).toBeNull()
    expect(screen.queryByTestId('compare-selected-btn')).toBeNull()
  })

  it('renders MultiAgentCompareView actions (copy synthesis, open diff, adopt, merge worktree)', () => {
    const onCopy = vi.fn()
    const onOpenDiff = vi.fn()
    const onAdopt = vi.fn()
    const onMerge = vi.fn()

    const r1 = makeSnapshot({
      runId: 'run_1',
      agent: 'claude',
      displayName: 'Claude Code',
      worktreePath: '/tmp/wt-1',
      worktreeBranch: 'dsh-wt-1',
    })
    const r2 = makeSnapshot({
      runId: 'run_2',
      agent: 'workbuddy',
      displayName: 'WorkBuddy',
    })

    render(
      <MultiAgentCompareView
        runs={[r1, r2]}
        onCopySynthesis={onCopy}
        onOpenDiff={onOpenDiff}
        onAdoptRun={onAdopt}
        onMergeWorktree={onMerge}
      />,
    )

    fireEvent.click(screen.getByTestId('copy-synthesis-btn'))
    expect(onCopy).toHaveBeenCalledTimes(1)
    expect(onCopy.mock.calls[0][0]).toContain('Multi-Agent Comparison & Consensus Synthesis')

    fireEvent.click(screen.getByTestId('compare-winner-diff-run_1'))
    expect(onOpenDiff).toHaveBeenCalledWith(r1)

    fireEvent.click(screen.getByTestId('compare-winner-merge-run_1'))
    expect(onMerge).toHaveBeenCalledWith('run_1')

    fireEvent.click(screen.getByTestId('compare-adopt-run_1'))
    expect(onAdopt).toHaveBeenCalledWith(r1)
  })

  it('shows friendly initial loading skeleton and tests a single agent in-place without full-page re-probe', async () => {
    let resolveInitial!: (val: { probedAt: string; agents: LocalAgentProbeStatus[] }) => void
    const initialPromise = new Promise<{ probedAt: string; agents: LocalAgentProbeStatus[] }>(r => {
      resolveInitial = r
    })

    let resolveSingle!: (val: LocalAgentProbeStatus) => void
    const singlePromise = new Promise<LocalAgentProbeStatus>(r => {
      resolveSingle = r
    })

    const geminiReady: LocalAgentProbeStatus = {
      id: 'gemini',
      displayName: 'Gemini CLI',
      state: 'ready',
      executablePath: '/usr/local/bin/gemini',
      version: '0.1.7',
      bridgeTier: 'bundled-acp',
      installMode: 'direct',
      capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
      probedAt: new Date().toISOString(),
      latencyMs: 120,
    }

    const probeLocalAgents = vi.fn(() => initialPromise)
    const probeLocalAgent = vi.fn(() => singlePromise)

    const api: AgentDelegateApi = {
      probeLocalAgents,
      probeLocalAgent,
      installLocalAgentBridge: vi.fn(),
      listLocalAgentRuns: vi.fn(async () => []),
      pollLocalAgentEvents: vi.fn(),
      resolveLocalAgentApproval: vi.fn(),
      cancelLocalAgentRun: vi.fn(),
      saveLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      getLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      extendLocalAgentTimeout: vi.fn(),
      readLocalAgentRunLog: vi.fn(async () => ''),
      mergeLocalAgentWorktree: vi.fn(async () => ({ ok: true })),
      setSessionDelegationMeta: vi.fn(async () => ({ ok: true })),
    }

    render(<LocalAgentsPage api={api} />)

    // Initial friendly loading banner & skeleton appear immediately
    expect(screen.getByTestId('agents-initial-loading')).toBeTruthy()
    expect(screen.getByTestId('agents-loading-skeleton')).toBeTruthy()

    // Resolve initial probe
    resolveInitial({ probedAt: new Date().toISOString(), agents: [geminiReady] })
    await waitFor(() => {
      expect(screen.getByTestId('agent-card-gemini')).toBeTruthy()
    })
    expect(screen.queryByTestId('agents-initial-loading')).toBeNull()
    expect(probeLocalAgents).toHaveBeenCalledTimes(1)

    // Click single-agent "测试" button -> shows inline loading without re-probing all agents
    fireEvent.click(screen.getByTestId('test-agent-gemini'))
    expect(probeLocalAgent).toHaveBeenCalledWith('gemini')
    expect(probeLocalAgents).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('test-agent-gemini').textContent).toContain('测试中')

    // Resolve single-agent test -> shows inline feedback right inside the card
    resolveSingle({ ...geminiReady, latencyMs: 64 })
    await waitFor(() => {
      const fb = screen.getByTestId('test-feedback-gemini')
      expect(fb.textContent).toContain('连通正常')
      expect(fb.textContent).toContain('64ms')
    })
  })

  it('supports configuring per-agent models in LocalAgentsPage, selecting models in DelegateBar, and forwarding --model in Host/CustomCliAdapter', async () => {
    // 1. Shared suggestion merging
    const merged = getAgentModelSuggestions('claude', ['claude-custom-x'], 'claude-sonnet-4-6', 'claude-opus-4-6')
    expect(merged[0]).toBe('claude-opus-4-6')
    expect(merged).toContain('claude-custom-x')
    expect(merged).toContain('claude-sonnet-4-6')

    // 2. Host priority: explicit args.model > persisted settings.agentModels > undefined (auto)
    const profileDir = makeTempDir('dsh-model-priority-')
    const workspaceDir = makeTempDir('dsh-model-ws-')
    const cordisCtx = new Context()
    const capturedModels: (string | undefined)[] = []
    const remote = new AgentDelegateRemote(cordisCtx, {
      profileDir,
      adapters: [
        {
          id: 'claude',
          displayName: 'Claude Code',
          capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
          probe: async () => ({
            id: 'claude',
            displayName: 'Claude Code',
            state: 'ready',
            defaultModel: 'claude-sonnet-4-6',
            bridgeTier: 'bundled-acp',
            capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
            probedAt: new Date().toISOString(),
            latencyMs: 5,
          }),
          run: async input => {
            if (!input.runId.startsWith('test_')) {
              capturedModels.push(input.model)
            }
            return { status: 'completed', summary: 'ok', model: input.model }
          },
        },
        new CustomCliAdapter(
          {
            id: 'aider',
            displayName: 'Aider',
            command: process.execPath,
            args: ['-e', 'console.log(process.argv.slice(1).join("|"))', '--', '{{prompt}}'],
            protocol: 'plain-text',
          },
          { builtin: true },
        ),
      ],
    })

    await remote.saveLocalAgentConfig({
      agentModels: { claude: 'claude-opus-4-6', aider: 'deepseek-r1' },
      agentModelPresets: { claude: ['my-private-claude'] },
    })

    // Enriched probe returns configuredModel & availableModels
    const probeReport = await remote.probeLocalAgents(true)
    const claudeProbe = probeReport.agents.find(a => a.id === 'claude')!
    expect(claudeProbe.configuredModel).toBe('claude-opus-4-6')
    expect(claudeProbe.availableModels).toContain('my-private-claude')

    // Uses persisted default when args.model is omitted
    await remote.manager.execute({ agent: 'claude', prompt: 'p1', cwd: workspaceDir, permissionMode: 'readonly' })
    // Explicit args.model overrides persisted default
    await remote.manager.execute({ agent: 'claude', prompt: 'p2', cwd: workspaceDir, permissionMode: 'readonly', model: 'claude-haiku-4-5' })
    expect(capturedModels).toEqual(['claude-opus-4-6', 'claude-haiku-4-5'])

    // CustomCliAdapter automatically appends --model <model> for Aider/Gemini/OpenCode
    const aiderRes = await remote.manager.execute({ agent: 'aider', prompt: 'hello', cwd: workspaceDir, permissionMode: 'readonly' })
    expect(aiderRes.status).toBe('completed')
    expect(aiderRes.summary).toContain('--model|deepseek-r1')

    // agent/pre-step directive forwards sessionMeta.model
    const listeners: ((payload: unknown, next: () => Promise<{ messages: unknown[] }>) => Promise<{ messages: { content: { text: string }[] }[] }>)[] = []
    installDelegationContext(
      { on: (_ev: string, fn: (typeof listeners)[number]) => { listeners.push(fn) } },
      {
        getKnownAgentIds: () => new Set(['claude']),
        getSessionMeta: () => ({ lockedAgent: 'claude', model: 'claude-opus-4-6' }),
      },
    )
    const stepOut = await listeners[0](
      { agent: { session: { id: 's1' } }, messages: [{ role: 'user', content: 'review code' }], step: 0 },
      async () => ({ messages: [] }),
    )
    expect(stepOut.messages[0].content[0].text).toContain('Use `model: "claude-opus-4-6"`.')
    remote.dispose()

    // 3. UI: LocalAgentsPage model configuration modal
    let savedSettings: LocalAgentSettings = { ...DEFAULT_LOCAL_AGENT_SETTINGS, agentModels: {}, agentModelPresets: {} }
    const api: AgentDelegateApi = {
      probeLocalAgents: vi.fn(async () => ({
        probedAt: new Date().toISOString(),
        agents: [
          {
            id: 'claude',
            displayName: 'Claude Code',
            state: 'ready',
            executablePath: '/opt/homebrew/bin/claude',
            version: '2.1.197',
            defaultModel: 'claude-sonnet-4-6',
            bridgeTier: 'bundled-acp',
            installMode: 'direct',
            capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
            probedAt: new Date().toISOString(),
            latencyMs: 50,
          },
        ],
      })),
      installLocalAgentBridge: vi.fn(),
      listLocalAgentRuns: vi.fn(async () => []),
      pollLocalAgentEvents: vi.fn(),
      resolveLocalAgentApproval: vi.fn(),
      cancelLocalAgentRun: vi.fn(),
      saveLocalAgentConfig: vi.fn(async patch => {
        savedSettings = { ...savedSettings, ...patch }
        return savedSettings
      }),
      getLocalAgentConfig: vi.fn(async () => savedSettings),
      extendLocalAgentTimeout: vi.fn(),
      readLocalAgentRunLog: vi.fn(async () => ''),
      mergeLocalAgentWorktree: vi.fn(async () => ({ ok: true })),
      setSessionDelegationMeta: vi.fn(async () => ({ ok: true })),
    }

    render(<LocalAgentsPage api={api} />)
    await waitFor(() => expect(screen.getByTestId('configure-model-claude')).toBeTruthy())

    fireEvent.click(screen.getByTestId('configure-model-claude'))
    expect(screen.getByTestId('model-config-modal')).toBeTruthy()
    fireEvent.click(screen.getByTestId('model-option-claude-opus-4-6'))
    await waitFor(() => expect(savedSettings.agentModels?.claude).toBe('claude-opus-4-6'))

    fireEvent.change(screen.getByTestId('custom-model-input'), { target: { value: 'claude-enterprise-v1' } })
    fireEvent.click(screen.getByTestId('add-custom-model-btn'))
    await waitFor(() => {
      expect(savedSettings.agentModels?.claude).toBe('claude-enterprise-v1')
      expect(savedSettings.agentModelPresets?.claude).toContain('claude-enterprise-v1')
    })

    cleanup()

    // 4. UI: DelegateBar model selector (preset + custom model)
    const onChangeModel = vi.fn()
    const onSubmit = vi.fn()
    render(
      <DelegateBar
        agents={[
          {
            id: 'claude',
            displayName: 'Claude Code',
            state: 'ready',
            defaultModel: 'claude-sonnet-4-6',
            configuredModel: 'claude-opus-4-6',
            availableModels: ['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-haiku-4-5'],
            bridgeTier: 'bundled-acp',
            capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
            probedAt: new Date().toISOString(),
            latencyMs: 20,
          },
        ]}
        lockedAgent="claude"
        onLockAgent={vi.fn()}
        onOpenManage={vi.fn()}
        cwd="/Users/demo/project"
        onChangeCwd={vi.fn()}
        permissionMode="approve"
        onChangePermissionMode={vi.fn()}
        resumeSession={true}
        onChangeResumeSession={vi.fn()}
        model="claude-haiku-4-5"
        onChangeModel={onChangeModel}
        onSubmit={onSubmit}
      />,
    )

    const modelSelect = screen.getByTestId('model-select') as HTMLSelectElement
    expect(modelSelect.value).toBe('claude-haiku-4-5')
    fireEvent.change(modelSelect, { target: { value: 'claude-opus-4-6' } })
    expect(onChangeModel).toHaveBeenCalledWith('claude-opus-4-6')

    fireEvent.change(modelSelect, { target: { value: '__custom__' } })
    fireEvent.change(screen.getByTestId('delegate-custom-model-input'), { target: { value: 'custom-m2' } })
    fireEvent.click(screen.getByTestId('delegate-custom-model-apply'))
    expect(onChangeModel).toHaveBeenCalledWith('custom-m2')

    fireEvent.change(screen.getByTestId('delegate-composer-input'), { target: { value: 'run audit' } })
    fireEvent.click(screen.getByTestId('delegate-send-btn'))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-haiku-4-5' }))
  })

  it('discovers real CLI models and launches native terminal/app/config-file or hands off to DSH Agent chat', async () => {
    expect(
      parseWorkBuddyHelpModels('  --model <model>  Currently supported: (auto, glm-5.1, kimi-k2.5, deepseek-v3-2-volc)'),
    ).toEqual(['glm-5.1', 'kimi-k2.5', 'deepseek-v3-2-volc'])

    expect(
      parseLineModelsOutput('google-vertex/claude-opus-4-6@default\nopenai/gpt-5\nError: ignore this\n'),
    ).toEqual(['google-vertex/claude-opus-4-6@default', 'openai/gpt-5'])

    const discovered = await discoverLocalAgentModels('opencode', {
      which: async () => '/opt/homebrew/bin/opencode',
      exec: async () => 'google-vertex/claude-sonnet-4-6@default\nopenai/gpt-5\n',
    })
    expect(discovered.source).toBe('cli-live')
    expect(discovered.models).toContain('google-vertex/claude-sonnet-4-6@default')
    expect(discovered.nativeConfig.configPath).toContain('opencode.json')

    // Native terminal launcher on macOS uses `open -a Terminal <script.command>` (zero TCC AppleEvents prompt)
    const execFileFn = vi.fn(async () => {})
    const termRes = await launchLocalAgentModelConfig('claude', 'terminal', {
      platform: 'darwin',
      which: async () => '/opt/homebrew/bin/claude',
      execFileFn,
    })
    expect(termRes.ok).toBe(true)
    expect(termRes.target).toBe('terminal')
    expect(execFileFn).toHaveBeenCalledWith('open', ['-a', 'Terminal', expect.stringMatching(/config-claude\.command$/)])

    // Missing config file gracefully flags fallbackToAgent
    const missingFileRes = await launchLocalAgentModelConfig('codex', 'config-file', {
      platform: 'darwin',
      pathExists: () => false,
      execFileFn,
    })
    expect(missingFileRes.ok).toBe(false)
    expect(missingFileRes.fallbackToAgent).toBe(true)

    // WorkBuddy alignment: global `codebuddy` CLI opens terminal & ~/.codebuddy/settings.json (NOT WorkBuddy.app)
    const wbCliExec = vi.fn(async () => {})
    const wbCliDiscovered = await discoverLocalAgentModels('workbuddy', {
      which: async cmd => (cmd === 'codebuddy' ? '/usr/local/bin/codebuddy' : undefined),
      pathExists: p => p.includes('WorkBuddy.app'),
      exec: async () => 'Currently supported: (auto, glm-5.1)',
    })
    expect(wbCliDiscovered.nativeConfig.configPath).toBe('~/.codebuddy/settings.json')
    expect(wbCliDiscovered.nativeConfig.macosAppPath).toBeUndefined()
    const wbCliLaunch = await launchLocalAgentModelConfig('workbuddy', 'terminal', {
      platform: 'darwin',
      which: async cmd => (cmd === 'codebuddy' ? '/usr/local/bin/codebuddy' : undefined),
      pathExists: p => p.includes('WorkBuddy.app'),
      execFileFn: wbCliExec,
    })
    expect(wbCliLaunch.ok).toBe(true)
    expect(wbCliLaunch.target).toBe('terminal')
    expect(wbCliExec).toHaveBeenCalledWith('open', ['-a', 'Terminal', expect.stringMatching(/config-workbuddy\.command$/)])

    // WorkBuddy alignment: when NO global CLI is present, bundled Desktop opens WorkBuddy.app & ~/.workbuddy/settings.json
    const wbAppExec = vi.fn(async () => {})
    const wbAppDiscovered = await discoverLocalAgentModels('workbuddy', {
      which: async () => undefined,
      pathExists: p => p.includes('WorkBuddy.app'),
      exec: async () => 'Currently supported: (auto, kimi-k2.5)',
    })
    expect(wbAppDiscovered.nativeConfig.configPath).toBe('~/.workbuddy/settings.json')
    expect(wbAppDiscovered.nativeConfig.macosAppPath).toBe('/Applications/WorkBuddy.app')
    const wbAppLaunch = await launchLocalAgentModelConfig('workbuddy', 'terminal', {
      platform: 'darwin',
      which: async () => undefined,
      pathExists: p => p.includes('WorkBuddy.app'),
      execFileFn: wbAppExec,
    })
    expect(wbAppLaunch.ok).toBe(true)
    expect(wbAppLaunch.target).toBe('app')
    expect(wbAppExec).toHaveBeenCalledWith('open', ['-a', '/Applications/WorkBuddy.app'])

    // UI: Model modal discovers live models and invokes native launcher + AI guided fallback
    const launchNative = vi.fn(async () => ({
      agentId: 'opencode' as LocalAgentId,
      ok: true,
      target: 'terminal' as const,
      message: '已在终端启动 opencode',
    }))
    const onStartChatTask = vi.fn(async () => ({
      ok: true,
      mode: 'submitted' as const,
      message: '已发起 AI 引导配置模型',
    }))

    const api: AgentDelegateApi = {
      probeLocalAgents: vi.fn(async () => ({
        probedAt: new Date().toISOString(),
        agents: [
          {
            id: 'opencode',
            displayName: 'OpenCode',
            state: 'ready',
            executablePath: '/opt/homebrew/bin/opencode',
            version: '2.4.1',
            bridgeTier: 'bundled-acp',
            installMode: 'direct',
            capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
            probedAt: new Date().toISOString(),
            latencyMs: 30,
          },
        ],
      })),
      discoverLocalAgentModels: vi.fn(async () => discovered),
      launchLocalAgentModelConfig: launchNative,
      installLocalAgentBridge: vi.fn(),
      listLocalAgentRuns: vi.fn(async () => []),
      pollLocalAgentEvents: vi.fn(),
      resolveLocalAgentApproval: vi.fn(),
      cancelLocalAgentRun: vi.fn(),
      saveLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      getLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      extendLocalAgentTimeout: vi.fn(),
      readLocalAgentRunLog: vi.fn(async () => ''),
      mergeLocalAgentWorktree: vi.fn(async () => ({ ok: true })),
      setSessionDelegationMeta: vi.fn(async () => ({ ok: true })),
    }

    render(<LocalAgentsPage api={api} onStartChatTask={onStartChatTask} />)
    await waitFor(() => expect(screen.getByTestId('configure-model-opencode')).toBeTruthy())

    fireEvent.click(screen.getByTestId('configure-model-opencode'))
    await waitFor(() => {
      expect(screen.getByTestId('model-option-google-vertex/claude-sonnet-4-6@default')).toBeTruthy()
    })

    // Switch to Tab 2 ("原生配置与账号登录") to access config file & AI guided setup
    fireEvent.click(screen.getByTestId('model-modal-tab-native'))
    expect(screen.getByTestId('native-model-config-box')).toBeTruthy()
    expect(screen.queryByTestId('launch-native-model-terminal')).toBeNull()

    fireEvent.click(screen.getByTestId('launch-native-model-file'))
    await waitFor(() => expect(launchNative).toHaveBeenCalledWith('opencode', 'config-file'))

    fireEvent.click(screen.getByTestId('guide-native-model-agent'))
    await waitFor(() => {
      expect(onStartChatTask).toHaveBeenCalledTimes(1)
      expect(onStartChatTask.mock.calls[0][0]).toContain('opencode.json')
    })
  })

  it('submits guided chat tasks using valid DSH queue mode and supports native CLI login launcher + UI entry', async () => {
    // 1. launchAgentChatTask must call input.submit('queue', 'click') — never invalid 'normal'
    const submitMock = vi.fn()
    const binding = { sessionId: 'sess_1', ctx: { id: 'actx' } }
    const fakeServices: Record<string, unknown> = {
      workspaces: { list: { getSnapshot: () => ({ items: [{ workspaceId: 'ws_1' }] }) } },
      sessions: { binding: () => binding },
      uiWorkspace: {
        openWorkspace: async (_ws: string, beforeOpen?: (sid: string) => void) => {
          beforeOpen?.('sess_1')
        },
      },
      conversation: {
        input: {
          requestDraftInitialization: () => 'applied',
          for: () => ({
            state: { getSnapshot: () => ({ phase: 'plain', draft: 'hello' }) },
            submit: submitMock,
            focus: vi.fn(),
          }),
        },
      },
    }
    const fakeCtx = { get: (k: string) => fakeServices[k] } as unknown as Context
    const launchRes = await launchAgentChatTask(fakeCtx, '请帮我配置模型', { autoSubmit: true })
    expect(launchRes.ok).toBe(true)
    expect(launchRes.mode).toBe('submitted')
    expect(submitMock).toHaveBeenCalledWith('queue', 'click')

    // 2. Native CLI login launcher runs exact login subcommand (`cursor-agent login`, `opencode auth login`, etc.)
    const execMock = vi.fn(async () => {})
    const cursorLogin = await launchLocalAgentLogin('cursor', {
      platform: 'darwin',
      which: async cmd => (cmd === 'cursor-agent' ? '/Users/demo/.local/bin/cursor-agent' : undefined),
      execFileFn: execMock,
    })
    expect(cursorLogin.ok).toBe(true)
    expect(cursorLogin.target).toBe('terminal')
    expect(execMock).toHaveBeenCalledWith(
      'open',
      ['-a', 'Terminal', expect.stringMatching(/login-cursor\.command$/)],
    )

    const aiderLogin = await launchLocalAgentLogin('aider', { platform: 'darwin', execFileFn: execMock })
    expect(aiderLogin.ok).toBe(false)
    expect(aiderLogin.fallbackToAgent).toBe(true)

    // 3. UI: needs-auth card & config modal both trigger launchLocalAgentLogin
    const loginRpc = vi.fn(async (id: LocalAgentId) => ({
      agentId: id,
      ok: true,
      target: 'terminal' as const,
      command: 'cursor-agent login',
      message: '已在终端启动登录',
    }))
    const api: AgentDelegateApi = {
      probeLocalAgents: vi.fn(async () => ({
        probedAt: new Date().toISOString(),
        agents: [
          {
            id: 'cursor',
            displayName: 'Cursor Agent',
            state: 'needs-auth',
            executablePath: '/Users/demo/.local/bin/cursor-agent',
            version: '1.0.0',
            bridgeTier: 'native-fallback',
            installMode: 'agent-chat',
            capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
            probedAt: new Date().toISOString(),
            latencyMs: 25,
          },
        ],
      })),
      launchLocalAgentLogin: loginRpc,
      installLocalAgentBridge: vi.fn(),
      listLocalAgentRuns: vi.fn(async () => []),
      pollLocalAgentEvents: vi.fn(),
      resolveLocalAgentApproval: vi.fn(),
      cancelLocalAgentRun: vi.fn(),
      saveLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      getLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      extendLocalAgentTimeout: vi.fn(),
      readLocalAgentRunLog: vi.fn(async () => ''),
      mergeLocalAgentWorktree: vi.fn(async () => ({ ok: true })),
      setSessionDelegationMeta: vi.fn(async () => ({ ok: true })),
    }

    render(<LocalAgentsPage api={api} />)
    await waitFor(() => expect(screen.getByTestId('login-agent-cursor')).toBeTruthy())

    fireEvent.click(screen.getByTestId('login-agent-cursor'))
    await waitFor(() => expect(loginRpc).toHaveBeenCalledWith('cursor'))

    fireEvent.click(screen.getByTestId('configure-model-cursor'))
    fireEvent.click(screen.getByTestId('model-modal-tab-native'))
    await waitFor(() => expect(screen.getByTestId('launch-native-login-btn')).toBeTruthy())
    fireEvent.click(screen.getByTestId('launch-native-login-btn'))
    await waitFor(() => expect(loginRpc).toHaveBeenCalledTimes(2))
  })

  it('uses stale-while-revalidate cache on returning visits (no skeleton flash) and groups/searches models cleanly', async () => {
    // 1. Model grouping handles provider prefixes (opencode) and model families (workbuddy)
    const groups = groupModelsForDisplay(
      ['glm-5.1', 'glm-4.7', 'deepseek-v3-2-volc', 'custom-local:deepseek-flash', 'google-vertex/claude-opus-4-6'],
      new Set(['my-custom']),
    )
    expect(groups.map(g => g.label)).toEqual(['GLM', 'DeepSeek', 'custom-local', 'google-vertex'])

    // 2. First visit (empty cache) populates cache; second mount renders cached cards IMMEDIATELY while refreshing asynchronously
    let resolveSecond!: (val: { probedAt: string; agents: LocalAgentProbeStatus[] }) => void
    const secondPromise = new Promise<{ probedAt: string; agents: LocalAgentProbeStatus[] }>(r => {
      resolveSecond = r
    })

    const wbCached: LocalAgentProbeStatus = {
      id: 'workbuddy',
      displayName: 'WorkBuddy',
      state: 'ready',
      executablePath: '/Applications/WorkBuddy.app/.../codebuddy-lite-wb.mjs',
      version: '2.185.0',
      bridgeTier: 'bundled-acp',
      installMode: 'direct',
      capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
      probedAt: '2026-12-28T10:00:00.000Z',
      latencyMs: 50,
    }

    let probeCalls = 0
    const api: AgentDelegateApi = {
      probeLocalAgents: vi.fn(() => {
        probeCalls++
        if (probeCalls === 1) {
          return Promise.resolve({ probedAt: wbCached.probedAt, agents: [wbCached] })
        }
        return secondPromise
      }),
      installLocalAgentBridge: vi.fn(),
      listLocalAgentRuns: vi.fn(async () => []),
      pollLocalAgentEvents: vi.fn(),
      resolveLocalAgentApproval: vi.fn(),
      cancelLocalAgentRun: vi.fn(),
      saveLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      getLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      extendLocalAgentTimeout: vi.fn(),
      readLocalAgentRunLog: vi.fn(async () => ''),
      mergeLocalAgentWorktree: vi.fn(async () => ({ ok: true })),
      setSessionDelegationMeta: vi.fn(async () => ({ ok: true })),
    }

    // Visit 1: caches result
    const first = render(<LocalAgentsPage api={api} />)
    await waitFor(() => expect(screen.getByTestId('agent-card-workbuddy')).toBeTruthy())
    first.unmount()

    // Visit 2: renders cached card immediately with ZERO skeleton while background probe is still pending!
    render(<LocalAgentsPage api={api} />)
    expect(screen.queryByTestId('agents-initial-loading')).toBeNull()
    expect(screen.getByTestId('agent-card-workbuddy')).toBeTruthy()
    expect(probeCalls).toBe(2)

    // Background refresh updates version in place cleanly
    resolveSecond({
      probedAt: '2026-12-28T10:05:00.000Z',
      agents: [{ ...wbCached, version: '2.186.0' }],
    })
    await waitFor(() => {
      expect(screen.getByTestId('agent-card-workbuddy').textContent).toContain('v2.186.0')
    })
  })

  it('supports $ trigger in native DSH composer overlay, ReferenceChip insertion, and Host $mention routing', async () => {
    // 1. Trigger detection ignores currency ($100 / ¥100 / ￥99) and mid-word triggers while matching $, ¥, ￥
    expect(detectDollarTrigger('$')).toEqual({ query: '', startIndex: 0, triggerChar: '$' })
    expect(detectDollarTrigger('¥')).toEqual({ query: '', startIndex: 0, triggerChar: '¥' })
    expect(detectDollarTrigger('￥')).toEqual({ query: '', startIndex: 0, triggerChar: '￥' })
    expect(detectDollarTrigger('请用 $cl')).toEqual({ query: 'cl', startIndex: 3, triggerChar: '$' })
    expect(detectDollarTrigger('请用 ¥wb')).toEqual({ query: 'wb', startIndex: 3, triggerChar: '¥' })
    expect(detectDollarTrigger('帮我问 $千问')).toEqual({ query: '千问', startIndex: 4, triggerChar: '$' })
    expect(detectDollarTrigger('帮我问 ￥千问')).toEqual({ query: '千问', startIndex: 4, triggerChar: '￥' })
    expect(detectDollarTrigger('价格 $100')).toBeNull()
    expect(detectDollarTrigger('价格 ¥100')).toBeNull()
    expect(detectDollarTrigger('价格 ￥99')).toBeNull()
    expect(detectDollarTrigger('foo$claude')).toBeNull()
    expect(detectDollarTrigger('foo¥claude')).toBeNull()

    // 2. Host explicit mention routing parses $ / ¥ / ￥ mentions, ignores $100 / ¥100 / $HOME
    const known = new Set(['workbuddy', 'claude', 'codex', 'qwen', 'gemini', 'opencode'])
    expect(extractExplicitMentions('$claude 帮我审代码', known)).toEqual(['claude'])
    expect(extractExplicitMentions('¥workbuddy 总结一下，预算 ¥100', known)).toEqual(['workbuddy'])
    expect(extractExplicitMentions('并行让 $wb 和 ￥千问 检查，预算 $100 且不读 $HOME', known)).toEqual(['workbuddy', 'qwen'])
    expect(resolveExplicitRoute('$gemini $opencode compare tests', known).targets).toEqual(['gemini', 'opencode'])

    // 3. Draft span lookup & native ReferenceChip insertion ($ and ¥)
    expect(findDollarTokenSpanInDraft('review $cl', 'cl', [], 10)).toEqual({ start: 7, end: 10 })
    expect(findDollarTokenSpanInDraft('帮我查 ¥wb', 'wb', [], 7, '¥')).toEqual({ start: 4, end: 7 })
    expect(agentDelegateUserTextRule.match('¥workbuddy 看看文档', 0)?.data.agentId).toBe('workbuddy')
    expect(agentDelegateUserTextRule.match('花了 ¥100 块', 0)).toBeUndefined()
    const insertReference = vi.fn(() => true)
    const focus = vi.fn()
    const fakeServices: Record<string, unknown> = {
      inputTriggers: { registerSource: vi.fn() },
      sessions: { scope: () => ({ id: 'actx' }) },
      conversation: {
        input: {
          for: () => ({
            state: { getSnapshot: () => ({ draft: 'fix bug $cl', draftRev: 3, occurrences: [] }) },
            caretSpan: () => ({ start: 11, end: 11 }),
            insertReference,
            focus,
          }),
        },
      },
    }
    const inserted = insertNativeAgentReference(
      { get: (k: string) => fakeServices[k] } as unknown as Context,
      'sess_1',
      { id: 'claude', displayName: 'Claude Code' },
      'cl',
    )
    expect(inserted).toBe(true)
    expect(insertReference).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'agent-delegate', ref: '$claude', label: '$Claude Code' }),
      { start: 8, end: 11, draftRev: 3 },
    )
    expect(focus).toHaveBeenCalled()

    // 4. DollarAgentOverlay UI: typing `$` inside `[data-composer-input]` opens popover with ready agents & selects via keyboard
    const onInsertNativeReference = vi.fn(() => true)
    const onOpenManage = vi.fn()
    const overlayApi = {
      probeLocalAgents: vi.fn(async () => ({
        probedAt: new Date().toISOString(),
        agents: [
          {
            id: 'workbuddy' as LocalAgentId,
            displayName: 'WorkBuddy',
            state: 'ready' as const,
            defaultModel: 'glm-5.1',
            bridgeTier: 'bundled-acp' as const,
            capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
            probedAt: new Date().toISOString(),
            latencyMs: 20,
          },
          {
            id: 'claude' as LocalAgentId,
            displayName: 'Claude Code',
            state: 'ready' as const,
            configuredModel: 'claude-opus-4-6',
            bridgeTier: 'bundled-acp' as const,
            capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
            probedAt: new Date().toISOString(),
            latencyMs: 25,
          },
          {
            id: 'codex' as LocalAgentId,
            displayName: 'Codex (ChatGPT)',
            state: 'not-installed' as const,
            bridgeTier: 'native-fallback' as const,
            capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
            probedAt: new Date().toISOString(),
            latencyMs: 10,
          },
        ],
      })),
    }

    render(
      <div data-composer-card="">
        <div data-composer-input="" contentEditable suppressContentEditableWarning />
        <DollarAgentOverlay
          api={overlayApi}
          sessionId="sess_1"
          onInsertNativeReference={onInsertNativeReference}
          onOpenManage={onOpenManage}
        />
      </div>,
    )

    await waitFor(() => expect(overlayApi.probeLocalAgents).toHaveBeenCalled())
    const editor = document.querySelector('[data-composer-input]') as HTMLElement
    editor.textContent = '$'
    fireEvent.input(editor)

    await waitFor(() => {
      expect(screen.getByTestId('dollar-agent-popover')).toBeTruthy()
      expect(screen.getByTestId('dollar-option-workbuddy')).toBeTruthy()
      expect(screen.getByTestId('dollar-option-claude')).toBeTruthy()
      // Uninstalled codex is hidden by default when ready agents exist and query is empty
      expect(screen.queryByTestId('dollar-option-codex')).toBeNull()
    })

    // Filter with `$cl` and press Enter to pick Claude Code
    editor.textContent = '$cl'
    fireEvent.input(editor)
    await waitFor(() => {
      expect(screen.getByTestId('dollar-option-claude')).toBeTruthy()
      expect(screen.queryByTestId('dollar-option-workbuddy')).toBeNull()
    })

    fireEvent.keyDown(editor, { key: 'Enter' })
    expect(onInsertNativeReference).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'claude', displayName: 'Claude Code' }),
      'cl',
      '$',
    )
    expect(screen.queryByTestId('dollar-agent-popover')).toBeNull()

    // Chinese IME `¥` also opens the overlay and forwards triggerChar='¥'
    editor.textContent = '¥wb'
    fireEvent.input(editor)
    await waitFor(() => {
      expect(screen.getByTestId('dollar-agent-popover')).toBeTruthy()
      expect(screen.getByTestId('dollar-option-workbuddy')).toBeTruthy()
    })
    fireEvent.keyDown(editor, { key: 'Enter' })
    expect(onInsertNativeReference).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'workbuddy', displayName: 'WorkBuddy' }),
      'wb',
      '¥',
    )
    expect(screen.queryByTestId('dollar-agent-popover')).toBeNull()
  })

  it('collects real read-only CLI quota/usage data and renders friendly quota meters in LocalAgentsPage and $ picker', async () => {
    clearQuotaCache()
    const nowMs = Date.parse('2026-12-28T12:00:00.000Z')

    // 1. Codex rollout JSONL parser (5h primary + 7d secondary + expired reset handling)
    const codexJsonl = [
      '{"type":"session_meta","payload":{"id":"s1"}}',
      JSON.stringify({
        type: 'event_msg',
        payload: {
          type: 'token_count',
          rate_limits: {
            plan_type: 'plus',
            primary: { used_percent: 18, window_minutes: 300, resets_at: Math.floor((nowMs + 90 * 60_000) / 1000) },
            secondary: { used_percent: 76, window_minutes: 10080, resets_at: Math.floor((nowMs + 48 * 3600_000) / 1000) },
          },
        },
      }),
    ].join('\n')
    const codexQuota = parseCodexRateLimitsFromJsonl(codexJsonl, nowMs)
    expect(codexQuota).toBeDefined()
    expect(codexQuota?.planLabel).toBe('ChatGPT Plus')
    expect(codexQuota?.checkHint).toBe('/status')
    expect(codexQuota?.windows).toHaveLength(2)
    expect(codexQuota?.windows[0]).toMatchObject({
      label: '5h 窗口',
      usedPercent: 18,
      remainingPercent: 82,
      valueText: '剩余 82%',
      tone: 'ok',
    })
    expect(codexQuota?.windows[1]).toMatchObject({
      label: '7 天窗口',
      usedPercent: 76,
      remainingPercent: 24,
      valueText: '剩余 24%',
      tone: 'warn',
    })

    // Expired reset window resets remaining back to 100%
    const expiredCodex = parseCodexRateLimitsFromJsonl(
      JSON.stringify({
        payload: {
          rate_limits: {
            primary: { used_percent: 95, window_minutes: 300, resets_at: Math.floor((nowMs - 60_000) / 1000) },
          },
        },
      }),
      nowMs,
    )
    expect(expiredCodex?.windows[0]?.remainingPercent).toBe(100)
    expect(expiredCodex?.windows[0]?.tone).toBe('ok')

    // 2. Claude auth status + stats-cache parser
    expect(parseClaudeAuthStatus('{"loggedIn":true,"authMethod":"claudeai","subscriptionType":"Max"}')).toEqual({
      loggedIn: true,
      planLabel: 'Claude Max',
    })
    const claudeStats = parseClaudeStatsCache(
      {
        dailyModelTokens: [{ date: '2026-12-28', tokensByModel: { 'claude-sonnet-4-6': 24500 } }],
        modelUsage: { 'claude-sonnet-4-6': { inputTokens: 80000, outputTokens: 20000, costUSD: 0.65 } },
      },
      'Claude Max',
      nowMs,
    )
    expect(claudeStats?.planLabel).toBe('Claude Max')
    expect(claudeStats?.windows[0]?.valueText).toContain('24.5k tokens')
    expect(claudeStats?.windows[1]?.valueText).toContain('$0.65')

    // 3. Cursor about tier + OpenCode stats parser
    expect(parseCursorAboutTier('CLI Version: 2026.06\nSubscription Tier: Pro\nModel: auto')).toBe('Pro')
    expect(parseCursorAboutTier('Subscription Tier: Unknown')).toBeUndefined()
    expect(parseOpencodeStatsOutput('No activity in this range.')).toBeUndefined()
    const ocStats = parseOpencodeStatsOutput('Sessions: 12\nTotal Tokens: 340.2k\nTotal Cost: $1.45', nowMs)
    expect(ocStats?.windows[0]?.valueText).toContain('12 次会话')
    expect(ocStats?.windows[0]?.valueText).toContain('$1.45')

    // 4. End-to-end collector using temp homeDir (Codex rollout file, Gemini OAuth settings, not-installed, session fallback)
    const fakeHome = mkdtempSync(join(tmpdir(), 'dsh-quota-home-'))
    try {
      const codexDayDir = join(fakeHome, '.codex', 'sessions', '2026', '12', '28')
      mkdirSync(codexDayDir, { recursive: true })
      writeFileSync(join(codexDayDir, 'rollout-2026-12-28.jsonl'), codexJsonl, 'utf8')

      const geminiDir = join(fakeHome, '.gemini')
      mkdirSync(geminiDir, { recursive: true })
      writeFileSync(join(geminiDir, 'settings.json'), JSON.stringify({ selectedAuthType: 'oauth-personal' }), 'utf8')

      const todayRun = makeSnapshot({
        runId: 'run_gem_1',
        agent: 'gemini',
        displayName: 'Gemini CLI',
        startedAt: '2026-12-28T09:00:00.000Z',
        metrics: { durationMs: 800, inputTokens: 1200, outputTokens: 300, costUsd: 0.01, filesChanged: 0 },
      })

      const codexCollected = await collectLocalAgentQuota(
        { id: 'codex', state: 'ready', executablePath: '/usr/local/bin/codex' },
        [todayRun],
        { homeDir: fakeHome, nowMs },
      )
      expect(codexCollected?.windows[0]?.remainingPercent).toBe(82)

      const geminiCollected = await collectLocalAgentQuota(
        { id: 'gemini', state: 'ready', executablePath: '/usr/local/bin/gemini' },
        [todayRun],
        { homeDir: fakeHome, nowMs },
      )
      expect(geminiCollected?.planLabel).toBe('Google OAuth')
      expect(geminiCollected?.windows[0]?.valueText).toContain('1 / 1,000')
      expect(geminiCollected?.windows[0]?.remainingPercent).toBe(100)

      // Not-installed agents never show quota
      const notInstalledQuota = await collectLocalAgentQuota(
        { id: 'codex', state: 'not-installed' },
        [todayRun],
        { homeDir: fakeHome, nowMs },
      )
      expect(notInstalledQuota).toBeUndefined()

      // Agents without native quota or tracked runs stay clean (no fabricated numbers)
      const emptyAgentQuota = await collectLocalAgentQuota(
        { id: 'workbuddy', state: 'ready' },
        [todayRun],
        { homeDir: fakeHome, nowMs },
      )
      expect(emptyAgentQuota).toBeUndefined()
    } finally {
      rmSync(fakeHome, { recursive: true, force: true })
    }

    // 5. UI: LocalAgentsPage renders prominent QuotaMeterBox with progressbar & plan badge; DollarAgentOverlay shows compact pill
    const agentsWithQuota: LocalAgentProbeStatus[] = [
      {
        id: 'codex',
        displayName: 'Codex (ChatGPT)',
        state: 'ready',
        executablePath: '/usr/local/bin/codex',
        version: '0.42.0',
        bridgeTier: 'bundled-acp',
        quota: codexQuota,
        capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
        probedAt: new Date(nowMs).toISOString(),
        latencyMs: 32,
      },
      {
        id: 'workbuddy',
        displayName: 'WorkBuddy',
        state: 'ready',
        executablePath: '/Applications/WorkBuddy.app/Contents/Resources/app/cli/lite-wb.mjs',
        version: '2.185.0',
        bridgeTier: 'bundled-acp',
        capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
        probedAt: new Date(nowMs).toISOString(),
        latencyMs: 25,
      },
    ]

    const pageApi: AgentDelegateApi = {
      probeLocalAgents: vi.fn(async () => ({ probedAt: new Date(nowMs).toISOString(), agents: agentsWithQuota })),
      installLocalAgentBridge: vi.fn(),
      listLocalAgentRuns: vi.fn(async () => []),
      pollLocalAgentEvents: vi.fn(),
      resolveLocalAgentApproval: vi.fn(),
      cancelLocalAgentRun: vi.fn(),
      saveLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      getLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      extendLocalAgentTimeout: vi.fn(),
      readLocalAgentRunLog: vi.fn(async () => ''),
      mergeLocalAgentWorktree: vi.fn(async () => ({ ok: true })),
      setSessionDelegationMeta: vi.fn(async () => ({ ok: true })),
    }

    clearLocalAgentsViewCache()
    render(<LocalAgentsPage api={pageApi} />)

    await waitFor(() => {
      const box = screen.getByTestId('agent-quota-codex')
      expect(box).toBeTruthy()
      expect(box.textContent).toContain('ChatGPT Plus')
      expect(box.textContent).toContain('5h 窗口')
      expect(box.textContent).toContain('剩余 82%')
      expect(box.textContent).toContain('CLI: /status')
      const bars = box.querySelectorAll('[role="progressbar"]')
      expect(bars.length).toBe(2)
      expect(bars[0]?.getAttribute('aria-valuenow')).toBe('82')
      expect(bars[1]?.getAttribute('aria-valuenow')).toBe('24')
      // WorkBuddy without quota stays uncluttered
      expect(screen.queryByTestId('agent-quota-workbuddy')).toBeNull()
    })

    cleanup()

    render(
      <div data-composer-card="">
        <div data-composer-input="" contentEditable suppressContentEditableWarning />
        <DollarAgentOverlay api={pageApi} sessionId="sess_quota" />
      </div>,
    )
    await waitFor(() => expect(pageApi.probeLocalAgents).toHaveBeenCalled())
    const editor = document.querySelector('[data-composer-input]') as HTMLElement
    editor.textContent = '$'
    fireEvent.input(editor)

    await waitFor(() => {
      const pill = screen.getByTestId('dollar-quota-codex')
      expect(pill.textContent).toContain('82%')
      expect(screen.queryByTestId('dollar-quota-workbuddy')).toBeNull()
    })
  })

  it('keeps all Typert @Remote methods free of defaults/destructuring, triggers pre-step on 1-indexed step, highlights $agent chips in violet, and renders live delegation tool/dock UX', async () => {
    // 1. Typert @Remote parameter signature guard (prevents SRC gateway rejection)
    const remoteMethodNames = [
      'probeLocalAgents',
      'probeLocalAgent',
      'discoverLocalAgentModels',
      'launchLocalAgentModelConfig',
      'launchLocalAgentLogin',
      'installLocalAgent',
      'installLocalAgentBridge',
      'listLocalAgentRuns',
      'compareLocalAgentRuns',
      'pollLocalAgentEvents',
      'resolveLocalAgentApproval',
      'cancelLocalAgentRun',
      'saveLocalAgentConfig',
      'getLocalAgentConfig',
      'extendLocalAgentTimeout',
      'readLocalAgentRunLog',
      'mergeLocalAgentWorktree',
      'setSessionDelegationMeta',
    ] as const
    for (const name of remoteMethodNames) {
      const fn = (AgentDelegateRemote.prototype as unknown as Record<string, Function>)[name]
      expect(typeof fn).toBe('function')
      const header = fn.toString().slice(0, fn.toString().indexOf(')') + 1)
      const params = header.slice(header.indexOf('(') + 1, header.lastIndexOf(')'))
      expect(params, `Remote method ${name} must not have default/destructured/rest params`).not.toMatch(/[={[\].]/)
    }

    // 2. DSH 1-indexed `agent/pre-step` (step: 1 on Turn 1, empty on tool-loop step: 2, new user msg on Turn 2 step: 4)
    let listener: ((p: Record<string, unknown>, next: () => Promise<{ kind?: string; messages: unknown[] }>) => Promise<{ kind?: string; messages: unknown[] }>) | undefined
    installDelegationContext(
      {
        on(ev: string, fn: typeof listener) {
          if (ev === 'agent/pre-step') listener = fn
          return () => {}
        },
      },
      {
        getKnownAgentIds: () => new Set(['workbuddy', 'claude']),
        getSessionMeta: () => undefined,
      },
    )
    expect(listener).toBeDefined()

    const userMsg = {
      id: 'm1',
      role: 'user',
      content: [{ type: 'text', text: '$workbuddy #云文档[11月向上级汇报](qqdocs:bGXzbkLAyXaM) 总结这个文档' }],
      source: { kind: 'user' },
    }
    const runtimeCtxMsg = {
      id: 'rc1',
      role: 'user',
      content: [{ type: 'text', text: 'runtime context' }],
      source: { kind: 'runtime-context', form: 'snapshot', sections: [] },
    }

    // Turn 1, Step 1 (DSH is 1-indexed!): MUST inject delegation directive!
    const step1 = await listener!(
      { agent: { session: { id: 'sess_real' } }, messages: [userMsg], turn: 1, step: 1 },
      async () => ({ kind: 'enter', messages: [userMsg, runtimeCtxMsg] }),
    )
    expect(step1.messages).toHaveLength(3)
    const injected = step1.messages[2] as { content: { text: string }[]; source: { kind: string } }
    expect(injected.source.kind).toBe('dsh-agent-delegate-routing')
    expect(injected.content[0].text).toContain('agent: "workbuddy"')
    expect(injected.content[0].text).toContain('<system-reminder>')

    // Turn 1, Step 2 (after tool_result, no new user message claimed): MUST NOT re-inject
    const step2 = await listener!(
      { agent: { session: { id: 'sess_real' } }, messages: [], turn: 1, step: 2 },
      async () => ({ kind: 'enter', messages: [runtimeCtxMsg] }),
    )
    expect(step2.messages).toHaveLength(1)

    // Turn 2, Step 4 (new user message with `$claude`): MUST inject for claude!
    const userMsg2 = {
      id: 'm2',
      role: 'user',
      content: [{ type: 'text', text: '$claude 帮我 review 下这段代码' }],
      source: { kind: 'user' },
    }
    const step4 = await listener!(
      { agent: { session: { id: 'sess_real' } }, messages: [userMsg2], turn: 2, step: 4 },
      async () => ({ kind: 'enter', messages: [userMsg2, runtimeCtxMsg] }),
    )
    expect(step4.messages).toHaveLength(3)
    expect((step4.messages[2] as { content: { text: string }[] }).content[0].text).toContain('agent: "claude"')

    // 3. User-message bubble `$agent` rule + distinct violet chip highlight
    const matched = agentDelegateUserTextRule.match('$workbuddy #云文档[11月向上级汇报](qqdocs:bGXzbkLAyXaM) 总结这个文档', 0)
    expect(matched).toEqual({
      id: 'agent-delegate',
      start: 0,
      end: 10,
      data: { agentId: 'workbuddy', handle: 'workbuddy', displayName: 'WorkBuddy' },
    })
    expect(agentDelegateUserTextRule.match('价格 $100 很划算', 0)).toBeUndefined()

    render(<AgentMentionChip node={matched!} raw="$workbuddy" interactive />)
    const chip = screen.getByTestId('agent-mention-chip-workbuddy')
    expect(chip.textContent).toContain('$WorkBuddy')
    expect(chip.getAttribute('data-agent-delegate-chip')).toBe('true')
    cleanup()

    // 4. DelegationToolView (preparing -> result) & ActiveDelegationDock (draft preview & active run)
    const activeRun = makeSnapshot({
      runId: 'call_wb_1',
      agent: 'workbuddy',
      displayName: 'WorkBuddy',
      status: 'running',
      model: 'glm-5.1',
      startedAt: new Date().toISOString(),
    })
    const cancelRun = vi.fn(async () => ({ ok: true as const, status: 'aborted' as const }))
    const viewApi: AgentDelegateApi = {
      probeLocalAgents: vi.fn(async () => ({ probedAt: new Date().toISOString(), agents: [] })),
      installLocalAgentBridge: vi.fn(),
      listLocalAgentRuns: vi.fn(async () => [activeRun]),
      pollLocalAgentEvents: vi.fn(async () => ({ events: [], status: 'running' as const, snapshot: activeRun })),
      resolveLocalAgentApproval: vi.fn(),
      cancelLocalAgentRun: cancelRun,
      saveLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      getLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      extendLocalAgentTimeout: vi.fn(),
      readLocalAgentRunLog: vi.fn(async () => ''),
      mergeLocalAgentWorktree: vi.fn(async () => ({ ok: true })),
      setSessionDelegationMeta: vi.fn(async () => ({ ok: true })),
    }

    render(
      <DelegationToolView
        phase="preparing"
        callId="call_wb_1"
        toolName="delegate_local_agent"
        block={{
          phase: 'preparing',
          args: {
            text: (k: string) => (k === 'agent' ? 'workbuddy' : k === 'model' ? 'glm-5.1' : undefined),
          },
        }}
        api={viewApi}
      />,
    )
    expect(screen.getByTestId('delegation-tool-view-workbuddy').textContent).toContain('正在准备委托 WorkBuddy 执行')
    expect(screen.getByTestId('delegation-tool-view-workbuddy').textContent).toContain('glm-5.1')
    cleanup()

    render(
      <DelegationToolView
        phase="start"
        callId="call_wb_1"
        toolName="delegate_local_agent"
        block={{ argsRaw: JSON.stringify({ agent: 'workbuddy', prompt: '总结这个文档', model: 'glm-5.1' }) }}
        api={viewApi}
      />,
    )
    await waitFor(() => {
      expect(screen.getByTestId('delegation-active-banner-workbuddy').textContent).toContain('正在委托 WorkBuddy 执行任务')
    })
    cleanup()

    // Draft dock preview when typing `$workbuddy`
    render(
      <ActiveDelegationDock
        api={viewApi}
        sessionId="sess_real"
        session={{ sessionId: 'sess_real', running: false }}
        input={{ draft: '$workbuddy 总结这个文档' }}
      />,
    )
    expect(screen.getByTestId('draft-delegation-dock-workbuddy').textContent).toContain('本轮将委托给 WorkBuddy 执行')
    cleanup()

    // Active running dock with real DSH SessionSnapshot shape (`session.running === true`, no `phase`)
    render(
      <ActiveDelegationDock
        api={viewApi}
        session={{ sessionId: 'sess_real', running: true }}
        input={{ draft: '' }}
      />,
    )
    await waitFor(() => {
      expect(screen.getByTestId('active-delegation-dock-workbuddy').textContent).toContain('正在委托第三方智能体 WorkBuddy 执行中')
    })
    fireEvent.click(screen.getByTestId('active-delegation-dock-stop'))
    expect(cancelRun).toHaveBeenCalledWith('call_wb_1')
  })

  it('produces strictly lossless JSON from delegate_local_agent and reflects logged-in state + prominent card model/config entry', async () => {
    // 1. toLosslessJson strips undefined object keys and normalizes -0 / NaN / Infinity
    const dirty = {
      runId: 'r1',
      agent: 'workbuddy',
      summary: 'hello',
      error: undefined,
      localSessionId: undefined,
      metrics: {
        durationMs: -0,
        inputTokens: undefined,
        costUsd: Number.NaN,
        filesChanged: 0,
      },
      steps: [{ seq: 1, title: 'ok', detail: undefined }],
    }
    const clean = toLosslessJson(dirty) as Record<string, unknown>
    expect(Object.prototype.hasOwnProperty.call(clean, 'error')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(clean, 'localSessionId')).toBe(false)
    const cleanMetrics = clean.metrics as Record<string, unknown>
    expect(Object.prototype.hasOwnProperty.call(cleanMetrics, 'inputTokens')).toBe(false)
    expect(Object.is(cleanMetrics.durationMs, 0)).toBe(true)
    expect(cleanMetrics.costUsd).toBe(0)
    expect(clean).toEqual(JSON.parse(JSON.stringify(clean)))

    // 2. Card displays prominent quick-config bar; clicking `配置 / 账号` opens Tab 2 directly with `✓ 已登录` & `切换账号`
    const readyAgent: LocalAgentProbeStatus = {
      id: 'workbuddy',
      displayName: 'WorkBuddy',
      state: 'ready',
      executablePath: '/Applications/WorkBuddy.app/Contents/Resources/app/cli/lite-wb.mjs',
      version: '2.185.0',
      bridgeTier: 'bundled-acp',
      capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
      probedAt: new Date().toISOString(),
      latencyMs: 25,
    }
    const needsAuthAgent: LocalAgentProbeStatus = {
      id: 'doubao',
      displayName: '豆包 (Doubao CLI)',
      state: 'needs-auth',
      executablePath: '/opt/homebrew/bin/doubao',
      version: '2.42.1',
      bridgeTier: 'native-fallback',
      capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: false },
      probedAt: new Date().toISOString(),
      latencyMs: 35,
    }

    const api: AgentDelegateApi = {
      probeLocalAgents: vi.fn(async () => ({
        probedAt: new Date().toISOString(),
        agents: [readyAgent, needsAuthAgent],
      })),
      installLocalAgentBridge: vi.fn(),
      listLocalAgentRuns: vi.fn(async () => []),
      pollLocalAgentEvents: vi.fn(),
      resolveLocalAgentApproval: vi.fn(),
      cancelLocalAgentRun: vi.fn(),
      saveLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      getLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      extendLocalAgentTimeout: vi.fn(),
      readLocalAgentRunLog: vi.fn(async () => ''),
      mergeLocalAgentWorktree: vi.fn(async () => ({ ok: true })),
      setSessionDelegationMeta: vi.fn(async () => ({ ok: true })),
    }

    clearLocalAgentsViewCache()
    render(<LocalAgentsPage api={api} />)

    await waitFor(() => {
      expect(screen.getByTestId('agent-quick-config-workbuddy')).toBeTruthy()
      // Redundant row-level "配置 / 账号" & "登录 / 配置" buttons are removed from collapsed rows
      expect(screen.queryByTestId('open-native-config-workbuddy')).toBeNull()
      expect(screen.queryByTestId('open-native-config-doubao')).toBeNull()
    })

    // Expand details drawer on logged-in WorkBuddy -> native config entry opens Tab 2 directly showing `✓ 已登录` and `切换账号`
    fireEvent.click(screen.getByTestId('toggle-details-workbuddy'))
    fireEvent.click(screen.getByTestId('open-native-config-workbuddy'))
    await waitFor(() => {
      expect(screen.getByTestId('native-model-config-box')).toBeTruthy()
      expect(screen.getByTestId('native-login-status-badge').textContent).toContain('已登录')
      expect(screen.getByTestId('launch-native-login-btn').textContent).toBe('切换账号')
    })

    // Close and open native config via expanded details drawer on needs-auth Doubao -> shows `未登录` and `去登录`
    fireEvent.click(screen.getByText('完成'))
    fireEvent.click(screen.getByTestId('toggle-details-doubao'))
    fireEvent.click(screen.getByTestId('open-native-config-doubao'))
    await waitFor(() => {
      expect(screen.getByTestId('native-login-status-badge').textContent).toContain('未登录')
      expect(screen.getByTestId('launch-native-login-btn').textContent).toBe('去登录')
      expect(screen.getByTestId('refresh-login-status-btn')).toBeTruthy()
    })
  })

  it('auto-reprobes on window focus after login launch and refreshes status inside modal', async () => {
    let loggedIn = false
    const wbBase: LocalAgentProbeStatus = {
      id: 'workbuddy',
      displayName: 'WorkBuddy',
      state: 'needs-auth',
      executablePath: '/Applications/WorkBuddy.app/.../codebuddy-lite-wb.mjs',
      version: '2.185.0',
      bridgeTier: 'bundled-acp',
      capabilities: { streaming: true, resume: true, approvalBridge: true, readonlySandbox: true },
      probedAt: new Date().toISOString(),
      latencyMs: 50,
    }

    const probeOne = vi.fn(async () => ({
      ...wbBase,
      state: loggedIn ? ('ready' as const) : ('needs-auth' as const),
      probedAt: new Date().toISOString(),
    }))
    const launchLogin = vi.fn(async () => ({
      agentId: 'workbuddy' as const,
      ok: true,
      target: 'terminal' as const,
      message: '已启动登录',
    }))

    const api: AgentDelegateApi = {
      probeLocalAgents: vi.fn(async () => ({
        probedAt: new Date().toISOString(),
        agents: [wbBase],
      })),
      probeLocalAgent: probeOne,
      launchLocalAgentLogin: launchLogin,
      installLocalAgentBridge: vi.fn(),
      listLocalAgentRuns: vi.fn(async () => []),
      pollLocalAgentEvents: vi.fn(),
      resolveLocalAgentApproval: vi.fn(),
      cancelLocalAgentRun: vi.fn(),
      saveLocalAgentConfig: vi.fn(async cfg => ({ ...DEFAULT_LOCAL_AGENT_SETTINGS, ...cfg })),
      getLocalAgentConfig: vi.fn(async () => DEFAULT_LOCAL_AGENT_SETTINGS),
      extendLocalAgentTimeout: vi.fn(),
      readLocalAgentRunLog: vi.fn(async () => ''),
      mergeLocalAgentWorktree: vi.fn(async () => ({ ok: true })),
      setSessionDelegationMeta: vi.fn(async () => ({ ok: true })),
    }

    clearLocalAgentsViewCache()
    render(<LocalAgentsPage api={api} />)

    await waitFor(() => expect(screen.getByTestId('test-agent-workbuddy')).toBeTruthy())
    // Needs-auth row has inline 刷新状态 & 去登录 buttons without redundant 登录 / 配置 button
    expect(screen.getByTestId('test-agent-workbuddy').textContent).toContain('刷新状态')
    expect(screen.queryByTestId('open-native-config-workbuddy')).toBeNull()

    // Expand details drawer -> open modal -> click 去登录 -> simulate completing login externally and focusing window back
    fireEvent.click(screen.getByTestId('toggle-details-workbuddy'))
    fireEvent.click(screen.getByTestId('open-native-config-workbuddy'))
    await waitFor(() => expect(screen.getByTestId('launch-native-login-btn')).toBeTruthy())
    fireEvent.click(screen.getByTestId('launch-native-login-btn'))
    await waitFor(() => expect(launchLogin).toHaveBeenCalledWith('workbuddy'))

    // Simulate user returning to DSH window after completing OAuth login in browser
    loggedIn = true
    fireEvent(window, new Event('focus'))

    await waitFor(() => {
      expect(probeOne).toHaveBeenCalledWith('workbuddy')
      expect(screen.getByTestId('native-login-status-badge').textContent).toContain('已登录')
      expect(screen.getByTestId('agent-card-workbuddy').getAttribute('data-state')).toBe('ready')
    })
  })
})
