import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, normalize, resolve } from 'node:path';
import { getCustomAgentPreset } from '../shared/presets.js';
export class SandboxViolationError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = 'SandboxViolationError';
        this.code = code;
    }
}
const SAFE_COMMON_ENV_KEYS = new Set([
    'PATH',
    'HOME',
    'USER',
    'LOGNAME',
    'SHELL',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'TERM',
    'TMPDIR',
    'TEMP',
    'TMP',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'XDG_CACHE_HOME',
    'XDG_RUNTIME_DIR',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'ALL_PROXY',
    'http_proxy',
    'https_proxy',
    'no_proxy',
    'all_proxy',
    'NODE_EXTRA_CA_CERTS',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'SYSTEMROOT',
    'COMSPEC',
    'APPDATA',
    'LOCALAPPDATA',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
]);
const AGENT_EXTRA_ENV_PREFIXES = {
    workbuddy: ['WORKBUDDY_', 'CODEBUDDY_'],
    claude: ['ANTHROPIC_', 'CLAUDE_'],
    codex: ['OPENAI_', 'CODEX_'],
    cursor: ['CURSOR_'],
    antigravity: ['ANTIGRAVITY_', 'AGY_', 'GEMINI_', 'GOOGLE_'],
    qwen: ['QWEN_', 'DASHSCOPE_'],
    doubao: ['DOUBAO_', 'ARK_', 'VOLC_'],
    gemini: ['GEMINI_', 'GOOGLE_'],
    opencode: ['OPENCODE_', 'OPENAI_', 'ANTHROPIC_', 'GEMINI_'],
    aider: ['AIDER_', 'OPENAI_', 'ANTHROPIC_', 'GEMINI_', 'OPENROUTER_'],
    custom: [],
};
const BLOCKED_ENV_PATTERNS = [
    /^DSH_/i,
    /^DEEPSEEK_/i,
    /^TYPERT_/i,
    /^CORDIS_/i,
    /^WPS_/i,
    /^FEISHU_/i,
    /^LARK_/i,
    /^TENCENT_/i,
    /_INTERNAL_SECRET$/i,
];
function isBlockedSecretEnv(key) {
    return BLOCKED_ENV_PATTERNS.some(re => re.test(key));
}
/**
 * Build a sanitized subprocess environment preserving safe OS/proxy variables
 * and only the target agent's own variables while strictly stripping DSH secrets
 * and unrelated host credentials.
 */
export function buildSanitizedEnv(agentId, sourceEnv = process.env, extraAllowedKeys = [], extraAllowedPrefixes = []) {
    const baseKey = agentId.startsWith('custom') ? 'custom' : agentId;
    const presetPrefixes = agentId.startsWith('custom:')
        ? (getCustomAgentPreset(agentId)?.envPrefixes ?? [])
        : [];
    const prefixes = [
        ...(AGENT_EXTRA_ENV_PREFIXES[baseKey] ?? []),
        ...presetPrefixes,
        ...extraAllowedPrefixes,
    ];
    const extraSet = new Set(extraAllowedKeys);
    const sanitized = {};
    for (const [key, value] of Object.entries(sourceEnv)) {
        if (value === undefined)
            continue;
        if (isBlockedSecretEnv(key))
            continue;
        if (SAFE_COMMON_ENV_KEYS.has(key)
            || extraSet.has(key)
            || prefixes.some(prefix => key.startsWith(prefix))) {
            sanitized[key] = value;
        }
    }
    return sanitized;
}
function getForbiddenRoots() {
    const home = homedir();
    const candidates = [
        '/',
        '/etc',
        '/private/etc',
        '/usr',
        '/bin',
        '/sbin',
        '/System',
        '/var/root',
        '/root',
        '/proc',
        '/sys',
        resolve(home, '.ssh'),
        resolve(home, '.gnupg'),
        resolve(home, '.aws'),
        resolve(home, '.kube'),
    ];
    const resolved = [];
    for (const c of candidates) {
        const norm = normalize(c).replace(/\/+$/, '') || '/';
        resolved.push(norm);
        try {
            if (existsSync(c)) {
                const real = realpathSync(c).replace(/\/+$/, '') || '/';
                if (!resolved.includes(real))
                    resolved.push(real);
            }
        }
        catch {
            // Ignore unreadable system roots.
        }
    }
    return resolved;
}
/**
 * Validate `cwd` is an existing absolute directory outside forbidden system/sensitive roots.
 */
export function validateWorkspaceCwd(cwd) {
    if (!cwd || typeof cwd !== 'string' || !isAbsolute(cwd)) {
        throw new SandboxViolationError('INVALID_CWD', `Workspace cwd must be an absolute path: ${String(cwd)}`);
    }
    const normalized = normalize(cwd);
    if (!existsSync(normalized)) {
        throw new SandboxViolationError('INVALID_CWD', `Workspace cwd does not exist: ${normalized}`);
    }
    let stats;
    try {
        stats = statSync(normalized);
    }
    catch (err) {
        throw new SandboxViolationError('INVALID_CWD', `Cannot stat workspace cwd ${normalized}: ${String(err)}`);
    }
    if (!stats.isDirectory()) {
        throw new SandboxViolationError('INVALID_CWD', `Workspace cwd is not a directory: ${normalized}`);
    }
    let real = normalized;
    try {
        real = realpathSync(normalized);
    }
    catch {
        real = normalized;
    }
    const comparable = real.replace(/\/+$/, '') || '/';
    const forbidden = getForbiddenRoots();
    for (const root of forbidden) {
        if (root === '/') {
            if (comparable === '/') {
                throw new SandboxViolationError('FORBIDDEN_CWD', `Refusing to run local agent in filesystem root: ${real}`);
            }
            continue;
        }
        if (comparable === root || comparable.startsWith(`${root}/`)) {
            throw new SandboxViolationError('FORBIDDEN_CWD', `Refusing to run local agent in sensitive system path: ${real}`);
        }
    }
    return real;
}
const DESTRUCTIVE_PATTERNS = [
    { pattern: /(?:^|[;&|]\s*)rm\s+[^\n]*-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+(?:\/(?:\s|$|\*)|~(?:\/|\s|$)|\$HOME(?:\/|\s|$))/i, reason: 'Recursive force deletion targeting root or home directory' },
    { pattern: /(?:^|[;&|]\s*)rm\s+[^\n]*-[a-zA-Z]*f[a-zA-Z]*r[a-zA-Z]*\s+(?:\/(?:\s|$|\*)|~(?:\/|\s|$)|\$HOME(?:\/|\s|$))/i, reason: 'Recursive force deletion targeting root or home directory' },
    { pattern: /\bgit\s+push\b[^\n]*(?:--force(?:-with-lease)?|\s-f(?:\s|$))/i, reason: 'Force pushing git history' },
    { pattern: /\b(?:curl|wget)\b[^\n]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh)\b/i, reason: 'Piping remote script directly into shell' },
    { pattern: /\bmkfs(?:\.[a-z0-9]+)?\b|\bdd\s+if=.*\bof=\/dev\//i, reason: 'Raw disk formatting or block device overwrite' },
    { pattern: /\bchmod\s+-R\s+777\s+\//i, reason: 'Recursive global permission modification on root' },
    { pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, reason: 'Fork bomb pattern' },
];
/**
 * Detect high-risk destructive shell commands that MUST always escalate to explicit
 * user approval even when permissionMode === 'auto'.
 */
export function checkDestructiveCommand(command) {
    const trimmed = command.trim();
    for (const { pattern, reason } of DESTRUCTIVE_PATTERNS) {
        if (pattern.test(trimmed)) {
            return { destructive: true, reason };
        }
    }
    return { destructive: false };
}
//# sourceMappingURL=sandbox.js.map