import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { buildSanitizedEnv } from '../sandbox.js';
import { isAuthErrorText, killProcessTree, NdjsonLineParser } from './base.js';
import { whichBinary } from './claude.js';
const execFileAsync = promisify(execFile);
export function buildCursorCliArgs(input) {
    const args = ['-p', input.prompt, '--output-format', 'stream-json', '--workspace', input.cwd];
    if (input.permissionMode === 'auto') {
        args.push('--force');
    }
    if (input.resumeSessionId) {
        args.push('--resume', input.resumeSessionId);
    }
    if (input.model) {
        args.push('--model', input.model);
    }
    return args;
}
function mapCursorToolKind(kind) {
    const k = kind.toLowerCase();
    if (k.includes('read'))
        return 'read';
    if (k.includes('edit') || k.includes('write'))
        return 'edit';
    if (k.includes('shell') || k.includes('bash') || k.includes('exec'))
        return 'shell';
    if (k.includes('search') || k.includes('grep'))
        return 'search';
    return 'other';
}
export class CursorAdapter {
    id = 'cursor';
    displayName = 'Cursor Agent';
    capabilities = {
        streaming: true,
        resume: true,
        approvalBridge: true,
        readonlySandbox: true,
    };
    binary;
    constructor(options = {}) {
        this.binary = options.binary;
    }
    async resolveBinary(signal) {
        if (this.binary)
            return whichBinary(this.binary, signal);
        return (await whichBinary('cursor-agent', signal)) ?? (await whichBinary('agent', signal));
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
                installHint: 'curl https://cursor.com/install -fsS | bash',
                loginHint: 'cursor-agent login',
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        const sanitizedEnv = buildSanitizedEnv(this.id, process.env);
        const hasApiKey = Boolean(sanitizedEnv.CURSOR_API_KEY?.trim());
        // Run `--version` and `status` in parallel so slow Cursor CLI startups don't exceed the 5s probe budget
        const versionPromise = execFileAsync(executablePath, ['--version'], {
            signal,
            encoding: 'utf8',
            env: sanitizedEnv,
        });
        const statusPromise = hasApiKey
            ? Promise.resolve(undefined)
            : execFileAsync(executablePath, ['status'], {
                signal,
                timeout: 3000,
                encoding: 'utf8',
                env: sanitizedEnv,
            })
                .then(res => res.stdout)
                .catch(() => '');
        let version;
        try {
            const { stdout } = await versionPromise;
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
        let authenticated = hasApiKey;
        if (!authenticated) {
            const statusStdout = (await statusPromise) ?? '';
            let aboutStdout;
            if (/unable to fetch user details/i.test(statusStdout)) {
                try {
                    const aboutRes = await execFileAsync(executablePath, ['about'], {
                        signal,
                        timeout: 1800,
                        encoding: 'utf8',
                        env: sanitizedEnv,
                    });
                    aboutStdout = aboutRes.stdout;
                }
                catch {
                    aboutStdout = undefined;
                }
            }
            authenticated = parseCursorAuthStatus(statusStdout, aboutStdout);
        }
        return {
            id: this.id,
            displayName: this.displayName,
            state: authenticated ? 'ready' : 'needs-auth',
            executablePath,
            version,
            defaultModel: 'composer-1.5',
            bridgeTier: 'native-fallback',
            capabilities: this.capabilities,
            installHint: 'curl https://cursor.com/install -fsS | bash',
            loginHint: 'cursor-agent login',
            probedAt: new Date().toISOString(),
            latencyMs: Date.now() - t0,
        };
    }
    async run(input) {
        const bin = this.binary ?? (await this.resolveBinary(input.signal)) ?? 'cursor-agent';
        const args = buildCursorCliArgs({
            prompt: input.prompt,
            cwd: input.cwd,
            permissionMode: input.permissionMode,
            resumeSessionId: input.resumeSessionId,
            model: input.model,
        });
        const child = spawn(bin, args, {
            cwd: input.cwd,
            env: input.env,
            stdio: ['ignore', 'pipe', 'pipe'],
            detached: process.platform !== 'win32',
        });
        let chatId = input.resumeSessionId;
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
                if (type === 'system') {
                    if (typeof obj.session_id === 'string')
                        chatId = obj.session_id;
                    if (typeof obj.model === 'string')
                        model = obj.model;
                    input.emit({ type: 'run.started', localSessionId: chatId, model, bridgeTier: 'native-fallback' });
                    return;
                }
                if (type === 'permission_request') {
                    const action = obj.action === 'run_command' ? 'run_command' : 'write_file';
                    const decision = await input.requestApproval({
                        action,
                        summary: typeof obj.summary === 'string' ? obj.summary : 'Cursor action approval',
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
                if (type === 'thinking' && typeof obj.text === 'string') {
                    input.emit({ type: 'thinking', text: obj.text });
                    return;
                }
                if (type === 'assistant') {
                    const text = typeof obj.text === 'string'
                        ? obj.text
                        : typeof obj.message?.text === 'string'
                            ? String(obj.message.text)
                            : '';
                    if (text) {
                        textParts.push(text);
                        input.emit({ type: 'message.delta', text });
                    }
                    return;
                }
                if (type === 'tool_call') {
                    const callId = typeof obj.call_id === 'string' ? obj.call_id : `cursor_tool_${Date.now()}`;
                    const subtype = String(obj.subtype ?? '');
                    if (subtype === 'completed' || obj.status === 'completed' || obj.status === 'failed') {
                        const started = toolStarts.get(callId) ?? Date.now();
                        toolStarts.delete(callId);
                        input.emit({
                            type: 'tool.end',
                            callId,
                            ok: obj.status !== 'failed' && obj.is_error !== true,
                            durationMs: Math.max(0, Date.now() - started),
                            outputPreview: typeof obj.output === 'string' ? obj.output : undefined,
                        });
                    }
                    else {
                        toolStarts.set(callId, Date.now());
                        const kindStr = String(obj.tool ?? obj.kind ?? 'other');
                        input.emit({
                            type: 'tool.start',
                            callId,
                            kind: mapCursorToolKind(kindStr),
                            title: typeof obj.title === 'string' ? obj.title : kindStr,
                            inputPreview: obj.input ? JSON.stringify(obj.input) : undefined,
                        });
                    }
                    return;
                }
                if (type === 'result') {
                    if (typeof obj.session_id === 'string')
                        chatId = obj.session_id;
                    if (typeof obj.duration_ms === 'number')
                        metrics.durationMs = obj.duration_ms;
                    if (typeof obj.result === 'string' && obj.result.length > 0)
                        textParts.push(obj.result);
                    if (obj.is_error === true) {
                        errorMsg = typeof obj.error === 'string' ? obj.error : 'Cursor execution error';
                        if (typeof obj.error_code === 'string')
                            errorCode = obj.error_code;
                    }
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
                error: `Failed to spawn Cursor CLI (${bin}): ${exitResult.spawnErr.message}`,
                errorCode: 'SPAWN_FAILED',
            };
        }
        if (input.signal.aborted) {
            return { status: 'aborted', summary: textParts.join('\n').trim(), localSessionId: chatId, model, metrics };
        }
        const stderrText = stderrChunks.join('').trim();
        const combinedErr = `${errorMsg ?? ''}\n${textParts.join('\n')}\n${stderrText}`;
        if (!errorCode && (isAuthErrorText(combinedErr) || /(?:agent|cursor-agent)\s+login|CURSOR_API_KEY/i.test(combinedErr))) {
            errorCode = 'AUTH_REQUIRED';
        }
        const ok = exitResult.code === 0 && !errorMsg;
        return {
            status: ok ? 'completed' : 'failed',
            summary: textParts.join('\n').trim(),
            error: ok ? undefined : (errorMsg || stderrText || `Cursor CLI exited with code ${exitResult.code ?? exitResult.signal}`),
            errorCode: ok ? undefined : errorCode,
            localSessionId: chatId,
            model,
            metrics,
        };
    }
}
const ANSI_RE = /\x1B\[[0-9;]*[a-zA-Z]/g;
/**
 * Parse Cursor CLI `status` (and optional `about`) output to determine whether the
 * account is genuinely authenticated.
 *
 * Notably, Cursor CLI prints `✓ Login successful!\nLogged in (unable to fetch user details)`
 * even when the session is expired/unauthenticated, while `cursor-agent about` reports
 * `User Email          Not logged in`.
 */
export function parseCursorAuthStatus(statusStdout, aboutStdout) {
    const cleanStatus = statusStdout.replace(ANSI_RE, '');
    if (/not logged in|unauthenticated|authentication required|expired|invalid token/i.test(cleanStatus)) {
        return false;
    }
    if (aboutStdout !== undefined) {
        const cleanAbout = aboutStdout.replace(ANSI_RE, '');
        const emailMatch = cleanAbout.match(/User\s+Email\s*[:：]?\s*([^\r\n]+)/i);
        if (emailMatch) {
            const emailVal = emailMatch[1].trim();
            if (!emailVal || /not logged in|unknown|none|^-$/i.test(emailVal)) {
                return false;
            }
            if (emailVal.includes('@')) {
                return true;
            }
        }
    }
    if (/unable to fetch user details/i.test(cleanStatus)) {
        return false;
    }
    return /logged in|authenticated|active/i.test(cleanStatus);
}
//# sourceMappingURL=cursor.js.map