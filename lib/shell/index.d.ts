/**
 * Web / Desktop Shell entry point for `@sysusicily/dsh-agent-delegate`.
 * Mounts `remote.agentDelegate` (compatible with both DSH 0.3 `.` and 0.4+ `:` keys),
 * registers bilingual locales, registers the native `agent-delegate` reference codec
 * for `$` agent chips, and mounts `sidebar.panellist`, `main`, `conversation.composer`,
 * and `conversation.input.overlay` slots.
 */
import type { Context } from '@deepseek-ai/cordis';
import { buildMultiAgentComparison, groupComparableRuns, type MultiAgentComparisonReport } from '../shared/compare.js';
import { BUILTIN_CUSTOM_AGENT_PRESETS, toCustomAgentConfig, type CustomAgentPreset } from '../shared/presets.js';
import { type LocalAgentProbeStatus } from '../shared/protocol.js';
import { ActiveDelegationDock } from './ActiveDelegationDock.js';
import { AGENT_MENTION_USER_TEXT_ID, AgentMentionChip, agentDelegateUserTextRule, findAllDraftDelegatedAgents, findDraftDelegatedAgent, getAgentDisplayName, registerDynamicAgentMeta, resolveMentionedAgentMeta, type DraftDelegatedAgentMatch } from './AgentMentionChip.js';
import { DelegateBar } from './DelegateBar.js';
import { DelegationRunCard } from './DelegationRunCard.js';
import { DelegationToolView } from './DelegationToolView.js';
import { DiffDrawer } from './DiffDrawer.js';
import { agentBareHandle, detectDollarTrigger, DollarAgentOverlay, formatInlineDollarAgentRef, readTextBeforeCaret, replaceDollarTokenInEditor } from './DollarAgentOverlay.js';
import { createTranslator, type Translator } from './i18n.js';
import { DelegateIcon } from './Icon.js';
import { buildAgentInstallTaskPrompt, buildAgentLoginTaskPrompt, buildAgentModelConfigPrompt } from './install-prompts.js';
import { LocalAgentsPage, clearLocalAgentsViewCache, type ChatTaskLaunchResult } from './LocalAgentsPage.js';
import { ModelConfigModal } from './ModelConfigModal.js';
import { applyUaepEvents, toDelegationMirrorRow, useDelegationRun } from './mirror.js';
import { MultiAgentCompareView } from './MultiAgentCompareView.js';
import { agentDelegateRemote, type AgentDelegateApi } from './remote.js';
import './slots.js';
export declare const PANEL_ID = "dsh-agent-delegate";
export declare const AGENT_DELEGATE_REFERENCE_SOURCE = "agent-delegate";
export declare const inject: readonly ["slots", "locale", "remote"];
export interface DraftChipSpan {
    readonly offset: number;
    readonly length: number;
}
/**
 * Locate the active `$<query>` / `¥<query>` / `￥<query>` token in `InputState.draft`
 * (skipping any trigger symbol inside existing reference/command/quote chips) and return
 * its detect-coordinate `[start, end)` span.
 */
export declare function findDollarTokenSpanInDraft(draft: string, query: string, chips: readonly DraftChipSpan[], caretDetectOffset?: number, triggerChar?: string): {
    start: number;
    end: number;
} | null;
/**
 * Insert a selected local agent as a native DSH `ReferenceChip`, atomically replacing
 * the `$<query>` / `¥<query>` / `￥<query>` trigger span inside the session's Lexical draft editor.
 * Serializes as `$<handle>` on send so Host `agent/pre-step` explicitly delegates the turn.
 */
export declare function insertNativeAgentReference(ctx: Context, sessionId: string | undefined, agent: Pick<LocalAgentProbeStatus, 'id' | 'displayName'>, query: string, triggerChar?: string): boolean;
/**
 * Open (or switch back to) a DSH Agent chat session with a prefilled prompt,
 * optionally submitting it automatically so the DSH Agent immediately executes the task.
 */
export declare function launchAgentChatTask(ctx: Context, prompt: string, options?: {
    autoSubmit?: boolean;
}): Promise<ChatTaskLaunchResult>;
export declare function apply(ctx: Context): Promise<void>;
export { ActiveDelegationDock, AGENT_MENTION_USER_TEXT_ID, agentBareHandle, agentDelegateRemote, agentDelegateUserTextRule, AgentMentionChip, applyUaepEvents, buildAgentInstallTaskPrompt, buildAgentLoginTaskPrompt, buildAgentModelConfigPrompt, buildMultiAgentComparison, BUILTIN_CUSTOM_AGENT_PRESETS, clearLocalAgentsViewCache, createTranslator, DelegateBar, DelegateIcon, DelegationRunCard, DelegationToolView, detectDollarTrigger, DiffDrawer, DollarAgentOverlay, findAllDraftDelegatedAgents, findDraftDelegatedAgent, formatInlineDollarAgentRef, getAgentDisplayName, groupComparableRuns, LocalAgentsPage, ModelConfigModal, MultiAgentCompareView, readTextBeforeCaret, registerDynamicAgentMeta, replaceDollarTokenInEditor, resolveMentionedAgentMeta, toCustomAgentConfig, toDelegationMirrorRow, useDelegationRun, };
export type { AgentDelegateApi, ChatTaskLaunchResult, CustomAgentPreset, DraftDelegatedAgentMatch, MultiAgentComparisonReport, Translator, };
//# sourceMappingURL=index.d.ts.map