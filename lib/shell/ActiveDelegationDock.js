import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * Session-scoped composer dock banner (`conversation.input.dock`).
 * Zero height when idle; prominently informs the user:
 *  1) While one or more delegated third-party agents are actively executing in parallel,
 *     with live elapsed time and Stop controls;
 *  2) While typing one or multiple `$agent` / `¥agent` mentions in the draft before sending.
 */
import { useEffect, useMemo, useState } from 'react';
import { getAgentBrandToken } from '../shared/protocol.js';
import { findAllDraftDelegatedAgents, getAgentDisplayName } from './AgentMentionChip.js';
import { defaultTranslator } from './i18n.js';
const ACTIVE_RUN_STATUSES = new Set(['queued', 'starting', 'running', 'awaiting_approval']);
/** Match DSH's official composer dock column (`GoalBar` / `QueueDock`) so the strip aligns cleanly above the input card. */
const dockColumnStyle = {
    boxSizing: 'border-box',
    width: 'calc(100% - 2 * var(--dsh-composer-side-clearance, 16px) - 4 * var(--dsh-composer-dock-inset, 8px))',
    maxWidth: 'calc(var(--dsh-composer-card-max-width, 720px) - 4 * var(--dsh-composer-dock-inset, 8px))',
    margin: '0 auto 6px',
};
export function ActiveDelegationDock(props) {
    const t = props.t ?? defaultTranslator;
    const { api, sessionId, session, input } = props;
    const [activeRuns, setActiveRuns] = useState([]);
    const [stoppingIds, setStoppingIds] = useState(() => new Set());
    const [nowMs, setNowMs] = useState(() => Date.now());
    const effectiveSessionId = sessionId ?? session?.sessionId;
    const sessionRunning = session?.running === true
        || session?.phase === 'running'
        || session?.phase === 'streaming'
        || session?.phase === 'busy';
    const hasActiveRuns = activeRuns.length > 0;
    useEffect(() => {
        if (!effectiveSessionId) {
            setActiveRuns([]);
            return;
        }
        if (!sessionRunning && !hasActiveRuns)
            return;
        let cancelled = false;
        const poll = async () => {
            try {
                const runs = await api.listLocalAgentRuns(effectiveSessionId);
                if (cancelled)
                    return;
                const running = runs.filter(r => ACTIVE_RUN_STATUSES.has(r.status));
                setActiveRuns(running);
                if (running.length === 0) {
                    setStoppingIds(new Set());
                }
                else {
                    const activeIdSet = new Set(running.map(r => r.runId));
                    setStoppingIds(prev => {
                        if (prev.size === 0)
                            return prev;
                        const next = new Set([...prev].filter(id => activeIdSet.has(id)));
                        return next.size === prev.size ? prev : next;
                    });
                }
            }
            catch {
                // Ignore transient poll errors
            }
        };
        void poll();
        const interval = setInterval(() => {
            void poll();
        }, 1000);
        return () => {
            cancelled = true;
            clearInterval(interval);
        };
    }, [api, effectiveSessionId, sessionRunning, hasActiveRuns]);
    useEffect(() => {
        if (!hasActiveRuns)
            return;
        const timer = setInterval(() => setNowMs(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [hasActiveRuns]);
    const draftAgents = useMemo(() => {
        if (hasActiveRuns)
            return [];
        const text = input?.draft ?? '';
        if (!/[$¥￥]/.test(text))
            return [];
        return findAllDraftDelegatedAgents(text);
    }, [hasActiveRuns, input?.draft]);
    const handleStopRun = (runId) => {
        setStoppingIds(prev => new Set(prev).add(runId));
        void api.cancelLocalAgentRun(runId);
    };
    if (activeRuns.length === 1) {
        const activeRun = activeRuns[0];
        const tok = getAgentBrandToken(activeRun.agent);
        const displayName = activeRun.displayName || getAgentDisplayName(activeRun.agent);
        const startedMs = Date.parse(activeRun.startedAt);
        const elapsedSec = Number.isFinite(startedMs) ? Math.max(0, Math.floor((nowMs - startedMs) / 1000)) : 0;
        const isWaitingApproval = activeRun.status === 'awaiting_approval';
        const stopping = stoppingIds.has(activeRun.runId);
        return (_jsxs("div", { "data-testid": `active-delegation-dock-${activeRun.agent}`, role: "status", "aria-live": "polite", style: {
                ...dockColumnStyle,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '7px 12px',
                borderRadius: 10,
                background: isWaitingApproval
                    ? 'linear-gradient(90deg, #fffbeb 0%, #fef3c7 100%)'
                    : 'linear-gradient(90deg, #f3e8ff 0%, #ede9fe 100%)',
                border: `1px solid ${isWaitingApproval ? '#fcd34d' : '#c4b5fd'}`,
                color: isWaitingApproval ? '#92400e' : '#5b21b6',
                fontSize: 12,
            }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }, children: [_jsx("span", { "aria-hidden": "true", style: {
                                width: 20,
                                height: 20,
                                borderRadius: 6,
                                background: tok.soft,
                                color: tok.accent,
                                border: `1px solid ${tok.line}`,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: 11,
                                fontWeight: 700,
                                flexShrink: 0,
                            }, children: tok.mark }), _jsx("span", { style: { fontWeight: 650, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, children: isWaitingApproval
                                ? `第三方智能体 ${displayName} 正在等待你的权限确认…`
                                : `正在委托第三方智能体 ${displayName} 执行中…` }), activeRun.model && (_jsx("code", { style: {
                                fontSize: 10.5,
                                padding: '1px 6px',
                                borderRadius: 5,
                                background: 'rgba(109, 40, 217, 0.1)',
                                color: '#5b21b6',
                                flexShrink: 0,
                            }, children: activeRun.model })), _jsxs("span", { style: { fontSize: 11, opacity: 0.8, fontFamily: 'ui-monospace, Menlo, monospace', flexShrink: 0 }, children: [elapsedSec, "s"] })] }), _jsx("button", { type: "button", "data-testid": "active-delegation-dock-stop", disabled: stopping, onClick: () => handleStopRun(activeRun.runId), style: {
                        padding: '2px 9px',
                        borderRadius: 6,
                        border: '1px solid rgba(185, 28, 28, 0.3)',
                        background: '#ffffff',
                        color: '#b91c1c',
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: stopping ? 'wait' : 'pointer',
                        flexShrink: 0,
                    }, children: stopping ? '…' : t('stopRun') })] }));
    }
    if (activeRuns.length > 1) {
        const anyWaitingApproval = activeRuns.some(r => r.status === 'awaiting_approval');
        return (_jsxs("div", { "data-testid": "active-delegation-dock-multi", role: "status", "aria-live": "polite", style: {
                ...dockColumnStyle,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                padding: '7px 12px',
                borderRadius: 10,
                background: anyWaitingApproval
                    ? 'linear-gradient(90deg, #fffbeb 0%, #fef3c7 100%)'
                    : 'linear-gradient(90deg, #f3e8ff 0%, #ede9fe 100%)',
                border: `1px solid ${anyWaitingApproval ? '#fcd34d' : '#c4b5fd'}`,
                color: anyWaitingApproval ? '#92400e' : '#5b21b6',
                fontSize: 12,
            }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, children: [_jsxs("span", { style: { fontWeight: 650 }, children: ["\u6B63\u5728\u5E76\u884C\u59D4\u6258 ", activeRuns.length, " \u4E2A\u7B2C\u4E09\u65B9\u667A\u80FD\u4F53\u6267\u884C\u4E2D\u2026"] }), _jsx("span", { style: { fontSize: 11, opacity: 0.8 }, children: "\u5404\u667A\u80FD\u4F53\u6309\u5206\u5DE5\u72EC\u7ACB\u6267\u884C" })] }), _jsx("div", { style: { display: 'flex', flexWrap: 'wrap', gap: 6 }, children: activeRuns.map(run => {
                        const tok = getAgentBrandToken(run.agent);
                        const displayName = run.displayName || getAgentDisplayName(run.agent);
                        const startedMs = Date.parse(run.startedAt);
                        const elapsedSec = Number.isFinite(startedMs) ? Math.max(0, Math.floor((nowMs - startedMs) / 1000)) : 0;
                        const stopping = stoppingIds.has(run.runId);
                        const statusLabel = run.status === 'awaiting_approval'
                            ? '待确认'
                            : run.status === 'queued'
                                ? '排队中'
                                : `${elapsedSec}s`;
                        return (_jsxs("span", { "data-testid": `active-delegation-run-${run.runId}`, style: {
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                                padding: '2px 7px 2px 5px',
                                borderRadius: 7,
                                background: 'rgba(255, 255, 255, 0.86)',
                                border: `1px solid ${run.status === 'awaiting_approval' ? '#f59e0b' : '#c4b5fd'}`,
                                color: '#4c1d95',
                                fontSize: 11.5,
                            }, children: [_jsx("span", { "aria-hidden": "true", style: {
                                        width: 16,
                                        height: 16,
                                        borderRadius: 4,
                                        background: tok.soft,
                                        color: tok.accent,
                                        border: `1px solid ${tok.line}`,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        fontSize: 10,
                                        fontWeight: 700,
                                        flexShrink: 0,
                                    }, children: tok.mark }), _jsx("span", { style: { fontWeight: 600 }, children: displayName }), _jsx("span", { style: { fontSize: 10.5, opacity: 0.78, fontFamily: 'ui-monospace, Menlo, monospace' }, children: statusLabel }), _jsx("button", { type: "button", "data-testid": `active-delegation-dock-stop-${run.runId}`, disabled: stopping, onClick: () => handleStopRun(run.runId), style: {
                                        padding: '0 5px',
                                        borderRadius: 4,
                                        border: '1px solid rgba(185, 28, 28, 0.25)',
                                        background: '#ffffff',
                                        color: '#b91c1c',
                                        fontSize: 10.5,
                                        fontWeight: 600,
                                        cursor: stopping ? 'wait' : 'pointer',
                                    }, children: stopping ? '…' : t('stopRun') })] }, run.runId));
                    }) })] }));
    }
    if (draftAgents.length === 1) {
        const draftAgent = draftAgents[0];
        const tok = getAgentBrandToken(draftAgent.agentId);
        return (_jsxs("div", { "data-testid": `draft-delegation-dock-${draftAgent.agentId}`, style: {
                ...dockColumnStyle,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '5px 11px',
                borderRadius: 9,
                background: '#faf5ff',
                border: '1px solid #ddd6fe',
                color: '#6d28d9',
                fontSize: 11.5,
            }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }, children: [_jsx("span", { "aria-hidden": "true", style: {
                                width: 17,
                                height: 17,
                                borderRadius: 5,
                                background: '#6d28d9',
                                color: '#ffffff',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: 10,
                                fontWeight: 700,
                                flexShrink: 0,
                            }, children: tok.mark }), _jsxs("span", { style: { fontWeight: 600 }, children: ["\u672C\u8F6E\u5C06\u59D4\u6258\u7ED9 ", _jsx("strong", { children: draftAgent.displayName }), " \u6267\u884C"] }), _jsxs("code", { style: { fontSize: 10.5, color: '#7c3aed', opacity: 0.85 }, children: ["$", draftAgent.handle] })] }), _jsx("span", { style: { fontSize: 10.5, color: '#7c3aed', opacity: 0.8 }, children: "\u53EF\u7EE7\u7EED\u8F93\u5165 $ / \u00A5 \u6DFB\u52A0\u66F4\u591A\u667A\u80FD\u4F53\u534F\u540C\u5206\u5DE5" })] }));
    }
    if (draftAgents.length > 1) {
        const grouped = [];
        const byId = new Map();
        for (const m of draftAgents) {
            const existing = byId.get(m.agentId);
            if (existing) {
                existing.count += 1;
            }
            else {
                const entry = { agentId: m.agentId, displayName: m.displayName, count: 1 };
                byId.set(m.agentId, entry);
                grouped.push(entry);
            }
        }
        return (_jsxs("div", { "data-testid": "draft-delegation-dock-multi", style: {
                ...dockColumnStyle,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
                padding: '6px 11px',
                borderRadius: 9,
                background: '#faf5ff',
                border: '1px solid #ddd6fe',
                color: '#6d28d9',
                fontSize: 11.5,
            }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, minWidth: 0 }, children: [_jsxs("span", { style: { fontWeight: 650 }, children: ["\u672C\u8F6E\u5C06\u5E76\u884C\u59D4\u6258 ", draftAgents.length, " \u9879\u4EFB\u52A1\uFF1A"] }), grouped.map(item => {
                            const tok = getAgentBrandToken(item.agentId);
                            return (_jsxs("span", { "data-testid": `draft-delegation-badge-${item.agentId}`, style: {
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    padding: '1px 7px 1px 4px',
                                    borderRadius: 6,
                                    background: '#ffffff',
                                    border: '1px solid #c4b5fd',
                                    color: '#5b21b6',
                                    fontSize: 11,
                                    fontWeight: 600,
                                }, children: [_jsx("span", { "aria-hidden": "true", style: {
                                            width: 15,
                                            height: 15,
                                            borderRadius: 4,
                                            background: tok.soft,
                                            color: tok.accent,
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            fontSize: 9.5,
                                            fontWeight: 700,
                                        }, children: tok.mark }), _jsx("span", { children: item.displayName }), item.count > 1 && _jsxs("span", { style: { opacity: 0.75 }, children: ["\u00D7", item.count] })] }, item.agentId));
                        })] }), _jsx("span", { style: { fontSize: 10.5, color: '#7c3aed', opacity: 0.85 }, children: "\u53D1\u9001\u540E\u6309\u6307\u4EE4\u5206\u914D\u7ED9\u4E0D\u540C\u667A\u80FD\u4F53\u5E76\u884C\u6267\u884C" })] }));
    }
    return null;
}
//# sourceMappingURL=ActiveDelegationDock.js.map