import { type ReactElement } from 'react';
import type { DelegationRunSnapshot } from '../shared/protocol.js';
import { type Translator } from './i18n.js';
export interface DiffDrawerProps {
    snapshot: DelegationRunSnapshot;
    initialFile?: string;
    /** Optional starting tab; defaults to 'logs' when hideDiff is true or there are no diffs. */
    initialTab?: 'diff' | 'logs';
    /** Hide the Diff tab & file tree completely (used by Run History log viewer). */
    hideDiff?: boolean;
    readRawLog?: (runId: string) => Promise<string>;
    onMergeWorktree?: (runId: string) => Promise<{
        ok: boolean;
        error?: string;
    }>;
    onClose: () => void;
    t?: Translator;
}
export interface ReadableLogEntry {
    id: string;
    kind: 'milestone' | 'thinking' | 'tool' | 'output' | 'stderr' | 'info';
    time?: string;
    title: string;
    body?: string;
    ok?: boolean;
    durationMs?: number;
}
/**
 * Parse raw JSONL persistence logs into clean, human-readable timeline entries:
 * - Coalesces streaming `thinking` and `message.delta` chunks into readable paragraphs
 * - Pairs `tool.start` / `tool.end` events
 * - Filters repetitive raw protocol JSON frames (still available in the Raw JSONL toggle)
 */
export declare function parseReadableLogEntries(rawLog: string): ReadableLogEntry[];
export interface FormattedJsonlRecord {
    index: number;
    tag: string;
    time?: string;
    pretty: string;
    isJson: boolean;
}
/**
 * Parse each JSONL line into an indented, human-readable JSON object.
 * Also unwraps JSON strings nested inside `{ stream, ts, line }` so there are
 * no ugly escaped `\"` payloads when inspecting raw protocol logs.
 */
export declare function formatJsonlRecords(rawLog: string): FormattedJsonlRecord[];
export declare function DiffDrawer(props: DiffDrawerProps): ReactElement;
//# sourceMappingURL=DiffDrawer.d.ts.map