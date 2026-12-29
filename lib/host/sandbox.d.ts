import type { LocalAgentId } from '../shared/protocol.js';
export declare class SandboxViolationError extends Error {
    readonly code: 'INVALID_CWD' | 'FORBIDDEN_CWD' | 'DESTRUCTIVE_COMMAND';
    constructor(code: 'INVALID_CWD' | 'FORBIDDEN_CWD' | 'DESTRUCTIVE_COMMAND', message: string);
}
/**
 * Build a sanitized subprocess environment preserving safe OS/proxy variables
 * and only the target agent's own variables while strictly stripping DSH secrets
 * and unrelated host credentials.
 */
export declare function buildSanitizedEnv(agentId: LocalAgentId, sourceEnv?: NodeJS.ProcessEnv, extraAllowedKeys?: readonly string[], extraAllowedPrefixes?: readonly string[]): Record<string, string>;
/**
 * Validate `cwd` is an existing absolute directory outside forbidden system/sensitive roots.
 */
export declare function validateWorkspaceCwd(cwd: string): string;
export interface DestructiveCommandCheck {
    destructive: boolean;
    reason?: string;
}
/**
 * Detect high-risk destructive shell commands that MUST always escalate to explicit
 * user approval even when permissionMode === 'auto'.
 */
export declare function checkDestructiveCommand(command: string): DestructiveCommandCheck;
//# sourceMappingURL=sandbox.d.ts.map