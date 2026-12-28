import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { runViaAcp } from './acp-client.js';
import { killProcessTree, NdjsonLineParser } from './base.js';
import { whichBinary } from './claude.js';
const execFileAsync = promisify(execFile);
function expandTemplateArgs(templateArgs, vars) {
    return templateArgs.map(arg => arg.replace(/\{\{(\w+)\}\}/g, (_match, key) => vars[key] ?? ''));
}
export class CustomCliAdapter {
    config;
    id;
    displayName;
    capabilities;
    constructor(config) {
        this.config = config;
        this.id = (config.id.startsWith('custom:') ? config.id : `custom:${config.id}`);
        this.displayName = config.displayName;
        this.capabilities = {
            streaming: true,
            resume: Boolean(config.protocol === 'acp' || (config.resumeArgs && config.resumeArgs.length > 0)),
            approvalBridge: config.protocol === 'acp',
            readonlySandbox: config.protocol === 'acp',
        };
    }
    async probe(signal) {
        const t0 = Date.now();
        const executablePath = await whichBinary(this.config.command, signal);
        if (!executablePath) {
            return {
                id: this.id,
                displayName: this.displayName,
                state: 'not-installed',
                bridgeTier: this.config.protocol === 'acp' ? 'managed-acp' : 'native-fallback',
                capabilities: this.capabilities,
                installHint: this.config.installHint,
                loginHint: this.config.loginHint,
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        let version;
        const probeArgs = this.config.probeArgs ?? ['--version'];
        try {
            const { stdout } = await execFileAsync(executablePath, probeArgs, { signal, encoding: 'utf8' });
            version = stdout.trim().split(/\r?\n/)[0]?.slice(0, 48);
        }
        catch (err) {
            return {
                id: this.id,
                displayName: this.displayName,
                state: 'unavailable',
                executablePath,
                bridgeTier: this.config.protocol === 'acp' ? 'managed-acp' : 'native-fallback',
                capabilities: this.capabilities,
                diagnostic: signal.aborted ? 'Probe timed out (> 5000ms)' : (err instanceof Error ? err.message : String(err)),
                probedAt: new Date().toISOString(),
                latencyMs: Date.now() - t0,
            };
        }
        return {
            id: this.id,
            displayName: this.displayName,
            state: 'ready',
            executablePath,
            version,
            defaultModel: this.config.defaultModel,
            bridgeTier: this.config.protocol === 'acp' ? 'managed-acp' : 'native-fallback',
            capabilities: this.capabilities,
            installHint: this.config.installHint,
            loginHint: this.config.loginHint,
            probedAt: new Date().toISOString(),
            latencyMs: Date.now() - t0,
        };
    }
    async run(input) {
        if (this.config.protocol === 'acp') {
            const args = expandTemplateArgs(this.config.args ?? [], {
                prompt: input.prompt,
                cwd: input.cwd,
                model: input.model,
                permissionMode: input.permissionMode,
                sessionId: input.resumeSessionId,
            });
            return runViaAcp({ command: this.config.command, args, bridgeTier: 'managed-acp' }, input);
        }
        const template = input.resumeSessionId && this.config.resumeArgs && this.config.resumeArgs.length > 0
            ? this.config.resumeArgs
            : (this.config.args ?? ['{{prompt}}']);
        const args = expandTemplateArgs(template, {
            prompt: input.prompt,
            cwd: input.cwd,
            model: input.model,
            permissionMode: input.permissionMode,
            sessionId: input.resumeSessionId,
        });
        const child = spawn(this.config.command, args, {
            cwd: input.cwd,
            env: input.env,
            stdio: ['ignore', 'pipe', 'pipe'],
            detached: process.platform !== 'win32',
        });
        input.emit({
            type: 'run.started',
            model: input.model ?? this.config.defaultModel,
            localSessionId: input.resumeSessionId,
            bridgeTier: 'native-fallback',
        });
        const textParts = [];
        let capturedSessionId = input.resumeSessionId;
        const stderrChunks = [];
        const onAbort = () => {
            void killProcessTree(child.pid);
        };
        input.signal.addEventListener('abort', onAbort, { once: true });
        if (this.config.protocol === 'plain-text') {
            let lineBuf = '';
            child.stdout?.on('data', (chunk) => {
                lineBuf += chunk.toString('utf8');
                let idx = lineBuf.indexOf('\n');
                while (idx !== -1) {
                    const line = lineBuf.slice(0, idx).replace(/\r$/, '');
                    lineBuf = lineBuf.slice(idx + 1);
                    input.onRawLine?.('stdout', line);
                    textParts.push(line);
                    input.emit({ type: 'message.delta', text: `${line}\n` });
                    idx = lineBuf.indexOf('\n');
                }
            });
            child.stdout?.on('end', () => {
                if (lineBuf.trim().length > 0) {
                    input.onRawLine?.('stdout', lineBuf);
                    textParts.push(lineBuf);
                    input.emit({ type: 'message.delta', text: lineBuf });
                    lineBuf = '';
                }
            });
        }
        else {
            const fm = this.config.fieldMap ?? {};
            const typeField = fm.typeField ?? 'type';
            const textField = fm.textField ?? 'text';
            const toolNameField = fm.toolNameField ?? 'tool';
            const sessionIdField = fm.sessionIdField ?? 'session_id';
            const parser = new NdjsonLineParser((obj, rawLine) => {
                input.onRawLine?.('stdout', rawLine);
                if (typeof obj[sessionIdField] === 'string') {
                    capturedSessionId = obj[sessionIdField];
                }
                const evType = String(obj[typeField] ?? '');
                const textVal = typeof obj[textField] === 'string' ? obj[textField] : undefined;
                if (evType === 'thinking' && textVal) {
                    input.emit({ type: 'thinking', text: textVal });
                }
                else if (evType === 'tool_start' || evType === 'tool.start') {
                    const title = typeof obj[toolNameField] === 'string' ? obj[toolNameField] : 'custom_tool';
                    input.emit({
                        type: 'tool.start',
                        callId: typeof obj.callId === 'string' ? obj.callId : `custom_${Date.now()}`,
                        kind: 'other',
                        title,
                    });
                }
                else if (evType === 'tool_end' || evType === 'tool.end') {
                    input.emit({
                        type: 'tool.end',
                        callId: typeof obj.callId === 'string' ? obj.callId : 'custom',
                        ok: obj.ok !== false,
                        durationMs: typeof obj.durationMs === 'number' ? obj.durationMs : 0,
                        outputPreview: textVal,
                    });
                }
                else if (textVal) {
                    textParts.push(textVal);
                    input.emit({ type: 'message.delta', text: textVal });
                }
            }, (rawLine) => {
                input.onRawLine?.('stdout', rawLine);
                textParts.push(rawLine);
                input.emit({ type: 'message.delta', text: `${rawLine}\n` });
            });
            child.stdout?.on('data', (chunk) => parser.push(chunk));
            child.stdout?.on('end', () => parser.flush());
        }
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
        if (exitResult.spawnErr) {
            return {
                status: 'failed',
                summary: '',
                error: `Failed to spawn custom CLI (${this.config.command}): ${exitResult.spawnErr.message}`,
                errorCode: 'SPAWN_FAILED',
            };
        }
        if (input.signal.aborted) {
            return { status: 'aborted', summary: textParts.join('\n').trim(), localSessionId: capturedSessionId };
        }
        const ok = exitResult.code === 0;
        return {
            status: ok ? 'completed' : 'failed',
            summary: textParts.join('\n').trim(),
            error: ok ? undefined : (stderrChunks.join('').trim() || `Custom CLI exited with code ${exitResult.code ?? exitResult.signal}`),
            localSessionId: capturedSessionId,
        };
    }
}
//# sourceMappingURL=custom-cli.js.map