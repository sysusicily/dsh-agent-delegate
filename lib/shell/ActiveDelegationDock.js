import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * Session-scoped composer dock banner (`conversation.input.dock`).
 * Zero height when idle; prominently informs the user:
 *  1) While a delegated third-party agent is actively executing (`正在委托 WorkBuddy 执行中…`),
 *     with live elapsed time and a Stop button;
 *  2) While typing a `$agent` mention in the draft before sending (`本轮将委托给 WorkBuddy 执行`).
 */
import { useEffect, useMemo, useState } from 'react';
import { getAgentBrandToken } from '../shared/protocol.js';
import { findDraftDelegatedAgent, getAgentDisplayName } from './AgentMentionChip.js';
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
    const [activeRun, setActiveRun] = useState(null);
    const [stopping, setStopping] = useState(false);
    const [nowMs, setNowMs] = useState(() => Date.now());
    const effectiveSessionId = sessionId ?? session?.sessionId;
    const sessionRunning = session?.running === true
        || session?.phase === 'running'
        || session?.phase === 'streaming'
        || session?.phase === 'busy';
    useEffect(() => {
        if (!effectiveSessionId) {
            setActiveRun(null);
            return;
        }
        if (!sessionRunning && !activeRun)
            return;
        let cancelled = false;
        const poll = async () => {
            try {
                const runs = await api.listLocalAgentRuns(effectiveSessionId);
                if (cancelled)
                    return;
                const running = runs.find(r => ACTIVE_RUN_STATUSES.has(r.status)) ?? null;
                setActiveRun(running);
                if (!running)
                    setStopping(false);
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
    }, [api, effectiveSessionId, sessionRunning, activeRun !== null]);
    useEffect(() => {
        if (!activeRun)
            return;
        const timer = setInterval(() => setNowMs(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [activeRun]);
    const draftAgent = useMemo(() => {
        if (activeRun)
            return undefined;
        const text = input?.draft ?? '';
        if (!/[$¥￥]/.test(text))
            return undefined;
        return findDraftDelegatedAgent(text);
    }, [activeRun, input?.draft]);
    if (activeRun) {
        const tok = getAgentBrandToken(activeRun.agent);
        const displayName = activeRun.displayName || getAgentDisplayName(activeRun.agent);
        const startedMs = Date.parse(activeRun.startedAt);
        const elapsedSec = Number.isFinite(startedMs) ? Math.max(0, Math.floor((nowMs - startedMs) / 1000)) : 0;
        const isWaitingApproval = activeRun.status === 'awaiting_approval';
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
                            }, children: activeRun.model })), _jsxs("span", { style: { fontSize: 11, opacity: 0.8, fontFamily: 'ui-monospace, Menlo, monospace', flexShrink: 0 }, children: [elapsedSec, "s"] })] }), _jsx("button", { type: "button", "data-testid": "active-delegation-dock-stop", disabled: stopping, onClick: () => {
                        setStopping(true);
                        void api.cancelLocalAgentRun(activeRun.runId);
                    }, style: {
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
    if (draftAgent) {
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
                            }, children: tok.mark }), _jsxs("span", { style: { fontWeight: 600 }, children: ["\u672C\u8F6E\u5C06\u59D4\u6258\u7ED9 ", _jsx("strong", { children: draftAgent.displayName }), " \u6267\u884C"] }), _jsxs("code", { style: { fontSize: 10.5, color: '#7c3aed', opacity: 0.85 }, children: ["$", draftAgent.handle] })] }), _jsx("span", { style: { fontSize: 10.5, color: '#7c3aed', opacity: 0.8 }, children: "\u53D1\u9001\u540E\u7531\u7B2C\u4E09\u65B9\u672C\u5730\u667A\u80FD\u4F53\u63A5\u7BA1" })] }));
    }
    return null;
}
//# sourceMappingURL=ActiveDelegationDock.js.map