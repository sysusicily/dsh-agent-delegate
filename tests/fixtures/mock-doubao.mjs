#!/usr/bin/env node
const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('doubao-cli 0.6.2')
  process.exit(0)
}
if (args[0] === 'status') {
  console.log('Logged in as doubao-user')
  process.exit(0)
}

const pIdx = args.indexOf('-p')
const prompt = pIdx !== -1 ? args[pIdx + 1] : ''
const resumeIdx = args.indexOf('--resume')
const sid = resumeIdx !== -1 ? args[resumeIdx + 1] : 'db_sess_77c0'
const hasHeadless = args.includes('--platform') && args.includes('headless')

if (prompt.includes('[PLAIN]')) {
  console.log(`Doubao plain text reply (headless=${hasHeadless}).`)
  process.exit(0)
}

const emit = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)
emit({ type: 'session.started', session_id: sid, model: 'doubao-seed-code' })
emit({ type: 'thinking', text: '豆包正在梳理需求' })
emit({ type: 'tool.start', callId: 'db_t1', title: 'search_files' })
emit({ type: 'tool.end', callId: 'db_t1', ok: true, durationMs: 18, output: '3 files' })
emit({ type: 'result', session_id: sid, result: `Doubao NDJSON done (headless=${hasHeadless}, sid=${sid}).` })
