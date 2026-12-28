import {
  formatCompactSummaryForDsh,
  LOCAL_AGENT_TOOL_NAME,
  type DelegateToolArgs,
  type DelegationRunResult,
  type LocalAgentId,
  type PermissionMode,
} from '../shared/protocol.js'
import type { LocalAgentManager } from './manager.js'

/**
 * Structural subset of DSH Host tool definition so this plugin stays decoupled
 * from `@deepseek-ai/dsh-tools`.
 */
export interface HostToolDefinition {
  name: string
  description: string
  environment?: 'bound' | 'explicit' | 'independent'
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render(args: unknown, value: unknown): { type: 'text'; text: string }[]
    presentationMeta?(args: unknown, value: unknown): unknown
  }
  execute(args: unknown, exec: unknown): Promise<unknown>
}

interface HostToolRegistryLike {
  register(tool: HostToolDefinition): unknown
}

const REGISTRY_NAMES = ['tools', 'toolRegistry', 'agentTools'] as const

const RUN_RESULT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    runId: { type: 'string' },
    agent: { type: 'string' },
    displayName: { type: 'string' },
    status: { type: 'string', enum: ['completed', 'failed', 'aborted', 'timeout'] },
    summary: { type: 'string' },
    localSessionId: { type: 'string' },
    error: { type: 'string' },
    errorCode: { type: 'string' },
    metrics: {
      type: 'object',
      properties: {
        durationMs: { type: 'number' },
        inputTokens: { type: 'number' },
        outputTokens: { type: 'number' },
        costUsd: { type: 'number' },
        filesChanged: { type: 'number' },
      },
      required: ['durationMs', 'filesChanged'],
    },
    diffs: { type: 'array' },
    steps: { type: 'array' },
  },
  required: ['runId', 'agent', 'status', 'summary', 'metrics'],
}

function parseArgs(raw: unknown): DelegateToolArgs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('delegate_local_agent requires an object argument')
  }
  const obj = raw as Record<string, unknown>
  if (typeof obj.agent !== 'string' || obj.agent.trim().length === 0) {
    throw new Error('delegate_local_agent requires a non-empty `agent` string')
  }
  if (typeof obj.prompt !== 'string' || obj.prompt.trim().length === 0) {
    throw new Error('delegate_local_agent requires a non-empty `prompt` string')
  }
  const permissionMode: PermissionMode | undefined =
    obj.permissionMode === 'readonly' || obj.permissionMode === 'approve' || obj.permissionMode === 'auto'
      ? obj.permissionMode
      : undefined

  return {
    agent: obj.agent as LocalAgentId,
    prompt: obj.prompt,
    cwd: typeof obj.cwd === 'string' && obj.cwd.trim().length > 0 ? obj.cwd : undefined,
    permissionMode,
    resumeSession: typeof obj.resumeSession === 'boolean' ? obj.resumeSession : undefined,
    model: typeof obj.model === 'string' && obj.model.trim().length > 0 ? obj.model : undefined,
    timeoutSeconds: typeof obj.timeoutSeconds === 'number' ? obj.timeoutSeconds : undefined,
  }
}

function extractExecContext(exec: unknown): { sessionId?: string; cwd?: string; signal?: AbortSignal; runId?: string } {
  if (!exec || typeof exec !== 'object') return {}
  const e = exec as {
    sessionId?: unknown
    session?: { id?: unknown; cwd?: unknown }
    cwd?: unknown
    signal?: AbortSignal
    callId?: unknown
  }
  const sessionId = typeof e.sessionId === 'string'
    ? e.sessionId
    : typeof e.session?.id === 'string'
      ? e.session.id
      : undefined
  const cwd = typeof e.cwd === 'string'
    ? e.cwd
    : typeof e.session?.cwd === 'string'
      ? e.session.cwd
      : undefined
  return {
    sessionId,
    cwd,
    signal: e.signal,
    runId: typeof e.callId === 'string' ? e.callId : undefined,
  }
}

export function createLocalAgentToolDefinition(manager: LocalAgentManager): HostToolDefinition {
  return {
    name: LOCAL_AGENT_TOOL_NAME,
    environment: 'independent',
    description:
      'Delegate a task to a locally installed third-party AI agent (workbuddy / claude / codex / cursor / antigravity / qwen / doubao / custom:<id>) and return structured summary, changed files, and execution metadata. ONLY call this tool when the user explicitly requests a local agent via @mention or a locked delegation target.',
    parameters: {
      type: 'object',
      properties: {
        agent: {
          type: 'string',
          description: 'Target local agent ID: workbuddy, claude, codex, cursor, antigravity, qwen, doubao, or custom:<id>.',
        },
        prompt: {
          type: 'string',
          description: 'Complete, clear task instruction for the local agent.',
        },
        cwd: {
          type: 'string',
          description: 'Optional absolute working directory (defaults to current session workspace).',
        },
        permissionMode: {
          type: 'string',
          enum: ['readonly', 'approve', 'auto'],
          description: 'Permission level for local agent file writes and shell commands.',
        },
        resumeSession: {
          type: 'boolean',
          description: 'Whether to resume the prior local agent session in this DSH conversation.',
        },
        model: {
          type: 'string',
          description: 'Optional model override for the target local agent.',
        },
        timeoutSeconds: {
          type: 'integer',
          minimum: 30,
          maximum: 1800,
          description: 'Optional total execution timeout in seconds (30–1800).',
        },
      },
      required: ['agent', 'prompt'],
      additionalProperties: false,
    },
    output: {
      schema: RUN_RESULT_SCHEMA,
      render: (_args, value) => {
        const result = value as DelegationRunResult
        return [{
          type: 'text',
          text: formatCompactSummaryForDsh(result),
        }]
      },
      presentationMeta: (_args, value) => value,
    },
    async execute(rawArgs, exec) {
      const parsed = parseArgs(rawArgs)
      return manager.execute(parsed, extractExecContext(exec))
    },
  }
}

export function registerLocalAgentTool(ctx: object, definition: HostToolDefinition): (() => void) | undefined {
  const getter = ctx as { get?: (name: string, required?: boolean) => unknown }
  for (const name of REGISTRY_NAMES) {
    const candidate = (typeof getter.get === 'function' ? getter.get(name, false) : (ctx as Record<string, unknown>)[name]) as
      | HostToolRegistryLike
      | undefined
    if (candidate && typeof candidate.register === 'function') {
      const dispose = candidate.register(definition)
      return typeof dispose === 'function' ? (dispose as () => void) : undefined
    }
  }
  return undefined
}
