import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { getAgentBrandToken } from '../shared/protocol.js';
export const AGENT_MENTION_USER_TEXT_ID = 'agent-delegate';
const KNOWN_AGENT_META = {
    workbuddy: { agentId: 'workbuddy', displayName: 'WorkBuddy' },
    wb: { agentId: 'workbuddy', displayName: 'WorkBuddy' },
    codebuddy: { agentId: 'workbuddy', displayName: 'WorkBuddy' },
    cbc: { agentId: 'workbuddy', displayName: 'WorkBuddy' },
    claude: { agentId: 'claude', displayName: 'Claude Code' },
    codex: { agentId: 'codex', displayName: 'Codex' },
    cursor: { agentId: 'cursor', displayName: 'Cursor Agent' },
    antigravity: { agentId: 'antigravity', displayName: 'Antigravity' },
    agy: { agentId: 'antigravity', displayName: 'Antigravity' },
    qwen: { agentId: 'qwen', displayName: '千问' },
    qianwen: { agentId: 'qwen', displayName: '千问' },
    qw: { agentId: 'qwen', displayName: '千问' },
    '千问': { agentId: 'qwen', displayName: '千问' },
    '通义千问': { agentId: 'qwen', displayName: '千问' },
    doubao: { agentId: 'doubao', displayName: '豆包' },
    db: { agentId: 'doubao', displayName: '豆包' },
    '豆包': { agentId: 'doubao', displayName: '豆包' },
    gemini: { agentId: 'gemini', displayName: 'Gemini CLI' },
    opencode: { agentId: 'opencode', displayName: 'OpenCode' },
    aider: { agentId: 'aider', displayName: 'Aider' },
};
export function resolveMentionedAgentMeta(rawHandle) {
    const clean = rawHandle.trim().replace(/^[$@¥￥]+/, '');
    if (!clean || /^\d+$/.test(clean))
        return undefined;
    const lower = clean.toLowerCase();
    const known = KNOWN_AGENT_META[lower];
    if (known)
        return known;
    if (lower.startsWith('custom:') && lower.length > 'custom:'.length) {
        const suffix = clean.slice('custom:'.length);
        return { agentId: `custom:${suffix.toLowerCase()}`, displayName: suffix };
    }
    return undefined;
}
export function getAgentDisplayName(agentId) {
    const meta = resolveMentionedAgentMeta(agentId);
    if (meta)
        return meta.displayName;
    return agentId.startsWith('custom:') ? agentId.slice('custom:'.length) : agentId;
}
/**
 * Extract the first valid `$agent` / `¥agent` / `￥agent` target from a draft string (for live composer dock preview).
 */
export function findDraftDelegatedAgent(text) {
    const re = /(?:^|\s)[$¥￥]([\p{L}\p{N}_:-]+)/giu;
    let match;
    while ((match = re.exec(text)) !== null) {
        const handle = match[1];
        const meta = resolveMentionedAgentMeta(handle);
        if (meta)
            return { ...meta, handle };
    }
    return undefined;
}
/**
 * Forward-matching `UserTextRule` compatible with `@deepseek-ai/dsh-client-ui-conversation`.
 * Matches `$<agent>` tokens at whitespace/start boundaries (ignoring `$100` currency strings).
 */
export const agentDelegateUserTextRule = {
    id: AGENT_MENTION_USER_TEXT_ID,
    order: 25,
    match(text, from) {
        const re = /(?<!\S)[$¥￥]([\p{L}\p{N}_:-]+)/gu;
        re.lastIndex = from;
        let match;
        while ((match = re.exec(text)) !== null) {
            const full = match[0];
            const rawToken = full.replace(/[.,;:!?，。；：！？]+$/u, '');
            if (rawToken.length <= 1)
                continue;
            const handle = rawToken.slice(1);
            const meta = resolveMentionedAgentMeta(handle);
            if (!meta)
                continue;
            return {
                id: AGENT_MENTION_USER_TEXT_ID,
                start: match.index,
                end: match.index + rawToken.length,
                data: {
                    agentId: meta.agentId,
                    handle,
                    displayName: meta.displayName,
                },
            };
        }
        return undefined;
    },
};
/**
 * Vibrant violet inline chip rendered inside DSH user message bubbles for `$workbuddy`, `$claude`, etc.
 * Deliberately uses a distinct royal-violet palette (#6d28d9 / #f3e8ff / #c4b5fd) so users immediately
 * distinguish third-party agent delegation tags from DSH's default blue/slate file & cloud-doc chips.
 */
export function AgentMentionChip({ node, raw, interactive, onOpenManage }) {
    const tok = getAgentBrandToken(node.data.agentId);
    const clickable = Boolean(interactive && onOpenManage);
    return (_jsxs("span", { "data-testid": `agent-mention-chip-${node.data.agentId}`, "data-agent-delegate-chip": "true", role: clickable ? 'button' : undefined, tabIndex: clickable ? 0 : undefined, title: `已委托给第三方智能体：${node.data.displayName} (${raw})`, onClick: clickable ? () => onOpenManage?.() : undefined, onKeyDown: clickable
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenManage?.();
                }
            }
            : undefined, style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: '1px 7px 1px 5px',
            margin: '0 2px',
            borderRadius: 6,
            background: 'linear-gradient(135deg, #f3e8ff 0%, #ede9fe 100%)',
            border: '1px solid #c4b5fd',
            color: '#6d28d9',
            fontSize: '0.92em',
            fontWeight: 650,
            lineHeight: 1.45,
            verticalAlign: 'baseline',
            cursor: clickable ? 'pointer' : 'default',
            boxShadow: '0 1px 2px rgba(109, 40, 217, 0.08)',
            whiteSpace: 'nowrap',
        }, children: [_jsx("span", { "aria-hidden": "true", style: {
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 15,
                    height: 15,
                    borderRadius: 4,
                    background: '#6d28d9',
                    color: '#ffffff',
                    fontSize: 10,
                    fontWeight: 700,
                    lineHeight: 1,
                    flexShrink: 0,
                }, children: tok.mark }), _jsxs("span", { children: ["$", node.data.displayName] })] }));
}
//# sourceMappingURL=AgentMentionChip.js.map