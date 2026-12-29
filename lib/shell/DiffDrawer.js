import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from 'react';
import { defaultTranslator } from './i18n.js';
const MAX_UNFOLDED_LINES = 500;
const ANSI_ESCAPE_RE = /\x1B\[[0-9;]*[a-zA-Z]/g;
function formatShortTime(ts) {
    if (!ts)
        return undefined;
    const d = new Date(ts);
    if (Number.isNaN(d.getTime()))
        return undefined;
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}
function stripAnsi(text) {
    return text.replace(ANSI_ESCAPE_RE, '');
}
function looksLikeProtocolJson(line) {
    const t = line.trim();
    if (!t.startsWith('{') || !t.endsWith('}'))
        return false;
    try {
        const obj = JSON.parse(t);
        return Boolean(typeof obj.type === 'string'
            || typeof obj.event === 'string'
            || typeof obj.jsonrpc === 'string');
    }
    catch {
        return false;
    }
}
/**
 * Parse raw JSONL persistence logs into clean, human-readable timeline entries:
 * - Coalesces streaming `thinking` and `message.delta` chunks into readable paragraphs
 * - Pairs `tool.start` / `tool.end` events
 * - Filters repetitive raw protocol JSON frames (still available in the Raw JSONL toggle)
 */
export function parseReadableLogEntries(rawLog) {
    if (!rawLog.trim())
        return [];
    const lines = rawLog.split(/\r?\n/).filter(l => l.trim().length > 0);
    const entries = [];
    const toolIndexById = new Map();
    const plainStdoutLines = [];
    let hasStructuredEvents = false;
    const pushOrAppend = (kind, title, text, time) => {
        const prev = entries[entries.length - 1];
        if (prev && prev.kind === kind) {
            prev.body = `${prev.body ?? ''}${text}`;
            return;
        }
        entries.push({
            id: `${kind}_${entries.length}`,
            kind,
            time,
            title,
            body: text,
        });
    };
    for (const rawLine of lines) {
        let parsed;
        try {
            const val = JSON.parse(rawLine);
            if (val && typeof val === 'object' && !Array.isArray(val)) {
                parsed = val;
            }
        }
        catch {
            parsed = undefined;
        }
        if (!parsed) {
            plainStdoutLines.push({ text: stripAnsi(rawLine) });
            continue;
        }
        if (parsed.meta && typeof parsed.meta === 'object') {
            continue;
        }
        const ev = parsed.event;
        if (ev && typeof ev === 'object') {
            hasStructuredEvents = true;
            const evType = String(ev.type ?? '');
            const time = formatShortTime(typeof ev.ts === 'string' ? ev.ts : undefined);
            if (evType === 'run.started') {
                const parts = [];
                if (typeof ev.model === 'string' && ev.model)
                    parts.push(`模型 ${ev.model}`);
                if (typeof ev.bridgeTier === 'string' && ev.bridgeTier) {
                    parts.push(ev.bridgeTier === 'native-fallback' ? 'CLI 模式' : 'ACP 协议');
                }
                if (typeof ev.localSessionId === 'string' && ev.localSessionId) {
                    parts.push(`会话 ${ev.localSessionId.slice(0, 12)}`);
                }
                entries.push({
                    id: `start_${entries.length}`,
                    kind: 'milestone',
                    time,
                    title: '开始执行',
                    body: parts.join(' · ') || undefined,
                    ok: true,
                });
                continue;
            }
            if (evType === 'thinking' && typeof ev.text === 'string' && ev.text.trim()) {
                pushOrAppend('thinking', '思考过程', ev.text, time);
                continue;
            }
            if (evType === 'message.delta' && typeof ev.text === 'string') {
                pushOrAppend('output', '回复内容', ev.text, time);
                continue;
            }
            if (evType === 'tool.start') {
                const callId = typeof ev.callId === 'string' ? ev.callId : `tool_${entries.length}`;
                const title = typeof ev.title === 'string' ? ev.title : '工具调用';
                const idx = entries.length;
                entries.push({
                    id: `tool_${callId}_${idx}`,
                    kind: 'tool',
                    time,
                    title,
                    body: typeof ev.inputPreview === 'string' && ev.inputPreview.trim() ? ev.inputPreview.trim() : undefined,
                });
                toolIndexById.set(callId, idx);
                continue;
            }
            if (evType === 'tool.end') {
                const callId = typeof ev.callId === 'string' ? ev.callId : '';
                const idx = toolIndexById.get(callId);
                const ok = ev.ok !== false;
                const durationMs = typeof ev.durationMs === 'number' ? ev.durationMs : undefined;
                const outPreview = typeof ev.outputPreview === 'string' && ev.outputPreview.trim() ? ev.outputPreview.trim() : undefined;
                if (idx !== undefined && entries[idx]) {
                    entries[idx].ok = ok;
                    entries[idx].durationMs = durationMs;
                    if (outPreview) {
                        entries[idx].body = entries[idx].body
                            ? `${entries[idx].body}\n\n→ ${outPreview}`
                            : outPreview;
                    }
                }
                else {
                    entries.push({
                        id: `tool_end_${entries.length}`,
                        kind: 'tool',
                        time,
                        title: callId || '工具调用',
                        body: outPreview,
                        ok,
                        durationMs,
                    });
                }
                continue;
            }
            if (evType === 'run.finished') {
                const status = String(ev.status ?? 'completed');
                const ok = status === 'completed';
                const metrics = ev.metrics;
                const infoParts = [];
                if (typeof metrics?.durationMs === 'number') {
                    infoParts.push(`耗时 ${(metrics.durationMs / 1000).toFixed(1)}s`);
                }
                const totalTok = (metrics?.inputTokens ?? 0) + (metrics?.outputTokens ?? 0);
                if (totalTok > 0)
                    infoParts.push(`Token ${totalTok.toLocaleString()}`);
                const errText = typeof ev.error === 'string' && ev.error.trim() ? ev.error.trim() : undefined;
                entries.push({
                    id: `finish_${entries.length}`,
                    kind: 'milestone',
                    time,
                    title: ok ? '执行完成' : status === 'timeout' ? '执行超时' : status === 'aborted' ? '已中止' : '执行失败',
                    body: errText ? `${infoParts.join(' · ')}\n${errText}`.trim() : (infoParts.join(' · ') || undefined),
                    ok,
                });
                continue;
            }
            continue;
        }
        // Stream log entry (`{ stream, ts, line }` or `{ line }`)
        const stream = typeof parsed.stream === 'string' ? parsed.stream : 'stdout';
        const lineText = typeof parsed.line === 'string' ? stripAnsi(parsed.line).trim() : '';
        const time = formatShortTime(typeof parsed.ts === 'string' ? parsed.ts : undefined);
        if (!lineText)
            continue;
        if (stream === 'stderr') {
            const prev = entries[entries.length - 1];
            if (prev && prev.kind === 'stderr') {
                prev.body = `${prev.body ?? ''}\n${lineText}`;
            }
            else {
                entries.push({
                    id: `stderr_${entries.length}`,
                    kind: 'stderr',
                    time,
                    title: '错误输出 (stderr)',
                    body: lineText,
                    ok: false,
                });
            }
            continue;
        }
        if (!looksLikeProtocolJson(lineText)) {
            plainStdoutLines.push({ time, text: lineText });
        }
    }
    // If no structured UAEP events were present, show the cleaned plain stdout lines
    if (!hasStructuredEvents && plainStdoutLines.length > 0) {
        entries.push({
            id: 'stdout_plain',
            kind: 'info',
            time: plainStdoutLines[0].time,
            title: '终端输出',
            body: plainStdoutLines.map(p => p.text).join('\n'),
        });
    }
    return entries;
}
/**
 * Parse each JSONL line into an indented, human-readable JSON object.
 * Also unwraps JSON strings nested inside `{ stream, ts, line }` so there are
 * no ugly escaped `\"` payloads when inspecting raw protocol logs.
 */
export function formatJsonlRecords(rawLog) {
    if (!rawLog.trim())
        return [];
    const lines = rawLog.split(/\r?\n/).filter(l => l.trim().length > 0);
    return lines.map((rawLine, idx) => {
        try {
            const parsed = JSON.parse(rawLine);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                const obj = { ...parsed };
                let tag = 'json';
                let time;
                if (typeof obj.ts === 'string') {
                    time = formatShortTime(obj.ts);
                }
                if (obj.meta && typeof obj.meta === 'object') {
                    tag = 'meta';
                }
                else if (obj.event && typeof obj.event === 'object') {
                    const ev = obj.event;
                    tag = typeof ev.type === 'string' ? `event:${ev.type}` : 'event';
                    if (!time && typeof ev.ts === 'string')
                        time = formatShortTime(ev.ts);
                }
                else if (typeof obj.stream === 'string') {
                    tag = obj.stream;
                }
                // Unwrap nested JSON string inside `obj.line` so protocol payloads render cleanly indented
                if (typeof obj.line === 'string') {
                    const trimmedInner = obj.line.trim();
                    if ((trimmedInner.startsWith('{') && trimmedInner.endsWith('}'))
                        || (trimmedInner.startsWith('[') && trimmedInner.endsWith(']'))) {
                        try {
                            obj.line = JSON.parse(trimmedInner);
                        }
                        catch {
                            // Keep raw string if not valid JSON
                        }
                    }
                }
                return {
                    index: idx + 1,
                    tag,
                    time,
                    pretty: JSON.stringify(obj, null, 2),
                    isJson: true,
                };
            }
            return {
                index: idx + 1,
                tag: 'json',
                pretty: JSON.stringify(parsed, null, 2),
                isJson: true,
            };
        }
        catch {
            return {
                index: idx + 1,
                tag: 'text',
                pretty: stripAnsi(rawLine),
                isJson: false,
            };
        }
    });
}
export function DiffDrawer(props) {
    const t = props.t ?? defaultTranslator;
    const { snapshot } = props;
    const showDiffTab = !props.hideDiff;
    const defaultTab = props.hideDiff
        ? 'logs'
        : props.initialTab ?? (snapshot.diffs.length > 0 ? 'diff' : 'logs');
    const [width, setWidth] = useState(640);
    const [tab, setTab] = useState(defaultTab);
    const [showRawJsonl, setShowRawJsonl] = useState(false);
    const [jsonlPrettyMode, setJsonlPrettyMode] = useState(true);
    const [expandedThinking, setExpandedThinking] = useState({});
    const [selectedPath, setSelectedPath] = useState(() => props.initialFile ?? snapshot.diffs[0]?.path ?? '');
    const [expandedFiles, setExpandedFiles] = useState({});
    const [rawLog, setRawLog] = useState('');
    const [loadingLog, setLoadingLog] = useState(false);
    const [copiedMsg, setCopiedMsg] = useState(null);
    const [mergeStatus, setMergeStatus] = useState(null);
    useEffect(() => {
        setShowRawJsonl(false);
        setExpandedThinking({});
        setTab(props.hideDiff
            ? 'logs'
            : props.initialTab ?? (snapshot.diffs.length > 0 ? 'diff' : 'logs'));
    }, [snapshot.runId, props.hideDiff, props.initialTab, snapshot.diffs.length]);
    useEffect(() => {
        if (tab !== 'logs' || !props.readRawLog)
            return;
        let cancelled = false;
        setLoadingLog(true);
        void props.readRawLog(snapshot.runId).then(text => {
            if (!cancelled) {
                setRawLog(text);
                setLoadingLog(false);
            }
        }).catch(() => {
            if (!cancelled)
                setLoadingLog(false);
        });
        return () => { cancelled = true; };
    }, [tab, snapshot.runId, props.readRawLog]);
    const parsedEntries = useMemo(() => parseReadableLogEntries(rawLog), [rawLog]);
    const formattedJsonl = useMemo(() => formatJsonlRecords(rawLog), [rawLog]);
    const prettyJsonlText = useMemo(() => formattedJsonl.map(r => r.pretty).join('\n\n'), [formattedJsonl]);
    const selectedDiff = snapshot.diffs.find(d => d.path === selectedPath) ?? snapshot.diffs[0];
    const diffLines = selectedDiff ? selectedDiff.patch.split(/\r?\n/) : [];
    const isOversized = diffLines.length > MAX_UNFOLDED_LINES;
    const isExpanded = Boolean(selectedDiff && expandedFiles[selectedDiff.path]);
    const visibleLines = isOversized && !isExpanded ? diffLines.slice(0, MAX_UNFOLDED_LINES) : diffLines;
    const copyText = (text, label) => {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(text);
        }
        setCopiedMsg(label);
        setTimeout(() => setCopiedMsg(null), 1600);
    };
    const startResize = (startClientX) => {
        const startW = width;
        const onMove = (e) => {
            const delta = startClientX - e.clientX;
            setWidth(Math.max(480, Math.min(880, startW + delta)));
        };
        const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };
    const statusMeta = snapshot.status === 'completed'
        ? { label: '已完成', bg: '#ecfdf5', fg: '#047857', dot: '#10b981' }
        : snapshot.status === 'failed'
            ? { label: '失败', bg: '#fef2f2', fg: '#b91c1c', dot: '#ef4444' }
            : snapshot.status === 'timeout'
                ? { label: '超时', bg: '#fffbeb', fg: '#b45309', dot: '#f59e0b' }
                : snapshot.status === 'aborted'
                    ? { label: '已中止', bg: '#f1f5f9', fg: '#64748b', dot: '#94a3b8' }
                    : { label: '运行中', bg: '#eff6ff', fg: '#1d4ed8', dot: '#3b82f6' };
    const totalTokens = (snapshot.metrics.inputTokens ?? 0) + (snapshot.metrics.outputTokens ?? 0);
    const startedLabel = snapshot.startedAt
        ? new Date(snapshot.startedAt).toLocaleString(undefined, {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
        })
        : '';
    return (_jsxs("aside", { "data-testid": "diff-drawer", style: {
            position: 'fixed',
            top: 0,
            right: 0,
            bottom: 0,
            width,
            maxWidth: '95vw',
            background: '#ffffff',
            borderLeft: '1px solid #dce5e0',
            boxShadow: '-12px 0 36px rgba(15, 23, 42, 0.14)',
            display: 'flex',
            flexDirection: 'column',
            zIndex: 50,
        }, children: [_jsx("div", { role: "separator", "aria-orientation": "vertical", title: "\u62D6\u62FD\u8C03\u6574\u62BD\u5C49\u5BBD\u5EA6\uFF08480px\u2013880px\uFF09", onMouseDown: e => startResize(e.clientX), style: {
                    position: 'absolute',
                    left: -3,
                    top: 0,
                    bottom: 0,
                    width: 6,
                    cursor: 'col-resize',
                } }), _jsxs("div", { style: {
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 16px',
                    background: '#f8fafc',
                    borderBottom: '1px solid #e2e8f0',
                    gap: 10,
                }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }, children: [_jsxs("span", { style: {
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 5,
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    background: statusMeta.bg,
                                    color: statusMeta.fg,
                                    fontSize: 11,
                                    fontWeight: 600,
                                    flexShrink: 0,
                                }, children: [_jsx("span", { style: { width: 6, height: 6, borderRadius: '50%', background: statusMeta.dot } }), statusMeta.label] }), _jsxs("span", { style: {
                                    fontSize: 13.5,
                                    fontWeight: 700,
                                    color: '#0f172a',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                }, children: [snapshot.displayName, " \u8FD0\u884C\u65E5\u5FD7"] }), _jsxs("span", { style: { fontSize: 11.5, color: '#64748b', fontFamily: 'ui-monospace, Menlo, monospace', flexShrink: 0 }, children: [(snapshot.metrics.durationMs / 1000).toFixed(1), "s"] })] }), _jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }, children: [copiedMsg && (_jsx("span", { style: { fontSize: 11.5, color: '#047857', fontWeight: 600 }, children: copiedMsg })), showDiffTab && (_jsxs(_Fragment, { children: [_jsxs("button", { type: "button", "data-testid": "drawer-tab-diff", onClick: () => setTab('diff'), style: {
                                            padding: '4px 10px',
                                            borderRadius: 999,
                                            fontSize: 11.5,
                                            fontWeight: tab === 'diff' ? 600 : 500,
                                            border: tab === 'diff' ? '1px solid #99f6e4' : '1px solid #e2e8f0',
                                            background: tab === 'diff' ? '#f0fdfa' : '#ffffff',
                                            color: tab === 'diff' ? '#0f766e' : '#475569',
                                            cursor: 'pointer',
                                        }, children: [t('tabDiff'), " (", snapshot.diffs.length, ")"] }), _jsx("button", { type: "button", "data-testid": "drawer-tab-logs", onClick: () => setTab('logs'), style: {
                                            padding: '4px 10px',
                                            borderRadius: 999,
                                            fontSize: 11.5,
                                            fontWeight: tab === 'logs' ? 600 : 500,
                                            border: tab === 'logs' ? '1px solid #99f6e4' : '1px solid #e2e8f0',
                                            background: tab === 'logs' ? '#f0fdfa' : '#ffffff',
                                            color: tab === 'logs' ? '#0f766e' : '#475569',
                                            cursor: 'pointer',
                                        }, children: t('tabLogs') })] })), _jsxs("button", { type: "button", "data-testid": "drawer-close-btn", onClick: props.onClose, style: {
                                    padding: '4px 10px',
                                    borderRadius: 7,
                                    border: '1px solid #e2e8f0',
                                    background: '#ffffff',
                                    color: '#334155',
                                    cursor: 'pointer',
                                    fontSize: 12,
                                }, children: ["\u2715 ", t('closeDrawer')] })] })] }), tab === 'diff' && showDiffTab ? (_jsxs("div", { style: { flex: 1, display: 'grid', gridTemplateColumns: '200px minmax(0, 1fr)', minHeight: 0 }, children: [_jsxs("div", { style: { background: '#f6f9f7', borderRight: '1px solid #dce5e0', padding: 10, overflowY: 'auto' }, children: [_jsxs("div", { style: { fontSize: 11, fontWeight: 700, color: '#586d68', marginBottom: 8 }, children: ["\u672C\u6B21\u53D8\u66F4\u6587\u4EF6 (", snapshot.diffs.length, ")"] }), snapshot.diffs.length === 0 ? (_jsx("div", { style: { fontSize: 12, color: '#586d68' }, children: "\u672A\u68C0\u6D4B\u5230\u5DE5\u4F5C\u533A\u6587\u4EF6\u53D8\u66F4\u3002" })) : (snapshot.diffs.map(d => {
                                const active = selectedDiff?.path === d.path;
                                return (_jsxs("button", { type: "button", "data-testid": `drawer-file-${d.path}`, onClick: () => setSelectedPath(d.path), style: {
                                        width: '100%',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        padding: '6px 8px',
                                        borderRadius: 7,
                                        border: 0,
                                        marginBottom: 4,
                                        background: active ? '#e1f3ea' : 'transparent',
                                        color: active ? '#11654f' : '#1b302d',
                                        fontWeight: active ? 650 : 400,
                                        fontFamily: 'ui-monospace, Menlo, monospace',
                                        fontSize: 11.5,
                                        cursor: 'pointer',
                                        textAlign: 'left',
                                    }, children: [_jsx("span", { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, children: d.path.split('/').pop() }), _jsxs("span", { style: { flexShrink: 0, marginLeft: 6 }, children: [_jsxs("span", { style: { color: '#0f8a6c' }, children: ["+", d.additions] }), ' ', _jsxs("span", { style: { color: '#a63d2f' }, children: ["-", d.deletions] })] })] }, d.path));
                            })), _jsxs("div", { style: { marginTop: 14, paddingTop: 10, borderTop: '1px solid #dce5e0', fontSize: 11.5, color: '#586d68', lineHeight: 1.7 }, children: [snapshot.baseCommit && _jsxs("div", { children: ["\u57FA\u7EBF\uFF1A", _jsxs("code", { children: ["HEAD (", snapshot.baseCommit, ")"] })] }), snapshot.localSessionId && _jsxs("div", { children: ["\u4F1A\u8BDD\uFF1A", _jsx("code", { children: snapshot.localSessionId })] }), snapshot.metrics.costUsd !== undefined && _jsxs("div", { children: ["\u8D39\u7528\uFF1A", _jsxs("code", { children: ["~$", snapshot.metrics.costUsd.toFixed(2)] })] }), snapshot.worktreeBranch && (_jsxs("div", { style: { marginTop: 8 }, children: [_jsxs("div", { children: ["Worktree: ", _jsx("code", { children: snapshot.worktreeBranch })] }), props.onMergeWorktree && (_jsx("button", { type: "button", "data-testid": "merge-worktree-btn", onClick: async () => {
                                                    const res = await props.onMergeWorktree(snapshot.runId);
                                                    setMergeStatus(res.ok ? '已合并回主分支' : `合并失败: ${res.error ?? ''}`);
                                                }, style: { marginTop: 6, width: '100%', padding: '4px 8px', borderRadius: 6, border: 0, background: '#11654f', color: '#fff', fontSize: 11.5, cursor: 'pointer' }, children: t('mergeWorktree') })), mergeStatus && _jsx("div", { style: { marginTop: 4, fontSize: 11 }, children: mergeStatus })] }))] })] }), _jsxs("div", { style: { display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #dce5e0', fontSize: 12 }, children: [_jsx("code", { children: selectedDiff?.path ?? '—' }), _jsxs("div", { style: { display: 'flex', gap: 6, alignItems: 'center' }, children: [_jsx("button", { type: "button", "data-testid": "copy-diff-btn", disabled: !selectedDiff, onClick: () => selectedDiff && copyText(selectedDiff.patch, t('copied')), style: { padding: '2px 8px', borderRadius: 6, border: '1px solid #dce5e0', background: '#fff', fontSize: 11.5, cursor: 'pointer' }, children: t('copyUnifiedDiff') }), _jsx("button", { type: "button", "data-testid": "drawer-copy-summary-btn", disabled: !snapshot.summary, onClick: () => copyText(snapshot.summary, t('copied')), style: { padding: '2px 8px', borderRadius: 6, border: '1px solid #bcdcc9', background: '#e1f3ea', color: '#11654f', fontSize: 11.5, cursor: 'pointer' }, children: t('copySummary') })] })] }), _jsx("div", { style: { flex: 1, overflow: 'auto', background: '#172724', color: '#dbe9e3', padding: '12px 14px' }, children: selectedDiff ? (_jsxs(_Fragment, { children: [_jsx("pre", { "data-testid": "diff-code-pre", style: { margin: 0, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.8, lineHeight: 1.65 }, children: visibleLines.map((line, i) => {
                                                const isAdd = line.startsWith('+') && !line.startsWith('+++');
                                                const isDel = line.startsWith('-') && !line.startsWith('---');
                                                const isHunk = line.startsWith('@@');
                                                return (_jsx("div", { style: {
                                                        background: isAdd ? '#124032' : isDel ? '#461f22' : 'transparent',
                                                        color: isAdd ? '#7ef0c1' : isDel ? '#fca5a5' : isHunk ? '#8fd3ff' : '#dbe9e3',
                                                    }, children: line }, i));
                                            }) }), isOversized && !isExpanded && (_jsx("div", { style: { marginTop: 12, textAlign: 'center' }, children: _jsxs("button", { type: "button", "data-testid": "expand-oversized-diff-btn", onClick: () => setExpandedFiles(prev => ({ ...prev, [selectedDiff.path]: true })), style: {
                                                    padding: '5px 14px',
                                                    borderRadius: 8,
                                                    border: '1px solid #4a7c6c',
                                                    background: '#203b35',
                                                    color: '#e1f3ea',
                                                    fontSize: 12,
                                                    cursor: 'pointer',
                                                }, children: [t('expandDiff'), " (", diffLines.length, " lines)"] }) }))] })) : (_jsx("div", { style: { color: '#8cb8aa', fontSize: 12 }, children: "\u65E0 Diff \u5185\u5BB9\u53EF\u9884\u89C8" })) })] })] })) : (_jsxs("div", { style: {
                    flex: 1,
                    overflowY: 'auto',
                    background: '#f8fafc',
                    padding: '16px 18px 28px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 14,
                }, children: [_jsxs("div", { style: {
                            background: '#ffffff',
                            border: '1px solid #e2e8f0',
                            borderRadius: 10,
                            padding: '12px 14px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                        }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11.5, color: '#64748b' }, children: [startedLabel && _jsx("span", { children: startedLabel }), snapshot.model && (_jsx("span", { style: { padding: '1px 7px', borderRadius: 6, background: '#f1f5f9', color: '#334155', fontFamily: 'ui-monospace, Menlo, monospace' }, children: snapshot.model })), totalTokens > 0 && (_jsxs("span", { style: { fontFamily: 'ui-monospace, Menlo, monospace' }, children: [totalTokens.toLocaleString(), " tokens"] })), snapshot.localSessionId && (_jsxs("span", { style: { fontFamily: 'ui-monospace, Menlo, monospace', color: '#94a3b8' }, children: ["\u4F1A\u8BDD ", snapshot.localSessionId.slice(0, 10)] }))] }), _jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 6 }, children: [snapshot.summary && (_jsx("button", { type: "button", "data-testid": "drawer-copy-summary-btn", onClick: () => copyText(snapshot.summary, t('copied')), style: {
                                                    padding: '3px 9px',
                                                    borderRadius: 6,
                                                    border: '1px solid #99f6e4',
                                                    background: '#f0fdfa',
                                                    color: '#0f766e',
                                                    fontSize: 11.5,
                                                    fontWeight: 600,
                                                    cursor: 'pointer',
                                                }, children: t('copySummary') })), rawLog && (_jsx("button", { type: "button", "data-testid": "toggle-raw-log-btn", onClick: () => setShowRawJsonl(v => !v), style: {
                                                    padding: '3px 9px',
                                                    borderRadius: 6,
                                                    border: '1px solid #e2e8f0',
                                                    background: showRawJsonl ? '#0f172a' : '#ffffff',
                                                    color: showRawJsonl ? '#f8fafc' : '#475569',
                                                    fontSize: 11.5,
                                                    cursor: 'pointer',
                                                }, children: showRawJsonl ? '返回可读视图' : '原始 JSONL' }))] })] }), snapshot.prompt && snapshot.prompt !== snapshot.summary && (_jsxs("div", { style: { fontSize: 12.5, color: '#334155', lineHeight: 1.55, paddingTop: 6, borderTop: '1px solid #f1f5f9' }, children: [_jsx("span", { style: { color: '#94a3b8', fontSize: 11.5, marginRight: 6 }, children: "\u4EFB\u52A1" }), _jsx("span", { children: snapshot.prompt })] }))] }), snapshot.error && (_jsxs("div", { style: {
                            background: '#fef2f2',
                            border: '1px solid #fecaca',
                            borderRadius: 10,
                            padding: '11px 14px',
                            color: '#991b1b',
                            fontSize: 12.5,
                            lineHeight: 1.6,
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                        }, children: [_jsxs("div", { style: { fontWeight: 700, fontSize: 12, marginBottom: 4 }, children: ["\u9519\u8BEF\u4FE1\u606F", snapshot.errorCode ? ` (${snapshot.errorCode})` : ''] }), snapshot.error] })), snapshot.summary && !showRawJsonl && (_jsxs("div", { style: {
                            background: '#ffffff',
                            border: '1px solid #e2e8f0',
                            borderRadius: 10,
                            padding: '13px 15px',
                        }, children: [_jsx("div", { style: { fontSize: 11.5, fontWeight: 700, color: '#0f766e', marginBottom: 8 }, children: "\u6700\u7EC8\u8F93\u51FA" }), _jsx("div", { style: {
                                    fontSize: 13,
                                    color: '#0f172a',
                                    lineHeight: 1.7,
                                    whiteSpace: 'pre-wrap',
                                    wordBreak: 'break-word',
                                }, children: snapshot.summary })] })), loadingLog ? (_jsx("div", { style: { fontSize: 12.5, color: '#64748b', padding: '12px 4px' }, children: "\u6B63\u5728\u52A0\u8F7D\u8FD0\u884C\u65E5\u5FD7\u2026" })) : showRawJsonl ? (_jsxs("div", { style: {
                            background: '#0f172a',
                            color: '#e2e8f0',
                            borderRadius: 10,
                            padding: '12px 14px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 10,
                        }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }, children: [_jsxs("span", { style: { fontSize: 11.5, color: '#94a3b8' }, children: ["\u539F\u59CB\u6301\u4E45\u5316\u65E5\u5FD7 (", formattedJsonl.length, " \u6761\u8BB0\u5F55)"] }), _jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 6 }, children: [_jsx("button", { type: "button", "data-testid": "toggle-jsonl-pretty-btn", onClick: () => setJsonlPrettyMode(v => !v), style: {
                                                    padding: '2px 8px',
                                                    borderRadius: 6,
                                                    border: '1px solid #334155',
                                                    background: jsonlPrettyMode ? '#0f766e' : '#1e293b',
                                                    color: '#f8fafc',
                                                    fontSize: 11,
                                                    cursor: 'pointer',
                                                }, children: jsonlPrettyMode ? 'JSON 格式化 ✓' : '切换 JSON 格式化' }), _jsx("button", { type: "button", onClick: () => copyText(jsonlPrettyMode ? prettyJsonlText : rawLog, t('copied')), style: {
                                                    padding: '2px 8px',
                                                    borderRadius: 6,
                                                    border: '1px solid #334155',
                                                    background: '#1e293b',
                                                    color: '#e2e8f0',
                                                    fontSize: 11,
                                                    cursor: 'pointer',
                                                }, children: jsonlPrettyMode ? '复制格式化 JSON' : '复制原始 JSONL' })] })] }), jsonlPrettyMode ? (_jsx("div", { "data-testid": "raw-log-pre", style: { display: 'flex', flexDirection: 'column', gap: 8 }, children: formattedJsonl.length === 0 ? (_jsx("div", { style: { fontSize: 12, color: '#94a3b8' }, children: "\u6682\u65E0\u539F\u59CB\u65E5\u5FD7\u8BB0\u5F55" })) : (formattedJsonl.map(rec => (_jsxs("div", { style: {
                                        borderRadius: 8,
                                        border: '1px solid #1e293b',
                                        background: '#0b1220',
                                        overflow: 'hidden',
                                    }, children: [_jsxs("div", { style: {
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                alignItems: 'center',
                                                padding: '5px 10px',
                                                background: '#152033',
                                                borderBottom: '1px solid #1e293b',
                                                fontSize: 11,
                                                fontFamily: 'ui-monospace, Menlo, monospace',
                                            }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 6 }, children: [_jsxs("span", { style: { color: '#64748b' }, children: ["#", rec.index] }), _jsx("span", { style: {
                                                                padding: '1px 6px',
                                                                borderRadius: 4,
                                                                background: rec.tag === 'stderr' ? '#451a1a' : rec.tag.startsWith('event:') ? '#133a35' : '#1e293b',
                                                                color: rec.tag === 'stderr' ? '#fca5a5' : rec.tag.startsWith('event:') ? '#5eead4' : '#93c5fd',
                                                            }, children: rec.tag })] }), rec.time && _jsx("span", { style: { color: '#64748b' }, children: rec.time })] }), _jsx("pre", { style: {
                                                margin: 0,
                                                padding: '8px 10px',
                                                fontFamily: 'ui-monospace, Menlo, monospace',
                                                fontSize: 11.5,
                                                lineHeight: 1.55,
                                                color: '#dbeafe',
                                                whiteSpace: 'pre-wrap',
                                                wordBreak: 'break-word',
                                                overflowX: 'auto',
                                            }, children: rec.pretty })] }, rec.index)))) })) : (_jsx("pre", { "data-testid": "raw-log-pre", style: {
                                    margin: 0,
                                    fontFamily: 'ui-monospace, Menlo, monospace',
                                    fontSize: 11.5,
                                    lineHeight: 1.6,
                                    whiteSpace: 'pre-wrap',
                                    wordBreak: 'break-word',
                                    overflowX: 'auto',
                                }, children: rawLog || '暂无原始日志记录' }))] })) : parsedEntries.length > 0 ? (_jsxs("div", { "data-testid": "raw-log-pre", style: {
                            background: '#ffffff',
                            border: '1px solid #e2e8f0',
                            borderRadius: 10,
                            padding: '12px 14px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 10,
                        }, children: [_jsxs("div", { style: { fontSize: 11.5, fontWeight: 700, color: '#475569' }, children: ["\u6267\u884C\u8FC7\u7A0B (", parsedEntries.length, " \u6761\u8BB0\u5F55)"] }), parsedEntries.map(entry => {
                                if (entry.kind === 'thinking') {
                                    const open = Boolean(expandedThinking[entry.id]);
                                    return (_jsxs("div", { style: {
                                            borderRadius: 8,
                                            border: '1px solid #e2e8f0',
                                            background: '#f8fafc',
                                            padding: '8px 10px',
                                        }, children: [_jsxs("button", { type: "button", onClick: () => setExpandedThinking(prev => ({ ...prev, [entry.id]: !prev[entry.id] })), style: {
                                                    width: '100%',
                                                    border: 0,
                                                    background: 'transparent',
                                                    padding: 0,
                                                    display: 'flex',
                                                    justifyContent: 'space-between',
                                                    alignItems: 'center',
                                                    cursor: 'pointer',
                                                    fontSize: 12,
                                                    fontWeight: 600,
                                                    color: '#475569',
                                                }, children: [_jsxs("span", { children: ["\uD83D\uDCAD ", entry.title] }), _jsxs("span", { style: { fontSize: 11, color: '#94a3b8' }, children: [entry.time ? `${entry.time} · ` : '', open ? '收起 ▾' : '展开 ▸'] })] }), open && entry.body && (_jsx("div", { style: {
                                                    marginTop: 8,
                                                    paddingTop: 8,
                                                    borderTop: '1px solid #e2e8f0',
                                                    fontSize: 12,
                                                    color: '#475569',
                                                    lineHeight: 1.65,
                                                    whiteSpace: 'pre-wrap',
                                                    wordBreak: 'break-word',
                                                }, children: entry.body }))] }, entry.id));
                                }
                                const badgeStyle = entry.kind === 'stderr'
                                    ? { bg: '#fef2f2', border: '#fecaca', titleColor: '#b91c1c', icon: '⚠' }
                                    : entry.kind === 'tool'
                                        ? { bg: '#f8fafc', border: '#e2e8f0', titleColor: '#1e293b', icon: entry.ok === false ? '✕' : '⚙' }
                                        : entry.kind === 'milestone'
                                            ? {
                                                bg: entry.ok === false ? '#fef2f2' : '#f0fdfa',
                                                border: entry.ok === false ? '#fecaca' : '#ccfbf1',
                                                titleColor: entry.ok === false ? '#b91c1c' : '#0f766e',
                                                icon: entry.ok === false ? '✕' : '●',
                                            }
                                            : { bg: '#f8fafc', border: '#e2e8f0', titleColor: '#334155', icon: '💬' };
                                return (_jsxs("div", { style: {
                                        borderRadius: 8,
                                        border: `1px solid ${badgeStyle.border}`,
                                        background: badgeStyle.bg,
                                        padding: '8px 11px',
                                    }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }, children: [_jsxs("span", { style: { fontSize: 12, fontWeight: 600, color: badgeStyle.titleColor }, children: [badgeStyle.icon, " ", entry.title, entry.durationMs !== undefined ? ` · ${(entry.durationMs / 1000).toFixed(1)}s` : ''] }), entry.time && (_jsx("span", { style: { fontSize: 11, color: '#94a3b8', fontFamily: 'ui-monospace, Menlo, monospace' }, children: entry.time }))] }), entry.body && (_jsx("div", { style: {
                                                marginTop: 5,
                                                fontSize: 12.2,
                                                color: entry.kind === 'stderr' ? '#991b1b' : '#334155',
                                                lineHeight: 1.65,
                                                whiteSpace: 'pre-wrap',
                                                wordBreak: 'break-word',
                                                fontFamily: entry.kind === 'tool' || entry.kind === 'stderr' ? 'ui-monospace, Menlo, monospace' : 'inherit',
                                            }, children: entry.body }))] }, entry.id));
                            })] })) : (_jsx("div", { "data-testid": "raw-log-pre", style: { fontSize: 12.5, color: '#94a3b8', padding: '10px 4px' }, children: "\u6682\u65E0\u66F4\u591A\u6267\u884C\u65E5\u5FD7\u8BB0\u5F55" }))] }))] }));
}
//# sourceMappingURL=DiffDrawer.js.map