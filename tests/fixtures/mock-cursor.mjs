#!/usr/bin/env node
const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('cursor-agent 1.8.2')
  process.exit(0)
}
if (args[0] === 'status') {
  console.log('Logged in as cursor-user')
  process.exit(0)
}

const hasForce = args.includes('--force')
const resumeIdx = args.indexOf('--resume')
const chatId = resumeIdx !== -1 ? args[resumeIdx + 1] : 'chat_mock_4d81'
const emit = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)

emit({ type: 'system', session_id: chatId, model: 'composer-1.5' })
emit({ type: 'tool_call', call_id: 'c_1', tool: 'search', title: 'Scan src/host' })
emit({ type: 'tool_call', call_id: 'c_1', status: 'completed', output: 'No issues' })
emit({ type: 'assistant', text: `Cursor review done (force=${hasForce}).` })
emit({ type: 'result', session_id: chatId, duration_ms: 420 })
