import type { RemoteResult, TypertRemoteContribution, TypertRemoteNamespace } from '@deepseek-ai/dsh-typert-protocol'
import type {
  ApprovalDecision,
  BridgeInstallResult,
  DelegationRunSnapshot,
  ExplicitDelegationMetadata,
  LocalAgentId,
  LocalAgentSettings,
  LocalAgentStatusReport,
  PollEventsResult,
} from '../shared/protocol.js'

function strictCodec(typeSymbol: string, parse: (value: unknown) => unknown): TypertRemoteContribution['descriptors'][number]['result'] {
  return {
    mode: 'strict',
    typeSymbol,
    create: () => ({ parse }),
    jsonSchema: { description: typeSymbol },
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteMap {
    'agentDelegate/probeLocalAgents'(force?: boolean, signal?: AbortSignal): Promise<RemoteResult<LocalAgentStatusReport>>
    'agentDelegate/installLocalAgentBridge'(agentId: LocalAgentId, signal?: AbortSignal): Promise<RemoteResult<BridgeInstallResult>>
    'agentDelegate/listLocalAgentRuns'(sessionId?: string, signal?: AbortSignal): Promise<RemoteResult<DelegationRunSnapshot[]>>
    'agentDelegate/pollLocalAgentEvents'(runId: string, afterSeq?: number, signal?: AbortSignal): Promise<RemoteResult<PollEventsResult>>
    'agentDelegate/resolveLocalAgentApproval'(
      runId: string,
      approvalId: string,
      decision: ApprovalDecision,
      signal?: AbortSignal,
    ): Promise<RemoteResult<{ ok: boolean; error?: string }>>
    'agentDelegate/cancelLocalAgentRun'(runId: string, signal?: AbortSignal): Promise<RemoteResult<{ ok: boolean; status?: 'aborted'; error?: string }>>
    'agentDelegate/saveLocalAgentConfig'(config: Partial<LocalAgentSettings>, signal?: AbortSignal): Promise<RemoteResult<LocalAgentSettings>>
    'agentDelegate/getLocalAgentConfig'(signal?: AbortSignal): Promise<RemoteResult<LocalAgentSettings>>
    'agentDelegate/extendLocalAgentTimeout'(runId: string, extraSeconds?: number, signal?: AbortSignal): Promise<RemoteResult<{ ok: boolean; error?: string }>>
    'agentDelegate/readLocalAgentRunLog'(runId: string, signal?: AbortSignal): Promise<RemoteResult<string>>
    'agentDelegate/mergeLocalAgentWorktree'(runId: string, signal?: AbortSignal): Promise<RemoteResult<{ ok: boolean; error?: string }>>
    'agentDelegate/setSessionDelegationMeta'(
      sessionId: string,
      meta: ExplicitDelegationMetadata,
      signal?: AbortSignal,
    ): Promise<RemoteResult<{ ok: boolean }>>
  }

  interface TypertRemoteNamespaceMap {
    agentDelegate: TypertRemoteNamespace<'agentDelegate'>
  }
}

const identity = (sym: string) => strictCodec(sym, v => v)
const stringCodec = strictCodec('string', v => {
  if (typeof v !== 'string') throw new Error('dsh-agent-delegate: argument must be a string')
  return v
})
const optionalStringCodec = strictCodec('string|undefined', v => {
  if (v !== undefined && typeof v !== 'string') throw new Error('dsh-agent-delegate: optional string invalid')
  return v
})
const optionalBooleanCodec = strictCodec('boolean|undefined', v => {
  if (v !== undefined && typeof v !== 'boolean') throw new Error('dsh-agent-delegate: optional boolean invalid')
  return v
})
const optionalNumberCodec = strictCodec('number|undefined', v => {
  if (v !== undefined && typeof v !== 'number') throw new Error('dsh-agent-delegate: optional number invalid')
  return v
})
const objectCodec = strictCodec('object', v => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('dsh-agent-delegate: argument must be an object')
  return v
})

export const agentDelegateRemote: TypertRemoteContribution = {
  package: '@sysusicily/dsh-agent-delegate',
  descriptors: [
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/probeLocalAgents',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'probeLocalAgents',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'force', wire: 'force', source: 'json', codec: optionalBooleanCodec }],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#LocalAgentStatusReport'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/installLocalAgentBridge',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'installLocalAgentBridge',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'agentId', wire: 'agentId', source: 'json', codec: stringCodec }],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#BridgeInstallResult'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/listLocalAgentRuns',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'listLocalAgentRuns',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'sessionId', wire: 'sessionId', source: 'json', codec: optionalStringCodec }],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#DelegationRunSnapshot[]'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/pollLocalAgentEvents',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'pollLocalAgentEvents',
      invocation: { kind: 'direct' },
      parameters: [
        { name: 'runId', wire: 'runId', source: 'json', codec: stringCodec },
        { name: 'afterSeq', wire: 'afterSeq', source: 'json', codec: optionalNumberCodec },
      ],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#PollEventsResult'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/resolveLocalAgentApproval',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'resolveLocalAgentApproval',
      invocation: { kind: 'direct' },
      parameters: [
        { name: 'runId', wire: 'runId', source: 'json', codec: stringCodec },
        { name: 'approvalId', wire: 'approvalId', source: 'json', codec: stringCodec },
        { name: 'decision', wire: 'decision', source: 'json', codec: objectCodec },
      ],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#ApprovalResolveResult'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/cancelLocalAgentRun',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'cancelLocalAgentRun',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'runId', wire: 'runId', source: 'json', codec: stringCodec }],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#CancelRunResult'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/saveLocalAgentConfig',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'saveLocalAgentConfig',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'config', wire: 'config', source: 'json', codec: objectCodec }],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#LocalAgentSettings'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/getLocalAgentConfig',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'getLocalAgentConfig',
      invocation: { kind: 'direct' },
      parameters: [],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#LocalAgentSettings'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/extendLocalAgentTimeout',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'extendLocalAgentTimeout',
      invocation: { kind: 'direct' },
      parameters: [
        { name: 'runId', wire: 'runId', source: 'json', codec: stringCodec },
        { name: 'extraSeconds', wire: 'extraSeconds', source: 'json', codec: optionalNumberCodec },
      ],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#ExtendTimeoutResult'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/readLocalAgentRunLog',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'readLocalAgentRunLog',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'runId', wire: 'runId', source: 'json', codec: stringCodec }],
      cancellation: { parameter: 'signal' },
      result: stringCodec,
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/mergeLocalAgentWorktree',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'mergeLocalAgentWorktree',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'runId', wire: 'runId', source: 'json', codec: stringCodec }],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#MergeWorktreeResult'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/setSessionDelegationMeta',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'setSessionDelegationMeta',
      invocation: { kind: 'direct' },
      parameters: [
        { name: 'sessionId', wire: 'sessionId', source: 'json', codec: stringCodec },
        { name: 'meta', wire: 'meta', source: 'json', codec: objectCodec },
      ],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#SetMetaResult'),
    },
  ],
}

export interface AgentDelegateApi {
  probeLocalAgents(force?: boolean): Promise<LocalAgentStatusReport>
  installLocalAgentBridge(agentId: LocalAgentId): Promise<BridgeInstallResult>
  listLocalAgentRuns(sessionId?: string): Promise<DelegationRunSnapshot[]>
  pollLocalAgentEvents(runId: string, afterSeq?: number): Promise<PollEventsResult>
  resolveLocalAgentApproval(
    runId: string,
    approvalId: string,
    decision: ApprovalDecision,
  ): Promise<{ ok: boolean; error?: string }>
  cancelLocalAgentRun(runId: string): Promise<{ ok: boolean; status?: 'aborted'; error?: string }>
  saveLocalAgentConfig(config: Partial<LocalAgentSettings>): Promise<LocalAgentSettings>
  getLocalAgentConfig(): Promise<LocalAgentSettings>
  extendLocalAgentTimeout(runId: string, extraSeconds?: number): Promise<{ ok: boolean; error?: string }>
  readLocalAgentRunLog(runId: string): Promise<string>
  mergeLocalAgentWorktree(runId: string): Promise<{ ok: boolean; error?: string }>
  setSessionDelegationMeta(sessionId: string, meta: ExplicitDelegationMetadata): Promise<{ ok: boolean }>
}
