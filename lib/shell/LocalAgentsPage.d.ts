import { type ReactElement } from 'react';
import { type LocalAgentId } from '../shared/protocol.js';
import { type Translator } from './i18n.js';
import type { AgentDelegateApi } from './remote.js';
export interface LocalAgentsPageProps {
    api: AgentDelegateApi;
    onUseInChat?: (agentId: LocalAgentId) => void;
    t?: Translator;
}
export declare function LocalAgentsPage(props: LocalAgentsPageProps): ReactElement;
//# sourceMappingURL=LocalAgentsPage.d.ts.map