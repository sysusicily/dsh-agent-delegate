import { useEffect, useRef, useState } from 'react';
import { LOCAL_AGENT_TOOL_NAME, } from '../shared/protocol.js';
/**
 * Inspect a conversation tool row and recognize `delegate_local_agent` invocations.
 * Returns `null` for non-delegation tools so other DSH rows stay untouched.
 */
export function toDelegationMirrorRow(row) {
    if (row.toolName !== LOCAL_AGENT_TOOL_NAME)
        return null;
    const meta = isDelegationResult(row.presentationMeta) ? row.presentationMeta : undefined;
    const args = row.args ?? {};
    const runId = meta?.runId ?? (typeof args.runId === 'string' ? args.runId : row.callId);
    if (!runId)
        return null;
    return {
        kind: 'delegation',
        runId,
        agent: meta?.agent ?? (typeof args.agent === 'string' ? args.agent : 'claude'),
        prompt: meta?.prompt ?? (typeof args.prompt === 'string' ? args.prompt : ''),
        cwd: meta?.cwd ?? (typeof args.cwd === 'string' ? args.cwd : ''),
        permissionMode: meta?.permissionMode
            ?? (args.permissionMode === 'readonly' || args.permissionMode === 'auto' ? args.permissionMode : 'approve'),
        staticResult: meta,
    };
}
export function isDelegationResult(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const obj = value;
    return (typeof obj.runId === 'string'
        && typeof obj.agent === 'string'
        && typeof obj.status === 'string'
        && Array.isArray(obj.steps)
        && Array.isArray(obj.diffs));
}
/**
 * Incrementally fold UAEP events onto a snapshot, merging `tool.start` and `tool.end`
 * in place by `callId`.
 */
export function applyUaepEvents(base, events) {
    if (events.length === 0)
        return base;
    const next = {
        ...base,
        steps: base.steps.map(s => ({ ...s })),
        diffs: base.diffs.map(d => ({ ...d })),
        metrics: { ...base.metrics },
    };
    for (const ev of events) {
        switch (ev.type) {
            case 'run.started':
                next.status = 'running';
                if (ev.model)
                    next.model = ev.model;
                if (ev.localSessionId)
                    next.localSessionId = ev.localSessionId;
                if (ev.bridgeTier)
                    next.bridgeTier = ev.bridgeTier;
                if (ev.worktreePath)
                    next.worktreePath = ev.worktreePath;
                break;
            case 'thinking':
                if (!ev.ephemeral) {
                    next.steps.push({ id: `think_${ev.seq}`, kind: 'thinking', title: ev.text, status: 'done' });
                }
                break;
            case 'tool.start':
                next.steps.push({
                    id: ev.callId,
                    kind: ev.kind,
                    title: ev.title,
                    status: 'running',
                    inputPreview: ev.inputPreview,
                });
                break;
            case 'tool.end': {
                const idx = next.steps.findIndex(s => s.id === ev.callId);
                if (idx !== -1) {
                    const step = next.steps[idx];
                    step.status = ev.ok ? 'done' : 'failed';
                    step.durationMs = ev.durationMs;
                    step.outputPreview = ev.outputPreview;
                    step.exitCode = ev.exitCode;
                }
                else {
                    next.steps.push({
                        id: ev.callId,
                        kind: 'other',
                        title: ev.callId,
                        status: ev.ok ? 'done' : 'failed',
                        durationMs: ev.durationMs,
                        outputPreview: ev.outputPreview,
                        exitCode: ev.exitCode,
                    });
                }
                break;
            }
            case 'file.diff':
                next.diffs.push({
                    path: ev.path,
                    additions: ev.additions,
                    deletions: ev.deletions,
                    patch: ev.patch ?? '',
                });
                next.metrics.filesChanged = next.diffs.length;
                break;
            case 'approval.request':
                next.status = 'awaiting_approval';
                next.pendingApproval = {
                    approvalId: ev.approvalId,
                    action: ev.action,
                    summary: ev.summary,
                    detail: ev.detail,
                    destructive: ev.destructive,
                    requestedAt: ev.ts,
                };
                break;
            case 'approval.resolved':
                next.pendingApproval = undefined;
                if (next.status === 'awaiting_approval')
                    next.status = 'running';
                if (ev.decision === 'deny') {
                    next.steps.push({
                        id: `apr_${ev.approvalId}`,
                        kind: 'approval',
                        title: ev.reason ? `Denied: ${ev.reason}` : 'Approval denied',
                        status: 'denied',
                    });
                }
                break;
            case 'message.delta':
                next.summary = `${next.summary}${ev.text}`;
                break;
            case 'run.finished':
                next.status = ev.status;
                next.summary = ev.summary || next.summary;
                next.error = ev.error;
                next.errorCode = ev.errorCode;
                next.metrics = ev.metrics;
                next.finishedAt = ev.ts;
                next.pendingApproval = undefined;
                break;
        }
    }
    return next;
}
function initialSnapshotFromRow(row) {
    if (row.staticResult)
        return row.staticResult;
    return {
        runId: row.runId,
        agent: row.agent,
        displayName: row.agent,
        prompt: row.prompt,
        cwd: row.cwd,
        permissionMode: row.permissionMode,
        status: 'starting',
        startedAt: new Date().toISOString(),
        summary: '',
        metrics: { durationMs: 0, filesChanged: 0 },
        steps: [],
        diffs: [],
    };
}
/**
 * Live Hydration hook:
 * - While `row.staticResult` is absent, polls `pollLocalAgentEvents(runId, cursor)` incrementally.
 * - As soon as `row.staticResult` arrives (or `done === true`), stops polling and renders
 *   deterministically from the snapshot / `presentationMeta` for 100% reload fidelity.
 */
export function useDelegationRun(api, row, pollIntervalMs = 200) {
    const [snapshot, setSnapshot] = useState(() => initialSnapshotFromRow(row));
    const cursorRef = useRef(0);
    useEffect(() => {
        if (row.staticResult) {
            setSnapshot(row.staticResult);
            return;
        }
        if (!api)
            return;
        let cancelled = false;
        let timer;
        const tick = async () => {
            try {
                const res = await api.pollLocalAgentEvents(row.runId, cursorRef.current);
                if (cancelled)
                    return;
                cursorRef.current = res.cursor;
                if (res.snapshot) {
                    setSnapshot(res.snapshot);
                }
                else if (res.events.length > 0) {
                    setSnapshot(prev => applyUaepEvents(prev, res.events));
                }
                if (!res.done && !cancelled) {
                    timer = setTimeout(tick, pollIntervalMs);
                }
            }
            catch {
                if (!cancelled) {
                    timer = setTimeout(tick, pollIntervalMs * 2);
                }
            }
        };
        void tick();
        return () => {
            cancelled = true;
            if (timer)
                clearTimeout(timer);
        };
    }, [api, row.runId, row.staticResult, pollIntervalMs]);
    return snapshot;
}
//# sourceMappingURL=mirror.js.map