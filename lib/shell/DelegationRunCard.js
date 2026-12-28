import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { getAgentBrandToken, STATUS_TOKENS, } from '../shared/protocol.js';
import { defaultTranslator } from './i18n.js';
function stepIcon(kind) {
    switch (kind) {
        case 'thinking': return '💭';
        case 'read': return '📖';
        case 'edit': return '✏️';
        case 'shell': return '💻';
        case 'search': return '🔍';
        case 'mcp': return '🧩';
        case 'approval': return '🚫';
        default: return '⚙️';
    }
}
export function DelegationRunCard(props) {
    const t = props.t ?? defaultTranslator;
    const { snapshot } = props;
    const token = getAgentBrandToken(snapshot.agent);
    const isRunning = snapshot.status === 'queued' || snapshot.status === 'starting' || snapshot.status === 'running';
    const isWaiting = snapshot.status === 'awaiting_approval';
    const isCompleted = snapshot.status === 'completed';
    const isFailed = snapshot.status === 'failed' || snapshot.status === 'timeout';
    const isAborted = snapshot.status === 'aborted';
    const isActive = isRunning || isWaiting;
    const [collapsed, setCollapsed] = useState(false);
    const [manuallyToggled, setManuallyToggled] = useState(false);
    const [elapsedMs, setElapsedMs] = useState(() => snapshot.metrics.durationMs);
    const [autoFollow, setAutoFollow] = useState(true);
    const [denyOpen, setDenyOpen] = useState(false);
    const [denyReason, setDenyReason] = useState('');
    const [copied, setCopied] = useState(false);
    const stepsRef = useRef(null);
    // Live 100ms elapsed timer while active
    useEffect(() => {
        if (!isActive) {
            setElapsedMs(snapshot.metrics.durationMs);
            return;
        }
        const startTs = Date.parse(snapshot.startedAt) || Date.now();
        const handle = setInterval(() => {
            setElapsedMs(Math.max(0, Date.now() - startTs));
        }, 100);
        return () => clearInterval(handle);
    }, [isActive, snapshot.startedAt, snapshot.metrics.durationMs]);
    // Auto-scroll to latest step while autoFollow is enabled
    useEffect(() => {
        if (!autoFollow || !stepsRef.current)
            return;
        stepsRef.current.scrollTop = stepsRef.current.scrollHeight;
    }, [snapshot.steps.length, autoFollow]);
    // Auto-collapse >3 steps 500ms after completion unless user manually toggled or run failed
    useEffect(() => {
        if (!isCompleted || manuallyToggled || snapshot.steps.length <= 3)
            return;
        const timer = setTimeout(() => setCollapsed(true), 500);
        return () => clearTimeout(timer);
    }, [isCompleted, manuallyToggled, snapshot.steps.length]);
    const handleStepsScroll = () => {
        const el = stepsRef.current;
        if (!el)
            return;
        const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        setAutoFollow(nearBottom);
    };
    const handleCopySummary = () => {
        if (!snapshot.summary)
            return;
        if (props.onCopySummary) {
            props.onCopySummary(snapshot.summary);
        }
        else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(snapshot.summary);
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
    };
    const borderLeftColor = isFailed ? STATUS_TOKENS.danger.fg : token.accent;
    const outerShadow = isWaiting ? `0 0 0 2px ${STATUS_TOKENS.warn.line}` : '0 2px 10px rgba(25,60,48,0.06)';
    const headerBg = isWaiting ? '#fffaf2' : isFailed ? '#fdf6f5' : '#f9fbfa';
    const dotColor = isWaiting
        ? '#e08b1b'
        : isRunning
            ? '#149e77'
            : isCompleted
                ? '#169c65'
                : isAborted
                    ? '#6b7b76'
                    : STATUS_TOKENS.danger.fg;
    const durationLabel = `${(elapsedMs / 1000).toFixed(1)}s`;
    const canResume = props.supportsResume !== false;
    return (_jsxs("div", { "data-testid": "delegation-run-card", "data-status": snapshot.status, "data-agent": snapshot.agent, style: {
            border: '1px solid #dce5e0',
            borderLeft: `3.5px solid ${borderLeftColor}`,
            borderRadius: 12,
            background: '#ffffff',
            overflow: 'hidden',
            boxShadow: outerShadow,
        }, children: [_jsxs("div", { role: "button", tabIndex: 0, "data-testid": "run-card-header", onClick: () => {
                    setManuallyToggled(true);
                    setCollapsed(c => !c);
                }, onKeyDown: e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setManuallyToggled(true);
                        setCollapsed(c => !c);
                    }
                }, style: {
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '9px 12px',
                    background: headerBg,
                    borderBottom: '1px solid #dce5e0',
                    cursor: 'pointer',
                    userSelect: 'none',
                }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }, children: [_jsx("span", { "data-testid": "run-status-dot", style: { width: 8, height: 8, borderRadius: '50%', background: dotColor, flexShrink: 0 } }), _jsx("span", { style: {
                                    fontSize: 11,
                                    fontWeight: 600,
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    background: token.soft,
                                    color: token.accent,
                                    border: `1px solid ${token.line}`,
                                    whiteSpace: 'nowrap',
                                }, children: snapshot.displayName }), _jsx("span", { style: { fontSize: 12.5, fontWeight: 650, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, children: snapshot.prompt })] }), _jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: '#586d68', flexShrink: 0 }, children: [isWaiting && _jsx("span", { style: { color: STATUS_TOKENS.warn.fg, fontWeight: 650 }, children: "\u7B49\u5F85\u786E\u8BA4" }), isFailed && snapshot.errorCode === 'AUTH_REQUIRED' && (_jsx("span", { style: { color: STATUS_TOKENS.danger.fg, fontWeight: 650 }, children: "\u672A\u8BA4\u8BC1" })), isAborted && _jsx("span", { style: { color: '#586d68', fontWeight: 650 }, children: "\u5DF2\u5B89\u5168\u7EC8\u6B62" }), collapsed && _jsxs("span", { "data-testid": "collapsed-indicator", children: ["\u5DF2\u6298\u53E0 (", snapshot.steps.length, " \u6B65) \u25BE"] }), _jsx("span", { "data-testid": "run-timer", children: durationLabel }), isActive && props.onStop && (_jsxs("button", { type: "button", "data-testid": "run-stop-btn", onClick: e => {
                                    e.stopPropagation();
                                    props.onStop?.(snapshot.runId);
                                }, style: {
                                    padding: '2px 8px',
                                    borderRadius: 7,
                                    fontSize: 11.5,
                                    cursor: 'pointer',
                                    background: STATUS_TOKENS.danger.bg,
                                    color: STATUS_TOKENS.danger.fg,
                                    border: `1px solid ${STATUS_TOKENS.danger.line}`,
                                }, children: ["\u23F9 ", t('stopRun')] }))] })] }), isActive && snapshot.timeoutWarning && (_jsxs("div", { "data-testid": "timeout-warning-bar", style: {
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '7px 12px',
                    background: STATUS_TOKENS.warn.bg,
                    borderBottom: `1px solid ${STATUS_TOKENS.warn.line}`,
                    fontSize: 12,
                    color: STATUS_TOKENS.warn.fg,
                }, children: [_jsxs("span", { children: ["\u26A0\uFE0F ", t('timeoutWarning'), " (", snapshot.timeoutWarning.remainingSeconds, "s)"] }), props.onExtendTimeout && (_jsx("button", { type: "button", "data-testid": "extend-timeout-btn", onClick: () => props.onExtendTimeout?.(snapshot.runId), style: {
                            padding: '2px 9px',
                            borderRadius: 6,
                            border: `1px solid ${STATUS_TOKENS.warn.line}`,
                            background: '#ffffff',
                            color: STATUS_TOKENS.warn.fg,
                            fontWeight: 600,
                            cursor: 'pointer',
                            fontSize: 11.5,
                        }, children: t('extendTimeout') }))] })), !collapsed && snapshot.steps.length > 0 && (_jsxs("div", { style: { position: 'relative' }, children: [_jsx("div", { ref: stepsRef, "data-testid": "run-steps-list", onScroll: handleStepsScroll, style: {
                            maxHeight: 280,
                            overflowY: 'auto',
                            padding: '8px 12px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                            fontSize: 12.5,
                        }, children: snapshot.steps.map(step => (_jsxs("div", { "data-testid": `run-step-${step.id}`, onClick: () => {
                                if ((step.kind === 'edit' || step.kind === 'shell') && props.onOpenDiff) {
                                    props.onOpenDiff(snapshot);
                                }
                            }, style: {
                                display: 'grid',
                                gridTemplateColumns: '18px minmax(0, 1fr) auto',
                                gap: 8,
                                padding: '4px 6px',
                                borderRadius: 6,
                                background: step.status === 'running' ? '#edf7f2' : '#fafcfb',
                                cursor: step.kind === 'edit' || step.kind === 'shell' ? 'pointer' : 'default',
                            }, children: [_jsx("span", { children: stepIcon(step.kind) }), _jsx("span", { style: { minWidth: 0, overflowWrap: 'anywhere' }, children: step.title }), _jsx("span", { style: { fontSize: 11, color: '#586d68', fontFamily: 'ui-monospace, Menlo, monospace' }, children: step.status === 'running'
                                        ? '进行中'
                                        : step.durationMs !== undefined
                                            ? `${(step.durationMs / 1000).toFixed(1)}s`
                                            : step.status }), step.outputPreview && (_jsx("pre", { style: {
                                        gridColumn: '2 / 4',
                                        margin: '4px 0 0',
                                        padding: '6px 9px',
                                        borderRadius: 6,
                                        background: '#172724',
                                        color: '#d7e7e1',
                                        fontSize: 11.5,
                                        whiteSpace: 'pre-wrap',
                                        overflowX: 'auto',
                                    }, children: step.outputPreview }))] }, step.id))) }), !autoFollow && isActive && (_jsxs("button", { type: "button", "data-testid": "jump-to-latest-btn", onClick: () => {
                            setAutoFollow(true);
                            if (stepsRef.current)
                                stepsRef.current.scrollTop = stepsRef.current.scrollHeight;
                        }, style: {
                            position: 'absolute',
                            right: 12,
                            bottom: 8,
                            padding: '3px 10px',
                            borderRadius: 999,
                            border: '1px solid #b5dac6',
                            background: '#e1f3ea',
                            color: '#11654f',
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: 'pointer',
                        }, children: ["\u2193 ", t('jumpToLatest')] }))] })), isWaiting && snapshot.pendingApproval && (_jsxs("div", { "data-testid": "inline-approval-bar", style: {
                    margin: '6px 12px 10px',
                    padding: '10px 12px',
                    borderRadius: 9,
                    background: STATUS_TOKENS.warn.bg,
                    border: `1px solid ${STATUS_TOKENS.warn.line}`,
                    fontSize: 12.5,
                }, children: [_jsxs("div", { style: { marginBottom: 8 }, children: [_jsx("strong", { style: { color: STATUS_TOKENS.warn.fg }, children: snapshot.pendingApproval.destructive ? '⚠️ 高危操作拦截：' : '⚠️ 请求权限审批：' }), _jsx("span", { children: snapshot.pendingApproval.summary }), snapshot.pendingApproval.detail && snapshot.pendingApproval.detail !== snapshot.pendingApproval.summary && (_jsx("div", { style: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, marginTop: 4, color: '#586d68' }, children: snapshot.pendingApproval.detail }))] }), _jsxs("div", { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }, children: [_jsxs("button", { type: "button", "data-testid": "approval-allow-btn", onClick: () => props.onResolveApproval?.(snapshot.runId, snapshot.pendingApproval.approvalId, { decision: 'allow' }), style: {
                                    padding: '4px 10px',
                                    borderRadius: 7,
                                    border: 0,
                                    background: '#11654f',
                                    color: '#ffffff',
                                    fontSize: 12,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                }, children: ["\u2713 ", t('allowOnce')] }), !snapshot.pendingApproval.destructive && (_jsx("button", { type: "button", "data-testid": "approval-allow-all-btn", onClick: () => props.onResolveApproval?.(snapshot.runId, snapshot.pendingApproval.approvalId, { decision: 'allow_all' }), style: {
                                    padding: '4px 10px',
                                    borderRadius: 7,
                                    border: '1px solid #dce5e0',
                                    background: '#ffffff',
                                    color: '#1b302d',
                                    fontSize: 12,
                                    cursor: 'pointer',
                                }, children: t('allowAll') })), _jsxs("button", { type: "button", "data-testid": "approval-deny-btn", onClick: () => {
                                    if (!denyOpen) {
                                        setDenyOpen(true);
                                    }
                                    else {
                                        props.onResolveApproval?.(snapshot.runId, snapshot.pendingApproval.approvalId, {
                                            decision: 'deny',
                                            reason: denyReason.trim() || undefined,
                                        });
                                        setDenyOpen(false);
                                        setDenyReason('');
                                    }
                                }, style: {
                                    padding: '4px 10px',
                                    borderRadius: 7,
                                    border: `1px solid ${STATUS_TOKENS.danger.line}`,
                                    background: STATUS_TOKENS.danger.bg,
                                    color: STATUS_TOKENS.danger.fg,
                                    fontSize: 12,
                                    cursor: 'pointer',
                                }, children: ["\u2715 ", denyOpen ? '确认拒绝' : t('denyWithReason')] })] }), denyOpen && (_jsx("div", { style: { marginTop: 8 }, children: _jsx("input", { type: "text", "data-testid": "approval-deny-reason", value: denyReason, onChange: e => setDenyReason(e.target.value), placeholder: t('denyReasonPlaceholder'), style: { width: '100%', padding: '5px 8px', borderRadius: 6, border: `1px solid ${STATUS_TOKENS.danger.line}`, fontSize: 12 } }) }))] })), isCompleted && snapshot.summary && (_jsx("div", { "data-testid": "run-summary-box", style: {
                    padding: '10px 12px',
                    background: '#f8fafc',
                    borderTop: collapsed ? 0 : '1px solid #eef3f0',
                    fontSize: 12.5,
                    color: '#1b302d',
                }, children: snapshot.summary })), isFailed && (_jsxs("div", { "data-testid": "run-error-box", style: {
                    margin: '8px 12px',
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: STATUS_TOKENS.danger.bg,
                    color: STATUS_TOKENS.danger.fg,
                    fontSize: 12.5,
                }, children: ["\u2715 ", snapshot.error ?? '本地智能体执行失败', snapshot.errorCode && (_jsx("code", { style: { marginLeft: 6, fontSize: 11.5 }, children: snapshot.errorCode }))] })), _jsxs("div", { style: {
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '8px 12px',
                    background: '#f5f9f7',
                    borderTop: '1px solid #dce5e0',
                    flexWrap: 'wrap',
                    fontSize: 11.5,
                    color: '#586d68',
                }, children: [_jsxs("div", { children: [isCompleted && (_jsxs("span", { children: ["\u2705 \u5DF2\u5B8C\u6210 \u00B7 ", snapshot.metrics.filesChanged, " \u4E2A\u6587\u4EF6\u53D8\u66F4", snapshot.metrics.costUsd !== undefined ? ` · $${snapshot.metrics.costUsd.toFixed(2)}` : '', snapshot.localSessionId ? ` · ${snapshot.localSessionId}` : ''] })), isRunning && _jsxs("span", { children: ["\u672C\u5730\u8FDB\u7A0B\u8FD0\u884C\u4E2D \u00B7 \u6A21\u5F0F: ", snapshot.permissionMode] }), isWaiting && _jsx("span", { children: "\u8FDB\u7A0B\u5DF2\u6302\u8D77 \u00B7 \u7B49\u5F85\u4EBA\u5DE5\u5BA1\u6279" }), isFailed && _jsxs("span", { children: ["\u6267\u884C\u5931\u8D25", snapshot.model ? ` · ${snapshot.model}` : ''] }), isAborted && _jsxs("span", { children: ["\u5DF2\u5B89\u5168\u7EC8\u6B62 \u00B7 \u5DF2\u4FDD\u7559 ", snapshot.steps.length, " \u6761\u6B65\u9AA4\u8BB0\u5F55"] })] }), _jsxs("div", { style: { display: 'flex', gap: 6, flexWrap: 'wrap' }, children: [isCompleted && (_jsxs(_Fragment, { children: [canResume && props.onFollowUp && (_jsx("button", { type: "button", "data-testid": "action-follow-up", onClick: () => props.onFollowUp?.(snapshot.agent, snapshot.localSessionId), style: footerBtnStyle, children: t('followUp') })), props.onOpenDiff && (_jsxs("button", { type: "button", "data-testid": "action-view-diff", onClick: () => props.onOpenDiff?.(snapshot), style: footerBtnStyle, children: [t('viewDiff'), " (", snapshot.diffs.length, ")"] })), _jsx("button", { type: "button", "data-testid": "action-copy-summary", disabled: !snapshot.summary, onClick: handleCopySummary, style: { ...footerBtnStyle, background: '#e1f3ea', color: '#11654f', borderColor: '#bcdcc9' }, children: copied ? t('copied') : t('copySummary') })] })), isFailed && snapshot.errorCode === 'AUTH_REQUIRED' && (_jsxs(_Fragment, { children: [props.onOpenLoginGuide && (_jsx("button", { type: "button", "data-testid": "action-open-login-guide", onClick: () => props.onOpenLoginGuide?.(snapshot.agent), style: { ...footerBtnStyle, background: STATUS_TOKENS.warn.bg, color: STATUS_TOKENS.warn.fg, borderColor: STATUS_TOKENS.warn.line }, children: t('openLoginGuide') })), props.fallbackAgent && props.onFallbackExecute && (_jsx("button", { type: "button", "data-testid": "action-fallback-agent", onClick: () => props.onFallbackExecute?.(props.fallbackAgent.id, snapshot.prompt), style: { ...footerBtnStyle, background: '#e1f3ea', color: '#11654f', borderColor: '#bcdcc9' }, children: t('fallbackUseAgent', { agent: props.fallbackAgent.displayName }) }))] }))] })] })] }));
}
const footerBtnStyle = {
    padding: '2px 8px',
    borderRadius: 7,
    border: '1px solid #dce5e0',
    background: '#ffffff',
    color: '#1b302d',
    fontSize: 11.5,
    cursor: 'pointer',
};
//# sourceMappingURL=DelegationRunCard.js.map