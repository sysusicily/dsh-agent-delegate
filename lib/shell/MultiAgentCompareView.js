import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useMemo, useState } from 'react';
import { buildMultiAgentComparison, } from '../shared/compare.js';
import { getAgentBrandToken, STATUS_TOKENS, } from '../shared/protocol.js';
import { defaultTranslator } from './i18n.js';
function consensusBadgeColors(score) {
    if (score >= 70)
        return { fg: '#11654f', bg: '#e1f3ea', border: '#bcdcc9' };
    if (score >= 40)
        return { fg: STATUS_TOKENS.warn.fg, bg: STATUS_TOKENS.warn.bg, border: STATUS_TOKENS.warn.line };
    return { fg: STATUS_TOKENS.danger.fg, bg: STATUS_TOKENS.danger.bg, border: STATUS_TOKENS.danger.line };
}
function statusPillColors(status) {
    if (status === 'completed')
        return { fg: '#11654f', bg: '#e1f3ea', border: '#bcdcc9' };
    if (status === 'failed' || status === 'timeout') {
        return { fg: STATUS_TOKENS.danger.fg, bg: STATUS_TOKENS.danger.bg, border: STATUS_TOKENS.danger.line };
    }
    if (status === 'aborted')
        return { fg: '#586d68', bg: '#f4f6f5', border: '#dce5e0' };
    return { fg: STATUS_TOKENS.warn.fg, bg: STATUS_TOKENS.warn.bg, border: STATUS_TOKENS.warn.line };
}
/**
 * Multi-agent side-by-side comparison & automatic consensus synthesis view.
 * Computes shared agreements, unique divergences, overlapping file edit conflicts,
 * a recommended run, and a copyable Markdown synthesis report.
 */
export function MultiAgentCompareView(props) {
    const t = props.t ?? defaultTranslator;
    const [activeTab, setActiveTab] = useState('synthesis');
    const [copied, setCopied] = useState(false);
    const report = useMemo(() => props.report ?? buildMultiAgentComparison(props.runs), [props.report, props.runs]);
    const runById = useMemo(() => new Map(props.runs.map(r => [r.runId, r])), [props.runs]);
    const winnerEntry = report.recommendedRunId
        ? report.runs.find(r => r.runId === report.recommendedRunId)
        : undefined;
    const winnerSnapshot = report.recommendedRunId ? runById.get(report.recommendedRunId) : undefined;
    const scoreStyle = consensusBadgeColors(report.consensusScore);
    const handleCopySynthesis = () => {
        if (props.onCopySynthesis) {
            props.onCopySynthesis(report.synthesizedMarkdown);
        }
        else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(report.synthesizedMarkdown);
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
    };
    return (_jsxs("section", { "data-testid": "multi-agent-compare-view", "aria-label": t('compareTitle'), style: {
            background: '#ffffff',
            border: '1px solid #c6dcd2',
            borderRadius: 12,
            padding: '14px 16px',
            marginTop: 14,
            boxShadow: '0 4px 14px rgba(17, 101, 79, 0.06)',
            fontFamily: 'inherit',
        }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, paddingBottom: 10, borderBottom: '1px solid #eef3f0' }, children: [_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 6 }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }, children: [_jsx("strong", { style: { fontSize: 14.5, color: '#172a27' }, children: t('compareTitle') }), _jsxs("span", { "data-testid": "compare-consensus-score", style: {
                                            fontSize: 11.5,
                                            fontWeight: 700,
                                            padding: '2px 8px',
                                            borderRadius: 999,
                                            background: scoreStyle.bg,
                                            color: scoreStyle.fg,
                                            border: `1px solid ${scoreStyle.border}`,
                                        }, children: [t('consensusScore'), ": ", report.consensusScore, "%"] }), _jsxs("span", { style: { fontSize: 11.5, color: '#586d68' }, children: [report.runs.length, " agents \u00B7 ", report.statusBreakdown.completed, " completed", report.statusBreakdown.failed > 0 ? ` · ${report.statusBreakdown.failed} failed` : ''] })] }), _jsx("div", { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }, children: report.runs.map(entry => {
                                    const tok = getAgentBrandToken(entry.agent);
                                    return (_jsxs("span", { style: {
                                            fontSize: 11,
                                            fontWeight: 600,
                                            padding: '1px 8px',
                                            borderRadius: 999,
                                            background: tok.soft,
                                            color: tok.accent,
                                            border: `1px solid ${tok.line}`,
                                        }, children: [tok.mark, " ", entry.displayName] }, entry.runId));
                                }) })] }), _jsxs("div", { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }, children: [_jsx("button", { type: "button", "data-testid": "copy-synthesis-btn", onClick: handleCopySynthesis, style: outlineBtnStyle, children: copied ? t('copied') : t('copySynthesis') }), props.onClose && (_jsx("button", { type: "button", "data-testid": "close-compare-btn", onClick: props.onClose, style: outlineBtnStyle, children: t('closeDrawer') }))] })] }), _jsxs("div", { role: "tablist", style: { display: 'flex', gap: 6, marginTop: 10, marginBottom: 12 }, children: [_jsx("button", { type: "button", role: "tab", "aria-selected": activeTab === 'synthesis', "data-testid": "compare-tab-synthesis", onClick: () => setActiveTab('synthesis'), style: {
                            ...tabBtnStyle,
                            background: activeTab === 'synthesis' ? '#e1f3ea' : '#f4f6f5',
                            color: activeTab === 'synthesis' ? '#11654f' : '#4a605b',
                            borderColor: activeTab === 'synthesis' ? '#bcdcc9' : '#dce5e0',
                        }, children: t('compareTabSynthesis') }), _jsxs("button", { type: "button", role: "tab", "aria-selected": activeTab === 'side-by-side', "data-testid": "compare-tab-side-by-side", onClick: () => setActiveTab('side-by-side'), style: {
                            ...tabBtnStyle,
                            background: activeTab === 'side-by-side' ? '#e1f3ea' : '#f4f6f5',
                            color: activeTab === 'side-by-side' ? '#11654f' : '#4a605b',
                            borderColor: activeTab === 'side-by-side' ? '#bcdcc9' : '#dce5e0',
                        }, children: [t('compareTabSideBySide'), " (", report.runs.length, ")"] })] }), report.runs.length === 0 ? (_jsx("div", { style: { fontSize: 12.5, color: '#586d68', padding: '12px 4px' }, children: t('compareEmpty') })) : activeTab === 'synthesis' ? (_jsxs("div", { "data-testid": "compare-synthesis-panel", style: { display: 'flex', flexDirection: 'column', gap: 12 }, children: [winnerEntry && (_jsxs("div", { "data-testid": "compare-recommended-card", style: {
                            background: '#f3fbf7',
                            border: '1px solid #bcdcc9',
                            borderRadius: 10,
                            padding: '10px 12px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 10,
                        }, children: [_jsxs("div", { style: { fontSize: 12.5 }, children: [_jsxs("span", { style: { fontWeight: 700, color: '#11654f' }, children: ["\u2605 ", t('recommendedSolution'), ":"] }), ' ', _jsx("strong", { children: winnerEntry.displayName }), report.recommendedReason && (_jsxs("span", { style: { color: '#4a605b', marginLeft: 6 }, children: ["(", report.recommendedReason, ")"] })), _jsxs("div", { style: { fontSize: 11.5, color: '#586d68', marginTop: 2, fontFamily: 'ui-monospace, Menlo, monospace' }, children: [(winnerEntry.durationMs / 1000).toFixed(1), "s \u00B7 ", winnerEntry.filesChanged, " files", winnerEntry.totalTokens > 0 ? ` · ${winnerEntry.totalTokens.toLocaleString()} tok` : '', winnerEntry.costUsd !== undefined ? ` · $${winnerEntry.costUsd.toFixed(4)}` : ''] })] }), winnerSnapshot && (_jsxs("div", { style: { display: 'flex', gap: 6, flexWrap: 'wrap' }, children: [props.onOpenDiff && (_jsx("button", { type: "button", "data-testid": `compare-winner-diff-${winnerSnapshot.runId}`, onClick: () => props.onOpenDiff?.(winnerSnapshot), style: outlineBtnStyle, children: t('viewDiff') })), winnerSnapshot.worktreePath && props.onMergeWorktree && (_jsx("button", { type: "button", "data-testid": `compare-winner-merge-${winnerSnapshot.runId}`, onClick: () => props.onMergeWorktree?.(winnerSnapshot.runId), style: outlineBtnStyle, children: t('mergeWorktree') })), props.onAdoptRun && (_jsx("button", { type: "button", "data-testid": `compare-adopt-${winnerSnapshot.runId}`, onClick: () => props.onAdoptRun?.(winnerSnapshot), style: primaryBtnStyle, children: t('adoptSolution') }))] }))] })), _jsxs("div", { "data-testid": "compare-shared-agreements", style: sectionBoxStyle, children: [_jsxs("div", { style: { fontSize: 12.5, fontWeight: 700, color: '#172a27', marginBottom: 6 }, children: [t('sharedAgreements'), " (", report.sharedConclusions.length, ")"] }), report.sharedConclusions.length === 0 ? (_jsx("div", { style: { fontSize: 12, color: '#586d68' }, children: t('noSharedAgreements') })) : (_jsx("ul", { style: { margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 }, children: report.sharedConclusions.map((item, idx) => (_jsxs("li", { children: [_jsx("span", { children: item.text }), _jsx("span", { style: { marginLeft: 8, display: 'inline-flex', gap: 4, flexWrap: 'wrap' }, children: item.supportingAgents.map(a => {
                                                const tok = getAgentBrandToken(a.agent);
                                                return (_jsx("span", { style: {
                                                        fontSize: 10.5,
                                                        padding: '0px 6px',
                                                        borderRadius: 999,
                                                        background: tok.soft,
                                                        color: tok.accent,
                                                        border: `1px solid ${tok.line}`,
                                                    }, children: a.displayName }, a.runId));
                                            }) })] }, idx))) }))] }), _jsxs("div", { "data-testid": "compare-divergences", style: sectionBoxStyle, children: [_jsx("div", { style: { fontSize: 12.5, fontWeight: 700, color: '#172a27', marginBottom: 6 }, children: t('agentDivergences') }), _jsx("div", { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }, children: report.divergences.map(div => {
                                    const tok = getAgentBrandToken(div.agent);
                                    return (_jsxs("div", { style: {
                                            background: '#fbfdfb',
                                            border: `1px solid ${tok.line}`,
                                            borderRadius: 8,
                                            padding: '8px 10px',
                                            fontSize: 12,
                                        }, children: [_jsxs("div", { style: { fontWeight: 700, color: tok.accent, marginBottom: 4 }, children: [tok.mark, " ", div.displayName] }), div.uniquePoints.length === 0 && div.uniqueFiles.length === 0 ? (_jsx("div", { style: { color: '#586d68', fontSize: 11.5 }, children: "\u2014" })) : (_jsxs(_Fragment, { children: [div.uniquePoints.length > 0 && (_jsx("ul", { style: { margin: '0 0 4px', paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 3 }, children: div.uniquePoints.slice(0, 4).map((pt, idx) => (_jsx("li", { children: pt }, idx))) })), div.uniqueFiles.length > 0 && (_jsx("div", { style: { fontSize: 11, color: '#586d68', fontFamily: 'ui-monospace, Menlo, monospace' }, children: div.uniqueFiles.join(', ') }))] }))] }, div.runId));
                                }) })] }), report.fileOverlaps.length > 0 && (_jsxs("div", { "data-testid": "compare-file-overlaps", style: sectionBoxStyle, children: [_jsxs("div", { style: { fontSize: 12.5, fontWeight: 700, color: '#172a27', marginBottom: 6 }, children: [t('fileOverlapMatrix'), " (", report.fileOverlaps.length, ")"] }), _jsx("div", { style: { display: 'flex', flexDirection: 'column', gap: 6 }, children: report.fileOverlaps.map(ov => (_jsxs("div", { "data-testid": `overlap-file-${ov.path}`, style: {
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        flexWrap: 'wrap',
                                        gap: 8,
                                        padding: '6px 8px',
                                        borderRadius: 8,
                                        background: ov.conflict ? STATUS_TOKENS.warn.bg : '#f3fbf7',
                                        border: `1px solid ${ov.conflict ? STATUS_TOKENS.warn.line : '#bcdcc9'}`,
                                        fontSize: 12,
                                    }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }, children: [_jsx("code", { style: { fontWeight: 600 }, children: ov.path }), _jsx("span", { style: {
                                                        fontSize: 10.5,
                                                        fontWeight: 700,
                                                        padding: '1px 6px',
                                                        borderRadius: 999,
                                                        background: ov.conflict ? STATUS_TOKENS.danger.bg : '#e1f3ea',
                                                        color: ov.conflict ? STATUS_TOKENS.danger.fg : '#11654f',
                                                    }, children: ov.conflict ? t('overlapConflict') : t('overlapIdentical') })] }), _jsx("div", { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }, children: ov.agents.map(ed => {
                                                const snap = runById.get(ed.runId);
                                                return (_jsxs("button", { type: "button", onClick: () => snap && props.onOpenDiff?.(snap, ov.path), style: {
                                                        ...outlineBtnStyle,
                                                        fontSize: 11,
                                                        padding: '2px 7px',
                                                    }, children: [ed.displayName, " (+", ed.additions, "/-", ed.deletions, ")"] }, ed.runId));
                                            }) })] }, ov.path))) })] })), _jsxs("details", { "data-testid": "compare-markdown-details", style: { fontSize: 12 }, children: [_jsx("summary", { style: { cursor: 'pointer', color: '#4a605b', fontWeight: 600 }, children: t('synthesizedMarkdown') }), _jsx("pre", { "data-testid": "compare-markdown-preview", style: {
                                    marginTop: 6,
                                    padding: '10px 12px',
                                    borderRadius: 8,
                                    background: '#f6faf8',
                                    border: '1px solid #dce5e0',
                                    fontSize: 11.5,
                                    whiteSpace: 'pre-wrap',
                                    overflowX: 'auto',
                                    fontFamily: 'ui-monospace, Menlo, monospace',
                                }, children: report.synthesizedMarkdown })] })] })) : (
            /* Side-by-Side Comparison Grid */
            _jsx("div", { "data-testid": "compare-side-by-side-panel", style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }, children: report.runs.map(entry => {
                    const tok = getAgentBrandToken(entry.agent);
                    const stStyle = statusPillColors(entry.status);
                    const snap = runById.get(entry.runId);
                    const isWinner = entry.runId === report.recommendedRunId;
                    return (_jsxs("div", { "data-testid": `compare-col-${entry.runId}`, style: {
                            border: `1px solid ${isWinner ? '#11654f' : '#dce5e0'}`,
                            borderRadius: 10,
                            padding: '10px 12px',
                            background: isWinner ? '#f9fdfb' : '#ffffff',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                        }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }, children: [_jsxs("span", { style: {
                                            fontSize: 12,
                                            fontWeight: 700,
                                            padding: '2px 8px',
                                            borderRadius: 999,
                                            background: tok.soft,
                                            color: tok.accent,
                                            border: `1px solid ${tok.line}`,
                                        }, children: [tok.mark, " ", entry.displayName] }), _jsxs("div", { style: { display: 'flex', gap: 4, alignItems: 'center' }, children: [isWinner && (_jsx("span", { style: { fontSize: 10.5, fontWeight: 700, color: '#11654f' }, children: "\u2605" })), _jsx("span", { style: {
                                                    fontSize: 10.5,
                                                    fontWeight: 600,
                                                    padding: '1px 7px',
                                                    borderRadius: 999,
                                                    background: stStyle.bg,
                                                    color: stStyle.fg,
                                                    border: `1px solid ${stStyle.border}`,
                                                }, children: entry.status })] })] }), _jsxs("div", { style: { fontSize: 11.5, color: '#586d68', fontFamily: 'ui-monospace, Menlo, monospace' }, children: [(entry.durationMs / 1000).toFixed(1), "s \u00B7 ", entry.filesChanged, " files \u00B7 ", entry.stepsTotal, " steps", entry.totalTokens > 0 ? ` · ${entry.totalTokens.toLocaleString()} tok` : '', entry.costUsd !== undefined ? ` · $${entry.costUsd.toFixed(4)}` : ''] }), entry.error ? (_jsx("div", { style: { fontSize: 12, color: STATUS_TOKENS.danger.fg, background: STATUS_TOKENS.danger.bg, padding: '6px 8px', borderRadius: 6 }, children: entry.error })) : (_jsx("div", { style: { fontSize: 12.5, lineHeight: 1.5, color: '#172a27', whiteSpace: 'pre-wrap', flex: 1 }, children: entry.summary || '—' })), entry.changedFiles.length > 0 && (_jsx("div", { style: { display: 'flex', gap: 4, flexWrap: 'wrap' }, children: entry.changedFiles.map(file => (_jsx("code", { style: { fontSize: 11, padding: '1px 6px', borderRadius: 6, background: '#f2f6f4', color: '#334d47' }, children: file }, file))) })), snap && (_jsxs("div", { style: { display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px solid #eef3f0' }, children: [props.onOpenDiff && (_jsx("button", { type: "button", onClick: () => props.onOpenDiff?.(snap), style: outlineBtnStyle, children: t('viewDiff') })), snap.worktreePath && props.onMergeWorktree && (_jsx("button", { type: "button", onClick: () => props.onMergeWorktree?.(snap.runId), style: outlineBtnStyle, children: t('mergeWorktree') })), props.onAdoptRun && (_jsx("button", { type: "button", onClick: () => props.onAdoptRun?.(snap), style: primaryBtnStyle, children: t('adoptSolution') }))] }))] }, entry.runId));
                }) }))] }));
}
const sectionBoxStyle = {
    background: '#ffffff',
    border: '1px solid #e4ece8',
    borderRadius: 10,
    padding: '10px 12px',
};
const tabBtnStyle = {
    padding: '4px 10px',
    borderRadius: 8,
    border: '1px solid #dce5e0',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
};
const outlineBtnStyle = {
    padding: '4px 10px',
    borderRadius: 8,
    border: '1px solid #dce5e0',
    background: '#ffffff',
    color: '#1b302d',
    fontSize: 12,
    cursor: 'pointer',
};
const primaryBtnStyle = {
    padding: '4px 12px',
    borderRadius: 8,
    border: 0,
    background: '#11654f',
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
};
//# sourceMappingURL=MultiAgentCompareView.js.map