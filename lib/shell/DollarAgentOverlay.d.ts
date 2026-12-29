import { type ReactElement } from 'react';
import { type LocalAgentProbeStatus } from '../shared/protocol.js';
import { type Translator } from './i18n.js';
import type { AgentDelegateApi } from './remote.js';
export interface DollarAgentOverlayProps {
    api: Pick<AgentDelegateApi, 'probeLocalAgents'>;
    sessionId?: string;
    enabled?: boolean;
    onOpenManage?: () => void;
    onInsertNativeReference?: (agent: LocalAgentProbeStatus, query: string, triggerChar?: string) => boolean;
    t?: Translator;
}
/**
 * Detect an active `$query` / `¥query` / `￥query` trigger at the end of `text` ONLY when
 * the trigger character is at start-of-string or immediately preceded by whitespace, and
 * ignore numeric currency expressions like `$100` or `¥100`.
 */
export declare function detectDollarTrigger(text: string): {
    query: string;
    startIndex: number;
    triggerChar: string;
} | null;
export declare function agentBareHandle(agentId: string): string;
export declare function formatInlineDollarAgentRef(agent: Pick<LocalAgentProbeStatus, 'id'>): string;
export declare function replaceDollarTokenInEditor(editor: HTMLElement, tokenLength: number, replacement: string, query?: string, triggerChar?: string): boolean;
/**
 * Zero-footprint overlay mounted inside DSH's native `conversation.input.overlay` slot.
 * Typing `$` in DeepSeek Harness's native composer opens a crisp popover listing
 * configured/ready third-party local agents; selecting one inserts a native `$agent`
 * reference so DSH explicitly delegates that turn to the chosen agent.
 */
export declare function DollarAgentOverlay(props: DollarAgentOverlayProps): ReactElement | null;
//# sourceMappingURL=DollarAgentOverlay.d.ts.map