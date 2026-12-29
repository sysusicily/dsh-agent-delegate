/**
 * Curated candidate model suggestions and native CLI model configuration metadata
 * for all 10 built-in local AI agents.
 */
import type { LocalAgentId } from './protocol.js';
export interface NativeModelConfigInfo {
    /** Human-readable native config file path (e.g. `~/.claude/settings.json`). */
    configPath: string;
    /** Interactive CLI command & slash command for switching models natively. */
    interactiveHint: string;
    /** Optional CLI command to launch in terminal for interactive model setup. */
    terminalCommand?: string;
    /** Optional macOS app bundle path for desktop-configured agents. */
    macosAppPath?: string;
    /** Short Chinese summary of how this CLI natively configures its default model. */
    summaryZh: string;
    /** Short English summary of how this CLI natively configures its default model. */
    summaryEn: string;
}
export interface DiscoveredModelsResult {
    agentId: LocalAgentId;
    /** Native default model currently detected from local CLI config/env (read-only, never reads secrets). */
    nativeDefaultModel?: string;
    /** Live model IDs discovered from CLI (`opencode models`, `cursor-agent models`, `workbuddy --help`, etc.). */
    models: string[];
    source: 'cli-live' | 'config-file' | 'builtin';
    nativeConfig: NativeModelConfigInfo;
}
export interface ModelConfigLaunchResult {
    agentId: LocalAgentId;
    ok: boolean;
    target: 'terminal' | 'app' | 'config-file' | 'agent-chat';
    message: string;
    fallbackToAgent?: boolean;
}
export interface AgentLoginLaunchResult {
    agentId: LocalAgentId;
    ok: boolean;
    target: 'terminal' | 'app' | 'agent-chat';
    command?: string;
    message: string;
    fallbackToAgent?: boolean;
}
export interface NativeLoginConfigInfo {
    /** Primary CLI binary candidates to check on PATH. */
    binaryCandidates: readonly string[];
    /** Subcommand arguments for login (empty array = interactive CLI launches login directly). */
    loginArgs: readonly string[];
    /** Optional macOS Desktop app bundle path for app-based sign-in. */
    macosAppPath?: string;
    /** Human-readable login command hint. */
    displayCommand: string;
    /** Whether this agent relies on API key env vars rather than an interactive CLI login command. */
    envKeyOnly?: boolean;
}
export declare const AGENT_NATIVE_LOGIN_CONFIGS: Readonly<Record<string, NativeLoginConfigInfo>>;
export declare function getNativeLoginConfigInfo(agentId: string): NativeLoginConfigInfo;
export declare const BUILTIN_AGENT_MODEL_SUGGESTIONS: Readonly<Record<string, readonly string[]>>;
export declare const AGENT_NATIVE_MODEL_CONFIGS: Readonly<Record<string, NativeModelConfigInfo>>;
export declare function getNativeModelConfigInfo(agentId: string): NativeModelConfigInfo;
export declare function normalizeConfiguredModel(model?: string): string | undefined;
export declare function getAgentModelSuggestions(agentId: string, userPresets?: readonly string[], detectedDefault?: string, configuredModel?: string, discoveredModels?: readonly string[]): string[];
//# sourceMappingURL=models.d.ts.map