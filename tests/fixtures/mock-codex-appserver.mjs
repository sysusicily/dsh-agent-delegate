#!/usr/bin/env node
/**
 * Deterministic mock for `codex app-server` JSON-RPC 2.0 over stdio.
 */
import readline from 'node:readline'

const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('codex-cli 0.45.0')
  process.exit(0)
}
if (args[0] === 'app-server' && args.includes('--help')) {
  console.log('Usage: codex app-server')
  process.exit(0)
}
if (args[0] !== 'app-server') {
  console.error('Expected app-server mode')
  process.exit(1)
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
const send = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)

let activeThreadId = 'thrd_app_8812'
let pendingApprovalResolve = null

rl.on('line', async (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let msg
  try {
    msg = JSON.parse(trimmed)
  } catch {
    return
  }

  if (msg.id !== undefined && !msg.method && pendingApprovalResolve) {
    const fn = pendingApprovalResolve
    pendingApprovalResolve = null
    fn(msg.result)
    return
  }

  const { id, method, params } = msg
  if (method === 'initialize') {
    send({ jsonrpc: '2.0', id, result: { serverInfo: { name: 'mock-codex-app-server' } } })
    return
  }
  if (method === 'thread/start') {
    activeThreadId = 'thrd_app_8812'
    send({ jsonrpc: '2.0', id, result: { thread: { id: activeThreadId }, model: 'gpt-5-codex' } })
    return
  }
  if (method === 'thread/resume') {
    activeThreadId = params?.threadId || 'thrd_app_resumed'
    send({ jsonrpc: '2.0', id, result: { thread: { id: activeThreadId } } })
    return
  }
  if (method === 'turn/start') {
    send({ jsonrpc: '2.0', id, result: { turnId: 'turn_1' } })
    const promptText = Array.isArray(params?.input) ? params.input.map(x => x.text ?? '').join('') : ''

    send({ jsonrpc: '2.0', method: 'item/reasoning/delta', params: { delta: 'Checking failing test' } })
    send({
      jsonrpc: '2.0',
      method: 'item/started',
      params: { item: { id: 'cmd_app_1', type: 'commandExecution', command: 'pnpm test' } },
    })

    let approvalOutcome = 'none'
    if (promptText.includes('[APP_APPROVAL]')) {
      const p = new Promise(resolve => { pendingApprovalResolve = resolve })
      send({
        jsonrpc: '2.0',
        id: 501,
        method: 'item/commandExecution/requestApproval',
        params: { command: 'pnpm test --fix', summary: 'Run pnpm test --fix' },
      })
      const res = await p
      approvalOutcome = res?.decision ?? 'unknown'
    }

    send({
      jsonrpc: '2.0',
      method: 'item/completed',
      params: { item: { id: 'cmd_app_1', type: 'commandExecution', exitCode: 0, aggregatedOutput: 'OK' } },
    })
    send({
      jsonrpc: '2.0',
      method: 'item/agentMessage/delta',
      params: { delta: `AppServer done (${activeThreadId}, approval=${approvalOutcome}).` },
    })
    send({
      jsonrpc: '2.0',
      method: 'turn/completed',
      params: { status: 'completed', usage: { inputTokens: 210, outputTokens: 85 } },
    })
  }
})
