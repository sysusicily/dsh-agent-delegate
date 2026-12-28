import { useEffect, useMemo, useState, type ReactElement } from 'react'
import {
  DEFAULT_LOCAL_AGENT_SETTINGS,
  getAgentBrandToken,
  STATUS_TOKENS,
  type CustomAgentConfig,
  type CustomAgentProtocol,
  type DelegationRunSnapshot,
  type LocalAgentId,
  type LocalAgentProbeStatus,
  type LocalAgentSettings,
  type PermissionMode,
} from '../shared/protocol.js'
import { defaultTranslator, type Translator } from './i18n.js'
import type { AgentDelegateApi } from './remote.js'

export interface LocalAgentsPageProps {
  api: AgentDelegateApi
  onUseInChat?: (agentId: LocalAgentId) => void
  t?: Translator
}

function stateBadge(
  state: LocalAgentProbeStatus['state'],
  t: Translator,
): { label: string; bg: string; fg: string; border: string } {
  switch (state) {
    case 'ready':
      return { label: `● ${t('statusReady')} ready`, bg: '#e1f3ea', fg: '#11654f', border: '#bcdcc9' }
    case 'needs-auth':
      return { label: `◐ ${t('statusNeedsAuth')} needs-auth`, bg: STATUS_TOKENS.warn.bg, fg: STATUS_TOKENS.warn.fg, border: STATUS_TOKENS.warn.line }
    case 'not-installed':
      return { label: `○ ${t('statusNotInstalled')} not-installed`, bg: '#f4f6f5', fg: '#586d68', border: '#dce5e0' }
    case 'unavailable':
      return { label: `✕ ${t('statusUnavailable')} unavailable`, bg: STATUS_TOKENS.danger.bg, fg: STATUS_TOKENS.danger.fg, border: STATUS_TOKENS.danger.line }
  }
}

function bridgeLabel(tier: LocalAgentProbeStatus['bridgeTier'], t: Translator): string {
  switch (tier) {
    case 'bundled-acp': return `${t('bridgeBundled')} (Layer 1)`
    case 'managed-acp': return `${t('bridgeManaged')} (Layer 2)`
    case 'native-fallback': return `${t('bridgeNative')} (Layer 3)`
  }
}

export function LocalAgentsPage(props: LocalAgentsPageProps): ReactElement {
  const t = props.t ?? defaultTranslator
  const { api } = props
  const [agents, setAgents] = useState<LocalAgentProbeStatus[]>([])
  const [probedAt, setProbedAt] = useState<string>('')
  const [probing, setProbing] = useState(false)
  const [settings, setSettings] = useState<LocalAgentSettings>(DEFAULT_LOCAL_AGENT_SETTINGS)
  const [runs, setRuns] = useState<DelegationRunSnapshot[]>([])
  const [installingId, setInstallingId] = useState<LocalAgentId | null>(null)
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const [editingPolicy, setEditingPolicy] = useState(false)
  const [customModalOpen, setCustomModalOpen] = useState(false)
  const [customForm, setCustomForm] = useState<{
    id: string
    displayName: string
    command: string
    args: string
    protocol: CustomAgentProtocol
  }>({
    id: '',
    displayName: '',
    command: '',
    args: '',
    protocol: 'acp',
  })

  const notify = (msg: string) => {
    setToastMsg(msg)
    setTimeout(() => setToastMsg(prev => (prev === msg ? null : prev)), 2500)
  }

  const refreshAll = async (force = false) => {
    setProbing(true)
    try {
      const [report, cfg, runList] = await Promise.all([
        api.probeLocalAgents(force),
        api.getLocalAgentConfig(),
        api.listLocalAgentRuns(),
      ])
      setAgents(report.agents)
      setProbedAt(report.probedAt)
      setSettings(cfg)
      setRuns(runList)
    } finally {
      setProbing(false)
    }
  }

  useEffect(() => {
    void refreshAll(false)
  }, [])

  const handleInstallBridge = async (agentId: LocalAgentId) => {
    setInstallingId(agentId)
    try {
      const res = await api.installLocalAgentBridge(agentId)
      if (res.ok) {
        notify(`已启用 ${agentId} ACP 桥接 (${res.resolution.tier})`)
      } else {
        notify(`桥接安装失败，继续使用原生降级：${res.error ?? ''}`)
      }
      await refreshAll(true)
    } finally {
      setInstallingId(null)
    }
  }

  const handleSavePolicy = async () => {
    const saved = await api.saveLocalAgentConfig(settings)
    setSettings(saved)
    setEditingPolicy(false)
    notify('全局治理策略已保存')
  }

  const handleAddCustomAgent = async () => {
    const cleanId = customForm.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
    if (!cleanId || !customForm.command.trim()) {
      notify('请填写自定义 Agent ID 与可执行命令')
      return
    }
    const nextCfg: CustomAgentConfig = {
      id: cleanId,
      displayName: customForm.displayName.trim() || cleanId,
      command: customForm.command.trim(),
      args: customForm.args.trim() ? customForm.args.trim().split(/\s+/) : undefined,
      protocol: customForm.protocol,
    }
    const saved = await api.saveLocalAgentConfig({
      customAgents: [...settings.customAgents.filter(c => c.id !== cleanId), nextCfg],
    })
    setSettings(saved)
    setCustomModalOpen(false)
    setCustomForm({ id: '', displayName: '', command: '', args: '', protocol: 'acp' })
    notify(`已添加自定义智能体 @${cleanId}`)
    await refreshAll(true)
  }

  const copyHint = (text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text)
    }
    notify(`已复制命令：${text}`)
  }

  const usageSummary = useMemo(() => {
    let totalTokens = 0
    let totalCost = 0
    for (const r of runs) {
      totalTokens += (r.metrics.inputTokens ?? 0) + (r.metrics.outputTokens ?? 0)
      totalCost += r.metrics.costUsd ?? 0
    }
    return { count: runs.length, totalTokens, totalCost }
  }, [runs])

  return (
    <div data-testid="local-agents-page" style={{ padding: '18px 22px', background: '#fbfdfb', minHeight: '100%', fontFamily: 'inherit' }}>
      {/* Top Toolbar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
        <div>
          <h2 style={{ margin: '0 0 4px', fontSize: 18 }}>{t('title')}</h2>
          <div style={{ fontSize: 12.5, color: '#586d68' }}>
            {t('subtitle')}
            {probedAt && <span style={{ marginLeft: 8 }}>{probedAt.slice(11, 19)}</span>}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            data-testid="reprobe-all-btn"
            disabled={probing}
            onClick={() => void refreshAll(true)}
            style={outlineBtnStyle}
          >
            {probing ? '…' : `↻ ${t('reprobeAll')}`}
          </button>
          <button
            type="button"
            data-testid="add-custom-agent-btn"
            onClick={() => setCustomModalOpen(true)}
            style={primaryBtnStyle}
          >
            + {t('addCustomAgent')}
          </button>
        </div>
      </div>

      {toastMsg && (
        <div data-testid="agents-page-toast" style={{ marginBottom: 12, padding: '8px 12px', borderRadius: 8, background: '#172a27', color: '#f0f7f4', fontSize: 12.5 }}>
          {toastMsg}
        </div>
      )}

      {/* Agent Health Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 14, marginBottom: 18 }}>
        {agents.map(agent => {
          const tok = getAgentBrandToken(agent.id)
          const badge = stateBadge(agent.state, t)
          const cardBg = agent.state === 'needs-auth'
            ? '#fffdf9'
            : agent.state === 'not-installed'
              ? '#fafafa'
              : agent.state === 'unavailable'
                ? '#fffafa'
                : '#ffffff'
          const cardBorder = agent.state === 'needs-auth'
            ? STATUS_TOKENS.warn.line
            : agent.state === 'unavailable'
              ? STATUS_TOKENS.danger.line
              : '#dce5e0'

          return (
            <div
              key={agent.id}
              data-testid={`agent-card-${agent.id}`}
              data-state={agent.state}
              style={{
                background: cardBg,
                border: `1px solid ${cardBorder}`,
                borderRadius: 12,
                padding: '14px 16px',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    fontWeight: 700,
                    fontSize: 13.5,
                    padding: '2px 9px',
                    borderRadius: 999,
                    background: tok.soft,
                    color: tok.accent,
                    border: `1px solid ${tok.line}`,
                  }}
                >
                  {agent.displayName}
                </span>
                <span
                  data-testid={`agent-state-${agent.id}`}
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: badge.bg,
                    color: badge.fg,
                    border: `1px solid ${badge.border}`,
                  }}
                >
                  {badge.label}
                </span>
              </div>

              <div style={{ fontSize: 12, color: '#586d68', fontFamily: 'ui-monospace, Menlo, monospace' }}>
                {agent.executablePath
                  ? `${agent.executablePath}${agent.version ? ` · v${agent.version}` : ''}${agent.defaultModel ? ` · ${agent.defaultModel}` : ''}`
                  : agent.diagnostic ?? `未在 PATH 中找到 ${agent.id} 可执行文件`}
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <span data-testid={`agent-bridge-${agent.id}`} style={{ fontSize: 11, padding: '1px 7px', borderRadius: 999, background: '#edf1fe', color: '#3b5bdb', border: '1px solid #c5d1fa' }}>
                  {bridgeLabel(agent.bridgeTier, t)}
                </span>
                {agent.bridgeInstallable && agent.state === 'ready' && (
                  <button
                    type="button"
                    data-testid={`install-bridge-${agent.id}`}
                    disabled={installingId === agent.id}
                    onClick={() => void handleInstallBridge(agent.id)}
                    style={{ padding: '2px 8px', borderRadius: 7, border: '1px solid #bcdcc9', background: '#e1f3ea', color: '#11654f', fontSize: 11.5, cursor: 'pointer' }}
                  >
                    {installingId === agent.id ? '…' : t('enableAcp')}
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, paddingTop: 8, borderTop: '1px solid #eef3f0', gap: 6, flexWrap: 'wrap' }}>
                {agent.state === 'ready' ? (
                  <>
                    <span style={{ fontSize: 11.5, color: '#586d68' }}>探测耗时 {agent.latencyMs}ms</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => {
                          void refreshAll(true).then(() => notify(`${agent.displayName} OK`))
                        }}
                        style={outlineBtnStyle}
                      >
                        {t('testConnection')}
                      </button>
                      <button
                        type="button"
                        data-testid={`use-in-chat-${agent.id}`}
                        onClick={() => props.onUseInChat?.(agent.id)}
                        style={primaryBtnStyle}
                      >
                        {t('useInChat')}
                      </button>
                    </div>
                  </>
                ) : agent.state === 'needs-auth' ? (
                  <>
                    <span style={{ fontSize: 11.5, color: STATUS_TOKENS.warn.fg }}>尚未完成本地登录</span>
                    {agent.loginHint && (
                      <button type="button" onClick={() => copyHint(agent.loginHint!)} style={outlineBtnStyle}>
                        复制 {agent.loginHint}
                      </button>
                    )}
                  </>
                ) : agent.state === 'not-installed' ? (
                  <>
                    <span style={{ fontSize: 11.5, color: '#586d68' }}>安装：{agent.installHint ?? '见官方文档'}</span>
                    {agent.installHint && (
                      <button type="button" onClick={() => copyHint(agent.installHint!)} style={outlineBtnStyle}>
                        复制安装命令
                      </button>
                    )}
                  </>
                ) : (
                  <span style={{ fontSize: 11.5, color: STATUS_TOKENS.danger.fg }}>
                    {agent.diagnostic ?? '探测超时或服务无响应'}
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {/* Global Governance Policy Bar */}
      <div data-testid="policy-bar" style={{ background: '#ffffff', border: '1px solid #dce5e0', borderRadius: 10, padding: '12px 14px', marginBottom: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, fontSize: 12.5 }}>
          <div>
            <strong>{t('policyTitle')}:</strong>
            {' '}<code>{settings.totalTimeoutSeconds}s</code> ·
            {' '}<code>{settings.idleTimeoutSeconds}s</code> ·
            {' '}max <code>{settings.maxConcurrency}</code> ·
            {' '}<code>{settings.defaultPermissionMode}</code>
          </div>
          <button type="button" data-testid="edit-policy-btn" onClick={() => setEditingPolicy(v => !v)} style={outlineBtnStyle}>
            {editingPolicy ? t('closeDrawer') : t('editPolicy')}
          </button>
        </div>

        {editingPolicy && (
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid #eef3f0', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 10, fontSize: 12 }}>
            <label>
              默认权限模式
              <select
                value={settings.defaultPermissionMode}
                onChange={e => setSettings(s => ({ ...s, defaultPermissionMode: e.target.value as PermissionMode }))}
                style={{ display: 'block', width: '100%', marginTop: 4, padding: 4 }}
              >
                <option value="readonly">readonly</option>
                <option value="approve">approve</option>
                <option value="auto">auto</option>
              </select>
            </label>
            <label>
              单任务总超时 (s)
              <input
                type="number"
                min={30}
                max={1800}
                value={settings.totalTimeoutSeconds}
                onChange={e => setSettings(s => ({ ...s, totalTimeoutSeconds: Number(e.target.value) || 600 }))}
                style={{ display: 'block', width: '100%', marginTop: 4, padding: 4 }}
              />
            </label>
            <label>
              静默超时 (s)
              <input
                type="number"
                min={15}
                max={900}
                value={settings.idleTimeoutSeconds}
                onChange={e => setSettings(s => ({ ...s, idleTimeoutSeconds: Number(e.target.value) || 120 }))}
                style={{ display: 'block', width: '100%', marginTop: 4, padding: 4 }}
              />
            </label>
            <label>
              最大并行数
              <input
                type="number"
                min={1}
                max={8}
                value={settings.maxConcurrency}
                onChange={e => setSettings(s => ({ ...s, maxConcurrency: Number(e.target.value) || 2 }))}
                style={{ display: 'block', width: '100%', marginTop: 4, padding: 4 }}
              />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 18 }}>
              <input
                type="checkbox"
                checked={settings.autoInstallBridges}
                onChange={e => setSettings(s => ({ ...s, autoInstallBridges: e.target.checked }))}
              />
              自动补齐 ACP 桥接
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 18 }}>
              <input
                type="checkbox"
                checked={settings.enableWorktreeIsolation}
                onChange={e => setSettings(s => ({ ...s, enableWorktreeIsolation: e.target.checked }))}
              />
              并行写入启用 Git Worktree 隔离
            </label>
            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" data-testid="save-policy-btn" onClick={() => void handleSavePolicy()} style={primaryBtnStyle}>
                {t('savePolicy')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Run History & Aggregate Usage Summary (P2) */}
      <div data-testid="run-history-panel" style={{ background: '#ffffff', border: '1px solid #dce5e0', borderRadius: 10, padding: '12px 14px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <strong style={{ fontSize: 13 }}>{t('runHistory')}</strong>
          <span style={{ fontSize: 12, color: '#586d68' }}>
            共 {usageSummary.count} 次任务 · {usageSummary.totalTokens.toLocaleString()} tokens · ${usageSummary.totalCost.toFixed(3)}
          </span>
        </div>
        {runs.length === 0 ? (
          <div style={{ fontSize: 12, color: '#586d68' }}>尚无委派运行记录。</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {runs.slice(0, 20).map(r => (
              <div key={r.runId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '6px 8px', borderRadius: 7, background: '#f8fbf9', gap: 10 }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  <strong>{r.displayName}</strong> · {r.prompt}
                </span>
                <span style={{ flexShrink: 0, color: '#586d68', fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5 }}>
                  {r.status} · {(r.metrics.durationMs / 1000).toFixed(1)}s · {r.metrics.filesChanged} files
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add Custom ACP/CLI Modal (P2) */}
      {customModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="custom-agent-modal"
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,30,26,0.38)', display: 'grid', placeItems: 'center', zIndex: 50 }}
        >
          <div style={{ width: 420, maxWidth: '92vw', background: '#ffffff', borderRadius: 12, padding: 18, border: '1px solid #dce5e0' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 15 }}>添加自定义 ACP / CLI 智能体</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12.5 }}>
              <label>
                标识 ID（如 <code>gemini</code>、<code>opencode</code>）
                <input
                  data-testid="custom-id-input"
                  value={customForm.id}
                  onChange={e => setCustomForm(f => ({ ...f, id: e.target.value }))}
                  style={{ display: 'block', width: '100%', marginTop: 4, padding: 6, border: '1px solid #dce5e0', borderRadius: 6 }}
                />
              </label>
              <label>
                展示名称
                <input
                  data-testid="custom-name-input"
                  value={customForm.displayName}
                  onChange={e => setCustomForm(f => ({ ...f, displayName: e.target.value }))}
                  style={{ display: 'block', width: '100%', marginTop: 4, padding: 6, border: '1px solid #dce5e0', borderRadius: 6 }}
                />
              </label>
              <label>
                可执行命令
                <input
                  data-testid="custom-cmd-input"
                  value={customForm.command}
                  onChange={e => setCustomForm(f => ({ ...f, command: e.target.value }))}
                  placeholder="gemini"
                  style={{ display: 'block', width: '100%', marginTop: 4, padding: 6, border: '1px solid #dce5e0', borderRadius: 6 }}
                />
              </label>
              <label>
                启动参数模板（支持 <code>{'{{prompt}}'}</code> / <code>{'{{cwd}}'}</code>）
                <input
                  data-testid="custom-args-input"
                  value={customForm.args}
                  onChange={e => setCustomForm(f => ({ ...f, args: e.target.value }))}
                  placeholder="--experimental-acp"
                  style={{ display: 'block', width: '100%', marginTop: 4, padding: 6, border: '1px solid #dce5e0', borderRadius: 6 }}
                />
              </label>
              <label>
                协议模式
                <select
                  data-testid="custom-protocol-select"
                  value={customForm.protocol}
                  onChange={e => setCustomForm(f => ({ ...f, protocol: e.target.value as CustomAgentProtocol }))}
                  style={{ display: 'block', width: '100%', marginTop: 4, padding: 6, border: '1px solid #dce5e0', borderRadius: 6 }}
                >
                  <option value="acp">ACP (JSON-RPC over stdio)</option>
                  <option value="ndjson">NDJSON 结构化流</option>
                  <option value="plain-text">Plain-text 纯文本行流兜底</option>
                </select>
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" onClick={() => setCustomModalOpen(false)} style={outlineBtnStyle}>取消</button>
                <button type="button" data-testid="custom-save-btn" onClick={() => void handleAddCustomAgent()} style={primaryBtnStyle}>保存并探测</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const outlineBtnStyle = {
  padding: '4px 10px',
  borderRadius: 8,
  border: '1px solid #dce5e0',
  background: '#ffffff',
  color: '#1b302d',
  fontSize: 12,
  cursor: 'pointer',
} as const

const primaryBtnStyle = {
  padding: '4px 12px',
  borderRadius: 8,
  border: 0,
  background: '#11654f',
  color: '#ffffff',
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
} as const
