/**
 * Safe, bounded-timeout, strictly read-only quota & usage collector for local agent CLIs.
 *
 * Security & privacy guarantees:
 * - NEVER reads, logs, or returns API keys, OAuth tokens, or credential files.
 * - Reads ONLY non-secret local telemetry/stats files (e.g., Codex rollout `rate_limits`,
 *   Claude `stats-cache.json`, Gemini `selectedAuthType`) and read-only CLI subcommands
 *   (`claude auth status`, `cursor-agent about`, `opencode stats --days 30`) via `execFile`
 *   with `shell: false` and a strict 2s timeout.
 * - Never fabricates quota numbers: returns `undefined` when no real quota, plan tier,
 *   or tracked usage data exists for an agent.
 */
import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { whichBinary } from './adapters/claude.js';
const execFileAsync = promisify(execFile);
const QUOTA_CMD_TIMEOUT_MS = 2000;
const QUOTA_CACHE_TTL_MS = 60_000;
const CODEX_TAIL_BYTES = 64 * 1024;
const ANSI_RE = /\x1B\[[0-9;]*[a-zA-Z]/g;
const quotaCache = new Map();
export function clearQuotaCache() {
    quotaCache.clear();
}
function clampPercent(n) {
    if (!Number.isFinite(n))
        return 0;
    return Math.max(0, Math.min(100, Math.round(n)));
}
export function toneForUsedPercent(usedPercent) {
    if (usedPercent >= 90)
        return 'danger';
    if (usedPercent >= 70)
        return 'warn';
    return 'ok';
}
export function formatCompactTokens(tokens) {
    if (!Number.isFinite(tokens) || tokens <= 0)
        return '0';
    if (tokens >= 1_000_000)
        return `${(tokens / 1_000_000).toFixed(1)}M`;
    if (tokens >= 1_000)
        return `${(tokens / 1_000).toFixed(1)}k`;
    return `${Math.round(tokens)}`;
}
export function formatResetTimeHint(resetsAt, nowMs = Date.now()) {
    let targetMs;
    if (typeof resetsAt === 'number' && Number.isFinite(resetsAt)) {
        // Codex uses Unix seconds; guard against ms timestamps
        targetMs = resetsAt > 1e12 ? resetsAt : resetsAt * 1000;
    }
    else if (typeof resetsAt === 'string' && resetsAt.trim()) {
        const parsed = Date.parse(resetsAt);
        if (Number.isFinite(parsed))
            targetMs = parsed;
    }
    if (!targetMs)
        return { expired: false };
    if (targetMs <= nowMs)
        return { label: '已重置', expired: true };
    const diffMin = Math.round((targetMs - nowMs) / 60_000);
    const target = new Date(targetMs);
    const hh = String(target.getHours()).padStart(2, '0');
    const mm = String(target.getMinutes()).padStart(2, '0');
    if (diffMin < 60) {
        return { label: `${Math.max(1, diffMin)}m 后重置`, expired: false };
    }
    const now = new Date(nowMs);
    const sameDay = now.getFullYear() === target.getFullYear()
        && now.getMonth() === target.getMonth()
        && now.getDate() === target.getDate();
    if (sameDay) {
        return { label: `${hh}:${mm} 重置`, expired: false };
    }
    const mo = String(target.getMonth() + 1).padStart(2, '0');
    const da = String(target.getDate()).padStart(2, '0');
    return { label: `${mo}-${da} ${hh}:${mm} 重置`, expired: false };
}
function formatWindowDurationLabel(minutes, fallback) {
    if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0)
        return fallback;
    if (minutes >= 1440 && minutes % 1440 === 0) {
        const days = Math.round(minutes / 1440);
        return `${days} 天窗口`;
    }
    if (minutes >= 60 && minutes % 60 === 0) {
        const hours = Math.round(minutes / 60);
        return `${hours}h 窗口`;
    }
    return `${Math.round(minutes)}m 窗口`;
}
function formatCodexPlanLabel(planType) {
    if (typeof planType !== 'string' || !planType.trim())
        return undefined;
    const key = planType.trim().toLowerCase();
    switch (key) {
        case 'plus': return 'ChatGPT Plus';
        case 'pro': return 'ChatGPT Pro';
        case 'team': return 'ChatGPT Team';
        case 'enterprise': return 'ChatGPT Enterprise';
        case 'free': return 'ChatGPT Free';
        default: return planType.trim();
    }
}
function buildQuotaWindowFromBucket(bucket, fallbackLabel, nowMs) {
    const rawUsed = typeof bucket.used_percent === 'number'
        ? bucket.used_percent
        : typeof bucket.usedPercent === 'number'
            ? bucket.usedPercent
            : typeof bucket.utilization === 'number'
                ? (bucket.utilization <= 1 ? bucket.utilization * 100 : bucket.utilization)
                : undefined;
    if (rawUsed === undefined || !Number.isFinite(rawUsed))
        return undefined;
    const resetInfo = formatResetTimeHint(bucket.resets_at ?? bucket.resetsAt, nowMs);
    const usedPercent = resetInfo.expired ? 0 : clampPercent(rawUsed);
    const remainingPercent = 100 - usedPercent;
    const label = formatWindowDurationLabel(bucket.window_minutes ?? bucket.windowMinutes, fallbackLabel);
    return {
        label,
        usedPercent,
        remainingPercent,
        valueText: resetInfo.expired ? '剩余 100% (已重置)' : `剩余 ${remainingPercent}%`,
        resetsAt: resetInfo.expired ? undefined : resetInfo.label,
        tone: toneForUsedPercent(usedPercent),
    };
}
/**
 * Parse the most recent `rate_limits` snapshot from the tail of a Codex rollout JSONL file.
 */
export function parseCodexRateLimitsFromJsonl(tailText, nowMs = Date.now()) {
    const lines = tailText.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i]?.trim();
        if (!line || !line.includes('rate_limits'))
            continue;
        try {
            const obj = JSON.parse(line);
            const payload = (obj.payload && typeof obj.payload === 'object' ? obj.payload : obj);
            const info = (payload.info && typeof payload.info === 'object' ? payload.info : payload);
            const rl = (payload.rate_limits ?? info.rate_limits ?? obj.rate_limits);
            if (!rl || typeof rl !== 'object')
                continue;
            const windows = [];
            if (rl.primary && typeof rl.primary === 'object') {
                const w = buildQuotaWindowFromBucket(rl.primary, '5h 窗口', nowMs);
                if (w)
                    windows.push(w);
            }
            if (rl.secondary && typeof rl.secondary === 'object') {
                const w = buildQuotaWindowFromBucket(rl.secondary, '7 天窗口', nowMs);
                if (w)
                    windows.push(w);
            }
            if (windows.length === 0)
                continue;
            return {
                planLabel: formatCodexPlanLabel(rl.plan_type ?? rl.planType),
                windows,
                source: 'native-quota',
                checkHint: '/status',
                updatedAt: new Date(nowMs).toISOString(),
            };
        }
        catch {
            // Ignore partial first line from tail read or malformed JSONL line
        }
    }
    return undefined;
}
function readTailSync(filePath, maxBytes) {
    let fd;
    try {
        const st = statSync(filePath);
        if (!st.isFile() || st.size <= 0)
            return undefined;
        const size = Math.min(st.size, maxBytes);
        const offset = Math.max(0, st.size - size);
        fd = openSync(filePath, 'r');
        const buf = Buffer.allocUnsafe(size);
        const bytesRead = readSync(fd, buf, 0, size, offset);
        return buf.subarray(0, bytesRead).toString('utf8');
    }
    catch {
        return undefined;
    }
    finally {
        if (fd !== undefined) {
            try {
                closeSync(fd);
            }
            catch {
                // Ignore close error
            }
        }
    }
}
function findNewestCodexRolloutFile(sessionsRoot) {
    if (!existsSync(sessionsRoot))
        return undefined;
    // Codex stores sessions under ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
    // Walk descending by sorted directory name to locate the newest file in O(depth) time.
    const walkNewest = (dir, depth) => {
        if (depth > 4)
            return undefined;
        let entries;
        try {
            entries = readdirSync(dir).sort().reverse();
        }
        catch {
            return undefined;
        }
        for (const name of entries) {
            const full = join(dir, name);
            if (name.startsWith('rollout-') && name.endsWith('.jsonl')) {
                return full;
            }
            try {
                if (statSync(full).isDirectory()) {
                    const nested = walkNewest(full, depth + 1);
                    if (nested)
                        return nested;
                }
            }
            catch {
                // Ignore unreadable entry
            }
        }
        return undefined;
    };
    return walkNewest(sessionsRoot, 0);
}
/**
 * Parse non-secret JSON output from `claude auth status`.
 */
export function parseClaudeAuthStatus(stdout) {
    const clean = stdout.replace(ANSI_RE, '').trim();
    if (!clean)
        return {};
    try {
        const data = JSON.parse(clean);
        const loggedIn = typeof data.loggedIn === 'boolean' ? data.loggedIn : undefined;
        const authMethod = typeof data.authMethod === 'string' ? data.authMethod.toLowerCase() : '';
        const subType = typeof data.subscriptionType === 'string' && data.subscriptionType.trim()
            ? data.subscriptionType.trim()
            : undefined;
        let planLabel;
        if (subType) {
            planLabel = /^claude/i.test(subType) ? subType : `Claude ${subType}`;
        }
        else if (authMethod === 'claudeai' || authMethod === 'oauth') {
            planLabel = 'Claude 订阅';
        }
        else if (authMethod === 'api_key' || authMethod === 'apikey') {
            planLabel = 'API Key 按量';
        }
        return { loggedIn, planLabel };
    }
    catch {
        return {};
    }
}
/**
 * Parse non-secret usage/rate-limit telemetry from `~/.claude/stats-cache.json`.
 */
export function parseClaudeStatsCache(raw, planLabel, nowMs = Date.now()) {
    if (!raw || typeof raw !== 'object')
        return undefined;
    const data = raw;
    // 1. Prefer native rate_limits percentages if present
    const rl = (data.rate_limits ?? data.rateLimits);
    if (rl && typeof rl === 'object') {
        const windows = [];
        const fiveH = (rl.five_hour ?? rl.fiveHour ?? rl.primary);
        const sevenD = (rl.seven_day ?? rl.sevenDay ?? rl.secondary);
        if (fiveH && typeof fiveH === 'object') {
            const w = buildQuotaWindowFromBucket(fiveH, '5h 窗口', nowMs);
            if (w)
                windows.push(w);
        }
        if (sevenD && typeof sevenD === 'object') {
            const w = buildQuotaWindowFromBucket(sevenD, '7 天窗口', nowMs);
            if (w)
                windows.push(w);
        }
        if (windows.length > 0) {
            return {
                planLabel,
                windows,
                source: 'native-quota',
                checkHint: '/usage',
                updatedAt: new Date(nowMs).toISOString(),
            };
        }
    }
    // 2. Otherwise summarize real cumulative/today token & cost statistics from stats-cache.json
    const windows = [];
    const todayStr = new Date(nowMs).toISOString().slice(0, 10);
    if (Array.isArray(data.dailyModelTokens)) {
        const todayEntry = data.dailyModelTokens.find((item) => Boolean(item && typeof item === 'object' && item.date === todayStr));
        if (todayEntry && todayEntry.tokensByModel && typeof todayEntry.tokensByModel === 'object') {
            const todayTokens = Object.values(todayEntry.tokensByModel)
                .reduce((acc, v) => acc + (typeof v === 'number' && Number.isFinite(v) ? v : 0), 0);
            if (todayTokens > 0) {
                windows.push({
                    label: '今日用量',
                    valueText: `${formatCompactTokens(todayTokens)} tokens`,
                    tone: 'neutral',
                });
            }
        }
    }
    if (data.modelUsage && typeof data.modelUsage === 'object') {
        let totalTokens = 0;
        let totalCostUsd = 0;
        for (const usage of Object.values(data.modelUsage)) {
            if (!usage || typeof usage !== 'object')
                continue;
            const u = usage;
            const input = typeof u.inputTokens === 'number' ? u.inputTokens : 0;
            const output = typeof u.outputTokens === 'number' ? u.outputTokens : 0;
            const cacheRead = typeof u.cacheReadInputTokens === 'number' ? u.cacheReadInputTokens : 0;
            const cacheWrite = typeof u.cacheCreationInputTokens === 'number' ? u.cacheCreationInputTokens : 0;
            totalTokens += input + output + cacheRead + cacheWrite;
            if (typeof u.costUSD === 'number' && Number.isFinite(u.costUSD)) {
                totalCostUsd += u.costUSD;
            }
        }
        if (totalTokens > 0 || totalCostUsd > 0) {
            const parts = [];
            if (totalTokens > 0)
                parts.push(`${formatCompactTokens(totalTokens)} tokens`);
            if (totalCostUsd > 0)
                parts.push(`$${totalCostUsd.toFixed(2)}`);
            windows.push({
                label: '累计用量',
                valueText: parts.join(' · '),
                tone: 'neutral',
            });
        }
    }
    if (windows.length === 0)
        return undefined;
    return {
        planLabel,
        windows: windows.slice(0, 2),
        source: 'native-stats',
        checkHint: '/usage',
        updatedAt: new Date(nowMs).toISOString(),
    };
}
/**
 * Parse Subscription Tier from `cursor-agent about` stdout (ignoring `Unknown` / empty).
 */
export function parseCursorAboutTier(stdout) {
    const clean = stdout.replace(ANSI_RE, '');
    const match = clean.match(/Subscription\s+Tier\s*[:：]\s*([^\r\n]+)/i);
    if (!match)
        return undefined;
    const tier = match[1].trim();
    if (!tier || /^(unknown|n\/a|none|-)$/i.test(tier))
        return undefined;
    return tier;
}
/**
 * Parse 30-day session/token/cost usage from `opencode stats --days 30` stdout.
 */
export function parseOpencodeStatsOutput(stdout, nowMs = Date.now()) {
    const clean = stdout.replace(ANSI_RE, '');
    if (!clean.trim() || /no activity in this range/i.test(clean))
        return undefined;
    const sessionsMatch = clean.match(/Sessions\s*[:│|]?\s*([\d,]+)/i);
    const costMatch = clean.match(/(?:Total\s+)?Cost\s*[:│|]?\s*\$?([\d.,]+)/i);
    const inputMatch = clean.match(/Input(?:\s+Tokens)?\s*[:│|]?\s*([\d.,]+[kKmM]?)/i);
    const outputMatch = clean.match(/Output(?:\s+Tokens)?\s*[:│|]?\s*([\d.,]+[kKmM]?)/i);
    const totalTokMatch = clean.match(/Total\s+Tokens\s*[:│|]?\s*([\d.,]+[kKmM]?)/i);
    const sessions = sessionsMatch ? Number(sessionsMatch[1].replace(/,/g, '')) : 0;
    const cost = costMatch ? Number(costMatch[1].replace(/,/g, '')) : 0;
    const tokLabel = totalTokMatch?.[1] ?? (inputMatch && outputMatch ? `${inputMatch[1]}/${outputMatch[1]}` : undefined);
    const parts = [];
    if (sessions > 0)
        parts.push(`${sessions} 次会话`);
    if (tokLabel && tokLabel !== '0')
        parts.push(`${tokLabel} tokens`);
    if (cost > 0)
        parts.push(`$${cost.toFixed(2)}`);
    if (parts.length === 0)
        return undefined;
    return {
        windows: [
            {
                label: '30 天用量',
                valueText: parts.join(' · '),
                tone: 'neutral',
            },
        ],
        source: 'native-stats',
        checkHint: 'opencode stats',
        updatedAt: new Date(nowMs).toISOString(),
    };
}
/**
 * Build Gemini CLI quota info from non-secret `selectedAuthType` and DSH-tracked daily runs.
 */
export function buildGeminiQuotaInfo(selectedAuthType, todayRunCount, nowMs = Date.now()) {
    const auth = selectedAuthType?.trim().toLowerCase();
    if (!auth)
        return undefined;
    if (auth === 'oauth-personal' || auth === 'login-with-google') {
        const dailyCap = 1000;
        const used = Math.max(0, todayRunCount);
        const usedPercent = clampPercent((used / dailyCap) * 100);
        const remainingPercent = 100 - usedPercent;
        return {
            planLabel: 'Google OAuth',
            windows: [
                {
                    label: '每日免费额度',
                    usedPercent,
                    remainingPercent,
                    valueText: used > 0 ? `已委托 ${used} / 1,000 次` : '1,000 次/日 · 剩余 100%',
                    tone: toneForUsedPercent(usedPercent),
                },
            ],
            source: 'native-quota',
            checkHint: '/stats',
            updatedAt: new Date(nowMs).toISOString(),
        };
    }
    if (auth === 'gemini-api-key' || auth === 'vertex-ai') {
        const planLabel = auth === 'vertex-ai' ? 'Vertex AI' : 'API Key 按量';
        if (todayRunCount <= 0) {
            return {
                planLabel,
                windows: [
                    {
                        label: '计费模式',
                        valueText: auth === 'vertex-ai' ? 'Vertex AI 配额' : '按 API Key 用量计费',
                        tone: 'neutral',
                    },
                ],
                source: 'native-stats',
                checkHint: '/stats',
                updatedAt: new Date(nowMs).toISOString(),
            };
        }
        return {
            planLabel,
            windows: [
                {
                    label: '今日委托',
                    valueText: `${todayRunCount} 次任务`,
                    tone: 'neutral',
                },
            ],
            source: 'session-tracked',
            checkHint: '/stats',
            updatedAt: new Date(nowMs).toISOString(),
        };
    }
    return undefined;
}
/**
 * Build a fallback usage window strictly from real runs tracked by LocalAgentManager.
 * Returns `undefined` if this agent has zero tracked runs.
 */
export function buildTrackedRunQuotaInfo(agentId, runs, planLabel, nowMs = Date.now()) {
    const agentRuns = runs.filter(r => r.agent === agentId);
    if (agentRuns.length === 0)
        return undefined;
    let totalTokens = 0;
    let totalCostUsd = 0;
    for (const run of agentRuns) {
        totalTokens += (run.metrics.inputTokens ?? 0) + (run.metrics.outputTokens ?? 0);
        totalCostUsd += run.metrics.costUsd ?? 0;
    }
    const parts = [`${agentRuns.length} 次委托`];
    if (totalTokens > 0)
        parts.push(`${formatCompactTokens(totalTokens)} tokens`);
    if (totalCostUsd > 0)
        parts.push(`$${totalCostUsd.toFixed(3)}`);
    return {
        planLabel,
        windows: [
            {
                label: '本机委托用量',
                valueText: parts.join(' · '),
                tone: 'neutral',
            },
        ],
        source: 'session-tracked',
        updatedAt: new Date(nowMs).toISOString(),
    };
}
async function defaultExecCommand(cmd, args, timeoutMs) {
    try {
        const { stdout } = await execFileAsync(cmd, args, {
            timeout: timeoutMs,
            maxBuffer: 256 * 1024,
            windowsHide: true,
        });
        return stdout;
    }
    catch {
        return undefined;
    }
}
function readGeminiSelectedAuthType(home) {
    const filePath = join(home, '.gemini', 'settings.json');
    if (!existsSync(filePath))
        return undefined;
    try {
        const data = JSON.parse(readFileSync(filePath, 'utf8'));
        if (typeof data.selectedAuthType === 'string')
            return data.selectedAuthType;
        const sec = data.security;
        const auth = sec?.auth;
        if (typeof auth?.selectedType === 'string')
            return auth.selectedType;
        return undefined;
    }
    catch {
        return undefined;
    }
}
function countTodayRuns(agentId, runs, nowMs) {
    const todayPrefix = new Date(nowMs).toISOString().slice(0, 10);
    return runs.filter(r => r.agent === agentId && r.startedAt.startsWith(todayPrefix)).length;
}
/**
 * Collect real quota / subscription / usage information for a single probed local agent.
 * Fast, read-only, 60s-cached, and never touches secrets.
 */
export async function collectLocalAgentQuota(status, runs, deps) {
    if (status.state === 'not-installed' || status.state === 'unavailable') {
        return undefined;
    }
    const nowMs = deps?.nowMs ?? Date.now();
    const useCache = !deps?.force && !deps?.homeDir && !deps?.execCommand;
    if (useCache) {
        const cached = quotaCache.get(status.id);
        if (cached && cached.expiresAt > nowMs) {
            return cached.quota;
        }
    }
    const home = deps?.homeDir ?? homedir();
    const execCmd = deps?.execCommand ?? defaultExecCommand;
    const findBin = deps?.findBinary ?? whichBinary;
    let quota;
    try {
        switch (status.id) {
            case 'codex': {
                const newest = findNewestCodexRolloutFile(join(home, '.codex', 'sessions'));
                if (newest) {
                    const tail = readTailSync(newest, CODEX_TAIL_BYTES);
                    if (tail) {
                        quota = parseCodexRateLimitsFromJsonl(tail, nowMs);
                    }
                }
                if (!quota) {
                    quota = buildTrackedRunQuotaInfo(status.id, runs, undefined, nowMs);
                }
                break;
            }
            case 'claude': {
                const bin = status.executablePath ?? (await findBin('claude'));
                const authStdout = bin ? await execCmd(bin, ['auth', 'status'], QUOTA_CMD_TIMEOUT_MS) : undefined;
                const authInfo = authStdout ? parseClaudeAuthStatus(authStdout) : {};
                const statsPath = join(home, '.claude', 'stats-cache.json');
                if (existsSync(statsPath)) {
                    try {
                        const rawStats = JSON.parse(readFileSync(statsPath, 'utf8'));
                        quota = parseClaudeStatsCache(rawStats, authInfo.planLabel, nowMs);
                    }
                    catch {
                        // Ignore corrupt/unreadable stats cache
                    }
                }
                if (!quota) {
                    quota = buildTrackedRunQuotaInfo(status.id, runs, authInfo.planLabel, nowMs);
                }
                if (!quota && authInfo.planLabel) {
                    quota = {
                        planLabel: authInfo.planLabel,
                        windows: [
                            {
                                label: '计费模式',
                                valueText: authInfo.planLabel === 'API Key 按量' ? 'API Key 按量计费' : '订阅额度（CLI 输入 /usage 查看）',
                                tone: 'neutral',
                            },
                        ],
                        source: 'native-stats',
                        checkHint: '/usage',
                        updatedAt: new Date(nowMs).toISOString(),
                    };
                }
                break;
            }
            case 'gemini': {
                const selectedAuth = readGeminiSelectedAuthType(home);
                const todayRuns = countTodayRuns(status.id, runs, nowMs);
                quota = buildGeminiQuotaInfo(selectedAuth, todayRuns, nowMs);
                if (!quota) {
                    quota = buildTrackedRunQuotaInfo(status.id, runs, undefined, nowMs);
                }
                break;
            }
            case 'cursor': {
                const bin = status.executablePath ?? (await findBin('cursor-agent')) ?? (await findBin('agent'));
                const aboutOut = bin ? await execCmd(bin, ['about'], QUOTA_CMD_TIMEOUT_MS) : undefined;
                const tier = aboutOut ? parseCursorAboutTier(aboutOut) : undefined;
                const tracked = buildTrackedRunQuotaInfo(status.id, runs, tier ? `Cursor ${tier}` : undefined, nowMs);
                if (tracked) {
                    quota = tracked;
                }
                else if (tier) {
                    quota = {
                        planLabel: `Cursor ${tier}`,
                        windows: [
                            {
                                label: '订阅计划',
                                valueText: `${tier} 订阅`,
                                tone: 'ok',
                            },
                        ],
                        source: 'native-stats',
                        updatedAt: new Date(nowMs).toISOString(),
                    };
                }
                break;
            }
            case 'opencode': {
                const bin = status.executablePath ?? (await findBin('opencode'));
                const statsOut = bin ? await execCmd(bin, ['stats', '--days', '30'], QUOTA_CMD_TIMEOUT_MS) : undefined;
                quota = statsOut ? parseOpencodeStatsOutput(statsOut, nowMs) : undefined;
                if (!quota) {
                    quota = buildTrackedRunQuotaInfo(status.id, runs, undefined, nowMs);
                }
                break;
            }
            default: {
                quota = buildTrackedRunQuotaInfo(status.id, runs, undefined, nowMs);
                break;
            }
        }
    }
    catch {
        quota = buildTrackedRunQuotaInfo(status.id, runs, undefined, nowMs);
    }
    if (useCache) {
        quotaCache.set(status.id, {
            expiresAt: nowMs + QUOTA_CACHE_TTL_MS,
            quota,
        });
    }
    return quota;
}
//# sourceMappingURL=quota.js.map