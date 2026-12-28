import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_LOCAL_AGENT_SETTINGS, getAgentBrandToken, STATUS_TOKENS, } from '../shared/protocol.js';
import { defaultTranslator } from './i18n.js';
function stateBadge(state, t) {
    switch (state) {
        case 'ready':
            return { label: `● ${t('statusReady')} ready`, bg: '#e1f3ea', fg: '#11654f', border: '#bcdcc9' };
        case 'needs-auth':
            return { label: `◐ ${t('statusNeedsAuth')} needs-auth`, bg: STATUS_TOKENS.warn.bg, fg: STATUS_TOKENS.warn.fg, border: STATUS_TOKENS.warn.line };
        case 'not-installed':
            return { label: `○ ${t('statusNotInstalled')} not-installed`, bg: '#f4f6f5', fg: '#586d68', border: '#dce5e0' };
        case 'unavailable':
            return { label: `✕ ${t('statusUnavailable')} unavailable`, bg: STATUS_TOKENS.danger.bg, fg: STATUS_TOKENS.danger.fg, border: STATUS_TOKENS.danger.line };
    }
}
function bridgeLabel(tier, t) {
    switch (tier) {
        case 'bundled-acp': return `${t('bridgeBundled')} (Layer 1)`;
        case 'managed-acp': return `${t('bridgeManaged')} (Layer 2)`;
        case 'native-fallback': return `${t('bridgeNative')} (Layer 3)`;
    }
}
export function LocalAgentsPage(props) {
    const t = props.t ?? defaultTranslator;
    const { api } = props;
    const [agents, setAgents] = useState([]);
    const [probedAt, setProbedAt] = useState('');
    const [probing, setProbing] = useState(false);
    const [settings, setSettings] = useState(DEFAULT_LOCAL_AGENT_SETTINGS);
    const [runs, setRuns] = useState([]);
    const [installingId, setInstallingId] = useState(null);
    const [toastMsg, setToastMsg] = useState(null);
    const [editingPolicy, setEditingPolicy] = useState(false);
    const [customModalOpen, setCustomModalOpen] = useState(false);
    const [customForm, setCustomForm] = useState({
        id: '',
        displayName: '',
        command: '',
        args: '',
        protocol: 'acp',
    });
    const notify = (msg) => {
        setToastMsg(msg);
        setTimeout(() => setToastMsg(prev => (prev === msg ? null : prev)), 2500);
    };
    const refreshAll = async (force = false) => {
        setProbing(true);
        try {
            const [report, cfg, runList] = await Promise.all([
                api.probeLocalAgents(force),
                api.getLocalAgentConfig(),
                api.listLocalAgentRuns(),
            ]);
            setAgents(report.agents);
            setProbedAt(report.probedAt);
            setSettings(cfg);
            setRuns(runList);
        }
        finally {
            setProbing(false);
        }
    };
    useEffect(() => {
        void refreshAll(false);
    }, []);
    const handleInstallBridge = async (agentId) => {
        setInstallingId(agentId);
        try {
            const res = await api.installLocalAgentBridge(agentId);
            if (res.ok) {
                notify(`已启用 ${agentId} ACP 桥接 (${res.resolution.tier})`);
            }
            else {
                notify(`桥接安装失败，继续使用原生降级：${res.error ?? ''}`);
            }
            await refreshAll(true);
        }
        finally {
            setInstallingId(null);
        }
    };
    const handleSavePolicy = async () => {
        const saved = await api.saveLocalAgentConfig(settings);
        setSettings(saved);
        setEditingPolicy(false);
        notify('全局治理策略已保存');
    };
    const handleAddCustomAgent = async () => {
        const cleanId = customForm.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
        if (!cleanId || !customForm.command.trim()) {
            notify('请填写自定义 Agent ID 与可执行命令');
            return;
        }
        const nextCfg = {
            id: cleanId,
            displayName: customForm.displayName.trim() || cleanId,
            command: customForm.command.trim(),
            args: customForm.args.trim() ? customForm.args.trim().split(/\s+/) : undefined,
            protocol: customForm.protocol,
        };
        const saved = await api.saveLocalAgentConfig({
            customAgents: [...settings.customAgents.filter(c => c.id !== cleanId), nextCfg],
        });
        setSettings(saved);
        setCustomModalOpen(false);
        setCustomForm({ id: '', displayName: '', command: '', args: '', protocol: 'acp' });
        notify(`已添加自定义智能体 @${cleanId}`);
        await refreshAll(true);
    };
    const copyHint = (text) => {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(text);
        }
        notify(`已复制命令：${text}`);
    };
    const usageSummary = useMemo(() => {
        let totalTokens = 0;
        let totalCost = 0;
        for (const r of runs) {
            totalTokens += (r.metrics.inputTokens ?? 0) + (r.metrics.outputTokens ?? 0);
            totalCost += r.metrics.costUsd ?? 0;
        }
        return { count: runs.length, totalTokens, totalCost };
    }, [runs]);
    return (_jsxs("div", { "data-testid": "local-agents-page", style: { padding: '18px 22px', background: '#fbfdfb', minHeight: '100%', fontFamily: 'inherit' }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }, children: [_jsxs("div", { children: [_jsx("h2", { style: { margin: '0 0 4px', fontSize: 18 }, children: t('title') }), _jsxs("div", { style: { fontSize: 12.5, color: '#586d68' }, children: [t('subtitle'), probedAt && _jsx("span", { style: { marginLeft: 8 }, children: probedAt.slice(11, 19) })] })] }), _jsxs("div", { style: { display: 'flex', gap: 8 }, children: [_jsx("button", { type: "button", "data-testid": "reprobe-all-btn", disabled: probing, onClick: () => void refreshAll(true), style: outlineBtnStyle, children: probing ? '…' : `↻ ${t('reprobeAll')}` }), _jsxs("button", { type: "button", "data-testid": "add-custom-agent-btn", onClick: () => setCustomModalOpen(true), style: primaryBtnStyle, children: ["+ ", t('addCustomAgent')] })] })] }), toastMsg && (_jsx("div", { "data-testid": "agents-page-toast", style: { marginBottom: 12, padding: '8px 12px', borderRadius: 8, background: '#172a27', color: '#f0f7f4', fontSize: 12.5 }, children: toastMsg })), _jsx("div", { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 14, marginBottom: 18 }, children: agents.map(agent => {
                    const tok = getAgentBrandToken(agent.id);
                    const badge = stateBadge(agent.state, t);
                    const cardBg = agent.state === 'needs-auth'
                        ? '#fffdf9'
                        : agent.state === 'not-installed'
                            ? '#fafafa'
                            : agent.state === 'unavailable'
                                ? '#fffafa'
                                : '#ffffff';
                    const cardBorder = agent.state === 'needs-auth'
                        ? STATUS_TOKENS.warn.line
                        : agent.state === 'unavailable'
                            ? STATUS_TOKENS.danger.line
                            : '#dce5e0';
                    return (_jsxs("div", { "data-testid": `agent-card-${agent.id}`, "data-state": agent.state, style: {
                            background: cardBg,
                            border: `1px solid ${cardBorder}`,
                            borderRadius: 12,
                            padding: '14px 16px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                        }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }, children: [_jsx("span", { style: {
                                            fontWeight: 700,
                                            fontSize: 13.5,
                                            padding: '2px 9px',
                                            borderRadius: 999,
                                            background: tok.soft,
                                            color: tok.accent,
                                            border: `1px solid ${tok.line}`,
                                        }, children: agent.displayName }), _jsx("span", { "data-testid": `agent-state-${agent.id}`, style: {
                                            fontSize: 11,
                                            fontWeight: 600,
                                            padding: '2px 8px',
                                            borderRadius: 999,
                                            background: badge.bg,
                                            color: badge.fg,
                                            border: `1px solid ${badge.border}`,
                                        }, children: badge.label })] }), _jsx("div", { style: { fontSize: 12, color: '#586d68', fontFamily: 'ui-monospace, Menlo, monospace' }, children: agent.executablePath
                                    ? `${agent.executablePath}${agent.version ? ` · v${agent.version}` : ''}${agent.defaultModel ? ` · ${agent.defaultModel}` : ''}`
                                    : agent.diagnostic ?? `未在 PATH 中找到 ${agent.id} 可执行文件` }), _jsxs("div", { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }, children: [_jsx("span", { "data-testid": `agent-bridge-${agent.id}`, style: { fontSize: 11, padding: '1px 7px', borderRadius: 999, background: '#edf1fe', color: '#3b5bdb', border: '1px solid #c5d1fa' }, children: bridgeLabel(agent.bridgeTier, t) }), agent.bridgeInstallable && agent.state === 'ready' && (_jsx("button", { type: "button", "data-testid": `install-bridge-${agent.id}`, disabled: installingId === agent.id, onClick: () => void handleInstallBridge(agent.id), style: { padding: '2px 8px', borderRadius: 7, border: '1px solid #bcdcc9', background: '#e1f3ea', color: '#11654f', fontSize: 11.5, cursor: 'pointer' }, children: installingId === agent.id ? '…' : t('enableAcp') }))] }), _jsx("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, paddingTop: 8, borderTop: '1px solid #eef3f0', gap: 6, flexWrap: 'wrap' }, children: agent.state === 'ready' ? (_jsxs(_Fragment, { children: [_jsxs("span", { style: { fontSize: 11.5, color: '#586d68' }, children: ["\u63A2\u6D4B\u8017\u65F6 ", agent.latencyMs, "ms"] }), _jsxs("div", { style: { display: 'flex', gap: 6 }, children: [_jsx("button", { type: "button", onClick: () => {
                                                        void refreshAll(true).then(() => notify(`${agent.displayName} OK`));
                                                    }, style: outlineBtnStyle, children: t('testConnection') }), _jsx("button", { type: "button", "data-testid": `use-in-chat-${agent.id}`, onClick: () => props.onUseInChat?.(agent.id), style: primaryBtnStyle, children: t('useInChat') })] })] })) : agent.state === 'needs-auth' ? (_jsxs(_Fragment, { children: [_jsx("span", { style: { fontSize: 11.5, color: STATUS_TOKENS.warn.fg }, children: "\u5C1A\u672A\u5B8C\u6210\u672C\u5730\u767B\u5F55" }), agent.loginHint && (_jsxs("button", { type: "button", onClick: () => copyHint(agent.loginHint), style: outlineBtnStyle, children: ["\u590D\u5236 ", agent.loginHint] }))] })) : agent.state === 'not-installed' ? (_jsxs(_Fragment, { children: [_jsxs("span", { style: { fontSize: 11.5, color: '#586d68' }, children: ["\u5B89\u88C5\uFF1A", agent.installHint ?? '见官方文档'] }), agent.installHint && (_jsx("button", { type: "button", onClick: () => copyHint(agent.installHint), style: outlineBtnStyle, children: "\u590D\u5236\u5B89\u88C5\u547D\u4EE4" }))] })) : (_jsx("span", { style: { fontSize: 11.5, color: STATUS_TOKENS.danger.fg }, children: agent.diagnostic ?? '探测超时或服务无响应' })) })] }, agent.id));
                }) }), _jsxs("div", { "data-testid": "policy-bar", style: { background: '#ffffff', border: '1px solid #dce5e0', borderRadius: 10, padding: '12px 14px', marginBottom: 18 }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, fontSize: 12.5 }, children: [_jsxs("div", { children: [_jsxs("strong", { children: [t('policyTitle'), ":"] }), ' ', _jsxs("code", { children: [settings.totalTimeoutSeconds, "s"] }), " \u00B7", ' ', _jsxs("code", { children: [settings.idleTimeoutSeconds, "s"] }), " \u00B7", ' ', "max ", _jsx("code", { children: settings.maxConcurrency }), " \u00B7", ' ', _jsx("code", { children: settings.defaultPermissionMode })] }), _jsx("button", { type: "button", "data-testid": "edit-policy-btn", onClick: () => setEditingPolicy(v => !v), style: outlineBtnStyle, children: editingPolicy ? t('closeDrawer') : t('editPolicy') })] }), editingPolicy && (_jsxs("div", { style: { marginTop: 12, paddingTop: 12, borderTop: '1px solid #eef3f0', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 10, fontSize: 12 }, children: [_jsxs("label", { children: ["\u9ED8\u8BA4\u6743\u9650\u6A21\u5F0F", _jsxs("select", { value: settings.defaultPermissionMode, onChange: e => setSettings(s => ({ ...s, defaultPermissionMode: e.target.value })), style: { display: 'block', width: '100%', marginTop: 4, padding: 4 }, children: [_jsx("option", { value: "readonly", children: "readonly" }), _jsx("option", { value: "approve", children: "approve" }), _jsx("option", { value: "auto", children: "auto" })] })] }), _jsxs("label", { children: ["\u5355\u4EFB\u52A1\u603B\u8D85\u65F6 (s)", _jsx("input", { type: "number", min: 30, max: 1800, value: settings.totalTimeoutSeconds, onChange: e => setSettings(s => ({ ...s, totalTimeoutSeconds: Number(e.target.value) || 600 })), style: { display: 'block', width: '100%', marginTop: 4, padding: 4 } })] }), _jsxs("label", { children: ["\u9759\u9ED8\u8D85\u65F6 (s)", _jsx("input", { type: "number", min: 15, max: 900, value: settings.idleTimeoutSeconds, onChange: e => setSettings(s => ({ ...s, idleTimeoutSeconds: Number(e.target.value) || 120 })), style: { display: 'block', width: '100%', marginTop: 4, padding: 4 } })] }), _jsxs("label", { children: ["\u6700\u5927\u5E76\u884C\u6570", _jsx("input", { type: "number", min: 1, max: 8, value: settings.maxConcurrency, onChange: e => setSettings(s => ({ ...s, maxConcurrency: Number(e.target.value) || 2 })), style: { display: 'block', width: '100%', marginTop: 4, padding: 4 } })] }), _jsxs("label", { style: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 18 }, children: [_jsx("input", { type: "checkbox", checked: settings.autoInstallBridges, onChange: e => setSettings(s => ({ ...s, autoInstallBridges: e.target.checked })) }), "\u81EA\u52A8\u8865\u9F50 ACP \u6865\u63A5"] }), _jsxs("label", { style: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 18 }, children: [_jsx("input", { type: "checkbox", checked: settings.enableWorktreeIsolation, onChange: e => setSettings(s => ({ ...s, enableWorktreeIsolation: e.target.checked })) }), "\u5E76\u884C\u5199\u5165\u542F\u7528 Git Worktree \u9694\u79BB"] }), _jsx("div", { style: { gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end' }, children: _jsx("button", { type: "button", "data-testid": "save-policy-btn", onClick: () => void handleSavePolicy(), style: primaryBtnStyle, children: t('savePolicy') }) })] }))] }), _jsxs("div", { "data-testid": "run-history-panel", style: { background: '#ffffff', border: '1px solid #dce5e0', borderRadius: 10, padding: '12px 14px' }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }, children: [_jsx("strong", { style: { fontSize: 13 }, children: t('runHistory') }), _jsxs("span", { style: { fontSize: 12, color: '#586d68' }, children: ["\u5171 ", usageSummary.count, " \u6B21\u4EFB\u52A1 \u00B7 ", usageSummary.totalTokens.toLocaleString(), " tokens \u00B7 $", usageSummary.totalCost.toFixed(3)] })] }), runs.length === 0 ? (_jsx("div", { style: { fontSize: 12, color: '#586d68' }, children: "\u5C1A\u65E0\u59D4\u6D3E\u8FD0\u884C\u8BB0\u5F55\u3002" })) : (_jsx("div", { style: { display: 'flex', flexDirection: 'column', gap: 6 }, children: runs.slice(0, 20).map(r => (_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '6px 8px', borderRadius: 7, background: '#f8fbf9', gap: 10 }, children: [_jsxs("span", { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, children: [_jsx("strong", { children: r.displayName }), " \u00B7 ", r.prompt] }), _jsxs("span", { style: { flexShrink: 0, color: '#586d68', fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5 }, children: [r.status, " \u00B7 ", (r.metrics.durationMs / 1000).toFixed(1), "s \u00B7 ", r.metrics.filesChanged, " files"] })] }, r.runId))) }))] }), customModalOpen && (_jsx("div", { role: "dialog", "aria-modal": "true", "data-testid": "custom-agent-modal", style: { position: 'fixed', inset: 0, background: 'rgba(15,30,26,0.38)', display: 'grid', placeItems: 'center', zIndex: 50 }, children: _jsxs("div", { style: { width: 420, maxWidth: '92vw', background: '#ffffff', borderRadius: 12, padding: 18, border: '1px solid #dce5e0' }, children: [_jsx("h3", { style: { margin: '0 0 12px', fontSize: 15 }, children: "\u6DFB\u52A0\u81EA\u5B9A\u4E49 ACP / CLI \u667A\u80FD\u4F53" }), _jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12.5 }, children: [_jsxs("label", { children: ["\u6807\u8BC6 ID\uFF08\u5982 ", _jsx("code", { children: "gemini" }), "\u3001", _jsx("code", { children: "opencode" }), "\uFF09", _jsx("input", { "data-testid": "custom-id-input", value: customForm.id, onChange: e => setCustomForm(f => ({ ...f, id: e.target.value })), style: { display: 'block', width: '100%', marginTop: 4, padding: 6, border: '1px solid #dce5e0', borderRadius: 6 } })] }), _jsxs("label", { children: ["\u5C55\u793A\u540D\u79F0", _jsx("input", { "data-testid": "custom-name-input", value: customForm.displayName, onChange: e => setCustomForm(f => ({ ...f, displayName: e.target.value })), style: { display: 'block', width: '100%', marginTop: 4, padding: 6, border: '1px solid #dce5e0', borderRadius: 6 } })] }), _jsxs("label", { children: ["\u53EF\u6267\u884C\u547D\u4EE4", _jsx("input", { "data-testid": "custom-cmd-input", value: customForm.command, onChange: e => setCustomForm(f => ({ ...f, command: e.target.value })), placeholder: "gemini", style: { display: 'block', width: '100%', marginTop: 4, padding: 6, border: '1px solid #dce5e0', borderRadius: 6 } })] }), _jsxs("label", { children: ["\u542F\u52A8\u53C2\u6570\u6A21\u677F\uFF08\u652F\u6301 ", _jsx("code", { children: '{{prompt}}' }), " / ", _jsx("code", { children: '{{cwd}}' }), "\uFF09", _jsx("input", { "data-testid": "custom-args-input", value: customForm.args, onChange: e => setCustomForm(f => ({ ...f, args: e.target.value })), placeholder: "--experimental-acp", style: { display: 'block', width: '100%', marginTop: 4, padding: 6, border: '1px solid #dce5e0', borderRadius: 6 } })] }), _jsxs("label", { children: ["\u534F\u8BAE\u6A21\u5F0F", _jsxs("select", { "data-testid": "custom-protocol-select", value: customForm.protocol, onChange: e => setCustomForm(f => ({ ...f, protocol: e.target.value })), style: { display: 'block', width: '100%', marginTop: 4, padding: 6, border: '1px solid #dce5e0', borderRadius: 6 }, children: [_jsx("option", { value: "acp", children: "ACP (JSON-RPC over stdio)" }), _jsx("option", { value: "ndjson", children: "NDJSON \u7ED3\u6784\u5316\u6D41" }), _jsx("option", { value: "plain-text", children: "Plain-text \u7EAF\u6587\u672C\u884C\u6D41\u515C\u5E95" })] })] }), _jsxs("div", { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }, children: [_jsx("button", { type: "button", onClick: () => setCustomModalOpen(false), style: outlineBtnStyle, children: "\u53D6\u6D88" }), _jsx("button", { type: "button", "data-testid": "custom-save-btn", onClick: () => void handleAddCustomAgent(), style: primaryBtnStyle, children: "\u4FDD\u5B58\u5E76\u63A2\u6D4B" })] })] })] }) }))] }));
}
const outlineBtnStyle = {
    padding: '4px 10px',
    borderRadius: 8,
    border: '1px solid #dce5e0',
    background: '#ffffff',
    color: '#1b302d',
    fontSize: 12,
    cursor: 'pointer',
};
const primaryBtnStyle = {
    padding: '4px 12px',
    borderRadius: 8,
    border: 0,
    background: '#11654f',
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
};
//# sourceMappingURL=LocalAgentsPage.js.map