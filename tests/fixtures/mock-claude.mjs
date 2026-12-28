#!/usr/bin/env node
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import readline from 'node:readline'

const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('2.1.14 (Claude Code Mock)')
  process.exit(0)
}
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(process.env.MOCK_CLAUDE_UNAUTH === '1' ? 'not logged in' : 'Logged in as test@example.com')
  process.exit(0)
}

const resumeIdx = args.indexOf('--resume')
const sessionId = resumeIdx !== -1 ? args[resumeIdx + 1] : 'sess_mock_9f3a'
const promptIdx = args.indexOf('-p')
const prompt = promptIdx !== -1 ? args[promptIdx + 1] : ''

const emit = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)

emit({ type: 'system', subtype: 'init', session_id: sessionId, model: 'claude-sonnet-4-6' })
emit({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: `Planning: ${prompt.slice(0, 60)}` }] } })
emit({
  type: 'assistant',
  message: {
    content: [{ type: 'tool_use', id: 'call_read_1', name: 'Read', input: { file_path: 'README.md' } }],
  },
})
emit({
  type: 'user',
  message: {
    content: [{ type: 'tool_result', tool_use_id: 'call_read_1', content: 'Read OK', is_error: false }],
  },
})

async function maybeApproveAndWrite() {
  if (process.env.MOCK_CLAUDE_REQUIRE_APPROVAL === '1' || prompt.includes('[REQUIRE_APPROVAL]')) {
    emit({
      type: 'permission_request',
      id: 'perm_1',
      action: 'write_file',
      summary: 'Write mock-output.txt',
      detail: 'Write mock-output.txt (+2 / -0)',
    })
    const rl = readline.createInterface({ input: process.stdin })
    const line = await new Promise(resolve => {
      rl.once('line', l => {
        rl.close()
        resolve(l)
      })
    })
    const resp = JSON.parse(String(line))
    if (resp.decision === 'deny') {
      emit({
        type: 'result',
        subtype: 'success',
        session_id: sessionId,
        result: `Write denied by user: ${resp.reason ?? 'no reason'}`,
        usage: { input_tokens: 120, output_tokens: 40 },
        total_cost_usd: 0.01,
      })
      process.exit(0)
    }
  }

  if (process.env.CLAUDE_MOCK_WRITE_FILE === '1' || prompt.includes('[WRITE_FILE]')) {
    const filename = process.env.CLAUDE_MOCK_TARGET_FILE || 'mock-output.txt'
    writeFileSync(join(process.cwd(), filename), `updated by claude (${sessionId})\nline2\n`, 'utf8')
  }

  if (process.env.CLAUDE_MOCK_HUGE_OUTPUT === '1' || prompt.includes('[HUGE_OUTPUT]')) {
    emit({
      type: 'assistant',
      message: {
        content: [{ type: 'tool_use', id: 'call_huge', name: 'Bash', input: { command: 'cat big.log' } }],
      },
    })
    emit({
      type: 'user',
      message: {
        content: [{ type: 'tool_result', tool_use_id: 'call_huge', content: 'X'.repeat(12000), is_error: false }],
      },
    })
  }

  emit({
    type: 'assistant',
    message: { content: [{ type: 'text', text: `Completed mock Claude task for session ${sessionId}.` }] },
  })
  emit({
    type: 'result',
    subtype: 'success',
    session_id: sessionId,
    result: `Completed mock Claude task for session ${sessionId}.`,
    usage: { input_tokens: 400, output_tokens: 180 },
    total_cost_usd: 0.03,
  })
  process.exit(0)
}

maybeApproveAndWrite().catch(err => {
  console.error(err)
  process.exit(1)
})
