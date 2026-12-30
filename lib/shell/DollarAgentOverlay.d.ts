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
 * Detect an active `$query` / `¥query` / `￥query` trigger at the end of `text`.
 * Allows triggering at start-of-string, after whitespace, punctuation, CJK characters,
 * or opaque chip placeholders (`\uFFFC`) so users can invoke `$` / `¥` multiple times
 * in one prompt (e.g. `$claude 写前端，¥codex 写后端`).
 * Rejects mid-ASCII-identifier usage (`foo$claude`, `foo¥claude`), repeated symbols
 * (`$$`, `¥¥`), and numeric currency expressions (`$100`, `¥100`, `￥99`).
 */
export declare function detectDollarTrigger(text: string): {
    query: string;
    startIndex: number;
    triggerChar: string;
} | null;
export declare function agentBareHandle(agentId: string): string;
export declare function formatInlineDollarAgentRef(agent: Pick<LocalAgentProbeStatus, 'id'>): string;
/**
 * Serialize editable DOM text before the caret using Lexical-compatible boundaries:
 * - Non-editable reference/command/quote chips collapse to `\uFFFC` (never leaking inner `$Agent` text)
 * - `<br>` and block-element transitions emit `\n` (so `$`/`¥` on a new line after English words still triggers)
 */
export declare function readTextBeforeCaret(editor: HTMLElement): string;
export declare function replaceDollarTokenInEditor(editor: HTMLElement, tokenLength: number, replacement: string, query?: string, triggerChar?: string): boolean;
/**
 * Zero-footprint overlay mounted inside DSH's native `conversation.input.overlay` slot.
 * Typing `$` in DeepSeek Harness's native composer opens a crisp popover listing
 * configured/ready third-party local agents; selecting one inserts a native `$agent`
 * reference so DSH explicitly delegates that turn to the chosen agent.
 */
export declare function DollarAgentOverlay(props: DollarAgentOverlayProps): ReactElement | null;
//# sourceMappingURL=DollarAgentOverlay.d.ts.map