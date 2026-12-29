import { useMemo, useState, type CSSProperties, type ReactElement } from 'react'
import {
  getAgentModelSuggestions,
  getNativeModelConfigInfo,
  normalizeConfiguredModel,
  type DiscoveredModelsResult,
} from '../shared/models.js'
import {
  getAgentBrandToken,
  type LocalAgentId,
  type LocalAgentProbeStatus,
} from '../shared/protocol.js'
import { defaultTranslator, type Translator } from './i18n.js'

export interface ModelConfigModalProps {
  agent: LocalAgentProbeStatus
  initialTab?: 'models' | 'native'
  activeModel?: string
  userPresets: readonly string[]
  discovered?: DiscoveredModelsResult
  discoveringModels: boolean
  launchingNativeConfig: boolean
  refreshingStatus?: boolean
  notice?: { tone: 'success' | 'warn'; text: string } | null
  onSelectModel: (agentId: LocalAgentId, model?: string) => Promise<void> | void
  onAddCustomModel: (agentId: LocalAgentId, modelId: string) => Promise<void> | void
  onRemoveCustomModel: (agentId: LocalAgentId, modelId: string) => Promise<void> | void
  onLaunchNativeConfig: (agent: LocalAgentProbeStatus, target: 'terminal' | 'config-file') => Promise<void> | void
  onLaunchNativeLogin: (agent: LocalAgentProbeStatus) => Promise<void> | void
  onRefreshStatus?: (agent: LocalAgentProbeStatus) => Promise<void> | void
  onGuideViaAgent: (agent: LocalAgentProbeStatus) => Promise<void> | void
  onClose: () => void
  t?: Translator
}

interface ModelGroup {
  label: string
  models: string[]
}

function classifyModelGroup(modelId: string, userPresetSet: ReadonlySet<string>): string {
  if (userPresetSet.has(modelId)) return '已自定义添加'
  if (modelId.includes('/')) {
    return modelId.split('/')[0]
  }
  if (modelId.includes(':')) {
    return modelId.split(':')[0]
  }
  const lower = modelId.toLowerCase()
  if (lower.startsWith('claude') || lower === 'sonnet' || lower === 'opus' || lower === 'haiku') return 'Claude'
  if (lower.startsWith('gpt') || /^o[134](?:-|$)/.test(lower)) return 'OpenAI / GPT'
  if (lower.startsWith('gemini')) return 'Gemini'
  if (lower.startsWith('glm')) return 'GLM'
  if (lower.startsWith('deepseek')) return 'DeepSeek'
  if (lower.startsWith('kimi')) return 'Kimi'
  if (lower.startsWith('minimax')) return 'MiniMax'
  if (lower.startsWith('qwen')) return 'Qwen'
  if (lower.startsWith('doubao')) return 'Doubao'
  if (lower.startsWith('composer')) return 'Cursor'
  return '其他模型'
}

export function groupModelsForDisplay(
  models: readonly string[],
  userPresetSet: ReadonlySet<string>,
): ModelGroup[] {
  const buckets = new Map<string, string[]>()
  for (const m of models) {
    const grp = classifyModelGroup(m, userPresetSet)
    const list = buckets.get(grp)
    if (list) list.push(m)
    else buckets.set(grp, [m])
  }
  return [...buckets.entries()].map(([label, list]) => ({ label, models: list }))
}

/**
 * Clean, scannable two-tab modal for configuring a local agent's default model
 * (supports 40+ models cleanly via search + grouped vertical list) and launching
 * native CLI / Desktop configuration & login flows.
 */
export function ModelConfigModal(props: ModelConfigModalProps): ReactElement {
  const t = props.t ?? defaultTranslator
  const { agent, discovered } = props
  const [tab, setTab] = useState<'models' | 'native'>(props.initialTab ?? 'models')
  const [searchOrCustom, setSearchOrCustom] = useState('')
  const isLoggedIn = agent.state === 'ready'

  const tok = getAgentBrandToken(agent.id)
  const nativeInfo = discovered?.nativeConfig ?? getNativeModelConfigInfo(agent.id)
  const userPresetSet = useMemo(() => new Set(props.userPresets), [props.userPresets])

  const allCandidates = useMemo(
    () =>
      getAgentModelSuggestions(
        agent.id,
        props.userPresets,
        discovered?.nativeDefaultModel ?? agent.defaultModel,
        props.activeModel,
        discovered?.models,
      ),
    [agent.id, props.userPresets, discovered?.nativeDefaultModel, discovered?.models, agent.defaultModel, props.activeModel],
  )

  const trimmedInput = searchOrCustom.trim()
  const lowerQuery = trimmedInput.toLowerCase()

  const filteredModels = useMemo(() => {
    if (!lowerQuery) return allCandidates
    return allCandidates.filter(m => m.toLowerCase().includes(lowerQuery))
  }, [allCandidates, lowerQuery])

  const groupedModels = useMemo(
    () => groupModelsForDisplay(filteredModels, userPresetSet),
    [filteredModels, userPresetSet],
  )
  const showGroupHeaders = groupedModels.length > 1 || filteredModels.length >= 6

  const cleanCustomCandidate = normalizeConfiguredModel(trimmedInput)
  const exactExists = cleanCustomCandidate
    ? allCandidates.some(m => m.toLowerCase() === cleanCustomCandidate.toLowerCase())
    : true
  const canAddCustom = Boolean(cleanCustomCandidate && !exactExists)

  const hasConfigFile = nativeInfo.configPath.startsWith('~/')
  const effectiveLabel = props.activeModel ?? t('modelFollowDefault')

  const handleAddCustom = async () => {
    if (!cleanCustomCandidate) return
    await props.onAddCustomModel(agent.id, cleanCustomCandidate)
    setSearchOrCustom('')
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${agent.displayName} ${t('modelConfigTitle')}`}
      data-testid="model-config-modal"
      onClick={props.onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.45)',
        backdropFilter: 'blur(2px)',
        display: 'grid',
        placeItems: 'center',
        zIndex: 55,
        padding: 16,
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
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
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px 12px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
            <div
              aria-hidden="true"
              style={{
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
              }}
            >
              {tok.mark}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: '#0f172a' }}>
                  {agent.displayName}
                </h3>
                <span
                  data-testid="model-modal-active-badge"
                  style={{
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
                  }}
                >
                  {effectiveLabel}
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                {props.discoveringModels
                  ? t('modelDiscovering')
                  : discovered?.nativeDefaultModel
                    ? `${t('modelNativeDetected')}: ${discovered.nativeDefaultModel}`
                    : nativeInfo.interactiveHint}
              </div>
            </div>
          </div>

          <button
            type="button"
            aria-label={t('closeDrawer')}
            data-testid="close-model-modal-btn"
            onClick={props.onClose}
            style={{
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
            }}
          >
            ✕
          </button>
        </div>

        {/* Segmented Tabs */}
        <div
          role="tablist"
          style={{
            padding: '0 20px 12px',
            borderBottom: '1px solid #f1f5f9',
            display: 'flex',
            gap: 6,
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'models'}
            data-testid="model-modal-tab-models"
            onClick={() => setTab('models')}
            style={{
              ...segTabStyle,
              background: tab === 'models' ? '#0f766e' : '#f1f5f9',
              color: tab === 'models' ? '#ffffff' : '#475569',
            }}
          >
            <span>{t('modelTabSelect')}</span>
            <span
              style={{
                fontSize: 10.5,
                padding: '0 6px',
                borderRadius: 999,
                background: tab === 'models' ? 'rgba(255,255,255,0.22)' : '#e2e8f0',
                color: tab === 'models' ? '#ffffff' : '#64748b',
              }}
            >
              {allCandidates.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'native'}
            data-testid="model-modal-tab-native"
            onClick={() => setTab('native')}
            style={{
              ...segTabStyle,
              background: tab === 'native' ? '#0f766e' : '#f1f5f9',
              color: tab === 'native' ? '#ffffff' : '#475569',
            }}
          >
            {t('modelNativeSection')}
          </button>
        </div>

        {/* Tab Body */}
        {tab === 'models' ? (
          <div style={{ padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0, flex: 1 }}>
            {/* Unified Search / Custom Model Input */}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '0 10px',
                  borderRadius: 9,
                  border: '1px solid #cbd5e1',
                  background: '#f8fafc',
                }}
              >
                <span aria-hidden="true" style={{ fontSize: 12.5, color: '#94a3b8' }}>🔍</span>
                <input
                  type="text"
                  data-testid="custom-model-input"
                  value={searchOrCustom}
                  onChange={e => setSearchOrCustom(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      if (canAddCustom) {
                        void handleAddCustom()
                      } else if (filteredModels.length === 1) {
                        void props.onSelectModel(agent.id, filteredModels[0])
                      }
                    }
                  }}
                  placeholder={t('modelSearchOrAddPlaceholder')}
                  style={{
                    flex: 1,
                    border: 0,
                    outline: 'none',
                    background: 'transparent',
                    padding: '8px 0',
                    fontSize: 12.5,
                    color: '#0f172a',
                  }}
                />
                {searchOrCustom && (
                  <button
                    type="button"
                    aria-label="Clear"
                    onClick={() => setSearchOrCustom('')}
                    style={{ border: 0, background: 'transparent', color: '#94a3b8', cursor: 'pointer', fontSize: 11.5 }}
                  >
                    ✕
                  </button>
                )}
              </div>

              {canAddCustom && (
                <button
                  type="button"
                  data-testid="add-custom-model-btn"
                  onClick={() => void handleAddCustom()}
                  style={{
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
                  }}
                >
                  + {t('modelAddAndUse')}
                </button>
              )}
            </div>

            {/* Featured Follow-Default Option */}
            {!lowerQuery && (
              <button
                type="button"
                data-testid="model-option-auto"
                onClick={() => void props.onSelectModel(agent.id, undefined)}
                style={{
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
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 650, color: !props.activeModel ? '#0f766e' : '#0f172a' }}>
                    {t('modelFollowDefault')}
                  </div>
                  <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                    {discovered?.nativeDefaultModel
                      ? `沿用本机默认（${discovered.nativeDefaultModel}），不强制传 --model`
                      : '沿用该智能体本机默认配置，不强制传 --model'}
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: '50%',
                    border: !props.activeModel ? '5px solid #0f766e' : '1.5px solid #cbd5e1',
                    background: '#ffffff',
                    boxSizing: 'border-box',
                    flexShrink: 0,
                  }}
                />
              </button>
            )}

            {/* Clean Grouped Vertical Scroll List */}
            <div
              data-testid="model-grouped-list"
              style={{
                flex: 1,
                minHeight: 120,
                maxHeight: 270,
                overflowY: 'auto',
                border: '1px solid #e2e8f0',
                borderRadius: 10,
                background: '#ffffff',
              }}
            >
              {filteredModels.length === 0 ? (
                <div style={{ padding: '20px 14px', textAlign: 'center', fontSize: 12, color: '#64748b' }}>
                  <div>未找到匹配的预设模型</div>
                  {canAddCustom && (
                    <div style={{ marginTop: 6, color: '#0f766e', fontWeight: 500 }}>
                      按回车或点击右上角「+ {t('modelAddAndUse')}」直接使用 <code>{cleanCustomCandidate}</code>
                    </div>
                  )}
                </div>
              ) : (
                groupedModels.map((group, gIdx) => (
                  <div key={group.label}>
                    {showGroupHeaders && (
                      <div
                        style={{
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
                        }}
                      >
                        <span>{group.label}</span>
                        <span style={{ color: '#94a3b8', fontWeight: 500 }}>{group.models.length}</span>
                      </div>
                    )}

                    {group.models.map((modelId, idx) => {
                      const selected = props.activeModel === modelId
                      const isUserCustom = userPresetSet.has(modelId)
                      const isNativeDefault = discovered?.nativeDefaultModel === modelId
                      return (
                        <div
                          key={modelId}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            borderBottom: idx === group.models.length - 1 ? 0 : '1px solid #f8fafc',
                            background: selected ? '#f0fdfa' : '#ffffff',
                          }}
                        >
                          <button
                            type="button"
                            data-testid={`model-option-${modelId}`}
                            onClick={() => void props.onSelectModel(agent.id, modelId)}
                            style={{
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
                            }}
                          >
                            <span
                              aria-hidden="true"
                              style={{
                                width: 15,
                                height: 15,
                                borderRadius: '50%',
                                border: selected ? '4.5px solid #0f766e' : '1.5px solid #cbd5e1',
                                background: '#ffffff',
                                boxSizing: 'border-box',
                                flexShrink: 0,
                              }}
                            />
                            <code
                              title={modelId}
                              style={{
                                fontSize: 12.5,
                                fontWeight: selected ? 650 : 500,
                                color: selected ? '#0f766e' : '#1e293b',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                flex: 1,
                              }}
                            >
                              {modelId}
                            </code>
                            {isNativeDefault && (
                              <span style={tinyBadgeStyle('#eff6ff', '#1d4ed8')}>本机默认</span>
                            )}
                            {isUserCustom && (
                              <span style={tinyBadgeStyle('#f1f5f9', '#475569')}>自定义</span>
                            )}
                          </button>

                          {isUserCustom && (
                            <button
                              type="button"
                              aria-label={`Remove ${modelId}`}
                              data-testid={`model-remove-${modelId}`}
                              onClick={() => void props.onRemoveCustomModel(agent.id, modelId)}
                              style={{
                                border: 0,
                                background: 'transparent',
                                color: '#94a3b8',
                                cursor: 'pointer',
                                padding: '6px 12px 6px 4px',
                                fontSize: 11.5,
                                flexShrink: 0,
                              }}
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          /* Tab 2: Native Setup & Account Sign-In */
          <div
            data-testid="native-model-config-box"
            style={{ padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto' }}
          >
            <div style={{ fontSize: 12, color: '#64748b', lineHeight: 1.5 }}>
              {nativeInfo.summaryZh}
            </div>

            {/* Action 1: Native CLI / Account Sign-In (most important, placed first) */}
            <div
              data-testid="native-login-row"
              style={{
                ...actionRowStyle,
                background: isLoggedIn ? '#f0fdf4' : '#fffbeb',
                borderColor: isLoggedIn ? '#bbf7d0' : '#fde68a',
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: '#0f172a' }}>
                    {isLoggedIn ? '账号状态' : '账号登录'}
                  </span>
                  <span
                    data-testid="native-login-status-badge"
                    style={{
                      fontSize: 10.5,
                      fontWeight: 650,
                      padding: '1px 7px',
                      borderRadius: 999,
                      background: isLoggedIn ? '#dcfce7' : '#fef3c7',
                      color: isLoggedIn ? '#15803d' : '#b45309',
                    }}
                  >
                    {isLoggedIn ? '✓ 已登录' : '未登录'}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: isLoggedIn ? '#166534' : '#92400e', opacity: 0.9, marginTop: 2 }}>
                  {isLoggedIn
                    ? '当前账号已认证可用，如需更换账号可点击右侧切换'
                    : (agent.loginHint || '调起本机 CLI / 浏览器完成登录授权')}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                {props.onRefreshStatus && (
                  <button
                    type="button"
                    data-testid="refresh-login-status-btn"
                    disabled={props.refreshingStatus}
                    onClick={() => void props.onRefreshStatus?.(agent)}
                    style={{
                      ...actionBtnStyle,
                      opacity: props.refreshingStatus ? 0.7 : 1,
                      cursor: props.refreshingStatus ? 'wait' : 'pointer',
                    }}
                  >
                    {props.refreshingStatus ? '探测中…' : '↻ 刷新状态'}
                  </button>
                )}
                <button
                  type="button"
                  data-testid="launch-native-login-btn"
                  disabled={props.launchingNativeConfig}
                  onClick={() => void props.onLaunchNativeLogin(agent)}
                  style={
                    isLoggedIn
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
                        }
                  }
                >
                  {isLoggedIn ? '切换账号' : '去登录'}
                </button>
              </div>
            </div>

            {/* Action 2: Open Config File */}
            {hasConfigFile && (
              <div style={actionRowStyle}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: '#0f172a' }}>{t('modelOpenConfigFile')}</div>
                  <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2, fontFamily: 'ui-monospace, Menlo, monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {nativeInfo.configPath}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="launch-native-model-file"
                  disabled={props.launchingNativeConfig}
                  onClick={() => void props.onLaunchNativeConfig(agent, 'config-file')}
                  style={actionBtnStyle}
                >
                  打开文件
                </button>
              </div>
            )}

            {/* Action 3: AI Guided Setup */}
            <div
              style={{
                ...actionRowStyle,
                background: '#f5f3ff',
                borderColor: '#ddd6fe',
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 650, color: '#4338ca' }}>✨ {t('modelGuideViaAgent')}</div>
                <div style={{ fontSize: 11.5, color: '#4f46e5', opacity: 0.85, marginTop: 2 }}>
                  转交 DSH 主智能体自动查看可用模型并帮你修改原生配置
                </div>
              </div>
              <button
                type="button"
                data-testid="guide-native-model-agent"
                onClick={() => void props.onGuideViaAgent(agent)}
                style={{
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
                }}
              >
                发起对话 →
              </button>
            </div>

            {props.notice && (
              <div
                data-testid="native-model-config-notice"
                role="status"
                style={{
                  padding: '8px 11px',
                  borderRadius: 9,
                  fontSize: 12,
                  lineHeight: 1.45,
                  background: props.notice.tone === 'success' ? '#ecfdf5' : '#fffbeb',
                  color: props.notice.tone === 'success' ? '#065f46' : '#92400e',
                  border: props.notice.tone === 'success' ? '1px solid #a7f3d0' : '1px solid #fde68a',
                }}
              >
                {props.notice.text}
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div
          style={{
            padding: '11px 20px',
            background: '#f8fafc',
            borderTop: '1px solid #f1f5f9',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
          }}
        >
          {tab === 'models' ? (
            <button
              type="button"
              onClick={() => setTab('native')}
              style={{
                border: 0,
                background: 'transparent',
                color: '#0f766e',
                fontSize: 12,
                fontWeight: 500,
                cursor: 'pointer',
                padding: 0,
              }}
            >
              需要修改原生配置或切换账号？→
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setTab('models')}
              style={{
                border: 0,
                background: 'transparent',
                color: '#64748b',
                fontSize: 12,
                fontWeight: 500,
                cursor: 'pointer',
                padding: 0,
              }}
            >
              ← 返回选择模型
            </button>
          )}

          <button
            type="button"
            onClick={props.onClose}
            style={{
              padding: '5px 14px',
              borderRadius: 8,
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: '#0f172a',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            完成
          </button>
        </div>
      </div>
    </div>
  )
}

function tinyBadgeStyle(bg: string, fg: string): CSSProperties {
  return {
    fontSize: 10.5,
    fontWeight: 600,
    padding: '1px 6px',
    borderRadius: 999,
    background: bg,
    color: fg,
    flexShrink: 0,
  }
}

const segTabStyle: CSSProperties = {
  padding: '5px 12px',
  borderRadius: 8,
  border: 0,
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
}

const actionRowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  padding: '11px 13px',
  borderRadius: 11,
  border: '1px solid #e2e8f0',
  background: '#ffffff',
}

const actionBtnStyle: CSSProperties = {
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
}
