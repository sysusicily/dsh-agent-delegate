import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { killProcessTree, NdjsonLineParser } from './base.js';
import { whichBinary } from './claude.js';
const execFileAsync = promisify(execFile);
export function buildAntigravityCliArgs(input) {
    const policy = input.permissionMode === 'readonly' ? 'readonly' : input.permissionMode === 'auto' ? 'auto' : 'review';
    const args = ['chat', '--json', '--cwd', input.cwd, '--permission', policy];
    if (input.resumeSessionId) {
        args.push('--conversation', input.resumeSessionId);
    }
    if (input.model) {
        args.push('--model', input.model);
    }
    args.push(input.prompt);
    return args;
}
function mapAgyToolKind(kind) {
    const k = kind.toLowerCase();
    if (k.includes('read'))
        return 'read';
    if (k.includes('edit') || k.includes('write'))
        return 'edit';
    if (k.includes('command') || k.includes('shell'))
        return 'shell';
    if (k.includes('search') || k.includes('web'))
        return 'search';
    if (k.includes('mcp'))
        return 'mcp';
    return 'other';
}
export class AntigravityAdapter {
    id = 'antigravity';
    displayName = 'Antigravity';
    capabilities = {
        streaming: true,
        resume: true,
        approvalBridge: true,
        readonlySandbox: true,
    };
    binary;
    httpEndpoint;
    preferHttp;
    constructor(options = {}) {
        this.binary = options.binary ?? 'agy';
        this.httpEndpoint = options.httpEndpoint ?? process.env.AGY_CONVERSATIONS_URL;
        this.preferHttp = options.preferHttp ?? false;
    }
    async probe(signal) {
        const t0 = Date.now();
        const executablePath = await whichBinary(this.binary, signal);
        if (!executablePath && !this.httpEndpoint) {
            return {
                id: this.id,
                displayName: this.displayName,
                state: 'not-installed',
                bridgeTier: 'native-fallback',
                capabilities: this.capabilities,
                installHint: 'Install Antigravity Desktop / agy CLI',
                loginHint: 'agy login',
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        if (executablePath && !this.preferHttp) {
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
            const authStatus = await checkAgyAuth(executablePath, signal);
            return {
                id: this.id,
                displayName: this.displayName,
                state: authStatus,
                executablePath,
                version,
                defaultModel: 'gemini-3-pro',
                bridgeTier: 'native-fallback',
                capabilities: this.capabilities,
                installHint: 'Install Antigravity Desktop / agy CLI',
                loginHint: 'agy login',
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        // Local Conversations HTTP+JSON endpoint check
        try {
            const res = await fetch(`${this.httpEndpoint}/health`, { signal });
            return {
                id: this.id,
                displayName: this.displayName,
                state: res.ok ? 'ready' : res.status === 401 ? 'needs-auth' : 'unavailable',
                executablePath: this.httpEndpoint,
                defaultModel: 'gemini-3-pro',
                bridgeTier: 'managed-acp',
                capabilities: this.capabilities,
                loginHint: 'Sign in inside Antigravity Desktop',
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        catch {
            return {
                id: this.id,
                displayName: this.displayName,
                state: 'unavailable',
                executablePath: this.httpEndpoint,
                bridgeTier: 'native-fallback',
                capabilities: this.capabilities,
                diagnostic: 'Antigravity local endpoint is unreachable',
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
    }
    async run(input) {
        const executablePath = await whichBinary(this.binary, input.signal);
        if (this.httpEndpoint && (this.preferHttp || !executablePath)) {
            return this.runViaHttpConversationsApi(input, this.httpEndpoint);
        }
        // Fast preflight check (<500ms) for AUTH_REQUIRED if running CLI
        if (executablePath) {
            const preflight = new AbortController();
            const preTimer = setTimeout(() => preflight.abort(), 450);
            try {
                const authState = await checkAgyAuth(executablePath, preflight.signal);
                if (authState === 'needs-auth') {
                    return {
                        status: 'failed',
                        summary: '',
                        error: 'Antigravity CLI is not logged in. Run `agy login` or sign in to Antigravity Desktop.',
                        errorCode: 'AUTH_REQUIRED',
                    };
                }
            }
            finally {
                clearTimeout(preTimer);
            }
        }
        return this.runViaCli(input, executablePath ?? this.binary);
    }
    /**
     * Tier-1 Local Antigravity Conversations HTTP+JSON / SSE transport.
     */
    async runViaHttpConversationsApi(input, baseUrl) {
        const endpoint = baseUrl.replace(/\/+$/, '');
        const policy = input.permissionMode === 'readonly' ? 'readonly' : input.permissionMode === 'auto' ? 'auto' : 'review';
        const url = input.resumeSessionId
            ? `${endpoint}/conversations/${encodeURIComponent(input.resumeSessionId)}/messages`
            : `${endpoint}/conversations`;
        let conversationId = input.resumeSessionId;
        let model = input.model;
        const textParts = [];
        const toolStarts = new Map();
        let errorMsg;
        let errorCode;
        const handleEventObj = async (obj) => {
            const type = String(obj.type ?? '');
            if (type === 'conversation.started' || type === 'system') {
                if (typeof obj.conversationId === 'string')
                    conversationId = obj.conversationId;
                if (typeof obj.model === 'string')
                    model = obj.model;
                input.emit({ type: 'run.started', localSessionId: conversationId, model, bridgeTier: 'managed-acp' });
            }
            else if (type === 'thinking' && typeof obj.text === 'string') {
                input.emit({ type: 'thinking', text: obj.text });
            }
            else if (type === 'tool.start') {
                const callId = typeof obj.callId === 'string' ? obj.callId : `agy_http_${Date.now()}`;
                toolStarts.set(callId, Date.now());
                input.emit({
                    type: 'tool.start',
                    callId,
                    kind: mapAgyToolKind(String(obj.kind ?? 'other')),
                    title: typeof obj.title === 'string' ? obj.title : 'Antigravity tool',
                    inputPreview: typeof obj.inputPreview === 'string' ? obj.inputPreview : undefined,
                });
            }
            else if (type === 'tool.end') {
                const callId = typeof obj.callId === 'string' ? obj.callId : '';
                const started = toolStarts.get(callId) ?? Date.now();
                toolStarts.delete(callId);
                input.emit({
                    type: 'tool.end',
                    callId,
                    ok: obj.ok !== false,
                    durationMs: typeof obj.durationMs === 'number' ? obj.durationMs : Math.max(0, Date.now() - started),
                    outputPreview: typeof obj.outputPreview === 'string' ? obj.outputPreview : undefined,
                });
            }
            else if (type === 'artifact' && typeof obj.path === 'string') {
                textParts.push(`Artifact: ${obj.path}`);
                input.emit({ type: 'message.delta', text: `\nArtifact: ${obj.path}\n` });
            }
            else if (type === 'message.delta' && typeof obj.text === 'string') {
                textParts.push(obj.text);
                input.emit({ type: 'message.delta', text: obj.text });
            }
            else if (type === 'error') {
                errorMsg = typeof obj.message === 'string' ? obj.message : 'Antigravity HTTP error';
                if (typeof obj.code === 'string')
                    errorCode = obj.code;
            }
            else if (type === 'result') {
                if (typeof obj.conversationId === 'string')
                    conversationId = obj.conversationId;
                if (typeof obj.summary === 'string' && obj.summary.length > 0)
                    textParts.push(obj.summary);
                if (typeof obj.error === 'string')
                    errorMsg = obj.error;
                if (typeof obj.errorCode === 'string')
                    errorCode = obj.errorCode;
            }
        };
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json', accept: 'text/event-stream, application/json' },
                body: JSON.stringify({
                    prompt: input.prompt,
                    cwd: input.cwd,
                    permission: policy,
                    model: input.model,
                }),
                signal: input.signal,
            });
            if (res.status === 401 || res.status === 403) {
                return {
                    status: 'failed',
                    summary: '',
                    error: 'Antigravity local Conversations API requires authentication.',
                    errorCode: 'AUTH_REQUIRED',
                };
            }
            if (!res.ok) {
                const bodyText = await res.text().catch(() => '');
                return {
                    status: 'failed',
                    summary: '',
                    error: `Antigravity HTTP API returned ${res.status}: ${bodyText.slice(0, 300)}`,
                };
            }
            const contentType = res.headers.get('content-type') ?? '';
            if (contentType.includes('text/event-stream') && res.body) {
                const reader = res.body.getReader();
                const decoder = new TextDecoder('utf-8');
                let buf = '';
                while (true) {
                    const { done, value } = await reader.read();
                    if (done)
                        break;
                    buf += decoder.decode(value, { stream: true });
                    let nl = buf.indexOf('\n');
                    while (nl !== -1) {
                        const rawLine = buf.slice(0, nl).replace(/\r$/, '');
                        buf = buf.slice(nl + 1);
                        if (rawLine.startsWith('data:')) {
                            const payload = rawLine.slice(5).trim();
                            input.onRawLine?.('stdout', payload);
                            if (payload && payload !== '[DONE]') {
                                try {
                                    const parsed = JSON.parse(payload);
                                    await handleEventObj(parsed);
                                }
                                catch {
                                    // Ignore non-JSON SSE keepalive comments
                                }
                            }
                        }
                        nl = buf.indexOf('\n');
                    }
                }
            }
            else {
                const json = (await res.json());
                input.onRawLine?.('stdout', JSON.stringify(json));
                if (typeof json.conversationId === 'string')
                    conversationId = json.conversationId;
                input.emit({ type: 'run.started', localSessionId: conversationId, model, bridgeTier: 'managed-acp' });
                if (typeof json.summary === 'string') {
                    textParts.push(json.summary);
                    input.emit({ type: 'message.delta', text: json.summary });
                }
            }
            if (input.signal.aborted) {
                return { status: 'aborted', summary: textParts.join('\n').trim(), localSessionId: conversationId, model };
            }
            return {
                status: errorMsg ? 'failed' : 'completed',
                summary: textParts.join('\n').trim(),
                error: errorMsg,
                errorCode,
                localSessionId: conversationId,
                model,
            };
        }
        catch (err) {
            if (input.signal.aborted) {
                return { status: 'aborted', summary: textParts.join('\n').trim(), localSessionId: conversationId, model };
            }
            return {
                status: 'failed',
                summary: textParts.join('\n').trim(),
                error: err instanceof Error ? err.message : String(err),
                localSessionId: conversationId,
            };
        }
    }
    async runViaCli(input, executable) {
        const args = buildAntigravityCliArgs({
            prompt: input.prompt,
            cwd: input.cwd,
            permissionMode: input.permissionMode,
            resumeSessionId: input.resumeSessionId,
            model: input.model,
        });
        const child = spawn(executable, args, {
            cwd: input.cwd,
            env: input.env,
            stdio: ['pipe', 'pipe', 'pipe'],
            detached: process.platform !== 'win32',
        });
        let conversationId = input.resumeSessionId;
        let model = input.model;
        const textParts = [];
        const toolStarts = new Map();
        const metrics = {};
        let errorMsg;
        let errorCode;
        const stderrChunks = [];
        let lineChain = Promise.resolve();
        const parser = new NdjsonLineParser((obj, rawLine) => {
            input.onRawLine?.('stdout', rawLine);
            lineChain = lineChain.then(async () => {
                const type = String(obj.type ?? '');
                if (type === 'conversation.started' || type === 'system') {
                    if (typeof obj.conversationId === 'string')
                        conversationId = obj.conversationId;
                    if (typeof obj.model === 'string')
                        model = obj.model;
                    input.emit({ type: 'run.started', localSessionId: conversationId, model, bridgeTier: 'native-fallback' });
                    return;
                }
                if (type === 'thinking' && typeof obj.text === 'string') {
                    input.emit({ type: 'thinking', text: obj.text });
                    return;
                }
                if (type === 'tool.start') {
                    const callId = typeof obj.callId === 'string' ? obj.callId : `agy_tool_${Date.now()}`;
                    toolStarts.set(callId, Date.now());
                    input.emit({
                        type: 'tool.start',
                        callId,
                        kind: mapAgyToolKind(String(obj.kind ?? 'other')),
                        title: typeof obj.title === 'string' ? obj.title : 'Antigravity tool',
                        inputPreview: typeof obj.inputPreview === 'string' ? obj.inputPreview : undefined,
                    });
                    return;
                }
                if (type === 'tool.end') {
                    const callId = typeof obj.callId === 'string' ? obj.callId : '';
                    const started = toolStarts.get(callId) ?? Date.now();
                    toolStarts.delete(callId);
                    input.emit({
                        type: 'tool.end',
                        callId,
                        ok: obj.ok !== false,
                        durationMs: typeof obj.durationMs === 'number' ? obj.durationMs : Math.max(0, Date.now() - started),
                        outputPreview: typeof obj.outputPreview === 'string' ? obj.outputPreview : undefined,
                    });
                    return;
                }
                if (type === 'artifact' && typeof obj.path === 'string') {
                    textParts.push(`Artifact: ${obj.path}`);
                    input.emit({ type: 'message.delta', text: `\nArtifact: ${obj.path}\n` });
                    return;
                }
                if (type === 'message.delta' && typeof obj.text === 'string') {
                    textParts.push(obj.text);
                    input.emit({ type: 'message.delta', text: obj.text });
                    return;
                }
                if (type === 'permission_request') {
                    const decision = await input.requestApproval({
                        action: obj.action === 'run_command' ? 'run_command' : 'write_file',
                        summary: typeof obj.summary === 'string' ? obj.summary : 'Antigravity approval',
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
                if (type === 'error') {
                    errorMsg = typeof obj.message === 'string' ? obj.message : 'Antigravity error';
                    if (typeof obj.code === 'string')
                        errorCode = obj.code;
                    return;
                }
                if (type === 'result') {
                    if (typeof obj.conversationId === 'string')
                        conversationId = obj.conversationId;
                    if (typeof obj.summary === 'string' && obj.summary.length > 0)
                        textParts.push(obj.summary);
                    if (obj.errorCode && typeof obj.errorCode === 'string')
                        errorCode = obj.errorCode;
                    if (obj.error && typeof obj.error === 'string')
                        errorMsg = obj.error;
                }
            });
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
                error: `Failed to spawn Antigravity CLI (${this.binary}): ${exitResult.spawnErr.message}`,
                errorCode: 'SPAWN_FAILED',
            };
        }
        if (input.signal.aborted) {
            return { status: 'aborted', summary: textParts.join('\n').trim(), localSessionId: conversationId, model, metrics };
        }
        const stderrText = stderrChunks.join('').trim();
        if (!errorCode && /AUTH_REQUIRED|not logged in|unauthorized|please login/i.test(`${stderrText} ${errorMsg ?? ''}`)) {
            errorCode = 'AUTH_REQUIRED';
        }
        const ok = exitResult.code === 0 && !errorMsg;
        return {
            status: ok ? 'completed' : 'failed',
            summary: textParts.join('\n').trim(),
            error: ok ? undefined : (errorMsg || stderrText || `Antigravity CLI exited with code ${exitResult.code ?? exitResult.signal}`),
            errorCode: ok ? undefined : errorCode,
            localSessionId: conversationId,
            model,
            metrics,
        };
    }
}
async function checkAgyAuth(executablePath, signal) {
    try {
        const { stdout } = await execFileAsync(executablePath, ['auth', 'status'], { signal, encoding: 'utf8' });
        if (/AUTH_REQUIRED|not logged in|unauthenticated|false/i.test(stdout)) {
            return 'needs-auth';
        }
        return 'ready';
    }
    catch (err) {
        const out = err && typeof err === 'object' && 'stdout' in err ? String(err.stdout ?? '') : '';
        const stderr = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr ?? '') : '';
        if (/AUTH_REQUIRED|not logged in|unauthenticated/i.test(`${out} ${stderr}`)) {
            return 'needs-auth';
        }
        return 'ready';
    }
}
//# sourceMappingURL=antigravity.js.map