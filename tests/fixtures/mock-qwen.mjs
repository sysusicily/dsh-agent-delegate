#!/usr/bin/env node
const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('qwen-code 0.8.4')
  process.exit(0)
}
const resumeIdx = args.indexOf('--resume')
const sid = resumeIdx !== -1 ? args[resumeIdx + 1] : 'qwen_sess_33a1'
const modeIdx = args.indexOf('--approval-mode')
const approvalMode = modeIdx !== -1 ? args[modeIdx + 1] : 'default'
const emit = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)

emit({ type: 'init', session_id: sid, model: 'qwen3-coder-plus' })
emit({ type: 'thinking', text: '千问正在分析代码结构' })
emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'qw_1', name: 'read_file', input: { path: 'src/index.ts' } }] } })
emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'qw_1', content: 'done', is_error: false }] } })
emit({
  type: 'result',
  session_id: sid,
  result: `Qwen completed (mode=${approvalMode}, sid=${sid}).`,
  usage: { input_tokens: 200, output_tokens: 80 },
})
