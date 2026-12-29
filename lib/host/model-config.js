/**
 * Safe, bounded-timeout local model discovery & native CLI model configuration launcher.
 * - Strictly reads ONLY model name strings from local CLI config files or `--help`/`models` stdout.
 * - NEVER reads, logs, or returns API keys, OAuth tokens, or credentials.
 * - Launches native terminals/apps/config files via `execFile(..., { shell: false })`.
 */
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { BUILTIN_AGENT_MODEL_SUGGESTIONS, getNativeLoginConfigInfo, getNativeModelConfigInfo, normalizeConfiguredModel, } from '../shared/models.js';
import { whichBinary } from './adapters/claude.js';
import { buildWorkBuddySubprocessEnv, resolveDefaultWorkBuddyLaunchSpec, } from './adapters/workbuddy.js';
const execFileAsync = promisify(execFile);
const DISCOVERY_TIMEOUT_MS = 4000;
const MAX_DISCOVERED_MODELS = 40;
const ANSI_RE = /\x1B\[[0-9;]*[a-zA-Z]/g;
function expandHome(pathStr) {
    if (pathStr.startsWith('~/'))
        return join(homedir(), pathStr.slice(2));
    return pathStr;
}
export function parseWorkBuddyHelpModels(helpText) {
    const match = helpText.match(/Currently supported:\s*\(([^)]+)\)/i);
    if (!match)
        return [];
    return match[1]
        .split(',')
        .map(s => normalizeConfiguredModel(s))
        .filter((m) => Boolean(m))
        .slice(0, MAX_DISCOVERED_MODELS);
}
export function parseLineModelsOutput(rawOutput) {
    const clean = rawOutput.replace(ANSI_RE, '');
    const out = [];
    const seen = new Set();
    for (const rawLine of clean.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line)
            continue;
        if (/^(available|models|fetching|usage|error|warning|note|tip|---)/i.test(line))
            continue;
        // Accept standard model IDs like `provider/model@tag`, `claude-sonnet-4-6`, `gpt-5-codex`
        const token = line.split(/\s+/)[0]?.replace(/^[-*•]\s*/, '') ?? '';
        if (!token || token.length < 3 || token.length > 100)
            continue;
        if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/@-]*$/.test(token))
            continue;
        const norm = normalizeConfiguredModel(token);
        if (!norm || seen.has(norm))
            continue;
        seen.add(norm);
        out.push(norm);
        if (out.length >= MAX_DISCOVERED_MODELS)
            break;
    }
    return out;
}
function readJsonModelField(filePath) {
    if (!existsSync(filePath))
        return {};
    try {
        const data = JSON.parse(readFileSync(filePath, 'utf8'));
        let model;
        if (typeof data.model === 'string') {
            model = normalizeConfiguredModel(data.model);
        }
        else if (data.model && typeof data.model === 'object') {
            const m = data.model;
            if (typeof m.name === 'string')
                model = normalizeConfiguredModel(m.name);
            else if (typeof m.id === 'string')
                model = normalizeConfiguredModel(m.id);
        }
        const providerModels = [];
        if (data.modelProviders && typeof data.modelProviders === 'object') {
            for (const list of Object.values(data.modelProviders)) {
                if (!Array.isArray(list))
                    continue;
                for (const item of list) {
                    if (item && typeof item === 'object' && typeof item.id === 'string') {
                        const clean = normalizeConfiguredModel(item.id);
                        if (clean)
                            providerModels.push(clean);
                    }
                }
            }
        }
        return { model, providerModels };
    }
    catch {
        return {};
    }
}
function readTomlModelField(filePath) {
    if (!existsSync(filePath))
        return undefined;
    try {
        const raw = readFileSync(filePath, 'utf8');
        const match = raw.match(/^\s*model\s*=\s*["']([^"'\n]+)["']/m);
        return match ? normalizeConfiguredModel(match[1]) : undefined;
    }
    catch {
        return undefined;
    }
}
function readYamlModelField(filePath) {
    if (!existsSync(filePath))
        return undefined;
    try {
        const raw = readFileSync(filePath, 'utf8');
        const match = raw.match(/^\s*model\s*:\s*["']?([^"'\n#]+?)["']?\s*(?:#.*)?$/m);
        return match ? normalizeConfiguredModel(match[1]) : undefined;
    }
    catch {
        return undefined;
    }
}
export function readNativeDefaultModel(agentId) {
    const home = homedir();
    switch (agentId) {
        case 'claude': {
            const envModel = normalizeConfiguredModel(process.env.ANTHROPIC_MODEL);
            const fromFile = readJsonModelField(join(home, '.claude', 'settings.json'));
            return { model: envModel ?? fromFile.model, extraModels: [] };
        }
        case 'codex':
            return { model: readTomlModelField(join(home, '.codex', 'config.toml')), extraModels: [] };
        case 'gemini': {
            const envModel = normalizeConfiguredModel(process.env.GEMINI_MODEL);
            const fromFile = readJsonModelField(join(home, '.gemini', 'settings.json'));
            return { model: envModel ?? fromFile.model, extraModels: [] };
        }
        case 'opencode': {
            const fromFile = readJsonModelField(join(home, '.config', 'opencode', 'opencode.json'));
            return { model: fromFile.model, extraModels: [] };
        }
        case 'qwen': {
            const fromFile = readJsonModelField(join(home, '.qwen', 'settings.json'));
            return { model: fromFile.model, extraModels: fromFile.providerModels ?? [] };
        }
        case 'workbuddy': {
            const fromFile = readJsonModelField(join(home, '.workbuddy', 'settings.json'));
            return { model: fromFile.model, extraModels: [] };
        }
        case 'cursor': {
            const fromFile = readJsonModelField(join(home, '.cursor', 'cli-config.json'));
            return { model: fromFile.model, extraModels: [] };
        }
        case 'aider': {
            const envModel = normalizeConfiguredModel(process.env.AIDER_MODEL);
            const fromFile = readYamlModelField(join(home, '.aider.conf.yml'));
            return { model: envModel ?? fromFile, extraModels: [] };
        }
        default:
            return { model: undefined, extraModels: [] };
    }
}
function buildWorkBuddyAlignedNativeConfig(spec) {
    if (!spec)
        return getNativeModelConfigInfo('workbuddy');
    const configPath = `~/${spec.configDirName}/settings.json`;
    if (spec.source === 'desktop-bundle') {
        const appName = spec.desktopAppPath?.split('/').pop() ?? 'WorkBuddy.app';
        return {
            configPath,
            interactiveHint: `${appName} 桌面端设置`,
            macosAppPath: spec.desktopAppPath,
            summaryZh: `当前使用的是桌面端内置运行时（${appName}），可在应用设置或 ${configPath} 中配置默认模型`,
            summaryEn: `Using bundled Desktop runtime (${appName}); configure default model in the app or ${configPath}`,
        };
    }
    const cli = spec.cliName ?? 'codebuddy';
    return {
        configPath,
        interactiveHint: `${cli} → 输入 /model`,
        terminalCommand: cli,
        summaryZh: `当前命中全局 CLI（${cli}），请在终端运行 ${cli} 输入 /model 或编辑 ${configPath} 配置默认模型`,
        summaryEn: `Using global CLI (${cli}); run \`${cli}\` and type \`/model\` or edit ${configPath}`,
    };
}
async function defaultExecStdout(cmd, args, timeoutMs) {
    const { stdout } = await execFileAsync(cmd, args, {
        timeout: timeoutMs,
        encoding: 'utf8',
        maxBuffer: 512 * 1024,
    });
    return stdout;
}
/**
 * Discover real available models & native default model for an installed local agent CLI.
 */
export async function discoverLocalAgentModels(agentId, deps = {}) {
    const exec = deps.exec ?? defaultExecStdout;
    const resolveBin = deps.which ?? ((cmd) => whichBinary(cmd));
    const fileExists = deps.pathExists ?? existsSync;
    let nativeConfig = getNativeModelConfigInfo(agentId);
    let { model: nativeDefaultModel, extraModels } = readNativeDefaultModel(agentId);
    let liveModels = [];
    let source = nativeDefaultModel || extraModels.length > 0 ? 'config-file' : 'builtin';
    try {
        if (agentId === 'opencode') {
            const bin = await resolveBin('opencode');
            if (bin) {
                const out = await exec(bin, ['models'], DISCOVERY_TIMEOUT_MS);
                liveModels = parseLineModelsOutput(out);
                if (liveModels.length > 0)
                    source = 'cli-live';
            }
        }
        else if (agentId === 'cursor') {
            const bin = (await resolveBin('cursor-agent')) ?? (await resolveBin('agent'));
            if (bin) {
                const out = await exec(bin, ['models'], DISCOVERY_TIMEOUT_MS);
                liveModels = parseLineModelsOutput(out);
                if (liveModels.length > 0)
                    source = 'cli-live';
            }
        }
        else if (agentId === 'antigravity') {
            const bin = await resolveBin('agy');
            if (bin) {
                const out = await exec(bin, ['models'], Math.max(DISCOVERY_TIMEOUT_MS, 8000));
                liveModels = parseLineModelsOutput(out);
                if (liveModels.length > 0)
                    source = 'cli-live';
            }
        }
        else if (agentId === 'workbuddy') {
            // Strictly align model discovery & config path with the active WorkBuddy runtime (global CLI vs Desktop bundle)
            const wbSpec = await resolveDefaultWorkBuddyLaunchSpec({
                which: cmd => resolveBin(cmd),
                pathExists: fileExists,
            });
            nativeConfig = buildWorkBuddyAlignedNativeConfig(wbSpec);
            if (wbSpec) {
                const alignedFile = readJsonModelField(join(homedir(), wbSpec.configDirName, 'settings.json'));
                nativeDefaultModel = alignedFile.model;
                const out = await exec(wbSpec.command, [...wbSpec.baseArgs, '--help'], DISCOVERY_TIMEOUT_MS);
                liveModels = parseWorkBuddyHelpModels(out);
                if (liveModels.length > 0)
                    source = 'cli-live';
                else if (nativeDefaultModel)
                    source = 'config-file';
            }
        }
    }
    catch {
        // Non-fatal: fall back cleanly to config-file / builtin suggestions
    }
    const bare = agentId.startsWith('custom:') ? agentId.slice('custom:'.length) : agentId;
    const seen = new Set();
    const merged = [];
    for (const m of [nativeDefaultModel, ...liveModels, ...extraModels, ...(BUILTIN_AGENT_MODEL_SUGGESTIONS[bare] ?? [])]) {
        const clean = normalizeConfiguredModel(m);
        if (!clean || seen.has(clean))
            continue;
        seen.add(clean);
        merged.push(clean);
        if (merged.length >= MAX_DISCOVERED_MODELS)
            break;
    }
    return {
        agentId,
        nativeDefaultModel,
        models: merged,
        source,
        nativeConfig,
    };
}
async function defaultExecFileVoid(cmd, args) {
    await execFileAsync(cmd, args, { timeout: 10_000 });
}
function createWorkBuddyOAuthLoginHelperScript() {
    const dir = join(tmpdir(), 'dsh-agent-delegate-launchers');
    mkdirSync(dir, { recursive: true });
    const helperPath = join(dir, 'workbuddy-oauth-login.mjs');
    const source = `#!/usr/bin/env node
import { spawn } from 'node:child_process'

const bundlePath = process.argv[2]
if (!bundlePath) {
  console.error('Missing WorkBuddy bundle path.')
  process.exit(1)
}

const loginMethod = process.env.WORKBUDDY_LOGIN_METHOD || 'internal'
console.log('[DSH Agent Delegate] 正在启动 WorkBuddy 登录服务并拉起浏览器登录页面…')
console.log('（仅用于 CLI 委派独立登录，不会影响 WorkBuddy 桌面端账号）\\n')

const child = spawn(process.execPath, [bundlePath, '--serve', '--port', '0'], {
  env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
})

let shuttingDown = false
const cleanup = (code = 0) => {
  if (shuttingDown) return
  shuttingDown = true
  try { child.kill('SIGTERM') } catch {}
  setTimeout(() => process.exit(code), 300)
}
process.on('SIGINT', () => cleanup(130))
process.on('SIGTERM', () => cleanup(143))

let stdoutBuf = ''
let started = false

const startupTimer = setTimeout(() => {
  if (!started && !shuttingDown) {
    console.error('❌ 启动临时登录服务超时，未检测到服务端口。原始输出：\\n' + stdoutBuf)
    cleanup(1)
  }
}, 20_000)

child.stderr.on('data', chunk => {
  const txt = chunk.toString('utf8').trim()
  if (txt && /error|fail/i.test(txt)) {
    console.error('[WorkBuddy]', txt)
  }
})

child.on('exit', code => {
  if (!shuttingDown) {
    console.error('\\nWorkBuddy 临时登录服务提前退出 (code=' + code + ')。')
    process.exit(code ?? 1)
  }
})

child.stdout.on('data', async chunk => {
  stdoutBuf += chunk.toString('utf8')
  if (started) return
  const cleanOut = stdoutBuf.replace(/\\x1b\\[[0-9;]*[a-zA-Z]/g, '')
  const epMatch = cleanOut.match(/Endpoint\\s+(http:\\/\\/127\\.0\\.0\\.1:\\d+)/)
  const pwMatch = cleanOut.match(/Password\\s+(\\S+)/)
  if (!epMatch || !pwMatch) return

  started = true
  clearTimeout(startupTimer)
  const endpoint = epMatch[1]
  const headers = {
    Authorization: 'Bearer ' + pwMatch[1],
    'Content-Type': 'application/json',
    'x-codebuddy-request': '1',
  }

  try {
    const loginResp = await fetch(endpoint + '/api/v1/auth/account/login', {
      method: 'POST',
      headers,
      body: JSON.stringify({ method: loginMethod }),
    })
    const loginJson = await loginResp.json()
    const authUrl = loginJson?.data?.authUrl ?? loginJson?.authUrl
    const loginError = loginJson?.data?.loginError ?? loginJson?.loginError

    if (loginError) {
      console.error('❌ 触发登录失败：', loginError)
      cleanup(1)
      return
    }
    if (authUrl) {
      console.log('已触发浏览器打开 WorkBuddy 登录页。')
      console.log('如果浏览器未自动弹出，请手动打开以下链接完成登录：\\n')
      console.log('  ' + authUrl + '\\n')
    }
    console.log('正在等待你在浏览器中完成授权登录（最多等待 5 分钟）…')

    const deadline = Date.now() + 5 * 60_000
    while (Date.now() < deadline && !shuttingDown) {
      await new Promise(r => setTimeout(r, 1500))
      try {
        const stResp = await fetch(endpoint + '/api/v1/auth/account/status', { headers })
        const stJson = await stResp.json()
        if (stJson?.data?.authenticated === true) {
          console.log('\\n✅ WorkBuddy CLI 登录成功！')
          console.log('现在可以关闭此终端，回到 DSH 点击「刷新状态」或「测试」即可使用 $WorkBuddy。\\n')
          await new Promise(r => setTimeout(r, 600))
          cleanup(0)
          return
        }
      } catch {
        // Keep polling until deadline
      }
    }

    console.error('\\n⏱ 等待登录超时（5 分钟）。请重新点击「去登录」再试。')
    cleanup(1)
  } catch (err) {
    console.error('❌ 登录流程异常：', err instanceof Error ? err.message : String(err))
    cleanup(1)
  }
})
`;
    writeFileSync(helperPath, source, { encoding: 'utf8', mode: 0o700 });
    try {
        chmodSync(helperPath, 0o700);
    }
    catch {
        // ignore chmod error on filesystems without posix mode
    }
    return helperPath;
}
function createGeminiLoginHelperScript() {
    const dir = join(tmpdir(), 'dsh-agent-delegate-launchers');
    mkdirSync(dir, { recursive: true });
    const helperPath = join(dir, 'gemini-login-helper.mjs');
    const source = `#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import readline from 'node:readline'

const geminiBin = process.argv[2]
if (!geminiBin) {
  console.error('Missing Gemini CLI binary path.')
  process.exit(1)
}

const geminiDir = join(homedir(), '.gemini')
const settingsPath = join(geminiDir, 'settings.json')
const envPath = join(geminiDir, '.env')

function updateSelectedAuthType(authType) {
  mkdirSync(geminiDir, { recursive: true })
  let current = {}
  try {
    if (existsSync(settingsPath)) {
      current = JSON.parse(readFileSync(settingsPath, 'utf8'))
    }
  } catch {
    current = {}
  }
  current.selectedAuthType = authType
  writeFileSync(settingsPath, JSON.stringify(current, null, 2) + '\\n', 'utf8')
}

function saveGeminiApiKey(apiKey) {
  mkdirSync(geminiDir, { recursive: true })
  let lines = []
  try {
    if (existsSync(envPath)) {
      lines = readFileSync(envPath, 'utf8').split(/\\r?\\n/)
    }
  } catch {
    lines = []
  }
  let replaced = false
  const nextLines = lines.map(line => {
    if (/^\\s*(?:export\\s+)?GEMINI_API_KEY\\s*=/.test(line)) {
      replaced = true
      return 'GEMINI_API_KEY=' + apiKey
    }
    return line
  })
  if (!replaced) {
    if (nextLines.length > 0 && nextLines[nextLines.length - 1] !== '') {
      nextLines.push('')
    }
    nextLines.push('GEMINI_API_KEY=' + apiKey)
  }
  writeFileSync(envPath, nextLines.join('\\n').replace(/\\n*$/, '\\n'), { encoding: 'utf8', mode: 0o600 })
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
const ask = (q) => new Promise(resolve => rl.question(q, resolve))

console.log('========================================================')
console.log('  Gemini CLI 登录向导（DSH Agent Delegate）')
console.log('========================================================\\n')
console.log('请选择登录方式（输入 1 或 2 后按回车）：\\n')
console.log('  [1] Google 账号浏览器登录（推荐，免 API Key）')
console.log('      自动切换为 Login with Google 模式并拉起浏览器授权\\n')
console.log('  [2] 配置 Gemini API Key（AI Studio）')
console.log('      粘贴 GEMINI_API_KEY，自动写入 ~/.gemini/.env 并立即生效\\n')

const answer = (await ask('请输入选项 [1/2]（直接回车默认选 1）: ')).trim()

if (answer === '2') {
  console.log('\\n可在 https://aistudio.google.com/apikey 获取 GEMINI_API_KEY')
  const key = (await ask('请粘贴 GEMINI_API_KEY 后按回车: ')).trim()
  rl.close()
  if (!key) {
    console.error('\\n❌ 未输入 API Key，已取消。')
    process.exit(1)
  }
  saveGeminiApiKey(key)
  updateSelectedAuthType('gemini-api-key')
  console.log('\\n✅ 已保存 GEMINI_API_KEY 到 ~/.gemini/.env 并切换为 API Key 模式！')
  console.log('现在可以关闭此终端，回到 DSH 点击「刷新状态」或「测试」即可使用。\\n')
  process.exit(0)
}

rl.close()
updateSelectedAuthType('oauth-personal')
console.log('\\n✅ 已切换为 Google 账号登录（Login with Google）模式。')
console.log('接下来将启动 Gemini CLI：')
console.log('  1. 若弹出认证选择框，确认选中「Login with Google」并按回车')
console.log('  2. 在自动打开的浏览器页面中完成 Google 账号授权')
console.log('  3. 回到终端看到 Gemini 对话框后，按 Ctrl+C 退出，再回到 DSH 点击「刷新状态」或「测试」\\n')

await new Promise(r => setTimeout(r, 1200))
const res = spawnSync(geminiBin, [], { stdio: 'inherit' })
process.exit(res.status ?? 0)
`;
    writeFileSync(helperPath, source, { encoding: 'utf8', mode: 0o700 });
    try {
        chmodSync(helperPath, 0o700);
    }
    catch {
        // ignore chmod error
    }
    return helperPath;
}
function createMacOsTerminalCommandScript(tag, resolvedBin, args, bannerHint, envVars) {
    const safeTag = tag.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dir = join(tmpdir(), 'dsh-agent-delegate-launchers');
    mkdirSync(dir, { recursive: true });
    const scriptPath = join(dir, `${safeTag}.command`);
    const cmdLine = [shellQuotePosix(resolvedBin), ...args.map(shellQuotePosix)].join(' ');
    const exportLines = Object.entries(envVars ?? {})
        .filter(([k]) => /^[A-Z_][A-Z0-9_]*$/.test(k))
        .map(([k, v]) => `export ${k}=${shellQuotePosix(v)}`);
    const lines = [
        '#!/bin/sh',
        'clear',
        ...exportLines,
        ...(bannerHint ? [`printf '%s\\n\\n' ${shellQuotePosix(bannerHint)}`] : []),
        `exec ${cmdLine}`,
    ];
    writeFileSync(scriptPath, `${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o700 });
    try {
        chmodSync(scriptPath, 0o700);
    }
    catch {
        // ignore chmod error on filesystems without posix mode
    }
    return scriptPath;
}
/**
 * Launch the agent's native model configuration experience (system terminal, desktop app,
 * or native config file). Returns `fallbackToAgent: true` when no local GUI/terminal
 * launcher is available so the UI can seamlessly hand off to DSH Agent chat.
 */
export async function launchLocalAgentModelConfig(agentId, preferredTarget = 'terminal', deps = {}) {
    const platform = deps.platform ?? process.platform;
    const runFile = deps.execFileFn ?? defaultExecFileVoid;
    const resolveBin = deps.which ?? ((cmd) => whichBinary(cmd));
    const fileExists = deps.pathExists ?? existsSync;
    let info = getNativeModelConfigInfo(agentId);
    if (agentId === 'workbuddy') {
        const wbSpec = await resolveDefaultWorkBuddyLaunchSpec({
            which: cmd => resolveBin(cmd),
            pathExists: fileExists,
        });
        info = buildWorkBuddyAlignedNativeConfig(wbSpec);
    }
    // Mode 1: Open the native config file directly in OS default editor
    if (preferredTarget === 'config-file') {
        const expanded = info.configPath.startsWith('~/') ? expandHome(info.configPath) : undefined;
        if (!expanded || !fileExists(expanded)) {
            return {
                agentId,
                ok: false,
                target: 'config-file',
                fallbackToAgent: true,
                message: `原生配置文件 ${info.configPath} 尚未创建，可点击「AI 引导配置」自动生成或先在终端运行一次该 CLI。`,
            };
        }
        try {
            if (platform === 'darwin') {
                await runFile('open', [expanded]);
            }
            else if (platform === 'win32') {
                await runFile('cmd', ['/c', 'start', '', expanded]);
            }
            else {
                await runFile('xdg-open', [expanded]);
            }
            return {
                agentId,
                ok: true,
                target: 'config-file',
                message: `已用系统编辑器打开 ${info.configPath}`,
            };
        }
        catch (err) {
            return {
                agentId,
                ok: false,
                target: 'config-file',
                fallbackToAgent: true,
                message: `无法打开配置文件（${err instanceof Error ? err.message : String(err)}）`,
            };
        }
    }
    // Mode 2: Launch Desktop App (if available on macOS) or OS Terminal running the CLI interactively
    if (platform === 'darwin' && info.macosAppPath && fileExists(info.macosAppPath)) {
        try {
            await runFile('open', ['-a', info.macosAppPath]);
            return {
                agentId,
                ok: true,
                target: 'app',
                message: `已打开 ${info.macosAppPath.split('/').pop()}，请在应用设置中选择默认模型。`,
            };
        }
        catch (err) {
            return {
                agentId,
                ok: false,
                target: 'app',
                fallbackToAgent: true,
                message: `无法打开应用 ${info.macosAppPath}（${err instanceof Error ? err.message : String(err)}）`,
            };
        }
    }
    const cliName = info.terminalCommand;
    const resolvedBin = cliName ? await resolveBin(cliName) : undefined;
    if (!resolvedBin) {
        return {
            agentId,
            ok: false,
            target: 'terminal',
            fallbackToAgent: true,
            message: `未在 PATH 中找到可执行命令 ${cliName ?? agentId}，可先点击「AI 引导配置」排查。`,
        };
    }
    try {
        if (platform === 'darwin') {
            // Use a 0700 .command launcher + `open -a Terminal` so it NEVER needs macOS TCC AppleEvents permission
            const scriptPath = createMacOsTerminalCommandScript(`config-${agentId}`, resolvedBin, [], `[DSH Agent Delegate] 正在启动 ${cliName}（${info.interactiveHint}）`);
            await runFile('open', ['-a', 'Terminal', scriptPath]);
            return {
                agentId,
                ok: true,
                target: 'terminal',
                message: `已在系统终端启动 ${cliName}（提示：${info.interactiveHint}）`,
            };
        }
        if (platform === 'win32') {
            await runFile('cmd', ['/c', 'start', '', resolvedBin]);
            return {
                agentId,
                ok: true,
                target: 'terminal',
                message: `已在新终端启动 ${cliName}（提示：${info.interactiveHint}）`,
            };
        }
        // Linux: try common terminal emulators
        for (const [term, args] of [
            ['x-terminal-emulator', ['-e', resolvedBin]],
            ['gnome-terminal', ['--', resolvedBin]],
            ['konsole', ['-e', resolvedBin]],
        ]) {
            if (await resolveBin(term)) {
                await runFile(term, [...args]);
                return {
                    agentId,
                    ok: true,
                    target: 'terminal',
                    message: `已在终端启动 ${cliName}（提示：${info.interactiveHint}）`,
                };
            }
        }
    }
    catch (err) {
        return {
            agentId,
            ok: false,
            target: 'terminal',
            fallbackToAgent: true,
            message: `无法调起系统终端（${err instanceof Error ? err.message : String(err)}）`,
        };
    }
    return {
        agentId,
        ok: false,
        target: 'terminal',
        fallbackToAgent: true,
        message: '当前环境未检测到可用终端应用，可改用「AI 引导配置」。',
    };
}
function shellQuotePosix(arg) {
    return `'${arg.replace(/'/g, "'\\''")}'`;
}
/**
 * Launch the native CLI login flow (or Desktop app sign-in) for a local agent.
 * Runs the exact login subcommand (e.g. `claude login`, `codex login`, `cursor-agent login`,
 * `opencode auth login`, `doubao login`) inside the OS terminal so browser OAuth / device-code
 * sign-in completes natively without touching any credentials in this plugin.
 */
export async function launchLocalAgentLogin(agentId, deps = {}) {
    const platform = deps.platform ?? process.platform;
    const runFile = deps.execFileFn ?? defaultExecFileVoid;
    const resolveBin = deps.which ?? ((cmd) => whichBinary(cmd));
    const fileExists = deps.pathExists ?? existsSync;
    // Align WorkBuddy sign-in target with the active runtime.
    // WorkBuddy Desktop encrypts `workbuddy-desktop.info` with Electron's managed key, so
    // external standalone CLI/ACP runs must sign in via `/login` using the dedicated
    // `dsh-cli.info` auth file path rather than reopening WorkBuddy.app.
    if (agentId === 'workbuddy') {
        const wbSpec = await resolveDefaultWorkBuddyLaunchSpec({
            which: cmd => resolveBin(cmd),
            pathExists: fileExists,
        });
        if (wbSpec?.source === 'desktop-bundle') {
            const wbEnv = buildWorkBuddySubprocessEnv(wbSpec, {});
            const helperScript = createWorkBuddyOAuthLoginHelperScript();
            const bundlePath = wbSpec.baseArgs[0] ?? wbSpec.displayPath;
            return launchTerminalCommandForLogin(agentId, wbSpec.command, [helperScript, bundlePath], 'WorkBuddy 浏览器 OAuth 登录', { platform, runFile, resolveBin }, {
                envVars: wbEnv,
                bannerHint: '[DSH Agent Delegate] 即将通过 WorkBuddy 本地登录服务自动拉起浏览器完成账号授权（不会影响桌面端登录态）。',
            });
        }
        if (wbSpec?.source === 'cli') {
            return launchTerminalCommandForLogin(agentId, wbSpec.command, [], `${wbSpec.cliName ?? 'codebuddy'} → 输入 /login`, { platform, runFile, resolveBin });
        }
    }
    const loginInfo = getNativeLoginConfigInfo(agentId);
    // Agents configured solely via API key env vars (e.g., Aider) hand off to AI guided setup
    if (loginInfo.envKeyOnly) {
        return {
            agentId,
            ok: false,
            target: 'agent-chat',
            fallbackToAgent: true,
            message: `${agentId} 通过 API Key 环境变量认证，已转交 AI 对话引导配置。`,
        };
    }
    // Resolve CLI binary first for CLI-native login (`claude login`, `cursor-agent login`, `opencode auth login`, etc.)
    let resolvedBin;
    for (const candidate of loginInfo.binaryCandidates) {
        const found = await resolveBin(candidate);
        if (found) {
            resolvedBin = found;
            break;
        }
    }
    if (resolvedBin) {
        if (agentId === 'gemini') {
            const helperScript = createGeminiLoginHelperScript();
            return launchTerminalCommandForLogin(agentId, process.execPath, [helperScript, resolvedBin], 'Gemini CLI 登录向导（Google 账号 / API Key）', { platform, runFile, resolveBin }, {
                bannerHint: '[DSH Agent Delegate] 正在启动 Gemini CLI 登录向导，请在下方按提示选择 Google 账号登录或输入 API Key。',
            });
        }
        return launchTerminalCommandForLogin(agentId, resolvedBin, loginInfo.loginArgs, loginInfo.displayCommand, { platform, runFile, resolveBin });
    }
    // Fallback to Desktop app if present on macOS (e.g., Antigravity Desktop)
    if (platform === 'darwin' && loginInfo.macosAppPath && fileExists(loginInfo.macosAppPath)) {
        try {
            await runFile('open', ['-a', loginInfo.macosAppPath]);
            return {
                agentId,
                ok: true,
                target: 'app',
                message: `已打开 ${loginInfo.macosAppPath.split('/').pop()}，请在应用内完成登录。`,
            };
        }
        catch {
            // Fall through to AI chat fallback
        }
    }
    return {
        agentId,
        ok: false,
        target: 'agent-chat',
        fallbackToAgent: true,
        message: `未找到可执行的登录命令（${loginInfo.displayCommand}），已转交 AI 对话协助登录。`,
    };
}
async function launchTerminalCommandForLogin(agentId, resolvedBin, loginArgs, displayCommand, env, extra) {
    try {
        if (env.platform === 'darwin') {
            const scriptPath = createMacOsTerminalCommandScript(`login-${agentId}`, resolvedBin, loginArgs, extra?.bannerHint ?? `[DSH Agent Delegate] 正在执行登录命令：${displayCommand}`, extra?.envVars);
            await env.runFile('open', ['-a', 'Terminal', scriptPath]);
            return {
                agentId,
                ok: true,
                target: 'terminal',
                command: displayCommand,
                message: `已在系统终端启动登录（${displayCommand}），完成登录后点击「刷新状态」或「测试」即可生效。`,
            };
        }
        if (env.platform === 'win32') {
            const setPrefix = Object.entries(extra?.envVars ?? {})
                .filter(([k]) => /^[A-Z_][A-Z0-9_]*$/.test(k))
                .map(([k, v]) => `set "${k}=${v}"`);
            if (setPrefix.length > 0) {
                await env.runFile('cmd', ['/c', 'start', '', 'cmd', '/k', `${setPrefix.join(' && ')} && "${resolvedBin}" ${loginArgs.map(a => `"${a}"`).join(' ')}`]);
            }
            else {
                await env.runFile('cmd', ['/c', 'start', '', resolvedBin, ...loginArgs]);
            }
            return {
                agentId,
                ok: true,
                target: 'terminal',
                command: displayCommand,
                message: `已在新终端启动登录（${displayCommand}），完成登录后点击「刷新状态」即可生效。`,
            };
        }
        const envPrefixArgs = Object.entries(extra?.envVars ?? {})
            .filter(([k]) => /^[A-Z_][A-Z0-9_]*$/.test(k))
            .map(([k, v]) => `${k}=${v}`);
        const execCmd = envPrefixArgs.length > 0 ? ['env', ...envPrefixArgs, resolvedBin, ...loginArgs] : [resolvedBin, ...loginArgs];
        for (const [term, termArgs] of [
            ['x-terminal-emulator', ['-e', ...execCmd]],
            ['gnome-terminal', ['--', ...execCmd]],
            ['konsole', ['-e', ...execCmd]],
        ]) {
            if (await env.resolveBin(term)) {
                await env.runFile(term, [...termArgs]);
                return {
                    agentId,
                    ok: true,
                    target: 'terminal',
                    command: displayCommand,
                    message: `已在终端启动登录（${displayCommand}），完成登录后点击「刷新状态」即可生效。`,
                };
            }
        }
    }
    catch (err) {
        return {
            agentId,
            ok: false,
            target: 'agent-chat',
            fallbackToAgent: true,
            message: `无法调起系统终端（${err instanceof Error ? err.message : String(err)}），已转交 AI 对话协助登录。`,
        };
    }
    return {
        agentId,
        ok: false,
        target: 'agent-chat',
        fallbackToAgent: true,
        message: '当前环境未检测到可用终端，已转交 AI 对话协助登录。',
    };
}
//# sourceMappingURL=model-config.js.map