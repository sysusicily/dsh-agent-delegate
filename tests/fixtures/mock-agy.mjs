#!/usr/bin/env node
const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('agy 1.4.0')
  process.exit(0)
}
const isUnauth = process.env.AGY_MOCK_UNAUTH === '1'
if (args[0] === 'auth' && args[1] === 'status') {
  if (isUnauth) {
    console.log('AUTH_REQUIRED: not logged in')
    process.exit(1)
  }
  console.log('authenticated')
  process.exit(0)
}
if (isUnauth) {
  process.stdout.write(`${JSON.stringify({ type: 'error', code: 'AUTH_REQUIRED', message: 'Not logged in' })}\n`)
  process.exit(1)
}

const convIdx = args.indexOf('--conversation')
const convId = convIdx !== -1 ? args[convIdx + 1] : 'conv_mock_fda0'
const emit = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)
emit({ type: 'conversation.started', conversationId: convId, model: 'gemini-3-pro' })
emit({ type: 'thinking', text: 'Synthesizing architecture summary' })
emit({ type: 'artifact', path: '/tmp/review-summary.md' })
emit({ type: 'result', conversationId: convId, summary: `Antigravity finished (${convId}).` })
