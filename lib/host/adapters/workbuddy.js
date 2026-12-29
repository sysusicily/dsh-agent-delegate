import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildSanitizedEnv } from '../sandbox.js';
import { runViaAcp } from './acp-client.js';
import { killProcessTree, NdjsonLineParser } from './base.js';
import { whichBinary } from './claude.js';
const execFileAsync = promisify(execFile);
export function defaultWorkBuddyDesktopBundleCandidates() {
    const candidates = [];
    if (process.platform === 'darwin') {
        candidates.push('/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs', '/Applications/CodeBuddy.app/Contents/Resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs', join(homedir(), 'Applications', 'WorkBuddy.app', 'Contents', 'Resources', 'app.asar.unpacked', 'cli', 'dist', 'codebuddy-lite-wb.mjs'));
    }
    else if (process.platform === 'win32') {
        const localAppData = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
        candidates.push(join(localAppData, 'Programs', 'WorkBuddy', 'resources', 'app.asar.unpacked', 'cli', 'dist', 'codebuddy-lite-wb.mjs'), join(localAppData, 'Programs', 'CodeBuddy', 'resources', 'app.asar.unpacked', 'cli', 'dist', 'codebuddy-lite-wb.mjs'));
    }
    else {
        candidates.push('/opt/WorkBuddy/resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs', '/opt/CodeBuddy/resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs');
    }
    return candidates;
}
function inferConfigDirForCli(binPathOrName) {
    const base = binPathOrName.split(/[/\\]/).pop()?.toLowerCase() ?? '';
    if (base.startsWith('codebuddy') || base === 'cbc' || base.startsWith('cbc.')) {
        return '.codebuddy';
    }
    return '.workbuddy';
}
function inferDesktopAppPath(bundlePath) {
    const match = bundlePath.match(/^(.+?\.app)(?:\/|$)/);
    return match?.[1];
}
export async function resolveDefaultWorkBuddyLaunchSpec(options = {}) {
    const resolveBin = options.which ?? whichBinary;
    const fileExists = options.pathExists ?? existsSync;
    const bundles = options.desktopBundlePaths ?? defaultWorkBuddyDesktopBundleCandidates();
    if (options.binary) {
        const resolved = await resolveBin(options.binary, options.signal);
        if (!resolved)
            return undefined;
        if (resolved.endsWith('.mjs') || resolved.endsWith('.cjs')) {
            const isCodeBuddy = /CodeBuddy\.app|\/CodeBuddy\//i.test(resolved);
            return {
                command: process.execPath,
                baseArgs: [resolved],
                displayPath: resolved,
                source: 'desktop-bundle',
                configDirName: isCodeBuddy ? '.codebuddy' : '.workbuddy',
                desktopAppPath: inferDesktopAppPath(resolved),
            };
        }
        return {
            command: resolved,
            baseArgs: [],
            displayPath: resolved,
            source: 'cli',
            cliName: options.binary,
            configDirName: inferConfigDirForCli(resolved),
        };
    }
    // 1. Check global PATH binaries
    for (const cmd of ['workbuddy', 'codebuddy', 'cbc', 'codebuddy-code']) {
        const found = await resolveBin(cmd, options.signal);
        if (found) {
            return {
                command: found,
                baseArgs: [],
                displayPath: found,
                source: 'cli',
                cliName: cmd,
                configDirName: inferConfigDirForCli(cmd),
            };
        }
    }
    // 2. Check bundled WorkBuddy Desktop CLI runtime (zero extra install!)
    for (const bundlePath of bundles) {
        if (fileExists(bundlePath)) {
            const isCodeBuddy = /CodeBuddy\.app|\/CodeBuddy\//i.test(bundlePath);
            return {
                command: process.execPath,
                baseArgs: [bundlePath],
                displayPath: bundlePath,
                source: 'desktop-bundle',
                configDirName: isCodeBuddy ? '.codebuddy' : '.workbuddy',
                desktopAppPath: inferDesktopAppPath(bundlePath),
            };
        }
    }
    return undefined;
}
function mapWorkBuddyPermissionMode(mode) {
    if (mode === 'readonly')
        return 'plan';
    if (mode === 'auto')
        return 'acceptEdits';
    return 'default';
}
function mapWorkBuddyToolKind(name) {
    const n = name.toLowerCase();
    if (n.includes('read') || n.includes('view') || n.includes('file_read'))
        return 'read';
    if (n.includes('edit') || n.includes('write') || n.includes('patch') || n.includes('replace'))
        return 'edit';
    if (n.includes('bash') || n.includes('shell') || n.includes('exec') || n.includes('terminal'))
        return 'shell';
    if (n.includes('grep') || n.includes('glob') || n.includes('search') || n.includes('web'))
        return 'search';
    if (n.startsWith('mcp__') || n.includes('mcp'))
        return 'mcp';
    return 'other';
}
export function buildWorkBuddyAcpArgs(input) {
    const args = [
        '--acp',
        '--acp-transport',
        'stdio',
        '--permission-mode',
        mapWorkBuddyPermissionMode(input.permissionMode),
    ];
    if (input.model) {
        args.push('--model', input.model);
    }
    return args;
}
export function buildWorkBuddyStreamJsonArgs(input) {
    const args = [
        '-p',
        input.prompt,
        '--output-format',
        'stream-json',
        '--verbose',
        '--permission-mode',
        mapWorkBuddyPermissionMode(input.permissionMode),
    ];
    if (input.resumeSessionId) {
        args.push('--resume', input.resumeSessionId);
    }
    if (input.model) {
        args.push('--model', input.model);
    }
    return args;
}
/**
 * First-class WorkBuddy (and CodeBuddy Code) adapter.
 *
 * Key capabilities:
 * - Zero-config discovery: automatically locates global CLI (`workbuddy` / `codebuddy` / `cbc` /
 *   `codebuddy-code`) OR the bundled WorkBuddy Desktop runtime (`codebuddy-lite-wb.mjs`),
 *   even when no CLI is on `PATH`.
 * - Tier 1 (Native built-in ACP): drives WorkBuddy directly via `--acp --acp-transport stdio`
 *   with zero external bridge installation, supporting real-time steps, session resume, and
 *   bidirectional inline permission approvals.
 * - Tier 2 (Native headless `stream-json`): seamless fallback via `-p --output-format stream-json --verbose`.
 */
export class WorkBuddyAdapter {
    id = 'workbuddy';
    displayName = 'WorkBuddy';
    capabilities = {
        streaming: true,
        resume: true,
        approvalBridge: true,
        readonlySandbox: true,
    };
    binary;
    preferNative;
    desktopBundlePaths;
    constructor(options = {}) {
        this.binary = options.binary;
        this.preferNative = options.preferNative ?? false;
        this.desktopBundlePaths = options.desktopBundlePaths ?? defaultWorkBuddyDesktopBundleCandidates();
    }
    async resolveLaunchSpec(signal) {
        return resolveDefaultWorkBuddyLaunchSpec({
            binary: this.binary,
            desktopBundlePaths: this.desktopBundlePaths,
            signal,
        });
    }
    async probe(signal) {
        const t0 = Date.now();
        const spec = await this.resolveLaunchSpec(signal);
        if (!spec) {
            return {
                id: this.id,
                displayName: this.displayName,
                state: 'not-installed',
                bridgeTier: 'native-fallback',
                capabilities: this.capabilities,
                installHint: 'npm install -g @tencent-ai/codebuddy-code (or install WorkBuddy Desktop)',
                loginHint: 'codebuddy (or sign in to WorkBuddy Desktop)',
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        let version;
        const sanitizedEnv = buildSanitizedEnv(this.id, process.env);
        try {
            const probeEnv = buildWorkBuddySubprocessEnv(spec, sanitizedEnv);
            const { stdout } = await execFileAsync(spec.command, [...spec.baseArgs, '--version'], {
                signal,
                encoding: 'utf8',
                env: probeEnv,
            });
            version = stdout.trim().split(/\s+/)[0] || stdout.trim();
        }
        catch (err) {
            return {
                id: this.id,
                displayName: this.displayName,
                state: 'unavailable',
                executablePath: spec.displayPath,
                bridgeTier: 'native-fallback',
                capabilities: this.capabilities,
                diagnostic: signal.aborted ? 'Probe timed out (> 5000ms)' : (err instanceof Error ? err.message : String(err)),
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        const authenticated = checkWorkBuddyAuthPresence(spec, sanitizedEnv);
        return {
            id: this.id,
            displayName: this.displayName,
            state: authenticated ? 'ready' : 'needs-auth',
            executablePath: spec.displayPath,
            version,
            defaultModel: 'auto',
            bridgeTier: this.preferNative ? 'native-fallback' : 'bundled-acp',
            capabilities: this.capabilities,
            installHint: 'npm install -g @tencent-ai/codebuddy-code (or install WorkBuddy Desktop)',
            loginHint: spec.source === 'desktop-bundle'
                ? 'WorkBuddy 桌面端凭证受应用加密保护，请点击「去登录」通过浏览器完成一次 CLI 账号授权（不会影响桌面端登录态）'
                : `Run \`${spec.cliName ?? 'codebuddy'}\` and type \`/login\` to sign in`,
            probedAt: new Date().toISOString(),
            latencyMs: Date.now() - t0,
        };
    }
    async run(input) {
        const spec = await this.resolveLaunchSpec(input.signal);
        if (!spec) {
            return {
                status: 'failed',
                summary: '',
                error: 'WorkBuddy / CodeBuddy CLI not found. Install WorkBuddy Desktop or `npm i -g @tencent-ai/codebuddy-code`.',
                errorCode: 'SPAWN_FAILED',
            };
        }
        const effectiveEnv = buildWorkBuddySubprocessEnv(spec, input.env);
        const runInput = { ...input, env: effectiveEnv };
        // Tier 1: WorkBuddy native built-in `--acp --acp-transport stdio`
        if (!this.preferNative) {
            const acpArgs = [
                ...spec.baseArgs,
                ...buildWorkBuddyAcpArgs({ permissionMode: input.permissionMode, model: input.model }),
            ];
            const acpRes = await runViaAcp({ command: spec.command, args: acpArgs, bridgeTier: 'bundled-acp' }, runInput);
            // If ACP returned an auth error, surface AUTH_REQUIRED directly instead of retrying stream-json
            if (acpRes.status === 'failed' && !acpRes.localSessionId && isWorkBuddyAuthError(acpRes.error)) {
                return { ...acpRes, errorCode: acpRes.errorCode ?? 'AUTH_REQUIRED' };
            }
            // If ACP succeeded, aborted, or produced real progress, return directly; otherwise fall back to stream-json
            if (acpRes.status === 'completed' || acpRes.status === 'aborted' || acpRes.localSessionId) {
                return acpRes;
            }
        }
        // Tier 2: Headless `--output-format stream-json --verbose`
        return this.runStreamJson(spec, runInput);
    }
    async runStreamJson(spec, input) {
        const args = [
            ...spec.baseArgs,
            ...buildWorkBuddyStreamJsonArgs({
                prompt: input.prompt,
                permissionMode: input.permissionMode,
                resumeSessionId: input.resumeSessionId,
                model: input.model,
            }),
        ];
        const child = spawn(spec.command, args, {
            cwd: input.cwd,
            env: input.env,
            stdio: ['ignore', 'pipe', 'pipe'],
            detached: process.platform !== 'win32',
        });
        let localSessionId = input.resumeSessionId;
        let model = input.model;
        let finalSummary = '';
        let errorMsg;
        let errorCode;
        const metrics = {};
        const toolStartTimes = new Map();
        const textParts = [];
        let startedEmitted = false;
        const stderrChunks = [];
        let lineChain = Promise.resolve();
        const parser = new NdjsonLineParser((obj, rawLine) => {
            input.onRawLine?.('stdout', rawLine);
            lineChain = lineChain.then(async () => {
                const type = String(obj.type ?? '');
                if (type === 'system' && (obj.subtype === 'init' || typeof obj.session_id === 'string')) {
                    if (typeof obj.session_id === 'string')
                        localSessionId = obj.session_id;
                    if (typeof obj.model === 'string')
                        model = obj.model;
                    if (!startedEmitted) {
                        startedEmitted = true;
                        input.emit({ type: 'run.started', localSessionId, model, bridgeTier: 'native-fallback' });
                    }
                    return;
                }
                if (type === 'permission_request') {
                    const action = obj.action === 'run_command' ? 'run_command' : obj.action === 'outside_cwd' ? 'outside_cwd' : 'write_file';
                    const decision = await input.requestApproval({
                        action,
                        summary: typeof obj.summary === 'string' ? obj.summary : 'WorkBuddy permission request',
                        detail: typeof obj.detail === 'string' ? obj.detail : '',
                    });
                    try {
                        ;
                        child.stdin?.write(`${JSON.stringify({ type: 'permission_response', id: obj.id, decision: decision.decision, reason: decision.reason })}\n`);
                    }
                    catch {
                        // Ignore closed stdin
                    }
                    return;
                }
                if (type === 'assistant') {
                    const message = obj.message;
                    if (!startedEmitted) {
                        startedEmitted = true;
                        if (message?.model)
                            model = message.model;
                        input.emit({ type: 'run.started', localSessionId, model, bridgeTier: 'native-fallback' });
                    }
                    const blocks = Array.isArray(message?.content) ? message.content : [];
                    for (const rawBlock of blocks) {
                        if (!rawBlock || typeof rawBlock !== 'object')
                            continue;
                        const block = rawBlock;
                        if (block.type === 'thinking' && typeof block.thinking === 'string') {
                            input.emit({ type: 'thinking', text: block.thinking });
                        }
                        else if (block.type === 'text' && typeof block.text === 'string') {
                            textParts.push(block.text);
                            input.emit({ type: 'message.delta', text: block.text });
                        }
                        else if (block.type === 'tool_use') {
                            const callId = typeof block.id === 'string' ? block.id : `wb_tool_${Date.now()}`;
                            const name = typeof block.name === 'string' ? block.name : 'tool';
                            toolStartTimes.set(callId, Date.now());
                            const inp = block.input;
                            const target = typeof inp?.file_path === 'string' ? inp.file_path : typeof inp?.command === 'string' ? inp.command : undefined;
                            input.emit({
                                type: 'tool.start',
                                callId,
                                kind: mapWorkBuddyToolKind(name),
                                title: target ? `${name}: ${target}` : name,
                                inputPreview: inp ? JSON.stringify(inp) : undefined,
                            });
                        }
                    }
                    return;
                }
                if (type === 'user') {
                    const message = obj.message;
                    const blocks = Array.isArray(message?.content) ? message.content : [];
                    for (const rawBlock of blocks) {
                        if (!rawBlock || typeof rawBlock !== 'object')
                            continue;
                        const block = rawBlock;
                        if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
                            const callId = block.tool_use_id;
                            const started = toolStartTimes.get(callId) ?? Date.now();
                            toolStartTimes.delete(callId);
                            const contentStr = typeof block.content === 'string' ? block.content : JSON.stringify(block.content ?? '');
                            input.emit({
                                type: 'tool.end',
                                callId,
                                ok: block.is_error !== true,
                                durationMs: Math.max(0, Date.now() - started),
                                outputPreview: contentStr,
                            });
                        }
                    }
                    return;
                }
                if (type === 'result') {
                    const usage = obj.usage;
                    if (usage?.input_tokens !== undefined)
                        metrics.inputTokens = usage.input_tokens;
                    if (usage?.output_tokens !== undefined)
                        metrics.outputTokens = usage.output_tokens;
                    if (typeof obj.total_cost_usd === 'number')
                        metrics.costUsd = obj.total_cost_usd;
                    if (typeof obj.session_id === 'string')
                        localSessionId = obj.session_id;
                    if (typeof obj.result === 'string')
                        finalSummary = obj.result;
                    if (obj.is_error === true) {
                        errorMsg = typeof obj.error === 'string' ? obj.error : (finalSummary || 'WorkBuddy execution error');
                        if (typeof obj.error_code === 'string')
                            errorCode = obj.error_code;
                    }
                }
            });
        }, (rawLine) => input.onRawLine?.('stdout', rawLine));
        const onAbort = () => {
            void killProcessTree(child.pid);
        };
        input.signal.addEventListener('abort', onAbort, { once: true });
        child.stdout?.on('data', (chunk) => parser.push(chunk));
        child.stderr?.on('data', (chunk) => {
            const text = chunk.toString('utf8');
            stderrChunks.push(text);
            for (const line of text.split(/\r?\n/)) {
                if (line)
                    input.onRawLine?.('stderr', line);
            }
        });
        const exitResult = await new Promise((resolve) => {
            child.on('error', err => resolve({ code: null, signal: null, spawnErr: err }));
            child.on('close', (code, sig) => resolve({ code, signal: sig }));
        });
        input.signal.removeEventListener('abort', onAbort);
        parser.flush();
        await lineChain;
        if (exitResult.spawnErr) {
            return {
                status: 'failed',
                summary: '',
                error: `Failed to spawn WorkBuddy (${spec.displayPath}): ${exitResult.spawnErr.message}`,
                errorCode: 'SPAWN_FAILED',
            };
        }
        if (input.signal.aborted) {
            return { status: 'aborted', summary: finalSummary || textParts.join('').trim(), localSessionId, model, metrics };
        }
        const stderrText = stderrChunks.join('').trim();
        if (!errorCode && isWorkBuddyAuthError(`${errorMsg ?? ''}\n${finalSummary}\n${stderrText}`)) {
            errorCode = 'AUTH_REQUIRED';
        }
        const ok = exitResult.code === 0 && !errorMsg;
        return {
            status: ok ? 'completed' : 'failed',
            summary: finalSummary || textParts.join('').trim(),
            error: ok ? undefined : (errorMsg || stderrText || `WorkBuddy exited with code ${exitResult.code ?? exitResult.signal}`),
            errorCode: ok ? undefined : errorCode,
            localSessionId,
            model,
            metrics,
        };
    }
}
const WORKBUDDY_AUTH_ERROR_RE = /AUTH_REQUIRED|not logged in|unauthorized|auth(?:entication)? required|please (?:use\s*)?\/?login|需要身份验证|请使用\s*\/login|请先登录|登录账号|未登录/i;
export const WORKBUDDY_STANDALONE_CLI_AUTH_FILENAME = 'dsh-cli.info';
export function isWorkBuddyAuthError(text) {
    if (!text)
        return false;
    return WORKBUDDY_AUTH_ERROR_RE.test(text);
}
/**
 * Dedicated standalone CLI auth session file path for WorkBuddy Desktop bundled runtime.
 *
 * WorkBuddy Desktop (Electron) encrypts its own `auth/workbuddy-desktop.info` using
 * managed at-rest encryption keys that are NOT available to external standalone CLI
 * processes (`AtRestEncryption unavailable ... category=missing-key role=cbc`).
 * Using a dedicated `dsh-cli.info` file keeps Desktop's encrypted login untouched while
 * letting standalone `/login` sessions persist and be read cleanly by CLI / ACP runs.
 */
export function getWorkBuddyStandaloneAuthFilePath(spec, homeDir = homedir()) {
    return join(homeDir, spec.configDirName, 'auth', WORKBUDDY_STANDALONE_CLI_AUTH_FILENAME);
}
function isElectronEncryptedDesktopAuthFilename(filename) {
    const lower = filename.toLowerCase();
    return lower === 'workbuddy-desktop.info' || lower === 'codebuddy-desktop.info';
}
function findFirstStandaloneCliAuthInfoFile(authDir) {
    try {
        if (!existsSync(authDir))
            return undefined;
        const entries = readdirSync(authDir);
        const standalone = entries.find(name => name.endsWith('.info') && !isElectronEncryptedDesktopAuthFilename(name));
        if (standalone)
            return join(authDir, standalone);
    }
    catch {
        // Ignore unreadable directory
    }
    return undefined;
}
/**
 * Resolve an existing standalone-readable WorkBuddy / CodeBuddy auth session file
 * (presence-only: NEVER reads or returns file contents).
 *
 * Explicitly ignores Electron-encrypted `workbuddy-desktop.info` / `codebuddy-desktop.info`
 * because external CLI processes cannot decrypt Desktop's at-rest encrypted session.
 */
export function resolveWorkBuddyAuthFilePath(spec, env = process.env, options = {}) {
    const fileExists = options.pathExists ?? existsSync;
    const home = options.homeDir ?? homedir();
    const override = env.CODEBUDDY_AUTH_FILE_PATH?.trim();
    if (override && fileExists(override))
        return override;
    const standalonePath = getWorkBuddyStandaloneAuthFilePath(spec, home);
    if (fileExists(standalonePath))
        return standalonePath;
    if (spec.source === 'cli') {
        const cliAuthDir = join(home, spec.configDirName, 'auth');
        if (options.pathExists) {
            const cliDefault = join(cliAuthDir, 'codebuddy-cli.info');
            if (fileExists(cliDefault))
                return cliDefault;
            return undefined;
        }
        return findFirstStandaloneCliAuthInfoFile(cliAuthDir);
    }
    return undefined;
}
/**
 * Align the subprocess environment with the resolved WorkBuddy Desktop runtime so that
 * `codebuddy-lite-wb.mjs` uses `~/.workbuddy` for config and the dedicated standalone
 * `dsh-cli.info` auth path (matching `probe()` and `launchLocalAgentLogin('workbuddy')`),
 * avoiding Electron-encrypted `workbuddy-desktop.info` (`missing-key`) and `~/.codebuddy`.
 */
export function buildWorkBuddySubprocessEnv(spec, baseEnv, options = {}) {
    const env = { ...baseEnv };
    if (spec.source !== 'desktop-bundle')
        return env;
    const home = options.homeDir ?? env.HOME ?? env.USERPROFILE ?? homedir();
    const configDir = join(home, spec.configDirName);
    if (!env.CODEBUDDY_CONFIG_DIR?.trim()) {
        env.CODEBUDDY_CONFIG_DIR = configDir;
    }
    if (!env.WORKBUDDY_CONFIG_DIR?.trim()) {
        env.WORKBUDDY_CONFIG_DIR = configDir;
    }
    if (!env.CODEBUDDY_AUTH_FILE_PATH?.trim()) {
        env.CODEBUDDY_AUTH_FILE_PATH = getWorkBuddyStandaloneAuthFilePath(spec, home);
    }
    return env;
}
/**
 * Presence-only local login detection aligned to what standalone CLI execution can
 * actually authenticate with.
 * - Accepts explicit API key / auth token env vars (`WORKBUDDY_API_KEY`, `CODEBUDDY_API_KEY`, `CODEBUDDY_AUTH_TOKEN`).
 * - Accepts an explicit existing `CODEBUDDY_AUTH_FILE_PATH`.
 * - Accepts standalone CLI auth files (`dsh-cli.info`, `auth.json`, or non-desktop CLI `.info`).
 * - Does NOT treat non-auth files (`user-state.json`, `settings.json`, bare `keyblob`) or
 *   Electron-encrypted `workbuddy-desktop.info` as CLI-authenticated.
 * Never reads or returns credential contents.
 */
export function checkWorkBuddyAuthPresence(spec, env = process.env, options = {}) {
    if (env.WORKBUDDY_API_KEY?.trim() || env.CODEBUDDY_API_KEY?.trim() || env.CODEBUDDY_AUTH_TOKEN?.trim()) {
        return true;
    }
    const fileExists = options.pathExists ?? existsSync;
    const home = options.homeDir ?? homedir();
    if (resolveWorkBuddyAuthFilePath(spec, env, { homeDir: home, pathExists: options.pathExists })) {
        return true;
    }
    return fileExists(join(home, spec.configDirName, 'auth.json'));
}
//# sourceMappingURL=workbuddy.js.map