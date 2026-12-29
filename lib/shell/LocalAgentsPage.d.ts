import { type ReactElement } from 'react';
import { type LocalAgentId } from '../shared/protocol.js';
import { type Translator } from './i18n.js';
import type { AgentDelegateApi } from './remote.js';
export declare function clearLocalAgentsViewCache(): void;
export interface ChatTaskLaunchResult {
    ok: boolean;
    mode: 'submitted' | 'prefilled' | 'clipboard';
    message: string;
}
export interface LocalAgentsPageProps {
    api: AgentDelegateApi;
    onUseInChat?: (agentId: LocalAgentId) => void;
    onStartChatTask?: (prompt: string, options?: {
        autoSubmit?: boolean;
    }) => Promise<ChatTaskLaunchResult> | ChatTaskLaunchResult | void;
    t?: Translator;
}
export declare function LocalAgentsPage(props: LocalAgentsPageProps): ReactElement;
//# sourceMappingURL=LocalAgentsPage.d.ts.map