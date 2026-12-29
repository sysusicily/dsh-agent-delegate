/**
 * Session-scoped composer dock banner (`conversation.input.dock`).
 * Zero height when idle; prominently informs the user:
 *  1) While a delegated third-party agent is actively executing (`正在委托 WorkBuddy 执行中…`),
 *     with live elapsed time and a Stop button;
 *  2) While typing a `$agent` mention in the draft before sending (`本轮将委托给 WorkBuddy 执行`).
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactElement } from 'react'
import { getAgentBrandToken, type DelegationRunSnapshot } from '../shared/protocol.js'
import { findDraftDelegatedAgent, getAgentDisplayName } from './AgentMentionChip.js'
import { defaultTranslator, type Translator } from './i18n.js'
import type { AgentDelegateApi } from './remote.js'

export interface ActiveDelegationDockProps {
  api: Pick<AgentDelegateApi, 'listLocalAgentRuns' | 'cancelLocalAgentRun'>
  sessionId?: string
  session?: { readonly sessionId?: string; readonly running?: boolean; readonly phase?: string }
  input?: { readonly draft?: string }
  t?: Translator
}

const ACTIVE_RUN_STATUSES = new Set(['queued', 'starting', 'running', 'awaiting_approval'])

/** Match DSH's official composer dock column (`GoalBar` / `QueueDock`) so the strip aligns cleanly above the input card. */
const dockColumnStyle: CSSProperties = {
  boxSizing: 'border-box',
  width: 'calc(100% - 2 * var(--dsh-composer-side-clearance, 16px) - 4 * var(--dsh-composer-dock-inset, 8px))',
  maxWidth: 'calc(var(--dsh-composer-card-max-width, 720px) - 4 * var(--dsh-composer-dock-inset, 8px))',
  margin: '0 auto 6px',
}

export function ActiveDelegationDock(props: ActiveDelegationDockProps): ReactElement | null {
  const t = props.t ?? defaultTranslator
  const { api, sessionId, session, input } = props
  const [activeRun, setActiveRun] = useState<DelegationRunSnapshot | null>(null)
  const [stopping, setStopping] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const effectiveSessionId = sessionId ?? session?.sessionId
  const sessionRunning =
    session?.running === true
    || session?.phase === 'running'
    || session?.phase === 'streaming'
    || session?.phase === 'busy'

  useEffect(() => {
    if (!effectiveSessionId) {
      setActiveRun(null)
      return
    }
    if (!sessionRunning && !activeRun) return

    let cancelled = false
    const poll = async () => {
      try {
        const runs = await api.listLocalAgentRuns(effectiveSessionId)
        if (cancelled) return
        const running = runs.find(r => ACTIVE_RUN_STATUSES.has(r.status)) ?? null
        setActiveRun(running)
        if (!running) setStopping(false)
      } catch {
        // Ignore transient poll errors
      }
    }

    void poll()
    const interval = setInterval(() => {
      void poll()
    }, 1000)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [api, effectiveSessionId, sessionRunning, activeRun !== null])

  useEffect(() => {
    if (!activeRun) return
    const timer = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [activeRun])

  const draftAgent = useMemo(() => {
    if (activeRun) return undefined
    const text = input?.draft ?? ''
    if (!/[$¥￥]/.test(text)) return undefined
    return findDraftDelegatedAgent(text)
  }, [activeRun, input?.draft])

  if (activeRun) {
    const tok = getAgentBrandToken(activeRun.agent)
    const displayName = activeRun.displayName || getAgentDisplayName(activeRun.agent)
    const startedMs = Date.parse(activeRun.startedAt)
    const elapsedSec = Number.isFinite(startedMs) ? Math.max(0, Math.floor((nowMs - startedMs) / 1000)) : 0
    const isWaitingApproval = activeRun.status === 'awaiting_approval'

    return (
      <div
        data-testid={`active-delegation-dock-${activeRun.agent}`}
        role="status"
        aria-live="polite"
        style={{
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
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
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
            }}
          >
            {tok.mark}
          </span>
          <span style={{ fontWeight: 650, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {isWaitingApproval
              ? `第三方智能体 ${displayName} 正在等待你的权限确认…`
              : `正在委托第三方智能体 ${displayName} 执行中…`}
          </span>
          {activeRun.model && (
            <code
              style={{
                fontSize: 10.5,
                padding: '1px 6px',
                borderRadius: 5,
                background: 'rgba(109, 40, 217, 0.1)',
                color: '#5b21b6',
                flexShrink: 0,
              }}
            >
              {activeRun.model}
            </code>
          )}
          <span style={{ fontSize: 11, opacity: 0.8, fontFamily: 'ui-monospace, Menlo, monospace', flexShrink: 0 }}>
            {elapsedSec}s
          </span>
        </div>

        <button
          type="button"
          data-testid="active-delegation-dock-stop"
          disabled={stopping}
          onClick={() => {
            setStopping(true)
            void api.cancelLocalAgentRun(activeRun.runId)
          }}
          style={{
            padding: '2px 9px',
            borderRadius: 6,
            border: '1px solid rgba(185, 28, 28, 0.3)',
            background: '#ffffff',
            color: '#b91c1c',
            fontSize: 11.5,
            fontWeight: 600,
            cursor: stopping ? 'wait' : 'pointer',
            flexShrink: 0,
          }}
        >
          {stopping ? '…' : t('stopRun')}
        </button>
      </div>
    )
  }

  if (draftAgent) {
    const tok = getAgentBrandToken(draftAgent.agentId)
    return (
      <div
        data-testid={`draft-delegation-dock-${draftAgent.agentId}`}
        style={{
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
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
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
            }}
          >
            {tok.mark}
          </span>
          <span style={{ fontWeight: 600 }}>
            本轮将委托给 <strong>{draftAgent.displayName}</strong> 执行
          </span>
          <code style={{ fontSize: 10.5, color: '#7c3aed', opacity: 0.85 }}>${draftAgent.handle}</code>
        </div>
        <span style={{ fontSize: 10.5, color: '#7c3aed', opacity: 0.8 }}>
          发送后由第三方本地智能体接管
        </span>
      </div>
    )
  }

  return null
}
