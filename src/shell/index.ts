/**
 * Web / Desktop Shell entry point for `@sysusicily/dsh-agent-delegate`.
 * Mounts `remote.agentDelegate` (compatible with both DSH 0.3 `.` and 0.4+ `:` keys),
 * registers bilingual locales, registers the native `agent-delegate` reference codec
 * for `$` agent chips, and mounts `sidebar.panellist`, `main`, `conversation.composer`,
 * and `conversation.input.overlay` slots.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { createElement, useEffect, useState, type ReactElement } from 'react'
import { buildMultiAgentComparison, groupComparableRuns, type MultiAgentComparisonReport } from '../shared/compare.js'
import { BUILTIN_CUSTOM_AGENT_PRESETS, toCustomAgentConfig, type CustomAgentPreset } from '../shared/presets.js'
import { LOCAL_AGENT_TOOL_NAME, getAgentBrandToken, type LocalAgentId, type LocalAgentProbeStatus, type PermissionMode } from '../shared/protocol.js'
import { ActiveDelegationDock } from './ActiveDelegationDock.js'
import {
  AGENT_MENTION_USER_TEXT_ID,
  AgentMentionChip,
  agentDelegateUserTextRule,
  findAllDraftDelegatedAgents,
  findDraftDelegatedAgent,
  getAgentDisplayName,
  registerDynamicAgentMeta,
  resolveMentionedAgentMeta,
  type AgentMentionUserTextNode,
  type DraftDelegatedAgentMatch,
} from './AgentMentionChip.js'
import { DelegateBar } from './DelegateBar.js'
import { DelegationRunCard } from './DelegationRunCard.js'
import { DelegationToolView } from './DelegationToolView.js'
import { DiffDrawer } from './DiffDrawer.js'
import {
  agentBareHandle,
  detectDollarTrigger,
  DollarAgentOverlay,
  formatInlineDollarAgentRef,
  readTextBeforeCaret,
  replaceDollarTokenInEditor,
} from './DollarAgentOverlay.js'
import { createTranslator, type Translator } from './i18n.js'
import { DelegateIcon } from './Icon.js'
import { buildAgentInstallTaskPrompt, buildAgentLoginTaskPrompt, buildAgentModelConfigPrompt } from './install-prompts.js'
import { LocalAgentsPage, clearLocalAgentsViewCache, type ChatTaskLaunchResult } from './LocalAgentsPage.js'
import { ModelConfigModal } from './ModelConfigModal.js'
import { en, NS, zh } from './locales.js'
import { applyUaepEvents, toDelegationMirrorRow, useDelegationRun } from './mirror.js'
import { MultiAgentCompareView } from './MultiAgentCompareView.js'
import { agentDelegateRemote, type AgentDelegateApi } from './remote.js'
import './slots.js'

export const PANEL_ID = 'dsh-agent-delegate'
export const AGENT_DELEGATE_REFERENCE_SOURCE = 'agent-delegate'

export const inject = ['slots', 'locale', 'remote'] as const

async function unwrap<T>(pending: Promise<RemoteResult<T>>): Promise<T> {
  const result = await pending
  if (result.ok !== true) {
    throw new Error(`dsh-agent-delegate remote failed: ${result.error.message}`)
  }
  return result.value
}

function getOptionalService<T>(ctx: Context, name: string): T | undefined {
  try {
    const getter = ctx as unknown as { get?: (key: string, required?: boolean) => unknown }
    if (typeof getter.get === 'function') {
      return getter.get(name, false) as T | undefined
    }
    return (ctx as unknown as Record<string, unknown>)[name] as T | undefined
  } catch {
    return undefined
  }
}

function openAgentDelegatePanel(ctx: Context): void {
  const layout = getOptionalService<{ selectPanel?: (id: string | null) => void }>(ctx, 'layout')
  if (typeof layout?.selectPanel === 'function') {
    layout.selectPanel(PANEL_ID)
    return
  }
  const maybeUi = getOptionalService<{ openPanel?: (id: string) => void; selectPanel?: (id: string) => void }>(
    ctx,
    'ui',
  )
  if (typeof maybeUi?.selectPanel === 'function') {
    maybeUi.selectPanel(PANEL_ID)
    return
  }
  if (typeof maybeUi?.openPanel === 'function') {
    maybeUi.openPanel(PANEL_ID)
    return
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('dsh:open-panel', { detail: { panelId: PANEL_ID } }))
  }
}

interface SessionBindingLike {
  readonly sessionId: string
  readonly ctx: unknown
}

export interface DraftChipSpan {
  readonly offset: number
  readonly length: number
}

interface InputStateSnapshotLike {
  readonly draft?: string
  readonly draftRev?: number
  readonly phase?: string
  readonly occurrences?: ReadonlyArray<DraftChipSpan>
  readonly claim?: { readonly token?: string }
}

interface DraftSnapshotLike {
  readonly command?: { readonly token?: string }
  readonly quotes?: ReadonlyArray<DraftChipSpan>
}

interface ReferenceInsertLike {
  readonly source: string
  readonly ref: string
  readonly label: string
  readonly appearance?: 'session' | 'file' | 'folder' | 'browser-tab'
  readonly clipboardText: string
}

interface TokenSpanLike {
  readonly start: number
  readonly end: number
  readonly draftRev: number
}

interface SessionInputLike {
  submit?(mode?: 'queue' | 'steer', source?: 'click' | 'enter'): void
  state?: { getSnapshot(): InputStateSnapshotLike }
  readonly draftSnapshot?: DraftSnapshotLike
  caretSpan?(): { readonly start: number; readonly end: number }
  insertReference?(ref: ReferenceInsertLike, span: TokenSpanLike): boolean
  addReferences?(refs: readonly ReferenceInsertLike[]): boolean
  focus?(): void
}

interface InputTriggersLike {
  registerSource?(source: {
    readonly trigger: '@' | '/'
    readonly name: string
    readonly showGroupTitle?: boolean
    candidates: () => Promise<readonly never[]>
    onPick: () => undefined
    openReference?: (
      session: unknown,
      reference: { readonly ref: string; readonly appearance?: string },
    ) => boolean
    codec: {
      clipboardText(ref: string): string
      serialize(ref: string, signal?: AbortSignal): Promise<string>
    }
  }): () => void
}

interface UiWorkspaceLike {
  openWorkspace?(
    workspaceId: string,
    beforeOpen?: (sessionId: string) => void,
    options?: Record<string, unknown>,
  ): Promise<void>
  startSession?(
    workspaceId?: string,
    options?: { prompt?: string; whenDraftExists?: 'replace' | 'append' | 'keep' },
  ): void
}

interface WorkspacesLike {
  list?: { getSnapshot(): { items?: ReadonlyArray<{ workspaceId: string }> } }
  initializeDefault?: () => Promise<{ workspaceId: string } | undefined>
}

interface SessionsLike {
  binding?(sessionId: string): SessionBindingLike | undefined
  scope?(sessionId: string): unknown
}

interface ConversationLike {
  input?: {
    requestDraftInitialization?(
      binding: SessionBindingLike,
      options: { prompt?: string; whenDraftExists?: 'replace' | 'append' | 'keep' },
    ): string
    for?(actx: unknown): SessionInputLike
  }
}

function clipboardOffsetToDetectOffset(
  clipboardOffset: number,
  chips: readonly DraftChipSpan[],
): number {
  let delta = 0
  for (const chip of chips) {
    if (chip.length <= 0) continue
    if (chip.offset + chip.length <= clipboardOffset) {
      delta += chip.length - 1
    } else if (chip.offset < clipboardOffset) {
      delta += clipboardOffset - chip.offset
    }
  }
  return Math.max(0, clipboardOffset - delta)
}

function overlapsAnyChip(start: number, end: number, chips: readonly DraftChipSpan[]): boolean {
  return chips.some(c => c.length > 0 && start < c.offset + c.length && end > c.offset)
}

/**
 * Locate the active `$<query>` / `¥<query>` / `￥<query>` token in `InputState.draft`
 * (skipping any trigger symbol inside existing reference/command/quote chips) and return
 * its detect-coordinate `[start, end)` span.
 */
export function findDollarTokenSpanInDraft(
  draft: string,
  query: string,
  chips: readonly DraftChipSpan[],
  caretDetectOffset?: number,
  triggerChar?: string,
): { start: number; end: number } | null {
  const prefixes = triggerChar ? [triggerChar] : ['$', '¥', '￥']
  const lowerDraft = draft.toLowerCase()
  const candidates: Array<{ detectStart: number; detectEnd: number }> = []

  const isBoundaryBefore = (idx: number): boolean => {
    if (idx <= 0) return true
    if (chips.some(c => c.length > 0 && c.offset + c.length === idx)) return true
    const prev = draft[idx - 1]
    return !/[A-Za-z0-9_$¥￥]/.test(prev)
  }

  const collectMatches = (needle: string, requireBoundary: boolean): void => {
    if (needle.length === 0) return
    const lowerNeedle = needle.toLowerCase()
    let searchFrom = 0
    while (searchFrom <= lowerDraft.length - lowerNeedle.length) {
      const idx = lowerDraft.indexOf(lowerNeedle, searchFrom)
      if (idx < 0) break
      const end = idx + lowerNeedle.length
      if (!overlapsAnyChip(idx, end, chips) && (!requireBoundary || isBoundaryBefore(idx))) {
        candidates.push({
          detectStart: clipboardOffsetToDetectOffset(idx, chips),
          detectEnd: clipboardOffsetToDetectOffset(end, chips),
        })
      }
      searchFrom = idx + 1
    }
  }

  for (const prefix of prefixes) {
    collectMatches(`${prefix}${query}`, true)
  }
  if (candidates.length === 0) {
    for (const prefix of prefixes) {
      collectMatches(`${prefix}${query}`, false)
    }
  }
  if (candidates.length === 0 && query.length > 0) {
    for (const prefix of prefixes) {
      collectMatches(prefix, true)
    }
  }
  if (candidates.length === 0 && query.length > 0) {
    for (const prefix of prefixes) {
      collectMatches(prefix, false)
    }
  }
  if (candidates.length === 0) return null

  candidates.sort((a, b) => a.detectStart - b.detectStart)

  if (typeof caretDetectOffset === 'number') {
    const exact = candidates.find(c => c.detectEnd === caretDetectOffset)
    if (exact) return { start: exact.detectStart, end: exact.detectEnd }
    const before = candidates.filter(c => c.detectEnd <= caretDetectOffset)
    if (before.length > 0) {
      const nearest = before[before.length - 1]
      return { start: nearest.detectStart, end: nearest.detectEnd }
    }
  }

  const last = candidates[candidates.length - 1]
  return { start: last.detectStart, end: last.detectEnd }
}

/**
 * Insert a selected local agent as a native DSH `ReferenceChip`, atomically replacing
 * the `$<query>` / `¥<query>` / `￥<query>` trigger span inside the session's Lexical draft editor.
 * Serializes as `$<handle>` on send so Host `agent/pre-step` explicitly delegates the turn.
 */
export function insertNativeAgentReference(
  ctx: Context,
  sessionId: string | undefined,
  agent: Pick<LocalAgentProbeStatus, 'id' | 'displayName'>,
  query: string,
  triggerChar?: string,
): boolean {
  if (!sessionId) return false
  if (!getOptionalService<InputTriggersLike>(ctx, 'inputTriggers')) return false

  const sessions = getOptionalService<SessionsLike>(ctx, 'sessions')
  const conversation = getOptionalService<ConversationLike>(ctx, 'conversation')
  const actx = sessions?.scope?.(sessionId) ?? sessions?.binding?.(sessionId)?.ctx
  if (!actx || typeof conversation?.input?.for !== 'function') return false

  const input = conversation.input.for(actx)
  if (!input) return false

  const ref = `$${agentBareHandle(agent.id)}`
  const refInsert: ReferenceInsertLike = {
    source: AGENT_DELEGATE_REFERENCE_SOURCE,
    ref,
    label: `$${agent.displayName}`,
    appearance: 'session',
    clipboardText: ref,
  }

  const snap = input.state?.getSnapshot?.()
  if (snap && typeof snap.draft === 'string' && typeof snap.draftRev === 'number' && typeof input.insertReference === 'function') {
    const chips: DraftChipSpan[] = [...(snap.occurrences ?? [])]
    const cmdToken = snap.claim?.token ?? input.draftSnapshot?.command?.token
    if (cmdToken) {
      const trimmedCmd = cmdToken.trimEnd()
      if (trimmedCmd.length > 0 && snap.draft.startsWith(trimmedCmd)) {
        chips.push({ offset: 0, length: trimmedCmd.length })
      }
    }
    if (input.draftSnapshot?.quotes?.length) {
      chips.push(...input.draftSnapshot.quotes)
    }

    const caretDetect = input.caretSpan?.().end
    const span = findDollarTokenSpanInDraft(snap.draft, query, chips, caretDetect, triggerChar)
    if (span) {
      const applied = input.insertReference(refInsert, {
        start: span.start,
        end: span.end,
        draftRev: snap.draftRev,
      })
      if (applied) {
        input.focus?.()
        return true
      }
    }
  }

  if (typeof input.addReferences === 'function' && input.addReferences([refInsert])) {
    input.focus?.()
    return true
  }

  return false
}

/**
 * Open (or switch back to) a DSH Agent chat session with a prefilled prompt,
 * optionally submitting it automatically so the DSH Agent immediately executes the task.
 */
export async function launchAgentChatTask(
  ctx: Context,
  prompt: string,
  options: { autoSubmit?: boolean } = {},
): Promise<ChatTaskLaunchResult> {
  const autoSubmit = options.autoSubmit !== false
  const uiWorkspace = getOptionalService<UiWorkspaceLike>(ctx, 'uiWorkspace')
  const workspaces = getOptionalService<WorkspacesLike>(ctx, 'workspaces')
  const sessions = getOptionalService<SessionsLike>(ctx, 'sessions')
  const conversation = getOptionalService<ConversationLike>(ctx, 'conversation')
  const layout = getOptionalService<{ selectPanel?: (id: string | null) => void }>(ctx, 'layout')

  if (
    typeof uiWorkspace?.openWorkspace === 'function' &&
    typeof sessions?.binding === 'function' &&
    typeof conversation?.input?.requestDraftInitialization === 'function'
  ) {
    try {
      let targetWorkspaceId = workspaces?.list?.getSnapshot?.().items?.[0]?.workspaceId
      if (!targetWorkspaceId && typeof workspaces?.initializeDefault === 'function') {
        const created = await workspaces.initializeDefault()
        targetWorkspaceId = created?.workspaceId
      }

      if (targetWorkspaceId) {
        let openedBinding: SessionBindingLike | undefined
        let draftApplied = false

        await uiWorkspace.openWorkspace(targetWorkspaceId, (sessionId) => {
          const binding = sessions.binding?.(sessionId)
          if (!binding) return
          openedBinding = binding
          const res = conversation.input?.requestDraftInitialization?.(binding, {
            prompt,
            whenDraftExists: 'replace',
          })
          draftApplied = res === 'applied'
        })

        if (draftApplied && openedBinding?.ctx && typeof conversation.input?.for === 'function') {
          const input = conversation.input.for(openedBinding.ctx)
          if (autoSubmit && typeof input?.submit === 'function') {
            await new Promise((resolve) => setTimeout(resolve, 120))
            const snap = input.state?.getSnapshot?.()
            if (!snap || (snap.phase === 'plain' && (snap.draft ?? '').trim().length > 0)) {
              try {
                input.submit('queue', 'click')
                return {
                  ok: true,
                  mode: 'submitted',
                  message: '已自动发起 DSH 对话任务，请跟随对话完成配置。',
                }
              } catch {
                // Fall back to leaving the prompt prefilled if submission is rejected
              }
            }
          }
          input?.focus?.()
          return {
            ok: true,
            mode: 'prefilled',
            message: '已切回对话页并填入指令，按回车即可发送。',
          }
        }
      }
    } catch {
      // Fall through to startSession / clipboard fallback
    }
  }

  if (typeof uiWorkspace?.startSession === 'function') {
    try {
      uiWorkspace.startSession(undefined, {
        prompt,
        whenDraftExists: 'replace',
      })
      return {
        ok: true,
        mode: 'prefilled',
        message: '已新建对话并填入指令，按回车即可执行。',
      }
    } catch {
      // Fall through to clipboard fallback
    }
  }

  try {
    await navigator.clipboard?.writeText(prompt)
  } catch {
    // Ignore clipboard rejection in non-secure/headless environments
  }
  if (typeof layout?.selectPanel === 'function') {
    layout.selectPanel(null)
  }
  return {
    ok: true,
    mode: 'clipboard',
    message: '已切回对话页并复制任务指令，粘贴发送即可执行。',
  }
}

function ComposerDelegateSeat(props: {
  sessionId?: string
  api: AgentDelegateApi
  t: Translator
  onOpenManage?: () => void
}): ReactElement {
  const [agents, setAgents] = useState<LocalAgentProbeStatus[]>([])
  const [lockedAgent, setLockedAgent] = useState<LocalAgentId | null>(null)
  const [cwd, setCwd] = useState<string>('')
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('approve')
  const [resumeSession, setResumeSession] = useState<boolean>(true)
  const [model, setModel] = useState<string | undefined>(undefined)

  useEffect(() => {
    void props.api.probeLocalAgents(false).then(r => setAgents(r.agents)).catch(() => {})
    void props.api.getLocalAgentConfig().then(c => setPermissionMode(c.defaultPermissionMode)).catch(() => {})
  }, [props.api])

  const syncMeta = (next: {
    lockedAgent?: LocalAgentId | null
    cwd?: string
    permissionMode?: PermissionMode
    resumeSession?: boolean
    model?: string | undefined
  }) => {
    if (!props.sessionId) return
    void props.api.setSessionDelegationMeta(props.sessionId, {
      lockedAgent: next.lockedAgent !== undefined ? next.lockedAgent : lockedAgent,
      cwd: (next.cwd ?? cwd) || undefined,
      permissionMode: next.permissionMode ?? permissionMode,
      resumeSession: next.resumeSession ?? resumeSession,
      model: 'model' in next ? next.model : model,
    })
  }

  return createElement(DelegateBar, {
    agents,
    lockedAgent,
    onLockAgent: (id) => {
      setLockedAgent(id)
      setModel(undefined)
      syncMeta({ lockedAgent: id, model: undefined })
    },
    onOpenManage: () => props.onOpenManage?.(),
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
    model,
    onChangeModel: (nextModel) => {
      setModel(nextModel)
      syncMeta({ model: nextModel })
    },
    t: props.t,
  })
}

export async function apply(ctx: Context): Promise<void> {
  await ctx.remote.$mount(agentDelegateRemote)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-agent-delegate: dictionaries')
  const hostBound = ctx.locale.bind(NS)
  const t = createTranslator((key) => hostBound(key))

  // Register lightweight `agent-delegate` reference codec with DSH's inputTriggers so native
  // `$agent` ReferenceChips inserted by `$` serialize cleanly as `$<handle>` on send.
  ctx.inject(['inputTriggers'] as unknown as ['slots'], (trigCtx) => {
    const inputTriggers = getOptionalService<InputTriggersLike>(trigCtx, 'inputTriggers')
    const registerSource = inputTriggers?.registerSource
    if (typeof registerSource !== 'function') return
    trigCtx.effect(
      () =>
        registerSource.call(inputTriggers, {
          trigger: '@',
          name: AGENT_DELEGATE_REFERENCE_SOURCE,
          showGroupTitle: false,
          candidates: async () => [],
          onPick: () => undefined,
          openReference() {
            openAgentDelegatePanel(trigCtx)
            return true
          },
          codec: {
            clipboardText: (ref) => ref,
            serialize: async (ref) => ref,
          },
        }),
      'dsh-agent-delegate: reference codec',
    )
  })

  // Register `$agent` user-text rule & distinct violet chip renderer in DSH user message bubbles
  // so `$workbuddy`, `$claude`, etc. highlight in a royal-violet palette distinct from DSH default chips.
  ctx.inject(['uiConversation'] as unknown as ['slots'], (convCtx) => {
    const uiConversation = getOptionalService<{
      userText?: { register?: (rule: unknown) => unknown }
    }>(convCtx, 'uiConversation')
    const registerRule = uiConversation?.userText?.register
    if (typeof registerRule === 'function') {
      const dispose = registerRule.call(uiConversation?.userText, agentDelegateUserTextRule)
      if (typeof dispose === 'function') {
        convCtx.effect(() => dispose as () => void, 'dsh-agent-delegate: userText rule')
      }
    }
  })

  ctx.slots.inject('conversation.user.text.node', () =>
    ctx.slots.register(
      {
        name: 'conversation.user.text.node',
        key: AGENT_MENTION_USER_TEXT_ID,
        priority: 100,
      } as unknown as Parameters<typeof ctx.slots.register>[0],
      (slotProps: { node: AgentMentionUserTextNode; raw: string; interactive?: boolean }) =>
        createElement(AgentMentionChip, {
          node: slotProps.node,
          raw: slotProps.raw,
          interactive: slotProps.interactive,
          onOpenManage: () => openAgentDelegatePanel(ctx),
        }),
    ),
  )

  // Distinct violet brand icon for `$agent` chips inside DSH's composer draft editor
  ctx.slots.inject('conversation.input.reference.icon', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.reference.icon',
        key: AGENT_DELEGATE_REFERENCE_SOURCE,
      } as unknown as Parameters<typeof ctx.slots.register>[0],
      (slotProps: { reference?: string; size?: number }) => {
        const meta = resolveMentionedAgentMeta(slotProps.reference ?? '')
        const tok = getAgentBrandToken(meta?.agentId ?? 'workbuddy')
        const size = slotProps.size ?? 14
        return createElement(
          'span',
          {
            'aria-hidden': 'true',
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: size,
              height: size,
              borderRadius: 4,
              background: '#6d28d9',
              color: '#ffffff',
              fontSize: Math.max(9, size - 4),
              fontWeight: 700,
              lineHeight: 1,
            },
          },
          tok.mark,
        )
      },
    ),
  )

  // DSH >= 0.4 uses `:` for associated service keys; DSH 0.3 uses `.`
  const usesColonKeys = ctx.get('remote:agentDelegate', false) !== undefined
  const remoteKey = usesColonKeys ? 'remote:agentDelegate' : 'remote.agentDelegate'

  ctx.inject([remoteKey] as ['remote.agentDelegate'], (delegateCtx) => {
    const svc = delegateCtx.remote.agentDelegate
    const api: AgentDelegateApi = {
      probeLocalAgents: (force) => unwrap(svc.probeLocalAgents(force)),
      probeLocalAgent: (agentId) => unwrap(svc.probeLocalAgent(agentId)),
      testLocalAgent: (agentId) => unwrap(svc.testLocalAgent(agentId)),
      discoverLocalAgentModels: (agentId) => unwrap(svc.discoverLocalAgentModels(agentId)),
      launchLocalAgentModelConfig: (agentId, target) => unwrap(svc.launchLocalAgentModelConfig(agentId, target)),
      launchLocalAgentLogin: (agentId) => unwrap(svc.launchLocalAgentLogin(agentId)),
      installLocalAgent: (agentId) => unwrap(svc.installLocalAgent(agentId)),
      installLocalAgentBridge: (agentId) => unwrap(svc.installLocalAgentBridge(agentId)),
      listLocalAgentRuns: (sessionId) => unwrap(svc.listLocalAgentRuns(sessionId)),
      compareLocalAgentRuns: (runIds, sessionId) => unwrap(svc.compareLocalAgentRuns(runIds, sessionId)),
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

    const openManagePanel = () => openAgentDelegatePanel(delegateCtx)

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
        () =>
          createElement(LocalAgentsPage, {
            api,
            t,
            onUseInChat: (agentId) => {
              const handle = agentBareHandle(agentId)
              void launchAgentChatTask(delegateCtx, `$${handle} `, { autoSubmit: false })
            },
            onStartChatTask: (prompt, opts) => launchAgentChatTask(delegateCtx, prompt, opts),
          }),
      ),
    )

    // Mount custom tool view for `delegate_local_agent` so users immediately perceive which
    // third-party agent is executing ("正在委托 WorkBuddy 执行任务…") with live steps & diff drawer
    delegateCtx.slots.inject('tool.call.toolview', () =>
      delegateCtx.slots.register(
        {
          name: 'tool.call.toolview',
          key: LOCAL_AGENT_TOOL_NAME,
          locale: NS,
        } as unknown as Parameters<typeof delegateCtx.slots.register>[0],
        (slotProps: {
          phase: 'preparing' | 'start' | 'result'
          callId: string
          toolName: string
          block: Record<string, unknown>
        }) =>
          createElement(DelegationToolView, {
            phase: slotProps.phase,
            callId: slotProps.callId,
            toolName: slotProps.toolName,
            block: slotProps.block,
            api,
            onOpenManage: openManagePanel,
            t,
          }),
      ),
    )

    // Mount session-scoped active delegation status & draft-preview dock above the composer
    delegateCtx.slots.inject('conversation.input.dock', () =>
      delegateCtx.slots.register(
        {
          name: 'conversation.input.dock',
          id: `${PANEL_ID}-active-dock`,
          order: 15,
          locale: NS,
          inject: (sessionId: string) => ({ sessionId }),
        } as unknown as Parameters<typeof delegateCtx.slots.register>[0],
        (slotProps: {
          sessionId?: string
          session?: { readonly sessionId?: string; readonly running?: boolean; readonly phase?: string }
          input?: { readonly draft?: string }
        }) =>
          createElement(ActiveDelegationDock, {
            api,
            sessionId: slotProps?.sessionId ?? slotProps?.session?.sessionId,
            session: slotProps?.session,
            input: slotProps?.input,
            t,
          }),
      ),
    )

    // Mount zero-footprint `$` agent picker inside DSH's native `conversation.input.overlay` slot
    delegateCtx.slots.inject('conversation.input.overlay', () =>
      delegateCtx.slots.register(
        {
          name: 'conversation.input.overlay',
          id: `${PANEL_ID}-dollar-overlay`,
          order: 26,
          locale: NS,
          inject: (sessionId: string) => ({ sessionId }),
        } as unknown as Parameters<typeof delegateCtx.slots.register>[0],
        (slotProps: { sessionId?: string }) =>
          createElement(DollarAgentOverlay, {
            api,
            sessionId: slotProps?.sessionId,
            onOpenManage: openManagePanel,
            onInsertNativeReference: (agent, query, triggerChar) =>
              insertNativeAgentReference(delegateCtx, slotProps?.sessionId, agent, query, triggerChar),
            t,
          }),
      ),
    )
  })
}

export {
  ActiveDelegationDock,
  AGENT_MENTION_USER_TEXT_ID,
  agentBareHandle,
  agentDelegateRemote,
  agentDelegateUserTextRule,
  AgentMentionChip,
  applyUaepEvents,
  buildAgentInstallTaskPrompt,
  buildAgentLoginTaskPrompt,
  buildAgentModelConfigPrompt,
  buildMultiAgentComparison,
  BUILTIN_CUSTOM_AGENT_PRESETS,
  clearLocalAgentsViewCache,
  createTranslator,
  DelegateBar,
  DelegateIcon,
  DelegationRunCard,
  DelegationToolView,
  detectDollarTrigger,
  DiffDrawer,
  DollarAgentOverlay,
  findAllDraftDelegatedAgents,
  findDraftDelegatedAgent,
  formatInlineDollarAgentRef,
  getAgentDisplayName,
  groupComparableRuns,
  LocalAgentsPage,
  ModelConfigModal,
  MultiAgentCompareView,
  readTextBeforeCaret,
  registerDynamicAgentMeta,
  replaceDollarTokenInEditor,
  resolveMentionedAgentMeta,
  toCustomAgentConfig,
  toDelegationMirrorRow,
  useDelegationRun,
}
export type {
  AgentDelegateApi,
  ChatTaskLaunchResult,
  CustomAgentPreset,
  DraftDelegatedAgentMatch,
  MultiAgentComparisonReport,
  Translator,
}
