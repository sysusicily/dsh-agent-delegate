import { type ReactElement } from 'react';
import { type MultiAgentComparisonReport } from '../shared/compare.js';
import { type DelegationRunSnapshot } from '../shared/protocol.js';
import { type Translator } from './i18n.js';
export interface MultiAgentCompareViewProps {
    runs: DelegationRunSnapshot[];
    /** Optional precomputed report (defaults to computing deterministically from `runs`). */
    report?: MultiAgentComparisonReport;
    onOpenDiff?: (snapshot: DelegationRunSnapshot, focusFile?: string) => void;
    onAdoptRun?: (snapshot: DelegationRunSnapshot) => void;
    onMergeWorktree?: (runId: string) => void;
    onCopySynthesis?: (markdown: string) => void;
    onClose?: () => void;
    t?: Translator;
}
/**
 * Multi-agent side-by-side comparison & automatic consensus synthesis view.
 * Computes shared agreements, unique divergences, overlapping file edit conflicts,
 * a recommended run, and a copyable Markdown synthesis report.
 */
export declare function MultiAgentCompareView(props: MultiAgentCompareViewProps): ReactElement;
//# sourceMappingURL=MultiAgentCompareView.d.ts.map