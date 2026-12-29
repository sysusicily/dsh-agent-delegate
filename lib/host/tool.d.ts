import type { LocalAgentManager } from './manager.js';
/**
 * Structural subset of DSH Host tool definition so this plugin stays decoupled
 * from `@deepseek-ai/dsh-tools`.
 */
export interface HostToolDefinition {
    name: string;
    description: string;
    environment?: 'bound' | 'explicit' | 'independent';
    parameters: Record<string, unknown>;
    output: {
        schema: Record<string, unknown>;
        render(args: unknown, value: unknown): {
            type: 'text';
            text: string;
        }[];
        presentationMeta?(args: unknown, value: unknown): unknown;
    };
    execute(args: unknown, exec: unknown): Promise<unknown>;
}
/**
 * Recursively normalize a value into strictly lossless JSON compatible with DSH's
 * `snapshotSessionFormatJson` / `snapshotJsonValue` validator:
 * - Strips all object keys whose value is `undefined` (or function/symbol)
 * - Normalizes `-0` and non-finite numbers (`NaN`, `±Infinity`) to `0`
 * - Replaces `undefined` array elements with `null`
 * - Returns fresh plain objects and arrays (no class prototypes)
 */
export declare function toLosslessJson<T>(value: T): T;
export declare function createLocalAgentToolDefinition(manager: LocalAgentManager): HostToolDefinition;
export declare function registerLocalAgentTool(ctx: object, definition: HostToolDefinition): (() => void) | undefined;
//# sourceMappingURL=tool.d.ts.map