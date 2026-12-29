import type { RemoteResult, TypertRemoteContribution, TypertRemoteNamespace } from '@deepseek-ai/dsh-typert-protocol'
import type { MultiAgentComparisonReport } from '../shared/compare.js'
import type { AgentLoginLaunchResult, DiscoveredModelsResult, ModelConfigLaunchResult } from '../shared/models.js'
import type {
  AgentInstallResult,
  ApprovalDecision,
  BridgeInstallResult,
  DelegationRunSnapshot,
  ExplicitDelegationMetadata,
  LocalAgentId,
  LocalAgentProbeStatus,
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
    'agentDelegate/probeLocalAgent'(agentId: LocalAgentId, signal?: AbortSignal): Promise<RemoteResult<LocalAgentProbeStatus>>
    'agentDelegate/testLocalAgent'(agentId: LocalAgentId, signal?: AbortSignal): Promise<RemoteResult<LocalAgentProbeStatus>>
    'agentDelegate/discoverLocalAgentModels'(agentId: LocalAgentId, signal?: AbortSignal): Promise<RemoteResult<DiscoveredModelsResult>>
    'agentDelegate/launchLocalAgentModelConfig'(
      agentId: LocalAgentId,
      target?: 'terminal' | 'config-file',
      signal?: AbortSignal,
    ): Promise<RemoteResult<ModelConfigLaunchResult>>
    'agentDelegate/launchLocalAgentLogin'(
      agentId: LocalAgentId,
      signal?: AbortSignal,
    ): Promise<RemoteResult<AgentLoginLaunchResult>>
    'agentDelegate/installLocalAgent'(agentId: LocalAgentId, signal?: AbortSignal): Promise<RemoteResult<AgentInstallResult>>
    'agentDelegate/installLocalAgentBridge'(agentId: LocalAgentId, signal?: AbortSignal): Promise<RemoteResult<BridgeInstallResult>>
    'agentDelegate/listLocalAgentRuns'(sessionId?: string, signal?: AbortSignal): Promise<RemoteResult<DelegationRunSnapshot[]>>
    'agentDelegate/compareLocalAgentRuns'(runIds?: string[], sessionId?: string, signal?: AbortSignal): Promise<RemoteResult<MultiAgentComparisonReport>>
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
const optionalStringArrayCodec = strictCodec('string[]|undefined', v => {
  if (v !== undefined && (!Array.isArray(v) || v.some(x => typeof x !== 'string'))) {
    throw new Error('dsh-agent-delegate: optional string array invalid')
  }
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
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/probeLocalAgent',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'probeLocalAgent',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'agentId', wire: 'agentId', source: 'json', codec: stringCodec }],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#LocalAgentProbeStatus'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/testLocalAgent',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'testLocalAgent',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'agentId', wire: 'agentId', source: 'json', codec: stringCodec }],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#LocalAgentProbeStatus'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/discoverLocalAgentModels',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'discoverLocalAgentModels',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'agentId', wire: 'agentId', source: 'json', codec: stringCodec }],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#DiscoveredModelsResult'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/launchLocalAgentModelConfig',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'launchLocalAgentModelConfig',
      invocation: { kind: 'direct' },
      parameters: [
        { name: 'agentId', wire: 'agentId', source: 'json', codec: stringCodec },
        { name: 'target', wire: 'target', source: 'json', codec: optionalStringCodec },
      ],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#ModelConfigLaunchResult'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/launchLocalAgentLogin',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'launchLocalAgentLogin',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'agentId', wire: 'agentId', source: 'json', codec: stringCodec }],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#AgentLoginLaunchResult'),
    },
    {
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/installLocalAgent',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'installLocalAgent',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'agentId', wire: 'agentId', source: 'json', codec: stringCodec }],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#AgentInstallResult'),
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
      id: '@sysusicily/dsh-agent-delegate#agentDelegate/compareLocalAgentRuns',
      service: 'agentDelegate',
      namespace: 'agentDelegate',
      method: 'compareLocalAgentRuns',
      invocation: { kind: 'direct' },
      parameters: [
        { name: 'runIds', wire: 'runIds', source: 'json', codec: optionalStringArrayCodec },
        { name: 'sessionId', wire: 'sessionId', source: 'json', codec: optionalStringCodec },
      ],
      cancellation: { parameter: 'signal' },
      result: identity('dsh-agent-delegate#MultiAgentComparisonReport'),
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
  probeLocalAgent?(agentId: LocalAgentId): Promise<LocalAgentProbeStatus>
  testLocalAgent?(agentId: LocalAgentId): Promise<LocalAgentProbeStatus>
  discoverLocalAgentModels?(agentId: LocalAgentId): Promise<DiscoveredModelsResult>
  launchLocalAgentModelConfig?(
    agentId: LocalAgentId,
    target?: 'terminal' | 'config-file',
  ): Promise<ModelConfigLaunchResult>
  launchLocalAgentLogin?(agentId: LocalAgentId): Promise<AgentLoginLaunchResult>
  installLocalAgent?(agentId: LocalAgentId): Promise<AgentInstallResult>
  installLocalAgentBridge(agentId: LocalAgentId): Promise<BridgeInstallResult>
  listLocalAgentRuns(sessionId?: string): Promise<DelegationRunSnapshot[]>
  compareLocalAgentRuns?(runIds?: string[], sessionId?: string): Promise<MultiAgentComparisonReport>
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
