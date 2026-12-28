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
}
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
//# sourceMappingURL=workbuddy.d.ts.map