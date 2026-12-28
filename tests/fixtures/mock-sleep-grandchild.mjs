#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const pidFile = process.env.GRANDCHILD_PID_FILE
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
if (pidFile && child.pid) {
  writeFileSync(pidFile, String(child.pid), 'utf8')
}
process.stdout.write(`${JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess_hang' })}\n`)
setInterval(() => {}, 1000)
