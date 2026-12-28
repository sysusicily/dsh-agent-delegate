import { type ReactElement } from 'react';
import type { DelegationRunSnapshot } from '../shared/protocol.js';
import { type Translator } from './i18n.js';
export interface DiffDrawerProps {
    snapshot: DelegationRunSnapshot;
    initialFile?: string;
    readRawLog?: (runId: string) => Promise<string>;
    onMergeWorktree?: (runId: string) => Promise<{
        ok: boolean;
        error?: string;
    }>;
    onClose: () => void;
    t?: Translator;
}
export declare function DiffDrawer(props: DiffDrawerProps): ReactElement;
//# sourceMappingURL=DiffDrawer.d.ts.map