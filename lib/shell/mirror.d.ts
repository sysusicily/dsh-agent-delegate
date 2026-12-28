import { type DelegationRunResult, type DelegationRunSnapshot, type LocalAgentId, type PermissionMode, type UaepEvent } from '../shared/protocol.js';
import type { AgentDelegateApi } from './remote.js';
export interface RawToolCallLike {
    callId?: string;
    toolName?: string;
    args?: Record<string, unknown>;
    presentationMeta?: unknown;
}
export interface DelegationMirrorRow {
    kind: 'delegation';
    runId: string;
    agent: LocalAgentId;
    prompt: string;
    cwd: string;
    permissionMode: PermissionMode;
    /** Present once `tool/result` has arrived — switches card to deterministic static replay. */
    staticResult?: DelegationRunResult;
}
/**
 * Inspect a conversation tool row and recognize `delegate_local_agent` invocations.
 * Returns `null` for non-delegation tools so other DSH rows stay untouched.
 */
export declare function toDelegationMirrorRow(row: RawToolCallLike): DelegationMirrorRow | null;
export declare function isDelegationResult(value: unknown): value is DelegationRunResult;
/**
 * Incrementally fold UAEP events onto a snapshot, merging `tool.start` and `tool.end`
 * in place by `callId`.
 */
export declare function applyUaepEvents(base: DelegationRunSnapshot, events: readonly UaepEvent[]): DelegationRunSnapshot;
/**
 * Live Hydration hook:
 * - While `row.staticResult` is absent, polls `pollLocalAgentEvents(runId, cursor)` incrementally.
 * - As soon as `row.staticResult` arrives (or `done === true`), stops polling and renders
 *   deterministically from the snapshot / `presentationMeta` for 100% reload fidelity.
 */
export declare function useDelegationRun(api: Pick<AgentDelegateApi, 'pollLocalAgentEvents'> | undefined, row: DelegationMirrorRow, pollIntervalMs?: number): DelegationRunSnapshot;
//# sourceMappingURL=mirror.d.ts.map