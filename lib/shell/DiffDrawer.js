import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from 'react';
import { defaultTranslator } from './i18n.js';
const MAX_UNFOLDED_LINES = 500;
export function DiffDrawer(props) {
    const t = props.t ?? defaultTranslator;
    const { snapshot } = props;
    const [width, setWidth] = useState(560);
    const [tab, setTab] = useState('diff');
    const [selectedPath, setSelectedPath] = useState(() => props.initialFile ?? snapshot.diffs[0]?.path ?? '');
    const [expandedFiles, setExpandedFiles] = useState({});
    const [rawLog, setRawLog] = useState('');
    const [loadingLog, setLoadingLog] = useState(false);
    const [copiedMsg, setCopiedMsg] = useState(null);
    const [mergeStatus, setMergeStatus] = useState(null);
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
            setWidth(Math.max(480, Math.min(840, startW + delta)));
        };
        const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };
    return (_jsxs("aside", { "data-testid": "diff-drawer", style: {
            position: 'fixed',
            top: 0,
            right: 0,
            bottom: 0,
            width,
            maxWidth: '95vw',
            background: '#ffffff',
            borderLeft: '1px solid #c9dad1',
            boxShadow: '-10px 0 32px rgba(25,60,48,0.14)',
            display: 'flex',
            flexDirection: 'column',
            zIndex: 40,
        }, children: [_jsx("div", { role: "separator", "aria-orientation": "vertical", title: "\u62D6\u62FD\u8C03\u6574\u62BD\u5C49\u5BBD\u5EA6\uFF08560px\u2013840px\uFF09", onMouseDown: e => startResize(e.clientX), style: {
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
                    padding: '10px 14px',
                    background: '#f1f6f3',
                    borderBottom: '1px solid #dce5e0',
                    gap: 8,
                }, children: [_jsxs("div", { style: { fontSize: 12.5, fontWeight: 650 }, children: [snapshot.displayName, " \u6267\u884C\u4EA7\u7269 (", snapshot.runId, " \u00B7 ", (snapshot.metrics.durationMs / 1000).toFixed(1), "s)"] }), _jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 6 }, children: [_jsxs("button", { type: "button", "data-testid": "drawer-tab-diff", onClick: () => setTab('diff'), style: {
                                    padding: '3px 9px',
                                    borderRadius: 999,
                                    fontSize: 11.5,
                                    border: '1px solid #bcdcc9',
                                    background: tab === 'diff' ? '#e1f3ea' : '#ffffff',
                                    color: tab === 'diff' ? '#11654f' : '#586d68',
                                    cursor: 'pointer',
                                }, children: [t('tabDiff'), " (", snapshot.diffs.length, ")"] }), _jsx("button", { type: "button", "data-testid": "drawer-tab-logs", onClick: () => setTab('logs'), style: {
                                    padding: '3px 9px',
                                    borderRadius: 999,
                                    fontSize: 11.5,
                                    border: '1px solid #dce5e0',
                                    background: tab === 'logs' ? '#e1f3ea' : '#ffffff',
                                    color: tab === 'logs' ? '#11654f' : '#586d68',
                                    cursor: 'pointer',
                                }, children: t('tabLogs') }), _jsxs("button", { type: "button", "data-testid": "drawer-close-btn", onClick: props.onClose, style: { padding: '3px 8px', borderRadius: 7, border: '1px solid #dce5e0', background: '#ffffff', cursor: 'pointer', fontSize: 11.5 }, children: ["\u2715 ", t('closeDrawer')] })] })] }), tab === 'diff' ? (_jsxs("div", { style: { flex: 1, display: 'grid', gridTemplateColumns: '200px minmax(0, 1fr)', minHeight: 0 }, children: [_jsxs("div", { style: { background: '#f6f9f7', borderRight: '1px solid #dce5e0', padding: 10, overflowY: 'auto' }, children: [_jsxs("div", { style: { fontSize: 11, fontWeight: 700, color: '#586d68', marginBottom: 8 }, children: ["\u672C\u6B21\u53D8\u66F4\u6587\u4EF6 (", snapshot.diffs.length, ")"] }), snapshot.diffs.length === 0 ? (_jsx("div", { style: { fontSize: 12, color: '#586d68' }, children: "\u672A\u68C0\u6D4B\u5230\u5DE5\u4F5C\u533A\u6587\u4EF6\u53D8\u66F4\u3002" })) : (snapshot.diffs.map(d => {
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
                                                }, style: { marginTop: 6, width: '100%', padding: '4px 8px', borderRadius: 6, border: 0, background: '#11654f', color: '#fff', fontSize: 11.5, cursor: 'pointer' }, children: t('mergeWorktree') })), mergeStatus && _jsx("div", { style: { marginTop: 4, fontSize: 11 }, children: mergeStatus })] }))] })] }), _jsxs("div", { style: { display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #dce5e0', fontSize: 12 }, children: [_jsx("code", { children: selectedDiff?.path ?? '—' }), _jsxs("div", { style: { display: 'flex', gap: 6, alignItems: 'center' }, children: [copiedMsg && _jsx("span", { style: { fontSize: 11, color: '#11654f' }, children: copiedMsg }), _jsx("button", { type: "button", "data-testid": "copy-diff-btn", disabled: !selectedDiff, onClick: () => selectedDiff && copyText(selectedDiff.patch, t('copied')), style: { padding: '2px 8px', borderRadius: 6, border: '1px solid #dce5e0', background: '#fff', fontSize: 11.5, cursor: 'pointer' }, children: t('copyUnifiedDiff') }), _jsx("button", { type: "button", "data-testid": "drawer-copy-summary-btn", disabled: !snapshot.summary, onClick: () => copyText(snapshot.summary, t('copied')), style: { padding: '2px 8px', borderRadius: 6, border: '1px solid #bcdcc9', background: '#e1f3ea', color: '#11654f', fontSize: 11.5, cursor: 'pointer' }, children: t('copySummary') })] })] }), _jsx("div", { style: { flex: 1, overflow: 'auto', background: '#172724', color: '#dbe9e3', padding: '12px 14px' }, children: selectedDiff ? (_jsxs(_Fragment, { children: [_jsx("pre", { "data-testid": "diff-code-pre", style: { margin: 0, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.8, lineHeight: 1.65 }, children: visibleLines.map((line, i) => {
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
                                                }, children: [t('expandDiff'), " (", diffLines.length, " lines)"] }) }))] })) : (_jsx("div", { style: { color: '#8cb8aa', fontSize: 12 }, children: "\u65E0 Diff \u5185\u5BB9\u53EF\u9884\u89C8" })) })] })] })) : (_jsx("div", { style: { flex: 1, overflow: 'auto', background: '#172724', color: '#dbe9e3', padding: 14 }, children: loadingLog ? (_jsx("div", { style: { fontSize: 12, color: '#8cb8aa' }, children: "\u6B63\u5728\u52A0\u8F7D\u6301\u4E45\u5316 JSONL \u65E5\u5FD7\u2026" })) : (_jsx("pre", { "data-testid": "raw-log-pre", style: { margin: 0, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, lineHeight: 1.6, whiteSpace: 'pre-wrap' }, children: rawLog || '暂无原始日志记录' })) }))] }));
}
//# sourceMappingURL=DiffDrawer.js.map