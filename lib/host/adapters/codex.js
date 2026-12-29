import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildSanitizedEnv } from '../sandbox.js';
import { runViaAcp } from './acp-client.js';
import { isAuthErrorText, killProcessTree, NdjsonLineParser } from './base.js';
import { whichBinary } from './claude.js';
const execFileAsync = promisify(execFile);
export function buildCodexCliArgs(input) {
    const args = input.resumeSessionId
        ? ['exec', 'resume', input.resumeSessionId, '--json']
        : ['exec', '--json', '--cd', input.cwd];
    if (input.permissionMode === 'readonly') {
        args.push('--sandbox', 'read-only');
    }
    else if (input.permissionMode === 'auto') {
        args.push('--sandbox', 'workspace-write', '--full-auto');
    }
    else {
        args.push('--ask-for-approval', 'on-request');
    }
    if (input.model) {
        args.push('--model', input.model);
    }
    args.push(input.prompt);
    return args;
}
export class CodexAdapter {
    id = 'codex';
    displayName = 'Codex (ChatGPT)';
    capabilities = {
        streaming: true,
        resume: true,
        approvalBridge: true,
        readonlySandbox: true,
    };
    binary;
    bridgeRuntime;
    preferNative;
    preferAppServer;
    constructor(options = {}) {
        this.binary = options.binary ?? 'codex';
        this.bridgeRuntime = options.bridgeRuntime;
        this.preferNative = options.preferNative ?? false;
        this.preferAppServer = options.preferAppServer ?? false;
    }
    async probe(signal) {
        const t0 = Date.now();
        const bridge = this.bridgeRuntime
            ? await this.bridgeRuntime.resolve('codex')
            : { tier: 'native-fallback', reason: 'No bridge runtime' };
        const executablePath = await whichBinary(this.binary, signal);
        if (!executablePath) {
            return {
                id: this.id,
                displayName: this.displayName,
                state: 'not-installed',
                bridgeTier: bridge.tier,
                bridgePackage: bridge.tier === 'native-fallback' ? bridge.installablePackage : bridge.packageName,
                bridgeInstallable: bridge.tier === 'native-fallback' && Boolean(bridge.installablePackage),
                capabilities: this.capabilities,
                installHint: 'npm install -g @openai/codex',
                loginHint: 'codex login',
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
                bridgeTier: bridge.tier,
                capabilities: this.capabilities,
                diagnostic: signal.aborted ? 'Probe timed out (> 5000ms)' : (err instanceof Error ? err.message : String(err)),
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        const authenticated = await checkCodexAuth(executablePath, signal, buildSanitizedEnv(this.id, process.env));
        return {
            id: this.id,
            displayName: this.displayName,
            state: authenticated ? 'ready' : 'needs-auth',
            executablePath,
            version,
            defaultModel: 'gpt-5-codex',
            bridgeTier: bridge.tier,
            bridgePackage: bridge.tier === 'native-fallback' ? bridge.installablePackage : bridge.packageName,
            bridgeInstallable: bridge.tier === 'native-fallback' && Boolean(bridge.installablePackage),
            capabilities: this.capabilities,
            installHint: 'npm install -g @openai/codex',
            loginHint: 'codex login',
            probedAt: new Date().toISOString(),
            latencyMs: Date.now() - t0,
        };
    }
    async run(input) {
        if (!this.preferNative && this.bridgeRuntime) {
            const bridge = await this.bridgeRuntime.resolve('codex');
            if (bridge.tier === 'bundled-acp' || bridge.tier === 'managed-acp') {
                return runViaAcp({ command: process.execPath, args: [bridge.entryPath], bridgeTier: bridge.tier }, input);
            }
        }
        if (this.preferAppServer || (!this.preferNative && (await this.supportsAppServer(input.signal)))) {
            const appServerOutcome = await this.runViaAppServer(input);
            if (appServerOutcome.errorCode !== 'APP_SERVER_UNAVAILABLE') {
                return appServerOutcome;
            }
        }
        return this.runNativeJsonl(input);
    }
    async supportsAppServer(signal) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 800);
        const onParentAbort = () => controller.abort();
        signal.addEventListener('abort', onParentAbort, { once: true });
        try {
            await execFileAsync(this.binary, ['app-server', '--help'], { signal: controller.signal, encoding: 'utf8' });
            return true;
        }
        catch {
            return false;
        }
        finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', onParentAbort);
        }
    }
    /**
     * Tier-1 native Codex Harness JSON-RPC 2.0 over stdio (`codex app-server`).
     * Supports persistent threads (`thread/start` / `thread/resume`), streaming turns,
     * and bidirectional approval requests (`approval/request`).
     */
    async runViaAppServer(input) {
        const child = spawn(this.binary, ['app-server'], {
            cwd: input.cwd,
            env: input.env,
            stdio: ['pipe', 'pipe', 'pipe'],
            detached: process.platform !== 'win32',
        });
        if (!child.stdin || !child.stdout) {
            await killProcessTree(child.pid);
            return { status: 'failed', summary: '', error: 'Failed to attach stdio to codex app-server', errorCode: 'APP_SERVER_UNAVAILABLE' };
        }
        let nextRpcId = 1;
        const pendingRpc = new Map();
        const textParts = [];
        const itemStarts = new Map();
        const metrics = {};
        let threadId = input.resumeSessionId;
        let model = input.model;
        let turnError;
        let turnDoneResolve;
        const turnDone = new Promise(resolve => { turnDoneResolve = resolve; });
        let turnCompleted = false;
        const sendJson = (payload) => {
            try {
                child.stdin?.write(`${JSON.stringify(payload)}\n`);
            }
            catch {
                // Ignore closed stdin
            }
        };
        const sendRequest = (method, params) => {
            const id = nextRpcId++;
            return new Promise((resolve, reject) => {
                pendingRpc.set(id, { resolve: v => resolve(v), reject });
                sendJson({ jsonrpc: '2.0', id, method, params });
            });
        };
        let notificationChain = Promise.resolve();
        const parser = new NdjsonLineParser((msg, rawLine) => {
            input.onRawLine?.('stdout', rawLine);
            // JSON-RPC response to our outbound request
            if (typeof msg.id === 'number' && !msg.method && pendingRpc.has(msg.id)) {
                const entry = pendingRpc.get(msg.id);
                pendingRpc.delete(msg.id);
                if (msg.error && typeof msg.error === 'object') {
                    const errObj = msg.error;
                    entry.reject(new Error(errObj.message ?? 'codex app-server RPC error'));
                }
                else {
                    entry.resolve(msg.result);
                }
                return;
            }
            // Inbound server request or notification
            notificationChain = notificationChain.then(async () => {
                const method = typeof msg.method === 'string' ? msg.method : '';
                const params = (msg.params && typeof msg.params === 'object' ? msg.params : {});
                if (method === 'approval/request' || method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') {
                    const action = method.includes('commandExecution') || params.action === 'run_command' ? 'run_command' : 'write_file';
                    const summary = typeof params.summary === 'string'
                        ? params.summary
                        : typeof params.command === 'string'
                            ? `Run ${params.command}`
                            : 'Codex approval request';
                    const detail = typeof params.detail === 'string'
                        ? params.detail
                        : typeof params.command === 'string'
                            ? params.command
                            : JSON.stringify(params);
                    const decision = await input.requestApproval({ action, summary, detail });
                    if (msg.id !== undefined) {
                        sendJson({
                            jsonrpc: '2.0',
                            id: msg.id,
                            result: { decision: decision.decision === 'deny' ? 'decline' : decision.decision === 'allow_all' ? 'acceptForSession' : 'accept', reason: decision.reason },
                        });
                    }
                    return;
                }
                if (method === 'item/started') {
                    const item = (params.item ?? params);
                    const itemId = String(item.id ?? `app_item_${Date.now()}`);
                    const itemType = String(item.type ?? '');
                    itemStarts.set(itemId, Date.now());
                    if (itemType === 'commandExecution' || itemType === 'command_execution') {
                        const cmd = String(item.command ?? 'shell');
                        input.emit({ type: 'tool.start', callId: itemId, kind: 'shell', title: cmd, inputPreview: cmd });
                    }
                    else if (itemType === 'fileChange' || itemType === 'file_change') {
                        input.emit({ type: 'tool.start', callId: itemId, kind: 'edit', title: `Edit ${String(item.path ?? 'file')}` });
                    }
                    return;
                }
                if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
                    textParts.push(params.delta);
                    input.emit({ type: 'message.delta', text: params.delta });
                    return;
                }
                if (method === 'item/reasoning/delta' && typeof params.delta === 'string') {
                    input.emit({ type: 'thinking', text: params.delta });
                    return;
                }
                if (method === 'item/completed') {
                    const item = (params.item ?? params);
                    const itemId = String(item.id ?? `app_item_${Date.now()}`);
                    const itemType = String(item.type ?? '');
                    const started = itemStarts.get(itemId) ?? Date.now();
                    itemStarts.delete(itemId);
                    if (itemType === 'agentMessage' || itemType === 'agent_message') {
                        if (typeof item.text === 'string' && textParts.length === 0) {
                            textParts.push(item.text);
                            input.emit({ type: 'message.delta', text: item.text });
                        }
                    }
                    else if (itemType === 'commandExecution' || itemType === 'command_execution') {
                        const exitCode = typeof item.exitCode === 'number' ? item.exitCode : typeof item.exit_code === 'number' ? item.exit_code : 0;
                        input.emit({
                            type: 'tool.end',
                            callId: itemId,
                            ok: exitCode === 0,
                            durationMs: Math.max(0, Date.now() - started),
                            outputPreview: typeof item.aggregatedOutput === 'string' ? item.aggregatedOutput : undefined,
                            exitCode,
                        });
                    }
                    else if (itemType === 'fileChange' || itemType === 'file_change') {
                        input.emit({
                            type: 'tool.end',
                            callId: itemId,
                            ok: item.status !== 'failed',
                            durationMs: Math.max(0, Date.now() - started),
                        });
                    }
                    return;
                }
                if (method === 'turn/completed') {
                    const usage = params.usage;
                    if (usage) {
                        metrics.inputTokens = usage.inputTokens ?? usage.input_tokens;
                        metrics.outputTokens = usage.outputTokens ?? usage.output_tokens;
                    }
                    if (params.status === 'failed' && typeof params.error === 'string') {
                        turnError = params.error;
                    }
                    if (!turnCompleted) {
                        turnCompleted = true;
                        turnDoneResolve();
                    }
                }
            });
        }, (rawLine) => input.onRawLine?.('stdout', rawLine));
        const onAbort = () => {
            if (!turnCompleted) {
                turnCompleted = true;
                turnDoneResolve();
            }
            void killProcessTree(child.pid);
        };
        input.signal.addEventListener('abort', onAbort, { once: true });
        child.stdout.on('data', (chunk) => parser.push(chunk));
        child.stderr?.on('data', (chunk) => {
            for (const line of chunk.toString('utf8').split(/\r?\n/)) {
                if (line)
                    input.onRawLine?.('stderr', line);
            }
        });
        child.on('close', () => {
            for (const pending of pendingRpc.values()) {
                pending.reject(new Error('codex app-server exited unexpectedly'));
            }
            pendingRpc.clear();
            if (!turnCompleted) {
                turnCompleted = true;
                turnDoneResolve();
            }
        });
        try {
            await sendRequest('initialize', { clientInfo: { name: 'dsh-agent-delegate', version: '0.1.0' } });
            sendJson({ jsonrpc: '2.0', method: 'initialized', params: {} });
            const approvalPolicy = input.permissionMode === 'auto' ? 'never' : 'on-request';
            const sandbox = input.permissionMode === 'readonly' ? 'read-only' : 'workspace-write';
            if (input.resumeSessionId) {
                const resumed = await sendRequest('thread/resume', {
                    threadId: input.resumeSessionId,
                    cwd: input.cwd,
                    approvalPolicy,
                    sandbox,
                });
                threadId = resumed?.thread?.id ?? resumed?.threadId ?? input.resumeSessionId;
            }
            else {
                const started = await sendRequest('thread/start', {
                    cwd: input.cwd,
                    model: input.model,
                    approvalPolicy,
                    sandbox,
                });
                threadId = started?.thread?.id ?? started?.threadId;
                if (started?.model)
                    model = started.model;
            }
            input.emit({
                type: 'run.started',
                localSessionId: threadId,
                model,
                bridgeTier: 'managed-acp',
            });
            await sendRequest('turn/start', {
                threadId,
                input: [{ type: 'text', text: input.prompt }],
            });
            await turnDone;
            parser.flush();
            await notificationChain;
            if (input.signal.aborted) {
                return { status: 'aborted', summary: textParts.join('').trim(), localSessionId: threadId, model, metrics };
            }
            return {
                status: turnError ? 'failed' : 'completed',
                summary: textParts.join('').trim(),
                error: turnError,
                localSessionId: threadId,
                model,
                metrics,
            };
        }
        catch (err) {
            if (input.signal.aborted) {
                return { status: 'aborted', summary: textParts.join('').trim(), localSessionId: threadId, model, metrics };
            }
            const msg = err instanceof Error ? err.message : String(err);
            return {
                status: 'failed',
                summary: textParts.join('').trim(),
                error: msg,
                errorCode: !threadId ? 'APP_SERVER_UNAVAILABLE' : undefined,
                localSessionId: threadId,
            };
        }
        finally {
            input.signal.removeEventListener('abort', onAbort);
            await killProcessTree(child.pid);
        }
    }
    async runNativeJsonl(input) {
        const args = buildCodexCliArgs({
            prompt: input.prompt,
            cwd: input.cwd,
            permissionMode: input.permissionMode,
            resumeSessionId: input.resumeSessionId,
            model: input.model,
        });
        const child = spawn(this.binary, args, {
            cwd: input.cwd,
            env: input.env,
            stdio: ['pipe', 'pipe', 'pipe'],
            detached: process.platform !== 'win32',
        });
        let threadId = input.resumeSessionId;
        let model = input.model;
        const textParts = [];
        const itemStarts = new Map();
        const metrics = {};
        let errorMsg;
        let errorCode;
        const stderrChunks = [];
        let lineChain = Promise.resolve();
        const parser = new NdjsonLineParser((obj, rawLine) => {
            input.onRawLine?.('stdout', rawLine);
            lineChain = lineChain.then(async () => {
                const type = String(obj.type ?? '');
                if (type === 'thread.started') {
                    if (typeof obj.thread_id === 'string')
                        threadId = obj.thread_id;
                    if (typeof obj.model === 'string')
                        model = obj.model;
                    input.emit({
                        type: 'run.started',
                        localSessionId: threadId,
                        model,
                        bridgeTier: 'native-fallback',
                    });
                    return;
                }
                if (type === 'approval.request' || type === 'permission_request') {
                    const action = obj.action === 'run_command' ? 'run_command' : obj.action === 'outside_cwd' ? 'outside_cwd' : 'write_file';
                    const summary = typeof obj.summary === 'string' ? obj.summary : 'Codex action approval';
                    const detail = typeof obj.detail === 'string' ? obj.detail : summary;
                    const decision = await input.requestApproval({ action, summary, detail });
                    try {
                        child.stdin?.write(`${JSON.stringify({ type: 'approval.response', id: obj.id, decision: decision.decision, reason: decision.reason })}\n`);
                    }
                    catch {
                        // Ignore closed stdin
                    }
                    return;
                }
                if (type === 'item.started') {
                    const item = obj.item;
                    if (!item)
                        return;
                    const itemId = String(item.id ?? `item_${Date.now()}`);
                    const itemType = String(item.type ?? '');
                    itemStarts.set(itemId, Date.now());
                    if (itemType === 'command_execution') {
                        const command = String(item.command ?? 'shell');
                        input.emit({ type: 'tool.start', callId: itemId, kind: 'shell', title: command, inputPreview: command });
                    }
                    else if (itemType === 'file_change') {
                        const path = String(item.path ?? 'workspace file');
                        input.emit({ type: 'tool.start', callId: itemId, kind: 'edit', title: `Edit ${path}` });
                    }
                    return;
                }
                if (type === 'item.completed') {
                    const item = obj.item;
                    if (!item)
                        return;
                    const itemId = String(item.id ?? `item_${Date.now()}`);
                    const itemType = String(item.type ?? '');
                    const started = itemStarts.get(itemId) ?? Date.now();
                    itemStarts.delete(itemId);
                    if (itemType === 'reasoning' && typeof item.text === 'string') {
                        input.emit({ type: 'thinking', text: item.text });
                    }
                    else if (itemType === 'agent_message' && typeof item.text === 'string') {
                        textParts.push(item.text);
                        input.emit({ type: 'message.delta', text: item.text });
                    }
                    else if (itemType === 'command_execution') {
                        const exitCode = typeof item.exit_code === 'number' ? item.exit_code : 0;
                        const output = typeof item.aggregated_output === 'string' ? item.aggregated_output : '';
                        input.emit({
                            type: 'tool.end',
                            callId: itemId,
                            ok: exitCode === 0,
                            durationMs: Math.max(0, Date.now() - started),
                            outputPreview: output,
                            exitCode,
                        });
                    }
                    else if (itemType === 'file_change') {
                        const changes = Array.isArray(item.changes) ? item.changes : [item];
                        for (const c of changes) {
                            const rec = c;
                            if (typeof rec.path === 'string') {
                                input.emit({
                                    type: 'file.diff',
                                    path: rec.path,
                                    additions: typeof rec.additions === 'number' ? rec.additions : 0,
                                    deletions: typeof rec.deletions === 'number' ? rec.deletions : 0,
                                    patch: typeof rec.patch === 'string' ? rec.patch : undefined,
                                });
                            }
                        }
                        input.emit({
                            type: 'tool.end',
                            callId: itemId,
                            ok: item.status !== 'failed',
                            durationMs: Math.max(0, Date.now() - started),
                        });
                    }
                    return;
                }
                if (type === 'turn.completed') {
                    const usage = obj.usage;
                    if (usage?.input_tokens !== undefined)
                        metrics.inputTokens = usage.input_tokens;
                    if (usage?.output_tokens !== undefined)
                        metrics.outputTokens = usage.output_tokens;
                    return;
                }
                if (type === 'error' || type === 'turn.failed') {
                    errorMsg = typeof obj.message === 'string'
                        ? obj.message
                        : typeof obj.error === 'string'
                            ? obj.error
                            : 'Codex turn failed';
                    if (typeof obj.code === 'string')
                        errorCode = obj.code;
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
                error: `Failed to spawn Codex CLI (${this.binary}): ${exitResult.spawnErr.message}`,
                errorCode: 'SPAWN_FAILED',
            };
        }
        if (input.signal.aborted) {
            return { status: 'aborted', summary: textParts.join('\n').trim(), localSessionId: threadId, model, metrics };
        }
        const stderrText = stderrChunks.join('').trim();
        if (!errorCode && isAuthErrorText(`${errorMsg ?? ''}\n${stderrText}`)) {
            errorCode = 'AUTH_REQUIRED';
        }
        const ok = exitResult.code === 0 && !errorMsg;
        return {
            status: ok ? 'completed' : 'failed',
            summary: textParts.join('\n').trim(),
            error: ok ? undefined : (errorMsg || stderrText || `Codex CLI exited with code ${exitResult.code ?? exitResult.signal}`),
            errorCode: ok ? undefined : errorCode,
            localSessionId: threadId,
            model,
            metrics,
        };
    }
}
async function checkCodexAuth(executablePath, signal, env = process.env) {
    if (env.OPENAI_API_KEY?.trim())
        return true;
    try {
        const { stdout } = await execFileAsync(executablePath, ['login', 'status'], { signal, encoding: 'utf8', env });
        if (/not logged in|unauthenticated/i.test(stdout) || isAuthErrorText(stdout)) {
            return false;
        }
        if (/logged in|authenticated/i.test(stdout)) {
            return true;
        }
    }
    catch (err) {
        const e = err;
        const combined = `${e?.stdout ?? ''}\n${e?.stderr ?? ''}`;
        if (/not logged in|unauthenticated/i.test(combined) || isAuthErrorText(combined)) {
            return false;
        }
        // Fallback check for auth file presence (never reading contents)
    }
    return existsSync(join(homedir(), '.codex', 'auth.json'));
}
//# sourceMappingURL=codex.js.map