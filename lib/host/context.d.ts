import { type ExplicitDelegationMetadata, type LocalAgentId } from '../shared/protocol.js';
export declare const DELEGATION_CONTEXT_KIND = "dsh-agent-delegate-routing";
export declare const DELEGATION_CONTEXT_MARKER = "<!-- dsh-agent-delegate:explicit-route -->";
interface ContextMessage {
    id: string;
    role: 'user';
    content: {
        type: 'text';
        text: string;
    }[];
    source: {
        kind: string;
        form: 'snapshot';
        sections: {
            name: string;
            text: string;
        }[];
    };
}
interface PreStepMessageLike {
    role?: unknown;
    content?: unknown;
    metadata?: unknown;
    source?: {
        kind?: unknown;
    };
}
export interface PreStepPayload {
    agent?: {
        session?: {
            id?: string;
        };
    };
    messages?: readonly PreStepMessageLike[];
    step?: number;
    turn?: number;
    signal?: {
        aborted?: boolean;
    };
}
export interface StepDecision {
    kind?: 'reject' | 'enter' | string;
    messages: ContextMessage[];
}
export type StepListener = (payload: PreStepPayload, next: () => Promise<StepDecision>) => Promise<StepDecision>;
export interface DelegationAssignment {
    agent: LocalAgentId;
    handle: string;
    task: string;
}
export interface DelegationPlan {
    mode: 'single' | 'split' | 'shared';
    sharedContext?: string;
    assignments: DelegationAssignment[];
}
/**
 * Parse explicit `$mention` / `¥mention` / `￥mention` / `@mention` targets from user text.
 * Deduplicates repeated agents while preserving first-appearance order.
 */
export declare function extractExplicitMentions(text: string, knownAgentIds: ReadonlySet<string>): LocalAgentId[];
/**
 * Parse ordered multi-agent delegation assignments from user text and distinguish:
 * - `single`: one agent mention
 * - `shared`: multiple conjunction-linked mentions sharing one task (side-by-side comparison)
 * - `split`: multiple mentions carrying distinct per-agent tasks (parallel division of labor),
 *   including assigning different tasks to different agents OR multiple tasks to the same agent.
 */
export declare function extractDelegationAssignments(text: string, knownAgentIds: ReadonlySet<string>): DelegationPlan | undefined;
export interface ExplicitRouteResolution {
    targets: LocalAgentId[];
    source: 'mention' | 'locked' | 'none';
    plan?: DelegationPlan;
    cwd?: string;
    permissionMode?: ExplicitDelegationMetadata['permissionMode'];
    resumeSession?: boolean;
    model?: string;
}
/**
 * Resolve explicit delegation targets for the current turn.
 * Priority:
 *  1. Explicit `$mention` / `¥mention` / `@mention` in latest user message (overrides locked capsule for this turn only; supports multiple mentions & split tasks).
 *  2. Locked capsule metadata from Composer (session-scoped or message-scoped).
 *  3. Otherwise returns `{ targets: [], source: 'none' }` — NEVER delegates implicitly.
 */
export declare function resolveExplicitRoute(latestText: string, knownAgentIds: ReadonlySet<string>, turnMeta?: ExplicitDelegationMetadata, sessionMeta?: ExplicitDelegationMetadata): ExplicitRouteResolution;
export interface InstallDelegationContextOptions {
    getKnownAgentIds: () => ReadonlySet<string>;
    getSessionMeta: (sessionId: string) => ExplicitDelegationMetadata | undefined;
}
/**
 * Install the explicit-only `agent/pre-step` routing hook.
 * When the user has NOT explicitly specified any local agent, this listener
 * returns `next()` untouched so the turn runs purely on DSH's native flow.
 */
export declare function installDelegationContext(ctx: object, options: InstallDelegationContextOptions): (() => void) | undefined;
export {};
//# sourceMappingURL=context.d.ts.map