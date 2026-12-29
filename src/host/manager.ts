import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, type WriteStream } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  buildMultiAgentComparison,
  type MultiAgentComparisonReport,
} from '../shared/compare.js'
import { normalizeConfiguredModel } from '../shared/models.js'
import {
  DEFAULT_APPROVAL_TIMEOUT_MS,
  DEFAULT_LOCAL_AGENT_SETTINGS,
  MAX_EVENT_PREVIEW_BYTES,
  PRE_TIMEOUT_WARNING_SECONDS,
  TIMEOUT_EXTENSION_SECONDS,
  truncateUtf8Bytes,
  type ApprovalDecision,
  type ApprovalPrompt,
  type DelegateToolArgs,
  type DelegationRunResult,
  type DelegationRunSnapshot,
  type DelegationRunStep,
  type FileDiffEntry,
  type LocalAgentId,
  type LocalAgentSettings,
  type PermissionMode,
  type PollEventsResult,
  type RunMetrics,
  type TerminalRunStatus,
  type UaepEvent,
  type UaepEventPayload,
} from '../shared/protocol.js'
import type { LocalAgentAdapter } from './adapters/base.js'
import { captureWorkspaceBaseline, captureWorkspaceDiffs } from './diff-capture.js'
import { runHistoryFilePath, runLogFilePath, runsLogDirectory, settingsFilePath } from './profile.js'
import { buildSanitizedEnv, checkDestructiveCommand, validateWorkspaceCwd } from './sandbox.js'

const execFileAsync = promisify(execFile)

interface PendingApprovalRecord {
  approvalId: string
  prompt: ApprovalPrompt
  resolve: (decision: ApprovalDecision) => void
  timer: ReturnType<typeof setTimeout>
}

interface ActiveRunRecord {
  snapshot: DelegationRunSnapshot
  events: UaepEvent[]
  nextSeq: number
  abortController: AbortController
  allowAllThisRun: boolean
  pendingApprovals: Map<string, PendingApprovalRecord>
  eventDiffs: FileDiffEntry[]
  logStream?: WriteStream
  totalDeadlineMs: number
  totalTimer?: ReturnType<typeof setTimeout>
  warningTimer?: ReturnType<typeof setTimeout>
  idleTimer?: ReturnType<typeof setTimeout>
  messageChunks: string[]
  stepIndexByCallId: Map<string, number>
}

export interface LocalAgentManagerOptions {
  profileDir: string
  adapters: Map<LocalAgentId, LocalAgentAdapter>
  settings?: Partial<LocalAgentSettings>
  approvalTimeoutMs?: number
  /** Optional lifecycle hook invoked whenever a delegation run reaches a terminal state. */
  onRunFinished?: (result: DelegationRunResult) => void
}

class AsyncSemaphore {
  private running = 0
  private queue: (() => void)[] = []

  constructor(private limit: number) {}

  setLimit(limit: number): void {
    this.limit = Math.max(1, limit)
    this.drain()
  }

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      throw new Error('Aborted while waiting in concurrency queue')
    }
    if (this.running < this.limit) {
      this.running++
      return this.releaseFn()
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const idx = this.queue.indexOf(grant)
        if (idx !== -1) this.queue.splice(idx, 1)
        reject(new Error('Aborted while waiting in concurrency queue'))
      }
      const grant = () => {
        signal?.removeEventListener('abort', onAbort)
        this.running++
        resolve()
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.queue.push(grant)
    })
    return this.releaseFn()
  }

  private releaseFn(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      this.running = Math.max(0, this.running - 1)
      this.drain()
    }
  }

  private drain(): void {
    while (this.running < this.limit && this.queue.length > 0) {
      const next = this.queue.shift()!
      next()
    }
  }
}

export class LocalAgentManager {
  private readonly profileDir: string
  private readonly adapters: Map<LocalAgentId, LocalAgentAdapter>
  private settings: LocalAgentSettings
  private readonly approvalTimeoutMs: number
  private readonly onRunFinished?: (result: DelegationRunResult) => void
  private readonly semaphore: AsyncSemaphore
  private readonly workspaceWriteLocks = new Map<string, AsyncSemaphore>()
  private readonly runs = new Map<string, ActiveRunRecord>()
  private readonly historicalRuns = new Map<string, DelegationRunSnapshot>()
  /** Maps `${dshSessionId}::${agentId}` -> localSessionId for resume continuity. */
  private readonly sessionResumeMap = new Map<string, string>()

  constructor(options: LocalAgentManagerOptions) {
    this.profileDir = options.profileDir
    this.adapters = options.adapters
    this.approvalTimeoutMs = options.approvalTimeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS
    this.onRunFinished = options.onRunFinished
    this.settings = this.loadSettings(options.settings)
    this.semaphore = new AsyncSemaphore(this.settings.maxConcurrency)
    this.loadHistoricalRuns()
  }

  getSettings(): LocalAgentSettings {
    return {
      ...this.settings,
      customAgents: [...this.settings.customAgents],
      agentModels: { ...(this.settings.agentModels ?? {}) },
      agentModelPresets: Object.fromEntries(
        Object.entries(this.settings.agentModelPresets ?? {}).map(([k, v]) => [k, [...v]]),
      ),
    }
  }

  saveSettings(patch: Partial<LocalAgentSettings>): LocalAgentSettings {
    const nextAgentModels: Record<string, string> = {}
    const mergedModels = patch.agentModels !== undefined
      ? patch.agentModels
      : (this.settings.agentModels ?? {})
    for (const [k, v] of Object.entries(mergedModels)) {
      const clean = normalizeConfiguredModel(v)
      if (clean) nextAgentModels[k] = clean
    }

    const nextAgentModelPresets: Record<string, string[]> = {}
    const mergedPresets = patch.agentModelPresets !== undefined
      ? patch.agentModelPresets
      : (this.settings.agentModelPresets ?? {})
    for (const [k, list] of Object.entries(mergedPresets)) {
      if (!Array.isArray(list)) continue
      const dedup = Array.from(
        new Set(list.map(m => normalizeConfiguredModel(m)).filter((m): m is string => Boolean(m))),
      )
      if (dedup.length > 0) nextAgentModelPresets[k] = dedup
    }

    this.settings = {
      ...this.settings,
      ...patch,
      maxConcurrency: Math.max(1, Math.min(8, patch.maxConcurrency ?? this.settings.maxConcurrency)),
      totalTimeoutSeconds: Math.max(30, Math.min(1800, patch.totalTimeoutSeconds ?? this.settings.totalTimeoutSeconds)),
      idleTimeoutSeconds: Math.max(15, Math.min(900, patch.idleTimeoutSeconds ?? this.settings.idleTimeoutSeconds)),
      customAgents: patch.customAgents ?? this.settings.customAgents,
      agentModels: nextAgentModels,
      agentModelPresets: nextAgentModelPresets,
    }
    this.semaphore.setLimit(this.settings.maxConcurrency)
    try {
      const path = settingsFilePath(this.profileDir)
      mkdirSync(join(this.profileDir, 'agent-delegate'), { recursive: true })
      writeFileSync(path, JSON.stringify(this.settings, null, 2), 'utf8')
    } catch {
      // Non-fatal if profile directory is read-only in tests
    }
    return this.getSettings()
  }

  private loadSettings(overrides?: Partial<LocalAgentSettings>): LocalAgentSettings {
    let fromDisk: Partial<LocalAgentSettings> = {}
    try {
      const path = settingsFilePath(this.profileDir)
      if (existsSync(path)) {
        fromDisk = JSON.parse(readFileSync(path, 'utf8')) as Partial<LocalAgentSettings>
      }
    } catch {
      fromDisk = {}
    }
    return {
      ...DEFAULT_LOCAL_AGENT_SETTINGS,
      ...fromDisk,
      ...overrides,
      customAgents: overrides?.customAgents ?? fromDisk.customAgents ?? [],
      agentModels: overrides?.agentModels ?? fromDisk.agentModels ?? {},
      agentModelPresets: overrides?.agentModelPresets ?? fromDisk.agentModelPresets ?? {},
    }
  }

  registerAdapter(adapter: LocalAgentAdapter): void {
    this.adapters.set(adapter.id, adapter)
  }

  unregisterAdapter(agentId: LocalAgentId): boolean {
    return this.adapters.delete(agentId)
  }

  getAdapter(agentId: LocalAgentId): LocalAgentAdapter | undefined {
    return this.adapters.get(agentId)
  }

  listAdapters(): LocalAgentAdapter[] {
    return [...this.adapters.values()]
  }

  getResumeSessionId(dshSessionId: string, agentId: LocalAgentId): string | undefined {
    return this.sessionResumeMap.get(`${dshSessionId}::${agentId}`)
  }

  listRuns(sessionId?: string): DelegationRunSnapshot[] {
    const merged = new Map<string, DelegationRunSnapshot>()
    for (const [id, snap] of this.historicalRuns.entries()) {
      if (sessionId && snap.sessionId !== sessionId) continue
      merged.set(id, this.cloneSnapshot(snap))
    }
    for (const [id, rec] of this.runs.entries()) {
      if (sessionId && rec.snapshot.sessionId !== sessionId) continue
      merged.set(id, this.cloneSnapshot(rec.snapshot))
    }
    return [...merged.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  }

  getRun(runId: string): DelegationRunSnapshot | undefined {
    const rec = this.runs.get(runId)
    if (rec) return this.cloneSnapshot(rec.snapshot)
    const hist = this.historicalRuns.get(runId)
    return hist ? this.cloneSnapshot(hist) : undefined
  }

  compareRuns(runIds?: readonly string[], sessionId?: string): MultiAgentComparisonReport {
    let selected: DelegationRunSnapshot[]
    if (runIds && runIds.length > 0) {
      selected = runIds
        .map(id => this.getRun(id))
        .filter((r): r is DelegationRunSnapshot => r !== undefined)
    } else {
      selected = this.listRuns(sessionId)
    }
    return buildMultiAgentComparison(selected)
  }

  readRunRawLog(runId: string): string {
    const rec = this.runs.get(runId)
    const logPath = rec?.snapshot.logPath ?? runLogFilePath(this.profileDir, runId)
    try {
      if (existsSync(logPath)) {
        return readFileSync(logPath, 'utf8')
      }
    } catch {
      // Ignore read errors
    }
    return ''
  }

  pollEvents(runId: string, afterSeq = 0): PollEventsResult {
    const rec = this.runs.get(runId)
    if (!rec) {
      return { events: [], done: true, cursor: afterSeq }
    }
    const events = rec.events.filter(e => e.seq > afterSeq)
    const cursor = events.length > 0 ? events[events.length - 1].seq : afterSeq
    const done = isTerminalStatus(rec.snapshot.status)
    return {
      events,
      done,
      cursor,
      snapshot: this.cloneSnapshot(rec.snapshot),
    }
  }

  resolveApproval(runId: string, approvalId: string, decision: ApprovalDecision): { ok: boolean; error?: string } {
    const rec = this.runs.get(runId)
    if (!rec) return { ok: false, error: `Unknown runId: ${runId}` }
    const pending = rec.pendingApprovals.get(approvalId)
    if (!pending) return { ok: false, error: `Unknown or already resolved approvalId: ${approvalId}` }

    clearTimeout(pending.timer)
    rec.pendingApprovals.delete(approvalId)
    if (decision.decision === 'allow_all' && !pending.prompt.destructive) {
      rec.allowAllThisRun = true
    }
    rec.snapshot.pendingApproval = undefined
    if (rec.snapshot.status === 'awaiting_approval') {
      rec.snapshot.status = 'running'
    }
    this.emitEvent(rec, {
      type: 'approval.resolved',
      approvalId,
      decision: decision.decision,
      reason: decision.reason,
    })
    pending.resolve(decision)
    return { ok: true }
  }

  extendTimeout(runId: string, extraSeconds = TIMEOUT_EXTENSION_SECONDS): { ok: boolean; error?: string } {
    const rec = this.runs.get(runId)
    if (!rec || isTerminalStatus(rec.snapshot.status)) {
      return { ok: false, error: `Run ${runId} is not active` }
    }
    const remainingMs = Math.max(0, rec.totalDeadlineMs - Date.now()) + extraSeconds * 1000
    rec.snapshot.timeoutWarning = undefined
    this.armTotalWatchdog(rec, remainingMs)
    return { ok: true }
  }

  cancelRun(runId: string): { ok: boolean; status?: 'aborted'; error?: string } {
    const rec = this.runs.get(runId)
    if (!rec) return { ok: false, error: `Unknown runId: ${runId}` }
    if (isTerminalStatus(rec.snapshot.status)) {
      return { ok: true, status: 'aborted' }
    }
    this.abortRunRecord(rec, 'aborted', 'Run cancelled by user')
    return { ok: true, status: 'aborted' }
  }

  async mergeWorktree(runId: string): Promise<{ ok: boolean; error?: string }> {
    const rec = this.runs.get(runId)
    if (!rec || !rec.snapshot.worktreePath || !rec.snapshot.worktreeBranch) {
      return { ok: false, error: `Run ${runId} has no isolated git worktree` }
    }
    try {
      // Commit any uncommitted changes inside the worktree onto its branch, then merge into base cwd
      const wt = rec.snapshot.worktreePath
      const status = await execFileAsync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' })
      if (status.stdout.trim().length > 0) {
        await execFileAsync('git', ['add', '-A'], { cwd: wt })
        await execFileAsync('git', ['commit', '-m', `dsh-agent-delegate: ${runId}`], { cwd: wt })
      }
      await execFileAsync('git', ['merge', '--no-edit', rec.snapshot.worktreeBranch], { cwd: rec.snapshot.cwd })
      await this.cleanupWorktree(rec.snapshot.cwd, wt, rec.snapshot.worktreeBranch)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  disposeAll(): void {
    for (const rec of this.runs.values()) {
      if (!isTerminalStatus(rec.snapshot.status)) {
        this.abortRunRecord(rec, 'aborted', 'Plugin disposed')
      }
      this.clearRunTimers(rec)
      if (rec.logStream && !rec.logStream.writableEnded) {
        rec.logStream.end()
      }
      rec.logStream = undefined
    }
  }

  async execute(
    args: DelegateToolArgs,
    exec?: { sessionId?: string; cwd?: string; signal?: AbortSignal; runId?: string },
  ): Promise<DelegationRunResult> {
    const adapter = this.adapters.get(args.agent)
    if (!adapter) {
      throw new Error(`Local agent adapter not registered: ${args.agent}`)
    }

    const rawCwd = args.cwd ?? exec?.cwd ?? process.cwd()
    const cwd = validateWorkspaceCwd(rawCwd)
    const permissionMode: PermissionMode = args.permissionMode ?? this.settings.defaultPermissionMode
    const runId = exec?.runId ?? `run_${randomUUID().slice(0, 8)}`
    const startedMs = Date.now()
    const startedAt = new Date(startedMs).toISOString()
    const timeoutSec = Math.max(30, Math.min(1800, args.timeoutSeconds ?? this.settings.totalTimeoutSeconds))

    const logPath = runLogFilePath(this.profileDir, runId)
    let logStream: WriteStream | undefined
    try {
      mkdirSync(runsLogDirectory(this.profileDir), { recursive: true })
      logStream = createWriteStream(logPath, { flags: 'a', encoding: 'utf8' })
      logStream.on('error', () => {})
    } catch {
      logStream = undefined
    }

    const abortController = new AbortController()
    const rec: ActiveRunRecord = {
      snapshot: {
        runId,
        sessionId: exec?.sessionId,
        agent: args.agent,
        displayName: adapter.displayName,
        prompt: args.prompt,
        cwd,
        permissionMode,
        status: 'queued',
        startedAt,
        summary: '',
        metrics: { durationMs: 0, filesChanged: 0 },
        steps: [],
        diffs: [],
        logPath,
      },
      events: [],
      nextSeq: 1,
      abortController,
      allowAllThisRun: false,
      pendingApprovals: new Map(),
      eventDiffs: [],
      logStream,
      totalDeadlineMs: startedMs + timeoutSec * 1000,
      messageChunks: [],
      stepIndexByCallId: new Map(),
    }
    this.runs.set(runId, rec)
    this.writeLogLine(rec, {
      meta: {
        runId,
        sessionId: exec?.sessionId,
        agent: args.agent,
        displayName: adapter.displayName,
        prompt: args.prompt,
        cwd,
        permissionMode,
        startedAt,
      },
    })

    const onHostAbort = () => this.abortRunRecord(rec, 'aborted', 'Aborted by DSH host')
    if (exec?.signal) {
      if (exec.signal.aborted) {
        onHostAbort()
      } else {
        exec.signal.addEventListener('abort', onHostAbort, { once: true })
      }
    }

    let releaseGlobal: (() => void) | undefined
    let releaseWriteMutex: (() => void) | undefined
    let effectiveCwd = cwd
    let allocatedWorktree: { path: string; branch: string } | undefined

    try {
      releaseGlobal = await this.semaphore.acquire(abortController.signal)

      // Parallel write conflict protection: either Git Worktree isolation or per-workspace write mutex
      if (permissionMode !== 'readonly') {
        if (this.settings.enableWorktreeIsolation) {
          allocatedWorktree = await this.tryCreateWorktree(cwd, runId)
          if (allocatedWorktree) {
            effectiveCwd = allocatedWorktree.path
            rec.snapshot.worktreePath = allocatedWorktree.path
            rec.snapshot.worktreeBranch = allocatedWorktree.branch
          } else {
            releaseWriteMutex = await this.acquireWorkspaceWriteLock(cwd, abortController.signal)
          }
        } else {
          releaseWriteMutex = await this.acquireWorkspaceWriteLock(cwd, abortController.signal)
        }
      }

      if (abortController.signal.aborted) {
        return this.finalizeRun(rec, 'aborted', 'Run aborted before start', 'ABORTED', startedMs)
      }

      rec.snapshot.status = 'starting'
      const baseline = await captureWorkspaceBaseline(effectiveCwd)
      rec.snapshot.baseCommit = baseline.baseCommit

      const resumeSessionId =
        args.resumeSession !== false && exec?.sessionId
          ? this.sessionResumeMap.get(`${exec.sessionId}::${args.agent}`)
          : undefined

      const customCfg = args.agent.startsWith('custom:')
        ? this.settings.customAgents.find(c => {
            const fullId = c.id.startsWith('custom:') ? c.id : `custom:${c.id}`
            return fullId === args.agent
          })
        : undefined
      const env = buildSanitizedEnv(args.agent, process.env, [], customCfg?.envPrefixes ?? [])
      this.armTotalWatchdog(rec, timeoutSec * 1000)
      this.armIdleWatchdog(rec)
      rec.snapshot.status = 'running'

      const effectiveModel =
        normalizeConfiguredModel(args.model)
        ?? normalizeConfiguredModel(this.settings.agentModels?.[args.agent])
      if (effectiveModel) {
        rec.snapshot.model = effectiveModel
      }

      const outcome = await adapter.run({
        runId,
        prompt: args.prompt,
        cwd: effectiveCwd,
        permissionMode,
        resumeSessionId,
        model: effectiveModel,
        env,
        signal: abortController.signal,
        emit: payload => {
          this.armIdleWatchdog(rec)
          this.emitEvent(rec, payload)
        },
        onRawLine: (stream, line) => {
          this.armIdleWatchdog(rec)
          this.writeLogLine(rec, { stream, ts: new Date().toISOString(), line })
        },
        requestApproval: req => this.handleApprovalRequest(rec, permissionMode, req),
      })

      if (outcome.localSessionId) {
        rec.snapshot.localSessionId = outcome.localSessionId
      }
      if (outcome.model) {
        rec.snapshot.model = outcome.model
      }
      if (exec?.sessionId && rec.snapshot.localSessionId) {
        this.sessionResumeMap.set(`${exec.sessionId}::${args.agent}`, rec.snapshot.localSessionId)
      }

      const diffs = await captureWorkspaceDiffs(baseline, rec.eventDiffs)
      rec.snapshot.diffs = diffs

      const currentStatus = rec.snapshot.status as DelegationRunSnapshot['status']
      const finalStatus: TerminalRunStatus =
        currentStatus === 'timeout'
          ? 'timeout'
          : currentStatus === 'aborted' || abortController.signal.aborted
            ? 'aborted'
            : outcome.status

      const summary = outcome.summary.trim() || rec.messageChunks.join('').trim()
      return this.finalizeRun(
        rec,
        finalStatus,
        summary,
        outcome.errorCode,
        startedMs,
        outcome.error,
        outcome.metrics,
      )
    } catch (err) {
      const isAbort = abortController.signal.aborted || rec.snapshot.status === 'aborted'
      const isTimeout = rec.snapshot.status === 'timeout'
      const status: TerminalRunStatus = isTimeout ? 'timeout' : isAbort ? 'aborted' : 'failed'
      const message = err instanceof Error ? err.message : String(err)
      return this.finalizeRun(rec, status, rec.messageChunks.join('').trim(), undefined, startedMs, message)
    } finally {
      exec?.signal?.removeEventListener('abort', onHostAbort)
      this.clearRunTimers(rec)
      this.rejectAllPendingApprovals(rec, 'Run terminated')
      rec.logStream?.end()
      releaseWriteMutex?.()
      releaseGlobal?.()
    }
  }

  private async acquireWorkspaceWriteLock(cwd: string, signal: AbortSignal): Promise<() => void> {
    let lock = this.workspaceWriteLocks.get(cwd)
    if (!lock) {
      lock = new AsyncSemaphore(1)
      this.workspaceWriteLocks.set(cwd, lock)
    }
    return lock.acquire(signal)
  }

  private async tryCreateWorktree(cwd: string, runId: string): Promise<{ path: string; branch: string } | undefined> {
    try {
      const check = await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], { cwd, encoding: 'utf8' })
      if (check.stdout.trim() !== 'true') return undefined
      const wtDir = join(cwd, '.dsh-worktrees', runId)
      const branch = `dsh-wt/${runId}`
      mkdirSync(join(cwd, '.dsh-worktrees'), { recursive: true })
      await execFileAsync('git', ['worktree', 'add', '-b', branch, wtDir, 'HEAD'], { cwd })
      return { path: wtDir, branch }
    } catch {
      return undefined
    }
  }

  private async cleanupWorktree(cwd: string, wtPath: string, branch: string): Promise<void> {
    try {
      await execFileAsync('git', ['worktree', 'remove', '--force', wtPath], { cwd })
    } catch {
      rmSync(wtPath, { recursive: true, force: true })
    }
    try {
      await execFileAsync('git', ['branch', '-D', branch], { cwd })
    } catch {
      // Ignore if branch was already deleted
    }
  }

  private handleApprovalRequest(
    rec: ActiveRunRecord,
    permissionMode: PermissionMode,
    req: ApprovalPrompt,
  ): Promise<ApprovalDecision> {
    const destructiveCheck =
      req.action === 'run_command' ? checkDestructiveCommand(req.detail || req.summary) : { destructive: false }
    const isDestructive = Boolean(req.destructive || destructiveCheck.destructive)

    // In readonly mode, never allow writes or commands
    if (permissionMode === 'readonly') {
      return Promise.resolve({ decision: 'deny', reason: 'Read-only permission mode forbids write or shell actions.' })
    }

    // In auto mode, auto-allow non-destructive workspace actions; ALWAYS escalate destructive commands
    if ((permissionMode === 'auto' || rec.allowAllThisRun) && !isDestructive && req.action !== 'outside_cwd') {
      return Promise.resolve({ decision: 'allow' })
    }

    const approvalId = `apr_${randomUUID().slice(0, 8)}`
    const prompt: ApprovalPrompt = {
      ...req,
      destructive: isDestructive,
      summary: isDestructive && destructiveCheck.reason ? `${req.summary} (${destructiveCheck.reason})` : req.summary,
    }

    rec.snapshot.status = 'awaiting_approval'
    rec.snapshot.pendingApproval = {
      approvalId,
      action: prompt.action,
      summary: prompt.summary,
      detail: prompt.detail,
      destructive: isDestructive,
      requestedAt: new Date().toISOString(),
    }

    this.emitEvent(rec, {
      type: 'approval.request',
      approvalId,
      action: prompt.action,
      summary: prompt.summary,
      detail: prompt.detail,
      destructive: isDestructive,
    })

    // Pause idle watchdog while waiting for human approval
    if (rec.idleTimer) {
      clearTimeout(rec.idleTimer)
      rec.idleTimer = undefined
    }

    return new Promise<ApprovalDecision>(resolve => {
      const timer = setTimeout(() => {
        if (!rec.pendingApprovals.has(approvalId)) return
        this.resolveApproval(rec.snapshot.runId, approvalId, {
          decision: 'deny',
          reason: 'Approval timed out after 5 minutes',
        })
      }, this.approvalTimeoutMs)
      timer.unref?.()

      rec.pendingApprovals.set(approvalId, { approvalId, prompt, resolve, timer })
    })
  }

  private rejectAllPendingApprovals(rec: ActiveRunRecord, reason: string): void {
    for (const [approvalId, pending] of rec.pendingApprovals.entries()) {
      clearTimeout(pending.timer)
      rec.pendingApprovals.delete(approvalId)
      pending.resolve({ decision: 'deny', reason })
    }
    rec.snapshot.pendingApproval = undefined
  }

  private armTotalWatchdog(rec: ActiveRunRecord, durationMs: number): void {
    if (rec.totalTimer) clearTimeout(rec.totalTimer)
    if (rec.warningTimer) clearTimeout(rec.warningTimer)

    rec.totalDeadlineMs = Date.now() + durationMs
    const warnBeforeMs = PRE_TIMEOUT_WARNING_SECONDS * 1000
    if (durationMs > warnBeforeMs) {
      rec.warningTimer = setTimeout(() => {
        if (isTerminalStatus(rec.snapshot.status)) return
        rec.snapshot.timeoutWarning = {
          remainingSeconds: PRE_TIMEOUT_WARNING_SECONDS,
          warnedAt: new Date().toISOString(),
        }
      }, durationMs - warnBeforeMs)
      rec.warningTimer.unref?.()
    }

    rec.totalTimer = setTimeout(() => {
      if (isTerminalStatus(rec.snapshot.status)) return
      this.abortRunRecord(rec, 'timeout', `Run exceeded total timeout (${Math.round(durationMs / 1000)}s)`)
    }, durationMs)
    rec.totalTimer.unref?.()
  }

  private armIdleWatchdog(rec: ActiveRunRecord): void {
    if (rec.idleTimer) clearTimeout(rec.idleTimer)
    if (rec.snapshot.status === 'awaiting_approval' || isTerminalStatus(rec.snapshot.status)) return
    const idleMs = this.settings.idleTimeoutSeconds * 1000
    rec.idleTimer = setTimeout(() => {
      if (isTerminalStatus(rec.snapshot.status) || rec.snapshot.status === 'awaiting_approval') return
      this.abortRunRecord(rec, 'timeout', `Run exceeded idle silence timeout (${this.settings.idleTimeoutSeconds}s)`)
    }, idleMs)
    rec.idleTimer.unref?.()
  }

  private clearRunTimers(rec: ActiveRunRecord): void {
    if (rec.totalTimer) clearTimeout(rec.totalTimer)
    if (rec.warningTimer) clearTimeout(rec.warningTimer)
    if (rec.idleTimer) clearTimeout(rec.idleTimer)
    rec.totalTimer = undefined
    rec.warningTimer = undefined
    rec.idleTimer = undefined
  }

  private abortRunRecord(rec: ActiveRunRecord, status: 'aborted' | 'timeout', reason: string): void {
    rec.snapshot.status = status
    rec.snapshot.error = reason
    this.rejectAllPendingApprovals(rec, reason)
    if (!rec.abortController.signal.aborted) {
      rec.abortController.abort(new Error(reason))
    }
  }

  private emitEvent(rec: ActiveRunRecord, rawPayload: UaepEventPayload): void {
    const payload = sanitizeEventPayload(rawPayload)
    const event: UaepEvent = {
      ...payload,
      seq: rec.nextSeq++,
      ts: new Date().toISOString(),
    }
    rec.events.push(event)
    this.writeLogLine(rec, { event })
    this.applyEventToSnapshot(rec, event)
  }

  private applyEventToSnapshot(rec: ActiveRunRecord, event: UaepEvent): void {
    const snap = rec.snapshot
    switch (event.type) {
      case 'run.started':
        if (event.model) snap.model = event.model
        if (event.localSessionId) {
          snap.localSessionId = event.localSessionId
          if (snap.sessionId) {
            this.sessionResumeMap.set(`${snap.sessionId}::${snap.agent}`, event.localSessionId)
          }
        }
        if (event.bridgeTier) snap.bridgeTier = event.bridgeTier
        if (event.worktreePath) snap.worktreePath = event.worktreePath
        break

      case 'thinking':
        if (!event.ephemeral) {
          snap.steps.push({
            id: `think_${event.seq}`,
            kind: 'thinking',
            title: event.text,
            status: 'done',
          })
        }
        break

      case 'tool.start': {
        const idx = snap.steps.length
        snap.steps.push({
          id: event.callId,
          kind: event.kind,
          title: event.title,
          status: 'running',
          inputPreview: event.inputPreview,
        })
        rec.stepIndexByCallId.set(event.callId, idx)
        break
      }

      case 'tool.end': {
        const idx = rec.stepIndexByCallId.get(event.callId)
        if (idx !== undefined && snap.steps[idx]) {
          const step: DelegationRunStep = snap.steps[idx]
          step.status = event.ok ? 'done' : 'failed'
          step.durationMs = event.durationMs
          step.outputPreview = event.outputPreview
          step.exitCode = event.exitCode
        } else {
          snap.steps.push({
            id: event.callId,
            kind: 'other',
            title: event.callId,
            status: event.ok ? 'done' : 'failed',
            durationMs: event.durationMs,
            outputPreview: event.outputPreview,
            exitCode: event.exitCode,
          })
        }
        break
      }

      case 'file.diff':
        rec.eventDiffs.push({
          path: event.path,
          additions: event.additions,
          deletions: event.deletions,
          patch: event.patch ?? '',
        })
        break

      case 'approval.resolved':
        if (event.decision === 'deny') {
          snap.steps.push({
            id: `apr_${event.approvalId}`,
            kind: 'approval',
            title: event.reason ? `Denied: ${event.reason}` : 'Approval denied by user',
            status: 'denied',
          })
        }
        break

      case 'message.delta':
        rec.messageChunks.push(event.text)
        break

      case 'run.finished':
        snap.status = event.status
        snap.summary = event.summary
        snap.error = event.error
        snap.errorCode = event.errorCode
        snap.metrics = event.metrics
        snap.finishedAt = event.ts
        break
    }
  }

  private finalizeRun(
    rec: ActiveRunRecord,
    status: TerminalRunStatus,
    summary: string,
    errorCode: string | undefined,
    startedMs: number,
    error?: string,
    extraMetrics?: Partial<RunMetrics>,
  ): DelegationRunResult {
    const durationMs = Math.max(0, Date.now() - startedMs)
    const metrics: RunMetrics = {
      durationMs,
      inputTokens: extraMetrics?.inputTokens,
      outputTokens: extraMetrics?.outputTokens,
      costUsd: extraMetrics?.costUsd,
      filesChanged: rec.snapshot.diffs.length,
    }
    const alreadyFinished = rec.events.some(e => e.type === 'run.finished')
    if (!alreadyFinished) {
      this.emitEvent(rec, {
        type: 'run.finished',
        status,
        summary,
        error,
        errorCode,
        metrics,
      })
    } else {
      rec.snapshot.status = status
      rec.snapshot.summary = summary
      rec.snapshot.error = error
      rec.snapshot.errorCode = errorCode
      rec.snapshot.metrics = metrics
      rec.snapshot.finishedAt = rec.snapshot.finishedAt ?? new Date().toISOString()
    }
    const result = this.cloneSnapshot(rec.snapshot) as DelegationRunResult
    this.recordHistoricalRun(result)
    try {
      this.onRunFinished?.(result)
    } catch {
      // Non-fatal lifecycle callback error
    }
    return result
  }

  private loadHistoricalRuns(): void {
    // 1. Load structured run history index from `<profileDir>/agent-delegate/runs-history.json`
    try {
      const historyPath = runHistoryFilePath(this.profileDir)
      if (existsSync(historyPath)) {
        const parsed = JSON.parse(readFileSync(historyPath, 'utf8')) as unknown
        if (Array.isArray(parsed)) {
          for (const raw of parsed) {
            if (raw && typeof raw === 'object' && typeof (raw as DelegationRunSnapshot).runId === 'string') {
              const snap = raw as DelegationRunSnapshot
              this.historicalRuns.set(snap.runId, snap)
            }
          }
        }
      }
    } catch {
      // Ignore corrupt or unreadable history index
    }

    // 2. Backfill any legacy `.jsonl` run logs from `<profileDir>/local-agent-runs/`
    try {
      const dir = runsLogDirectory(this.profileDir)
      if (!existsSync(dir)) return
      const files = readdirSync(dir).filter(f => f.endsWith('.jsonl'))
      let added = false
      for (const file of files) {
        const runId = file.slice(0, -'.jsonl'.length)
        if (!runId || this.historicalRuns.has(runId)) continue
        const recovered = recoverSnapshotFromJsonl(join(dir, file), runId, this.adapters)
        if (recovered) {
          this.historicalRuns.set(runId, recovered)
          added = true
        }
      }
      if (added) {
        this.persistHistoricalRuns()
      }
    } catch {
      // Non-fatal if run log directory is absent or unreadable
    }
  }

  private recordHistoricalRun(snapshot: DelegationRunSnapshot): void {
    this.historicalRuns.set(snapshot.runId, this.cloneSnapshot(snapshot))
    this.persistHistoricalRuns()
  }

  private persistHistoricalRuns(): void {
    try {
      const sorted = [...this.historicalRuns.values()]
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .slice(0, 200)
        .map(snap => ({
          ...snap,
          // Keep persisted history compact while preserving summary, metrics, diffs metadata & logPath
          steps: snap.steps.slice(-30).map(s => ({
            ...s,
            inputPreview: s.inputPreview?.slice(0, 400),
            outputPreview: s.outputPreview?.slice(0, 400),
          })),
          diffs: snap.diffs.map(d => ({
            ...d,
            patch: d.patch.slice(0, 2000),
          })),
        }))
      const historyPath = runHistoryFilePath(this.profileDir)
      mkdirSync(join(this.profileDir, 'agent-delegate'), { recursive: true })
      writeFileSync(historyPath, JSON.stringify(sorted, null, 2), 'utf8')
    } catch {
      // Non-fatal if profile directory is read-only in tests
    }
  }

  private writeLogLine(rec: ActiveRunRecord, entry: unknown): void {
    const stream = rec.logStream
    if (!stream || stream.writableEnded || stream.destroyed) return
    try {
      stream.write(`${JSON.stringify(entry)}\n`)
    } catch {
      // Non-fatal disk write error
    }
  }

  private cloneSnapshot(snap: DelegationRunSnapshot): DelegationRunSnapshot {
    return {
      ...snap,
      metrics: { ...snap.metrics },
      steps: snap.steps.map(s => ({ ...s })),
      diffs: snap.diffs.map(d => ({ ...d })),
      pendingApproval: snap.pendingApproval ? { ...snap.pendingApproval } : undefined,
      timeoutWarning: snap.timeoutWarning ? { ...snap.timeoutWarning } : undefined,
    }
  }
}

function sanitizeEventPayload(payload: UaepEventPayload): UaepEventPayload {
  if (payload.type === 'tool.end' && payload.outputPreview !== undefined) {
    return {
      ...payload,
      outputPreview: truncateUtf8Bytes(payload.outputPreview, MAX_EVENT_PREVIEW_BYTES),
    }
  }
  if (payload.type === 'tool.start' && payload.inputPreview !== undefined) {
    return {
      ...payload,
      inputPreview: truncateUtf8Bytes(payload.inputPreview, MAX_EVENT_PREVIEW_BYTES),
    }
  }
  return payload
}

function isTerminalStatus(status: DelegationRunSnapshot['status']): status is TerminalRunStatus {
  return status === 'completed' || status === 'failed' || status === 'aborted' || status === 'timeout'
}

const KNOWN_AGENT_DISPLAY_NAMES: Record<string, string> = {
  workbuddy: 'WorkBuddy',
  claude: 'Claude Code',
  codex: 'Codex (ChatGPT)',
  cursor: 'Cursor Agent',
  antigravity: 'Antigravity',
  qwen: '千问 (Qwen Code)',
  doubao: '豆包 (Doubao CLI)',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  aider: 'Aider',
}

function inferAgentFromLogContent(
  rawText: string,
  adapters: Map<LocalAgentId, LocalAgentAdapter>,
): { agent: LocalAgentId; displayName: string } {
  let agent: LocalAgentId = 'custom:local'
  if (/www\.workbuddy\.cn|workbuddy|codebuddy/i.test(rawText)) {
    agent = 'workbuddy'
  } else if (/CURSOR_API_KEY|cursor-agent|agent login/i.test(rawText)) {
    agent = 'cursor'
  } else if (/antigravity|step_update|conversation_id.*agent_response|unexpected argument \\?"chat\\?"/i.test(rawText)) {
    agent = 'antigravity'
  } else if (/claude-sonnet|claude-opus|claude-haiku|ANTHROPIC_API_KEY/i.test(rawText)) {
    agent = 'claude'
  } else if (/gpt-5-codex|OPENAI_API_KEY|codex/i.test(rawText)) {
    agent = 'codex'
  } else if (/qwen3|qwen-code|DASHSCOPE_API_KEY/i.test(rawText)) {
    agent = 'qwen'
  } else if (/doubao|ARK_API_KEY/i.test(rawText)) {
    agent = 'doubao'
  } else if (/gemini-2\.5|GEMINI_API_KEY/i.test(rawText)) {
    agent = 'gemini'
  } else if (/opencode/i.test(rawText)) {
    agent = 'opencode'
  } else if (/aider/i.test(rawText)) {
    agent = 'aider'
  }
  const displayName = adapters.get(agent)?.displayName ?? KNOWN_AGENT_DISPLAY_NAMES[agent] ?? 'Local Agent'
  return { agent, displayName }
}

function compactPreviewText(raw?: string, maxLen = 80): string {
  const clean = (raw ?? '')
    .replace(/\*\*/g, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[*#>\-\s]+/, '')
    .trim()
  if (!clean) return ''
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean
}

function recoverSnapshotFromJsonl(
  logPath: string,
  runId: string,
  adapters: Map<LocalAgentId, LocalAgentAdapter>,
): DelegationRunSnapshot | undefined {
  try {
    const raw = readFileSync(logPath, 'utf8')
    if (!raw.trim()) return undefined
    const lines = raw.split(/\r?\n/).filter(Boolean)

    let meta: Partial<{
      sessionId: string
      agent: LocalAgentId
      displayName: string
      prompt: string
      cwd: string
      permissionMode: PermissionMode
      startedAt: string
    }> | undefined
    let firstTs: string | undefined
    let startedAt: string | undefined
    let finishedAt: string | undefined
    let status: DelegationRunSnapshot['status'] = 'completed'
    let summary = ''
    let error: string | undefined
    let errorCode: string | undefined
    let model: string | undefined
    let localSessionId: string | undefined
    let bridgeTier: DelegationRunSnapshot['bridgeTier']
    let metrics: RunMetrics = { durationMs: 0, filesChanged: 0 }
    let sawFinished = false

    for (const line of lines) {
      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(line) as Record<string, unknown>
      } catch {
        continue
      }
      if (typeof parsed.ts === 'string' && !firstTs) firstTs = parsed.ts
      if (parsed.meta && typeof parsed.meta === 'object') {
        meta = parsed.meta as typeof meta
        continue
      }
      const ev = parsed.event as Record<string, unknown> | undefined
      if (!ev || typeof ev !== 'object') continue
      if (typeof ev.ts === 'string' && !firstTs) firstTs = ev.ts
      if (ev.type === 'run.started') {
        if (typeof ev.ts === 'string') startedAt = ev.ts
        if (typeof ev.model === 'string') model = ev.model
        if (typeof ev.localSessionId === 'string') localSessionId = ev.localSessionId
        if (typeof ev.bridgeTier === 'string') bridgeTier = ev.bridgeTier as DelegationRunSnapshot['bridgeTier']
      } else if (ev.type === 'run.finished') {
        sawFinished = true
        if (typeof ev.ts === 'string') finishedAt = ev.ts
        if (typeof ev.status === 'string') status = ev.status as TerminalRunStatus
        if (typeof ev.summary === 'string') summary = ev.summary
        if (typeof ev.error === 'string') error = ev.error
        if (typeof ev.errorCode === 'string') errorCode = ev.errorCode
        if (ev.metrics && typeof ev.metrics === 'object') {
          const m = ev.metrics as Partial<RunMetrics>
          metrics = {
            durationMs: typeof m.durationMs === 'number' ? m.durationMs : 0,
            inputTokens: typeof m.inputTokens === 'number' ? m.inputTokens : undefined,
            outputTokens: typeof m.outputTokens === 'number' ? m.outputTokens : undefined,
            costUsd: typeof m.costUsd === 'number' ? m.costUsd : undefined,
            filesChanged: typeof m.filesChanged === 'number' ? m.filesChanged : 0,
          }
        }
      }
    }

    if (!sawFinished && !meta) return undefined

    const inferred = meta?.agent
      ? {
          agent: meta.agent,
          displayName: meta.displayName ?? adapters.get(meta.agent)?.displayName ?? KNOWN_AGENT_DISPLAY_NAMES[meta.agent] ?? meta.agent,
        }
      : inferAgentFromLogContent(raw.slice(0, 6000), adapters)

    let fallbackStartedAt = meta?.startedAt ?? startedAt ?? firstTs
    if (!fallbackStartedAt) {
      try {
        fallbackStartedAt = statSync(logPath).mtime.toISOString()
      } catch {
        fallbackStartedAt = new Date().toISOString()
      }
    }
    const promptText = meta?.prompt
      || compactPreviewText(summary, 72)
      || compactPreviewText(error, 72)
      || `历史委派任务 (${runId.slice(-8)})`

    return {
      runId,
      sessionId: meta?.sessionId,
      agent: inferred.agent,
      displayName: inferred.displayName,
      prompt: promptText,
      cwd: meta?.cwd ?? '.',
      permissionMode: meta?.permissionMode ?? 'approve',
      status,
      startedAt: fallbackStartedAt,
      finishedAt: finishedAt ?? fallbackStartedAt,
      summary,
      error,
      errorCode,
      model,
      localSessionId,
      bridgeTier,
      metrics,
      steps: [],
      diffs: [],
      logPath,
    }
  } catch {
    return undefined
  }
}
