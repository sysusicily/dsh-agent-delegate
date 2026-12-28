import type { FileDiffEntry } from '../shared/protocol.js';
export interface WorkspaceBaseline {
    isGitRepo: boolean;
    cwd: string;
    baseCommit?: string;
    /** Map of relative path -> porcelain status + content hash/mtime before run. */
    gitStatusMap: Map<string, {
        status: string;
        mtimeMs: number;
        size: number;
    }>;
    /** For non-Git workspaces: relative path -> mtimeMs before run. */
    nonGitMtimeMap: Map<string, number>;
    capturedAtMs: number;
}
/**
 * Snapshot workspace state prior to launching a local agent run.
 */
export declare function captureWorkspaceBaseline(cwd: string): Promise<WorkspaceBaseline>;
/**
 * Capture incremental workspace diffs attributable to the local agent run.
 * In Git repositories, compares against the pre-run baseline so unrelated dirty
 * files are excluded. Outside Git repos, merges adapter `file.diff` events with
 * a lightweight mtime scan.
 */
export declare function captureWorkspaceDiffs(baseline: WorkspaceBaseline, eventDiffs: readonly FileDiffEntry[]): Promise<FileDiffEntry[]>;
//# sourceMappingURL=diff-capture.d.ts.map