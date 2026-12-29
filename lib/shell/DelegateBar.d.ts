import { type ReactElement } from 'react';
import { type LocalAgentId, type LocalAgentProbeStatus, type PermissionMode } from '../shared/protocol.js';
import { type Translator } from './i18n.js';
export interface DelegateBarSubmitPayload {
    text: string;
    explicitMentions: LocalAgentId[];
    lockedAgent: LocalAgentId | null;
    cwd: string;
    permissionMode: PermissionMode;
    resumeSession: boolean;
    model?: string;
}
export interface DelegateBarProps {
    agents: LocalAgentProbeStatus[];
    lockedAgent: LocalAgentId | null;
    onLockAgent: (agentId: LocalAgentId | null) => void;
    onOpenManage: (highlightAgentId?: LocalAgentId) => void;
    cwd: string;
    recentCwds?: string[];
    onChangeCwd: (cwd: string) => void;
    permissionMode: PermissionMode;
    onChangePermissionMode: (mode: PermissionMode) => void;
    resumeSession: boolean;
    onChangeResumeSession: (resume: boolean) => void;
    resumeSessionId?: string;
    model?: string;
    onChangeModel?: (model: string | undefined) => void;
    onSubmit?: (payload: DelegateBarSubmitPayload) => void;
    visibleLimit?: number;
    t?: Translator;
}
export declare function isForbiddenCwdUi(path: string): boolean;
/**
 * Detect an active `@query` or `$query` trigger at the end of `text` ONLY when `@`/`$` is at
 * start-of-string or immediately preceded by whitespace (never mid-email like `a@b.com` or `$100`).
 */
export declare function detectAtTrigger(text: string): {
    query: string;
    startIndex: number;
} | null;
export declare function DelegateBar(props: DelegateBarProps): ReactElement;
//# sourceMappingURL=DelegateBar.d.ts.map