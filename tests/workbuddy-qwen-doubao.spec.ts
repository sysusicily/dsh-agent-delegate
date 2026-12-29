import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { DoubaoAdapter } from '../src/host/adapters/doubao.js'
import { QwenAdapter } from '../src/host/adapters/qwen.js'
import {
  buildWorkBuddySubprocessEnv,
  checkWorkBuddyAuthPresence,
  getWorkBuddyStandaloneAuthFilePath,
  isWorkBuddyAuthError,
  WorkBuddyAdapter,
  type WorkBuddyLaunchSpec,
} from '../src/host/adapters/workbuddy.js'
import { launchLocalAgentLogin } from '../src/host/model-config.js'
import { extractExplicitMentions } from '../src/host/context.js'
import { LocalAgentManager } from '../src/host/manager.js'
import { buildSanitizedEnv } from '../src/host/sandbox.js'
import { detectAtTrigger } from '../src/shell/DelegateBar.js'
import type { LocalAgentAdapter } from '../src/host/adapters/base.js'
import type { LocalAgentId } from '../src/shared/protocol.js'

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')
const mockWorkBuddy = join(fixturesDir, 'mock-workbuddy.mjs')
const mockQwen = join(fixturesDir, 'mock-qwen.mjs')
const mockDoubao = join(fixturesDir, 'mock-doubao.mjs')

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

describe('WorkBuddy first-class support (ACP + stream-json + Desktop bundle auto-discovery)', () => {
  it('auto-discovers bundled WorkBuddy Desktop runtime (.mjs) and probes version & bundled-acp tier', async () => {
    const adapter = new WorkBuddyAdapter({ desktopBundlePaths: [mockWorkBuddy] })
    // Force discovery through desktopBundlePaths by checking resolveLaunchSpec when binary is unset
    const directAdapter = new WorkBuddyAdapter({ binary: mockWorkBuddy })
    const spec = await directAdapter.resolveLaunchSpec()
    expect(spec?.command).toBe(process.execPath)
    expect(spec?.baseArgs).toEqual([mockWorkBuddy])
    expect(spec?.source).toBe('desktop-bundle')

    const status = await directAdapter.probe(new AbortController().signal)
    expect(status.version).toBe('2.185.0')
    expect(status.bridgeTier).toBe('bundled-acp')
    expect(adapter.id).toBe('workbuddy')
  })

  it('executes WorkBuddy via native Tier-1 --acp with inline approval bridge and session/load resume', async () => {
    const workDir = makeTempDir('dsh-wb-acp-')
    const profileDir = makeTempDir('dsh-wb-prof-')
    const adapter = new WorkBuddyAdapter({ binary: mockWorkBuddy })
    const manager = new LocalAgentManager({ profileDir, adapters: new Map([['workbuddy', adapter]]) })

    const p1 = manager.execute(
      { agent: 'workbuddy', prompt: '[WB_APPROVAL] edit index.ts', cwd: workDir, permissionMode: 'approve' },
      { sessionId: 's_wb', runId: 'run_wb_acp_1' },
    )

    let aprId: string | undefined
    for (let i = 0; i < 60; i++) {
      const snap = manager.getRun('run_wb_acp_1')
      if (snap?.status === 'awaiting_approval' && snap.pendingApproval) {
        aprId = snap.pendingApproval.approvalId
        break
      }
      await new Promise(r => setTimeout(r, 25))
    }
    expect(aprId).toBeDefined()
    manager.resolveApproval('run_wb_acp_1', aprId!, { decision: 'allow' })

    const r1 = await p1
    expect(r1.status).toBe('completed')
    expect(r1.localSessionId).toBe('wb_acp_sess_01')
    expect(r1.summary).toContain('perm=wb_allow')
    expect(r1.steps.some(s => s.title === 'WorkBuddy ACP planning')).toBe(true)

    // Resume via ACP session/load
    const r2 = await manager.execute(
      { agent: 'workbuddy', prompt: 'follow up', cwd: workDir, permissionMode: 'readonly', resumeSession: true },
      { sessionId: 's_wb' },
    )
    expect(r2.status).toBe('completed')
    expect(r2.summary).toContain('mode=plan')
    expect(r2.summary).toContain('sid=wb_acp_sess_01')
  })

  it('executes WorkBuddy via Tier-2 headless stream-json fallback and supports --resume', async () => {
    const workDir = makeTempDir('dsh-wb-stream-')
    const profileDir = makeTempDir('dsh-wb-stream-prof-')
    const adapter = new WorkBuddyAdapter({ binary: mockWorkBuddy, preferNative: true })
    const manager = new LocalAgentManager({ profileDir, adapters: new Map([['workbuddy', adapter]]) })

    const r1 = await manager.execute(
      { agent: 'workbuddy', prompt: 'inspect pkg', cwd: workDir, permissionMode: 'auto' },
      { sessionId: 's_wb_native' },
    )
    expect(r1.status).toBe('completed')
    expect(r1.localSessionId).toBe('wb_stream_sess_09')
    expect(r1.summary).toContain('mode=acceptEdits')

    const r2 = await manager.execute(
      { agent: 'workbuddy', prompt: 'continue', cwd: workDir, permissionMode: 'readonly', resumeSession: true },
      { sessionId: 's_wb_native' },
    )
    expect(r2.status).toBe('completed')
    expect(r2.summary).toContain('mode=plan')
    expect(r2.summary).toContain('sid=wb_stream_sess_09')
  })
})

describe('Qwen (千问) and Doubao (豆包) adapters + Chinese @mention routing + env isolation', () => {
  it('executes Qwen (stream-json + resume) and Doubao (NDJSON + plain-text + headless platform)', async () => {
    const workDir = makeTempDir('dsh-qd-work-')
    const profileDir = makeTempDir('dsh-qd-prof-')
    writeFileSync(join(workDir, 'README.md'), '# test', 'utf8')

    const adapters = new Map<LocalAgentId, LocalAgentAdapter>([
      ['qwen', new QwenAdapter({ binary: mockQwen, preferNative: true })],
      ['doubao', new DoubaoAdapter({ binary: mockDoubao, platform: 'headless' })],
    ])
    const manager = new LocalAgentManager({ profileDir, adapters })

    const q1 = await manager.execute(
      { agent: 'qwen', prompt: '分析代码', cwd: workDir, permissionMode: 'auto' },
      { sessionId: 's_qd' },
    )
    expect(q1.status).toBe('completed')
    expect(q1.localSessionId).toBe('qwen_sess_33a1')
    expect(q1.summary).toContain('mode=auto-edit')

    const q2 = await manager.execute(
      { agent: 'qwen', prompt: '继续优化', cwd: workDir, permissionMode: 'readonly', resumeSession: true },
      { sessionId: 's_qd' },
    )
    expect(q2.summary).toContain('mode=plan')
    expect(q2.summary).toContain('sid=qwen_sess_33a1')

    const d1 = await manager.execute(
      { agent: 'doubao', prompt: '帮我检索项目', cwd: workDir, permissionMode: 'approve' },
      { sessionId: 's_qd' },
    )
    expect(d1.status).toBe('completed')
    expect(d1.localSessionId).toBe('db_sess_77c0')
    expect(d1.summary).toContain('headless=true')

    const dPlain = await manager.execute(
      { agent: 'doubao', prompt: '[PLAIN] 简单总结', cwd: workDir, permissionMode: 'readonly' },
    )
    expect(dPlain.status).toBe('completed')
    expect(dPlain.summary).toContain('Doubao plain text reply (headless=true).')
  })

  it('recognizes @workbuddy/@wb/@codebuddy, @qwen/@千问, @doubao/@豆包 mentions and isolates env vars', () => {
    const known = new Set(['workbuddy', 'qwen', 'doubao', 'claude'])
    expect(extractExplicitMentions('@wb 重构模块', known)).toEqual(['workbuddy'])
    expect(extractExplicitMentions('@codebuddy 检查接口', known)).toEqual(['workbuddy'])
    expect(extractExplicitMentions('@千问 分析性能 并让 @豆包 写总结', known)).toEqual(['qwen', 'doubao'])
    expect(detectAtTrigger('请 @千问')).toEqual({ query: '千问', startIndex: 2 })
    expect(detectAtTrigger('请 @豆包')).toEqual({ query: '豆包', startIndex: 2 })

    const wbEnv = buildSanitizedEnv('workbuddy', {
      PATH: '/usr/bin',
      WORKBUDDY_ENV: 'prod',
      CODEBUDDY_MODEL: 'glm-5.1',
      DSH_API_KEY: 'secret-dsh',
      DASHSCOPE_API_KEY: 'secret-qwen',
    })
    expect(wbEnv.WORKBUDDY_ENV).toBe('prod')
    expect(wbEnv.CODEBUDDY_MODEL).toBe('glm-5.1')
    expect(wbEnv.DSH_API_KEY).toBeUndefined()
    expect(wbEnv.DASHSCOPE_API_KEY).toBeUndefined()

    const qwenEnv = buildSanitizedEnv('qwen', {
      PATH: '/usr/bin',
      DASHSCOPE_API_KEY: 'sk-qwen',
      ARK_API_KEY: 'sk-doubao',
      DSH_API_KEY: 'secret-dsh',
    })
    expect(qwenEnv.DASHSCOPE_API_KEY).toBe('sk-qwen')
    expect(qwenEnv.ARK_API_KEY).toBeUndefined()
    expect(qwenEnv.DSH_API_KEY).toBeUndefined()

    const doubaoEnv = buildSanitizedEnv('doubao', {
      PATH: '/usr/bin',
      ARK_API_KEY: 'sk-doubao',
      DOUBAO_PLATFORM: 'headless',
      DASHSCOPE_API_KEY: 'sk-qwen',
    })
    expect(doubaoEnv.ARK_API_KEY).toBe('sk-doubao')
    expect(doubaoEnv.DOUBAO_PLATFORM).toBe('headless')
    expect(doubaoEnv.DASHSCOPE_API_KEY).toBeUndefined()
  })

  it('avoids false-positive WorkBuddy auth (including Electron-encrypted desktop info), aligns standalone CLI env & Terminal login, and detects Chinese auth errors', async () => {
    const desktopSpec: WorkBuddyLaunchSpec = {
      command: process.execPath,
      baseArgs: ['/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs'],
      displayPath: '/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs',
      source: 'desktop-bundle',
      configDirName: '.workbuddy',
      desktopAppPath: '/Applications/WorkBuddy.app',
    }
    const home = '/Users/demo'

    // Non-auth files AND Electron-encrypted workbuddy-desktop.info MUST NOT count as CLI-logged-in
    const onlyDesktopAndNonAuthFiles = new Set([
      join(home, '.workbuddy', 'user-state.json'),
      join(home, '.workbuddy', 'settings.json'),
      join(home, '.workbuddy', 'keyblob'),
      join(home, '.workbuddy', 'auth', 'workbuddy-desktop.info'),
    ])
    expect(
      checkWorkBuddyAuthPresence(desktopSpec, {}, { homeDir: home, pathExists: p => onlyDesktopAndNonAuthFiles.has(p) }),
    ).toBe(false)

    // Dedicated standalone CLI auth file (dsh-cli.info) MUST count as logged in
    const standaloneAuthFile = getWorkBuddyStandaloneAuthFilePath(desktopSpec, home)
    const withStandaloneAuth = new Set([...onlyDesktopAndNonAuthFiles, standaloneAuthFile])
    expect(
      checkWorkBuddyAuthPresence(desktopSpec, {}, { homeDir: home, pathExists: p => withStandaloneAuth.has(p) }),
    ).toBe(true)

    const env = buildWorkBuddySubprocessEnv(desktopSpec, { PATH: '/usr/bin', HOME: home }, { homeDir: home })
    expect(env.CODEBUDDY_CONFIG_DIR).toBe(join(home, '.workbuddy'))
    expect(env.WORKBUDDY_CONFIG_DIR).toBe(join(home, '.workbuddy'))
    expect(env.CODEBUDDY_AUTH_FILE_PATH).toBe(standaloneAuthFile)

    // launchLocalAgentLogin for desktop-bundle opens Terminal (not WorkBuddy.app) so user can run /login
    const execCalls: { cmd: string; args: string[] }[] = []
    const bundlePath = '/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs'
    const loginRes = await launchLocalAgentLogin('workbuddy', {
      platform: 'darwin',
      which: async () => undefined,
      pathExists: p => p === bundlePath || p === '/Applications/WorkBuddy.app',
      execFileFn: async (cmd, args) => {
        execCalls.push({ cmd, args })
      },
    })
    expect(loginRes.ok).toBe(true)
    expect(loginRes.target).toBe('terminal')
    expect(loginRes.command).toContain('OAuth')
    expect(execCalls[0]?.cmd).toBe('open')
    expect(execCalls[0]?.args[0]).toBe('-a')
    expect(execCalls[0]?.args[1]).toBe('Terminal')

    // Chinese & English auth errors map to AUTH_REQUIRED
    expect(isWorkBuddyAuthError('需要身份验证，请使用 /login 命令登录账号')).toBe(true)
    expect(isWorkBuddyAuthError('Authentication required. Please use /login command to sign in to your account')).toBe(true)
    expect(isWorkBuddyAuthError('SyntaxError: unexpected token')).toBe(false)
  })
})
