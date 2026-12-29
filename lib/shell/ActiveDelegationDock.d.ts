/**
 * Session-scoped composer dock banner (`conversation.input.dock`).
 * Zero height when idle; prominently informs the user:
 *  1) While a delegated third-party agent is actively executing (`正在委托 WorkBuddy 执行中…`),
 *     with live elapsed time and a Stop button;
 *  2) While typing a `$agent` mention in the draft before sending (`本轮将委托给 WorkBuddy 执行`).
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