import { type ReactElement } from 'react';
import { type ApprovalDecision, type DelegationRunSnapshot, type LocalAgentId } from '../shared/protocol.js';
import { type Translator } from './i18n.js';
export interface DelegationRunCardProps {
    snapshot: DelegationRunSnapshot;
    /** Optional adapter capability flag for resume (defaults to true). */
    supportsResume?: boolean;
    /** Fallback ready agent offered when status === 'failed' and errorCode === 'AUTH_REQUIRED'. */
    fallbackAgent?: {
        id: LocalAgentId;
        displayName: string;
    };
    onStop?: (runId: string) => void;
    onExtendTimeout?: (runId: string) => void;
    onResolveApproval?: (runId: string, approvalId: string, decision: ApprovalDecision) => void;
    onFollowUp?: (agentId: LocalAgentId, localSessionId?: string) => void;
    onOpenDiff?: (snapshot: DelegationRunSnapshot, focusFile?: string) => void;
    onOpenLoginGuide?: (agentId: LocalAgentId) => void;
    onFallbackExecute?: (agentId: LocalAgentId, prompt: string) => void;
    onCopySummary?: (summary: string) => void;
    t?: Translator;
}
export declare function DelegationRunCard(props: DelegationRunCardProps): ReactElement;
//# sourceMappingURL=DelegationRunCard.d.ts.map