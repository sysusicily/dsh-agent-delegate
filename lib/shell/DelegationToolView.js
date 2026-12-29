import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * Custom DSH `tool.call.toolview` renderer for `delegate_local_agent`.
 * Replaces the generic tool row with an unmistakable, branded third-party delegation card
 * showing which external agent is executing (e.g. "正在委托 WorkBuddy 执行任务…"), live
 * UAEP steps/approvals, elapsed time, Stop control, and Diff Drawer inspection.
 */
import { useEffect, useMemo, useState } from 'react';
import { getAgentBrandToken, LOCAL_AGENT_TOOL_NAME, } from '../shared/protocol.js';
import { getAgentDisplayName } from './AgentMentionChip.js';
import { DelegationRunCard } from './DelegationRunCard.js';
import { DiffDrawer } from './DiffDrawer.js';
import { defaultTranslator } from './i18n.js';
import { isDelegationResult, toDelegationMirrorRow, useDelegationRun } from './mirror.js';
function parseArgsRaw(argsRaw) {
    if (!argsRaw || typeof argsRaw !== 'string')
        return {};
    try {
        const parsed = JSON.parse(argsRaw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed;
        }
    }
    catch {
        // Partial streaming JSON during `preparing` phase — best-effort extract `agent` & `model`
        const partial = {};
        const agentMatch = argsRaw.match(/"agent"\s*:\s*"([^"]+)"/);
        if (agentMatch)
            partial.agent = agentMatch[1];
        const modelMatch = argsRaw.match(/"model"\s*:\s*"([^"]+)"/);
        if (modelMatch)
            partial.model = modelMatch[1];
        const promptMatch = argsRaw.match(/"prompt"\s*:\s*"([^"]*)/);
        if (promptMatch)
            partial.prompt = promptMatch[1];
        return partial;
    }
    return {};
}
function extractResultText(block) {
    if (!Array.isArray(block.content))
        return undefined;
    const texts = block.content
        .filter((c) => c?.type === 'text' && typeof c.text === 'string')
        .map(c => c.text);
    return texts.length > 0 ? texts.join('\n') : undefined;
}
export function DelegationToolView(props) {
    const t = props.t ?? defaultTranslator;
    const { phase, callId, block, api } = props;
    const argsRaw = block.call?.argsRaw ?? block.argsRaw;
    const args = useMemo(() => {
        const parsed = parseArgsRaw(argsRaw);
        // DSH's PreparingToolCall / StartedToolCall / ToolResultNode expose streaming `block.args.text(key)`
        if (block.args && typeof block.args.text === 'function') {
            for (const key of ['agent', 'model', 'prompt', 'cwd', 'permissionMode']) {
                if (parsed[key] === undefined) {
                    const val = block.args.text(key);
                    if (typeof val === 'string' && val.length > 0)
                        parsed[key] = val;
                }
            }
        }
        return parsed;
    }, [argsRaw, block.args]);
    const agentId = (typeof args.agent === 'string' && args.agent.trim() ? args.agent.trim() : 'workbuddy');
    const displayName = getAgentDisplayName(agentId);
    const modelName = typeof args.model === 'string' && args.model.trim() ? args.model.trim() : undefined;
    const tok = getAgentBrandToken(agentId);
    const settledMeta = useMemo(() => {
        if (phase !== 'result')
            return undefined;
        const rawMeta = block.meta ?? block.presentationMeta;
        if (isDelegationResult(rawMeta))
            return rawMeta;
        const text = extractResultText(block);
        const fallbackStatus = block.isError ? 'failed' : 'completed';
        return {
            runId: callId,
            agent: agentId,
            displayName,
            prompt: typeof args.prompt === 'string' ? args.prompt : '',
            cwd: typeof args.cwd === 'string' ? args.cwd : '',
            permissionMode: (args.permissionMode === 'readonly' || args.permissionMode === 'auto' ? args.permissionMode : 'approve'),
            status: fallbackStatus,
            summary: text ?? '',
            error: block.isError ? (block.error?.reason ?? block.error?.message ?? text ?? 'Delegation failed') : undefined,
            metrics: { durationMs: 0, filesChanged: 0 },
            diffs: [],
            steps: [],
            startedAt: new Date().toISOString(),
        };
    }, [phase, block, callId, agentId, displayName, args]);
    const mirrorRow = useMemo(() => {
        return (toDelegationMirrorRow({
            callId,
            toolName: LOCAL_AGENT_TOOL_NAME,
            args: { ...args, agent: agentId },
            presentationMeta: settledMeta,
        }) ?? {
            kind: 'delegation',
            runId: callId,
            agent: agentId,
            prompt: typeof args.prompt === 'string' ? args.prompt : '',
            cwd: typeof args.cwd === 'string' ? args.cwd : '',
            permissionMode: 'approve',
            staticResult: settledMeta,
        });
    }, [callId, args, agentId, settledMeta]);
    const liveSnapshot = useDelegationRun(phase === 'preparing' ? undefined : api, mirrorRow);
    const [drawerSnapshot, setDrawerSnapshot] = useState(null);
    const [drawerFocusFile, setDrawerFocusFile] = useState(undefined);
    const [elapsedSec, setElapsedSec] = useState(0);
    const isRunning = phase === 'preparing' || phase === 'start'
        || liveSnapshot?.status === 'queued'
        || liveSnapshot?.status === 'starting'
        || liveSnapshot?.status === 'running'
        || liveSnapshot?.status === 'awaiting_approval';
    useEffect(() => {
        if (!isRunning)
            return;
        const started = Date.now();
        const timer = setInterval(() => {
            setElapsedSec(Math.max(0, Math.floor((Date.now() - started) / 1000)));
        }, 1000);
        return () => clearInterval(timer);
    }, [isRunning]);
    // Preparing phase (streaming args before tool execution begins)
    if (phase === 'preparing' || !liveSnapshot) {
        return (_jsx("div", { "data-testid": `delegation-tool-view-${agentId}`, "data-phase": phase, style: {
                margin: '6px 0',
                padding: '10px 14px',
                borderRadius: 12,
                border: '1px solid #c4b5fd',
                background: 'linear-gradient(135deg, #faf5ff 0%, #f5f3ff 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                boxShadow: '0 2px 8px rgba(109, 40, 217, 0.08)',
            }, children: _jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }, children: [_jsx("span", { "aria-hidden": "true", style: {
                            width: 26,
                            height: 26,
                            borderRadius: 8,
                            background: tok.soft,
                            color: tok.accent,
                            border: `1px solid ${tok.line}`,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 13,
                            fontWeight: 700,
                            flexShrink: 0,
                        }, children: tok.mark }), _jsxs("div", { style: { minWidth: 0 }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 650, color: '#4c1d95' }, children: [_jsx("span", { "aria-hidden": "true", style: {
                                            width: 8,
                                            height: 8,
                                            borderRadius: '50%',
                                            background: '#7c3aed',
                                            boxShadow: '0 0 0 3px rgba(124, 58, 237, 0.2)',
                                            flexShrink: 0,
                                        } }), _jsx("span", { children: phase === 'preparing'
                                            ? `正在准备委托 ${displayName} 执行…`
                                            : `正在委托 ${displayName} 执行任务…` }), modelName && (_jsx("code", { style: {
                                            fontSize: 11,
                                            fontWeight: 500,
                                            padding: '1px 6px',
                                            borderRadius: 6,
                                            background: '#ede9fe',
                                            color: '#5b21b6',
                                        }, children: modelName }))] }), _jsxs("div", { style: { fontSize: 11.5, color: '#6b21a8', opacity: 0.85, marginTop: 2 }, children: ["\u7B2C\u4E09\u65B9\u672C\u5730\u667A\u80FD\u4F53\u63A5\u7BA1\u4E2D \u00B7 \u5DF2\u7528 ", elapsedSec, "s"] })] })] }) }));
    }
    return (_jsxs("div", { "data-testid": `delegation-tool-view-${liveSnapshot.agent}`, "data-phase": phase, style: { margin: '6px 0' }, children: [_jsxs("div", { "data-testid": `delegation-active-banner-${liveSnapshot.agent}`, style: {
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '6px 12px',
                    borderRadius: '10px 10px 0 0',
                    background: isRunning
                        ? 'linear-gradient(90deg, #f3e8ff 0%, #ede9fe 100%)'
                        : liveSnapshot.status === 'completed'
                            ? '#f0fdfa'
                            : '#fef2f2',
                    border: `1px solid ${isRunning ? '#c4b5fd' : liveSnapshot.status === 'completed' ? '#99f6e4' : '#fecaca'}`,
                    borderBottom: 'none',
                    fontSize: 12,
                    fontWeight: 650,
                    color: isRunning ? '#5b21b6' : liveSnapshot.status === 'completed' ? '#0f766e' : '#b91c1c',
                }, children: [_jsxs("span", { style: { display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }, children: [_jsx("span", { "aria-hidden": "true", style: {
                                    width: 7,
                                    height: 7,
                                    borderRadius: '50%',
                                    background: isRunning ? '#7c3aed' : liveSnapshot.status === 'completed' ? '#10b981' : '#ef4444',
                                    flexShrink: 0,
                                } }), _jsx("span", { children: isRunning
                                    ? `正在委托 ${liveSnapshot.displayName || displayName} 执行任务…`
                                    : liveSnapshot.status === 'completed'
                                        ? `已由第三方智能体 ${liveSnapshot.displayName || displayName} 委托完成`
                                        : `第三方智能体 ${liveSnapshot.displayName || displayName} 执行未完成` }), (liveSnapshot.model ?? modelName) && (_jsx("code", { style: { fontSize: 10.5, fontWeight: 500, opacity: 0.85 }, children: liveSnapshot.model ?? modelName }))] }), isRunning && (_jsxs("span", { style: { fontSize: 11, fontFamily: 'ui-monospace, Menlo, monospace', flexShrink: 0 }, children: [elapsedSec, "s"] }))] }), _jsx(DelegationRunCard, { snapshot: liveSnapshot, t: t, onStop: (id) => void api.cancelLocalAgentRun(id), onExtendTimeout: (id) => void api.extendLocalAgentTimeout(id, 300), onResolveApproval: (id, approvalId, decision) => void api.resolveLocalAgentApproval(id, approvalId, decision), onOpenDiff: (snap, focus) => {
                    setDrawerSnapshot(snap);
                    setDrawerFocusFile(focus);
                }, onOpenLoginGuide: () => props.onOpenManage?.() }), drawerSnapshot && (_jsx(DiffDrawer, { snapshot: drawerSnapshot, initialFile: drawerFocusFile, onClose: () => {
                    setDrawerSnapshot(null);
                    setDrawerFocusFile(undefined);
                }, readRawLog: (id) => api.readLocalAgentRunLog(id), onMergeWorktree: (id) => api.mergeLocalAgentWorktree(id), t: t }))] }));
}
//# sourceMappingURL=DelegationToolView.js.map