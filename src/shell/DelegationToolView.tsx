/**
 * Custom DSH `tool.call.toolview` renderer for `delegate_local_agent`.
 * Replaces the generic tool row with an unmistakable, branded third-party delegation card
 * showing which external agent is executing (e.g. "正在委托 WorkBuddy 执行任务…"), live
 * UAEP steps/approvals, elapsed time, Stop control, and Diff Drawer inspection.
 */
import { useEffect, useMemo, useState, type ReactElement } from 'react'
import {
  getAgentBrandToken,
  LOCAL_AGENT_TOOL_NAME,
  type DelegationRunResult,
  type DelegationRunSnapshot,
  type LocalAgentId,
  type PermissionMode,
} from '../shared/protocol.js'
import { getAgentDisplayName } from './AgentMentionChip.js'
import { DelegationRunCard } from './DelegationRunCard.js'
import { DiffDrawer } from './DiffDrawer.js'
import { defaultTranslator, type Translator } from './i18n.js'
import { isDelegationResult, toDelegationMirrorRow, useDelegationRun } from './mirror.js'
import type { AgentDelegateApi } from './remote.js'

interface PartialArgumentsLike {
  text?(key: string): string | undefined
}

interface RawToolBlockLike {
  readonly phase?: string
  readonly kind?: string
  readonly name?: string
  readonly args?: PartialArgumentsLike
  readonly argsRaw?: string
  readonly call?: { readonly name?: string; readonly argsRaw?: string } | null
  readonly content?: ReadonlyArray<{ readonly type?: string; readonly text?: string }>
  readonly meta?: unknown
  readonly presentationMeta?: unknown
  readonly isError?: boolean
  readonly error?: { readonly message?: string; readonly reason?: string; readonly code?: string }
}

export interface DelegationToolViewProps {
  phase: 'preparing' | 'start' | 'result'
  callId: string
  toolName: string
  block: RawToolBlockLike
  api: AgentDelegateApi
  onOpenManage?: () => void
  t?: Translator
}

function parseArgsRaw(argsRaw?: string): Record<string, unknown> {
  if (!argsRaw || typeof argsRaw !== 'string') return {}
  try {
    const parsed = JSON.parse(argsRaw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Partial streaming JSON during `preparing` phase — best-effort extract `agent` & `model`
    const partial: Record<string, unknown> = {}
    const agentMatch = argsRaw.match(/"agent"\s*:\s*"([^"]+)"/)
    if (agentMatch) partial.agent = agentMatch[1]
    const modelMatch = argsRaw.match(/"model"\s*:\s*"([^"]+)"/)
    if (modelMatch) partial.model = modelMatch[1]
    const promptMatch = argsRaw.match(/"prompt"\s*:\s*"([^"]*)/)
    if (promptMatch) partial.prompt = promptMatch[1]
    return partial
  }
  return {}
}

function extractResultText(block: RawToolBlockLike): string | undefined {
  if (!Array.isArray(block.content)) return undefined
  const texts = block.content
    .filter((c): c is { type: 'text'; text: string } => c?.type === 'text' && typeof c.text === 'string')
    .map(c => c.text)
  return texts.length > 0 ? texts.join('\n') : undefined
}

export function DelegationToolView(props: DelegationToolViewProps): ReactElement {
  const t = props.t ?? defaultTranslator
  const { phase, callId, block, api } = props

  const argsRaw = block.call?.argsRaw ?? block.argsRaw
  const args = useMemo(() => {
    const parsed = parseArgsRaw(argsRaw)
    // DSH's PreparingToolCall / StartedToolCall / ToolResultNode expose streaming `block.args.text(key)`
    if (block.args && typeof block.args.text === 'function') {
      for (const key of ['agent', 'model', 'prompt', 'cwd', 'permissionMode'] as const) {
        if (parsed[key] === undefined) {
          const val = block.args.text(key)
          if (typeof val === 'string' && val.length > 0) parsed[key] = val
        }
      }
    }
    return parsed
  }, [argsRaw, block.args])
  const agentId = (typeof args.agent === 'string' && args.agent.trim() ? args.agent.trim() : 'workbuddy') as LocalAgentId
  const displayName = getAgentDisplayName(agentId)
  const modelName = typeof args.model === 'string' && args.model.trim() ? args.model.trim() : undefined
  const tok = getAgentBrandToken(agentId)

  const settledMeta: DelegationRunResult | undefined = useMemo(() => {
    if (phase !== 'result') return undefined
    const rawMeta = block.meta ?? block.presentationMeta
    if (isDelegationResult(rawMeta)) return rawMeta
    const text = extractResultText(block)
    const fallbackStatus = block.isError ? 'failed' : 'completed'
    return {
      runId: callId,
      agent: agentId,
      displayName,
      prompt: typeof args.prompt === 'string' ? args.prompt : '',
      cwd: typeof args.cwd === 'string' ? args.cwd : '',
      permissionMode: (args.permissionMode === 'readonly' || args.permissionMode === 'auto' ? args.permissionMode : 'approve') as PermissionMode,
      status: fallbackStatus,
      summary: text ?? '',
      error: block.isError ? (block.error?.reason ?? block.error?.message ?? text ?? 'Delegation failed') : undefined,
      metrics: { durationMs: 0, filesChanged: 0 },
      diffs: [],
      steps: [],
      startedAt: new Date().toISOString(),
    }
  }, [phase, block, callId, agentId, displayName, args])

  const mirrorRow = useMemo(() => {
    return (
      toDelegationMirrorRow({
        callId,
        toolName: LOCAL_AGENT_TOOL_NAME,
        args: { ...args, agent: agentId },
        presentationMeta: settledMeta,
      }) ?? {
        kind: 'delegation' as const,
        runId: callId,
        agent: agentId,
        prompt: typeof args.prompt === 'string' ? args.prompt : '',
        cwd: typeof args.cwd === 'string' ? args.cwd : '',
        permissionMode: 'approve' as const,
        staticResult: settledMeta,
      }
    )
  }, [callId, args, agentId, settledMeta])

  const liveSnapshot = useDelegationRun(phase === 'preparing' ? undefined : api, mirrorRow)
  const [drawerSnapshot, setDrawerSnapshot] = useState<DelegationRunSnapshot | null>(null)
  const [drawerFocusFile, setDrawerFocusFile] = useState<string | undefined>(undefined)
  const [elapsedSec, setElapsedSec] = useState(0)

  const isRunning = phase === 'preparing' || phase === 'start'
    || liveSnapshot?.status === 'queued'
    || liveSnapshot?.status === 'starting'
    || liveSnapshot?.status === 'running'
    || liveSnapshot?.status === 'awaiting_approval'

  useEffect(() => {
    if (!isRunning) return
    const started = Date.now()
    const timer = setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - started) / 1000)))
    }, 1000)
    return () => clearInterval(timer)
  }, [isRunning])

  // Preparing phase (streaming args before tool execution begins)
  if (phase === 'preparing' || !liveSnapshot) {
    return (
      <div
        data-testid={`delegation-tool-view-${agentId}`}
        data-phase={phase}
        style={{
          margin: '6px 0',
          padding: '10px 14px',
          borderRadius: 12,
          border: '1px solid #c4b5fd',
          background: 'linear-gradient(135deg, #faf5ff 0%, #f5f3ff 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          boxShadow: '0 2px 8px rgba(109, 40, 217, 0.08)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
              width: 26,
              height: 26,
              borderRadius: 8,
              background: tok.soft,
              color: tok.accent,
              border: `1px solid ${tok.line}`,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 13,
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {tok.mark}
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 650, color: '#4c1d95' }}>
              <span
                aria-hidden="true"
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: '#7c3aed',
                  boxShadow: '0 0 0 3px rgba(124, 58, 237, 0.2)',
                  flexShrink: 0,
                }}
              />
              <span>
                {phase === 'preparing'
                  ? `正在准备委托 ${displayName} 执行…`
                  : `正在委托 ${displayName} 执行任务…`}
              </span>
              {modelName && (
                <code
                  style={{
                    fontSize: 11,
                    fontWeight: 500,
                    padding: '1px 6px',
                    borderRadius: 6,
                    background: '#ede9fe',
                    color: '#5b21b6',
                  }}
                >
                  {modelName}
                </code>
              )}
            </div>
            <div style={{ fontSize: 11.5, color: '#6b21a8', opacity: 0.85, marginTop: 2 }}>
              第三方本地智能体接管中 · 已用 {elapsedSec}s
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div data-testid={`delegation-tool-view-${liveSnapshot.agent}`} data-phase={phase} style={{ margin: '6px 0' }}>
      {/* Unmistakable top attribution strip */}
      <div
        data-testid={`delegation-active-banner-${liveSnapshot.agent}`}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '6px 12px',
          borderRadius: '10px 10px 0 0',
          background: isRunning
            ? 'linear-gradient(90deg, #f3e8ff 0%, #ede9fe 100%)'
            : liveSnapshot.status === 'completed'
              ? '#f0fdfa'
              : '#fef2f2',
          border: `1px solid ${isRunning ? '#c4b5fd' : liveSnapshot.status === 'completed' ? '#99f6e4' : '#fecaca'}`,
          borderBottom: 'none',
          fontSize: 12,
          fontWeight: 650,
          color: isRunning ? '#5b21b6' : liveSnapshot.status === 'completed' ? '#0f766e' : '#b91c1c',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: isRunning ? '#7c3aed' : liveSnapshot.status === 'completed' ? '#10b981' : '#ef4444',
              flexShrink: 0,
            }}
          />
          <span>
            {isRunning
              ? `正在委托 ${liveSnapshot.displayName || displayName} 执行任务…`
              : liveSnapshot.status === 'completed'
                ? `已由第三方智能体 ${liveSnapshot.displayName || displayName} 委托完成`
                : `第三方智能体 ${liveSnapshot.displayName || displayName} 执行未完成`}
          </span>
          {(liveSnapshot.model ?? modelName) && (
            <code style={{ fontSize: 10.5, fontWeight: 500, opacity: 0.85 }}>
              {liveSnapshot.model ?? modelName}
            </code>
          )}
        </span>
        {isRunning && (
          <span style={{ fontSize: 11, fontFamily: 'ui-monospace, Menlo, monospace', flexShrink: 0 }}>
            {elapsedSec}s
          </span>
        )}
      </div>

      <DelegationRunCard
        snapshot={liveSnapshot}
        t={t}
        onStop={(id) => void api.cancelLocalAgentRun(id)}
        onExtendTimeout={(id) => void api.extendLocalAgentTimeout(id, 300)}
        onResolveApproval={(id, approvalId, decision) => void api.resolveLocalAgentApproval(id, approvalId, decision)}
        onOpenDiff={(snap, focus) => {
          setDrawerSnapshot(snap)
          setDrawerFocusFile(focus)
        }}
        onOpenLoginGuide={() => props.onOpenManage?.()}
      />

      {drawerSnapshot && (
        <DiffDrawer
          snapshot={drawerSnapshot}
          initialFile={drawerFocusFile}
          onClose={() => {
            setDrawerSnapshot(null)
            setDrawerFocusFile(undefined)
          }}
          readRawLog={(id: string) => api.readLocalAgentRunLog(id)}
          onMergeWorktree={(id: string) => api.mergeLocalAgentWorktree(id)}
          t={t}
        />
      )}
    </div>
  )
}
