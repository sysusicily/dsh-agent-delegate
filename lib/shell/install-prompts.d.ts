/**
 * Prompt builders for handing off installation, authentication, or troubleshooting
 * of a local AI agent into a native DSH Agent conversation.
 */
import type { NativeModelConfigInfo } from '../shared/models.js';
import type { LocalAgentProbeStatus } from '../shared/protocol.js';
export declare function buildAgentInstallTaskPrompt(agent: Pick<LocalAgentProbeStatus, 'id' | 'displayName' | 'installHint' | 'loginHint' | 'diagnostic'>, directError?: string): string;
export declare function buildAgentLoginTaskPrompt(agent: Pick<LocalAgentProbeStatus, 'id' | 'displayName' | 'loginHint' | 'executablePath'>): string;
export declare function buildAgentModelConfigPrompt(agent: Pick<LocalAgentProbeStatus, 'id' | 'displayName' | 'executablePath'>, nativeInfo: NativeModelConfigInfo, discoveredModels?: readonly string[]): string;
//# sourceMappingURL=install-prompts.d.ts.map