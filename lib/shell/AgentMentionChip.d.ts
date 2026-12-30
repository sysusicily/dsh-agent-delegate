/**
 * Distinct-color user message bubble highlighter for `$agent` delegation references.
 * Registers a DSH `uiConversation.userText` rule + `conversation.user.text.node` slot renderer
 * so `$workbuddy`, `$claude`, `$gemini`, etc. render as vibrant violet chips distinct from
 * DSH's default blue/slate file & cloud-doc reference highlights.
 */
import type { ReactElement } from 'react';
import { type LocalAgentId, type LocalAgentProbeStatus } from '../shared/protocol.js';
export declare const AGENT_MENTION_USER_TEXT_ID: "agent-delegate";
export interface AgentMentionNodeData {
    readonly agentId: LocalAgentId;
    readonly handle: string;
    readonly displayName: string;
}
export interface AgentMentionUserTextNode {
    readonly id: typeof AGENT_MENTION_USER_TEXT_ID;
    readonly start: number;
    readonly end: number;
    readonly data: AgentMentionNodeData;
}
export interface DraftDelegatedAgentMatch {
    readonly agentId: LocalAgentId;
    readonly handle: string;
    readonly displayName: string;
    readonly triggerChar: string;
    readonly start: number;
    readonly end: number;
}
/**
 * Register probed agents (including user-defined `custom:<id>` agents) so bare `$<id>` / `¥<id>`
 * mentions also resolve for inline violet chips and live draft dock previews.
 */
export declare function registerDynamicAgentMeta(agents: ReadonlyArray<Pick<LocalAgentProbeStatus, 'id' | 'displayName'>>): void;
export declare function resolveMentionedAgentMeta(rawHandle: string): {
    agentId: LocalAgentId;
    displayName: string;
} | undefined;
export declare function getAgentDisplayName(agentId: string): string;
/**
 * Extract ALL valid `$agent` / `¥agent` / `￥agent` targets in order from a draft string.
 */
export declare function findAllDraftDelegatedAgents(text: string): DraftDelegatedAgentMatch[];
/**
 * Extract the first valid `$agent` / `¥agent` / `￥agent` target from a draft string.
 */
export declare function findDraftDelegatedAgent(text: string): {
    agentId: LocalAgentId;
    handle: string;
    displayName: string;
} | undefined;
/**
 * Forward-matching `UserTextRule` compatible with `@deepseek-ai/dsh-client-ui-conversation`.
 * Matches `$<agent>`, `¥<agent>`, and `￥<agent>` tokens (including multiple agents in one message
 * and Chinese punctuation boundaries), while ignoring `$100` / `¥100` currency strings and `foo$claude`.
 */
export declare const agentDelegateUserTextRule: {
    id: "agent-delegate";
    order: number;
    match(text: string, from: number): AgentMentionUserTextNode | undefined;
};
export interface AgentMentionChipProps {
    node: AgentMentionUserTextNode;
    raw: string;
    interactive?: boolean;
    onOpenManage?: () => void;
}
/**
 * Vibrant violet inline chip rendered inside DSH user message bubbles for `$workbuddy`, `$claude`, etc.
 * Deliberately uses a distinct royal-violet palette (#6d28d9 / #f3e8ff / #c4b5fd) so users immediately
 * distinguish third-party agent delegation tags from DSH's default blue/slate file & cloud-doc chips.
 */
export declare function AgentMentionChip({ node, raw, interactive, onOpenManage }: AgentMentionChipProps): ReactElement;
//# sourceMappingURL=AgentMentionChip.d.ts.map