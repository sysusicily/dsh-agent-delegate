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
 * Detect an active `@query`, `$query`, `¥query`, or `￥query` trigger at the end of `text`:
 * - `@` requires start-of-string or preceding whitespace (never mid-email like `a@b.com`).
 * - `$`/`¥`/`￥` allows start-of-string, whitespace, punctuation, or CJK (e.g. `写前端，¥codex`),
 *   while rejecting mid-ASCII-word (`foo$claude`, `foo¥claude`), repeated symbols (`$$`), and currency (`$100`, `¥100`).
 */
export declare function detectAtTrigger(text: string): {
    query: string;
    startIndex: number;
} | null;
export declare function DelegateBar(props: DelegateBarProps): ReactElement;
//# sourceMappingURL=DelegateBar.d.ts.map