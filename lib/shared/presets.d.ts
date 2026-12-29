/**
 * Built-in quick-add presets for popular third-party local AI CLI agents
 * (Gemini CLI, OpenCode, Aider) built on top of `CustomAgentConfig`.
 */
import type { AgentVisualToken, CustomAgentConfig } from './protocol.js';
export type BuiltinPresetId = 'gemini' | 'opencode' | 'aider';
export interface CustomAgentPreset extends CustomAgentConfig {
    presetId: BuiltinPresetId;
    descriptionZh: string;
    descriptionEn: string;
    brandToken: AgentVisualToken;
}
export declare const BUILTIN_CUSTOM_AGENT_PRESETS: readonly CustomAgentPreset[];
export declare function getCustomAgentPreset(idOrAgentId: string): CustomAgentPreset | undefined;
export declare function toCustomAgentConfig(preset: CustomAgentPreset): CustomAgentConfig;
//# sourceMappingURL=presets.d.ts.map