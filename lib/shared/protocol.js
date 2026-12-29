/**
 * Cross-runtime protocol contracts shared between Host (`src/host/`) and Shell (`src/shell/`).
 * Shell modules MUST import shared types exclusively from here and NEVER import `src/host/`.
 */
export const DEFAULT_LOCAL_AGENT_SETTINGS = {
    defaultPermissionMode: 'approve',
    totalTimeoutSeconds: 600,
    idleTimeoutSeconds: 120,
    maxConcurrency: 2,
    autoInstallBridges: false,
    enableWorktreeIsolation: false,
    customAgents: [],
    agentModels: {},
    agentModelPresets: {},
};
export const LOCAL_AGENT_TOOL_NAME = 'delegate_local_agent';
export const MAX_EVENT_PREVIEW_BYTES = 4 * 1024;
export const MAX_RENDER_CHARS = 4000;
export const DEFAULT_APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;
export const PRE_TIMEOUT_WARNING_SECONDS = 30;
export const TIMEOUT_EXTENSION_SECONDS = 300;
export const PROBE_TIMEOUT_MS = 5000;
export const AGENT_BRAND_TOKENS = {
    dsh: { accent: '#11654f', soft: '#e1f3ea', line: '#bcdcc9', mark: 'D' },
    workbuddy: { accent: '#006eff', soft: '#eaf3ff', line: '#bdd7ff', mark: '⚡' },
    claude: { accent: '#c96442', soft: '#fdf1ec', line: '#efc9ba', mark: '🟠' },
    codex: { accent: '#0f8a6c', soft: '#e6f6f1', line: '#b4e2d5', mark: '🟢' },
    cursor: { accent: '#3b5bdb', soft: '#edf1fe', line: '#c5d1fa', mark: '🔵' },
    antigravity: { accent: '#6d4aff', soft: '#f2efff', line: '#d4c8ff', mark: '🟣' },
    qwen: { accent: '#615ced', soft: '#f0effe', line: '#cfcdfb', mark: '✦' },
    doubao: { accent: '#0084ff', soft: '#e8f4ff', line: '#b8dcff', mark: '◉' },
    gemini: { accent: '#1a73e8', soft: '#e8f0fe', line: '#aecbfa', mark: '✦' },
    opencode: { accent: '#0b7285', soft: '#e3fafc', line: '#99e9f2', mark: '⌘' },
    aider: { accent: '#2b8a3e', soft: '#ebfbee', line: '#b2f2bb', mark: '◈' },
    'custom:gemini': { accent: '#1a73e8', soft: '#e8f0fe', line: '#aecbfa', mark: '✦' },
    'custom:opencode': { accent: '#0b7285', soft: '#e3fafc', line: '#99e9f2', mark: '⌘' },
    'custom:aider': { accent: '#2b8a3e', soft: '#ebfbee', line: '#b2f2bb', mark: '◈' },
    custom: { accent: '#11654f', soft: '#eaf0ec', line: '#dce5e0', mark: '◆' },
};
export const STATUS_TOKENS = {
    warn: { fg: '#8a4b12', bg: '#fff5e8', line: '#ecd3b4' },
    danger: { fg: '#a63d2f', bg: '#f9ecea', line: '#ebc5bf' },
};
export function getAgentBrandToken(agentId) {
    return AGENT_BRAND_TOKENS[agentId] ?? AGENT_BRAND_TOKENS.custom;
}
export function truncateUtf8Bytes(input, maxBytes) {
    if (input.length === 0)
        return input;
    const encoder = new TextEncoder();
    const bytes = encoder.encode(input);
    if (bytes.byteLength <= maxBytes)
        return input;
    const suffix = '\n…[truncated]';
    const suffixBytes = encoder.encode(suffix).byteLength;
    const budget = Math.max(0, maxBytes - suffixBytes);
    const decoder = new TextDecoder('utf-8', { fatal: false });
    return decoder.decode(bytes.slice(0, budget)).replace(/\uFFFD+$/, '') + suffix;
}
export function formatCompactSummaryForDsh(result) {
    const lines = [
        `[${result.displayName} (${result.agent}) · ${result.status}]`,
        `Run ID: ${result.runId} | Duration: ${(result.metrics.durationMs / 1000).toFixed(1)}s | Files changed: ${result.metrics.filesChanged}`,
    ];
    if (result.localSessionId) {
        lines.push(`Local Session: ${result.localSessionId}`);
    }
    if (result.worktreePath) {
        lines.push(`Worktree: ${result.worktreePath}`);
    }
    if (result.summary.trim().length > 0) {
        lines.push('', '### Summary', result.summary.trim());
    }
    if (result.diffs.length > 0) {
        lines.push('', '### Changed Files');
        for (const d of result.diffs) {
            lines.push(`- ${d.path} (+${d.additions} / -${d.deletions})`);
        }
    }
    if (result.error) {
        lines.push('', '### Error', result.error);
    }
    const full = lines.join('\n');
    if (full.length <= MAX_RENDER_CHARS)
        return full;
    const tailNotice = '\n…[truncated to fit DSH context budget]';
    return full.slice(0, MAX_RENDER_CHARS - tailNotice.length) + tailNotice;
}
//# sourceMappingURL=protocol.js.map