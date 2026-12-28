import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { killProcessTree, NdjsonLineParser } from './base.js';
import { whichBinary } from './claude.js';
const execFileAsync = promisify(execFile);
function mapDoubaoToolKind(name) {
    const n = name.toLowerCase();
    if (n.includes('read') || n.includes('view'))
        return 'read';
    if (n.includes('edit') || n.includes('write'))
        return 'edit';
    if (n.includes('shell') || n.includes('bash') || n.includes('exec'))
        return 'shell';
    if (n.includes('search') || n.includes('grep') || n.includes('web'))
        return 'search';
    return 'other';
}
export function buildDoubaoCliArgs(input) {
    const args = [];
    if (input.platform === 'headless') {
        args.push('--platform', 'headless');
    }
    if (input.resumeSessionId) {
        args.push('--resume', input.resumeSessionId);
    }
    if (input.model) {
        args.push('--model', input.model);
    }
    args.push('-p', input.prompt);
    return args;
}
/**
 * ByteDance Doubao CLI (豆包, `@bytedance/doubao-cli`) adapter.
 *
 * Supports both structured NDJSON events (when emitted by newer Doubao CLI / bridge builds)
 * and resilient plain-text streaming fallback (for standard `doubao -p` text output).
 */
export class DoubaoAdapter {
    id = 'doubao';
    displayName = '豆包 (Doubao CLI)';
    capabilities = {
        streaming: true,
        resume: true,
        approvalBridge: true,
        readonlySandbox: false,
    };
    binary;
    platform;
    constructor(options = {}) {
        this.binary = options.binary;
        this.platform = options.platform ?? (process.env.DOUBAO_PLATFORM === 'headless' ? 'headless' : 'default');
    }
    async resolveBinary(signal) {
        if (this.binary)
            return whichBinary(this.binary, signal);
        return (await whichBinary('doubao', signal)) ?? (await whichBinary('doubao-cli', signal));
    }
    async probe(signal) {
        const t0 = Date.now();
        const executablePath = await this.resolveBinary(signal);
        if (!executablePath) {
            return {
                id: this.id,
                displayName: this.displayName,
                state: 'not-installed',
                bridgeTier: 'native-fallback',
                capabilities: this.capabilities,
                installHint: 'npm install -g @bytedance/doubao-cli --foreground-scripts',
                loginHint: 'doubao login',
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        let version;
        try {
            const { stdout } = await execFileAsync(executablePath, ['--version'], { signal, encoding: 'utf8' });
            version = stdout.trim().split(/\s+/).pop() || stdout.trim();
        }
        catch (err) {
            return {
                id: this.id,
                displayName: this.displayName,
                state: 'unavailable',
                executablePath,
                bridgeTier: 'native-fallback',
                capabilities: this.capabilities,
                diagnostic: signal.aborted ? 'Probe timed out (> 5000ms)' : (err instanceof Error ? err.message : String(err)),
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        const authenticated = await checkDoubaoAuth(executablePath, signal);
        return {
            id: this.id,
            displayName: this.displayName,
            state: authenticated ? 'ready' : 'needs-auth',
            executablePath,
            version,
            defaultModel: 'doubao-seed-code',
            bridgeTier: 'native-fallback',
            capabilities: this.capabilities,
            installHint: 'npm install -g @bytedance/doubao-cli --foreground-scripts',
            loginHint: 'doubao login',
            probedAt: new Date().toISOString(),
            latencyMs: Date.now() - t0,
        };
    }
    async run(input) {
        const bin = await this.resolveBinary(input.signal);
        if (!bin) {
            return {
                status: 'failed',
                summary: '',
                error: 'Doubao CLI not found. Install with `npm install -g @bytedance/doubao-cli --foreground-scripts`.',
                errorCode: 'SPAWN_FAILED',
            };
        }
        const args = buildDoubaoCliArgs({
            prompt: input.prompt,
            permissionMode: input.permissionMode,
            resumeSessionId: input.resumeSessionId,
            model: input.model,
            platform: this.platform,
        });
        const child = spawn(bin, args, {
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
        const toolStarts = new Map();
        const textParts = [];
        let startedEmitted = false;
        const stderrChunks = [];
        let lineChain = Promise.resolve();
        const ensureStarted = () => {
            if (!startedEmitted) {
                startedEmitted = true;
                input.emit({ type: 'run.started', localSessionId, model, bridgeTier: 'native-fallback' });
            }
        };
        const parser = new NdjsonLineParser((obj, rawLine) => {
            input.onRawLine?.('stdout', rawLine);
            lineChain = lineChain.then(async () => {
                const type = String(obj.type ?? '');
                if (type === 'system' || type === 'session.started') {
                    if (typeof obj.session_id === 'string')
                        localSessionId = obj.session_id;
                    if (typeof obj.model === 'string')
                        model = obj.model;
                    ensureStarted();
                    return;
                }
                ensureStarted();
                if (type === 'permission_request') {
                    const decision = await input.requestApproval({
                        action: obj.action === 'run_command' ? 'run_command' : 'write_file',
                        summary: typeof obj.summary === 'string' ? obj.summary : 'Doubao permission request',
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
                if (type === 'thinking' && typeof obj.text === 'string') {
                    input.emit({ type: 'thinking', text: obj.text });
                    return;
                }
                if (type === 'tool.start' || type === 'tool_call') {
                    const callId = typeof obj.callId === 'string' ? obj.callId : typeof obj.call_id === 'string' ? obj.call_id : `db_tool_${Date.now()}`;
                    toolStarts.set(callId, Date.now());
                    const name = typeof obj.title === 'string' ? obj.title : typeof obj.tool === 'string' ? obj.tool : 'tool';
                    input.emit({
                        type: 'tool.start',
                        callId,
                        kind: mapDoubaoToolKind(name),
                        title: name,
                        inputPreview: obj.input ? JSON.stringify(obj.input) : undefined,
                    });
                    return;
                }
                if (type === 'tool.end' || type === 'tool_result') {
                    const callId = typeof obj.callId === 'string' ? obj.callId : typeof obj.call_id === 'string' ? obj.call_id : '';
                    const started = toolStarts.get(callId) ?? Date.now();
                    toolStarts.delete(callId);
                    input.emit({
                        type: 'tool.end',
                        callId,
                        ok: obj.ok !== false && obj.is_error !== true,
                        durationMs: typeof obj.durationMs === 'number' ? obj.durationMs : Math.max(0, Date.now() - started),
                        outputPreview: typeof obj.output === 'string' ? obj.output : typeof obj.outputPreview === 'string' ? obj.outputPreview : undefined,
                    });
                    return;
                }
                if ((type === 'message.delta' || type === 'assistant') && typeof obj.text === 'string') {
                    textParts.push(obj.text);
                    input.emit({ type: 'message.delta', text: obj.text });
                    return;
                }
                if (type === 'result') {
                    if (typeof obj.session_id === 'string')
                        localSessionId = obj.session_id;
                    if (typeof obj.result === 'string')
                        finalSummary = obj.result;
                    if (obj.is_error === true) {
                        errorMsg = typeof obj.error === 'string' ? obj.error : 'Doubao execution error';
                        if (typeof obj.error_code === 'string')
                            errorCode = obj.error_code;
                    }
                }
            });
        }, (rawLine) => {
            input.onRawLine?.('stdout', rawLine);
            ensureStarted();
            textParts.push(rawLine);
            input.emit({ type: 'message.delta', text: `${rawLine}\n` });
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
                error: `Failed to spawn Doubao CLI (${bin}): ${exitResult.spawnErr.message}`,
                errorCode: 'SPAWN_FAILED',
            };
        }
        if (input.signal.aborted) {
            return { status: 'aborted', summary: finalSummary || textParts.join('\n').trim(), localSessionId, model, metrics };
        }
        const stderrText = stderrChunks.join('').trim();
        if (!errorCode && /not logged in|unauthorized|please login|auth required|登录/i.test(stderrText)) {
            errorCode = 'AUTH_REQUIRED';
        }
        const ok = exitResult.code === 0 && !errorMsg;
        return {
            status: ok ? 'completed' : 'failed',
            summary: finalSummary || textParts.join('\n').trim(),
            error: ok ? undefined : (errorMsg || stderrText || `Doubao CLI exited with code ${exitResult.code ?? exitResult.signal}`),
            errorCode: ok ? undefined : errorCode,
            localSessionId,
            model,
            metrics,
        };
    }
}
async function checkDoubaoAuth(executablePath, signal) {
    if (process.env.DOUBAO_API_KEY || process.env.ARK_API_KEY)
        return true;
    try {
        const { stdout } = await execFileAsync(executablePath, ['status'], { signal, encoding: 'utf8' });
        if (/logged in|authenticated|已登录/i.test(stdout) && !/not logged in|未登录/i.test(stdout)) {
            return true;
        }
    }
    catch {
        // Fall back to local state directory check (never reading credentials)
    }
    const home = homedir();
    return existsSync(join(home, '.doubao'));
}
//# sourceMappingURL=doubao.js.map