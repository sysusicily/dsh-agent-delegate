/**
 * Custom DSH `tool.call.toolview` renderer for `delegate_local_agent`.
 * Replaces the generic tool row with an unmistakable, branded third-party delegation card
 * showing which external agent is executing (e.g. "正在委托 WorkBuddy 执行任务…"), live
 * UAEP steps/approvals, elapsed time, Stop control, and Diff Drawer inspection.
 */
import { type ReactElement } from 'react';
import { type Translator } from './i18n.js';
import type { AgentDelegateApi } from './remote.js';
interface PartialArgumentsLike {
    text?(key: string): string | undefined;
}
interface RawToolBlockLike {
    readonly phase?: string;
    readonly kind?: string;
    readonly name?: string;
    readonly args?: PartialArgumentsLike;
    readonly argsRaw?: string;
    readonly call?: {
        readonly name?: string;
        readonly argsRaw?: string;
    } | null;
    readonly content?: ReadonlyArray<{
        readonly type?: string;
        readonly text?: string;
    }>;
    readonly meta?: unknown;
    readonly presentationMeta?: unknown;
    readonly isError?: boolean;
    readonly error?: {
        readonly message?: string;
        readonly reason?: string;
        readonly code?: string;
    };
}
export interface DelegationToolViewProps {
    phase: 'preparing' | 'start' | 'result';
    callId: string;
    toolName: string;
    block: RawToolBlockLike;
    api: AgentDelegateApi;
    onOpenManage?: () => void;
    t?: Translator;
}
export declare function DelegationToolView(props: DelegationToolViewProps): ReactElement;
export {};
//# sourceMappingURL=DelegationToolView.d.ts.map