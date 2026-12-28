#!/usr/bin/env node
const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('codex-cli 0.42.0')
  process.exit(0)
}
if (args[0] === 'login' && args[1] === 'status') {
  console.log(process.env.MOCK_CODEX_UNAUTH === '1' ? 'Not logged in' : 'Logged in')
  process.exit(0)
}

const isResume = args[0] === 'exec' && args[1] === 'resume'
const threadId = isResume ? args[2] : 'thrd_mock_71b4'
const emit = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)

emit({ type: 'thread.started', thread_id: threadId, model: 'gpt-5-codex' })
emit({ type: 'turn.started' })
emit({ type: 'item.started', item: { id: 'cmd_1', type: 'command_execution', command: 'pnpm test' } })
emit({
  type: 'item.completed',
  item: { id: 'cmd_1', type: 'command_execution', exit_code: 0, aggregated_output: 'All 42 tests passed' },
})
emit({ type: 'item.completed', item: { id: 'r_1', type: 'reasoning', text: 'Verified all tests pass.' } })
emit({
  type: 'item.completed',
  item: {
    id: 'msg_1',
    type: 'agent_message',
    text: `Codex completed (${isResume ? 'resumed ' : ''}${threadId}).`,
  },
})
emit({ type: 'turn.completed', usage: { input_tokens: 310, output_tokens: 95 } })
