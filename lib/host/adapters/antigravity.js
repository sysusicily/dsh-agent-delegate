import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { buildSanitizedEnv } from '../sandbox.js';
import { isAuthErrorText, killProcessTree, NdjsonLineParser } from './base.js';
import { whichBinary } from './claude.js';
const execFileAsync = promisify(execFile);
export function buildAntigravityCliArgs(input) {
    const mode = input.permissionMode === 'readonly' ? 'plan' : input.permissionMode === 'auto' ? 'auto' : 'accept-edits';
    const args = ['-p', input.prompt, '--output-format', 'stream-json', '--mode', mode];
    if (input.permissionMode === 'auto') {
        args.push('--dangerously-skip-permissions');
    }
    if (input.resumeSessionId) {
        args.push('--conversation', input.resumeSessionId);
    }
    if (input.model) {
        args.push('--model', input.model);
    }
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
            const authStatus = await checkAgyAuth(executablePath, signal, buildSanitizedEnv(this.id, process.env));
            return {
                id: this.id,
                displayName: this.displayName,
                state: authStatus,
                executablePath,
                version,
                defaultModel: 'gemini-3-pro',
                bridgeTier: 'native-fallback',
                capabilities: this.capabilities,
                diagnostic: authStatus === 'needs-auth' ? 'Antigravity 未登录或凭证已过期，请执行 `agy login`' : undefined,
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
                const authState = await checkAgyAuth(executablePath, preflight.signal, input.env);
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
            stdio: ['ignore', 'pipe', 'pipe'],
            detached: process.platform !== 'win32',
        });
        let conversationId = input.resumeSessionId;
        let model = input.model;
        const textParts = [];
        const toolStarts = new Map();
        const metrics = {};
        let errorMsg;
        let errorCode;
        let startedEmitted = false;
        const stderrChunks = [];
        let lineChain = Promise.resolve();
        const applyUsage = (usage) => {
            if (!usage || typeof usage !== 'object')
                return;
            const u = usage;
            if (typeof u.input_tokens === 'number')
                metrics.inputTokens = u.input_tokens;
            if (typeof u.output_tokens === 'number')
                metrics.outputTokens = u.output_tokens;
        };
        const parser = new NdjsonLineParser((obj, rawLine) => {
            input.onRawLine?.('stdout', rawLine);
            lineChain = lineChain.then(async () => {
                // Real `agy --output-format stream-json` schema (`event: "init" | "step_update" | "result" | "error"`)
                const evName = typeof obj.event === 'string' ? obj.event : '';
                if (evName === 'init') {
                    if (typeof obj.conversation_id === 'string')
                        conversationId = obj.conversation_id;
                    const initObj = obj.init;
                    if (typeof initObj?.model === 'string')
                        model = initObj.model;
                    if (!startedEmitted) {
                        startedEmitted = true;
                        input.emit({ type: 'run.started', localSessionId: conversationId, model, bridgeTier: 'native-fallback' });
                    }
                    return;
                }
                if (evName === 'step_update') {
                    const su = obj.step_update;
                    if (!su)
                        return;
                    if (typeof su.conversation_id === 'string')
                        conversationId = su.conversation_id;
                    if (!startedEmitted) {
                        startedEmitted = true;
                        input.emit({ type: 'run.started', localSessionId: conversationId, model, bridgeTier: 'native-fallback' });
                    }
                    applyUsage(su.usage);
                    const stepType = String(su.step_type ?? '');
                    const state = String(su.state ?? '');
                    if (stepType === 'agent_response') {
                        const delta = typeof su.text_delta === 'string' ? su.text_delta : typeof su.text === 'string' ? su.text : '';
                        if (delta) {
                            textParts.push(delta);
                            input.emit({ type: 'message.delta', text: delta });
                        }
                        return;
                    }
                    if (stepType === 'thinking' || typeof su.thinking_delta === 'string') {
                        const thought = typeof su.thinking_delta === 'string' ? su.thinking_delta : typeof su.text_delta === 'string' ? su.text_delta : '';
                        if (thought)
                            input.emit({ type: 'thinking', text: thought });
                        return;
                    }
                    if (stepType && stepType !== 'user_input') {
                        const callId = typeof su.call_id === 'string'
                            ? su.call_id
                            : `agy_step_${typeof su.step_index === 'number' ? su.step_index : Date.now()}`;
                        const title = typeof su.tool_name === 'string' ? su.tool_name : stepType;
                        if (!toolStarts.has(callId)) {
                            toolStarts.set(callId, Date.now());
                            input.emit({
                                type: 'tool.start',
                                callId,
                                kind: mapAgyToolKind(title),
                                title,
                            });
                        }
                        if (state === 'DONE' || state === 'ERROR' || state === 'FAILED') {
                            const started = toolStarts.get(callId) ?? Date.now();
                            toolStarts.delete(callId);
                            const durationMs = typeof su.duration_seconds === 'number'
                                ? Math.round(su.duration_seconds * 1000)
                                : Math.max(0, Date.now() - started);
                            input.emit({
                                type: 'tool.end',
                                callId,
                                ok: state === 'DONE',
                                durationMs,
                            });
                        }
                    }
                    return;
                }
                if (evName === 'result') {
                    const res = obj.result;
                    if (res) {
                        if (typeof res.conversation_id === 'string')
                            conversationId = res.conversation_id;
                        applyUsage(res.usage);
                        if (typeof res.response === 'string' && res.response.length > 0 && textParts.length === 0) {
                            textParts.push(res.response);
                            input.emit({ type: 'message.delta', text: res.response });
                        }
                        if (typeof res.status === 'string' && res.status.toUpperCase() !== 'SUCCESS') {
                            errorMsg = typeof res.error === 'string'
                                ? res.error
                                : typeof res.message === 'string'
                                    ? res.message
                                    : `Antigravity finished with status ${res.status}`;
                        }
                    }
                    return;
                }
                if (evName === 'error') {
                    const errObj = obj.error;
                    errorMsg = typeof errObj?.message === 'string'
                        ? errObj.message
                        : typeof obj.message === 'string'
                            ? obj.message
                            : 'Antigravity error';
                    if (typeof errObj?.code === 'string')
                        errorCode = errObj.code;
                    return;
                }
                // Legacy / mock NDJSON schema (`type: "conversation.started" | "thinking" | "tool.start" | "result"`)
                const type = String(obj.type ?? '');
                if (type === 'conversation.started' || type === 'system') {
                    if (typeof obj.conversationId === 'string')
                        conversationId = obj.conversationId;
                    if (typeof obj.model === 'string')
                        model = obj.model;
                    if (!startedEmitted) {
                        startedEmitted = true;
                        input.emit({ type: 'run.started', localSessionId: conversationId, model, bridgeTier: 'native-fallback' });
                    }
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
                    textParts.push(`Artifact: ${obj.path}\n`);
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
                        ;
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
            return { status: 'aborted', summary: textParts.join('').trim(), localSessionId: conversationId, model, metrics };
        }
        const stderrText = stderrChunks.join('').trim();
        if (!errorCode && isAuthErrorText(`${stderrText}\n${errorMsg ?? ''}`)) {
            errorCode = 'AUTH_REQUIRED';
        }
        const ok = exitResult.code === 0 && !errorMsg;
        return {
            status: ok ? 'completed' : 'failed',
            summary: textParts.join('').trim(),
            error: ok ? undefined : (errorMsg || stderrText || `Antigravity CLI exited with code ${exitResult.code ?? exitResult.signal}`),
            errorCode: ok ? undefined : errorCode,
            localSessionId: conversationId,
            model,
            metrics,
        };
    }
}
async function checkAgyAuth(executablePath, signal, env) {
    // Bound `agy usage` to 1800ms so remote quota fetches (~5-7s when already authenticated)
    // never trigger the outer 5000ms probe timeout, while unauthenticated CLIs fail fast.
    const subController = new AbortController();
    const onParentAbort = () => subController.abort();
    if (signal.aborted)
        subController.abort();
    else
        signal.addEventListener('abort', onParentAbort, { once: true });
    const subTimer = setTimeout(() => subController.abort(), 1800);
    subTimer.unref?.();
    const execOpts = { signal: subController.signal, encoding: 'utf8', env };
    try {
        const { stdout, stderr } = await execFileAsync(executablePath, ['usage'], execOpts);
        const combined = `${stdout}\n${stderr}`;
        if (isAuthErrorText(combined)) {
            return 'needs-auth';
        }
        return 'ready';
    }
    catch (err) {
        const out = err && typeof err === 'object' && 'stdout' in err ? String(err.stdout ?? '') : '';
        const stderr = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr ?? '') : '';
        const combined = `${out}\n${stderr}`;
        if (isAuthErrorText(combined)) {
            return 'needs-auth';
        }
        // Fall back to `auth status` only for older CLI builds that don't have `usage`
        if (/unexpected argument|unknown command|unrecognized/i.test(combined)) {
            try {
                const { stdout } = await execFileAsync(executablePath, ['auth', 'status'], { signal, encoding: 'utf8', env });
                if (isAuthErrorText(stdout) || /\bfalse\b/i.test(stdout)) {
                    return 'needs-auth';
                }
                return 'ready';
            }
            catch (authErr) {
                const aOut = authErr && typeof authErr === 'object' && 'stdout' in authErr ? String(authErr.stdout ?? '') : '';
                const aStderr = authErr && typeof authErr === 'object' && 'stderr' in authErr ? String(authErr.stderr ?? '') : '';
                if (isAuthErrorText(`${aOut}\n${aStderr}`)) {
                    return 'needs-auth';
                }
                return 'ready';
            }
        }
        // If `agy usage` hit our 1800ms sub-timeout while fetching remote quota (which only happens
        // after local auth succeeds), treat as ready; clicking 「测试」 runs full end-to-end verification.
        return 'ready';
    }
    finally {
        clearTimeout(subTimer);
        signal.removeEventListener('abort', onParentAbort);
    }
}
//# sourceMappingURL=antigravity.js.map