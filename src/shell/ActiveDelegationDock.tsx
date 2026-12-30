/**
 * Session-scoped composer dock banner (`conversation.input.dock`).
 * Zero height when idle; prominently informs the user:
 *  1) While one or more delegated third-party agents are actively executing in parallel,
 *     with live elapsed time and Stop controls;
 *  2) While typing one or multiple `$agent` / `¥agent` mentions in the draft before sending.
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactElement } from 'react'
import { getAgentBrandToken, type DelegationRunSnapshot } from '../shared/protocol.js'
import { findAllDraftDelegatedAgents, getAgentDisplayName } from './AgentMentionChip.js'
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
  const [activeRuns, setActiveRuns] = useState<DelegationRunSnapshot[]>([])
  const [stoppingIds, setStoppingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [nowMs, setNowMs] = useState(() => Date.now())

  const effectiveSessionId = sessionId ?? session?.sessionId
  const sessionRunning =
    session?.running === true
    || session?.phase === 'running'
    || session?.phase === 'streaming'
    || session?.phase === 'busy'
  const hasActiveRuns = activeRuns.length > 0

  useEffect(() => {
    if (!effectiveSessionId) {
      setActiveRuns([])
      return
    }
    if (!sessionRunning && !hasActiveRuns) return

    let cancelled = false
    const poll = async () => {
      try {
        const runs = await api.listLocalAgentRuns(effectiveSessionId)
        if (cancelled) return
        const running = runs.filter(r => ACTIVE_RUN_STATUSES.has(r.status))
        setActiveRuns(running)
        if (running.length === 0) {
          setStoppingIds(new Set())
        } else {
          const activeIdSet = new Set(running.map(r => r.runId))
          setStoppingIds(prev => {
            if (prev.size === 0) return prev
            const next = new Set([...prev].filter(id => activeIdSet.has(id)))
            return next.size === prev.size ? prev : next
          })
        }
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
  }, [api, effectiveSessionId, sessionRunning, hasActiveRuns])

  useEffect(() => {
    if (!hasActiveRuns) return
    const timer = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [hasActiveRuns])

  const draftAgents = useMemo(() => {
    if (hasActiveRuns) return []
    const text = input?.draft ?? ''
    if (!/[$¥￥]/.test(text)) return []
    return findAllDraftDelegatedAgents(text)
  }, [hasActiveRuns, input?.draft])

  const handleStopRun = (runId: string) => {
    setStoppingIds(prev => new Set(prev).add(runId))
    void api.cancelLocalAgentRun(runId)
  }

  if (activeRuns.length === 1) {
    const activeRun = activeRuns[0]
    const tok = getAgentBrandToken(activeRun.agent)
    const displayName = activeRun.displayName || getAgentDisplayName(activeRun.agent)
    const startedMs = Date.parse(activeRun.startedAt)
    const elapsedSec = Number.isFinite(startedMs) ? Math.max(0, Math.floor((nowMs - startedMs) / 1000)) : 0
    const isWaitingApproval = activeRun.status === 'awaiting_approval'
    const stopping = stoppingIds.has(activeRun.runId)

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
          onClick={() => handleStopRun(activeRun.runId)}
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

  if (activeRuns.length > 1) {
    const anyWaitingApproval = activeRuns.some(r => r.status === 'awaiting_approval')
    return (
      <div
        data-testid="active-delegation-dock-multi"
        role="status"
        aria-live="polite"
        style={{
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
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontWeight: 650 }}>
            正在并行委托 {activeRuns.length} 个第三方智能体执行中…
          </span>
          <span style={{ fontSize: 11, opacity: 0.8 }}>
            各智能体按分工独立执行
          </span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {activeRuns.map(run => {
            const tok = getAgentBrandToken(run.agent)
            const displayName = run.displayName || getAgentDisplayName(run.agent)
            const startedMs = Date.parse(run.startedAt)
            const elapsedSec = Number.isFinite(startedMs) ? Math.max(0, Math.floor((nowMs - startedMs) / 1000)) : 0
            const stopping = stoppingIds.has(run.runId)
            const statusLabel =
              run.status === 'awaiting_approval'
                ? '待确认'
                : run.status === 'queued'
                  ? '排队中'
                  : `${elapsedSec}s`
            return (
              <span
                key={run.runId}
                data-testid={`active-delegation-run-${run.runId}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '2px 7px 2px 5px',
                  borderRadius: 7,
                  background: 'rgba(255, 255, 255, 0.86)',
                  border: `1px solid ${run.status === 'awaiting_approval' ? '#f59e0b' : '#c4b5fd'}`,
                  color: '#4c1d95',
                  fontSize: 11.5,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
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
                  }}
                >
                  {tok.mark}
                </span>
                <span style={{ fontWeight: 600 }}>{displayName}</span>
                <span style={{ fontSize: 10.5, opacity: 0.78, fontFamily: 'ui-monospace, Menlo, monospace' }}>
                  {statusLabel}
                </span>
                <button
                  type="button"
                  data-testid={`active-delegation-dock-stop-${run.runId}`}
                  disabled={stopping}
                  onClick={() => handleStopRun(run.runId)}
                  style={{
                    padding: '0 5px',
                    borderRadius: 4,
                    border: '1px solid rgba(185, 28, 28, 0.25)',
                    background: '#ffffff',
                    color: '#b91c1c',
                    fontSize: 10.5,
                    fontWeight: 600,
                    cursor: stopping ? 'wait' : 'pointer',
                  }}
                >
                  {stopping ? '…' : t('stopRun')}
                </button>
              </span>
            )
          })}
        </div>
      </div>
    )
  }

  if (draftAgents.length === 1) {
    const draftAgent = draftAgents[0]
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
          可继续输入 $ / ¥ 添加更多智能体协同分工
        </span>
      </div>
    )
  }

  if (draftAgents.length > 1) {
    const grouped: Array<{ agentId: string; displayName: string; count: number }> = []
    const byId = new Map<string, { agentId: string; displayName: string; count: number }>()
    for (const m of draftAgents) {
      const existing = byId.get(m.agentId)
      if (existing) {
        existing.count += 1
      } else {
        const entry = { agentId: m.agentId, displayName: m.displayName, count: 1 }
        byId.set(m.agentId, entry)
        grouped.push(entry)
      }
    }

    return (
      <div
        data-testid="draft-delegation-dock-multi"
        style={{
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
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, minWidth: 0 }}>
          <span style={{ fontWeight: 650 }}>
            本轮将并行委托 {draftAgents.length} 项任务：
          </span>
          {grouped.map(item => {
            const tok = getAgentBrandToken(item.agentId)
            return (
              <span
                key={item.agentId}
                data-testid={`draft-delegation-badge-${item.agentId}`}
                style={{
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
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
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
                  }}
                >
                  {tok.mark}
                </span>
                <span>{item.displayName}</span>
                {item.count > 1 && <span style={{ opacity: 0.75 }}>×{item.count}</span>}
              </span>
            )
          })}
        </div>
        <span style={{ fontSize: 10.5, color: '#7c3aed', opacity: 0.85 }}>
          发送后按指令分配给不同智能体并行执行
        </span>
      </div>
    )
  }

  return null
}
