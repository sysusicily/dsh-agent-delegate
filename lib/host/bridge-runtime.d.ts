import type { BridgeResolution, LocalAgentId } from '../shared/protocol.js';
export interface BridgeSpec {
    agentId: LocalAgentId;
    packageName: string;
    pinnedVersion: string;
    /** Pure-JS bridges bundled directly in package.json dependencies (Layer 1). */
    bundled: boolean;
    /** Binary name inside package.json bin map (defaults to first bin entry). */
    binName?: string;
}
export declare const KNOWN_BRIDGE_SPECS: Readonly<Record<string, BridgeSpec>>;
export interface BridgeInstallerFn {
    (opts: {
        installDir: string;
        packageSpec: string;
        signal?: AbortSignal;
        onProgress?: (pct: number, msg: string) => void;
    }): Promise<void>;
}
export interface BridgeRuntimeOptions {
    profileDir: string;
    /** Override package resolution (primarily for deterministic unit testing). */
    resolveBundled?: (packageName: string) => {
        entryPath: string;
        version: string;
    } | undefined;
    /** Override npm/pnpm installer execution (primarily for unit testing). */
    installer?: BridgeInstallerFn;
    /** Timeout for managed Layer-2 install in milliseconds (default 120s). */
    installTimeoutMs?: number;
}
export interface BridgeRuntime {
    resolve(agentId: LocalAgentId): Promise<BridgeResolution>;
    install(agentId: LocalAgentId, onProgress?: (pct: number, msg: string) => void): Promise<BridgeResolution>;
    getBridgeSpec(agentId: LocalAgentId): BridgeSpec | undefined;
}
/**
 * Three-tier zero-config ACP bridge manager:
 *  - Layer 1 (`bundled-acp`): pure-JS bridges declared in plugin dependencies
 *  - Layer 2 (`managed-acp`): version-pinned bridges installed on demand in `<profileDir>/agent-delegate/bridges/`
 *  - Layer 3 (`native-fallback`): direct native structured CLI fallback when no bridge is available
 *
 * Never uses `postinstall` scripts and never mutates global npm packages or installs third-party agent CLIs.
 */
export declare class DefaultBridgeRuntime implements BridgeRuntime {
    private readonly profileDir;
    private readonly resolveBundledFn?;
    private readonly installer;
    private readonly installTimeoutMs;
    private readonly activeInstalls;
    constructor(options: BridgeRuntimeOptions);
    getBridgeSpec(agentId: LocalAgentId): BridgeSpec | undefined;
    resolve(agentId: LocalAgentId): Promise<BridgeResolution>;
    install(agentId: LocalAgentId, onProgress?: (pct: number, msg: string) => void): Promise<BridgeResolution>;
    private runLockedInstall;
}
//# sourceMappingURL=bridge-runtime.d.ts.map