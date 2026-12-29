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
function expandTemplateArgs(templateArgs, vars) {
    return templateArgs.map(arg => arg.replace(/\{\{(\w+)\}\}/g, (_match, key) => vars[key] ?? ''));
}
export function normalizeCliVersion(raw) {
    const firstLine = raw.trim().split(/\r?\n/)[0]?.trim();
    if (!firstLine)
        return undefined;
    const semver = firstLine.match(/\bv?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/);
    if (semver)
        return semver[1];
    return firstLine.replace(/^v(?=\d)/i, '').slice(0, 40);
}
function appendModelFlagIfNeeded(templateArgs, expandedArgs, model) {
    if (!model || !model.trim())
        return expandedArgs;
    const templateUsesModel = templateArgs.some(a => a.includes('{{model}}'));
    const alreadyHasModelFlag = expandedArgs.some(a => a === '--model' || a === '-m' || a.startsWith('--model='));
    if (templateUsesModel || alreadyHasModelFlag)
        return expandedArgs;
    return [...expandedArgs, '--model', model.trim()];
}
export class CustomCliAdapter {
    config;
    id;
    displayName;
    capabilities;
    constructor(config, options) {
        this.config = config;
        this.id = (options?.builtin
            ? config.id
            : (config.id.startsWith('custom:') ? config.id : `custom:${config.id}`));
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
            version = normalizeCliVersion(stdout);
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
        const sanitizedEnv = buildSanitizedEnv(this.id, process.env, [], this.config.envPrefixes ?? []);
        let effectiveBridgeTier = this.config.protocol === 'acp' ? 'managed-acp' : 'native-fallback';
        // Detect legacy Gemini CLI builds (e.g. v0.1.x) that do not support `--experimental-acp`
        const usesExperimentalAcpFlag = (this.config.args ?? []).includes('--experimental-acp');
        if (this.config.protocol === 'acp' && this.bareId() === 'gemini' && usesExperimentalAcpFlag) {
            const supportsAcp = await this.checkGeminiAcpSupport(executablePath, sanitizedEnv, signal);
            if (!supportsAcp) {
                effectiveBridgeTier = 'native-fallback';
            }
        }
        const authCheck = await checkPresetAuth(this.bareId(), executablePath, sanitizedEnv, signal);
        return {
            id: this.id,
            displayName: this.displayName,
            state: authCheck.authenticated ? 'ready' : 'needs-auth',
            executablePath,
            version,
            defaultModel: this.config.defaultModel,
            bridgeTier: effectiveBridgeTier,
            capabilities: this.capabilities,
            diagnostic: authCheck.diagnostic,
            installHint: this.config.installHint,
            loginHint: this.config.loginHint,
            probedAt: new Date().toISOString(),
            latencyMs: Date.now() - t0,
        };
    }
    bareId() {
        return this.id.startsWith('custom:') ? this.id.slice('custom:'.length) : this.id;
    }
    geminiAcpSupportCache = new Map();
    async checkGeminiAcpSupport(executablePath, env, signal) {
        const cached = this.geminiAcpSupportCache.get(executablePath);
        if (cached !== undefined)
            return cached;
        try {
            const { stdout, stderr } = await execFileAsync(executablePath, ['--help'], {
                signal,
                timeout: 2500,
                encoding: 'utf8',
                env,
            });
            const supported = /--experimental-acp|--acp\b/.test(`${stdout}\n${stderr}`);
            this.geminiAcpSupportCache.set(executablePath, supported);
            return supported;
        }
        catch {
            return true;
        }
    }
    async run(input) {
        if (this.config.protocol === 'acp') {
            // Legacy Gemini CLI builds without `--experimental-acp` run cleanly in `-p` headless mode
            const usesExperimentalAcpFlag = (this.config.args ?? []).includes('--experimental-acp');
            if (this.bareId() === 'gemini' && usesExperimentalAcpFlag) {
                const bin = (await whichBinary(this.config.command, input.signal)) ?? this.config.command;
                const supportsAcp = await this.checkGeminiAcpSupport(bin, input.env, input.signal);
                if (!supportsAcp) {
                    const fallbackArgs = ['-p', input.prompt];
                    if (input.permissionMode === 'auto')
                        fallbackArgs.push('-y');
                    if (input.model?.trim())
                        fallbackArgs.push('-m', input.model.trim());
                    return this.runSpawnedPlainOrNdjson(bin, fallbackArgs, 'plain-text', input);
                }
            }
            const template = this.config.args ?? [];
            const expanded = expandTemplateArgs(template, {
                prompt: input.prompt,
                cwd: input.cwd,
                model: input.model,
                permissionMode: input.permissionMode,
                sessionId: input.resumeSessionId,
            });
            const args = appendModelFlagIfNeeded(template, expanded, input.model);
            return runViaAcp({ command: this.config.command, args, bridgeTier: 'managed-acp' }, input);
        }
        const template = input.resumeSessionId && this.config.resumeArgs && this.config.resumeArgs.length > 0
            ? this.config.resumeArgs
            : (this.config.args ?? ['{{prompt}}']);
        const expanded = expandTemplateArgs(template, {
            prompt: input.prompt,
            cwd: input.cwd,
            model: input.model,
            permissionMode: input.permissionMode,
            sessionId: input.resumeSessionId,
        });
        const args = appendModelFlagIfNeeded(template, expanded, input.model);
        return this.runSpawnedPlainOrNdjson(this.config.command, args, this.config.protocol === 'plain-text' ? 'plain-text' : 'ndjson', input);
    }
    async runSpawnedPlainOrNdjson(command, args, mode, input) {
        const child = spawn(command, args, {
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
        if (mode === 'plain-text') {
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
        const stderrText = stderrChunks.join('').trim();
        const summaryText = textParts.join('\n').trim();
        const isAuthFailure = !ok && isAuthErrorText(`${stderrText}\n${summaryText}`);
        return {
            status: ok ? 'completed' : 'failed',
            summary: summaryText,
            error: ok ? undefined : (stderrText || `Custom CLI exited with code ${exitResult.code ?? exitResult.signal}`),
            errorCode: isAuthFailure ? 'AUTH_REQUIRED' : undefined,
            localSessionId: capturedSessionId,
        };
    }
}
export async function checkPresetAuth(bareId, executablePath, env, signal, options) {
    const home = options?.homeDir ?? homedir();
    const fileExists = options?.pathExists ?? existsSync;
    const runCmd = options?.execFileFn ?? ((cmd, args, opts) => execFileAsync(cmd, args, opts));
    if (bareId === 'opencode') {
        if (env.OPENCODE_API_KEY?.trim()
            || env.OPENAI_API_KEY?.trim()
            || env.ANTHROPIC_API_KEY?.trim()
            || env.GEMINI_API_KEY?.trim()) {
            return { authenticated: true };
        }
        try {
            const { stdout, stderr } = await runCmd(executablePath, ['auth', 'list'], {
                signal,
                encoding: 'utf8',
                env,
            });
            const combined = `${stdout}\n${stderr}`.trim();
            if (!combined || /no authenticated integrations|no credentials|not logged in/i.test(combined)) {
                return {
                    authenticated: false,
                    diagnostic: '未检测到 OpenCode 登录凭证，请先执行 `opencode auth login`',
                };
            }
            return { authenticated: true };
        }
        catch (err) {
            const e = err;
            const combined = `${e?.stdout ?? ''}\n${e?.stderr ?? ''}`;
            if (/no authenticated integrations|not logged in|unauthenticated/i.test(combined)) {
                return {
                    authenticated: false,
                    diagnostic: '未检测到 OpenCode 登录凭证，请先执行 `opencode auth login`',
                };
            }
            return { authenticated: true };
        }
    }
    if (bareId === 'gemini') {
        if (env.GEMINI_API_KEY?.trim()
            || env.GOOGLE_API_KEY?.trim()
            || env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
            || fileExists(join(home, '.gemini', '.env'))
            || fileExists(join(home, '.gemini', 'oauth_creds.json'))) {
            return { authenticated: true };
        }
        return {
            authenticated: false,
            diagnostic: '未检测到 Gemini CLI 登录凭证，请先运行 `gemini` 登录或配置 GEMINI_API_KEY',
        };
    }
    if (bareId === 'aider') {
        if (env.AIDER_API_KEY?.trim()
            || env.OPENAI_API_KEY?.trim()
            || env.ANTHROPIC_API_KEY?.trim()
            || env.GEMINI_API_KEY?.trim()
            || env.OPENROUTER_API_KEY?.trim()
            || fileExists(join(home, '.aider.conf.yml'))) {
            return { authenticated: true };
        }
        return {
            authenticated: false,
            diagnostic: '未检测到 Aider 模型 API Key，请先配置 OPENAI_API_KEY / ANTHROPIC_API_KEY 或 ~/.aider.conf.yml',
        };
    }
    return { authenticated: true };
}
//# sourceMappingURL=custom-cli.js.map