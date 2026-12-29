import { type ReactElement } from 'react';
import { type DiscoveredModelsResult } from '../shared/models.js';
import { type LocalAgentId, type LocalAgentProbeStatus } from '../shared/protocol.js';
import { type Translator } from './i18n.js';
export interface ModelConfigModalProps {
    agent: LocalAgentProbeStatus;
    initialTab?: 'models' | 'native';
    activeModel?: string;
    userPresets: readonly string[];
    discovered?: DiscoveredModelsResult;
    discoveringModels: boolean;
    launchingNativeConfig: boolean;
    refreshingStatus?: boolean;
    notice?: {
        tone: 'success' | 'warn';
        text: string;
    } | null;
    onSelectModel: (agentId: LocalAgentId, model?: string) => Promise<void> | void;
    onAddCustomModel: (agentId: LocalAgentId, modelId: string) => Promise<void> | void;
    onRemoveCustomModel: (agentId: LocalAgentId, modelId: string) => Promise<void> | void;
    onLaunchNativeConfig: (agent: LocalAgentProbeStatus, target: 'terminal' | 'config-file') => Promise<void> | void;
    onLaunchNativeLogin: (agent: LocalAgentProbeStatus) => Promise<void> | void;
    onRefreshStatus?: (agent: LocalAgentProbeStatus) => Promise<void> | void;
    onGuideViaAgent: (agent: LocalAgentProbeStatus) => Promise<void> | void;
    onClose: () => void;
    t?: Translator;
}
interface ModelGroup {
    label: string;
    models: string[];
}
export declare function groupModelsForDisplay(models: readonly string[], userPresetSet: ReadonlySet<string>): ModelGroup[];
/**
 * Clean, scannable two-tab modal for configuring a local agent's default model
 * (supports 40+ models cleanly via search + grouped vertical list) and launching
 * native CLI / Desktop configuration & login flows.
 */
export declare function ModelConfigModal(props: ModelConfigModalProps): ReactElement;
export {};
//# sourceMappingURL=ModelConfigModal.d.ts.map