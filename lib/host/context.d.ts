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
export interface PreStepPayload {
    agent?: {
        session?: {
            id?: string;
        };
    };
    messages?: readonly {
        role?: unknown;
        content?: unknown;
        metadata?: unknown;
    }[];
    step?: number;
    signal?: {
        aborted?: boolean;
    };
}
export interface StepDecision {
    kind?: 'reject';
    messages: ContextMessage[];
}
export type StepListener = (payload: PreStepPayload, next: () => Promise<StepDecision>) => Promise<StepDecision>;
/**
 * Parse explicit `@mention` targets from user text.
 * Matches `@token` ONLY at start-of-string or immediately after whitespace so
 * email addresses like `user@example.com` are NEVER matched.
 * Supports ASCII and Unicode (Chinese) aliases such as `@千问` and `@豆包`.
 */
export declare function extractExplicitMentions(text: string, knownAgentIds: ReadonlySet<string>): LocalAgentId[];
export interface ExplicitRouteResolution {
    targets: LocalAgentId[];
    source: 'mention' | 'locked' | 'none';
    cwd?: string;
    permissionMode?: ExplicitDelegationMetadata['permissionMode'];
    resumeSession?: boolean;
}
/**
 * Resolve explicit delegation targets for the current turn.
 * Priority:
 *  1. Explicit `@mention` in latest user message (overrides locked capsule for this turn only; supports multiple mentions).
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