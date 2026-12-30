import { randomUUID } from 'node:crypto'
import {
  LOCAL_AGENT_TOOL_NAME,
  type ExplicitDelegationMetadata,
  type LocalAgentId,
} from '../shared/protocol.js'

export const DELEGATION_CONTEXT_KIND = 'dsh-agent-delegate-routing'
export const DELEGATION_CONTEXT_MARKER = '<!-- dsh-agent-delegate:explicit-route -->'

interface ContextMessage {
  id: string
  role: 'user'
  content: { type: 'text'; text: string }[]
  source: {
    kind: string
    form: 'snapshot'
    sections: { name: string; text: string }[]
  }
}

interface PreStepMessageLike {
  role?: unknown
  content?: unknown
  metadata?: unknown
  source?: { kind?: unknown }
}

export interface PreStepPayload {
  agent?: { session?: { id?: string } }
  messages?: readonly PreStepMessageLike[]
  step?: number
  turn?: number
  signal?: { aborted?: boolean }
}

export interface StepDecision {
  kind?: 'reject' | 'enter' | string
  messages: ContextMessage[]
}

export type StepListener = (
  payload: PreStepPayload,
  next: () => Promise<StepDecision>,
) => Promise<StepDecision>

interface EventContext {
  on(name: string, listener: StepListener, options?: { prepend?: boolean }): unknown
}

const MENTION_ALIAS_MAP: Readonly<Record<string, LocalAgentId>> = {
  workbuddy: 'workbuddy',
  wb: 'workbuddy',
  codebuddy: 'workbuddy',
  cbc: 'workbuddy',
  claude: 'claude',
  codex: 'codex',
  cursor: 'cursor',
  antigravity: 'antigravity',
  agy: 'antigravity',
  qwen: 'qwen',
  qianwen: 'qwen',
  qw: 'qwen',
  '千问': 'qwen',
  '通义千问': 'qwen',
  doubao: 'doubao',
  db: 'doubao',
  '豆包': 'doubao',
  gemini: 'gemini',
  opencode: 'opencode',
  aider: 'aider',
}

interface MentionOccurrence {
  agent: LocalAgentId
  handle: string
  start: number
  end: number
}

export interface DelegationAssignment {
  agent: LocalAgentId
  handle: string
  task: string
}

export interface DelegationPlan {
  mode: 'single' | 'split' | 'shared'
  sharedContext?: string
  assignments: DelegationAssignment[]
}

/**
 * Matches explicit agent mentions:
 * - `@token` ONLY at start-of-string or after whitespace (never mid-email like `user@example.com`)
 * - `$token` / `¥token` / `￥token` at start-of-string or after any non-ASCII-word / non-trigger char
 *   (supports Chinese punctuation & CJK boundaries like `让$claude写前端，¥codex写后端` while still
 *   rejecting `foo$claude`, `foo¥claude`, `$$`, and numeric currency `$100` / `¥100`).
 */
const EXPLICIT_MENTION_RE =
  /(?:(?:^|\s)(@)|(?<![A-Za-z0-9_$¥￥])([$¥￥]))(?:([a-zA-Z][a-zA-Z0-9_:-]*)|(通义千问|千问|豆包)|([\p{L}\p{N}_:-]+))/gu

function trimTrailingMentionPunctuation(token: string): string {
  return token.replace(/[.,;:!?，。；：！？]+$/u, '')
}

function scanExplicitMentionOccurrences(
  text: string,
  knownAgentIds: ReadonlySet<string>,
): MentionOccurrence[] {
  const occurrences: MentionOccurrence[] = []
  const re = new RegExp(EXPLICIT_MENTION_RE.source, 'gu')
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const trigger = match[1] ?? match[2]
    const rawHandle = trimTrailingMentionPunctuation(match[3] ?? match[4] ?? match[5] ?? '')
    if (!rawHandle || /^\d+$/.test(rawHandle)) continue
    const raw = rawHandle.toLowerCase()
    const aliasTarget = MENTION_ALIAS_MAP[raw]
    const mapped = (aliasTarget && knownAgentIds.has(aliasTarget) ? aliasTarget : undefined)
      ?? (knownAgentIds.has(raw) ? (raw as LocalAgentId) : undefined)
      ?? (knownAgentIds.has(`custom:${raw}`) ? (`custom:${raw}` as LocalAgentId) : undefined)
      ?? aliasTarget
    if (!mapped) continue
    const triggerOffset = match[0].indexOf(trigger)
    const start = match.index + Math.max(0, triggerOffset)
    const end = start + trigger.length + rawHandle.length
    occurrences.push({
      agent: mapped,
      handle: rawHandle,
      start,
      end,
    })
  }
  return occurrences
}

/**
 * Parse explicit `$mention` / `¥mention` / `￥mention` / `@mention` targets from user text.
 * Deduplicates repeated agents while preserving first-appearance order.
 */
export function extractExplicitMentions(
  text: string,
  knownAgentIds: ReadonlySet<string>,
): LocalAgentId[] {
  const found: LocalAgentId[] = []
  const seen = new Set<string>()
  for (const occ of scanExplicitMentionOccurrences(text, knownAgentIds)) {
    if (!seen.has(occ.agent)) {
      seen.add(occ.agent)
      found.push(occ.agent)
    }
  }
  return found
}

const PURE_CONJUNCTION_RE =
  /^(?:and|or|vs\.?|versus|with|plus|then|compare|和|与|跟|及|以及|还有|加上|对比|比较|并行|同时|并|再|请|让|叫|由)?$/iu

function isPureConjunctionGap(raw: string): boolean {
  const stripped = raw.replace(/[\s，,、；;：:/&+]+/gu, '').trim()
  return PURE_CONJUNCTION_RE.test(stripped)
}

function cleanPreamble(raw: string): string {
  let out = raw.trim()
  out = out.replace(/(?:^|[\s，,；;。：:]+)(?:\d+[.、)）]\s*)?$/u, '').trim()
  out = out.replace(/(?:^|[\s，,；;。：:]+)(?:请|让|叫|由|并行让|同时让|帮我让|分别让|先后让|依次让|请让)$/iu, '').trim()
  out = out.replace(/[，,、；;：:\s]+$/u, '').trim()
  return out
}

function cleanTaskSegment(raw: string, hasNextMention: boolean): string {
  let out = raw.replace(/^[\s，,、；;：:]+/u, '').trim()
  if (hasNextMention) {
    out = out
      .replace(
        /(?:[，,；;。、!\n]+\s*|\s+)(?:同时|另外|并且|并|而且|然后|再|接着|顺便|还有|以及|and|also|then)?\s*(?:请|让|叫|由|给|派|委托|委派|交给)?\s*(?:\d+[.、)）]\s*)?$/iu,
        '',
      )
      .replace(/\s+\d+[.、)）]\s*$/u, '')
      .replace(/[，,、；;：:\s]+$/u, '')
      .trim()
  }
  return out
}

/**
 * Parse ordered multi-agent delegation assignments from user text and distinguish:
 * - `single`: one agent mention
 * - `shared`: multiple conjunction-linked mentions sharing one task (side-by-side comparison)
 * - `split`: multiple mentions carrying distinct per-agent tasks (parallel division of labor),
 *   including assigning different tasks to different agents OR multiple tasks to the same agent.
 */
export function extractDelegationAssignments(
  text: string,
  knownAgentIds: ReadonlySet<string>,
): DelegationPlan | undefined {
  const occurrences = scanExplicitMentionOccurrences(text, knownAgentIds)
  if (occurrences.length === 0) return undefined

  const sharedContext = cleanPreamble(text.slice(0, occurrences[0].start)) || undefined
  const groups: Array<{ items: MentionOccurrence[]; task: string }> = []
  let pending: MentionOccurrence[] = []

  for (let i = 0; i < occurrences.length; i += 1) {
    const occ = occurrences[i]
    pending.push(occ)
    const nextOcc = occurrences[i + 1]
    const rawGap = text.slice(occ.end, nextOcc ? nextOcc.start : text.length)
    if (nextOcc && isPureConjunctionGap(rawGap)) {
      continue
    }
    const task = cleanTaskSegment(rawGap, Boolean(nextOcc))
    groups.push({ items: pending, task })
    pending = []
  }

  const nonEmptyGroupTasks = groups.filter(g => g.task.length > 0)
  const fallbackTask = sharedContext ?? text.trim()

  const assignments: DelegationAssignment[] = []
  for (const group of groups) {
    const task = group.task || fallbackTask
    for (const item of group.items) {
      assignments.push({
        agent: item.agent,
        handle: item.handle,
        task,
      })
    }
  }

  let mode: DelegationPlan['mode']
  if (assignments.length === 1) {
    mode = 'single'
  } else if (nonEmptyGroupTasks.length >= 2) {
    mode = 'split'
  } else {
    mode = 'shared'
  }

  return {
    mode,
    ...(sharedContext ? { sharedContext } : {}),
    assignments,
  }
}

function latestUserTurn(
  messages: readonly PreStepMessageLike[] | undefined,
): { text: string; metadata?: ExplicitDelegationMetadata } | undefined {
  if (!messages) return undefined
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (!msg || (msg.role !== undefined && msg.role !== 'user')) continue
    // Skip host/plugin injected context snapshots (runtime-context, time-context, skill-catalog, etc.)
    if (msg.source && typeof msg.source.kind === 'string' && msg.source.kind !== 'user') continue

    let text = ''
    if (typeof msg.content === 'string') {
      if (msg.content.includes(DELEGATION_CONTEXT_MARKER)) continue
      text = msg.content.trim()
    } else if (Array.isArray(msg.content)) {
      const parts: string[] = []
      for (const block of msg.content) {
        if (block && typeof block === 'object' && (block as { type?: unknown }).type === 'text') {
          const t = (block as { text?: unknown }).text
          if (typeof t === 'string' && !t.includes(DELEGATION_CONTEXT_MARKER)) {
            parts.push(t)
          }
        }
      }
      text = parts.join('\n').trim()
    }

    if (!text) continue
    const meta = (msg.metadata && typeof msg.metadata === 'object'
      ? (msg.metadata as { agentDelegate?: ExplicitDelegationMetadata }).agentDelegate
      : undefined)
    return { text, metadata: meta }
  }
  return undefined
}

export interface ExplicitRouteResolution {
  targets: LocalAgentId[]
  source: 'mention' | 'locked' | 'none'
  plan?: DelegationPlan
  cwd?: string
  permissionMode?: ExplicitDelegationMetadata['permissionMode']
  resumeSession?: boolean
  model?: string
}

/**
 * Resolve explicit delegation targets for the current turn.
 * Priority:
 *  1. Explicit `$mention` / `¥mention` / `@mention` in latest user message (overrides locked capsule for this turn only; supports multiple mentions & split tasks).
 *  2. Locked capsule metadata from Composer (session-scoped or message-scoped).
 *  3. Otherwise returns `{ targets: [], source: 'none' }` — NEVER delegates implicitly.
 */
export function resolveExplicitRoute(
  latestText: string,
  knownAgentIds: ReadonlySet<string>,
  turnMeta?: ExplicitDelegationMetadata,
  sessionMeta?: ExplicitDelegationMetadata,
): ExplicitRouteResolution {
  const effectiveMeta = { ...sessionMeta, ...turnMeta }
  const plan = extractDelegationAssignments(latestText, knownAgentIds)
  if (plan && plan.assignments.length > 0) {
    const targets: LocalAgentId[] = []
    const seen = new Set<string>()
    for (const a of plan.assignments) {
      if (!seen.has(a.agent)) {
        seen.add(a.agent)
        targets.push(a.agent)
      }
    }
    return {
      targets,
      source: 'mention',
      plan,
      cwd: effectiveMeta.cwd,
      permissionMode: effectiveMeta.permissionMode,
      resumeSession: effectiveMeta.resumeSession,
      model: effectiveMeta.model,
    }
  }
  if (effectiveMeta.lockedAgent && knownAgentIds.has(effectiveMeta.lockedAgent)) {
    return {
      targets: [effectiveMeta.lockedAgent],
      source: 'locked',
      cwd: effectiveMeta.cwd,
      permissionMode: effectiveMeta.permissionMode,
      resumeSession: effectiveMeta.resumeSession,
      model: effectiveMeta.model,
    }
  }
  return { targets: [], source: 'none' }
}

function buildDelegationDirective(route: ExplicitRouteResolution): string {
  const lines = [
    '<system-reminder>',
    DELEGATION_CONTEXT_MARKER,
  ]

  if (route.plan && route.plan.mode === 'split' && route.plan.assignments.length > 1) {
    lines.push(
      `The user explicitly delegated multiple distinct tasks in this turn (${route.plan.assignments.length} delegations across: ${route.targets.join(', ')}). You MUST immediately invoke \`${LOCAL_AGENT_TOOL_NAME}\` in parallel—once for EACH assignment below—as your FIRST action instead of doing the work yourself.`,
    )
    if (route.plan.sharedContext) {
      lines.push(`Shared context from the user's message: ${route.plan.sharedContext}`)
    }
    lines.push('Assigned delegations (give each agent ONLY its own assigned task plus any relevant shared context, file paths, or document references — do NOT mix unrelated subtasks from other agents into its prompt):')
    route.plan.assignments.forEach((item, idx) => {
      lines.push(`${idx + 1}. \`agent: "${item.agent}"\` -> ${item.task}`)
    })
    lines.push(
      `Do NOT answer directly or call alternative tools before delegating all ${route.plan.assignments.length} tasks. After all \`${LOCAL_AGENT_TOOL_NAME}\` calls complete, clearly summarize each agent's completed outcome and integrate any deliverables for the user.`,
    )
  } else if (route.targets.length > 1) {
    lines.push(
      `The user explicitly delegated this turn to multiple local third-party agents (${route.targets.join(', ')}). You MUST immediately invoke \`${LOCAL_AGENT_TOOL_NAME}\` in parallel—once for each target agent—as your FIRST action with the user's complete task, then compare their outputs side-by-side (highlighting shared agreements, key divergences, overlapping file edits, and a recommended synthesis).`,
    )
  } else {
    lines.push(
      `The user explicitly delegated this turn to local third-party agent \`${route.targets[0]}\` (source: ${route.source}). You MUST immediately invoke \`${LOCAL_AGENT_TOOL_NAME}\` with \`agent: "${route.targets[0]}"\` as your FIRST action instead of handling the task directly with other tools. Pass the user's complete request (preserving all document references, file paths, and instructions) in \`prompt\`. Do NOT answer directly or call alternative tools before delegating to \`${route.targets[0]}\`. After \`${LOCAL_AGENT_TOOL_NAME}\` completes, concisely report the delegated agent's outcome to the user.`,
    )
  }

  if (route.cwd) lines.push(`Use \`cwd: "${route.cwd}"\`.`)
  if (route.permissionMode) lines.push(`Use \`permissionMode: "${route.permissionMode}"\`.`)
  if (typeof route.resumeSession === 'boolean') lines.push(`Use \`resumeSession: ${route.resumeSession}\`.`)
  if (route.model && route.model.trim() && route.model.trim().toLowerCase() !== 'auto') {
    lines.push(`Use \`model: "${route.model.trim()}"\`.`)
  }
  lines.push('</system-reminder>')
  return lines.join('\n')
}

function createDirectiveMessage(text: string): ContextMessage {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: {
      kind: DELEGATION_CONTEXT_KIND,
      form: 'snapshot',
      sections: [{ name: DELEGATION_CONTEXT_KIND, text }],
    },
  }
}

export interface InstallDelegationContextOptions {
  getKnownAgentIds: () => ReadonlySet<string>
  getSessionMeta: (sessionId: string) => ExplicitDelegationMetadata | undefined
}

/**
 * Install the explicit-only `agent/pre-step` routing hook.
 * When the user has NOT explicitly specified any local agent, this listener
 * returns `next()` untouched so the turn runs purely on DSH's native flow.
 */
export function installDelegationContext(
  ctx: object,
  options: InstallDelegationContextOptions,
): (() => void) | undefined {
  const events = ctx as Partial<EventContext>
  if (typeof events.on !== 'function') return undefined

  const listener: StepListener = async (payload, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || payload.signal?.aborted) return decision

    // Avoid duplicate injection within the same pre-step decision
    if (decision.messages.some(m => m.source?.kind === DELEGATION_CONTEXT_KIND)) {
      return decision
    }

    // In DSH, `step` is 1-indexed (`step: 1` for the first step of a turn, incrementing across turns).
    // `decision.messages` / `payload.messages` carry newly claimed direct user messages (`source.kind === 'user'`)
    // only on steps where a new user turn or steering message arrived (and are empty of direct user messages on
    // subsequent tool-result loop steps).
    const turn = latestUserTurn(decision.messages) ?? latestUserTurn(payload.messages)
    if (!turn) return decision

    const sessionId = payload.agent?.session?.id
    const sessionMeta = sessionId ? options.getSessionMeta(sessionId) : undefined
    const route = resolveExplicitRoute(turn.text, options.getKnownAgentIds(), turn.metadata, sessionMeta)

    // Strict explicit-only invariant: inject NOTHING when no local agent was specified
    if (route.targets.length === 0) {
      return decision
    }

    const directive = createDirectiveMessage(buildDelegationDirective(route))
    return {
      ...decision,
      messages: [...decision.messages, directive],
    }
  }

  const off = events.on('agent/pre-step', listener, { prepend: true })
  return typeof off === 'function' ? (off as () => void) : undefined
}
