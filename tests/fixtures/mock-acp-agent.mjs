#!/usr/bin/env node
/**
 * Deterministic ACP JSON-RPC 2.0 stdio mock agent for testing `runViaAcp`
 * and `CustomCliAdapter(protocol: 'acp')`.
 */
import readline from 'node:readline'

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
const send = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)

let nextClientReqId = 100
let pendingPermResolve = null
let activeSessionId = 'acp_sess_001'

rl.on('line', async (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let msg
  try {
    msg = JSON.parse(trimmed)
  } catch {
    return
  }

  // Response to our outbound `session/request_permission`
  if (msg.id !== undefined && !msg.method && pendingPermResolve) {
    const fn = pendingPermResolve
    pendingPermResolve = null
    fn(msg.result)
    return
  }

  const { id, method, params } = msg
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion ?? 1,
        agentCapabilities: { loadSession: true },
        agentInfo: { name: 'mock-acp-agent', version: '1.0.0' },
      },
    })
    return
  }

  if (method === 'session/new') {
    activeSessionId = 'acp_sess_001'
    send({ jsonrpc: '2.0', id, result: { sessionId: activeSessionId } })
    return
  }

  if (method === 'session/load') {
    activeSessionId = params?.sessionId || 'acp_sess_loaded'
    send({ jsonrpc: '2.0', id, result: {} })
    return
  }

  if (method === 'session/prompt') {
    const promptText = Array.isArray(params?.prompt)
      ? params.prompt.map(p => p.text ?? '').join('')
      : ''

    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: activeSessionId,
        update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'ACP thinking step' } },
      },
    })

    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: activeSessionId,
        update: { sessionUpdate: 'tool_call', toolCallId: 'acp_tc_1', kind: 'edit', title: 'Edit src/app.ts', rawInput: { path: 'src/app.ts' } },
      },
    })

    let permSummary = 'no-approval-needed'
    if (promptText.includes('[ACP_APPROVAL]')) {
      const reqId = nextClientReqId++
      const permPromise = new Promise(resolve => { pendingPermResolve = resolve })
      send({
        jsonrpc: '2.0',
        id: reqId,
        method: 'session/request_permission',
        params: {
          sessionId: activeSessionId,
          toolCall: { toolCallId: 'acp_tc_1', title: 'Write src/app.ts', kind: 'edit', rawInput: { path: 'src/app.ts' } },
          options: [
            { optionId: 'opt_allow_once', kind: 'allow_once', name: 'Allow once' },
            { optionId: 'opt_allow_always', kind: 'allow_always', name: 'Allow always' },
            { optionId: 'opt_reject', kind: 'reject_once', name: 'Reject' },
          ],
        },
      })
      const permRes = await permPromise
      permSummary = permRes?.outcome?.optionId ?? permRes?.outcome?.outcome ?? 'unknown'
    }

    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: activeSessionId,
        update: { sessionUpdate: 'tool_call_update', toolCallId: 'acp_tc_1', status: 'completed', rawOutput: { perm: permSummary } },
      },
    })

    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: activeSessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: `ACP completed (${activeSessionId}, perm=${permSummary}).` },
        },
      },
    })

    send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } })
  }
})
