import { type AgentLoginLaunchResult, type DiscoveredModelsResult, type ModelConfigLaunchResult } from '../shared/models.js';
import type { LocalAgentId } from '../shared/protocol.js';
export declare function parseWorkBuddyHelpModels(helpText: string): string[];
export declare function parseLineModelsOutput(rawOutput: string): string[];
export declare function readNativeDefaultModel(agentId: LocalAgentId): {
    model?: string;
    extraModels: string[];
};
export interface ModelDiscoveryDeps {
    exec?: (cmd: string, args: string[], timeoutMs: number) => Promise<string>;
    which?: (cmd: string) => Promise<string | undefined>;
    pathExists?: (p: string) => boolean;
}
/**
 * Discover real available models & native default model for an installed local agent CLI.
 */
export declare function discoverLocalAgentModels(agentId: LocalAgentId, deps?: ModelDiscoveryDeps): Promise<DiscoveredModelsResult>;
export interface NativeLaunchDeps {
    platform?: NodeJS.Platform;
    execFileFn?: (cmd: string, args: string[]) => Promise<void>;
    which?: (cmd: string) => Promise<string | undefined>;
    pathExists?: (p: string) => boolean;
}
/**
 * Launch the agent's native model configuration experience (system terminal, desktop app,
 * or native config file). Returns `fallbackToAgent: true` when no local GUI/terminal
 * launcher is available so the UI can seamlessly hand off to DSH Agent chat.
 */
export declare function launchLocalAgentModelConfig(agentId: LocalAgentId, preferredTarget?: 'terminal' | 'config-file', deps?: NativeLaunchDeps): Promise<ModelConfigLaunchResult>;
/**
 * Launch the native CLI login flow (or Desktop app sign-in) for a local agent.
 * Runs the exact login subcommand (e.g. `claude login`, `codex login`, `cursor-agent login`,
 * `opencode auth login`, `doubao login`) inside the OS terminal so browser OAuth / device-code
 * sign-in completes natively without touching any credentials in this plugin.
 */
export declare function launchLocalAgentLogin(agentId: LocalAgentId, deps?: NativeLaunchDeps): Promise<AgentLoginLaunchResult>;
//# sourceMappingURL=model-config.d.ts.map