import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { runViaAcp } from './acp-client.js';
import { killProcessTree, NdjsonLineParser } from './base.js';
import { whichBinary } from './claude.js';
const execFileAsync = promisify(execFile);
function defaultDesktopBundleCandidates() {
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
        this.desktopBundlePaths = options.desktopBundlePaths ?? defaultDesktopBundleCandidates();
    }
    async resolveLaunchSpec(signal) {
        if (this.binary) {
            const resolved = await whichBinary(this.binary, signal);
            if (!resolved)
                return undefined;
            if (resolved.endsWith('.mjs') || resolved.endsWith('.cjs')) {
                return { command: process.execPath, baseArgs: [resolved], displayPath: resolved, source: 'desktop-bundle' };
            }
            return { command: resolved, baseArgs: [], displayPath: resolved, source: 'cli' };
        }
        // 1. Check global PATH binaries
        for (const cmd of ['workbuddy', 'codebuddy', 'cbc', 'codebuddy-code']) {
            const found = await whichBinary(cmd, signal);
            if (found) {
                return { command: found, baseArgs: [], displayPath: found, source: 'cli' };
            }
        }
        // 2. Check bundled WorkBuddy Desktop CLI runtime (zero extra install!)
        for (const bundlePath of this.desktopBundlePaths) {
            if (existsSync(bundlePath)) {
                return {
                    command: process.execPath,
                    baseArgs: [bundlePath],
                    displayPath: bundlePath,
                    source: 'desktop-bundle',
                };
            }
        }
        return undefined;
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
        try {
            const { stdout } = await execFileAsync(spec.command, [...spec.baseArgs, '--version'], {
                signal,
                encoding: 'utf8',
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
        const authenticated = checkWorkBuddyAuthPresence();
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
            loginHint: 'Sign in inside WorkBuddy Desktop or run `codebuddy`',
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
        // Tier 1: WorkBuddy native built-in `--acp --acp-transport stdio`
        if (!this.preferNative) {
            const acpArgs = [
                ...spec.baseArgs,
                ...buildWorkBuddyAcpArgs({ permissionMode: input.permissionMode, model: input.model }),
            ];
            const acpRes = await runViaAcp({ command: spec.command, args: acpArgs, bridgeTier: 'bundled-acp' }, input);
            // If ACP succeeded, aborted, or produced real progress, return directly; otherwise fall back to stream-json
            if (acpRes.status === 'completed' || acpRes.status === 'aborted' || acpRes.localSessionId) {
                return acpRes;
            }
        }
        // Tier 2: Headless `--output-format stream-json --verbose`
        return this.runStreamJson(spec, input);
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
            stdio: ['pipe', 'pipe', 'pipe'],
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
        if (!errorCode && /not logged in|unauthorized|auth required|please login/i.test(stderrText)) {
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
/**
 * Presence-only local login detection for WorkBuddy / CodeBuddy.
 * Never reads or returns credential/keyblob contents.
 */
function checkWorkBuddyAuthPresence() {
    if (process.env.WORKBUDDY_API_KEY || process.env.CODEBUDDY_API_KEY)
        return true;
    const home = homedir();
    return (existsSync(join(home, '.workbuddy', 'user-state.json'))
        || existsSync(join(home, '.workbuddy', 'keyblob'))
        || existsSync(join(home, '.workbuddy', 'settings.json'))
        || existsSync(join(home, '.codebuddy', 'settings.json')));
}
//# sourceMappingURL=workbuddy.js.map