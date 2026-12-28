import { AgentDelegateRemote } from './remote.js';
export const name = '@sysusicily/dsh-agent-delegate';
export const inject = [];
export function apply(ctx, config) {
    return new AgentDelegateRemote(ctx, config);
}
export default class AgentDelegatePlugin {
    static inject = inject;
    remote;
    constructor(ctx, config) {
        this.remote = apply(ctx, config);
    }
}
export { AgentDelegateRemote };
//# sourceMappingURL=index.js.map