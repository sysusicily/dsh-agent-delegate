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
export declare function createLocalAgentToolDefinition(manager: LocalAgentManager): HostToolDefinition;
export declare function registerLocalAgentTool(ctx: object, definition: HostToolDefinition): (() => void) | undefined;
//# sourceMappingURL=tool.d.ts.map