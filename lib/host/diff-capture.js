import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
const IGNORED_SCAN_DIRS = new Set(['node_modules', '.git', '.dsh-worktrees', 'dist', 'lib', '.next', '.cache']);
async function gitExec(cwd, args, timeoutMs = 8000) {
    try {
        const { stdout } = await execFileAsync('git', args, {
            cwd,
            timeout: timeoutMs,
            maxBuffer: 10 * 1024 * 1024,
            encoding: 'utf8',
        });
        return stdout;
    }
    catch {
        return undefined;
    }
}
function scanMtimes(root, current = root, depth = 0, out = new Map()) {
    if (depth > 4 || out.size > 4000)
        return out;
    let entries;
    try {
        entries = readdirSync(current, { withFileTypes: true });
    }
    catch {
        return out;
    }
    for (const entry of entries) {
        if (IGNORED_SCAN_DIRS.has(entry.name))
            continue;
        const full = join(current, entry.name);
        if (entry.isDirectory()) {
            scanMtimes(root, full, depth + 1, out);
        }
        else if (entry.isFile()) {
            try {
                const st = statSync(full);
                out.set(relative(root, full), st.mtimeMs);
            }
            catch {
                // Ignore vanished files
            }
        }
    }
    return out;
}
function parsePorcelain(output, cwd) {
    const map = new Map();
    for (const rawLine of output.split(/\r?\n/)) {
        if (rawLine.length < 4)
            continue;
        const status = rawLine.slice(0, 2);
        let filePath = rawLine.slice(3).trim();
        if (filePath.includes(' -> ')) {
            filePath = filePath.split(' -> ').pop().trim();
        }
        if (filePath.startsWith('"') && filePath.endsWith('"')) {
            filePath = filePath.slice(1, -1);
        }
        const full = join(cwd, filePath);
        let mtimeMs = 0;
        let size = 0;
        try {
            const st = statSync(full);
            mtimeMs = st.mtimeMs;
            size = st.size;
        }
        catch {
            // Deleted file
        }
        map.set(filePath, { status, mtimeMs, size });
    }
    return map;
}
function countPatchStats(patch) {
    let additions = 0;
    let deletions = 0;
    for (const line of patch.split(/\r?\n/)) {
        if (line.startsWith('+++') || line.startsWith('---'))
            continue;
        if (line.startsWith('+'))
            additions++;
        else if (line.startsWith('-'))
            deletions++;
    }
    return { additions, deletions };
}
function synthesizeNewFilePatch(relPath, fullPath) {
    try {
        const content = readFileSync(fullPath, 'utf8');
        const lines = content.split(/\r?\n/);
        const body = lines.map(l => `+${l}`).join('\n');
        const patch = `--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${lines.length} @@\n${body}`;
        return {
            path: relPath,
            additions: lines.length,
            deletions: 0,
            patch,
            status: 'added',
        };
    }
    catch {
        return undefined;
    }
}
/**
 * Snapshot workspace state prior to launching a local agent run.
 */
export async function captureWorkspaceBaseline(cwd) {
    const inside = await gitExec(cwd, ['rev-parse', '--is-inside-work-tree']);
    const isGitRepo = inside?.trim() === 'true';
    if (isGitRepo) {
        const [headOut, porcelainOut] = await Promise.all([
            gitExec(cwd, ['rev-parse', '--short', 'HEAD']),
            gitExec(cwd, ['status', '--porcelain']),
        ]);
        return {
            isGitRepo: true,
            cwd,
            baseCommit: headOut?.trim() || undefined,
            gitStatusMap: parsePorcelain(porcelainOut ?? '', cwd),
            nonGitMtimeMap: new Map(),
            capturedAtMs: Date.now(),
        };
    }
    return {
        isGitRepo: false,
        cwd,
        gitStatusMap: new Map(),
        nonGitMtimeMap: scanMtimes(cwd),
        capturedAtMs: Date.now(),
    };
}
/**
 * Capture incremental workspace diffs attributable to the local agent run.
 * In Git repositories, compares against the pre-run baseline so unrelated dirty
 * files are excluded. Outside Git repos, merges adapter `file.diff` events with
 * a lightweight mtime scan.
 */
export async function captureWorkspaceDiffs(baseline, eventDiffs) {
    const { cwd } = baseline;
    if (!baseline.isGitRepo) {
        const byPath = new Map();
        for (const d of eventDiffs) {
            byPath.set(d.path, d);
        }
        const afterMtimes = scanMtimes(cwd);
        for (const [relPath, mtimeMs] of afterMtimes.entries()) {
            const prevMtime = baseline.nonGitMtimeMap.get(relPath);
            if (prevMtime === undefined || mtimeMs > prevMtime) {
                if (!byPath.has(relPath)) {
                    const full = join(cwd, relPath);
                    const synthesized = synthesizeNewFilePatch(relPath, full);
                    if (synthesized) {
                        byPath.set(relPath, {
                            ...synthesized,
                            status: prevMtime === undefined ? 'added' : 'modified',
                        });
                    }
                }
            }
        }
        return [...byPath.values()];
    }
    const afterPorcelainOut = await gitExec(cwd, ['status', '--porcelain']);
    const afterMap = parsePorcelain(afterPorcelainOut ?? '', cwd);
    const touchedPaths = [];
    for (const [relPath, info] of afterMap.entries()) {
        const before = baseline.gitStatusMap.get(relPath);
        if (!before
            || before.status !== info.status
            || before.mtimeMs !== info.mtimeMs
            || before.size !== info.size) {
            touchedPaths.push({ path: relPath, status: info.status });
        }
    }
    const results = [];
    const seen = new Set();
    for (const { path: relPath, status } of touchedPaths) {
        seen.add(relPath);
        const fullPath = join(cwd, relPath);
        if (status === '??') {
            const added = synthesizeNewFilePatch(relPath, fullPath);
            if (added)
                results.push(added);
            continue;
        }
        const diffOut = (await gitExec(cwd, ['diff', 'HEAD', '--', relPath]))
            ?? (await gitExec(cwd, ['diff', '--', relPath]))
            ?? '';
        if (diffOut.trim().length > 0) {
            const { additions, deletions } = countPatchStats(diffOut);
            results.push({
                path: relPath,
                additions,
                deletions,
                patch: diffOut,
                status: status.includes('D') ? 'deleted' : status.includes('A') ? 'added' : 'modified',
            });
        }
        else if (existsSync(fullPath)) {
            const fallback = synthesizeNewFilePatch(relPath, fullPath);
            if (fallback)
                results.push({ ...fallback, status: 'modified' });
        }
    }
    // Merge any adapter-emitted diffs that git did not observe (e.g. ignored paths)
    for (const d of eventDiffs) {
        if (!seen.has(d.path)) {
            results.push(d);
        }
    }
    return results;
}
//# sourceMappingURL=diff-capture.js.map