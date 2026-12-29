import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useMemo, useState } from 'react';
import { getAgentModelSuggestions, getNativeModelConfigInfo, normalizeConfiguredModel, } from '../shared/models.js';
import { getAgentBrandToken, } from '../shared/protocol.js';
import { defaultTranslator } from './i18n.js';
function classifyModelGroup(modelId, userPresetSet) {
    if (userPresetSet.has(modelId))
        return '已自定义添加';
    if (modelId.includes('/')) {
        return modelId.split('/')[0];
    }
    if (modelId.includes(':')) {
        return modelId.split(':')[0];
    }
    const lower = modelId.toLowerCase();
    if (lower.startsWith('claude') || lower === 'sonnet' || lower === 'opus' || lower === 'haiku')
        return 'Claude';
    if (lower.startsWith('gpt') || /^o[134](?:-|$)/.test(lower))
        return 'OpenAI / GPT';
    if (lower.startsWith('gemini'))
        return 'Gemini';
    if (lower.startsWith('glm'))
        return 'GLM';
    if (lower.startsWith('deepseek'))
        return 'DeepSeek';
    if (lower.startsWith('kimi'))
        return 'Kimi';
    if (lower.startsWith('minimax'))
        return 'MiniMax';
    if (lower.startsWith('qwen'))
        return 'Qwen';
    if (lower.startsWith('doubao'))
        return 'Doubao';
    if (lower.startsWith('composer'))
        return 'Cursor';
    return '其他模型';
}
export function groupModelsForDisplay(models, userPresetSet) {
    const buckets = new Map();
    for (const m of models) {
        const grp = classifyModelGroup(m, userPresetSet);
        const list = buckets.get(grp);
        if (list)
            list.push(m);
        else
            buckets.set(grp, [m]);
    }
    return [...buckets.entries()].map(([label, list]) => ({ label, models: list }));
}
/**
 * Clean, scannable two-tab modal for configuring a local agent's default model
 * (supports 40+ models cleanly via search + grouped vertical list) and launching
 * native CLI / Desktop configuration & login flows.
 */
export function ModelConfigModal(props) {
    const t = props.t ?? defaultTranslator;
    const { agent, discovered } = props;
    const [tab, setTab] = useState(props.initialTab ?? 'models');
    const [searchOrCustom, setSearchOrCustom] = useState('');
    const isLoggedIn = agent.state === 'ready';
    const tok = getAgentBrandToken(agent.id);
    const nativeInfo = discovered?.nativeConfig ?? getNativeModelConfigInfo(agent.id);
    const userPresetSet = useMemo(() => new Set(props.userPresets), [props.userPresets]);
    const allCandidates = useMemo(() => getAgentModelSuggestions(agent.id, props.userPresets, discovered?.nativeDefaultModel ?? agent.defaultModel, props.activeModel, discovered?.models), [agent.id, props.userPresets, discovered?.nativeDefaultModel, discovered?.models, agent.defaultModel, props.activeModel]);
    const trimmedInput = searchOrCustom.trim();
    const lowerQuery = trimmedInput.toLowerCase();
    const filteredModels = useMemo(() => {
        if (!lowerQuery)
            return allCandidates;
        return allCandidates.filter(m => m.toLowerCase().includes(lowerQuery));
    }, [allCandidates, lowerQuery]);
    const groupedModels = useMemo(() => groupModelsForDisplay(filteredModels, userPresetSet), [filteredModels, userPresetSet]);
    const showGroupHeaders = groupedModels.length > 1 || filteredModels.length >= 6;
    const cleanCustomCandidate = normalizeConfiguredModel(trimmedInput);
    const exactExists = cleanCustomCandidate
        ? allCandidates.some(m => m.toLowerCase() === cleanCustomCandidate.toLowerCase())
        : true;
    const canAddCustom = Boolean(cleanCustomCandidate && !exactExists);
    const hasConfigFile = nativeInfo.configPath.startsWith('~/');
    const effectiveLabel = props.activeModel ?? t('modelFollowDefault');
    const handleAddCustom = async () => {
        if (!cleanCustomCandidate)
            return;
        await props.onAddCustomModel(agent.id, cleanCustomCandidate);
        setSearchOrCustom('');
    };
    return (_jsx("div", { role: "dialog", "aria-modal": "true", "aria-label": `${agent.displayName} ${t('modelConfigTitle')}`, "data-testid": "model-config-modal", onClick: props.onClose, style: {
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.45)',
            backdropFilter: 'blur(2px)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 55,
            padding: 16,
        }, children: _jsxs("div", { onClick: e => e.stopPropagation(), style: {
                boxSizing: 'border-box',
                width: 520,
                maxWidth: '100%',
                maxHeight: '86vh',
                background: '#ffffff',
                borderRadius: 16,
                border: '1px solid #e2e8f0',
                boxShadow: '0 24px 48px rgba(15, 23, 42, 0.18)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                fontFamily: 'inherit',
            }, children: [_jsxs("div", { style: {
                        padding: '16px 20px 12px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 12,
                    }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }, children: [_jsx("div", { "aria-hidden": "true", style: {
                                        width: 34,
                                        height: 34,
                                        borderRadius: 10,
                                        background: tok.soft,
                                        color: tok.accent,
                                        border: `1px solid ${tok.line}`,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        fontSize: 15,
                                        fontWeight: 700,
                                        flexShrink: 0,
                                    }, children: tok.mark }), _jsxs("div", { style: { minWidth: 0 }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }, children: [_jsx("h3", { style: { margin: 0, fontSize: 15.5, fontWeight: 700, color: '#0f172a' }, children: agent.displayName }), _jsx("span", { "data-testid": "model-modal-active-badge", style: {
                                                        fontSize: 11,
                                                        fontWeight: 600,
                                                        padding: '2px 8px',
                                                        borderRadius: 999,
                                                        background: props.activeModel ? '#ecfdf5' : '#f1f5f9',
                                                        color: props.activeModel ? '#047857' : '#475569',
                                                        maxWidth: 200,
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis',
                                                        whiteSpace: 'nowrap',
                                                    }, children: effectiveLabel })] }), _jsx("div", { style: { fontSize: 11.5, color: '#64748b', marginTop: 2 }, children: props.discoveringModels
                                                ? t('modelDiscovering')
                                                : discovered?.nativeDefaultModel
                                                    ? `${t('modelNativeDetected')}: ${discovered.nativeDefaultModel}`
                                                    : nativeInfo.interactiveHint })] })] }), _jsx("button", { type: "button", "aria-label": t('closeDrawer'), "data-testid": "close-model-modal-btn", onClick: props.onClose, style: {
                                width: 28,
                                height: 28,
                                borderRadius: 8,
                                border: '1px solid #e2e8f0',
                                background: '#f8fafc',
                                color: '#64748b',
                                fontSize: 13,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                            }, children: "\u2715" })] }), _jsxs("div", { role: "tablist", style: {
                        padding: '0 20px 12px',
                        borderBottom: '1px solid #f1f5f9',
                        display: 'flex',
                        gap: 6,
                    }, children: [_jsxs("button", { type: "button", role: "tab", "aria-selected": tab === 'models', "data-testid": "model-modal-tab-models", onClick: () => setTab('models'), style: {
                                ...segTabStyle,
                                background: tab === 'models' ? '#0f766e' : '#f1f5f9',
                                color: tab === 'models' ? '#ffffff' : '#475569',
                            }, children: [_jsx("span", { children: t('modelTabSelect') }), _jsx("span", { style: {
                                        fontSize: 10.5,
                                        padding: '0 6px',
                                        borderRadius: 999,
                                        background: tab === 'models' ? 'rgba(255,255,255,0.22)' : '#e2e8f0',
                                        color: tab === 'models' ? '#ffffff' : '#64748b',
                                    }, children: allCandidates.length })] }), _jsx("button", { type: "button", role: "tab", "aria-selected": tab === 'native', "data-testid": "model-modal-tab-native", onClick: () => setTab('native'), style: {
                                ...segTabStyle,
                                background: tab === 'native' ? '#0f766e' : '#f1f5f9',
                                color: tab === 'native' ? '#ffffff' : '#475569',
                            }, children: t('modelNativeSection') })] }), tab === 'models' ? (_jsxs("div", { style: { padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0, flex: 1 }, children: [_jsxs("div", { style: { display: 'flex', gap: 8, alignItems: 'center' }, children: [_jsxs("div", { style: {
                                        flex: 1,
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 8,
                                        padding: '0 10px',
                                        borderRadius: 9,
                                        border: '1px solid #cbd5e1',
                                        background: '#f8fafc',
                                    }, children: [_jsx("span", { "aria-hidden": "true", style: { fontSize: 12.5, color: '#94a3b8' }, children: "\uD83D\uDD0D" }), _jsx("input", { type: "text", "data-testid": "custom-model-input", value: searchOrCustom, onChange: e => setSearchOrCustom(e.target.value), onKeyDown: e => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    if (canAddCustom) {
                                                        void handleAddCustom();
                                                    }
                                                    else if (filteredModels.length === 1) {
                                                        void props.onSelectModel(agent.id, filteredModels[0]);
                                                    }
                                                }
                                            }, placeholder: t('modelSearchOrAddPlaceholder'), style: {
                                                flex: 1,
                                                border: 0,
                                                outline: 'none',
                                                background: 'transparent',
                                                padding: '8px 0',
                                                fontSize: 12.5,
                                                color: '#0f172a',
                                            } }), searchOrCustom && (_jsx("button", { type: "button", "aria-label": "Clear", onClick: () => setSearchOrCustom(''), style: { border: 0, background: 'transparent', color: '#94a3b8', cursor: 'pointer', fontSize: 11.5 }, children: "\u2715" }))] }), canAddCustom && (_jsxs("button", { type: "button", "data-testid": "add-custom-model-btn", onClick: () => void handleAddCustom(), style: {
                                        padding: '8px 12px',
                                        borderRadius: 9,
                                        border: 0,
                                        background: '#0f766e',
                                        color: '#ffffff',
                                        fontSize: 12,
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        whiteSpace: 'nowrap',
                                        flexShrink: 0,
                                    }, children: ["+ ", t('modelAddAndUse')] }))] }), !lowerQuery && (_jsxs("button", { type: "button", "data-testid": "model-option-auto", onClick: () => void props.onSelectModel(agent.id, undefined), style: {
                                width: '100%',
                                textAlign: 'left',
                                padding: '10px 12px',
                                borderRadius: 10,
                                border: !props.activeModel ? '1.5px solid #0f766e' : '1px solid #e2e8f0',
                                background: !props.activeModel ? '#f0fdfa' : '#ffffff',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 10,
                            }, children: [_jsxs("div", { style: { minWidth: 0 }, children: [_jsx("div", { style: { fontSize: 13, fontWeight: 650, color: !props.activeModel ? '#0f766e' : '#0f172a' }, children: t('modelFollowDefault') }), _jsx("div", { style: { fontSize: 11.5, color: '#64748b', marginTop: 2 }, children: discovered?.nativeDefaultModel
                                                ? `沿用本机默认（${discovered.nativeDefaultModel}），不强制传 --model`
                                                : '沿用该智能体本机默认配置，不强制传 --model' })] }), _jsx("span", { "aria-hidden": "true", style: {
                                        width: 18,
                                        height: 18,
                                        borderRadius: '50%',
                                        border: !props.activeModel ? '5px solid #0f766e' : '1.5px solid #cbd5e1',
                                        background: '#ffffff',
                                        boxSizing: 'border-box',
                                        flexShrink: 0,
                                    } })] })), _jsx("div", { "data-testid": "model-grouped-list", style: {
                                flex: 1,
                                minHeight: 120,
                                maxHeight: 270,
                                overflowY: 'auto',
                                border: '1px solid #e2e8f0',
                                borderRadius: 10,
                                background: '#ffffff',
                            }, children: filteredModels.length === 0 ? (_jsxs("div", { style: { padding: '20px 14px', textAlign: 'center', fontSize: 12, color: '#64748b' }, children: [_jsx("div", { children: "\u672A\u627E\u5230\u5339\u914D\u7684\u9884\u8BBE\u6A21\u578B" }), canAddCustom && (_jsxs("div", { style: { marginTop: 6, color: '#0f766e', fontWeight: 500 }, children: ["\u6309\u56DE\u8F66\u6216\u70B9\u51FB\u53F3\u4E0A\u89D2\u300C+ ", t('modelAddAndUse'), "\u300D\u76F4\u63A5\u4F7F\u7528 ", _jsx("code", { children: cleanCustomCandidate })] }))] })) : (groupedModels.map((group, gIdx) => (_jsxs("div", { children: [showGroupHeaders && (_jsxs("div", { style: {
                                            position: 'sticky',
                                            top: 0,
                                            padding: '5px 12px',
                                            background: '#f8fafc',
                                            borderTop: gIdx === 0 ? 0 : '1px solid #f1f5f9',
                                            borderBottom: '1px solid #f1f5f9',
                                            fontSize: 11,
                                            fontWeight: 650,
                                            color: '#64748b',
                                            letterSpacing: '0.02em',
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                        }, children: [_jsx("span", { children: group.label }), _jsx("span", { style: { color: '#94a3b8', fontWeight: 500 }, children: group.models.length })] })), group.models.map((modelId, idx) => {
                                        const selected = props.activeModel === modelId;
                                        const isUserCustom = userPresetSet.has(modelId);
                                        const isNativeDefault = discovered?.nativeDefaultModel === modelId;
                                        return (_jsxs("div", { style: {
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                borderBottom: idx === group.models.length - 1 ? 0 : '1px solid #f8fafc',
                                                background: selected ? '#f0fdfa' : '#ffffff',
                                            }, children: [_jsxs("button", { type: "button", "data-testid": `model-option-${modelId}`, onClick: () => void props.onSelectModel(agent.id, modelId), style: {
                                                        flex: 1,
                                                        minWidth: 0,
                                                        border: 0,
                                                        background: 'transparent',
                                                        padding: '8px 12px',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: 9,
                                                        cursor: 'pointer',
                                                        textAlign: 'left',
                                                    }, children: [_jsx("span", { "aria-hidden": "true", style: {
                                                                width: 15,
                                                                height: 15,
                                                                borderRadius: '50%',
                                                                border: selected ? '4.5px solid #0f766e' : '1.5px solid #cbd5e1',
                                                                background: '#ffffff',
                                                                boxSizing: 'border-box',
                                                                flexShrink: 0,
                                                            } }), _jsx("code", { title: modelId, style: {
                                                                fontSize: 12.5,
                                                                fontWeight: selected ? 650 : 500,
                                                                color: selected ? '#0f766e' : '#1e293b',
                                                                overflow: 'hidden',
                                                                textOverflow: 'ellipsis',
                                                                whiteSpace: 'nowrap',
                                                                flex: 1,
                                                            }, children: modelId }), isNativeDefault && (_jsx("span", { style: tinyBadgeStyle('#eff6ff', '#1d4ed8'), children: "\u672C\u673A\u9ED8\u8BA4" })), isUserCustom && (_jsx("span", { style: tinyBadgeStyle('#f1f5f9', '#475569'), children: "\u81EA\u5B9A\u4E49" }))] }), isUserCustom && (_jsx("button", { type: "button", "aria-label": `Remove ${modelId}`, "data-testid": `model-remove-${modelId}`, onClick: () => void props.onRemoveCustomModel(agent.id, modelId), style: {
                                                        border: 0,
                                                        background: 'transparent',
                                                        color: '#94a3b8',
                                                        cursor: 'pointer',
                                                        padding: '6px 12px 6px 4px',
                                                        fontSize: 11.5,
                                                        flexShrink: 0,
                                                    }, children: "\u2715" }))] }, modelId));
                                    })] }, group.label)))) })] })) : (
                /* Tab 2: Native Setup & Account Sign-In */
                _jsxs("div", { "data-testid": "native-model-config-box", style: { padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto' }, children: [_jsx("div", { style: { fontSize: 12, color: '#64748b', lineHeight: 1.5 }, children: nativeInfo.summaryZh }), _jsxs("div", { "data-testid": "native-login-row", style: {
                                ...actionRowStyle,
                                background: isLoggedIn ? '#f0fdf4' : '#fffbeb',
                                borderColor: isLoggedIn ? '#bbf7d0' : '#fde68a',
                            }, children: [_jsxs("div", { style: { minWidth: 0, flex: 1 }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }, children: [_jsx("span", { style: { fontSize: 13, fontWeight: 600, color: '#0f172a' }, children: isLoggedIn ? '账号状态' : '账号登录' }), _jsx("span", { "data-testid": "native-login-status-badge", style: {
                                                        fontSize: 10.5,
                                                        fontWeight: 650,
                                                        padding: '1px 7px',
                                                        borderRadius: 999,
                                                        background: isLoggedIn ? '#dcfce7' : '#fef3c7',
                                                        color: isLoggedIn ? '#15803d' : '#b45309',
                                                    }, children: isLoggedIn ? '✓ 已登录' : '未登录' })] }), _jsx("div", { style: { fontSize: 11.5, color: isLoggedIn ? '#166534' : '#92400e', opacity: 0.9, marginTop: 2 }, children: isLoggedIn
                                                ? '当前账号已认证可用，如需更换账号可点击右侧切换'
                                                : (agent.loginHint || '调起本机 CLI / 浏览器完成登录授权') })] }), _jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }, children: [props.onRefreshStatus && (_jsx("button", { type: "button", "data-testid": "refresh-login-status-btn", disabled: props.refreshingStatus, onClick: () => void props.onRefreshStatus?.(agent), style: {
                                                ...actionBtnStyle,
                                                opacity: props.refreshingStatus ? 0.7 : 1,
                                                cursor: props.refreshingStatus ? 'wait' : 'pointer',
                                            }, children: props.refreshingStatus ? '探测中…' : '↻ 刷新状态' })), _jsx("button", { type: "button", "data-testid": "launch-native-login-btn", disabled: props.launchingNativeConfig, onClick: () => void props.onLaunchNativeLogin(agent), style: isLoggedIn
                                                ? actionBtnStyle
                                                : {
                                                    padding: '6px 13px',
                                                    borderRadius: 8,
                                                    border: 0,
                                                    background: '#d97706',
                                                    color: '#ffffff',
                                                    fontSize: 12,
                                                    fontWeight: 600,
                                                    cursor: 'pointer',
                                                    whiteSpace: 'nowrap',
                                                    flexShrink: 0,
                                                }, children: isLoggedIn ? '切换账号' : '去登录' })] })] }), hasConfigFile && (_jsxs("div", { style: actionRowStyle, children: [_jsxs("div", { style: { minWidth: 0, flex: 1 }, children: [_jsx("div", { style: { fontSize: 13, fontWeight: 600, color: '#0f172a' }, children: t('modelOpenConfigFile') }), _jsx("div", { style: { fontSize: 11.5, color: '#64748b', marginTop: 2, fontFamily: 'ui-monospace, Menlo, monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, children: nativeInfo.configPath })] }), _jsx("button", { type: "button", "data-testid": "launch-native-model-file", disabled: props.launchingNativeConfig, onClick: () => void props.onLaunchNativeConfig(agent, 'config-file'), style: actionBtnStyle, children: "\u6253\u5F00\u6587\u4EF6" })] })), _jsxs("div", { style: {
                                ...actionRowStyle,
                                background: '#f5f3ff',
                                borderColor: '#ddd6fe',
                            }, children: [_jsxs("div", { style: { minWidth: 0, flex: 1 }, children: [_jsxs("div", { style: { fontSize: 13, fontWeight: 650, color: '#4338ca' }, children: ["\u2728 ", t('modelGuideViaAgent')] }), _jsx("div", { style: { fontSize: 11.5, color: '#4f46e5', opacity: 0.85, marginTop: 2 }, children: "\u8F6C\u4EA4 DSH \u4E3B\u667A\u80FD\u4F53\u81EA\u52A8\u67E5\u770B\u53EF\u7528\u6A21\u578B\u5E76\u5E2E\u4F60\u4FEE\u6539\u539F\u751F\u914D\u7F6E" })] }), _jsx("button", { type: "button", "data-testid": "guide-native-model-agent", onClick: () => void props.onGuideViaAgent(agent), style: {
                                        padding: '6px 12px',
                                        borderRadius: 8,
                                        border: 0,
                                        background: '#4338ca',
                                        color: '#ffffff',
                                        fontSize: 12,
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        whiteSpace: 'nowrap',
                                        flexShrink: 0,
                                    }, children: "\u53D1\u8D77\u5BF9\u8BDD \u2192" })] }), props.notice && (_jsx("div", { "data-testid": "native-model-config-notice", role: "status", style: {
                                padding: '8px 11px',
                                borderRadius: 9,
                                fontSize: 12,
                                lineHeight: 1.45,
                                background: props.notice.tone === 'success' ? '#ecfdf5' : '#fffbeb',
                                color: props.notice.tone === 'success' ? '#065f46' : '#92400e',
                                border: props.notice.tone === 'success' ? '1px solid #a7f3d0' : '1px solid #fde68a',
                            }, children: props.notice.text }))] })), _jsxs("div", { style: {
                        padding: '11px 20px',
                        background: '#f8fafc',
                        borderTop: '1px solid #f1f5f9',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                    }, children: [tab === 'models' ? (_jsx("button", { type: "button", onClick: () => setTab('native'), style: {
                                border: 0,
                                background: 'transparent',
                                color: '#0f766e',
                                fontSize: 12,
                                fontWeight: 500,
                                cursor: 'pointer',
                                padding: 0,
                            }, children: "\u9700\u8981\u4FEE\u6539\u539F\u751F\u914D\u7F6E\u6216\u5207\u6362\u8D26\u53F7\uFF1F\u2192" })) : (_jsx("button", { type: "button", onClick: () => setTab('models'), style: {
                                border: 0,
                                background: 'transparent',
                                color: '#64748b',
                                fontSize: 12,
                                fontWeight: 500,
                                cursor: 'pointer',
                                padding: 0,
                            }, children: "\u2190 \u8FD4\u56DE\u9009\u62E9\u6A21\u578B" })), _jsx("button", { type: "button", onClick: props.onClose, style: {
                                padding: '5px 14px',
                                borderRadius: 8,
                                border: '1px solid #cbd5e1',
                                background: '#ffffff',
                                color: '#0f172a',
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: 'pointer',
                            }, children: "\u5B8C\u6210" })] })] }) }));
}
function tinyBadgeStyle(bg, fg) {
    return {
        fontSize: 10.5,
        fontWeight: 600,
        padding: '1px 6px',
        borderRadius: 999,
        background: bg,
        color: fg,
        flexShrink: 0,
    };
}
const segTabStyle = {
    padding: '5px 12px',
    borderRadius: 8,
    border: 0,
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
};
const actionRowStyle = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: '11px 13px',
    borderRadius: 11,
    border: '1px solid #e2e8f0',
    background: '#ffffff',
};
const actionBtnStyle = {
    padding: '6px 12px',
    borderRadius: 8,
    border: '1px solid #cbd5e1',
    background: '#f8fafc',
    color: '#0f172a',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
};
//# sourceMappingURL=ModelConfigModal.js.map