import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildSanitizedEnv } from '../sandbox.js';
import { runViaAcp } from './acp-client.js';
import { isAuthErrorText, killProcessTree, NdjsonLineParser } from './base.js';
const execFileAsync = promisify(execFile);
function mapClaudeToolKind(name) {
    const n = name.toLowerCase();
    if (n.includes('read') || n.includes('view'))
        return 'read';
    if (n.includes('edit') || n.includes('write') || n.includes('multi'))
        return 'edit';
    if (n.includes('bash') || n.includes('shell') || n.includes('exec'))
        return 'shell';
    if (n.includes('grep') || n.includes('glob') || n.includes('search') || n.includes('web'))
        return 'search';
    if (n.startsWith('mcp__'))
        return 'mcp';
    return 'other';
}
export function buildClaudeCliArgs(input) {
    const args = ['-p', input.prompt, '--output-format', 'stream-json', '--verbose'];
    if (input.permissionMode === 'readonly') {
        args.push('--permission-mode', 'plan');
    }
    else if (input.permissionMode === 'auto') {
        args.push('--permission-mode', 'acceptEdits');
    }
    if (input.resumeSessionId) {
        args.push('--resume', input.resumeSessionId);
    }
    if (input.model) {
        args.push('--model', input.model);
    }
    return args;
}
export class ClaudeAdapter {
    id = 'claude';
    displayName = 'Claude Code';
    capabilities = {
        streaming: true,
        resume: true,
        approvalBridge: true,
        readonlySandbox: true,
    };
    binary;
    bridgeRuntime;
    preferNative;
    constructor(options = {}) {
        this.binary = options.binary ?? 'claude';
        this.bridgeRuntime = options.bridgeRuntime;
        this.preferNative = options.preferNative ?? false;
    }
    async probe(signal) {
        const t0 = Date.now();
        const bridge = this.bridgeRuntime
            ? await this.bridgeRuntime.resolve('claude')
            : { tier: 'native-fallback', reason: 'No bridge runtime' };
        const executablePath = await whichBinary(this.binary, signal);
        if (!executablePath) {
            return {
                id: this.id,
                displayName: this.displayName,
                state: 'not-installed',
                bridgeTier: bridge.tier,
                capabilities: this.capabilities,
                installHint: 'npm install -g @anthropic-ai/claude-code',
                loginHint: 'claude login',
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        let version;
        try {
            const { stdout } = await execFileAsync(executablePath, ['--version'], { signal, encoding: 'utf8' });
            version = stdout.trim().split(/\s+/)[0] || stdout.trim();
        }
        catch (err) {
            if (signal.aborted) {
                return {
                    id: this.id,
                    displayName: this.displayName,
                    state: 'unavailable',
                    executablePath,
                    bridgeTier: bridge.tier,
                    capabilities: this.capabilities,
                    diagnostic: 'Probe timed out (> 5000ms)',
                    probedAt: new Date().toISOString(),
                    latencyMs: Date.now() - t0,
                };
            }
            return {
                id: this.id,
                displayName: this.displayName,
                state: 'unavailable',
                executablePath,
                bridgeTier: bridge.tier,
                capabilities: this.capabilities,
                diagnostic: err instanceof Error ? err.message : String(err),
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        const authenticated = await checkClaudeAuth(executablePath, signal, buildSanitizedEnv(this.id, process.env));
        return {
            id: this.id,
            displayName: this.displayName,
            state: authenticated ? 'ready' : 'needs-auth',
            executablePath,
            version,
            defaultModel: 'claude-sonnet-4-6',
            bridgeTier: bridge.tier,
            bridgePackage: bridge.tier === 'native-fallback' ? bridge.installablePackage : bridge.packageName,
            bridgeInstallable: bridge.tier === 'native-fallback' && Boolean(bridge.installablePackage),
            capabilities: this.capabilities,
            installHint: 'npm install -g @anthropic-ai/claude-code',
            loginHint: 'claude login',
            probedAt: new Date().toISOString(),
            latencyMs: Date.now() - t0,
        };
    }
    async run(input) {
        if (!this.preferNative && this.bridgeRuntime) {
            const bridge = await this.bridgeRuntime.resolve('claude');
            if (bridge.tier === 'bundled-acp' || bridge.tier === 'managed-acp') {
                return runViaAcp({ command: process.execPath, args: [bridge.entryPath], bridgeTier: bridge.tier }, input);
            }
        }
        return this.runNativeStreamJson(input);
    }
    async runNativeStreamJson(input) {
        const args = buildClaudeCliArgs({
            prompt: input.prompt,
            permissionMode: input.permissionMode,
            resumeSessionId: input.resumeSessionId,
            model: input.model,
        });
        // Real `claude -p` blocks waiting for stdin EOF if stdin is a pipe; only keep stdin piped
        // for mock `.mjs` test fixtures that exercise inline stdin permission_request/response.
        const needsStdinPipe = input.permissionMode === 'approve' && this.binary.endsWith('.mjs');
        const child = spawn(this.binary, args, {
            cwd: input.cwd,
            env: input.env,
            stdio: [needsStdinPipe ? 'pipe' : 'ignore', 'pipe', 'pipe'],
            detached: process.platform !== 'win32',
        });
        let localSessionId = input.resumeSessionId;
        let model = input.model;
        let finalSummary = '';
        let errorMsg;
        let errorCode;
        let fastFailedInTest = false;
        const metrics = {};
        const toolStartTimes = new Map();
        const textAccumulator = [];
        let startedEmitted = false;
        const stderrChunks = [];
        // Serialized queue so async approval requests stay ordered with NDJSON lines
        let lineChain = Promise.resolve();
        const parser = new NdjsonLineParser((obj, rawLine) => {
            input.onRawLine?.('stdout', rawLine);
            lineChain = lineChain.then(() => this.handleStreamEvent(obj, {
                input,
                childStdin: child.stdin ?? undefined,
                toolStartTimes,
                textAccumulator,
                onStarted: (sid, mdl) => {
                    if (sid)
                        localSessionId = sid;
                    if (mdl)
                        model = mdl;
                    if (!startedEmitted) {
                        startedEmitted = true;
                        input.emit({ type: 'run.started', localSessionId, model, bridgeTier: 'native-fallback' });
                    }
                },
                onApiRetry: (attempt, status, errName) => {
                    const isAuthStatus = status === 401 || status === 403;
                    if (isAuthStatus) {
                        errorCode = 'AUTH_REQUIRED';
                        errorMsg = `Claude API 鉴权失败（HTTP ${status}），请检查 ANTHROPIC_API_KEY 或重新登录`;
                    }
                    else {
                        const detail = status ? `HTTP ${status}` : (errName || 'network/endpoint error');
                        errorMsg = `Claude API 请求失败（${detail}，重试第 ${attempt} 次），请检查网络代理、API Endpoint 或账号状态`;
                    }
                    if (input.runId.startsWith('test_') && (isAuthStatus || attempt >= 2)) {
                        fastFailedInTest = true;
                        void killProcessTree(child.pid);
                    }
                },
                onResult: (summary, usage, sid, err, code) => {
                    if (summary)
                        finalSummary = summary;
                    if (sid)
                        localSessionId = sid;
                    if (usage.inputTokens !== undefined)
                        metrics.inputTokens = usage.inputTokens;
                    if (usage.outputTokens !== undefined)
                        metrics.outputTokens = usage.outputTokens;
                    if (usage.costUsd !== undefined)
                        metrics.costUsd = usage.costUsd;
                    if (err)
                        errorMsg = err;
                    if (code)
                        errorCode = code;
                },
            }));
        }, (rawLine) => {
            input.onRawLine?.('stdout', rawLine);
        });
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
                error: `Failed to spawn Claude CLI (${this.binary}): ${exitResult.spawnErr.message}`,
                errorCode: 'SPAWN_FAILED',
            };
        }
        if (input.signal.aborted && !fastFailedInTest) {
            return {
                status: 'aborted',
                summary: finalSummary || textAccumulator.join('').trim(),
                localSessionId,
                model,
                metrics,
            };
        }
        const stderrText = stderrChunks.join('').trim();
        if (!errorCode && isAuthErrorText(`${errorMsg ?? ''}\n${stderrText}`)) {
            errorCode = 'AUTH_REQUIRED';
        }
        const ok = exitResult.code === 0 && !errorMsg && !fastFailedInTest;
        return {
            status: ok ? 'completed' : 'failed',
            summary: finalSummary || textAccumulator.join('').trim(),
            error: ok ? undefined : (errorMsg || stderrText || `Claude CLI exited with code ${exitResult.code ?? exitResult.signal}`),
            errorCode: ok ? undefined : errorCode,
            localSessionId,
            model,
            metrics,
        };
    }
    async handleStreamEvent(obj, ctx) {
        const type = String(obj.type ?? '');
        if (type === 'system' && obj.subtype === 'init') {
            ctx.onStarted(typeof obj.session_id === 'string' ? obj.session_id : undefined, typeof obj.model === 'string' ? obj.model : undefined);
            return;
        }
        if (type === 'system' && obj.subtype === 'api_retry') {
            const attempt = typeof obj.attempt === 'number' ? obj.attempt : 1;
            const errorStatus = typeof obj.error_status === 'number' ? obj.error_status : null;
            const errorName = typeof obj.error === 'string' ? obj.error : 'unknown';
            ctx.onApiRetry?.(attempt, errorStatus, errorName);
            return;
        }
        // Inline permission prompt protocol (when bridged via --permission-prompt-tool or mock fixture)
        if (type === 'permission_request') {
            const action = obj.action === 'run_command' ? 'run_command' : obj.action === 'outside_cwd' ? 'outside_cwd' : 'write_file';
            const summary = typeof obj.summary === 'string' ? obj.summary : 'Permission requested';
            const detail = typeof obj.detail === 'string' ? obj.detail : summary;
            const decision = await ctx.input.requestApproval({ action, summary, detail });
            try {
                ctx.childStdin?.write(`${JSON.stringify({ type: 'permission_response', id: obj.id, decision: decision.decision, reason: decision.reason })}\n`);
            }
            catch {
                // Ignore closed stdin
            }
            return;
        }
        if (type === 'assistant') {
            const message = obj.message;
            if (message?.model) {
                ctx.onStarted(typeof obj.session_id === 'string' ? obj.session_id : undefined, message.model);
            }
            const blocks = Array.isArray(message?.content) ? message.content : [];
            for (const rawBlock of blocks) {
                if (!rawBlock || typeof rawBlock !== 'object')
                    continue;
                const block = rawBlock;
                if (block.type === 'thinking' && typeof block.thinking === 'string') {
                    ctx.input.emit({ type: 'thinking', text: block.thinking });
                }
                else if (block.type === 'text' && typeof block.text === 'string') {
                    ctx.textAccumulator.push(block.text);
                    ctx.input.emit({ type: 'message.delta', text: block.text });
                }
                else if (block.type === 'tool_use') {
                    const callId = typeof block.id === 'string' ? block.id : `tool_${Date.now()}`;
                    const name = typeof block.name === 'string' ? block.name : 'tool';
                    ctx.toolStartTimes.set(callId, Date.now());
                    const inputObj = block.input;
                    const targetPath = typeof inputObj?.file_path === 'string'
                        ? inputObj.file_path
                        : typeof inputObj?.command === 'string'
                            ? inputObj.command
                            : undefined;
                    const title = targetPath ? `${name}: ${targetPath}` : name;
                    ctx.input.emit({
                        type: 'tool.start',
                        callId,
                        kind: mapClaudeToolKind(name),
                        title,
                        inputPreview: inputObj ? JSON.stringify(inputObj) : undefined,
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
                    const started = ctx.toolStartTimes.get(callId) ?? Date.now();
                    ctx.toolStartTimes.delete(callId);
                    const contentStr = typeof block.content === 'string'
                        ? block.content
                        : Array.isArray(block.content)
                            ? block.content.map(c => (typeof c === 'object' && c && 'text' in c ? String(c.text) : JSON.stringify(c))).join('\n')
                            : '';
                    ctx.input.emit({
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
        if (type === 'file_diff' && typeof obj.path === 'string') {
            ctx.input.emit({
                type: 'file.diff',
                path: obj.path,
                additions: typeof obj.additions === 'number' ? obj.additions : 0,
                deletions: typeof obj.deletions === 'number' ? obj.deletions : 0,
                patch: typeof obj.patch === 'string' ? obj.patch : undefined,
            });
            return;
        }
        if (type === 'result') {
            const usage = obj.usage;
            const summary = typeof obj.result === 'string' ? obj.result : '';
            const isErr = obj.is_error === true || obj.subtype === 'error_during_execution';
            const costUsd = typeof obj.total_cost_usd === 'number'
                ? obj.total_cost_usd
                : typeof obj.cost_usd === 'number'
                    ? obj.cost_usd
                    : undefined;
            ctx.onResult(summary, {
                inputTokens: usage?.input_tokens,
                outputTokens: usage?.output_tokens,
                costUsd,
            }, typeof obj.session_id === 'string' ? obj.session_id : undefined, isErr ? (typeof obj.error === 'string' ? obj.error : summary || 'Claude execution error') : undefined, typeof obj.error_code === 'string' ? obj.error_code : undefined);
        }
    }
}
export async function whichBinary(cmd, signal) {
    if (cmd.includes('/') || cmd.includes('\\')) {
        return existsSync(cmd) ? cmd : undefined;
    }
    const locator = process.platform === 'win32' ? 'where' : 'which';
    try {
        const { stdout } = await execFileAsync(locator, [cmd], { signal, encoding: 'utf8' });
        const first = stdout.trim().split(/\r?\n/)[0]?.trim();
        return first && first.length > 0 ? first : undefined;
    }
    catch {
        return undefined;
    }
}
async function checkClaudeAuth(executablePath, signal, env = process.env) {
    if (env.ANTHROPIC_API_KEY?.trim())
        return true;
    try {
        const { stdout } = await execFileAsync(executablePath, ['auth', 'status'], { signal, encoding: 'utf8', env });
        if (/not logged in|"loggedIn"\s*:\s*false|\bfalse\b/i.test(stdout) || isAuthErrorText(stdout)) {
            return false;
        }
        if (/logged in|authenticated|"loggedIn"\s*:\s*true|\btrue\b/i.test(stdout)) {
            return true;
        }
    }
    catch (err) {
        const e = err;
        const combined = `${e?.stdout ?? ''}\n${e?.stderr ?? ''}`;
        if (/not logged in|"loggedIn"\s*:\s*false|unauthenticated/i.test(combined) || isAuthErrorText(combined)) {
            return false;
        }
        // Older Claude CLI versions may not support `auth status`; fall back to directory check
    }
    return existsSync(join(homedir(), '.claude'));
}
//# sourceMappingURL=claude.js.map