#!/usr/bin/env node
/**
 * Deterministic mock for WorkBuddy / CodeBuddy CLI (supports both `--acp` and `--output-format stream-json`).
 */
import readline from 'node:readline'

const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('2.185.0')
  process.exit(0)
}

if (args.includes('--acp')) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  const send = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)
  const permIdx = args.indexOf('--permission-mode')
  const permMode = permIdx !== -1 ? args[permIdx + 1] : 'default'
  let sessionId = 'wb_acp_sess_01'
  let pendingPerm = null

  rl.on('line', async (line) => {
    const t = line.trim()
    if (!t) return
    let msg
    try { msg = JSON.parse(t) } catch { return }
    if (msg.id !== undefined && !msg.method && pendingPerm) {
      const fn = pendingPerm
      pendingPerm = null
      fn(msg.result)
      return
    }
    const { id, method, params } = msg
    if (method === 'initialize') {
      send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion ?? 1, agentCapabilities: { loadSession: true } } })
      return
    }
    if (method === 'session/new') {
      sessionId = 'wb_acp_sess_01'
      send({ jsonrpc: '2.0', id, result: { sessionId } })
      return
    }
    if (method === 'session/load') {
      sessionId = params?.sessionId || sessionId
      send({ jsonrpc: '2.0', id, result: {} })
      return
    }
    if (method === 'session/prompt') {
      const text = Array.isArray(params?.prompt) ? params.prompt.map(p => p.text ?? '').join('') : ''
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'WorkBuddy ACP planning' } } },
      })
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId, update: { sessionUpdate: 'tool_call', toolCallId: 'wb_tc_1', kind: 'edit', title: 'Edit src/index.ts' } },
      })
      let permOutcome = 'none'
      if (text.includes('[WB_APPROVAL]')) {
        const p = new Promise(resolve => { pendingPerm = resolve })
        send({
          jsonrpc: '2.0',
          id: 701,
          method: 'session/request_permission',
          params: {
            sessionId,
            toolCall: { toolCallId: 'wb_tc_1', title: 'Write src/index.ts', kind: 'edit' },
            options: [
              { optionId: 'wb_allow', kind: 'allow_once', name: 'Allow' },
              { optionId: 'wb_reject', kind: 'reject_once', name: 'Reject' },
            ],
          },
        })
        const res = await p
        permOutcome = res?.outcome?.optionId ?? 'cancelled'
      }
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId, update: { sessionUpdate: 'tool_call_update', toolCallId: 'wb_tc_1', status: 'completed' } },
      })
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: `WorkBuddy ACP ok (mode=${permMode}, perm=${permOutcome}, sid=${sessionId}).` },
          },
        },
      })
      send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } })
    }
  })
} else {
  const resumeIdx = args.indexOf('--resume')
  const sid = resumeIdx !== -1 ? args[resumeIdx + 1] : 'wb_stream_sess_09'
  const permIdx = args.indexOf('--permission-mode')
  const permMode = permIdx !== -1 ? args[permIdx + 1] : 'default'
  const emit = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)
  emit({ type: 'system', subtype: 'init', session_id: sid, model: 'glm-5.1' })
  emit({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'WorkBuddy stream-json planning' }] } })
  emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'wb_t1', name: 'Read', input: { file_path: 'package.json' } }] } })
  emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'wb_t1', content: 'ok', is_error: false }] } })
  emit({
    type: 'result',
    session_id: sid,
    result: `WorkBuddy stream-json done (mode=${permMode}, sid=${sid}).`,
    usage: { input_tokens: 150, output_tokens: 70 },
  })
}
