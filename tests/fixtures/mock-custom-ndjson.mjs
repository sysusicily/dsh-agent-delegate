#!/usr/bin/env node
const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('custom-ndjson 0.5.0')
  process.exit(0)
}
const emit = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)
emit({ kind: 'thinking', msg: 'Custom NDJSON planning', sid: 'cust_sess_42' })
emit({ kind: 'tool.start', fn: 'custom_search', callId: 'c_tool_1' })
emit({ kind: 'tool.end', callId: 'c_tool_1', ok: true, durationMs: 12, msg: 'Found 3 hits' })
emit({ kind: 'message', msg: 'Custom NDJSON summary result.' })
