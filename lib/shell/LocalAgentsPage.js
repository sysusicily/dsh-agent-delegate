import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from 'react';
import { getAgentModelSuggestions, getNativeModelConfigInfo, normalizeConfiguredModel, } from '../shared/models.js';
import { DEFAULT_LOCAL_AGENT_SETTINGS, getAgentBrandToken, STATUS_TOKENS, } from '../shared/protocol.js';
import { DiffDrawer } from './DiffDrawer.js';
import { defaultTranslator } from './i18n.js';
import { buildAgentInstallTaskPrompt, buildAgentLoginTaskPrompt, buildAgentModelConfigPrompt, } from './install-prompts.js';
import { ModelConfigModal } from './ModelConfigModal.js';
const AGENTS_VIEW_CACHE_KEY = 'dsh-agent-delegate:agents-view-cache:v1';
const memoryCacheByApi = new WeakMap();
function readCachedAgentsView(api) {
    const fromMem = memoryCacheByApi.get(api);
    if (fromMem && fromMem.agents.length > 0)
        return fromMem;
    try {
        if (typeof window === 'undefined' || !window.localStorage)
            return undefined;
        const raw = window.localStorage.getItem(AGENTS_VIEW_CACHE_KEY);
        if (!raw)
            return undefined;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.agents) && parsed.agents.length > 0 && typeof parsed.probedAt === 'string') {
            return {
                probedAt: parsed.probedAt,
                agents: parsed.agents,
                settings: parsed.settings,
            };
        }
    }
    catch {
        // Ignore storage read errors
    }
    return undefined;
}
function writeCachedAgentsView(api, snapshot) {
    if (snapshot.agents.length === 0)
        return;
    memoryCacheByApi.set(api, snapshot);
    try {
        if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.setItem(AGENTS_VIEW_CACHE_KEY, JSON.stringify(snapshot));
        }
    }
    catch {
        // Ignore storage quota/access errors
    }
}
export function clearLocalAgentsViewCache() {
    try {
        if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.removeItem(AGENTS_VIEW_CACHE_KEY);
        }
    }
    catch {
        // Ignore storage errors
    }
}
function statusChipStyle(state, t) {
    switch (state) {
        case 'ready':
            return { label: t('statusReady'), dot: '#10b981', bg: '#ecfdf5', fg: '#047857' };
        case 'needs-auth':
            return { label: t('statusNeedsAuth'), dot: '#f59e0b', bg: '#fffbeb', fg: '#b45309' };
        case 'not-installed':
            return { label: t('statusNotInstalled'), dot: '#94a3b8', bg: '#f1f5f9', fg: '#64748b' };
        case 'unavailable':
            return { label: t('statusUnavailable'), dot: '#ef4444', bg: '#fef2f2', fg: '#b91c1c' };
    }
}
function protocolBadge(tier, t) {
    switch (tier) {
        case 'bundled-acp':
            return { label: t('bridgeBundled'), bg: '#eef2ff', fg: '#4338ca' };
        case 'managed-acp':
            return { label: t('bridgeManaged'), bg: '#eff6ff', fg: '#1d4ed8' };
        case 'native-fallback':
            return { label: t('bridgeNative'), bg: '#f8fafc', fg: '#475569' };
    }
}
function mentionHandle(agentId) {
    return `@${agentId.startsWith('custom:') ? agentId.slice('custom:'.length) : agentId}`;
}
function formatCleanVersion(version) {
    if (!version)
        return undefined;
    const trimmed = version.trim();
    if (!trimmed)
        return undefined;
    const semver = trimmed.match(/\bv?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/);
    if (semver)
        return `v${semver[1]}`;
    return trimmed.startsWith('v') ? trimmed : `v${trimmed}`;
}
function shortenPath(fullPath) {
    const normalized = fullPath.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~');
    if (normalized.length <= 44)
        return normalized;
    const parts = normalized.split('/');
    if (parts.length <= 3)
        return normalized;
    return `${parts[0]}/${parts[1]}/…/${parts.slice(-2).join('/')}`;
}
const STATE_SORT_ORDER = {
    ready: 0,
    'needs-auth': 1,
    unavailable: 2,
    'not-installed': 3,
};
export function LocalAgentsPage(props) {
    const t = props.t ?? defaultTranslator;
    const { api } = props;
    const initialCache = useMemo(() => readCachedAgentsView(api), [api]);
    const [agents, setAgents] = useState(() => initialCache?.agents ?? []);
    const [initialLoading, setInitialLoading] = useState(() => !initialCache || initialCache.agents.length === 0);
    const [probedAt, setProbedAt] = useState(() => initialCache?.probedAt ?? '');
    const [probing, setProbing] = useState(false);
    const [settings, setSettings] = useState(() => initialCache?.settings ?? DEFAULT_LOCAL_AGENT_SETTINGS);
    const [runs, setRuns] = useState([]);
    const [filter, setFilter] = useState('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [installingBridgeId, setInstallingBridgeId] = useState(null);
    const [installingAgentId, setInstallingAgentId] = useState(null);
    const [testingAgentIds, setTestingAgentIds] = useState({});
    const [testFeedback, setTestFeedback] = useState({});
    const [toast, setToast] = useState(null);
    const [editingPolicy, setEditingPolicy] = useState(false);
    const [customModalOpen, setCustomModalOpen] = useState(false);
    const [modelModalAgent, setModelModalAgent] = useState(null);
    const [modelModalInitialTab, setModelModalInitialTab] = useState('models');
    const [discoveringModels, setDiscoveringModels] = useState(false);
    const [discoveredByAgent, setDiscoveredByAgent] = useState({});
    const [launchingNativeConfig, setLaunchingNativeConfig] = useState(false);
    const [pendingLoginAgentId, setPendingLoginAgentId] = useState(null);
    const [modalNotice, setModalNotice] = useState(null);
    const [drawerSnapshot, setDrawerSnapshot] = useState(null);
    const [drawerFocusFile, setDrawerFocusFile] = useState(undefined);
    const [expandedAgentIds, setExpandedAgentIds] = useState({});
    const [customForm, setCustomForm] = useState({
        id: '',
        displayName: '',
        command: '',
        args: '',
        protocol: 'acp',
        defaultModel: '',
        installHint: '',
    });
    const notify = (text, tone = 'info') => {
        setToast({ text, tone });
        setTimeout(() => setToast(prev => (prev?.text === text ? null : prev)), 3600);
    };
    const refreshRunsOnly = async () => {
        try {
            const runList = await api.listLocalAgentRuns();
            setRuns(runList);
        }
        catch {
            // Non-fatal background run-list refresh error
        }
    };
    const refreshAll = async (force = false) => {
        setProbing(true);
        try {
            // Load fast metadata (config + persisted run history) immediately without waiting
            // for live connectivity probes to finish, so Run History renders right away.
            const cfgPromise = api.getLocalAgentConfig().then(cfg => {
                setSettings(cfg);
                return cfg;
            });
            const runsPromise = api.listLocalAgentRuns().then(runList => {
                setRuns(runList);
                return runList;
            });
            const probePromise = api.probeLocalAgents(force).then(report => {
                setAgents(report.agents);
                setProbedAt(report.probedAt);
                return report;
            });
            const [report, cfg] = await Promise.all([probePromise, cfgPromise, runsPromise]);
            writeCachedAgentsView(api, { probedAt: report.probedAt, agents: report.agents, settings: cfg });
        }
        finally {
            setProbing(false);
            setInitialLoading(false);
        }
    };
    const handleTestSingleAgent = async (agent, options) => {
        if (testingAgentIds[agent.id])
            return undefined;
        const useLiveTest = options?.liveTest ?? true;
        setTestingAgentIds(prev => ({ ...prev, [agent.id]: true }));
        try {
            let updated;
            if (useLiveTest && api.testLocalAgent) {
                updated = await api.testLocalAgent(agent.id);
            }
            else if (api.probeLocalAgent) {
                updated = await api.probeLocalAgent(agent.id);
            }
            else {
                const report = await api.probeLocalAgents(true);
                updated = report.agents.find(a => a.id === agent.id);
            }
            if (updated) {
                const nextStatus = updated;
                // Update ONLY this row in place so the list never flashes or re-mounts
                setAgents(prev => {
                    const next = prev.map(a => (a.id === nextStatus.id ? nextStatus : a));
                    writeCachedAgentsView(api, { probedAt: nextStatus.probedAt, agents: next, settings });
                    return next;
                });
                setModelModalAgent(prev => (prev && prev.id === nextStatus.id ? nextStatus : prev));
                const ok = nextStatus.state === 'ready';
                if (ok && pendingLoginAgentId === nextStatus.id) {
                    setPendingLoginAgentId(null);
                }
                const failLabel = nextStatus.state === 'needs-auth'
                    ? (nextStatus.diagnostic || '未登录或登录已过期，请先完成登录')
                    : (nextStatus.diagnostic || t('testFailed'));
                const feedback = {
                    ok,
                    latencyMs: nextStatus.latencyMs,
                    message: ok ? t('testPassed') : failLabel,
                };
                setTestFeedback(prev => ({ ...prev, [agent.id]: feedback }));
                if (!ok && useLiveTest) {
                    notify(`${nextStatus.displayName} 实测未通过：${failLabel}`, 'warn');
                }
                setTimeout(() => {
                    setTestFeedback(prev => (prev[agent.id] === feedback ? { ...prev, [agent.id]: undefined } : prev));
                }, ok ? 4000 : 8000);
                return nextStatus;
            }
            return undefined;
        }
        catch (err) {
            const feedback = {
                ok: false,
                latencyMs: 0,
                message: err instanceof Error ? err.message : t('testFailed'),
            };
            setTestFeedback(prev => ({ ...prev, [agent.id]: feedback }));
            setTimeout(() => {
                setTestFeedback(prev => (prev[agent.id] === feedback ? { ...prev, [agent.id]: undefined } : prev));
            }, 8000);
            return undefined;
        }
        finally {
            setTestingAgentIds(prev => {
                const next = { ...prev };
                delete next[agent.id];
                return next;
            });
        }
    };
    const handleRefreshAgentStatusFromModal = async (agent) => {
        const updated = await handleTestSingleAgent(agent, { liveTest: false });
        if (!updated)
            return;
        if (updated.state === 'ready') {
            const msg = `${updated.displayName} 登录状态已更新为「已就绪」`;
            setModalNotice({ tone: 'success', text: msg });
            notify(msg, 'success');
        }
        else if (updated.state === 'needs-auth') {
            setModalNotice({ tone: 'warn', text: `仍未检测到 ${updated.displayName} 的有效登录凭证，请确认浏览器授权已完成并等待终端提示成功后重试。` });
        }
        else {
            setModalNotice({ tone: 'warn', text: updated.diagnostic || `${updated.displayName} 当前不可用` });
        }
    };
    useEffect(() => {
        // Use the Host's live-verified probe cache on returning visits instead of re-running
        // full live LLM probes on every tab switch; clicking 「刷新状态」 triggers `refreshAll(true)`.
        void refreshAll(false);
    }, []);
    // Keep run history fresh when returning from a chat delegation session
    useEffect(() => {
        if (typeof window === 'undefined')
            return;
        const onFocusOrVisible = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden')
                return;
            void refreshRunsOnly();
        };
        window.addEventListener('focus', onFocusOrVisible);
        document.addEventListener('visibilitychange', onFocusOrVisible);
        return () => {
            window.removeEventListener('focus', onFocusOrVisible);
            document.removeEventListener('visibilitychange', onFocusOrVisible);
        };
    }, [api]);
    // Auto-reprobe the agent when the user returns to this window after completing external login
    useEffect(() => {
        if (!pendingLoginAgentId || typeof window === 'undefined')
            return;
        let checking = false;
        const recheckOnReturn = () => {
            if (checking)
                return;
            const target = agents.find(a => a.id === pendingLoginAgentId);
            if (!target)
                return;
            checking = true;
            void handleTestSingleAgent(target, { liveTest: false })
                .then(updated => {
                if (updated?.state === 'ready') {
                    const msg = `${updated.displayName} 登录已生效，现在可以直接使用`;
                    setModalNotice(prev => (modelModalAgent?.id === updated.id ? { tone: 'success', text: msg } : prev));
                    notify(msg, 'success');
                }
            })
                .finally(() => {
                checking = false;
            });
        };
        const onVisibilityChange = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
                recheckOnReturn();
            }
        };
        window.addEventListener('focus', recheckOnReturn);
        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => {
            window.removeEventListener('focus', recheckOnReturn);
            document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    }, [pendingLoginAgentId, agents, modelModalAgent?.id]);
    const handoffToAgentChat = async (prompt, fallbackNotice) => {
        if (props.onStartChatTask) {
            const res = await props.onStartChatTask(prompt, { autoSubmit: true });
            notify(res?.message || fallbackNotice, 'info');
            return;
        }
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(prompt);
        }
        notify(fallbackNotice, 'info');
    };
    const handleInstallAgent = async (agent) => {
        // Non-direct agents (desktop installers / interactive curl scripts) jump straight into DSH Agent chat
        if (agent.installMode === 'agent-chat' || !api.installLocalAgent) {
            const prompt = buildAgentInstallTaskPrompt(agent);
            await handoffToAgentChat(prompt, `已跳转至 DSH 对话，由智能体为您安装 ${agent.displayName}`);
            return;
        }
        setInstallingAgentId(agent.id);
        notify(`正在安装 ${agent.displayName}，请稍候…`, 'info');
        try {
            const res = await api.installLocalAgent(agent.id);
            if (res.ok) {
                notify(`${agent.displayName} 安装完成，正在重新探测…`, 'success');
                await refreshAll(true);
            }
            else {
                // Automatic fallback to DSH Agent chat when direct install cannot succeed
                const prompt = buildAgentInstallTaskPrompt(agent, res.error);
                await handoffToAgentChat(prompt, `直接安装未成功，已转交 DSH 对话继续安装 ${agent.displayName}`);
            }
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            const prompt = buildAgentInstallTaskPrompt(agent, message);
            await handoffToAgentChat(prompt, `直接安装异常，已转交 DSH 对话处理 ${agent.displayName}`);
        }
        finally {
            setInstallingAgentId(null);
        }
    };
    const handleLoginViaAgent = async (agent) => {
        const prompt = buildAgentLoginTaskPrompt(agent);
        setModelModalAgent(null);
        await handoffToAgentChat(prompt, `已跳转至 DSH 对话引导登录 ${agent.displayName}`);
    };
    const handleLaunchNativeLogin = async (agent) => {
        if (!api.launchLocalAgentLogin) {
            await handleLoginViaAgent(agent);
            return;
        }
        setLaunchingNativeConfig(true);
        try {
            const res = await api.launchLocalAgentLogin(agent.id);
            if (res.ok) {
                setPendingLoginAgentId(agent.id);
                const noticeText = `${res.message}（完成登录切回窗口会自动刷新状态）`;
                setModalNotice({ tone: 'success', text: noticeText });
                notify(res.message, 'success');
            }
            else {
                const prompt = buildAgentLoginTaskPrompt(agent);
                setModelModalAgent(null);
                await handoffToAgentChat(prompt, res.message || `已跳转至 DSH 对话协助登录 ${agent.displayName}`);
            }
        }
        catch {
            await handleLoginViaAgent(agent);
        }
        finally {
            setLaunchingNativeConfig(false);
        }
    };
    const handleInstallBridge = async (agentId) => {
        setInstallingBridgeId(agentId);
        try {
            const res = await api.installLocalAgentBridge(agentId);
            if (res.ok) {
                notify(`已启用 ${agentId} ACP 桥接`, 'success');
            }
            else {
                notify(`ACP 桥接安装失败，继续使用 CLI 模式：${res.error ?? ''}`, 'warn');
            }
            await refreshAll(true);
        }
        finally {
            setInstallingBridgeId(null);
        }
    };
    const handleSavePolicy = async () => {
        const saved = await api.saveLocalAgentConfig(settings);
        setSettings(saved);
        setEditingPolicy(false);
        notify('全局治理策略已保存', 'success');
    };
    const handleAddCustomAgent = async () => {
        const cleanId = customForm.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
        if (!cleanId || !customForm.command.trim()) {
            notify('请填写自定义 Agent ID 与可执行命令', 'warn');
            return;
        }
        const nextCfg = {
            id: cleanId,
            displayName: customForm.displayName.trim() || cleanId,
            command: customForm.command.trim(),
            args: customForm.args.trim() ? customForm.args.trim().split(/\s+/) : undefined,
            protocol: customForm.protocol,
            defaultModel: normalizeConfiguredModel(customForm.defaultModel),
            installHint: customForm.installHint.trim() || undefined,
        };
        const saved = await api.saveLocalAgentConfig({
            customAgents: [...settings.customAgents.filter(c => c.id !== cleanId), nextCfg],
        });
        setSettings(saved);
        setCustomModalOpen(false);
        setCustomForm({ id: '', displayName: '', command: '', args: '', protocol: 'acp', defaultModel: '', installHint: '' });
        notify(`已添加自定义智能体 @${cleanId}`, 'success');
        await refreshAll(true);
    };
    const updateAgentModelState = (agentId, nextSettings) => {
        const nextConfigured = normalizeConfiguredModel(nextSettings.agentModels?.[agentId]);
        setAgents(prev => prev.map(a => a.id === agentId
            ? {
                ...a,
                configuredModel: nextConfigured,
                availableModels: getAgentModelSuggestions(a.id, nextSettings.agentModelPresets?.[a.id], a.defaultModel, nextConfigured),
            }
            : a));
        setModelModalAgent(prev => prev && prev.id === agentId
            ? {
                ...prev,
                configuredModel: nextConfigured,
                availableModels: getAgentModelSuggestions(prev.id, nextSettings.agentModelPresets?.[prev.id], prev.defaultModel, nextConfigured),
            }
            : prev);
    };
    const handleSetAgentModel = async (agentId, model) => {
        const clean = normalizeConfiguredModel(model);
        const nextModels = { ...(settings.agentModels ?? {}) };
        if (clean)
            nextModels[agentId] = clean;
        else
            delete nextModels[agentId];
        const saved = await api.saveLocalAgentConfig({ agentModels: nextModels });
        setSettings(saved);
        updateAgentModelState(agentId, saved);
        notify(clean ? `已将默认模型设为 ${clean}` : '已切换为跟随本机默认模型', 'success');
    };
    const handleAddCustomModelPreset = async (agentId, rawModelId) => {
        const clean = normalizeConfiguredModel(rawModelId);
        if (!clean) {
            notify('请输入有效的模型名称', 'warn');
            return;
        }
        const nextPresets = { ...(settings.agentModelPresets ?? {}) };
        const existing = nextPresets[agentId] ?? [];
        nextPresets[agentId] = existing.includes(clean) ? existing : [clean, ...existing];
        const nextModels = { ...(settings.agentModels ?? {}), [agentId]: clean };
        const saved = await api.saveLocalAgentConfig({
            agentModels: nextModels,
            agentModelPresets: nextPresets,
        });
        setSettings(saved);
        updateAgentModelState(agentId, saved);
        notify(`已添加并启用模型 ${clean}`, 'success');
    };
    const handleRemoveCustomModelPreset = async (agentId, modelToRemove) => {
        const nextPresets = { ...(settings.agentModelPresets ?? {}) };
        const filtered = (nextPresets[agentId] ?? []).filter(m => m !== modelToRemove);
        if (filtered.length > 0)
            nextPresets[agentId] = filtered;
        else
            delete nextPresets[agentId];
        const nextModels = { ...(settings.agentModels ?? {}) };
        if (nextModels[agentId] === modelToRemove) {
            delete nextModels[agentId];
        }
        const saved = await api.saveLocalAgentConfig({
            agentModels: nextModels,
            agentModelPresets: nextPresets,
        });
        setSettings(saved);
        updateAgentModelState(agentId, saved);
    };
    const handleOpenModelModal = (agent, initialTab = 'models') => {
        setModelModalInitialTab(initialTab);
        setModelModalAgent(agent);
        setModalNotice(null);
        if (api.discoverLocalAgentModels) {
            setDiscoveringModels(true);
            void api.discoverLocalAgentModels(agent.id)
                .then(res => {
                setDiscoveredByAgent(prev => ({ ...prev, [agent.id]: res }));
            })
                .catch(() => { })
                .finally(() => setDiscoveringModels(false));
        }
    };
    const handleLaunchNativeModelConfig = async (agent, target) => {
        setModalNotice(null);
        if (!api.launchLocalAgentModelConfig) {
            setModalNotice({ tone: 'warn', text: '当前 Host 未加载原生调起服务，请重启 DSH 或点击「AI 引导配置」。' });
            return;
        }
        setLaunchingNativeConfig(true);
        try {
            const res = await api.launchLocalAgentModelConfig(agent.id, target);
            if (res.ok) {
                setModalNotice({ tone: 'success', text: res.message });
                notify(res.message, 'success');
            }
            else {
                // Show the exact error inline inside the modal instead of silently hijacking into AI chat
                setModalNotice({ tone: 'warn', text: res.message });
                notify(res.message, 'warn');
            }
        }
        catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            const msg = `原生调起失败（${detail}），如需重启加载新插件接口请重启 DSH，或改点「AI 引导配置」。`;
            setModalNotice({ tone: 'warn', text: msg });
            notify(msg, 'warn');
        }
        finally {
            setLaunchingNativeConfig(false);
        }
    };
    const handleGuideModelViaAgent = async (agent) => {
        const nativeInfo = discoveredByAgent[agent.id]?.nativeConfig ?? getNativeModelConfigInfo(agent.id);
        const discoveredModels = discoveredByAgent[agent.id]?.models;
        const prompt = buildAgentModelConfigPrompt(agent, nativeInfo, discoveredModels);
        setModelModalAgent(null);
        await handoffToAgentChat(prompt, `已跳转至 DSH 对话引导配置 ${agent.displayName} 模型`);
    };
    const handleRemoveCustomAgent = async (idOrAgentId) => {
        const cleanId = idOrAgentId.startsWith('custom:') ? idOrAgentId.slice('custom:'.length) : idOrAgentId;
        const saved = await api.saveLocalAgentConfig({
            customAgents: settings.customAgents.filter(c => c.id !== cleanId && `custom:${c.id}` !== idOrAgentId),
        });
        setSettings(saved);
        notify(`已移除自定义智能体 @${cleanId}`, 'info');
        await refreshAll(true);
    };
    const counts = useMemo(() => {
        const c = { all: agents.length, ready: 0, 'needs-auth': 0, 'not-installed': 0, unavailable: 0 };
        for (const a of agents)
            c[a.state]++;
        return c;
    }, [agents]);
    const filteredAgents = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return [...agents]
            .filter(a => {
            if (filter !== 'all' && a.state !== filter)
                return false;
            if (!q)
                return true;
            return (a.displayName.toLowerCase().includes(q) ||
                a.id.toLowerCase().includes(q) ||
                (a.executablePath?.toLowerCase().includes(q) ?? false));
        })
            .sort((a, b) => STATE_SORT_ORDER[a.state] - STATE_SORT_ORDER[b.state]);
    }, [agents, filter, searchQuery]);
    const groupedAgents = useMemo(() => {
        const groups = [
            { state: 'ready', label: t('statusReady'), items: [] },
            { state: 'needs-auth', label: t('statusNeedsAuth'), items: [] },
            { state: 'unavailable', label: t('statusUnavailable'), items: [] },
            { state: 'not-installed', label: t('statusNotInstalled'), items: [] },
        ];
        const byState = new Map(groups.map(g => [g.state, g]));
        for (const agent of filteredAgents) {
            byState.get(agent.state)?.items.push(agent);
        }
        return groups.filter(g => g.items.length > 0);
    }, [filteredAgents, t]);
    const toggleExpandAgent = (agentId) => {
        setExpandedAgentIds(prev => ({ ...prev, [agentId]: !prev[agentId] }));
    };
    const handleOpenDiffDrawer = (snapshot, focusFile) => {
        setDrawerSnapshot(snapshot);
        setDrawerFocusFile(focusFile);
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
    return (_jsxs("div", { "data-testid": "local-agents-page", style: {
            boxSizing: 'border-box',
            width: '100%',
            minHeight: '100%',
            overflowX: 'hidden',
            background: 'var(--dsh-surface-canvas, #f6f8f7)',
            color: 'var(--dsh-text-primary, #0f172a)',
            fontFamily: 'inherit',
        }, children: [_jsx("style", { children: `
        @keyframes dshDelegateSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes dshDelegatePulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
        .dsh-agent-row:hover { background: #f8fafc !important; }
        .dsh-agent-row-grid {
          display: grid;
          grid-template-columns: 206px 72px minmax(220px, 1fr) auto;
          align-items: center;
          column-gap: 14px;
          row-gap: 8px;
          padding: 11px 16px;
          min-width: 0;
        }
        .dsh-agent-row-grid--compact {
          padding: 10px 16px;
        }
        @media (max-width: 960px) {
          .dsh-agent-row-grid {
            grid-template-columns: minmax(180px, 1fr) auto;
          }
          .dsh-agent-col-proto,
          .dsh-agent-col-mid {
            grid-column: 1 / -1;
          }
        }
      ` }), _jsxs("div", { style: {
                    boxSizing: 'border-box',
                    maxWidth: 1120,
                    width: '100%',
                    margin: '0 auto',
                    padding: '22px 24px 36px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 18,
                }, children: [_jsxs("header", { style: {
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'flex-start',
                            flexWrap: 'wrap',
                            gap: 12,
                        }, children: [_jsxs("div", { style: { minWidth: 0, flex: '1 1 280px' }, children: [_jsx("h1", { style: { margin: '0 0 4px', fontSize: 19, fontWeight: 700, letterSpacing: '-0.01em', color: '#0f172a' }, children: t('title') }), _jsxs("p", { style: { margin: 0, fontSize: 12.5, color: '#64748b', lineHeight: 1.5 }, children: [t('subtitle'), probedAt && (_jsx("span", { style: { marginLeft: 8, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, color: '#94a3b8' }, children: probedAt.slice(11, 19) }))] })] }), _jsxs("div", { style: { display: 'flex', gap: 8, flexShrink: 0, flexWrap: 'wrap' }, children: [_jsx("button", { type: "button", "data-testid": "reprobe-all-btn", disabled: probing, onClick: () => void refreshAll(true), style: outlineBtnStyle, children: probing ? '…' : `↻ ${t('reprobeAll')}` }), _jsxs("button", { type: "button", "data-testid": "add-custom-agent-btn", onClick: () => setCustomModalOpen(true), style: primaryBtnStyle, children: ["+ ", t('addCustomAgent')] })] })] }), _jsxs("div", { style: {
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 10,
                            padding: '10px 12px',
                            background: '#ffffff',
                            border: '1px solid #e2e8f0',
                            borderRadius: 12,
                        }, children: [_jsx("div", { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }, children: [
                                    { key: 'all', label: t('filterAll'), count: counts.all },
                                    { key: 'ready', label: t('statusReady'), count: counts.ready },
                                    { key: 'needs-auth', label: t('statusNeedsAuth'), count: counts['needs-auth'] },
                                    ...(counts.unavailable > 0
                                        ? [{ key: 'unavailable', label: t('statusUnavailable'), count: counts.unavailable }]
                                        : []),
                                    { key: 'not-installed', label: t('statusNotInstalled'), count: counts['not-installed'] },
                                ].map(item => {
                                    const active = filter === item.key;
                                    return (_jsxs("button", { type: "button", "data-testid": `filter-${item.key}`, onClick: () => setFilter(item.key), style: {
                                            padding: '4px 10px',
                                            borderRadius: 999,
                                            border: active ? '1px solid #0f766e' : '1px solid transparent',
                                            background: active ? '#f0fdfa' : '#f8fafc',
                                            color: active ? '#0f766e' : '#475569',
                                            fontSize: 12,
                                            fontWeight: active ? 600 : 500,
                                            cursor: 'pointer',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 5,
                                        }, children: [_jsx("span", { children: item.label }), _jsx("span", { style: {
                                                    fontSize: 11,
                                                    padding: '0 5px',
                                                    borderRadius: 999,
                                                    background: active ? '#ccfbf1' : '#e2e8f0',
                                                    color: active ? '#115e59' : '#64748b',
                                                }, children: item.count })] }, item.key));
                                }) }), _jsx("input", { type: "search", "data-testid": "agent-search-input", value: searchQuery, onChange: e => setSearchQuery(e.target.value), placeholder: t('searchAgents'), style: {
                                    width: 210,
                                    maxWidth: '100%',
                                    padding: '5px 10px',
                                    borderRadius: 8,
                                    border: '1px solid #e2e8f0',
                                    background: '#f8fafc',
                                    fontSize: 12,
                                    color: '#0f172a',
                                    outline: 'none',
                                } })] }), initialLoading && agents.length === 0 ? (_jsxs("div", { "data-testid": "agents-initial-loading", style: { display: 'flex', flexDirection: 'column', gap: 14 }, children: [_jsxs("div", { role: "status", "aria-live": "polite", style: {
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 10,
                                    padding: '11px 14px',
                                    borderRadius: 12,
                                    background: '#f0fdfa',
                                    border: '1px solid #ccfbf1',
                                    color: '#115e59',
                                }, children: [_jsx("span", { "aria-hidden": "true", style: {
                                            width: 15,
                                            height: 15,
                                            borderRadius: '50%',
                                            border: '2px solid #99f6e4',
                                            borderTopColor: '#0f766e',
                                            animation: 'dshDelegateSpin 0.8s linear infinite',
                                            flexShrink: 0,
                                        } }), _jsxs("div", { style: { minWidth: 0 }, children: [_jsx("div", { style: { fontSize: 13, fontWeight: 600 }, children: t('probingInitial') }), _jsx("div", { style: { fontSize: 11.5, color: '#0f766e', opacity: 0.85, marginTop: 1 }, children: t('probingInitialHint') })] })] }), _jsx("div", { "data-testid": "agents-loading-skeleton", style: {
                                    background: '#ffffff',
                                    border: '1px solid #e2e8f0',
                                    borderRadius: 12,
                                    overflow: 'hidden',
                                    width: '100%',
                                }, children: Array.from({ length: 6 }).map((_, idx) => (_jsxs("div", { style: {
                                        boxSizing: 'border-box',
                                        padding: '12px 16px',
                                        borderTop: idx === 0 ? 0 : '1px solid #f1f5f9',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: 14,
                                        animation: 'dshDelegatePulse 1.4s ease-in-out infinite',
                                    }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 180 }, children: [_jsx("div", { style: { width: 30, height: 30, borderRadius: 8, background: '#e2e8f0', flexShrink: 0 } }), _jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 5 }, children: [_jsx("div", { style: { width: 108, height: 12, borderRadius: 6, background: '#e2e8f0' } }), _jsx("div", { style: { width: 76, height: 9, borderRadius: 5, background: '#f1f5f9' } })] })] }), _jsx("div", { style: { width: 190, height: 24, borderRadius: 8, background: '#f1f5f9' } }), _jsxs("div", { style: { display: 'flex', gap: 8 }, children: [_jsx("div", { style: { width: 58, height: 26, borderRadius: 8, background: '#f1f5f9' } }), _jsx("div", { style: { width: 64, height: 26, borderRadius: 8, background: '#e2e8f0' } })] })] }, idx))) })] })) : filteredAgents.length === 0 ? (_jsxs("div", { "data-testid": "agents-empty-state", style: {
                            background: '#ffffff',
                            border: '1px dashed #cbd5e1',
                            borderRadius: 14,
                            padding: '28px 18px',
                            textAlign: 'center',
                            color: '#64748b',
                            fontSize: 13,
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: 10,
                        }, children: [_jsx("div", { children: t('noMatchingAgent') }), (filter !== 'all' || searchQuery.trim().length > 0) && (_jsx("button", { type: "button", onClick: () => {
                                    setFilter('all');
                                    setSearchQuery('');
                                }, style: outlineBtnStyle, children: t('resetFilters') }))] })) : (
                    /* Grouped Compact List View (clean hairline rows, aligned columns, zero card clutter) */
                    _jsx("div", { "data-testid": "agents-list-view", style: {
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 14,
                            width: '100%',
                            boxSizing: 'border-box',
                        }, children: groupedAgents.map(group => {
                            const groupStatus = statusChipStyle(group.state, t);
                            return (_jsxs("section", { "data-testid": `agent-group-${group.state}`, style: {
                                    boxSizing: 'border-box',
                                    width: '100%',
                                    background: '#ffffff',
                                    border: '1px solid #e2e8f0',
                                    borderRadius: 12,
                                    overflow: 'hidden',
                                    boxShadow: '0 1px 2px rgba(15, 23, 42, 0.025)',
                                }, children: [_jsx("div", { style: {
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            gap: 8,
                                            padding: '8px 16px',
                                            background: '#f8fafc',
                                            borderBottom: '1px solid #eef2f6',
                                            fontSize: 12,
                                            fontWeight: 650,
                                            color: '#334155',
                                        }, children: _jsxs("span", { style: { display: 'inline-flex', alignItems: 'center', gap: 7 }, children: [_jsx("span", { "aria-hidden": "true", style: { width: 7, height: 7, borderRadius: '50%', background: groupStatus.dot } }), _jsx("span", { children: group.label }), _jsx("span", { style: {
                                                        fontSize: 11,
                                                        fontWeight: 600,
                                                        padding: '0 6px',
                                                        borderRadius: 999,
                                                        background: '#e2e8f0',
                                                        color: '#475569',
                                                    }, children: group.items.length })] }) }), _jsx("div", { children: group.items.map((agent, rowIdx) => {
                                            const tok = getAgentBrandToken(agent.id);
                                            const status = statusChipStyle(agent.state, t);
                                            const proto = protocolBadge(agent.bridgeTier, t);
                                            const cleanVer = formatCleanVersion(agent.version);
                                            const isDirectInstall = agent.installMode !== 'agent-chat';
                                            const isInstallingThis = installingAgentId === agent.id;
                                            const isTestingThis = Boolean(testingAgentIds[agent.id]);
                                            const feedback = testFeedback[agent.id];
                                            const isReady = agent.state === 'ready';
                                            const isNeedsAuth = agent.state === 'needs-auth';
                                            const isNotInstalled = agent.state === 'not-installed';
                                            const isExpanded = Boolean(expandedAgentIds[agent.id]);
                                            const hasDetails = Boolean(isReady
                                                || isNeedsAuth
                                                || agent.executablePath
                                                || agent.diagnostic
                                                || agent.installHint
                                                || agent.loginHint
                                                || (agent.quota && agent.quota.checkHint));
                                            const activeModel = normalizeConfiguredModel(settings.agentModels?.[agent.id])
                                                ?? normalizeConfiguredModel(agent.configuredModel);
                                            const modelLabel = activeModel
                                                ?? (normalizeConfiguredModel(agent.defaultModel)
                                                    ? `${agent.defaultModel} (默认)`
                                                    : t('modelFollowDefault'));
                                            return (_jsxs("article", { className: "dsh-agent-row", "data-testid": `agent-card-${agent.id}`, "data-state": agent.state, style: {
                                                    boxSizing: 'border-box',
                                                    minWidth: 0,
                                                    borderTop: rowIdx === 0 ? 0 : '1px solid #f1f5f9',
                                                    background: isNotInstalled ? '#fcfdfe' : '#ffffff',
                                                    transition: 'background 0.12s ease',
                                                }, children: [_jsxs("div", { className: isNotInstalled
                                                            ? 'dsh-agent-row-grid dsh-agent-row-grid--compact'
                                                            : 'dsh-agent-row-grid', children: [_jsxs("div", { style: {
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    gap: 10,
                                                                    minWidth: 0,
                                                                }, children: [_jsxs("div", { style: { position: 'relative', flexShrink: 0 }, children: [_jsx("div", { "aria-hidden": "true", style: {
                                                                                    width: 32,
                                                                                    height: 32,
                                                                                    borderRadius: 9,
                                                                                    background: tok.soft,
                                                                                    color: tok.accent,
                                                                                    border: `1px solid ${tok.line}`,
                                                                                    display: 'flex',
                                                                                    alignItems: 'center',
                                                                                    justifyContent: 'center',
                                                                                    fontSize: 14,
                                                                                    fontWeight: 700,
                                                                                }, children: tok.mark }), _jsx("span", { "data-testid": `agent-state-${agent.id}`, title: status.label, "aria-label": status.label, style: {
                                                                                    position: 'absolute',
                                                                                    right: -2,
                                                                                    bottom: -2,
                                                                                    width: 9,
                                                                                    height: 9,
                                                                                    borderRadius: '50%',
                                                                                    background: status.dot,
                                                                                    border: '2px solid #ffffff',
                                                                                    boxSizing: 'border-box',
                                                                                } })] }), _jsxs("div", { style: { minWidth: 0, flex: 1 }, children: [_jsx("div", { title: agent.displayName, style: {
                                                                                    fontSize: 13.5,
                                                                                    fontWeight: 650,
                                                                                    color: isNotInstalled ? '#334155' : '#0f172a',
                                                                                    overflow: 'hidden',
                                                                                    textOverflow: 'ellipsis',
                                                                                    whiteSpace: 'nowrap',
                                                                                    lineHeight: 1.3,
                                                                                }, children: agent.displayName }), _jsxs("div", { style: {
                                                                                    display: 'flex',
                                                                                    alignItems: 'center',
                                                                                    gap: 5,
                                                                                    marginTop: 2,
                                                                                    minWidth: 0,
                                                                                }, children: [_jsx("code", { style: { fontSize: 11, color: '#64748b', flexShrink: 0 }, children: mentionHandle(agent.id) }), cleanVer && (_jsx("span", { title: agent.version, style: {
                                                                                            fontSize: 10.5,
                                                                                            color: '#94a3b8',
                                                                                            fontFamily: 'ui-monospace, Menlo, monospace',
                                                                                            overflow: 'hidden',
                                                                                            textOverflow: 'ellipsis',
                                                                                            whiteSpace: 'nowrap',
                                                                                            minWidth: 0,
                                                                                        }, children: cleanVer }))] })] })] }), _jsx("div", { className: "dsh-agent-col-proto", style: { display: 'flex', alignItems: 'center' }, children: _jsx("span", { "data-testid": `agent-bridge-${agent.id}`, style: {
                                                                        fontSize: 11,
                                                                        fontWeight: 600,
                                                                        padding: '3px 8px',
                                                                        borderRadius: 6,
                                                                        background: proto.bg,
                                                                        color: proto.fg,
                                                                        whiteSpace: 'nowrap',
                                                                    }, children: proto.label }) }), _jsxs("div", { className: "dsh-agent-col-mid", style: {
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    gap: 8,
                                                                    minWidth: 0,
                                                                    overflow: 'hidden',
                                                                }, children: [agent.bridgeInstallable && isReady && (_jsx("button", { type: "button", "data-testid": `install-bridge-${agent.id}`, disabled: installingBridgeId === agent.id, onClick: () => void handleInstallBridge(agent.id), style: {
                                                                            height: 26,
                                                                            padding: '0 8px',
                                                                            borderRadius: 6,
                                                                            border: '1px solid #a7f3d0',
                                                                            background: '#ecfdf5',
                                                                            color: '#047857',
                                                                            fontSize: 11,
                                                                            fontWeight: 600,
                                                                            cursor: 'pointer',
                                                                            flexShrink: 0,
                                                                            whiteSpace: 'nowrap',
                                                                            display: 'inline-flex',
                                                                            alignItems: 'center',
                                                                        }, children: installingBridgeId === agent.id ? '…' : `+ ${t('enableAcp')}` })), isReady || isNeedsAuth ? (_jsxs("div", { "data-testid": `agent-quick-config-${agent.id}`, style: {
                                                                            display: 'flex',
                                                                            alignItems: 'center',
                                                                            gap: 8,
                                                                            minWidth: 0,
                                                                            flex: 1,
                                                                            flexWrap: 'wrap',
                                                                        }, children: [_jsxs("button", { type: "button", "data-testid": `configure-model-${agent.id}`, title: `${t('modelConfigTitle')}: ${modelLabel}`, onClick: () => handleOpenModelModal(agent, 'models'), style: {
                                                                                    height: 28,
                                                                                    maxWidth: 235,
                                                                                    minWidth: 0,
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                    gap: 6,
                                                                                    padding: '0 9px',
                                                                                    borderRadius: 7,
                                                                                    background: activeModel ? '#f0fdfa' : '#f8fafc',
                                                                                    border: activeModel ? '1px solid #99f6e4' : '1px solid #e2e8f0',
                                                                                    cursor: 'pointer',
                                                                                    textAlign: 'left',
                                                                                    flexShrink: 0,
                                                                                }, children: [_jsx("span", { style: { fontSize: 10.5, color: '#94a3b8', flexShrink: 0 }, children: t('modelLabel') }), _jsx("span", { style: {
                                                                                            fontSize: 12,
                                                                                            fontWeight: 600,
                                                                                            color: activeModel ? '#0f766e' : '#0f172a',
                                                                                            overflow: 'hidden',
                                                                                            textOverflow: 'ellipsis',
                                                                                            whiteSpace: 'nowrap',
                                                                                        }, children: modelLabel }), _jsx("span", { style: { fontSize: 10, color: '#0f766e', flexShrink: 0 }, children: "\u25BE" })] }), agent.quota && agent.quota.windows.length > 0 && (_jsx(QuotaInlineSummary, { agentId: agent.id, quota: agent.quota }))] })) : (_jsx("span", { title: agent.diagnostic ?? agent.installHint ?? '', style: {
                                                                            fontSize: 12,
                                                                            color: agent.state === 'unavailable' ? '#b91c1c' : '#64748b',
                                                                            overflow: 'hidden',
                                                                            textOverflow: 'ellipsis',
                                                                            whiteSpace: 'nowrap',
                                                                            minWidth: 0,
                                                                            flex: 1,
                                                                        }, children: isNotInstalled
                                                                            ? (isDirectInstall
                                                                                ? '点击右侧「安装」即可直接自动安装'
                                                                                : '需交互式安装，点击跳转至对话由 AI 自动完成')
                                                                            : (agent.diagnostic ?? '探测超时或服务不可用') }))] }), _jsxs("div", { style: {
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    justifyContent: 'flex-end',
                                                                    gap: 6,
                                                                    flexShrink: 0,
                                                                }, children: [feedback ? (_jsx("span", { "data-testid": `test-feedback-${agent.id}`, title: feedback.message, style: {
                                                                            fontSize: 11.5,
                                                                            fontWeight: 600,
                                                                            color: feedback.ok ? '#047857' : '#b91c1c',
                                                                            maxWidth: 200,
                                                                            overflow: 'hidden',
                                                                            textOverflow: 'ellipsis',
                                                                            whiteSpace: 'nowrap',
                                                                            marginRight: 4,
                                                                        }, children: feedback.ok ? `✓ ${feedback.message} · ${feedback.latencyMs}ms` : `✕ ${feedback.message}` })) : isReady ? (_jsxs("span", { style: {
                                                                            fontSize: 11,
                                                                            color: '#94a3b8',
                                                                            fontFamily: 'ui-monospace, Menlo, monospace',
                                                                            fontVariantNumeric: 'tabular-nums',
                                                                            minWidth: 48,
                                                                            textAlign: 'right',
                                                                            marginRight: 4,
                                                                        }, children: [agent.latencyMs, "ms"] })) : null, agent.id.startsWith('custom:') && (_jsx("button", { type: "button", "data-testid": `remove-custom-${agent.id}`, onClick: () => void handleRemoveCustomAgent(agent.id), style: { ...dangerGhostBtnStyle, height: 28, display: 'inline-flex', alignItems: 'center' }, children: t('removeCustomAgent') })), isReady ? (_jsxs(_Fragment, { children: [_jsxs("button", { type: "button", "data-testid": `test-agent-${agent.id}`, disabled: isTestingThis, onClick: () => void handleTestSingleAgent(agent), style: {
                                                                                    ...subtleBtnStyle,
                                                                                    height: 28,
                                                                                    padding: '0 10px',
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                    gap: 4,
                                                                                    opacity: isTestingThis ? 0.72 : 1,
                                                                                    cursor: isTestingThis ? 'wait' : 'pointer',
                                                                                }, children: [isTestingThis && (_jsx("span", { "aria-hidden": "true", style: {
                                                                                            width: 10,
                                                                                            height: 10,
                                                                                            borderRadius: '50%',
                                                                                            border: '1.5px solid #cbd5e1',
                                                                                            borderTopColor: '#0f766e',
                                                                                            animation: 'dshDelegateSpin 0.7s linear infinite',
                                                                                        } })), isTestingThis ? t('testingConnection') : t('testConnection')] }), _jsx("button", { type: "button", "data-testid": `use-in-chat-${agent.id}`, onClick: () => props.onUseInChat?.(agent.id), style: {
                                                                                    ...primaryCompactBtnStyle,
                                                                                    height: 28,
                                                                                    padding: '0 12px',
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                }, children: t('useInChat') })] })) : isNeedsAuth ? (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", "data-testid": `test-agent-${agent.id}`, disabled: isTestingThis, onClick: () => void handleTestSingleAgent(agent, { liveTest: false }), style: {
                                                                                    ...subtleBtnStyle,
                                                                                    height: 28,
                                                                                    padding: '0 10px',
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                    gap: 4,
                                                                                    opacity: isTestingThis ? 0.72 : 1,
                                                                                    cursor: isTestingThis ? 'wait' : 'pointer',
                                                                                }, children: isTestingThis ? t('testingConnection') : '↻ 刷新状态' }), _jsx("button", { type: "button", "data-testid": `login-agent-ai-${agent.id}`, onClick: () => void handleLoginViaAgent(agent), style: {
                                                                                    ...subtleBtnStyle,
                                                                                    height: 28,
                                                                                    padding: '0 10px',
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                }, children: t('loginViaAiHelp') }), _jsx("button", { type: "button", "data-testid": `login-agent-${agent.id}`, disabled: launchingNativeConfig, onClick: () => void handleLaunchNativeLogin(agent), style: {
                                                                                    ...warnBtnStyle,
                                                                                    height: 28,
                                                                                    padding: '0 12px',
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                }, children: t('loginViaAgent') })] })) : isNotInstalled ? (_jsx("button", { type: "button", "data-testid": `install-agent-${agent.id}`, disabled: isInstallingThis, onClick: () => void handleInstallAgent(agent), style: {
                                                                            ...(isDirectInstall ? installDirectBtnStyle : installAgentChatBtnStyle),
                                                                            height: 28,
                                                                            padding: '0 12px',
                                                                            display: 'inline-flex',
                                                                            alignItems: 'center',
                                                                        }, children: isInstallingThis
                                                                            ? t('installingAgent')
                                                                            : isDirectInstall
                                                                                ? t('installDirect')
                                                                                : t('installViaAgent') })) : (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", "data-testid": `test-agent-${agent.id}`, disabled: isTestingThis, onClick: () => void handleTestSingleAgent(agent), style: {
                                                                                    ...subtleBtnStyle,
                                                                                    height: 28,
                                                                                    padding: '0 10px',
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                    gap: 4,
                                                                                    opacity: isTestingThis ? 0.72 : 1,
                                                                                    cursor: isTestingThis ? 'wait' : 'pointer',
                                                                                }, children: isTestingThis ? t('testingConnection') : t('testConnection') }), _jsx("button", { type: "button", "data-testid": `diagnose-agent-${agent.id}`, onClick: () => void handleInstallAgent(agent), style: {
                                                                                    ...outlineBtnStyle,
                                                                                    height: 28,
                                                                                    padding: '0 10px',
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                }, children: t('troubleshootViaAgent') })] })), hasDetails && (_jsx("button", { type: "button", "aria-label": isExpanded ? '收起详情' : '展开详情', "aria-expanded": isExpanded, "data-testid": `toggle-details-${agent.id}`, onClick: () => toggleExpandAgent(agent.id), style: {
                                                                            width: 28,
                                                                            height: 28,
                                                                            borderRadius: 7,
                                                                            border: isExpanded ? '1px solid #cbd5e1' : '1px solid #e2e8f0',
                                                                            background: isExpanded ? '#f1f5f9' : '#ffffff',
                                                                            color: '#475569',
                                                                            fontSize: 12,
                                                                            cursor: 'pointer',
                                                                            display: 'inline-flex',
                                                                            alignItems: 'center',
                                                                            justifyContent: 'center',
                                                                            flexShrink: 0,
                                                                        }, children: isExpanded ? '▾' : '▸' }))] })] }), isExpanded && hasDetails && (_jsxs("div", { "data-testid": `agent-details-${agent.id}`, style: {
                                                            padding: '10px 16px 12px 56px',
                                                            background: '#fafcfb',
                                                            borderTop: '1px dashed #e2e8f0',
                                                            display: 'flex',
                                                            flexDirection: 'column',
                                                            gap: 8,
                                                            fontSize: 12,
                                                            color: '#475569',
                                                        }, children: [agent.executablePath && (_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }, children: [_jsx("span", { style: { color: '#94a3b8', flexShrink: 0 }, children: "\u8DEF\u5F84" }), _jsx("code", { title: agent.executablePath, style: {
                                                                            fontSize: 11.5,
                                                                            color: '#334155',
                                                                            background: '#f1f5f9',
                                                                            padding: '2px 7px',
                                                                            borderRadius: 6,
                                                                            overflow: 'hidden',
                                                                            textOverflow: 'ellipsis',
                                                                            whiteSpace: 'nowrap',
                                                                        }, children: shortenPath(agent.executablePath) })] })), agent.version && agent.version.length > 20 && (_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8 }, children: [_jsx("span", { style: { color: '#94a3b8', flexShrink: 0 }, children: "\u7248\u672C" }), _jsx("code", { style: { fontSize: 11.5, color: '#334155' }, children: agent.version })] })), agent.diagnostic && (_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8, color: '#b91c1c' }, children: [_jsx("span", { style: { color: '#ef4444', flexShrink: 0 }, children: "\u8BCA\u65AD" }), _jsx("span", { children: agent.diagnostic })] })), agent.loginHint && isNeedsAuth && (_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8 }, children: [_jsx("span", { style: { color: '#94a3b8', flexShrink: 0 }, children: "\u767B\u5F55" }), _jsx("code", { style: { fontSize: 11.5, color: '#92400e' }, children: agent.loginHint })] })), agent.installHint && isNotInstalled && (_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8 }, children: [_jsx("span", { style: { color: '#94a3b8', flexShrink: 0 }, children: "\u5B89\u88C5" }), _jsx("code", { style: { fontSize: 11.5, color: '#334155' }, children: agent.installHint })] })), agent.quota && agent.quota.windows.length > 0 && (_jsx(QuotaMeterBox, { agentId: agent.id, quota: agent.quota, t: t, showTestId: false })), (isReady || isNeedsAuth) && (_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8, paddingTop: 2 }, children: [_jsx("span", { style: { color: '#94a3b8', flexShrink: 0 }, children: "\u9AD8\u7EA7" }), _jsx("button", { type: "button", "data-testid": `open-native-config-${agent.id}`, onClick: () => handleOpenModelModal(agent, 'native'), style: {
                                                                            ...subtleBtnStyle,
                                                                            height: 24,
                                                                            padding: '0 9px',
                                                                            fontSize: 11,
                                                                            background: '#ffffff',
                                                                            display: 'inline-flex',
                                                                            alignItems: 'center',
                                                                        }, children: isReady ? '⚙ 原生配置文件 / 切换账号' : '⚙ 打开原生配置文件' })] }))] }))] }, agent.id));
                                        }) })] }, group.state));
                        }) })), _jsxs("section", { "data-testid": "policy-bar", style: {
                            background: '#ffffff',
                            border: '1px solid #e2e8f0',
                            borderRadius: 12,
                            padding: '13px 16px',
                        }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5 }, children: [_jsx("strong", { style: { color: '#0f172a' }, children: t('policyTitle') }), _jsxs("span", { style: metaTagStyle, children: ["\u6743\u9650 ", settings.defaultPermissionMode] }), _jsxs("span", { style: metaTagStyle, children: ["\u8D85\u65F6 ", settings.totalTimeoutSeconds, "s / ", settings.idleTimeoutSeconds, "s"] }), _jsxs("span", { style: metaTagStyle, children: ["\u5E76\u53D1 ", settings.maxConcurrency] }), settings.enableWorktreeIsolation && _jsx("span", { style: metaTagStyle, children: "Worktree \u9694\u79BB" })] }), _jsx("button", { type: "button", "data-testid": "edit-policy-btn", onClick: () => setEditingPolicy(v => !v), style: outlineBtnStyle, children: editingPolicy ? t('closeDrawer') : t('editPolicy') })] }), editingPolicy && (_jsxs("div", { style: { marginTop: 14, paddingTop: 14, borderTop: '1px solid #f1f5f9', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12, fontSize: 12 }, children: [_jsxs("label", { style: fieldLabelStyle, children: ["\u9ED8\u8BA4\u6743\u9650\u6A21\u5F0F", _jsxs("select", { value: settings.defaultPermissionMode, onChange: e => setSettings(s => ({ ...s, defaultPermissionMode: e.target.value })), style: inputStyle, children: [_jsx("option", { value: "readonly", children: "readonly" }), _jsx("option", { value: "approve", children: "approve" }), _jsx("option", { value: "auto", children: "auto" })] })] }), _jsxs("label", { style: fieldLabelStyle, children: ["\u5355\u4EFB\u52A1\u603B\u8D85\u65F6 (s)", _jsx("input", { type: "number", min: 30, max: 1800, value: settings.totalTimeoutSeconds, onChange: e => setSettings(s => ({ ...s, totalTimeoutSeconds: Number(e.target.value) || 600 })), style: inputStyle })] }), _jsxs("label", { style: fieldLabelStyle, children: ["\u9759\u9ED8\u8D85\u65F6 (s)", _jsx("input", { type: "number", min: 15, max: 900, value: settings.idleTimeoutSeconds, onChange: e => setSettings(s => ({ ...s, idleTimeoutSeconds: Number(e.target.value) || 120 })), style: inputStyle })] }), _jsxs("label", { style: fieldLabelStyle, children: ["\u6700\u5927\u5E76\u884C\u6570", _jsx("input", { type: "number", min: 1, max: 8, value: settings.maxConcurrency, onChange: e => setSettings(s => ({ ...s, maxConcurrency: Number(e.target.value) || 2 })), style: inputStyle })] }), _jsxs("label", { style: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 18, color: '#334155' }, children: [_jsx("input", { type: "checkbox", checked: settings.autoInstallBridges, onChange: e => setSettings(s => ({ ...s, autoInstallBridges: e.target.checked })) }), "\u81EA\u52A8\u8865\u9F50 ACP \u6865\u63A5"] }), _jsxs("label", { style: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 18, color: '#334155' }, children: [_jsx("input", { type: "checkbox", checked: settings.enableWorktreeIsolation, onChange: e => setSettings(s => ({ ...s, enableWorktreeIsolation: e.target.checked })) }), "\u5E76\u884C\u5199\u5165\u542F\u7528 Worktree \u9694\u79BB"] }), _jsx("div", { style: { gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end' }, children: _jsx("button", { type: "button", "data-testid": "save-policy-btn", onClick: () => void handleSavePolicy(), style: primaryBtnStyle, children: t('savePolicy') }) })] }))] }), _jsxs("section", { "data-testid": "run-history-panel", style: {
                            background: '#ffffff',
                            border: '1px solid #e2e8f0',
                            borderRadius: 12,
                            padding: '13px 16px',
                        }, children: [_jsx("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }, children: _jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }, children: [_jsx("strong", { style: { fontSize: 13.5, color: '#0f172a' }, children: t('runHistory') }), _jsxs("span", { style: { fontSize: 12, color: '#64748b' }, children: ["\u5171 ", usageSummary.count, " \u6B21\u4EFB\u52A1 \u00B7 ", usageSummary.totalTokens.toLocaleString(), " tokens \u00B7 $", usageSummary.totalCost.toFixed(3)] })] }) }), runs.length === 0 ? (_jsx("div", { style: { fontSize: 12.5, color: '#94a3b8', padding: '6px 0' }, children: "\u5C1A\u65E0\u59D4\u6D3E\u8FD0\u884C\u8BB0\u5F55\u3002" })) : (_jsx("div", { style: { display: 'flex', flexDirection: 'column', gap: 6 }, children: runs.slice(0, 20).map(r => {
                                    const statusMeta = r.status === 'completed'
                                        ? { label: '已完成', bg: '#ecfdf5', fg: '#047857', dot: '#10b981' }
                                        : r.status === 'failed'
                                            ? { label: '失败', bg: '#fef2f2', fg: '#b91c1c', dot: '#ef4444' }
                                            : r.status === 'timeout'
                                                ? { label: '超时', bg: '#fffbeb', fg: '#b45309', dot: '#f59e0b' }
                                                : r.status === 'aborted'
                                                    ? { label: '已中止', bg: '#f1f5f9', fg: '#64748b', dot: '#94a3b8' }
                                                    : { label: '运行中', bg: '#eff6ff', fg: '#1d4ed8', dot: '#3b82f6' };
                                    const runTokens = (r.metrics.inputTokens ?? 0) + (r.metrics.outputTokens ?? 0);
                                    const startedLabel = r.startedAt
                                        ? new Date(r.startedAt).toLocaleString(undefined, {
                                            month: '2-digit',
                                            day: '2-digit',
                                            hour: '2-digit',
                                            minute: '2-digit',
                                            hour12: false,
                                        })
                                        : '';
                                    return (_jsxs("div", { "data-testid": `run-history-row-${r.runId}`, style: {
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            fontSize: 12,
                                            padding: '8px 10px',
                                            borderRadius: 8,
                                            background: '#f8fafc',
                                            border: '1px solid #f1f5f9',
                                            gap: 10,
                                            minWidth: 0,
                                        }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden', flex: 1, minWidth: 0 }, children: [_jsxs("span", { style: {
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: 4,
                                                            padding: '1px 7px',
                                                            borderRadius: 999,
                                                            background: statusMeta.bg,
                                                            color: statusMeta.fg,
                                                            fontSize: 11,
                                                            fontWeight: 600,
                                                            flexShrink: 0,
                                                        }, children: [_jsx("span", { style: { width: 5, height: 5, borderRadius: '50%', background: statusMeta.dot } }), statusMeta.label] }), _jsxs("span", { title: r.error ? `${r.prompt}\n${r.error}` : r.prompt, style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#1e293b' }, children: [_jsx("strong", { children: r.displayName }), " \u00B7 ", r.prompt] })] }), _jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }, children: [_jsxs("span", { style: { color: '#64748b', fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, whiteSpace: 'nowrap' }, children: [startedLabel ? `${startedLabel} · ` : '', (r.metrics.durationMs / 1000).toFixed(1), "s", runTokens > 0 ? ` · ${runTokens.toLocaleString()} tok` : '', r.metrics.filesChanged > 0 ? ` · ${r.metrics.filesChanged} 文件` : ''] }), _jsx("button", { type: "button", "data-testid": `open-run-detail-${r.runId}`, onClick: () => handleOpenDiffDrawer(r), style: {
                                                            ...subtleBtnStyle,
                                                            height: 24,
                                                            padding: '0 8px',
                                                            fontSize: 11,
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                        }, children: "\u65E5\u5FD7" })] })] }, r.runId));
                                }) }))] })] }), toast && (_jsx("div", { "data-testid": "agents-page-toast", role: "status", style: {
                    position: 'fixed',
                    right: 24,
                    bottom: 24,
                    zIndex: 60,
                    maxWidth: 420,
                    padding: '10px 14px',
                    borderRadius: 10,
                    fontSize: 12.5,
                    fontWeight: 500,
                    boxShadow: '0 10px 26px rgba(15, 23, 42, 0.16)',
                    pointerEvents: 'none',
                    background: toast.tone === 'success'
                        ? '#ecfdf5'
                        : toast.tone === 'warn'
                            ? '#fffbeb'
                            : '#0f172a',
                    color: toast.tone === 'success'
                        ? '#065f46'
                        : toast.tone === 'warn'
                            ? '#92400e'
                            : '#f8fafc',
                    border: toast.tone === 'success'
                        ? '1px solid #a7f3d0'
                        : toast.tone === 'warn'
                            ? '1px solid #fde68a'
                            : '1px solid #1e293b',
                }, children: toast.text })), drawerSnapshot && (_jsx(DiffDrawer, { snapshot: drawerSnapshot, initialFile: drawerFocusFile, initialTab: "logs", hideDiff: true, readRawLog: runId => api.readLocalAgentRunLog(runId), onMergeWorktree: async (runId) => {
                    const res = await api.mergeLocalAgentWorktree(runId);
                    if (res.ok) {
                        notify(`已合并 Worktree 变更 (${runId})`, 'success');
                        await refreshAll(false);
                    }
                    return res;
                }, onClose: () => setDrawerSnapshot(null), t: t })), modelModalAgent && (_jsx(ModelConfigModal, { agent: modelModalAgent, initialTab: modelModalInitialTab, activeModel: normalizeConfiguredModel(settings.agentModels?.[modelModalAgent.id])
                    ?? normalizeConfiguredModel(modelModalAgent.configuredModel), userPresets: settings.agentModelPresets?.[modelModalAgent.id] ?? [], discovered: discoveredByAgent[modelModalAgent.id], discoveringModels: discoveringModels, launchingNativeConfig: launchingNativeConfig, refreshingStatus: Boolean(testingAgentIds[modelModalAgent.id]), notice: modalNotice, onSelectModel: (id, model) => handleSetAgentModel(id, model), onAddCustomModel: (id, modelId) => handleAddCustomModelPreset(id, modelId), onRemoveCustomModel: (id, modelId) => handleRemoveCustomModelPreset(id, modelId), onLaunchNativeConfig: (agent, target) => handleLaunchNativeModelConfig(agent, target), onLaunchNativeLogin: agent => handleLaunchNativeLogin(agent), onRefreshStatus: agent => handleRefreshAgentStatusFromModal(agent), onGuideViaAgent: agent => handleGuideModelViaAgent(agent), onClose: () => setModelModalAgent(null), t: t }, `${modelModalAgent.id}:${modelModalInitialTab}`)), customModalOpen && (_jsx("div", { role: "dialog", "aria-modal": "true", "data-testid": "custom-agent-modal", style: {
                    position: 'fixed',
                    inset: 0,
                    background: 'rgba(15, 23, 42, 0.42)',
                    display: 'grid',
                    placeItems: 'center',
                    zIndex: 50,
                    padding: 16,
                }, children: _jsxs("div", { style: { width: 440, maxWidth: '100%', background: '#ffffff', borderRadius: 14, padding: 20, border: '1px solid #e2e8f0', boxShadow: '0 20px 40px rgba(15, 23, 42, 0.16)' }, children: [_jsx("h3", { style: { margin: '0 0 14px', fontSize: 15.5, color: '#0f172a' }, children: "\u6DFB\u52A0\u81EA\u5B9A\u4E49 ACP / CLI \u667A\u80FD\u4F53" }), _jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12.5 }, children: [_jsxs("label", { style: fieldLabelStyle, children: ["\u6807\u8BC6 ID\uFF08\u5982 ", _jsx("code", { children: "goose" }), "\u3001", _jsx("code", { children: "my-cli" }), "\uFF09", _jsx("input", { "data-testid": "custom-id-input", value: customForm.id, onChange: e => setCustomForm(f => ({ ...f, id: e.target.value })), style: inputStyle })] }), _jsxs("label", { style: fieldLabelStyle, children: ["\u5C55\u793A\u540D\u79F0", _jsx("input", { "data-testid": "custom-name-input", value: customForm.displayName, onChange: e => setCustomForm(f => ({ ...f, displayName: e.target.value })), style: inputStyle })] }), _jsxs("label", { style: fieldLabelStyle, children: ["\u53EF\u6267\u884C\u547D\u4EE4", _jsx("input", { "data-testid": "custom-cmd-input", value: customForm.command, onChange: e => setCustomForm(f => ({ ...f, command: e.target.value })), placeholder: "goose", style: inputStyle })] }), _jsxs("label", { style: fieldLabelStyle, children: ["\u542F\u52A8\u53C2\u6570\u6A21\u677F\uFF08\u652F\u6301 ", _jsx("code", { children: '{{prompt}}' }), " / ", _jsx("code", { children: '{{cwd}}' }), "\uFF09", _jsx("input", { "data-testid": "custom-args-input", value: customForm.args, onChange: e => setCustomForm(f => ({ ...f, args: e.target.value })), placeholder: "acp", style: inputStyle })] }), _jsxs("label", { style: fieldLabelStyle, children: ["\u534F\u8BAE\u6A21\u5F0F", _jsxs("select", { "data-testid": "custom-protocol-select", value: customForm.protocol, onChange: e => setCustomForm(f => ({ ...f, protocol: e.target.value })), style: inputStyle, children: [_jsx("option", { value: "acp", children: "ACP (JSON-RPC over stdio)" }), _jsx("option", { value: "ndjson", children: "NDJSON \u7ED3\u6784\u5316\u6D41" }), _jsx("option", { value: "plain-text", children: "Plain-text \u7EAF\u6587\u672C\u884C\u6D41\u515C\u5E95" })] })] }), _jsxs("label", { style: fieldLabelStyle, children: ["\u9ED8\u8BA4\u6A21\u578B\uFF08\u53EF\u9009\uFF09", _jsx("input", { "data-testid": "custom-model-field", value: customForm.defaultModel, onChange: e => setCustomForm(f => ({ ...f, defaultModel: e.target.value })), placeholder: "\u53EF\u9009\uFF1A\u7559\u7A7A\u5219\u8DDF\u968F CLI \u81EA\u8EAB\u9ED8\u8BA4\u6A21\u578B", style: inputStyle })] }), _jsxs("label", { style: fieldLabelStyle, children: ["\u5B89\u88C5\u547D\u4EE4\uFF08\u53EF\u9009\uFF0C\u5982 ", _jsx("code", { children: "npm install -g ..." }), "\uFF09", _jsx("input", { "data-testid": "custom-install-input", value: customForm.installHint, onChange: e => setCustomForm(f => ({ ...f, installHint: e.target.value })), placeholder: "\u53EF\u9009\uFF1A\u7559\u7A7A\u5219\u901A\u8FC7 AI \u5BF9\u8BDD\u5F15\u5BFC\u5B89\u88C5", style: inputStyle })] }), _jsxs("div", { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }, children: [_jsx("button", { type: "button", onClick: () => setCustomModalOpen(false), style: outlineBtnStyle, children: "\u53D6\u6D88" }), _jsx("button", { type: "button", "data-testid": "custom-save-btn", onClick: () => void handleAddCustomAgent(), style: primaryBtnStyle, children: "\u4FDD\u5B58\u5E76\u63A2\u6D4B" })] })] })] }) }))] }));
}
const metaTagStyle = {
    fontSize: 11.5,
    padding: '2px 8px',
    borderRadius: 6,
    background: '#f1f5f9',
    color: '#475569',
    fontFamily: 'ui-monospace, Menlo, monospace',
};
function resolveQuotaContainerTone(windows) {
    if (windows.some(w => w.tone === 'danger'))
        return 'danger';
    if (windows.some(w => w.tone === 'warn'))
        return 'warn';
    if (windows.some(w => w.tone === 'ok'))
        return 'ok';
    return 'neutral';
}
function quotaToneColors(tone) {
    switch (tone) {
        case 'danger':
            return {
                bg: '#fef2f2',
                border: '#fecaca',
                fg: '#b91c1c',
                bar: '#ef4444',
                track: '#fee2e2',
                pillBg: '#fee2e2',
                pillFg: '#991b1b',
            };
        case 'warn':
            return {
                bg: '#fffbeb',
                border: '#fde68a',
                fg: '#b45309',
                bar: '#f59e0b',
                track: '#fef3c7',
                pillBg: '#fef3c7',
                pillFg: '#92400e',
            };
        case 'ok':
            return {
                bg: '#f0fdfa',
                border: '#ccfbf1',
                fg: '#0f766e',
                bar: '#10b981',
                track: '#d1fae5',
                pillBg: '#ccfbf1',
                pillFg: '#115e59',
            };
        default:
            return {
                bg: '#f8fafc',
                border: '#e2e8f0',
                fg: '#334155',
                bar: '#0f766e',
                track: '#e2e8f0',
                pillBg: '#e2e8f0',
                pillFg: '#334155',
            };
    }
}
function QuotaInlineSummary(props) {
    const { agentId, quota } = props;
    const containerTone = resolveQuotaContainerTone(quota.windows);
    const theme = quotaToneColors(containerTone);
    // Compact deduplication for static billing-mode or simple tracked-run badges
    // so rows stay strictly single-line without repeating "API Key 按量 计费模式 API Key 按量计费".
    const firstWin = quota.windows[0];
    const isRedundantBillingOnly = quota.windows.length === 1
        && firstWin?.label === '计费模式'
        && firstWin.remainingPercent === undefined
        && firstWin.usedPercent === undefined
        && Boolean(quota.planLabel);
    const isSimpleTrackedOnly = quota.windows.length === 1
        && firstWin?.label === '本机委托用量'
        && firstWin.remainingPercent === undefined
        && firstWin.usedPercent === undefined;
    return (_jsxs("span", { "data-testid": `agent-quota-${agentId}`, "data-tone": containerTone, title: quota.windows.map(w => `${w.label}: ${w.valueText}${w.resetsAt ? ` (${w.resetsAt})` : ''}`).join(' · '), style: {
            display: 'inline-flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 5,
            minHeight: 26,
            padding: '2px 8px',
            borderRadius: 7,
            background: containerTone === 'neutral' ? '#f8fafc' : theme.bg,
            border: `1px solid ${containerTone === 'neutral' ? '#eef2f6' : theme.border}`,
            fontSize: 11,
            color: theme.fg,
            maxWidth: '100%',
        }, children: [quota.planLabel && (_jsx("span", { "data-testid": `agent-quota-plan-${agentId}`, style: {
                    fontSize: 11,
                    fontWeight: 600,
                    color: theme.pillFg,
                    whiteSpace: 'nowrap',
                }, children: quota.planLabel })), isRedundantBillingOnly ? null : isSimpleTrackedOnly ? (_jsx("span", { style: { fontWeight: 550, color: '#475569', whiteSpace: 'nowrap' }, children: firstWin.valueText })) : (quota.windows.slice(0, 2).map((win, idx) => {
                const winTone = win.tone ?? 'neutral';
                const winColors = quotaToneColors(winTone);
                const hasPercent = win.remainingPercent !== undefined || win.usedPercent !== undefined;
                const remaining = hasPercent
                    ? Math.max(0, Math.min(100, Math.round(win.remainingPercent ?? (100 - (win.usedPercent ?? 0)))))
                    : undefined;
                return (_jsxs("span", { style: {
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        whiteSpace: 'nowrap',
                    }, children: [(idx > 0 || quota.planLabel) && (_jsx("span", { "aria-hidden": "true", style: { color: '#cbd5e1' }, children: "\u00B7" })), _jsx("span", { style: { color: '#64748b', fontWeight: 500 }, children: win.label }), remaining !== undefined && (_jsx("span", { role: "progressbar", "aria-label": win.label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": remaining, style: {
                                width: 34,
                                height: 5,
                                borderRadius: 999,
                                background: winColors.track,
                                overflow: 'hidden',
                                display: 'inline-block',
                                flexShrink: 0,
                            }, children: _jsx("span", { style: {
                                    display: 'block',
                                    width: `${remaining}%`,
                                    height: '100%',
                                    borderRadius: 999,
                                    background: winColors.bar,
                                } }) })), _jsx("span", { style: { fontWeight: 600, color: winColors.fg }, children: win.valueText })] }, `${win.label}-${idx}`));
            })), quota.checkHint && (_jsxs("span", { style: {
                    fontSize: 10.5,
                    color: '#94a3b8',
                    fontFamily: 'ui-monospace, Menlo, monospace',
                    whiteSpace: 'nowrap',
                }, children: ["CLI: ", quota.checkHint] }))] }));
}
function QuotaMeterBox(props) {
    const { agentId, quota, t, showTestId = true } = props;
    const containerTone = resolveQuotaContainerTone(quota.windows);
    const theme = quotaToneColors(containerTone);
    return (_jsxs("div", { ...(showTestId ? { 'data-testid': `agent-quota-${agentId}` } : {}), "data-tone": containerTone, style: {
            marginTop: 2,
            padding: '8px 10px',
            borderRadius: 10,
            background: theme.bg,
            border: `1px solid ${theme.border}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            minWidth: 0,
        }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, minWidth: 0 }, children: [_jsx("div", { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }, children: quota.planLabel ? (_jsx("span", { ...(showTestId ? { 'data-testid': `agent-quota-plan-${agentId}` } : {}), style: {
                                fontSize: 10.5,
                                fontWeight: 650,
                                padding: '1px 6px',
                                borderRadius: 999,
                                background: theme.pillBg,
                                color: theme.pillFg,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                            }, children: quota.planLabel })) : (_jsx("span", { style: { fontSize: 10.5, fontWeight: 650, color: theme.fg }, children: t('quotaTitle') })) }), quota.checkHint && (_jsxs("span", { title: t('quotaCommandHint'), style: {
                            fontSize: 10,
                            color: '#64748b',
                            fontFamily: 'ui-monospace, Menlo, monospace',
                            flexShrink: 0,
                        }, children: ["CLI: ", quota.checkHint] }))] }), _jsx("div", { style: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }, children: quota.windows.slice(0, 2).map((win, idx) => {
                    const winTone = win.tone ?? 'neutral';
                    const winColors = quotaToneColors(winTone);
                    const hasPercent = win.remainingPercent !== undefined || win.usedPercent !== undefined;
                    const remaining = hasPercent
                        ? Math.max(0, Math.min(100, Math.round(win.remainingPercent ?? (100 - (win.usedPercent ?? 0)))))
                        : undefined;
                    return (_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, minWidth: 0 }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'baseline', gap: 5, minWidth: 0, overflow: 'hidden' }, children: [_jsx("span", { style: { fontSize: 11.5, fontWeight: 550, color: '#334155', whiteSpace: 'nowrap' }, children: win.label }), win.resetsAt && (_jsxs("span", { style: {
                                                    fontSize: 10.5,
                                                    color: '#64748b',
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                    whiteSpace: 'nowrap',
                                                }, children: ["\u00B7 ", win.resetsAt] }))] }), _jsx("span", { style: {
                                            fontSize: 11.5,
                                            fontWeight: 700,
                                            color: winColors.fg,
                                            whiteSpace: 'nowrap',
                                            flexShrink: 0,
                                        }, children: win.valueText })] }), remaining !== undefined && (_jsx("div", { role: "progressbar", "aria-label": win.label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": remaining, style: {
                                    width: '100%',
                                    height: 6,
                                    borderRadius: 999,
                                    background: winColors.track,
                                    overflow: 'hidden',
                                }, children: _jsx("div", { style: {
                                        width: `${remaining}%`,
                                        height: '100%',
                                        borderRadius: 999,
                                        background: winColors.bar,
                                        transition: 'width 0.25s ease',
                                    } }) }))] }, `${win.label}-${idx}`));
                }) })] }));
}
const fieldLabelStyle = {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    color: '#334155',
    fontWeight: 500,
};
const inputStyle = {
    boxSizing: 'border-box',
    width: '100%',
    padding: '6px 9px',
    borderRadius: 8,
    border: '1px solid #cbd5e1',
    background: '#ffffff',
    color: '#0f172a',
    fontSize: 12.5,
};
const outlineBtnStyle = {
    padding: '5px 11px',
    borderRadius: 8,
    border: '1px solid #cbd5e1',
    background: '#ffffff',
    color: '#1e293b',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
};
const subtleBtnStyle = {
    padding: '4px 10px',
    borderRadius: 8,
    border: '1px solid #e2e8f0',
    background: '#f8fafc',
    color: '#334155',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
};
const primaryBtnStyle = {
    padding: '5px 13px',
    borderRadius: 8,
    border: 0,
    background: '#0f766e',
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
};
const primaryCompactBtnStyle = {
    padding: '4px 12px',
    borderRadius: 8,
    border: 0,
    background: '#0f766e',
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
};
const installDirectBtnStyle = {
    padding: '4px 12px',
    borderRadius: 8,
    border: '1px solid #0f766e',
    background: '#f0fdfa',
    color: '#0f766e',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
};
const installAgentChatBtnStyle = {
    padding: '4px 12px',
    borderRadius: 8,
    border: '1px solid #c7d2fe',
    background: '#eef2ff',
    color: '#4338ca',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
};
const warnBtnStyle = {
    padding: '4px 12px',
    borderRadius: 8,
    border: `1px solid ${STATUS_TOKENS.warn.line}`,
    background: STATUS_TOKENS.warn.bg,
    color: STATUS_TOKENS.warn.fg,
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
};
const dangerGhostBtnStyle = {
    padding: '3px 8px',
    borderRadius: 7,
    border: '1px solid #fecaca',
    background: '#fef2f2',
    color: '#b91c1c',
    fontSize: 11.5,
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
};
//# sourceMappingURL=LocalAgentsPage.js.map