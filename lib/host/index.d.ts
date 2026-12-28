/**
 * Host entry point for `@sysusicily/dsh-agent-delegate`.
 */
import type { Context } from '@deepseek-ai/cordis';
import { AgentDelegateRemote, type AgentDelegateRemoteOptions } from './remote.js';
export declare const name = "@sysusicily/dsh-agent-delegate";
export declare const inject: readonly [];
export declare function apply(ctx: Context, config?: AgentDelegateRemoteOptions): AgentDelegateRemote;
export default class AgentDelegatePlugin {
    static inject: readonly [];
    private readonly remote;
    constructor(ctx: Context, config?: AgentDelegateRemoteOptions);
}
export { AgentDelegateRemote };
export type { AgentDelegateRemoteOptions };
//# sourceMappingURL=index.d.ts.map