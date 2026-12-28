import { useEffect, useRef, useState, type ReactElement } from 'react'
import {
  getAgentBrandToken,
  STATUS_TOKENS,
  type ApprovalDecision,
  type DelegationRunSnapshot,
  type DelegationRunStep,
  type LocalAgentId,
} from '../shared/protocol.js'
import { defaultTranslator, type Translator } from './i18n.js'

export interface DelegationRunCardProps {
  snapshot: DelegationRunSnapshot
  /** Optional adapter capability flag for resume (defaults to true). */
  supportsResume?: boolean
  /** Fallback ready agent offered when status === 'failed' and errorCode === 'AUTH_REQUIRED'. */
  fallbackAgent?: { id: LocalAgentId; displayName: string }
  onStop?: (runId: string) => void
  onExtendTimeout?: (runId: string) => void
  onResolveApproval?: (runId: string, approvalId: string, decision: ApprovalDecision) => void
  onFollowUp?: (agentId: LocalAgentId, localSessionId?: string) => void
  onOpenDiff?: (snapshot: DelegationRunSnapshot, focusFile?: string) => void
  onOpenLoginGuide?: (agentId: LocalAgentId) => void
  onFallbackExecute?: (agentId: LocalAgentId, prompt: string) => void
  onCopySummary?: (summary: string) => void
  t?: Translator
}

function stepIcon(kind: DelegationRunStep['kind']): string {
  switch (kind) {
    case 'thinking': return '💭'
    case 'read': return '📖'
    case 'edit': return '✏️'
    case 'shell': return '💻'
    case 'search': return '🔍'
    case 'mcp': return '🧩'
    case 'approval': return '🚫'
    default: return '⚙️'
  }
}

export function DelegationRunCard(props: DelegationRunCardProps): ReactElement {
  const t = props.t ?? defaultTranslator
  const { snapshot } = props
  const token = getAgentBrandToken(snapshot.agent)
  const isRunning = snapshot.status === 'queued' || snapshot.status === 'starting' || snapshot.status === 'running'
  const isWaiting = snapshot.status === 'awaiting_approval'
  const isCompleted = snapshot.status === 'completed'
  const isFailed = snapshot.status === 'failed' || snapshot.status === 'timeout'
  const isAborted = snapshot.status === 'aborted'
  const isActive = isRunning || isWaiting

  const [collapsed, setCollapsed] = useState(false)
  const [manuallyToggled, setManuallyToggled] = useState(false)
  const [elapsedMs, setElapsedMs] = useState<number>(() => snapshot.metrics.durationMs)
  const [autoFollow, setAutoFollow] = useState(true)
  const [denyOpen, setDenyOpen] = useState(false)
  const [denyReason, setDenyReason] = useState('')
  const [copied, setCopied] = useState(false)

  const stepsRef = useRef<HTMLDivElement>(null)

  // Live 100ms elapsed timer while active
  useEffect(() => {
    if (!isActive) {
      setElapsedMs(snapshot.metrics.durationMs)
      return
    }
    const startTs = Date.parse(snapshot.startedAt) || Date.now()
    const handle = setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - startTs))
    }, 100)
    return () => clearInterval(handle)
  }, [isActive, snapshot.startedAt, snapshot.metrics.durationMs])

  // Auto-scroll to latest step while autoFollow is enabled
  useEffect(() => {
    if (!autoFollow || !stepsRef.current) return
    stepsRef.current.scrollTop = stepsRef.current.scrollHeight
  }, [snapshot.steps.length, autoFollow])

  // Auto-collapse >3 steps 500ms after completion unless user manually toggled or run failed
  useEffect(() => {
    if (!isCompleted || manuallyToggled || snapshot.steps.length <= 3) return
    const timer = setTimeout(() => setCollapsed(true), 500)
    return () => clearTimeout(timer)
  }, [isCompleted, manuallyToggled, snapshot.steps.length])

  const handleStepsScroll = () => {
    const el = stepsRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24
    setAutoFollow(nearBottom)
  }

  const handleCopySummary = () => {
    if (!snapshot.summary) return
    if (props.onCopySummary) {
      props.onCopySummary(snapshot.summary)
    } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(snapshot.summary)
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  const borderLeftColor = isFailed ? STATUS_TOKENS.danger.fg : token.accent
  const outerShadow = isWaiting ? `0 0 0 2px ${STATUS_TOKENS.warn.line}` : '0 2px 10px rgba(25,60,48,0.06)'
  const headerBg = isWaiting ? '#fffaf2' : isFailed ? '#fdf6f5' : '#f9fbfa'
  const dotColor = isWaiting
    ? '#e08b1b'
    : isRunning
      ? '#149e77'
      : isCompleted
        ? '#169c65'
        : isAborted
          ? '#6b7b76'
          : STATUS_TOKENS.danger.fg

  const durationLabel = `${(elapsedMs / 1000).toFixed(1)}s`
  const canResume = props.supportsResume !== false

  return (
    <div
      data-testid="delegation-run-card"
      data-status={snapshot.status}
      data-agent={snapshot.agent}
      style={{
        border: '1px solid #dce5e0',
        borderLeft: `3.5px solid ${borderLeftColor}`,
        borderRadius: 12,
        background: '#ffffff',
        overflow: 'hidden',
        boxShadow: outerShadow,
      }}
    >
      {/* Header */}
      <div
        role="button"
        tabIndex={0}
        data-testid="run-card-header"
        onClick={() => {
          setManuallyToggled(true)
          setCollapsed(c => !c)
        }}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setManuallyToggled(true)
            setCollapsed(c => !c)
          }
        }}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '9px 12px',
          background: headerBg,
          borderBottom: '1px solid #dce5e0',
          cursor: 'pointer',
          userSelect: 'none',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span
            data-testid="run-status-dot"
            style={{ width: 8, height: 8, borderRadius: '50%', background: dotColor, flexShrink: 0 }}
          />
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              padding: '2px 8px',
              borderRadius: 999,
              background: token.soft,
              color: token.accent,
              border: `1px solid ${token.line}`,
              whiteSpace: 'nowrap',
            }}
          >
            {snapshot.displayName}
          </span>
          <span style={{ fontSize: 12.5, fontWeight: 650, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {snapshot.prompt}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: '#586d68', flexShrink: 0 }}>
          {isWaiting && <span style={{ color: STATUS_TOKENS.warn.fg, fontWeight: 650 }}>等待确认</span>}
          {isFailed && snapshot.errorCode === 'AUTH_REQUIRED' && (
            <span style={{ color: STATUS_TOKENS.danger.fg, fontWeight: 650 }}>未认证</span>
          )}
          {isAborted && <span style={{ color: '#586d68', fontWeight: 650 }}>已安全终止</span>}
          {collapsed && <span data-testid="collapsed-indicator">已折叠 ({snapshot.steps.length} 步) ▾</span>}
          <span data-testid="run-timer">{durationLabel}</span>
          {isActive && props.onStop && (
            <button
              type="button"
              data-testid="run-stop-btn"
              onClick={e => {
                e.stopPropagation()
                props.onStop?.(snapshot.runId)
              }}
              style={{
                padding: '2px 8px',
                borderRadius: 7,
                fontSize: 11.5,
                cursor: 'pointer',
                background: STATUS_TOKENS.danger.bg,
                color: STATUS_TOKENS.danger.fg,
                border: `1px solid ${STATUS_TOKENS.danger.line}`,
              }}
            >
              ⏹ {t('stopRun')}
            </button>
          )}
        </div>
      </div>

      {/* 30-second Pre-timeout Warning Bar */}
      {isActive && snapshot.timeoutWarning && (
        <div
          data-testid="timeout-warning-bar"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '7px 12px',
            background: STATUS_TOKENS.warn.bg,
            borderBottom: `1px solid ${STATUS_TOKENS.warn.line}`,
            fontSize: 12,
            color: STATUS_TOKENS.warn.fg,
          }}
        >
          <span>⚠️ {t('timeoutWarning')} ({snapshot.timeoutWarning.remainingSeconds}s)</span>
          {props.onExtendTimeout && (
            <button
              type="button"
              data-testid="extend-timeout-btn"
              onClick={() => props.onExtendTimeout?.(snapshot.runId)}
              style={{
                padding: '2px 9px',
                borderRadius: 6,
                border: `1px solid ${STATUS_TOKENS.warn.line}`,
                background: '#ffffff',
                color: STATUS_TOKENS.warn.fg,
                fontWeight: 600,
                cursor: 'pointer',
                fontSize: 11.5,
              }}
            >
              {t('extendTimeout')}
            </button>
          )}
        </div>
      )}

      {/* Steps Stream */}
      {!collapsed && snapshot.steps.length > 0 && (
        <div style={{ position: 'relative' }}>
          <div
            ref={stepsRef}
            data-testid="run-steps-list"
            onScroll={handleStepsScroll}
            style={{
              maxHeight: 280,
              overflowY: 'auto',
              padding: '8px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              fontSize: 12.5,
            }}
          >
            {snapshot.steps.map(step => (
              <div
                key={step.id}
                data-testid={`run-step-${step.id}`}
                onClick={() => {
                  if ((step.kind === 'edit' || step.kind === 'shell') && props.onOpenDiff) {
                    props.onOpenDiff(snapshot)
                  }
                }}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '18px minmax(0, 1fr) auto',
                  gap: 8,
                  padding: '4px 6px',
                  borderRadius: 6,
                  background: step.status === 'running' ? '#edf7f2' : '#fafcfb',
                  cursor: step.kind === 'edit' || step.kind === 'shell' ? 'pointer' : 'default',
                }}
              >
                <span>{stepIcon(step.kind)}</span>
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{step.title}</span>
                <span style={{ fontSize: 11, color: '#586d68', fontFamily: 'ui-monospace, Menlo, monospace' }}>
                  {step.status === 'running'
                    ? '进行中'
                    : step.durationMs !== undefined
                      ? `${(step.durationMs / 1000).toFixed(1)}s`
                      : step.status}
                </span>
                {step.outputPreview && (
                  <pre
                    style={{
                      gridColumn: '2 / 4',
                      margin: '4px 0 0',
                      padding: '6px 9px',
                      borderRadius: 6,
                      background: '#172724',
                      color: '#d7e7e1',
                      fontSize: 11.5,
                      whiteSpace: 'pre-wrap',
                      overflowX: 'auto',
                    }}
                  >
                    {step.outputPreview}
                  </pre>
                )}
              </div>
            ))}
          </div>

          {!autoFollow && isActive && (
            <button
              type="button"
              data-testid="jump-to-latest-btn"
              onClick={() => {
                setAutoFollow(true)
                if (stepsRef.current) stepsRef.current.scrollTop = stepsRef.current.scrollHeight
              }}
              style={{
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
              }}
            >
              ↓ {t('jumpToLatest')}
            </button>
          )}
        </div>
      )}

      {/* Inline Approval Bar */}
      {isWaiting && snapshot.pendingApproval && (
        <div
          data-testid="inline-approval-bar"
          style={{
            margin: '6px 12px 10px',
            padding: '10px 12px',
            borderRadius: 9,
            background: STATUS_TOKENS.warn.bg,
            border: `1px solid ${STATUS_TOKENS.warn.line}`,
            fontSize: 12.5,
          }}
        >
          <div style={{ marginBottom: 8 }}>
            <strong style={{ color: STATUS_TOKENS.warn.fg }}>
              {snapshot.pendingApproval.destructive ? '⚠️ 高危操作拦截：' : '⚠️ 请求权限审批：'}
            </strong>
            <span>{snapshot.pendingApproval.summary}</span>
            {snapshot.pendingApproval.detail && snapshot.pendingApproval.detail !== snapshot.pendingApproval.summary && (
              <div style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, marginTop: 4, color: '#586d68' }}>
                {snapshot.pendingApproval.detail}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              data-testid="approval-allow-btn"
              onClick={() =>
                props.onResolveApproval?.(snapshot.runId, snapshot.pendingApproval!.approvalId, { decision: 'allow' })
              }
              style={{
                padding: '4px 10px',
                borderRadius: 7,
                border: 0,
                background: '#11654f',
                color: '#ffffff',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              ✓ {t('allowOnce')}
            </button>
            {!snapshot.pendingApproval.destructive && (
              <button
                type="button"
                data-testid="approval-allow-all-btn"
                onClick={() =>
                  props.onResolveApproval?.(snapshot.runId, snapshot.pendingApproval!.approvalId, { decision: 'allow_all' })
                }
                style={{
                  padding: '4px 10px',
                  borderRadius: 7,
                  border: '1px solid #dce5e0',
                  background: '#ffffff',
                  color: '#1b302d',
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                {t('allowAll')}
              </button>
            )}
            <button
              type="button"
              data-testid="approval-deny-btn"
              onClick={() => {
                if (!denyOpen) {
                  setDenyOpen(true)
                } else {
                  props.onResolveApproval?.(snapshot.runId, snapshot.pendingApproval!.approvalId, {
                    decision: 'deny',
                    reason: denyReason.trim() || undefined,
                  })
                  setDenyOpen(false)
                  setDenyReason('')
                }
              }}
              style={{
                padding: '4px 10px',
                borderRadius: 7,
                border: `1px solid ${STATUS_TOKENS.danger.line}`,
                background: STATUS_TOKENS.danger.bg,
                color: STATUS_TOKENS.danger.fg,
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              ✕ {denyOpen ? '确认拒绝' : t('denyWithReason')}
            </button>
          </div>

          {denyOpen && (
            <div style={{ marginTop: 8 }}>
              <input
                type="text"
                data-testid="approval-deny-reason"
                value={denyReason}
                onChange={e => setDenyReason(e.target.value)}
                placeholder={t('denyReasonPlaceholder')}
                style={{ width: '100%', padding: '5px 8px', borderRadius: 6, border: `1px solid ${STATUS_TOKENS.danger.line}`, fontSize: 12 }}
              />
            </div>
          )}
        </div>
      )}

      {/* Completed Summary Strip */}
      {isCompleted && snapshot.summary && (
        <div
          data-testid="run-summary-box"
          style={{
            padding: '10px 12px',
            background: '#f8fafc',
            borderTop: collapsed ? 0 : '1px solid #eef3f0',
            fontSize: 12.5,
            color: '#1b302d',
          }}
        >
          {snapshot.summary}
        </div>
      )}

      {/* Failed / Error Diagnostic Box */}
      {isFailed && (
        <div
          data-testid="run-error-box"
          style={{
            margin: '8px 12px',
            padding: '8px 10px',
            borderRadius: 8,
            background: STATUS_TOKENS.danger.bg,
            color: STATUS_TOKENS.danger.fg,
            fontSize: 12.5,
          }}
        >
          ✕ {snapshot.error ?? '本地智能体执行失败'}
          {snapshot.errorCode && (
            <code style={{ marginLeft: 6, fontSize: 11.5 }}>{snapshot.errorCode}</code>
          )}
        </div>
      )}

      {/* Footer */}
      <div
        style={{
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
        }}
      >
        <div>
          {isCompleted && (
            <span>
              ✅ 已完成 · {snapshot.metrics.filesChanged} 个文件变更
              {snapshot.metrics.costUsd !== undefined ? ` · $${snapshot.metrics.costUsd.toFixed(2)}` : ''}
              {snapshot.localSessionId ? ` · ${snapshot.localSessionId}` : ''}
            </span>
          )}
          {isRunning && <span>本地进程运行中 · 模式: {snapshot.permissionMode}</span>}
          {isWaiting && <span>进程已挂起 · 等待人工审批</span>}
          {isFailed && <span>执行失败{snapshot.model ? ` · ${snapshot.model}` : ''}</span>}
          {isAborted && <span>已安全终止 · 已保留 {snapshot.steps.length} 条步骤记录</span>}
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {isCompleted && (
            <>
              {canResume && props.onFollowUp && (
                <button
                  type="button"
                  data-testid="action-follow-up"
                  onClick={() => props.onFollowUp?.(snapshot.agent, snapshot.localSessionId)}
                  style={footerBtnStyle}
                >
                  {t('followUp')}
                </button>
              )}
              {props.onOpenDiff && (
                <button
                  type="button"
                  data-testid="action-view-diff"
                  onClick={() => props.onOpenDiff?.(snapshot)}
                  style={footerBtnStyle}
                >
                  {t('viewDiff')} ({snapshot.diffs.length})
                </button>
              )}
              <button
                type="button"
                data-testid="action-copy-summary"
                disabled={!snapshot.summary}
                onClick={handleCopySummary}
                style={{ ...footerBtnStyle, background: '#e1f3ea', color: '#11654f', borderColor: '#bcdcc9' }}
              >
                {copied ? t('copied') : t('copySummary')}
              </button>
            </>
          )}

          {isFailed && snapshot.errorCode === 'AUTH_REQUIRED' && (
            <>
              {props.onOpenLoginGuide && (
                <button
                  type="button"
                  data-testid="action-open-login-guide"
                  onClick={() => props.onOpenLoginGuide?.(snapshot.agent)}
                  style={{ ...footerBtnStyle, background: STATUS_TOKENS.warn.bg, color: STATUS_TOKENS.warn.fg, borderColor: STATUS_TOKENS.warn.line }}
                >
                  {t('openLoginGuide')}
                </button>
              )}
              {props.fallbackAgent && props.onFallbackExecute && (
                <button
                  type="button"
                  data-testid="action-fallback-agent"
                  onClick={() => props.onFallbackExecute?.(props.fallbackAgent!.id, snapshot.prompt)}
                  style={{ ...footerBtnStyle, background: '#e1f3ea', color: '#11654f', borderColor: '#bcdcc9' }}
                >
                  {t('fallbackUseAgent', { agent: props.fallbackAgent.displayName })}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

const footerBtnStyle = {
  padding: '2px 8px',
  borderRadius: 7,
  border: '1px solid #dce5e0',
  background: '#ffffff',
  color: '#1b302d',
  fontSize: 11.5,
  cursor: 'pointer',
} as const
