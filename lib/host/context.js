import { randomUUID } from 'node:crypto';
import { LOCAL_AGENT_TOOL_NAME, } from '../shared/protocol.js';
export const DELEGATION_CONTEXT_KIND = 'dsh-agent-delegate-routing';
export const DELEGATION_CONTEXT_MARKER = '<!-- dsh-agent-delegate:explicit-route -->';
const MENTION_ALIAS_MAP = {
    workbuddy: 'workbuddy',
    wb: 'workbuddy',
    codebuddy: 'workbuddy',
    cbc: 'workbuddy',
    claude: 'claude',
    codex: 'codex',
    cursor: 'cursor',
    antigravity: 'antigravity',
    agy: 'antigravity',
    qwen: 'qwen',
    qianwen: 'qwen',
    qw: 'qwen',
    '千问': 'qwen',
    '通义千问': 'qwen',
    doubao: 'doubao',
    db: 'doubao',
    '豆包': 'doubao',
    gemini: 'gemini',
    opencode: 'opencode',
    aider: 'aider',
};
/**
 * Parse explicit `$mention` or `@mention` targets from user text.
 * Matches `$token` / `@token` ONLY at start-of-string or immediately after whitespace so
 * email addresses (`user@example.com`) and currency amounts (`$100`) are NEVER matched.
 * Supports ASCII and Unicode (Chinese) aliases such as `$千问` / `@千问` and `$豆包` / `@豆包`.
 */
export function extractExplicitMentions(text, knownAgentIds) {
    const found = [];
    const seen = new Set();
    const re = /(?:^|\s)[@$¥￥]([\p{L}\p{N}_:-]+)/giu;
    let match;
    while ((match = re.exec(text)) !== null) {
        const raw = match[1].toLowerCase();
        const aliasTarget = MENTION_ALIAS_MAP[raw];
        const mapped = (aliasTarget && knownAgentIds.has(aliasTarget) ? aliasTarget : undefined)
            ?? (knownAgentIds.has(raw) ? raw : undefined)
            ?? (knownAgentIds.has(`custom:${raw}`) ? `custom:${raw}` : undefined)
            ?? aliasTarget;
        if (mapped && !seen.has(mapped)) {
            seen.add(mapped);
            found.push(mapped);
        }
    }
    return found;
}
function latestUserTurn(messages) {
    if (!messages)
        return undefined;
    for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        if (!msg || (msg.role !== undefined && msg.role !== 'user'))
            continue;
        // Skip host/plugin injected context snapshots (runtime-context, time-context, skill-catalog, etc.)
        if (msg.source && typeof msg.source.kind === 'string' && msg.source.kind !== 'user')
            continue;
        let text = '';
        if (typeof msg.content === 'string') {
            if (msg.content.includes(DELEGATION_CONTEXT_MARKER))
                continue;
            text = msg.content.trim();
        }
        else if (Array.isArray(msg.content)) {
            const parts = [];
            for (const block of msg.content) {
                if (block && typeof block === 'object' && block.type === 'text') {
                    const t = block.text;
                    if (typeof t === 'string' && !t.includes(DELEGATION_CONTEXT_MARKER)) {
                        parts.push(t);
                    }
                }
            }
            text = parts.join('\n').trim();
        }
        if (!text)
            continue;
        const meta = (msg.metadata && typeof msg.metadata === 'object'
            ? msg.metadata.agentDelegate
            : undefined);
        return { text, metadata: meta };
    }
    return undefined;
}
/**
 * Resolve explicit delegation targets for the current turn.
 * Priority:
 *  1. Explicit `@mention` in latest user message (overrides locked capsule for this turn only; supports multiple mentions).
 *  2. Locked capsule metadata from Composer (session-scoped or message-scoped).
 *  3. Otherwise returns `{ targets: [], source: 'none' }` — NEVER delegates implicitly.
 */
export function resolveExplicitRoute(latestText, knownAgentIds, turnMeta, sessionMeta) {
    const effectiveMeta = { ...sessionMeta, ...turnMeta };
    const mentions = extractExplicitMentions(latestText, knownAgentIds);
    if (mentions.length > 0) {
        return {
            targets: mentions,
            source: 'mention',
            cwd: effectiveMeta.cwd,
            permissionMode: effectiveMeta.permissionMode,
            resumeSession: effectiveMeta.resumeSession,
            model: effectiveMeta.model,
        };
    }
    if (effectiveMeta.lockedAgent && knownAgentIds.has(effectiveMeta.lockedAgent)) {
        return {
            targets: [effectiveMeta.lockedAgent],
            source: 'locked',
            cwd: effectiveMeta.cwd,
            permissionMode: effectiveMeta.permissionMode,
            resumeSession: effectiveMeta.resumeSession,
            model: effectiveMeta.model,
        };
    }
    return { targets: [], source: 'none' };
}
function buildDelegationDirective(route) {
    const lines = [
        '<system-reminder>',
        DELEGATION_CONTEXT_MARKER,
        route.targets.length > 1
            ? `The user explicitly delegated this turn to multiple local third-party agents (${route.targets.join(', ')}). You MUST immediately invoke \`${LOCAL_AGENT_TOOL_NAME}\` in parallel—once for each target agent—as your FIRST action with the user's complete task, then compare their outputs side-by-side (highlighting shared agreements, key divergences, overlapping file edits, and a recommended synthesis).`
            : `The user explicitly delegated this turn to local third-party agent \`${route.targets[0]}\` (source: ${route.source}). You MUST immediately invoke \`${LOCAL_AGENT_TOOL_NAME}\` with \`agent: "${route.targets[0]}"\` as your FIRST action instead of handling the task directly with other tools. Pass the user's complete request (preserving all document references, file paths, and instructions) in \`prompt\`. Do NOT answer directly or call alternative tools before delegating to \`${route.targets[0]}\`. After \`${LOCAL_AGENT_TOOL_NAME}\` completes, concisely report the delegated agent's outcome to the user.`,
    ];
    if (route.cwd)
        lines.push(`Use \`cwd: "${route.cwd}"\`.`);
    if (route.permissionMode)
        lines.push(`Use \`permissionMode: "${route.permissionMode}"\`.`);
    if (typeof route.resumeSession === 'boolean')
        lines.push(`Use \`resumeSession: ${route.resumeSession}\`.`);
    if (route.model && route.model.trim() && route.model.trim().toLowerCase() !== 'auto') {
        lines.push(`Use \`model: "${route.model.trim()}"\`.`);
    }
    lines.push('</system-reminder>');
    return lines.join('\n');
}
function createDirectiveMessage(text) {
    return {
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text }],
        source: {
            kind: DELEGATION_CONTEXT_KIND,
            form: 'snapshot',
            sections: [{ name: DELEGATION_CONTEXT_KIND, text }],
        },
    };
}
/**
 * Install the explicit-only `agent/pre-step` routing hook.
 * When the user has NOT explicitly specified any local agent, this listener
 * returns `next()` untouched so the turn runs purely on DSH's native flow.
 */
export function installDelegationContext(ctx, options) {
    const events = ctx;
    if (typeof events.on !== 'function')
        return undefined;
    const listener = async (payload, next) => {
        const decision = await next();
        if (decision.kind === 'reject' || payload.signal?.aborted)
            return decision;
        // Avoid duplicate injection within the same pre-step decision
        if (decision.messages.some(m => m.source?.kind === DELEGATION_CONTEXT_KIND)) {
            return decision;
        }
        // In DSH, `step` is 1-indexed (`step: 1` for the first step of a turn, incrementing across turns).
        // `decision.messages` / `payload.messages` carry newly claimed direct user messages (`source.kind === 'user'`)
        // only on steps where a new user turn or steering message arrived (and are empty of direct user messages on
        // subsequent tool-result loop steps).
        const turn = latestUserTurn(decision.messages) ?? latestUserTurn(payload.messages);
        if (!turn)
            return decision;
        const sessionId = payload.agent?.session?.id;
        const sessionMeta = sessionId ? options.getSessionMeta(sessionId) : undefined;
        const route = resolveExplicitRoute(turn.text, options.getKnownAgentIds(), turn.metadata, sessionMeta);
        // Strict explicit-only invariant: inject NOTHING when no local agent was specified
        if (route.targets.length === 0) {
            return decision;
        }
        const directive = createDirectiveMessage(buildDelegationDirective(route));
        return {
            ...decision,
            messages: [...decision.messages, directive],
        };
    };
    const off = events.on('agent/pre-step', listener, { prepend: true });
    return typeof off === 'function' ? off : undefined;
}
//# sourceMappingURL=context.js.map