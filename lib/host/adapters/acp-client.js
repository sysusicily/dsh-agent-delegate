import { spawn } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { client as createAcpClient, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { isAuthErrorText, killProcessTree } from './base.js';
function classifyAcpToolKind(rawKind, title) {
    const k = typeof rawKind === 'string' ? rawKind.toLowerCase() : '';
    const t = title.toLowerCase();
    if (k === 'read' || t.includes('read'))
        return 'read';
    if (k === 'edit' || k === 'write' || k === 'delete' || t.includes('edit') || t.includes('write'))
        return 'edit';
    if (k === 'execute' || k === 'shell' || k === 'terminal' || t.includes('bash') || t.includes('command'))
        return 'shell';
    if (k === 'search' || k === 'fetch' || t.includes('search') || t.includes('grep'))
        return 'search';
    if (t.includes('mcp'))
        return 'mcp';
    return 'other';
}
function classifyApprovalAction(title, rawKind) {
    const k = typeof rawKind === 'string' ? rawKind.toLowerCase() : '';
    const t = title.toLowerCase();
    if (k === 'execute' || k === 'shell' || k === 'terminal' || t.includes('command') || t.includes('shell') || t.includes('bash')) {
        return 'run_command';
    }
    return 'write_file';
}
/**
 * Reusable ACP (Agent Client Protocol) client built on `@agentclientprotocol/sdk`
 * over stdio JSON-RPC. Bridges `session/update` notifications into UAEP events and
 * `session/request_permission` requests into `input.requestApproval`.
 */
export async function runViaAcp(spawnCfg, input) {
    const child = spawn(spawnCfg.command, spawnCfg.args, {
        cwd: input.cwd,
        env: input.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
    });
    let stderrBuf = '';
    child.stderr?.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        stderrBuf += text;
        for (const line of text.split(/\r?\n/)) {
            if (line)
                input.onRawLine?.('stderr', line);
        }
    });
    if (!child.stdin || !child.stdout) {
        await killProcessTree(child.pid);
        return { status: 'failed', summary: '', error: 'Failed to attach stdio pipes to ACP subprocess.' };
    }
    const onAbort = () => {
        void killProcessTree(child.pid);
    };
    input.signal.addEventListener('abort', onAbort, { once: true });
    const startedAtByToolId = new Map();
    const textParts = [];
    let activeSessionId;
    try {
        const webWritable = Writable.toWeb(child.stdin);
        const webReadable = Readable.toWeb(child.stdout);
        const stream = ndJsonStream(webWritable, webReadable);
        const app = createAcpClient()
            .onNotification('session/update', (ctx) => {
            const params = (ctx && typeof ctx === 'object' && 'params' in ctx ? ctx.params : ctx);
            const update = params?.update;
            if (!update || typeof update !== 'object')
                return;
            const kind = String(update.sessionUpdate ?? update.type ?? '');
            if (kind === 'agent_thought_chunk' || kind === 'thought') {
                const content = update.content;
                const text = typeof content?.text === 'string' ? content.text : typeof update.text === 'string' ? update.text : '';
                if (text)
                    input.emit({ type: 'thinking', text });
                return;
            }
            if (kind === 'agent_message_chunk' || kind === 'agent_message') {
                const content = update.content;
                const text = typeof content?.text === 'string' ? content.text : typeof update.text === 'string' ? update.text : '';
                if (text) {
                    textParts.push(text);
                    input.emit({ type: 'message.delta', text });
                }
                return;
            }
            if (kind === 'tool_call') {
                const callId = String(update.toolCallId ?? `acp_tool_${Date.now()}`);
                const title = String(update.title ?? update.name ?? 'Tool call');
                startedAtByToolId.set(callId, Date.now());
                input.emit({
                    type: 'tool.start',
                    callId,
                    kind: classifyAcpToolKind(update.kind, title),
                    title,
                    inputPreview: update.rawInput ? JSON.stringify(update.rawInput) : undefined,
                });
                return;
            }
            if (kind === 'tool_call_update') {
                const callId = String(update.toolCallId ?? '');
                const status = String(update.status ?? '');
                if (callId && (status === 'completed' || status === 'failed')) {
                    const started = startedAtByToolId.get(callId) ?? Date.now();
                    startedAtByToolId.delete(callId);
                    input.emit({
                        type: 'tool.end',
                        callId,
                        ok: status === 'completed',
                        durationMs: Math.max(0, Date.now() - started),
                        outputPreview: update.rawOutput ? JSON.stringify(update.rawOutput) : undefined,
                    });
                }
            }
        })
            .onRequest('session/request_permission', async (ctx) => {
            const raw = (ctx && typeof ctx === 'object' && 'params' in ctx ? ctx.params : ctx);
            const title = raw.toolCall?.title ?? 'Requested action';
            const detail = raw.toolCall?.rawInput ? JSON.stringify(raw.toolCall.rawInput) : title;
            const decision = await input.requestApproval({
                action: classifyApprovalAction(title, raw.toolCall?.kind),
                summary: title,
                detail,
            });
            const options = raw.options ?? [];
            if (decision.decision === 'deny') {
                const rejectOpt = options.find(o => o.kind?.startsWith('reject'));
                if (rejectOpt) {
                    return { outcome: { outcome: 'selected', optionId: rejectOpt.optionId } };
                }
                return { outcome: { outcome: 'cancelled' } };
            }
            const allowAlways = options.find(o => o.kind === 'allow_always');
            const allowOnce = options.find(o => o.kind === 'allow_once') ?? options[0];
            const chosen = decision.decision === 'allow_all' ? (allowAlways ?? allowOnce) : allowOnce;
            if (chosen) {
                return { outcome: { outcome: 'selected', optionId: chosen.optionId } };
            }
            return { outcome: { outcome: 'cancelled' } };
        });
        await app.connectWith(stream, async (agent) => {
            await agent.request('initialize', {
                protocolVersion: PROTOCOL_VERSION,
                clientCapabilities: {},
            });
            if (input.resumeSessionId) {
                try {
                    await agent.request('session/load', {
                        sessionId: input.resumeSessionId,
                        cwd: input.cwd,
                        mcpServers: [],
                    });
                    activeSessionId = input.resumeSessionId;
                }
                catch {
                    // Fall back to starting a fresh session if load is unsupported
                    activeSessionId = undefined;
                }
            }
            if (!activeSessionId) {
                const created = (await agent.request('session/new', {
                    cwd: input.cwd,
                    mcpServers: [],
                }));
                activeSessionId = created?.sessionId;
            }
            input.emit({
                type: 'run.started',
                localSessionId: activeSessionId,
                model: input.model,
                bridgeTier: spawnCfg.bridgeTier,
            });
            if (input.signal.aborted) {
                if (activeSessionId) {
                    await agent.notify('session/cancel', { sessionId: activeSessionId }).catch(() => { });
                }
                return;
            }
            await agent.request('session/prompt', {
                sessionId: activeSessionId,
                prompt: [{ type: 'text', text: input.prompt }],
            });
        });
        return {
            status: input.signal.aborted ? 'aborted' : 'completed',
            summary: textParts.join('').trim(),
            localSessionId: activeSessionId,
            model: input.model,
        };
    }
    catch (err) {
        if (input.signal.aborted) {
            return { status: 'aborted', summary: textParts.join('').trim(), error: 'Aborted' };
        }
        const msg = err instanceof Error ? err.message : String(err);
        const fullError = stderrBuf.trim() ? `${msg}\n${stderrBuf.slice(0, 600)}` : msg;
        return {
            status: 'failed',
            summary: textParts.join('').trim(),
            error: fullError,
            errorCode: isAuthErrorText(fullError) ? 'AUTH_REQUIRED' : undefined,
            localSessionId: activeSessionId,
        };
    }
    finally {
        input.signal.removeEventListener('abort', onAbort);
        await killProcessTree(child.pid);
    }
}
//# sourceMappingURL=acp-client.js.map