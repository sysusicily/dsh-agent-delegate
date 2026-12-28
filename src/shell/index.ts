/**
 * Web / Desktop Shell entry point for `@sysusicily/dsh-agent-delegate`.
 * Mounts `remote.agentDelegate` (compatible with both DSH 0.3 `.` and 0.4+ `:` keys),
 * registers bilingual locales, and mounts `sidebar.panellist`, `main`, and
 * `conversation.composer` slots (gracefully skipped if a host does not declare a slot).
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { createElement, useEffect, useState, type ReactElement } from 'react'
import type { LocalAgentId, LocalAgentProbeStatus, PermissionMode } from '../shared/protocol.js'
import { DelegateBar } from './DelegateBar.js'
import { DelegationRunCard } from './DelegationRunCard.js'
import { DiffDrawer } from './DiffDrawer.js'
import { createTranslator, type Translator } from './i18n.js'
import { DelegateIcon } from './Icon.js'
import { LocalAgentsPage } from './LocalAgentsPage.js'
import { en, NS, zh } from './locales.js'
import { applyUaepEvents, toDelegationMirrorRow, useDelegationRun } from './mirror.js'
import { agentDelegateRemote, type AgentDelegateApi } from './remote.js'
import './slots.js'

export const PANEL_ID = 'dsh-agent-delegate'

export const inject = ['slots', 'locale', 'remote'] as const

async function unwrap<T>(pending: Promise<RemoteResult<T>>): Promise<T> {
  const result = await pending
  if (result.ok !== true) {
    throw new Error(`dsh-agent-delegate remote failed: ${result.error.message}`)
  }
  return result.value
}

function ComposerDelegateSeat(props: {
  sessionId?: string
  api: AgentDelegateApi
  t: Translator
}): ReactElement {
  const [agents, setAgents] = useState<LocalAgentProbeStatus[]>([])
  const [lockedAgent, setLockedAgent] = useState<LocalAgentId | null>(null)
  const [cwd, setCwd] = useState<string>('')
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('approve')
  const [resumeSession, setResumeSession] = useState<boolean>(true)

  useEffect(() => {
    void props.api.probeLocalAgents(false).then(r => setAgents(r.agents)).catch(() => {})
    void props.api.getLocalAgentConfig().then(c => setPermissionMode(c.defaultPermissionMode)).catch(() => {})
  }, [props.api])

  const syncMeta = (next: {
    lockedAgent?: LocalAgentId | null
    cwd?: string
    permissionMode?: PermissionMode
    resumeSession?: boolean
  }) => {
    if (!props.sessionId) return
    void props.api.setSessionDelegationMeta(props.sessionId, {
      lockedAgent: next.lockedAgent !== undefined ? next.lockedAgent : lockedAgent,
      cwd: (next.cwd ?? cwd) || undefined,
      permissionMode: next.permissionMode ?? permissionMode,
      resumeSession: next.resumeSession ?? resumeSession,
    })
  }

  return createElement(DelegateBar, {
    agents,
    lockedAgent,
    onLockAgent: (id) => {
      setLockedAgent(id)
      syncMeta({ lockedAgent: id })
    },
    onOpenManage: () => {},
    cwd: cwd || '.',
    onChangeCwd: (nextCwd) => {
      setCwd(nextCwd)
      syncMeta({ cwd: nextCwd })
    },
    permissionMode,
    onChangePermissionMode: (mode) => {
      setPermissionMode(mode)
      syncMeta({ permissionMode: mode })
    },
    resumeSession,
    onChangeResumeSession: (resume) => {
      setResumeSession(resume)
      syncMeta({ resumeSession: resume })
    },
    t: props.t,
  })
}

export async function apply(ctx: Context): Promise<void> {
  await ctx.remote.$mount(agentDelegateRemote)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-agent-delegate: dictionaries')
  const hostBound = ctx.locale.bind(NS)
  const t = createTranslator((key) => hostBound(key))

  // DSH >= 0.4 uses `:` for associated service keys; DSH 0.3 uses `.`
  const usesColonKeys = ctx.get('remote:agentDelegate', false) !== undefined
  const remoteKey = usesColonKeys ? 'remote:agentDelegate' : 'remote.agentDelegate'

  ctx.inject([remoteKey] as ['remote.agentDelegate'], (delegateCtx) => {
    const svc = delegateCtx.remote.agentDelegate
    const api: AgentDelegateApi = {
      probeLocalAgents: (force) => unwrap(svc.probeLocalAgents(force)),
      installLocalAgentBridge: (agentId) => unwrap(svc.installLocalAgentBridge(agentId)),
      listLocalAgentRuns: (sessionId) => unwrap(svc.listLocalAgentRuns(sessionId)),
      pollLocalAgentEvents: (runId, afterSeq) => unwrap(svc.pollLocalAgentEvents(runId, afterSeq)),
      resolveLocalAgentApproval: (runId, approvalId, decision) =>
        unwrap(svc.resolveLocalAgentApproval(runId, approvalId, decision)),
      cancelLocalAgentRun: (runId) => unwrap(svc.cancelLocalAgentRun(runId)),
      saveLocalAgentConfig: (config) => unwrap(svc.saveLocalAgentConfig(config)),
      getLocalAgentConfig: () => unwrap(svc.getLocalAgentConfig()),
      extendLocalAgentTimeout: (runId, extraSeconds) => unwrap(svc.extendLocalAgentTimeout(runId, extraSeconds)),
      readLocalAgentRunLog: (runId) => unwrap(svc.readLocalAgentRunLog(runId)),
      mergeLocalAgentWorktree: (runId) => unwrap(svc.mergeLocalAgentWorktree(runId)),
      setSessionDelegationMeta: (sessionId, meta) => unwrap(svc.setSessionDelegationMeta(sessionId, meta)),
    }

    delegateCtx.slots.inject('sidebar.panellist', () =>
      delegateCtx.slots.register(
        {
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 45,
          locale: NS,
          label: () => t('panel'),
        },
        DelegateIcon,
      ),
    )

    delegateCtx.slots.inject('main', () =>
      delegateCtx.slots.register(
        {
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: (): AgentDelegateApi => api,
        },
        () => createElement(LocalAgentsPage, { api, t }),
      ),
    )

    delegateCtx.slots.inject('conversation.composer', () =>
      delegateCtx.slots.register(
        {
          name: 'conversation.composer',
          id: `${PANEL_ID}-composer`,
          order: 20,
          locale: NS,
          inject: (): AgentDelegateApi => api,
        },
        (slotProps: { sessionId?: string }) =>
          createElement(ComposerDelegateSeat, { sessionId: slotProps?.sessionId, api, t }),
      ),
    )
  })
}

export {
  agentDelegateRemote,
  applyUaepEvents,
  createTranslator,
  DelegateBar,
  DelegateIcon,
  DelegationRunCard,
  DiffDrawer,
  LocalAgentsPage,
  toDelegationMirrorRow,
  useDelegationRun,
}
export type { AgentDelegateApi, Translator }
