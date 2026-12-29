import { homedir } from 'node:os';
import { join } from 'node:path';
/**
 * Resolve the DSH profile directory from Cordis context or environment variables.
 */
export function resolveProfileDirectory(ctx) {
    if (ctx) {
        try {
            const dir = ctx.profileContext?.dir;
            if (typeof dir === 'string' && dir.length > 0)
                return dir;
        }
        catch {
            // profileContext may be absent outside a profile launch.
        }
    }
    const home = process.env.DSH_HOME;
    if (home && home.length > 0) {
        const profile = process.env.DSH_PROFILE && process.env.DSH_PROFILE.length > 0 ? process.env.DSH_PROFILE : 'default';
        return join(home, 'profiles', profile);
    }
    return join(homedir(), '.dsh', 'profiles', 'default');
}
export function bridgesDirectory(profileDir) {
    return join(profileDir, 'agent-delegate', 'bridges');
}
export function runsLogDirectory(profileDir) {
    return join(profileDir, 'local-agent-runs');
}
export function runLogFilePath(profileDir, runId) {
    return join(runsLogDirectory(profileDir), `${runId}.jsonl`);
}
export function settingsFilePath(profileDir) {
    return join(profileDir, 'agent-delegate', 'settings.json');
}
export function runHistoryFilePath(profileDir) {
    return join(profileDir, 'agent-delegate', 'runs-history.json');
}
//# sourceMappingURL=profile.js.map