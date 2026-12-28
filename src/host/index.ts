/**
 * Host entry point for `@sysusicily/dsh-agent-delegate`.
 */
import type { Context } from '@deepseek-ai/cordis'
import { AgentDelegateRemote, type AgentDelegateRemoteOptions } from './remote.js'

export const name = '@sysusicily/dsh-agent-delegate'

export const inject = [] as const

export function apply(ctx: Context, config?: AgentDelegateRemoteOptions): AgentDelegateRemote {
  return new AgentDelegateRemote(ctx, config)
}

export default class AgentDelegatePlugin {
  static inject = inject
  private readonly remote: AgentDelegateRemote

  constructor(ctx: Context, config?: AgentDelegateRemoteOptions) {
    this.remote = apply(ctx, config)
  }
}

export { AgentDelegateRemote }
export type { AgentDelegateRemoteOptions }
