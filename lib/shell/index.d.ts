/**
 * Web / Desktop Shell entry point for `@sysusicily/dsh-agent-delegate`.
 * Mounts `remote.agentDelegate` (compatible with both DSH 0.3 `.` and 0.4+ `:` keys),
 * registers bilingual locales, and mounts `sidebar.panellist`, `main`, and
 * `conversation.composer` slots (gracefully skipped if a host does not declare a slot).
 */
import type { Context } from '@deepseek-ai/cordis';
import { DelegateBar } from './DelegateBar.js';
import { DelegationRunCard } from './DelegationRunCard.js';
import { DiffDrawer } from './DiffDrawer.js';
import { createTranslator, type Translator } from './i18n.js';
import { DelegateIcon } from './Icon.js';
import { LocalAgentsPage } from './LocalAgentsPage.js';
import { applyUaepEvents, toDelegationMirrorRow, useDelegationRun } from './mirror.js';
import { agentDelegateRemote, type AgentDelegateApi } from './remote.js';
import './slots.js';
export declare const PANEL_ID = "dsh-agent-delegate";
export declare const inject: readonly ["slots", "locale", "remote"];
export declare function apply(ctx: Context): Promise<void>;
export { agentDelegateRemote, applyUaepEvents, createTranslator, DelegateBar, DelegateIcon, DelegationRunCard, DiffDrawer, LocalAgentsPage, toDelegationMirrorRow, useDelegationRun, };
export type { AgentDelegateApi, Translator };
//# sourceMappingURL=index.d.ts.map