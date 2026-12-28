import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DEFAULT_APPROVAL_TIMEOUT_MS, DEFAULT_LOCAL_AGENT_SETTINGS, MAX_EVENT_PREVIEW_BYTES, PRE_TIMEOUT_WARNING_SECONDS, TIMEOUT_EXTENSION_SECONDS, truncateUtf8Bytes, } from '../shared/protocol.js';
import { captureWorkspaceBaseline, captureWorkspaceDiffs } from './diff-capture.js';
import { runLogFilePath, runsLogDirectory, settingsFilePath } from './profile.js';
import { buildSanitizedEnv, checkDestructiveCommand, validateWorkspaceCwd } from './sandbox.js';
const execFileAsync = promisify(execFile);
class AsyncSemaphore {
    limit;
    running = 0;
    queue = [];
    constructor(limit) {
        this.limit = limit;
    }
    setLimit(limit) {
        this.limit = Math.max(1, limit);
        this.drain();
    }
    async acquire(signal) {
        if (signal?.aborted) {
            throw new Error('Aborted while waiting in concurrency queue');
        }
        if (this.running < this.limit) {
            this.running++;
            return this.releaseFn();
        }
        await new Promise((resolve, reject) => {
            const onAbort = () => {
                const idx = this.queue.indexOf(grant);
                if (idx !== -1)
                    this.queue.splice(idx, 1);
                reject(new Error('Aborted while waiting in concurrency queue'));
            };
            const grant = () => {
                signal?.removeEventListener('abort', onAbort);
                this.running++;
                resolve();
            };
            signal?.addEventListener('abort', onAbort, { once: true });
            this.queue.push(grant);
        });
        return this.releaseFn();
    }
    releaseFn() {
        let released = false;
        return () => {
            if (released)
                return;
            released = true;
            this.running = Math.max(0, this.running - 1);
            this.drain();
        };
    }
    drain() {
        while (this.running < this.limit && this.queue.length > 0) {
            const next = this.queue.shift();
            next();
        }
    }
}
export class LocalAgentManager {
    profileDir;
    adapters;
    settings;
    approvalTimeoutMs;
    semaphore;
    workspaceWriteLocks = new Map();
    runs = new Map();
    /** Maps `${dshSessionId}::${agentId}` -> localSessionId for resume continuity. */
    sessionResumeMap = new Map();
    constructor(options) {
        this.profileDir = options.profileDir;
        this.adapters = options.adapters;
        this.approvalTimeoutMs = options.approvalTimeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS;
        this.settings = this.loadSettings(options.settings);
        this.semaphore = new AsyncSemaphore(this.settings.maxConcurrency);
    }
    getSettings() {
        return { ...this.settings, customAgents: [...this.settings.customAgents] };
    }
    saveSettings(patch) {
        this.settings = {
            ...this.settings,
            ...patch,
            maxConcurrency: Math.max(1, Math.min(8, patch.maxConcurrency ?? this.settings.maxConcurrency)),
            totalTimeoutSeconds: Math.max(30, Math.min(1800, patch.totalTimeoutSeconds ?? this.settings.totalTimeoutSeconds)),
            idleTimeoutSeconds: Math.max(15, Math.min(900, patch.idleTimeoutSeconds ?? this.settings.idleTimeoutSeconds)),
            customAgents: patch.customAgents ?? this.settings.customAgents,
        };
        this.semaphore.setLimit(this.settings.maxConcurrency);
        try {
            const path = settingsFilePath(this.profileDir);
            mkdirSync(join(this.profileDir, 'agent-delegate'), { recursive: true });
            writeFileSync(path, JSON.stringify(this.settings, null, 2), 'utf8');
        }
        catch {
            // Non-fatal if profile directory is read-only in tests
        }
        return this.getSettings();
    }
    loadSettings(overrides) {
        let fromDisk = {};
        try {
            const path = settingsFilePath(this.profileDir);
            if (existsSync(path)) {
                fromDisk = JSON.parse(readFileSync(path, 'utf8'));
            }
        }
        catch {
            fromDisk = {};
        }
        return {
            ...DEFAULT_LOCAL_AGENT_SETTINGS,
            ...fromDisk,
            ...overrides,
            customAgents: overrides?.customAgents ?? fromDisk.customAgents ?? [],
        };
    }
    registerAdapter(adapter) {
        this.adapters.set(adapter.id, adapter);
    }
    getAdapter(agentId) {
        return this.adapters.get(agentId);
    }
    listAdapters() {
        return [...this.adapters.values()];
    }
    getResumeSessionId(dshSessionId, agentId) {
        return this.sessionResumeMap.get(`${dshSessionId}::${agentId}`);
    }
    listRuns(sessionId) {
        const out = [];
        for (const rec of this.runs.values()) {
            if (sessionId && rec.snapshot.sessionId !== sessionId)
                continue;
            out.push(this.cloneSnapshot(rec.snapshot));
        }
        return out.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    }
    getRun(runId) {
        const rec = this.runs.get(runId);
        return rec ? this.cloneSnapshot(rec.snapshot) : undefined;
    }
    readRunRawLog(runId) {
        const rec = this.runs.get(runId);
        const logPath = rec?.snapshot.logPath ?? runLogFilePath(this.profileDir, runId);
        try {
            if (existsSync(logPath)) {
                return readFileSync(logPath, 'utf8');
            }
        }
        catch {
            // Ignore read errors
        }
        return '';
    }
    pollEvents(runId, afterSeq = 0) {
        const rec = this.runs.get(runId);
        if (!rec) {
            return { events: [], done: true, cursor: afterSeq };
        }
        const events = rec.events.filter(e => e.seq > afterSeq);
        const cursor = events.length > 0 ? events[events.length - 1].seq : afterSeq;
        const done = isTerminalStatus(rec.snapshot.status);
        return {
            events,
            done,
            cursor,
            snapshot: this.cloneSnapshot(rec.snapshot),
        };
    }
    resolveApproval(runId, approvalId, decision) {
        const rec = this.runs.get(runId);
        if (!rec)
            return { ok: false, error: `Unknown runId: ${runId}` };
        const pending = rec.pendingApprovals.get(approvalId);
        if (!pending)
            return { ok: false, error: `Unknown or already resolved approvalId: ${approvalId}` };
        clearTimeout(pending.timer);
        rec.pendingApprovals.delete(approvalId);
        if (decision.decision === 'allow_all' && !pending.prompt.destructive) {
            rec.allowAllThisRun = true;
        }
        rec.snapshot.pendingApproval = undefined;
        if (rec.snapshot.status === 'awaiting_approval') {
            rec.snapshot.status = 'running';
        }
        this.emitEvent(rec, {
            type: 'approval.resolved',
            approvalId,
            decision: decision.decision,
            reason: decision.reason,
        });
        pending.resolve(decision);
        return { ok: true };
    }
    extendTimeout(runId, extraSeconds = TIMEOUT_EXTENSION_SECONDS) {
        const rec = this.runs.get(runId);
        if (!rec || isTerminalStatus(rec.snapshot.status)) {
            return { ok: false, error: `Run ${runId} is not active` };
        }
        const remainingMs = Math.max(0, rec.totalDeadlineMs - Date.now()) + extraSeconds * 1000;
        rec.snapshot.timeoutWarning = undefined;
        this.armTotalWatchdog(rec, remainingMs);
        return { ok: true };
    }
    cancelRun(runId) {
        const rec = this.runs.get(runId);
        if (!rec)
            return { ok: false, error: `Unknown runId: ${runId}` };
        if (isTerminalStatus(rec.snapshot.status)) {
            return { ok: true, status: 'aborted' };
        }
        this.abortRunRecord(rec, 'aborted', 'Run cancelled by user');
        return { ok: true, status: 'aborted' };
    }
    async mergeWorktree(runId) {
        const rec = this.runs.get(runId);
        if (!rec || !rec.snapshot.worktreePath || !rec.snapshot.worktreeBranch) {
            return { ok: false, error: `Run ${runId} has no isolated git worktree` };
        }
        try {
            // Commit any uncommitted changes inside the worktree onto its branch, then merge into base cwd
            const wt = rec.snapshot.worktreePath;
            const status = await execFileAsync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' });
            if (status.stdout.trim().length > 0) {
                await execFileAsync('git', ['add', '-A'], { cwd: wt });
                await execFileAsync('git', ['commit', '-m', `dsh-agent-delegate: ${runId}`], { cwd: wt });
            }
            await execFileAsync('git', ['merge', '--no-edit', rec.snapshot.worktreeBranch], { cwd: rec.snapshot.cwd });
            await this.cleanupWorktree(rec.snapshot.cwd, wt, rec.snapshot.worktreeBranch);
            return { ok: true };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
    }
    disposeAll() {
        for (const rec of this.runs.values()) {
            if (!isTerminalStatus(rec.snapshot.status)) {
                this.abortRunRecord(rec, 'aborted', 'Plugin disposed');
            }
            this.clearRunTimers(rec);
            if (rec.logStream && !rec.logStream.writableEnded) {
                rec.logStream.end();
            }
            rec.logStream = undefined;
        }
    }
    async execute(args, exec) {
        const adapter = this.adapters.get(args.agent);
        if (!adapter) {
            throw new Error(`Local agent adapter not registered: ${args.agent}`);
        }
        const rawCwd = args.cwd ?? exec?.cwd ?? process.cwd();
        const cwd = validateWorkspaceCwd(rawCwd);
        const permissionMode = args.permissionMode ?? this.settings.defaultPermissionMode;
        const runId = exec?.runId ?? `run_${randomUUID().slice(0, 8)}`;
        const startedMs = Date.now();
        const startedAt = new Date(startedMs).toISOString();
        const timeoutSec = Math.max(30, Math.min(1800, args.timeoutSeconds ?? this.settings.totalTimeoutSeconds));
        const logPath = runLogFilePath(this.profileDir, runId);
        let logStream;
        try {
            mkdirSync(runsLogDirectory(this.profileDir), { recursive: true });
            logStream = createWriteStream(logPath, { flags: 'a', encoding: 'utf8' });
            logStream.on('error', () => { });
        }
        catch {
            logStream = undefined;
        }
        const abortController = new AbortController();
        const rec = {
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
        };
        this.runs.set(runId, rec);
        const onHostAbort = () => this.abortRunRecord(rec, 'aborted', 'Aborted by DSH host');
        if (exec?.signal) {
            if (exec.signal.aborted) {
                onHostAbort();
            }
            else {
                exec.signal.addEventListener('abort', onHostAbort, { once: true });
            }
        }
        let releaseGlobal;
        let releaseWriteMutex;
        let effectiveCwd = cwd;
        let allocatedWorktree;
        try {
            releaseGlobal = await this.semaphore.acquire(abortController.signal);
            // Parallel write conflict protection: either Git Worktree isolation or per-workspace write mutex
            if (permissionMode !== 'readonly') {
                if (this.settings.enableWorktreeIsolation) {
                    allocatedWorktree = await this.tryCreateWorktree(cwd, runId);
                    if (allocatedWorktree) {
                        effectiveCwd = allocatedWorktree.path;
                        rec.snapshot.worktreePath = allocatedWorktree.path;
                        rec.snapshot.worktreeBranch = allocatedWorktree.branch;
                    }
                    else {
                        releaseWriteMutex = await this.acquireWorkspaceWriteLock(cwd, abortController.signal);
                    }
                }
                else {
                    releaseWriteMutex = await this.acquireWorkspaceWriteLock(cwd, abortController.signal);
                }
            }
            if (abortController.signal.aborted) {
                return this.finalizeRun(rec, 'aborted', 'Run aborted before start', 'ABORTED', startedMs);
            }
            rec.snapshot.status = 'starting';
            const baseline = await captureWorkspaceBaseline(effectiveCwd);
            rec.snapshot.baseCommit = baseline.baseCommit;
            const resumeSessionId = args.resumeSession !== false && exec?.sessionId
                ? this.sessionResumeMap.get(`${exec.sessionId}::${args.agent}`)
                : undefined;
            const env = buildSanitizedEnv(args.agent);
            this.armTotalWatchdog(rec, timeoutSec * 1000);
            this.armIdleWatchdog(rec);
            rec.snapshot.status = 'running';
            const outcome = await adapter.run({
                runId,
                prompt: args.prompt,
                cwd: effectiveCwd,
                permissionMode,
                resumeSessionId,
                model: args.model,
                env,
                signal: abortController.signal,
                emit: payload => {
                    this.armIdleWatchdog(rec);
                    this.emitEvent(rec, payload);
                },
                onRawLine: (stream, line) => {
                    this.armIdleWatchdog(rec);
                    this.writeLogLine(rec, { stream, ts: new Date().toISOString(), line });
                },
                requestApproval: req => this.handleApprovalRequest(rec, permissionMode, req),
            });
            if (outcome.localSessionId) {
                rec.snapshot.localSessionId = outcome.localSessionId;
            }
            if (outcome.model) {
                rec.snapshot.model = outcome.model;
            }
            if (exec?.sessionId && rec.snapshot.localSessionId) {
                this.sessionResumeMap.set(`${exec.sessionId}::${args.agent}`, rec.snapshot.localSessionId);
            }
            const diffs = await captureWorkspaceDiffs(baseline, rec.eventDiffs);
            rec.snapshot.diffs = diffs;
            const currentStatus = rec.snapshot.status;
            const finalStatus = currentStatus === 'timeout'
                ? 'timeout'
                : currentStatus === 'aborted' || abortController.signal.aborted
                    ? 'aborted'
                    : outcome.status;
            const summary = outcome.summary.trim() || rec.messageChunks.join('').trim();
            return this.finalizeRun(rec, finalStatus, summary, outcome.errorCode, startedMs, outcome.error, outcome.metrics);
        }
        catch (err) {
            const isAbort = abortController.signal.aborted || rec.snapshot.status === 'aborted';
            const isTimeout = rec.snapshot.status === 'timeout';
            const status = isTimeout ? 'timeout' : isAbort ? 'aborted' : 'failed';
            const message = err instanceof Error ? err.message : String(err);
            return this.finalizeRun(rec, status, rec.messageChunks.join('').trim(), undefined, startedMs, message);
        }
        finally {
            exec?.signal?.removeEventListener('abort', onHostAbort);
            this.clearRunTimers(rec);
            this.rejectAllPendingApprovals(rec, 'Run terminated');
            rec.logStream?.end();
            releaseWriteMutex?.();
            releaseGlobal?.();
        }
    }
    async acquireWorkspaceWriteLock(cwd, signal) {
        let lock = this.workspaceWriteLocks.get(cwd);
        if (!lock) {
            lock = new AsyncSemaphore(1);
            this.workspaceWriteLocks.set(cwd, lock);
        }
        return lock.acquire(signal);
    }
    async tryCreateWorktree(cwd, runId) {
        try {
            const check = await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], { cwd, encoding: 'utf8' });
            if (check.stdout.trim() !== 'true')
                return undefined;
            const wtDir = join(cwd, '.dsh-worktrees', runId);
            const branch = `dsh-wt/${runId}`;
            mkdirSync(join(cwd, '.dsh-worktrees'), { recursive: true });
            await execFileAsync('git', ['worktree', 'add', '-b', branch, wtDir, 'HEAD'], { cwd });
            return { path: wtDir, branch };
        }
        catch {
            return undefined;
        }
    }
    async cleanupWorktree(cwd, wtPath, branch) {
        try {
            await execFileAsync('git', ['worktree', 'remove', '--force', wtPath], { cwd });
        }
        catch {
            rmSync(wtPath, { recursive: true, force: true });
        }
        try {
            await execFileAsync('git', ['branch', '-D', branch], { cwd });
        }
        catch {
            // Ignore if branch was already deleted
        }
    }
    handleApprovalRequest(rec, permissionMode, req) {
        const destructiveCheck = req.action === 'run_command' ? checkDestructiveCommand(req.detail || req.summary) : { destructive: false };
        const isDestructive = Boolean(req.destructive || destructiveCheck.destructive);
        // In readonly mode, never allow writes or commands
        if (permissionMode === 'readonly') {
            return Promise.resolve({ decision: 'deny', reason: 'Read-only permission mode forbids write or shell actions.' });
        }
        // In auto mode, auto-allow non-destructive workspace actions; ALWAYS escalate destructive commands
        if ((permissionMode === 'auto' || rec.allowAllThisRun) && !isDestructive && req.action !== 'outside_cwd') {
            return Promise.resolve({ decision: 'allow' });
        }
        const approvalId = `apr_${randomUUID().slice(0, 8)}`;
        const prompt = {
            ...req,
            destructive: isDestructive,
            summary: isDestructive && destructiveCheck.reason ? `${req.summary} (${destructiveCheck.reason})` : req.summary,
        };
        rec.snapshot.status = 'awaiting_approval';
        rec.snapshot.pendingApproval = {
            approvalId,
            action: prompt.action,
            summary: prompt.summary,
            detail: prompt.detail,
            destructive: isDestructive,
            requestedAt: new Date().toISOString(),
        };
        this.emitEvent(rec, {
            type: 'approval.request',
            approvalId,
            action: prompt.action,
            summary: prompt.summary,
            detail: prompt.detail,
            destructive: isDestructive,
        });
        // Pause idle watchdog while waiting for human approval
        if (rec.idleTimer) {
            clearTimeout(rec.idleTimer);
            rec.idleTimer = undefined;
        }
        return new Promise(resolve => {
            const timer = setTimeout(() => {
                if (!rec.pendingApprovals.has(approvalId))
                    return;
                this.resolveApproval(rec.snapshot.runId, approvalId, {
                    decision: 'deny',
                    reason: 'Approval timed out after 5 minutes',
                });
            }, this.approvalTimeoutMs);
            timer.unref?.();
            rec.pendingApprovals.set(approvalId, { approvalId, prompt, resolve, timer });
        });
    }
    rejectAllPendingApprovals(rec, reason) {
        for (const [approvalId, pending] of rec.pendingApprovals.entries()) {
            clearTimeout(pending.timer);
            rec.pendingApprovals.delete(approvalId);
            pending.resolve({ decision: 'deny', reason });
        }
        rec.snapshot.pendingApproval = undefined;
    }
    armTotalWatchdog(rec, durationMs) {
        if (rec.totalTimer)
            clearTimeout(rec.totalTimer);
        if (rec.warningTimer)
            clearTimeout(rec.warningTimer);
        rec.totalDeadlineMs = Date.now() + durationMs;
        const warnBeforeMs = PRE_TIMEOUT_WARNING_SECONDS * 1000;
        if (durationMs > warnBeforeMs) {
            rec.warningTimer = setTimeout(() => {
                if (isTerminalStatus(rec.snapshot.status))
                    return;
                rec.snapshot.timeoutWarning = {
                    remainingSeconds: PRE_TIMEOUT_WARNING_SECONDS,
                    warnedAt: new Date().toISOString(),
                };
            }, durationMs - warnBeforeMs);
            rec.warningTimer.unref?.();
        }
        rec.totalTimer = setTimeout(() => {
            if (isTerminalStatus(rec.snapshot.status))
                return;
            this.abortRunRecord(rec, 'timeout', `Run exceeded total timeout (${Math.round(durationMs / 1000)}s)`);
        }, durationMs);
        rec.totalTimer.unref?.();
    }
    armIdleWatchdog(rec) {
        if (rec.idleTimer)
            clearTimeout(rec.idleTimer);
        if (rec.snapshot.status === 'awaiting_approval' || isTerminalStatus(rec.snapshot.status))
            return;
        const idleMs = this.settings.idleTimeoutSeconds * 1000;
        rec.idleTimer = setTimeout(() => {
            if (isTerminalStatus(rec.snapshot.status) || rec.snapshot.status === 'awaiting_approval')
                return;
            this.abortRunRecord(rec, 'timeout', `Run exceeded idle silence timeout (${this.settings.idleTimeoutSeconds}s)`);
        }, idleMs);
        rec.idleTimer.unref?.();
    }
    clearRunTimers(rec) {
        if (rec.totalTimer)
            clearTimeout(rec.totalTimer);
        if (rec.warningTimer)
            clearTimeout(rec.warningTimer);
        if (rec.idleTimer)
            clearTimeout(rec.idleTimer);
        rec.totalTimer = undefined;
        rec.warningTimer = undefined;
        rec.idleTimer = undefined;
    }
    abortRunRecord(rec, status, reason) {
        rec.snapshot.status = status;
        rec.snapshot.error = reason;
        this.rejectAllPendingApprovals(rec, reason);
        if (!rec.abortController.signal.aborted) {
            rec.abortController.abort(new Error(reason));
        }
    }
    emitEvent(rec, rawPayload) {
        const payload = sanitizeEventPayload(rawPayload);
        const event = {
            ...payload,
            seq: rec.nextSeq++,
            ts: new Date().toISOString(),
        };
        rec.events.push(event);
        this.writeLogLine(rec, { event });
        this.applyEventToSnapshot(rec, event);
    }
    applyEventToSnapshot(rec, event) {
        const snap = rec.snapshot;
        switch (event.type) {
            case 'run.started':
                if (event.model)
                    snap.model = event.model;
                if (event.localSessionId) {
                    snap.localSessionId = event.localSessionId;
                    if (snap.sessionId) {
                        this.sessionResumeMap.set(`${snap.sessionId}::${snap.agent}`, event.localSessionId);
                    }
                }
                if (event.bridgeTier)
                    snap.bridgeTier = event.bridgeTier;
                if (event.worktreePath)
                    snap.worktreePath = event.worktreePath;
                break;
            case 'thinking':
                if (!event.ephemeral) {
                    snap.steps.push({
                        id: `think_${event.seq}`,
                        kind: 'thinking',
                        title: event.text,
                        status: 'done',
                    });
                }
                break;
            case 'tool.start': {
                const idx = snap.steps.length;
                snap.steps.push({
                    id: event.callId,
                    kind: event.kind,
                    title: event.title,
                    status: 'running',
                    inputPreview: event.inputPreview,
                });
                rec.stepIndexByCallId.set(event.callId, idx);
                break;
            }
            case 'tool.end': {
                const idx = rec.stepIndexByCallId.get(event.callId);
                if (idx !== undefined && snap.steps[idx]) {
                    const step = snap.steps[idx];
                    step.status = event.ok ? 'done' : 'failed';
                    step.durationMs = event.durationMs;
                    step.outputPreview = event.outputPreview;
                    step.exitCode = event.exitCode;
                }
                else {
                    snap.steps.push({
                        id: event.callId,
                        kind: 'other',
                        title: event.callId,
                        status: event.ok ? 'done' : 'failed',
                        durationMs: event.durationMs,
                        outputPreview: event.outputPreview,
                        exitCode: event.exitCode,
                    });
                }
                break;
            }
            case 'file.diff':
                rec.eventDiffs.push({
                    path: event.path,
                    additions: event.additions,
                    deletions: event.deletions,
                    patch: event.patch ?? '',
                });
                break;
            case 'approval.resolved':
                if (event.decision === 'deny') {
                    snap.steps.push({
                        id: `apr_${event.approvalId}`,
                        kind: 'approval',
                        title: event.reason ? `Denied: ${event.reason}` : 'Approval denied by user',
                        status: 'denied',
                    });
                }
                break;
            case 'message.delta':
                rec.messageChunks.push(event.text);
                break;
            case 'run.finished':
                snap.status = event.status;
                snap.summary = event.summary;
                snap.error = event.error;
                snap.errorCode = event.errorCode;
                snap.metrics = event.metrics;
                snap.finishedAt = event.ts;
                break;
        }
    }
    finalizeRun(rec, status, summary, errorCode, startedMs, error, extraMetrics) {
        const durationMs = Math.max(0, Date.now() - startedMs);
        const metrics = {
            durationMs,
            inputTokens: extraMetrics?.inputTokens,
            outputTokens: extraMetrics?.outputTokens,
            costUsd: extraMetrics?.costUsd,
            filesChanged: rec.snapshot.diffs.length,
        };
        const alreadyFinished = rec.events.some(e => e.type === 'run.finished');
        if (!alreadyFinished) {
            this.emitEvent(rec, {
                type: 'run.finished',
                status,
                summary,
                error,
                errorCode,
                metrics,
            });
        }
        else {
            rec.snapshot.status = status;
            rec.snapshot.summary = summary;
            rec.snapshot.error = error;
            rec.snapshot.errorCode = errorCode;
            rec.snapshot.metrics = metrics;
            rec.snapshot.finishedAt = rec.snapshot.finishedAt ?? new Date().toISOString();
        }
        return this.cloneSnapshot(rec.snapshot);
    }
    writeLogLine(rec, entry) {
        const stream = rec.logStream;
        if (!stream || stream.writableEnded || stream.destroyed)
            return;
        try {
            stream.write(`${JSON.stringify(entry)}\n`);
        }
        catch {
            // Non-fatal disk write error
        }
    }
    cloneSnapshot(snap) {
        return {
            ...snap,
            metrics: { ...snap.metrics },
            steps: snap.steps.map(s => ({ ...s })),
            diffs: snap.diffs.map(d => ({ ...d })),
            pendingApproval: snap.pendingApproval ? { ...snap.pendingApproval } : undefined,
            timeoutWarning: snap.timeoutWarning ? { ...snap.timeoutWarning } : undefined,
        };
    }
}
function sanitizeEventPayload(payload) {
    if (payload.type === 'tool.end' && payload.outputPreview !== undefined) {
        return {
            ...payload,
            outputPreview: truncateUtf8Bytes(payload.outputPreview, MAX_EVENT_PREVIEW_BYTES),
        };
    }
    if (payload.type === 'tool.start' && payload.inputPreview !== undefined) {
        return {
            ...payload,
            inputPreview: truncateUtf8Bytes(payload.inputPreview, MAX_EVENT_PREVIEW_BYTES),
        };
    }
    return payload;
}
function isTerminalStatus(status) {
    return status === 'completed' || status === 'failed' || status === 'aborted' || status === 'timeout';
}
//# sourceMappingURL=manager.js.map