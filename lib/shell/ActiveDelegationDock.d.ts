/**
 * Session-scoped composer dock banner (`conversation.input.dock`).
 * Zero height when idle; prominently informs the user:
 *  1) While one or more delegated third-party agents are actively executing in parallel,
 *     with live elapsed time and Stop controls;
 *  2) While typing one or multiple `$agent` / `¥agent` mentions in the draft before sending.
 */
import { type ReactElement } from 'react';
import { type Translator } from './i18n.js';
import type { AgentDelegateApi } from './remote.js';
export interface ActiveDelegationDockProps {
    api: Pick<AgentDelegateApi, 'listLocalAgentRuns' | 'cancelLocalAgentRun'>;
    sessionId?: string;
    session?: {
        readonly sessionId?: string;
        readonly running?: boolean;
        readonly phase?: string;
    };
    input?: {
        readonly draft?: string;
    };
    t?: Translator;
}
export declare function ActiveDelegationDock(props: ActiveDelegationDockProps): ReactElement | null;
//# sourceMappingURL=ActiveDelegationDock.d.ts.map