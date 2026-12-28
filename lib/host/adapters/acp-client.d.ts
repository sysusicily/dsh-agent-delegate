import type { BridgeTier } from '../../shared/protocol.js';
import { type AdapterRunInput, type AdapterRunOutcome } from './base.js';
export interface AcpSpawnConfig {
    command: string;
    args: string[];
    bridgeTier?: BridgeTier;
}
/**
 * Reusable ACP (Agent Client Protocol) client built on `@agentclientprotocol/sdk`
 * over stdio JSON-RPC. Bridges `session/update` notifications into UAEP events and
 * `session/request_permission` requests into `input.requestApproval`.
 */
export declare function runViaAcp(spawnCfg: AcpSpawnConfig, input: AdapterRunInput): Promise<AdapterRunOutcome>;
//# sourceMappingURL=acp-client.d.ts.map