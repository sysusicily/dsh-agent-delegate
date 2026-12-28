import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { ClaudeAdapter } from '../lib/host/adapters/claude.js'
import { LocalAgentManager } from '../lib/host/manager.js'
import { createLocalAgentToolDefinition } from '../lib/host/tool.js'
import { extractExplicitMentions } from '../lib/host/context.js'
import type { LocalAgentAdapter } from '../lib/host/adapters/base.js'
import type { LocalAgentId } from '../lib/shared/protocol.js'

const here = dirname(fileURLToPath(import.meta.url))
const mockClaudeBin = join(here, '..', 'tests', 'fixtures', 'mock-claude.mjs')

test('end-to-end: @claude delegation -> live card -> inline approval -> Diff Drawer -> compact DSH result', async ({ page }) => {
  const workDir = mkdtempSync(join(tmpdir(), 'dsh-e2e-work-'))
  const profileDir = mkdtempSync(join(tmpdir(), 'dsh-e2e-prof-'))

  const adapters = new Map<LocalAgentId, LocalAgentAdapter>([
    ['claude', new ClaudeAdapter({ binary: mockClaudeBin, preferNative: true })],
  ])
  const manager = new LocalAgentManager({ profileDir, adapters })
  const toolDef = createLocalAgentToolDefinition(manager)

  let latestRenderText = ''
  const pendingPromises = new Map<string, Promise<unknown>>()

  const htmlPage = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>DSH Agent Delegate E2E Harness</title></head>
<body>
  <div id="app">
    <textarea id="composer" placeholder="Type @claude ..."></textarea>
    <button id="send-btn">Send</button>
    <div id="run-card" style="display:none; border-left: 3.5px solid #c96442; padding: 12px;">
      <div id="run-status">starting</div>
      <div id="run-steps"></div>
      <div id="approval-box" style="display:none;">
        <span id="approval-summary"></span>
        <button id="allow-btn">✓ 允许本次</button>
      </div>
      <button id="open-diff-btn" style="display:none;">查看 Diff</button>
    </div>
    <div id="diff-drawer" style="display:none;">
      <div id="diff-files"></div>
      <pre id="diff-patch"></pre>
    </div>
    <pre id="dsh-rendered"></pre>
  </div>
  <script>
    let currentRunId = null;
    let cursor = 0;
    let currentApprovalId = null;
    let lastSnap = null;

    document.getElementById('send-btn').onclick = async () => {
      const prompt = document.getElementById('composer').value;
      const res = await fetch('/api/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt })
      }).then(r => r.json());
      currentRunId = res.runId;
      cursor = 0;
      document.getElementById('run-card').style.display = 'block';
      poll();
    };

    document.getElementById('allow-btn').onclick = async () => {
      await fetch('/api/approve', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ runId: currentRunId, approvalId: currentApprovalId, decision: 'allow' })
      });
    };

    document.getElementById('open-diff-btn').onclick = () => {
      document.getElementById('diff-drawer').style.display = 'block';
      document.getElementById('diff-files').textContent = lastSnap.diffs.map(d => d.path).join(', ');
      document.getElementById('diff-patch').textContent = lastSnap.diffs.map(d => d.patch).join('\\n');
    };

    async function poll() {
      const data = await fetch('/api/poll?runId=' + encodeURIComponent(currentRunId) + '&afterSeq=' + cursor).then(r => r.json());
      cursor = data.cursor;
      if (data.snapshot) {
        lastSnap = data.snapshot;
        document.getElementById('run-status').textContent = data.snapshot.status;
        document.getElementById('run-steps').textContent = data.snapshot.steps.map(s => s.title).join(' | ');
        if (data.snapshot.status === 'awaiting_approval' && data.snapshot.pendingApproval) {
          currentApprovalId = data.snapshot.pendingApproval.approvalId;
          document.getElementById('approval-summary').textContent = data.snapshot.pendingApproval.summary;
          document.getElementById('approval-box').style.display = 'block';
        } else {
          document.getElementById('approval-box').style.display = 'none';
        }
        if (data.done) {
          document.getElementById('open-diff-btn').style.display = 'inline-block';
          const summaryRes = await fetch('/api/render').then(r => r.json());
          document.getElementById('dsh-rendered').textContent = summaryRes.text;
          return;
        }
      }
      setTimeout(poll, 60);
    }
  </script>
</body>
</html>`

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(htmlPage)
      return
    }
    if (url.pathname === '/api/send' && req.method === 'POST') {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c as Buffer)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { prompt: string }
      const mentions = extractExplicitMentions(body.prompt, new Set(['claude']))
      const runId = 'e2e_run_1'
      const p = toolDef.execute(
        {
          agent: mentions[0] ?? 'claude',
          prompt: body.prompt,
          cwd: workDir,
          permissionMode: 'approve',
        },
        { sessionId: 'e2e_sess', callId: runId },
      ).then((value) => {
        latestRenderText = toolDef.output.render({}, value)[0].text
        return value
      })
      pendingPromises.set(runId, p)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ runId }))
      return
    }
    if (url.pathname === '/api/poll') {
      const runId = url.searchParams.get('runId') ?? ''
      const afterSeq = Number(url.searchParams.get('afterSeq') ?? '0')
      const polled = manager.pollEvents(runId, afterSeq)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(polled))
      return
    }
    if (url.pathname === '/api/approve' && req.method === 'POST') {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c as Buffer)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        runId: string
        approvalId: string
        decision: 'allow' | 'deny'
      }
      const out = manager.resolveApproval(body.runId, body.approvalId, { decision: body.decision })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(out))
      return
    }
    if (url.pathname === '/api/render') {
      await pendingPromises.get('e2e_run_1')
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ text: latestRenderText }))
      return
    }
    res.writeHead(404)
    res.end('Not found')
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address() as { port: number }

  try {
    await page.goto(`http://127.0.0.1:${addr.port}/`)
    await page.fill('#composer', '@claude [REQUIRE_APPROVAL] [WRITE_FILE] refactor remote.ts')
    await page.click('#send-btn')

    // Wait for inline approval gate inside Run Card
    await expect(page.locator('#run-status')).toHaveText('awaiting_approval', { timeout: 10_000 })
    await expect(page.locator('#approval-summary')).toContainText('Write mock-output.txt')

    // Click Allow
    await page.click('#allow-btn')

    // Wait for completion and verify Diff Drawer + compact DSH render summary
    await expect(page.locator('#run-status')).toHaveText('completed', { timeout: 10_000 })
    await page.click('#open-diff-btn')
    await expect(page.locator('#diff-files')).toContainText('mock-output.txt')
    await expect(page.locator('#dsh-rendered')).toContainText('Completed mock Claude task')
    await expect(page.locator('#dsh-rendered')).toContainText('mock-output.txt')
  } finally {
    manager.disposeAll()
    server.close()
    rmSync(workDir, { recursive: true, force: true })
    rmSync(profileDir, { recursive: true, force: true })
  }
})
