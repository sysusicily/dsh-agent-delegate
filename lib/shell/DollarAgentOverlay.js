import { jsxs as _jsxs, jsx as _jsx } from "react/jsx-runtime";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { normalizeConfiguredModel } from '../shared/models.js';
import { getAgentBrandToken, } from '../shared/protocol.js';
import { registerDynamicAgentMeta } from './AgentMentionChip.js';
import { defaultTranslator } from './i18n.js';
const TRIGGER_CHARS = ['$', '¥', '￥'];
const startsWithTriggerChar = (s) => s.startsWith('$') || s.startsWith('¥') || s.startsWith('￥');
const AGENT_SEARCH_ALIASES = {
    workbuddy: ['wb', 'codebuddy', 'cbc'],
    antigravity: ['agy'],
    qwen: ['qianwen', 'qw', '千问', '通义千问'],
    doubao: ['db', '豆包'],
};
/**
 * Detect an active `$query` / `¥query` / `￥query` trigger at the end of `text`.
 * Allows triggering at start-of-string, after whitespace, punctuation, CJK characters,
 * or opaque chip placeholders (`\uFFFC`) so users can invoke `$` / `¥` multiple times
 * in one prompt (e.g. `$claude 写前端，¥codex 写后端`).
 * Rejects mid-ASCII-identifier usage (`foo$claude`, `foo¥claude`), repeated symbols
 * (`$$`, `¥¥`), and numeric currency expressions (`$100`, `¥100`, `￥99`).
 */
export function detectDollarTrigger(text) {
    const match = /(?:^|(?<![A-Za-z0-9_$¥￥]))([$¥￥])([\p{L}\p{N}_:-]*)$/iu.exec(text);
    if (!match)
        return null;
    const triggerChar = match[1];
    const query = match[2];
    if (/^\d+$/.test(query))
        return null;
    const startIndex = text.length - query.length - 1;
    return { query: query.toLowerCase(), startIndex, triggerChar };
}
export function agentBareHandle(agentId) {
    return agentId.startsWith('custom:') ? agentId.slice('custom:'.length) : agentId;
}
export function formatInlineDollarAgentRef(agent) {
    return `$${agentBareHandle(agent.id)} `;
}
const BLOCK_TAG_NAMES = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
function isOpaqueChipElement(el) {
    if (el.hasAttribute('data-composer-chip'))
        return true;
    const ce = el.getAttribute('contenteditable');
    return ce !== null && ce.toLowerCase() === 'false';
}
function isInsideOpaqueChip(node, root) {
    let cur = node.nodeType === Node.ELEMENT_NODE ? node : node.parentNode;
    while (cur && cur !== root) {
        if (cur.nodeType === Node.ELEMENT_NODE && isOpaqueChipElement(cur)) {
            return true;
        }
        cur = cur.parentNode;
    }
    return false;
}
/**
 * Serialize editable DOM text before the caret using Lexical-compatible boundaries:
 * - Non-editable reference/command/quote chips collapse to `\uFFFC` (never leaking inner `$Agent` text)
 * - `<br>` and block-element transitions emit `\n` (so `$`/`¥` on a new line after English words still triggers)
 */
export function readTextBeforeCaret(editor) {
    const sel = window.getSelection();
    const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
    const hasCaret = Boolean(range && editor.contains(range.endContainer));
    const endContainer = hasCaret ? range.endContainer : null;
    const endOffset = hasCaret ? range.endOffset : 0;
    let out = '';
    let reachedCaret = false;
    let sawBlockContent = false;
    const walk = (node) => {
        if (reachedCaret)
            return;
        if (node.nodeType === Node.TEXT_NODE) {
            const data = node.data;
            if (node === endContainer) {
                out += data.slice(0, endOffset);
                reachedCaret = true;
            }
            else {
                out += data;
            }
            return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE)
            return;
        const el = node;
        if (el !== editor && isOpaqueChipElement(el)) {
            out += '\uFFFC';
            if (el === endContainer || (endContainer && el.contains(endContainer))) {
                reachedCaret = true;
            }
            return;
        }
        if (el.tagName === 'BR') {
            out += '\n';
            if (el === endContainer) {
                reachedCaret = true;
            }
            return;
        }
        const isBlock = el !== editor && BLOCK_TAG_NAMES.has(el.tagName);
        if (isBlock) {
            if (sawBlockContent) {
                out += '\n';
            }
            sawBlockContent = true;
        }
        const children = el.childNodes;
        const limit = el === endContainer ? Math.min(endOffset, children.length) : children.length;
        for (let i = 0; i < limit; i += 1) {
            walk(children[i]);
            if (reachedCaret)
                return;
        }
        if (el === endContainer) {
            reachedCaret = true;
        }
    };
    walk(editor);
    return out;
}
function collectEditableTextNodes(editor) {
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let current = walker.nextNode();
    while (current) {
        if (!isInsideOpaqueChip(current, editor)) {
            nodes.push(current);
        }
        current = walker.nextNode();
    }
    return nodes;
}
function selectTrailingCharsBeforeCaret(editor, charCount) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0)
        return null;
    const caret = sel.getRangeAt(0);
    if (!editor.contains(caret.endContainer))
        return null;
    if (caret.endContainer.nodeType === Node.TEXT_NODE && caret.endOffset >= charCount) {
        const r = document.createRange();
        r.setStart(caret.endContainer, caret.endOffset - charCount);
        r.setEnd(caret.endContainer, caret.endOffset);
        return r;
    }
    const nodes = collectEditableTextNodes(editor);
    if (nodes.length === 0)
        return null;
    let remaining = charCount;
    let endNode = null;
    let endOffset = 0;
    let startNode = null;
    let startOffset = 0;
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
        const node = nodes[i];
        const len = node.data.length;
        if (!endNode) {
            if (node === caret.endContainer) {
                endNode = node;
                endOffset = caret.endOffset;
            }
            else if (caret.endContainer.contains(node) || i === nodes.length - 1) {
                endNode = node;
                endOffset = len;
            }
            else {
                continue;
            }
        }
        const avail = node === endNode ? endOffset : len;
        if (avail >= remaining) {
            startNode = node;
            startOffset = avail - remaining;
            break;
        }
        remaining -= avail;
    }
    if (!startNode || !endNode)
        return null;
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return range;
}
function findLastDollarTokenRange(editor, tokenLength, query, triggerChar) {
    const prefixes = triggerChar ? [triggerChar] : TRIGGER_CHARS;
    const nodes = collectEditableTextNodes(editor);
    if (nodes.length === 0)
        return null;
    const fullText = nodes.map(n => n.data).join('');
    const lowerFull = fullText.toLowerCase();
    let matchStart = -1;
    let matchEnd = -1;
    for (const prefix of prefixes) {
        const expected = `${prefix}${query ?? ''}`;
        if (expected.length > 0) {
            const idx = lowerFull.lastIndexOf(expected.toLowerCase());
            if (idx > matchStart) {
                matchStart = idx;
                matchEnd = idx + expected.length;
            }
        }
    }
    if (matchStart < 0) {
        for (const prefix of prefixes) {
            const idx = fullText.lastIndexOf(prefix);
            if (idx > matchStart) {
                matchStart = idx;
                matchEnd = Math.min(fullText.length, idx + Math.max(1, tokenLength));
            }
        }
    }
    if (matchStart < 0 || matchEnd <= matchStart)
        return null;
    let pos = 0;
    let startNode = null;
    let startOffset = 0;
    let endNode = null;
    let endOffset = 0;
    for (const node of nodes) {
        const len = node.data.length;
        const nextPos = pos + len;
        if (!startNode && matchStart >= pos && matchStart <= nextPos) {
            startNode = node;
            startOffset = matchStart - pos;
        }
        if (!endNode && matchEnd >= pos && matchEnd <= nextPos) {
            endNode = node;
            endOffset = matchEnd - pos;
            break;
        }
        pos = nextPos;
    }
    if (!startNode || !endNode)
        return null;
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return range;
}
export function replaceDollarTokenInEditor(editor, tokenLength, replacement, query, triggerChar) {
    const sel = window.getSelection();
    if (!sel)
        return false;
    let targetRange = selectTrailingCharsBeforeCaret(editor, tokenLength);
    if (!targetRange || !startsWithTriggerChar(targetRange.toString())) {
        targetRange = findLastDollarTokenRange(editor, tokenLength, query, triggerChar);
    }
    editor.focus();
    if (!targetRange || !targetRange.startContainer.isConnected || !startsWithTriggerChar(targetRange.toString())) {
        targetRange = findLastDollarTokenRange(editor, tokenLength, query, triggerChar);
    }
    if (targetRange) {
        sel.removeAllRanges();
        sel.addRange(targetRange);
    }
    let applied = false;
    try {
        if (typeof document.execCommand === 'function') {
            applied = document.execCommand('insertText', false, replacement);
        }
    }
    catch {
        applied = false;
    }
    if (!applied && targetRange) {
        targetRange.deleteContents();
        const textNode = document.createTextNode(replacement);
        targetRange.insertNode(textNode);
        const after = document.createRange();
        after.setStartAfter(textNode);
        after.collapse(true);
        sel.removeAllRanges();
        sel.addRange(after);
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        applied = true;
    }
    return applied;
}
function matchesAgentQuery(agent, q) {
    if (!q)
        return true;
    const bare = agentBareHandle(agent.id).toLowerCase();
    if (bare.includes(q) || agent.id.toLowerCase().includes(q) || agent.displayName.toLowerCase().includes(q)) {
        return true;
    }
    const aliases = AGENT_SEARCH_ALIASES[bare] ?? [];
    return aliases.some(alias => alias.includes(q));
}
/**
 * Zero-footprint overlay mounted inside DSH's native `conversation.input.overlay` slot.
 * Typing `$` in DeepSeek Harness's native composer opens a crisp popover listing
 * configured/ready third-party local agents; selecting one inserts a native `$agent`
 * reference so DSH explicitly delegates that turn to the chosen agent.
 */
export function DollarAgentOverlay(props) {
    const t = props.t ?? defaultTranslator;
    const listboxId = useId();
    const anchorRef = useRef(null);
    const popoverRef = useRef(null);
    const editorRef = useRef(null);
    const isComposingRef = useRef(false);
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [triggerChar, setTriggerChar] = useState('$');
    const [tokenLength, setTokenLength] = useState(1);
    const [activeIndex, setActiveIndex] = useState(0);
    const [agents, setAgents] = useState([]);
    const [loading, setLoading] = useState(false);
    const fetchAgents = useCallback(async (force = false) => {
        setLoading(true);
        try {
            const report = await props.api.probeLocalAgents(force);
            setAgents(report.agents);
            registerDynamicAgentMeta(report.agents);
        }
        catch {
            // Non-fatal
        }
        finally {
            setLoading(false);
        }
    }, [props.api]);
    useEffect(() => {
        void fetchAgents(false);
    }, [fetchAgents]);
    const visibleAgents = useMemo(() => {
        const q = query.trim().toLowerCase();
        const readyAgents = agents.filter(a => a.state === 'ready' && matchesAgentQuery(a, q));
        // Show ready/configured agents first; only surface unconfigured ones when user actively searches or zero agents are ready
        const otherAgents = (q.length > 0 || readyAgents.length === 0)
            ? agents.filter(a => a.state !== 'ready' && matchesAgentQuery(a, q))
            : [];
        const sortByPrefix = (list) => [...list].sort((a, b) => {
            if (!q)
                return 0;
            const aPref = agentBareHandle(a.id).toLowerCase().startsWith(q) ? 0 : 1;
            const bPref = agentBareHandle(b.id).toLowerCase().startsWith(q) ? 0 : 1;
            return aPref - bPref;
        });
        return [...sortByPrefix(readyAgents), ...sortByPrefix(otherAgents)];
    }, [agents, query]);
    const openRef = useRef(open);
    const visibleAgentsRef = useRef(visibleAgents);
    const activeIndexRef = useRef(activeIndex);
    const queryRef = useRef(query);
    const triggerCharRef = useRef(triggerChar);
    const tokenLengthRef = useRef(tokenLength);
    openRef.current = open;
    visibleAgentsRef.current = visibleAgents;
    activeIndexRef.current = activeIndex;
    queryRef.current = query;
    triggerCharRef.current = triggerChar;
    tokenLengthRef.current = tokenLength;
    useEffect(() => {
        if (activeIndex >= visibleAgents.length) {
            setActiveIndex(0);
        }
    }, [visibleAgents.length, activeIndex]);
    const handlePickAgent = useCallback((agent) => {
        if (agent.state !== 'ready') {
            setOpen(false);
            setQuery('');
            props.onOpenManage?.();
            return;
        }
        const insertedNatively = props.onInsertNativeReference?.(agent, queryRef.current, triggerCharRef.current) === true;
        if (!insertedNatively) {
            const editor = editorRef.current;
            if (editor) {
                replaceDollarTokenInEditor(editor, tokenLengthRef.current, formatInlineDollarAgentRef(agent), queryRef.current, triggerCharRef.current);
            }
        }
        setOpen(false);
        setQuery('');
    }, [props.onInsertNativeReference, props.onOpenManage]);
    const handlePickAgentRef = useRef(handlePickAgent);
    handlePickAgentRef.current = handlePickAgent;
    // Bind listeners directly to DSH's native `[data-composer-input]` contentEditable editor
    useEffect(() => {
        if (props.enabled === false) {
            setOpen(false);
            return;
        }
        const anchor = anchorRef.current;
        if (!anchor)
            return;
        const card = anchor.closest('[data-composer-card]') ?? anchor.parentElement?.parentElement ?? document.body;
        const evaluateEditor = (editor) => {
            if (isComposingRef.current)
                return;
            const text = readTextBeforeCaret(editor);
            const trig = detectDollarTrigger(text);
            if (trig) {
                const wasClosed = !openRef.current;
                setOpen(true);
                setQuery(trig.query);
                setTriggerChar(trig.triggerChar);
                setTokenLength(trig.query.length + 1);
                setActiveIndex(0);
                if (wasClosed) {
                    void fetchAgents(false);
                }
            }
            else if (openRef.current) {
                setOpen(false);
                setQuery('');
            }
        };
        let boundEditor = null;
        const onInput = () => {
            if (boundEditor)
                evaluateEditor(boundEditor);
        };
        const onKeyUp = (e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Enter' || e.key === 'Tab' || e.key === 'Escape') {
                return;
            }
            if (boundEditor)
                evaluateEditor(boundEditor);
        };
        const onCompStart = () => {
            isComposingRef.current = true;
        };
        const onCompEnd = () => {
            isComposingRef.current = false;
            if (boundEditor) {
                const ed = boundEditor;
                evaluateEditor(ed);
                // Re-check after Lexical/DOM commits IME composition (e.g. macOS Shift+4 -> ￥/¥)
                queueMicrotask(() => {
                    if (boundEditor === ed && !isComposingRef.current) {
                        evaluateEditor(ed);
                    }
                });
            }
        };
        const onMouseUp = () => {
            if (boundEditor)
                evaluateEditor(boundEditor);
        };
        const onKeyDownCapture = (e) => {
            if (!openRef.current)
                return;
            const composing = e.isComposing === true || e.keyCode === 229 || (isComposingRef.current && e.isComposing !== false);
            if (composing)
                return;
            const items = visibleAgentsRef.current;
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                setOpen(false);
                setQuery('');
                return;
            }
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (items.length > 0)
                    setActiveIndex(i => (i + 1) % items.length);
                return;
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (items.length > 0)
                    setActiveIndex(i => (i - 1 + items.length) % items.length);
                return;
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
                const chosen = items[activeIndexRef.current];
                if (chosen) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    handlePickAgentRef.current(chosen);
                }
            }
        };
        const bindTo = (editor) => {
            if (boundEditor === editor)
                return;
            unbind();
            boundEditor = editor;
            editorRef.current = editor;
            editor.addEventListener('input', onInput);
            editor.addEventListener('keyup', onKeyUp);
            editor.addEventListener('mouseup', onMouseUp);
            editor.addEventListener('compositionstart', onCompStart);
            editor.addEventListener('compositionend', onCompEnd);
            editor.addEventListener('keydown', onKeyDownCapture, true);
        };
        const unbind = () => {
            if (!boundEditor)
                return;
            boundEditor.removeEventListener('input', onInput);
            boundEditor.removeEventListener('keyup', onKeyUp);
            boundEditor.removeEventListener('mouseup', onMouseUp);
            boundEditor.removeEventListener('compositionstart', onCompStart);
            boundEditor.removeEventListener('compositionend', onCompEnd);
            boundEditor.removeEventListener('keydown', onKeyDownCapture, true);
            boundEditor = null;
            editorRef.current = null;
        };
        const locate = () => {
            const ed = card.querySelector('[data-composer-input], [contenteditable="true"]');
            if (ed)
                bindTo(ed);
        };
        locate();
        const observer = new MutationObserver(() => locate());
        observer.observe(card, { childList: true, subtree: true });
        return () => {
            observer.disconnect();
            unbind();
        };
    }, [props.enabled, fetchAgents]);
    // Dismiss popover on outside pointerdown
    useEffect(() => {
        if (!open)
            return;
        const onPointerDown = (e) => {
            const target = e.target;
            if (!target)
                return;
            if (popoverRef.current?.contains(target) || editorRef.current?.contains(target))
                return;
            setOpen(false);
            setQuery('');
        };
        document.addEventListener('mousedown', onPointerDown);
        return () => document.removeEventListener('mousedown', onPointerDown);
    }, [open]);
    const readyCount = useMemo(() => agents.filter(a => a.state === 'ready').length, [agents]);
    return (_jsx("span", { ref: anchorRef, "data-testid": "dollar-agent-overlay-anchor", style: { position: 'relative', display: 'contents' }, children: open && (_jsxs("div", { ref: popoverRef, id: listboxId, role: "listbox", "aria-label": t('dollarPickerTitle'), "data-testid": "dollar-agent-popover", style: {
                position: 'absolute',
                left: 0,
                bottom: 'calc(100% + 8px)',
                width: 360,
                maxWidth: 'min(92vw, 380px)',
                background: 'var(--dsh-surface, #ffffff)',
                color: 'var(--dsh-text-primary, #0f172a)',
                border: '1px solid var(--dsh-border, #cbd5e1)',
                borderRadius: 12,
                boxShadow: '0 14px 36px rgba(15, 23, 42, 0.16)',
                overflow: 'hidden',
                zIndex: 60,
                fontFamily: 'inherit',
            }, children: [_jsxs("div", { style: {
                        padding: '8px 12px',
                        background: '#f8fafc',
                        borderBottom: '1px solid #e2e8f0',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 11.5,
                        color: '#475569',
                    }, children: [_jsxs("span", { style: { fontWeight: 650, color: '#0f172a' }, children: [triggerChar, " ", t('dollarPickerTitle'), readyCount > 0 && (_jsxs("span", { style: { marginLeft: 6, fontWeight: 500, color: '#0f766e' }, children: ["(", readyCount, " ", t('statusReady'), ")"] }))] }), _jsx("span", { style: { fontSize: 11, color: '#94a3b8' }, children: "\u2191\u2193 \u00B7 \u21B5 \u00B7 Esc" })] }), _jsx("div", { style: { maxHeight: 270, overflowY: 'auto' }, children: loading && agents.length === 0 ? (_jsx("div", { style: { padding: '14px 12px', fontSize: 12, color: '#64748b' }, children: t('probingInitial') })) : visibleAgents.length === 0 ? (_jsxs("div", { style: { padding: '14px 12px', fontSize: 12, color: '#64748b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }, children: [_jsx("span", { children: t('dollarPickerEmpty') }), props.onOpenManage && (_jsx("button", { type: "button", "data-testid": "dollar-open-manage-empty", onMouseDown: e => e.preventDefault(), onClick: () => {
                                    setOpen(false);
                                    props.onOpenManage?.();
                                }, style: {
                                    padding: '3px 9px',
                                    borderRadius: 7,
                                    border: '1px solid #0f766e',
                                    background: '#f0fdfa',
                                    color: '#0f766e',
                                    fontSize: 11.5,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                }, children: t('manageAgents') }))] })) : (visibleAgents.map((agent, idx) => {
                        const tok = getAgentBrandToken(agent.id);
                        const isSelected = idx === activeIndex;
                        const isReady = agent.state === 'ready';
                        const bare = agentBareHandle(agent.id);
                        const activeModel = normalizeConfiguredModel(agent.configuredModel) ?? normalizeConfiguredModel(agent.defaultModel);
                        const primaryQuota = agent.quota?.windows.find(w => w.remainingPercent !== undefined);
                        const quotaPillStyle = primaryQuota?.tone === 'danger'
                            ? { bg: '#fef2f2', fg: '#b91c1c', border: '#fecaca' }
                            : primaryQuota?.tone === 'warn'
                                ? { bg: '#fffbeb', fg: '#b45309', border: '#fde68a' }
                                : { bg: '#f0fdfa', fg: '#0f766e', border: '#99f6e4' };
                        return (_jsxs("button", { type: "button", role: "option", "aria-selected": isSelected, "data-testid": `dollar-option-${agent.id}`, onMouseEnter: () => setActiveIndex(idx), onMouseDown: e => e.preventDefault(), onClick: () => handlePickAgent(agent), style: {
                                width: '100%',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 10,
                                padding: '8px 12px',
                                border: 0,
                                borderBottom: '1px solid #f1f5f9',
                                background: isSelected ? '#f0fdfa' : '#ffffff',
                                opacity: isReady ? 1 : 0.65,
                                cursor: 'pointer',
                                textAlign: 'left',
                            }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: 1 }, children: [_jsx("span", { "aria-hidden": "true", style: {
                                                width: 26,
                                                height: 26,
                                                borderRadius: 8,
                                                background: tok.soft,
                                                color: tok.accent,
                                                border: `1px solid ${tok.line}`,
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                fontSize: 12.5,
                                                fontWeight: 700,
                                                flexShrink: 0,
                                            }, children: tok.mark }), _jsxs("div", { style: { minWidth: 0, flex: 1 }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }, children: [_jsx("span", { style: { fontSize: 12.5, fontWeight: 650, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, children: agent.displayName }), _jsxs("code", { style: { fontSize: 11, color: '#64748b', flexShrink: 0 }, children: ["$", bare] })] }), _jsx("div", { style: { fontSize: 11, color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, children: isReady
                                                        ? (activeModel ? `${t('modelLabel')}: ${activeModel}` : t('modelFollowDefault'))
                                                        : `${agent.state === 'needs-auth' ? t('statusNeedsAuth') : t('statusNotInstalled')} · 点击前往配置` })] })] }), _jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }, children: [isReady && primaryQuota && primaryQuota.remainingPercent !== undefined && (_jsxs("span", { "data-testid": `dollar-quota-${agent.id}`, title: `${primaryQuota.label} · ${primaryQuota.valueText}${primaryQuota.resetsAt ? ` · ${primaryQuota.resetsAt}` : ''}`, style: {
                                                fontSize: 10.5,
                                                fontWeight: 650,
                                                padding: '2px 6px',
                                                borderRadius: 999,
                                                background: quotaPillStyle.bg,
                                                color: quotaPillStyle.fg,
                                                border: `1px solid ${quotaPillStyle.border}`,
                                            }, children: [t('quotaRemainingShort'), " ", primaryQuota.remainingPercent, "%"] })), _jsx("span", { style: {
                                                fontSize: 11,
                                                fontWeight: 600,
                                                padding: '2px 7px',
                                                borderRadius: 999,
                                                background: isReady ? '#ecfdf5' : '#f1f5f9',
                                                color: isReady ? '#047857' : '#64748b',
                                            }, children: isReady ? t('statusReady') : t('manageAgents') })] })] }, agent.id));
                    })) }), _jsxs("div", { style: {
                        padding: '6px 12px',
                        background: '#f8fafc',
                        borderTop: '1px solid #e2e8f0',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        fontSize: 11,
                        color: '#64748b',
                    }, children: [_jsx("span", { children: t('dollarPickerFooter') }), props.onOpenManage && (_jsxs("button", { type: "button", "data-testid": "dollar-open-manage", onMouseDown: e => e.preventDefault(), onClick: () => {
                                setOpen(false);
                                props.onOpenManage?.();
                            }, style: {
                                border: 0,
                                background: 'transparent',
                                color: '#0f766e',
                                fontSize: 11,
                                fontWeight: 600,
                                cursor: 'pointer',
                                padding: 0,
                            }, children: ["\u2699 ", t('manageAgents')] }))] })] })) }));
}
//# sourceMappingURL=DollarAgentOverlay.js.map