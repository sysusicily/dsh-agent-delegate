import type { AgentCapabilities, LocalAgentProbeStatus, PermissionMode } from '../../shared/protocol.js';
import { type AdapterRunInput, type AdapterRunOutcome, type LocalAgentAdapter } from './base.js';
export interface WorkBuddyAdapterOptions {
    /** Override executable path or script path (useful for deterministic testing). */
    binary?: string;
    /** Force headless stream-json mode instead of native `--acp` mode. */
    preferNative?: boolean;
    /** Override Desktop bundled CLI search paths. */
    desktopBundlePaths?: readonly string[];
}
export interface WorkBuddyLaunchSpec {
    command: string;
    baseArgs: string[];
    displayPath: string;
    source: 'cli' | 'desktop-bundle';
    cliName?: string;
    configDirName: '.workbuddy' | '.codebuddy';
    desktopAppPath?: string;
}
export declare function defaultWorkBuddyDesktopBundleCandidates(): string[];
export declare function resolveDefaultWorkBuddyLaunchSpec(options?: {
    binary?: string;
    desktopBundlePaths?: readonly string[];
    signal?: AbortSignal;
    which?: (cmd: string, signal?: AbortSignal) => Promise<string | undefined>;
    pathExists?: (p: string) => boolean;
}): Promise<WorkBuddyLaunchSpec | undefined>;
export declare function buildWorkBuddyAcpArgs(input: {
    permissionMode: PermissionMode;
    model?: string;
}): string[];
export declare function buildWorkBuddyStreamJsonArgs(input: {
    prompt: string;
    permissionMode: PermissionMode;
    resumeSessionId?: string;
    model?: string;
}): string[];
/**
 * First-class WorkBuddy (and CodeBuddy Code) adapter.
 *
 * Key capabilities:
 * - Zero-config discovery: automatically locates global CLI (`workbuddy` / `codebuddy` / `cbc` /
 *   `codebuddy-code`) OR the bundled WorkBuddy Desktop runtime (`codebuddy-lite-wb.mjs`),
 *   even when no CLI is on `PATH`.
 * - Tier 1 (Native built-in ACP): drives WorkBuddy directly via `--acp --acp-transport stdio`
 *   with zero external bridge installation, supporting real-time steps, session resume, and
 *   bidirectional inline permission approvals.
 * - Tier 2 (Native headless `stream-json`): seamless fallback via `-p --output-format stream-json --verbose`.
 */
export declare class WorkBuddyAdapter implements LocalAgentAdapter {
    readonly id: "workbuddy";
    readonly displayName = "WorkBuddy";
    readonly capabilities: AgentCapabilities;
    private readonly binary?;
    private readonly preferNative;
    private readonly desktopBundlePaths;
    constructor(options?: WorkBuddyAdapterOptions);
    resolveLaunchSpec(signal?: AbortSignal): Promise<WorkBuddyLaunchSpec | undefined>;
    probe(signal: AbortSignal): Promise<LocalAgentProbeStatus>;
    run(input: AdapterRunInput): Promise<AdapterRunOutcome>;
    private runStreamJson;
}
export declare const WORKBUDDY_STANDALONE_CLI_AUTH_FILENAME = "dsh-cli.info";
export declare function isWorkBuddyAuthError(text?: string): boolean;
/**
 * Dedicated standalone CLI auth session file path for WorkBuddy Desktop bundled runtime.
 *
 * WorkBuddy Desktop (Electron) encrypts its own `auth/workbuddy-desktop.info` using
 * managed at-rest encryption keys that are NOT available to external standalone CLI
 * processes (`AtRestEncryption unavailable ... category=missing-key role=cbc`).
 * Using a dedicated `dsh-cli.info` file keeps Desktop's encrypted login untouched while
 * letting standalone `/login` sessions persist and be read cleanly by CLI / ACP runs.
 */
export declare function getWorkBuddyStandaloneAuthFilePath(spec: WorkBuddyLaunchSpec, homeDir?: string): string;
/**
 * Resolve an existing standalone-readable WorkBuddy / CodeBuddy auth session file
 * (presence-only: NEVER reads or returns file contents).
 *
 * Explicitly ignores Electron-encrypted `workbuddy-desktop.info` / `codebuddy-desktop.info`
 * because external CLI processes cannot decrypt Desktop's at-rest encrypted session.
 */
export declare function resolveWorkBuddyAuthFilePath(spec: WorkBuddyLaunchSpec, env?: NodeJS.ProcessEnv, options?: {
    homeDir?: string;
    pathExists?: (p: string) => boolean;
}): string | undefined;
/**
 * Align the subprocess environment with the resolved WorkBuddy Desktop runtime so that
 * `codebuddy-lite-wb.mjs` uses `~/.workbuddy` for config and the dedicated standalone
 * `dsh-cli.info` auth path (matching `probe()` and `launchLocalAgentLogin('workbuddy')`),
 * avoiding Electron-encrypted `workbuddy-desktop.info` (`missing-key`) and `~/.codebuddy`.
 */
export declare function buildWorkBuddySubprocessEnv(spec: WorkBuddyLaunchSpec, baseEnv: Record<string, string>, options?: {
    homeDir?: string;
}): Record<string, string>;
/**
 * Presence-only local login detection aligned to what standalone CLI execution can
 * actually authenticate with.
 * - Accepts explicit API key / auth token env vars (`WORKBUDDY_API_KEY`, `CODEBUDDY_API_KEY`, `CODEBUDDY_AUTH_TOKEN`).
 * - Accepts an explicit existing `CODEBUDDY_AUTH_FILE_PATH`.
 * - Accepts standalone CLI auth files (`dsh-cli.info`, `auth.json`, or non-desktop CLI `.info`).
 * - Does NOT treat non-auth files (`user-state.json`, `settings.json`, bare `keyblob`) or
 *   Electron-encrypted `workbuddy-desktop.info` as CLI-authenticated.
 * Never reads or returns credential contents.
 */
export declare function checkWorkBuddyAuthPresence(spec: WorkBuddyLaunchSpec, env?: NodeJS.ProcessEnv, options?: {
    homeDir?: string;
    pathExists?: (p: string) => boolean;
}): boolean;
//# sourceMappingURL=workbuddy.d.ts.map