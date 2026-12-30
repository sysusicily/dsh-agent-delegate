import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { getAgentModelSuggestions, normalizeConfiguredModel } from '../shared/models.js'
import {
  getAgentBrandToken,
  type LocalAgentId,
  type LocalAgentProbeStatus,
  type PermissionMode,
} from '../shared/protocol.js'
import { defaultTranslator, type Translator } from './i18n.js'

export interface DelegateBarSubmitPayload {
  text: string
  explicitMentions: LocalAgentId[]
  lockedAgent: LocalAgentId | null
  cwd: string
  permissionMode: PermissionMode
  resumeSession: boolean
  model?: string
}

export interface DelegateBarProps {
  agents: LocalAgentProbeStatus[]
  lockedAgent: LocalAgentId | null
  onLockAgent: (agentId: LocalAgentId | null) => void
  onOpenManage: (highlightAgentId?: LocalAgentId) => void
  cwd: string
  recentCwds?: string[]
  onChangeCwd: (cwd: string) => void
  permissionMode: PermissionMode
  onChangePermissionMode: (mode: PermissionMode) => void
  resumeSession: boolean
  onChangeResumeSession: (resume: boolean) => void
  resumeSessionId?: string
  model?: string
  onChangeModel?: (model: string | undefined) => void
  onSubmit?: (payload: DelegateBarSubmitPayload) => void
  visibleLimit?: number
  t?: Translator
}

const FORBIDDEN_CWD_SET = new Set(['/', '/etc', '/private/etc', '/usr', '/bin', '/sbin', '/System'])

export function isForbiddenCwdUi(path: string): boolean {
  const clean = path.trim().replace(/\/+$/, '') || '/'
  if (FORBIDDEN_CWD_SET.has(clean)) return true
  if (clean.endsWith('/.ssh') || clean.includes('/.ssh/') || clean === '~/.ssh') return true
  return false
}

/**
 * Detect an active `@query`, `$query`, `¥query`, or `￥query` trigger at the end of `text`:
 * - `@` requires start-of-string or preceding whitespace (never mid-email like `a@b.com`).
 * - `$`/`¥`/`￥` allows start-of-string, whitespace, punctuation, or CJK (e.g. `写前端，¥codex`),
 *   while rejecting mid-ASCII-word (`foo$claude`, `foo¥claude`), repeated symbols (`$$`), and currency (`$100`, `¥100`).
 */
export function detectAtTrigger(text: string): { query: string; startIndex: number } | null {
  const match = /(?:(?:^|\s)(@)|(?:^|(?<![A-Za-z0-9_$¥￥]))([$¥￥]))([\p{L}\p{N}_:-]*)$/iu.exec(text)
  if (!match) return null
  const trigger = match[1] ?? match[2]
  const query = match[3]
  if (trigger !== '@' && /^\d+$/.test(query)) return null
  const startIndex = text.length - query.length - 1
  return { query: query.toLowerCase(), startIndex }
}

export function DelegateBar(props: DelegateBarProps): ReactElement {
  const t = props.t ?? defaultTranslator
  const visibleLimit = props.visibleLimit ?? 3
  const [agentOrder, setAgentOrder] = useState<LocalAgentId[]>(() => props.agents.map(a => a.id))
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerQuery, setPickerQuery] = useState('')
  const [inputText, setInputText] = useState('')
  const [mentionChips, setMentionChips] = useState<LocalAgentId[]>([])
  const [popoverIndex, setPopoverIndex] = useState(0)
  const [cwdError, setCwdError] = useState<string | null>(null)
  const [cwdMenuOpen, setCwdMenuOpen] = useState(false)
  const [customCwdInput, setCustomCwdInput] = useState(props.cwd)
  const [customModelOpen, setCustomModelOpen] = useState(false)
  const [customModelDraft, setCustomModelDraft] = useState('')

  const inputRef = useRef<HTMLTextAreaElement>(null)
  const pickerInputRef = useRef<HTMLInputElement>(null)
  const barRef = useRef<HTMLDivElement>(null)

  // Keep order in sync when new agents appear
  useEffect(() => {
    setAgentOrder(prev => {
      const existing = new Set(prev)
      const incoming = props.agents.map(a => a.id).filter(id => !existing.has(id))
      const validSet = new Set(props.agents.map(a => a.id))
      return [...prev.filter(id => validSet.has(id)), ...incoming]
    })
  }, [props.agents])

  useEffect(() => {
    setCustomCwdInput(props.cwd)
  }, [props.cwd])

  // Close overflow picker on outside click
  useEffect(() => {
    if (!pickerOpen) return
    const onDocClick = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setPickerOpen(false)
        setPickerQuery('')
      }
    }
    document.addEventListener('click', onDocClick)
    return () => document.removeEventListener('click', onDocClick)
  }, [pickerOpen])

  const orderedAgents = useMemo(() => {
    const byId = new Map(props.agents.map(a => [a.id, a]))
    const list: LocalAgentProbeStatus[] = []
    for (const id of agentOrder) {
      const found = byId.get(id)
      if (found) list.push(found)
    }
    for (const a of props.agents) {
      if (!list.some(x => x.id === a.id)) list.push(a)
    }
    return list
  }, [props.agents, agentOrder])

  const visibleAgents = useMemo(() => {
    const slice = orderedAgents.slice(0, visibleLimit)
    if (props.lockedAgent && !slice.some(a => a.id === props.lockedAgent)) {
      const locked = orderedAgents.find(a => a.id === props.lockedAgent)
      if (locked && slice.length > 0) {
        slice[slice.length - 1] = locked
      }
    }
    return slice
  }, [orderedAgents, visibleLimit, props.lockedAgent])

  const hiddenCount = Math.max(0, orderedAgents.length - visibleAgents.length)

  const filteredPickerAgents = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase()
    return orderedAgents.filter(a => !q || a.displayName.toLowerCase().includes(q) || a.id.toLowerCase().includes(q))
  }, [orderedAgents, pickerQuery])

  const atTrigger = useMemo(() => detectAtTrigger(inputText), [inputText])

  const popoverAgents = useMemo(() => {
    if (!atTrigger) return []
    const q = atTrigger.query
    const filtered = orderedAgents.filter(
      a => !q || a.id.toLowerCase().includes(q) || a.displayName.toLowerCase().includes(q),
    )
    // Ready agents first, then ID prefix match before general displayName substring match
    return [...filtered].sort((a, b) => {
      const ra = a.state === 'ready' ? 0 : 1
      const rb = b.state === 'ready' ? 0 : 1
      if (ra !== rb) return ra - rb
      if (q) {
        const aId = a.id.replace(/^custom:/, '').toLowerCase()
        const bId = b.id.replace(/^custom:/, '').toLowerCase()
        const aPref = aId.startsWith(q) ? 0 : 1
        const bPref = bId.startsWith(q) ? 0 : 1
        if (aPref !== bPref) return aPref - bPref
      }
      return 0
    })
  }, [atTrigger, orderedAgents])

  useEffect(() => {
    setPopoverIndex(0)
  }, [atTrigger?.query])

  const promoteAndLock = (agent: LocalAgentProbeStatus) => {
    if (agent.state !== 'ready') {
      props.onOpenManage(agent.id)
      setPickerOpen(false)
      setPickerQuery('')
      return
    }
    const next = props.lockedAgent === agent.id ? null : agent.id
    if (next) {
      setAgentOrder(prev => [next, ...prev.filter(id => id !== next)])
    }
    props.onLockAgent(next)
    setPickerOpen(false)
    setPickerQuery('')
    inputRef.current?.focus()
  }

  const selectPopoverAgent = (agent: LocalAgentProbeStatus) => {
    if (agent.state !== 'ready') {
      props.onOpenManage(agent.id)
      return
    }
    if (atTrigger) {
      const before = inputText.slice(0, atTrigger.startIndex).trimEnd()
      setInputText(before.length > 0 ? `${before} ` : '')
    }
    setMentionChips(prev => (prev.includes(agent.id) ? prev : [...prev, agent.id]))
    inputRef.current?.focus()
  }

  const handleSubmit = () => {
    const trimmed = inputText.trim()
    if (!trimmed && mentionChips.length === 0) return
    const payload: DelegateBarSubmitPayload = {
      text: trimmed,
      explicitMentions: [...mentionChips],
      lockedAgent: props.lockedAgent,
      cwd: props.cwd,
      permissionMode: props.permissionMode,
      resumeSession: props.resumeSession,
      model: normalizeConfiguredModel(props.model),
    }
    setInputText('')
    setMentionChips([])
    props.onSubmit?.(payload)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (popoverAgents.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setPopoverIndex(i => (i + 1) % popoverAgents.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setPopoverIndex(i => (i - 1 + popoverAgents.length) % popoverAgents.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        const target = popoverAgents[popoverIndex]
        if (target) selectPopoverAgent(target)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        // Dismiss trigger by appending space or stripping @ query
        if (atTrigger) setInputText(inputText.slice(0, atTrigger.startIndex))
        return
      }
    }

    // Atomic Mention chip deletion on Backspace when cursor is at position 0 (or text empty)
    if (
      e.key === 'Backspace'
      && mentionChips.length > 0
      && e.currentTarget.selectionStart === 0
      && e.currentTarget.selectionEnd === 0
    ) {
      e.preventDefault()
      setMentionChips(prev => prev.slice(0, -1))
      return
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  const applyCwd = (nextCwd: string) => {
    if (isForbiddenCwdUi(nextCwd)) {
      setCwdError('禁止选择系统根目录或敏感目录')
      return
    }
    setCwdError(null)
    props.onChangeCwd(nextCwd.trim())
    setCwdMenuOpen(false)
  }

  const shortCwd = props.cwd.split('/').filter(Boolean).slice(-2).join('/') || props.cwd
  const targetAgentId = mentionChips[0] ?? props.lockedAgent
  const activeAgentObj = targetAgentId ? props.agents.find(a => a.id === targetAgentId) : undefined
  const activeModelOptions = useMemo(() => {
    if (!activeAgentObj) return []
    const base = activeAgentObj.availableModels && activeAgentObj.availableModels.length > 0
      ? activeAgentObj.availableModels
      : getAgentModelSuggestions(activeAgentObj.id, [], activeAgentObj.defaultModel, activeAgentObj.configuredModel)
    const cur = normalizeConfiguredModel(props.model)
    if (cur && !base.includes(cur)) return [cur, ...base]
    return base
  }, [activeAgentObj, props.model])
  const effectiveDefaultModelLabel =
    normalizeConfiguredModel(activeAgentObj?.configuredModel)
    ?? normalizeConfiguredModel(activeAgentObj?.defaultModel)
    ?? t('modelFollowDefault')

  return (
    <div ref={barRef} data-testid="delegate-bar-root" style={{ position: 'relative', fontFamily: 'inherit' }}>
      {/* @ Mention Autocomplete Popover */}
      {popoverAgents.length > 0 && (
        <div
          role="listbox"
          aria-label="Local agent mention suggestions"
          data-testid="mention-popover"
          style={{
            position: 'absolute',
            left: 0,
            bottom: 'calc(100% + 6px)',
            width: 340,
            maxHeight: 260,
            overflowY: 'auto',
            background: '#ffffff',
            border: '1px solid #bfd2c8',
            borderRadius: 11,
            boxShadow: '0 12px 32px rgba(20,47,40,0.14)',
            zIndex: 30,
          }}
        >
          <div style={{ padding: '6px 12px', fontSize: 11, color: '#586d68', background: '#f4f8f6', borderBottom: '1px solid #dce5e0', display: 'flex', justifyContent: 'space-between' }}>
            <span>选择本地智能体</span>
            <span>↑↓ 移动 · ↵ 选中</span>
          </div>
          {popoverAgents.map((agent, idx) => {
            const isSelected = idx === popoverIndex
            const isReady = agent.state === 'ready'
            return (
              <button
                key={agent.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                data-testid={`mention-option-${agent.id}`}
                onClick={() => selectPopoverAgent(agent)}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 12px',
                  border: 0,
                  borderBottom: '1px solid #eef3f0',
                  background: isSelected ? '#e1f3ea' : isReady ? '#ffffff' : '#fafafa',
                  opacity: isReady ? 1 : 0.6,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                    @{agent.id} · {agent.displayName}
                  </div>
                  <div style={{ fontSize: 11, color: '#586d68' }}>
                    {isReady ? (agent.defaultModel ?? agent.bridgeTier) : `状态: ${agent.state} · 点击前往管理页`}
                  </div>
                </div>
                <span style={{ fontSize: 11, padding: '2px 7px', borderRadius: 999, background: isReady ? '#e1f3ea' : '#fff5e8', color: isReady ? '#11654f' : '#8a4b12' }}>
                  {isReady ? t('statusReady') : agent.state === 'needs-auth' ? t('statusNeedsAuth') : t('statusUnavailable')}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* Single-row 32px Delegate Pill Bar */}
      <div
        data-testid="delegate-pill-row"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          height: 32,
          flexWrap: 'nowrap',
          overflow: 'hidden',
          marginBottom: 8,
          position: 'relative',
        }}
      >
        <span style={{ fontSize: 11.5, color: '#586d68', flexShrink: 0 }}>{t('delegateTarget')}:</span>

        <button
          type="button"
          data-testid="pill-dsh"
          onClick={() => props.onLockAgent(null)}
          style={{
            height: 26,
            padding: '0 10px',
            borderRadius: 999,
            fontSize: 12,
            flexShrink: 0,
            whiteSpace: 'nowrap',
            cursor: 'pointer',
            border: `1px solid ${props.lockedAgent === null ? '#b5dac6' : '#dce5e0'}`,
            background: props.lockedAgent === null ? '#e1f3ea' : '#ffffff',
            color: props.lockedAgent === null ? '#11654f' : '#586d68',
            fontWeight: props.lockedAgent === null ? 650 : 500,
          }}
        >
          {t('dshMain')}
        </button>

        {visibleAgents.map(agent => {
          const tok = getAgentBrandToken(agent.id)
          const active = props.lockedAgent === agent.id
          return (
            <button
              key={agent.id}
              type="button"
              data-testid={`pill-${agent.id}`}
              onClick={() => promoteAndLock(agent)}
              style={{
                height: 26,
                padding: '0 10px',
                borderRadius: 999,
                fontSize: 12,
                flexShrink: 0,
                whiteSpace: 'nowrap',
                cursor: 'pointer',
                border: `1px solid ${active ? tok.line : '#dce5e0'}`,
                background: active ? tok.soft : '#ffffff',
                color: active ? tok.accent : '#586d68',
                fontWeight: active ? 650 : 500,
                opacity: agent.state === 'ready' ? 1 : 0.65,
              }}
            >
              {tok.mark} {agent.displayName}
            </button>
          )
        })}

        {hiddenCount > 0 && (
          <button
            type="button"
            data-testid="pill-more"
            onClick={(e) => {
              e.stopPropagation()
              setPickerOpen(prev => {
                const next = !prev
                if (next) setTimeout(() => pickerInputRef.current?.focus(), 0)
                return next
              })
            }}
            style={{
              height: 26,
              padding: '0 10px',
              borderRadius: 999,
              fontSize: 12,
              flexShrink: 0,
              whiteSpace: 'nowrap',
              cursor: 'pointer',
              border: '1px dashed #b5dac6',
              background: '#ffffff',
              color: '#11654f',
            }}
          >
            {t('moreAgents')} +{hiddenCount} ▾
          </button>
        )}

        <button
          type="button"
          data-testid="pill-manage"
          onClick={() => props.onOpenManage()}
          style={{
            height: 26,
            padding: '0 9px',
            borderRadius: 999,
            fontSize: 12,
            flexShrink: 0,
            whiteSpace: 'nowrap',
            cursor: 'pointer',
            border: '1px solid #dce5e0',
            background: '#ffffff',
            color: '#586d68',
          }}
        >
          ⚙️ {t('manageAgents')}
        </button>
      </div>

      {/* Overflow Searchable Picker Popover */}
      {pickerOpen && (
        <div
          data-testid="agent-overflow-picker"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 'calc(100% + 6px)',
            background: '#ffffff',
            border: '1px solid #bfd2c8',
            borderRadius: 11,
            boxShadow: '0 12px 32px rgba(20,47,40,0.16)',
            zIndex: 25,
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: '8px 10px', borderBottom: '1px solid #dce5e0', background: '#f4f8f6' }}>
            <input
              ref={pickerInputRef}
              type="search"
              data-testid="overflow-search-input"
              value={pickerQuery}
              onChange={e => setPickerQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  setPickerOpen(false)
                  setPickerQuery('')
                  inputRef.current?.focus()
                }
              }}
              placeholder={t('searchAgents')}
              style={{ width: '100%', padding: '5px 8px', borderRadius: 7, border: '1px solid #dce5e0', fontSize: 12 }}
            />
          </div>
          <div style={{ maxHeight: 220, overflowY: 'auto' }}>
            {filteredPickerAgents.length === 0 ? (
              <div style={{ padding: '14px 12px', fontSize: 12, color: '#586d68' }}>{t('noMatchingAgent')}</div>
            ) : (
              filteredPickerAgents.map(agent => {
                const tok = getAgentBrandToken(agent.id)
                const isLocked = props.lockedAgent === agent.id
                const isReady = agent.state === 'ready'
                return (
                  <button
                    key={agent.id}
                    type="button"
                    data-testid={`overflow-item-${agent.id}`}
                    onClick={() => promoteAndLock(agent)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 12px',
                      border: 0,
                      borderBottom: '1px solid #eef3f0',
                      background: isLocked ? '#e1f3ea' : '#ffffff',
                      opacity: isReady ? 1 : 0.6,
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                        {tok.mark} {agent.displayName}
                      </div>
                      <div style={{ fontSize: 11, color: '#586d68' }}>
                        @{agent.id} · {isReady ? '已就绪' : agent.state}
                      </div>
                    </div>
                    <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: '#e1f3ea', color: '#11654f' }}>
                      {isLocked ? t('locked') : isReady ? t('select') : t('manageAgents')}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* Composer Input Box with Atomic Mention Chips */}
      <div style={{ border: '1px solid #c3d5cc', borderRadius: 12, padding: '8px 10px', background: '#ffffff' }}>
        {mentionChips.length > 0 && (
          <div data-testid="mention-chips" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
            {mentionChips.map(id => {
              const tok = getAgentBrandToken(id)
              return (
                <span
                  key={id}
                  data-testid={`mention-chip-${id}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '1px 8px',
                    borderRadius: 6,
                    fontSize: 12,
                    fontWeight: 650,
                    background: tok.soft,
                    color: tok.accent,
                    border: `1px solid ${tok.line}`,
                  }}
                >
                  @{id}
                  <button
                    type="button"
                    aria-label={`Remove @${id}`}
                    onClick={() => setMentionChips(prev => prev.filter(x => x !== id))}
                    style={{ border: 0, background: 'transparent', color: tok.accent, cursor: 'pointer', padding: 0, fontSize: 11 }}
                  >
                    ✕
                  </button>
                </span>
              )
            })}
          </div>
        )}

        <textarea
          ref={inputRef}
          rows={2}
          data-testid="delegate-composer-input"
          value={inputText}
          onChange={e => setInputText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            activeAgentObj
              ? `已锁定 ${activeAgentObj.displayName}：输入任务后将委派给该本地智能体…`
              : '输入任务，默认由 DSH 主 Agent 处理；输入 @ 可委派本地智能体…'
          }
          style={{ width: '100%', border: 0, outline: 'none', resize: 'none', fontSize: 13, lineHeight: 1.55 }}
        />

        {/* Composer Footer Controls */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6, paddingTop: 6, borderTop: '1px dashed #e2ece6', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11.5, color: '#586d68' }}>
            {/* cwd selector */}
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                data-testid="cwd-selector-btn"
                title={props.cwd}
                onClick={() => setCwdMenuOpen(v => !v)}
                style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, padding: '2px 8px', borderRadius: 6, background: '#eaf0ec', border: '1px solid #dce5e0', cursor: 'pointer' }}
              >
                📁 {shortCwd} ▾
              </button>
              {cwdMenuOpen && (
                <div style={{ position: 'absolute', left: 0, bottom: 'calc(100% + 6px)', width: 280, padding: 8, background: '#fff', border: '1px solid #bfd2c8', borderRadius: 9, boxShadow: '0 8px 24px rgba(0,0,0,0.12)', zIndex: 25 }}>
                  <input
                    type="text"
                    data-testid="cwd-input"
                    value={customCwdInput}
                    onChange={e => setCustomCwdInput(e.target.value)}
                    style={{ width: '100%', padding: '4px 6px', fontSize: 11.5, border: '1px solid #dce5e0', borderRadius: 6, marginBottom: 6 }}
                  />
                  {cwdError && <div data-testid="cwd-error" style={{ color: '#a63d2f', fontSize: 11, marginBottom: 6 }}>{cwdError}</div>}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                    <button type="button" onClick={() => setCwdMenuOpen(false)} style={{ fontSize: 11, padding: '2px 8px' }}>取消</button>
                    <button type="button" data-testid="cwd-apply-btn" onClick={() => applyCwd(customCwdInput)} style={{ fontSize: 11, padding: '2px 8px', background: '#11654f', color: '#fff', border: 0, borderRadius: 5 }}>确定</button>
                  </div>
                </div>
              )}
            </div>

            {/* 3-tier permission selector */}
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              权限:
              <select
                data-testid="permission-select"
                value={props.permissionMode}
                onChange={e => props.onChangePermissionMode(e.target.value as PermissionMode)}
                style={{ border: '1px solid #dce5e0', borderRadius: 6, padding: '2px 6px', fontSize: 11.5, background: '#f8fbf9' }}
              >
                <option value="readonly">🔒 {t('permissionReadonly')}</option>
                <option value="approve">🛡️ {t('permissionApprove')}</option>
                <option value="auto">⚡ {t('permissionAuto')}</option>
              </select>
            </label>

            {/* Per-turn / per-session model selector (shown when a local agent is locked or @mentioned) */}
            {activeAgentObj && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {t('modelLabel')}:
                  <select
                    data-testid="model-select"
                    value={normalizeConfiguredModel(props.model) ?? ''}
                    onChange={e => {
                      const val = e.target.value
                      if (val === '__custom__') {
                        setCustomModelOpen(true)
                        setCustomModelDraft(normalizeConfiguredModel(props.model) ?? '')
                        return
                      }
                      setCustomModelOpen(false)
                      props.onChangeModel?.(normalizeConfiguredModel(val))
                    }}
                    style={{ border: '1px solid #dce5e0', borderRadius: 6, padding: '2px 6px', fontSize: 11.5, background: '#f8fbf9', maxWidth: 160 }}
                  >
                    <option value="">◇ 默认 ({effectiveDefaultModelLabel})</option>
                    {activeModelOptions.map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                    <option value="__custom__">{t('modelCustomOption')}</option>
                  </select>
                </label>
                {customModelOpen && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <input
                      type="text"
                      data-testid="delegate-custom-model-input"
                      value={customModelDraft}
                      onChange={e => setCustomModelDraft(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          props.onChangeModel?.(normalizeConfiguredModel(customModelDraft))
                          setCustomModelOpen(false)
                        } else if (e.key === 'Escape') {
                          setCustomModelOpen(false)
                        }
                      }}
                      placeholder="model-id"
                      style={{ width: 120, padding: '2px 6px', fontSize: 11.5, border: '1px solid #0f766e', borderRadius: 6 }}
                    />
                    <button
                      type="button"
                      data-testid="delegate-custom-model-apply"
                      onClick={() => {
                        props.onChangeModel?.(normalizeConfiguredModel(customModelDraft))
                        setCustomModelOpen(false)
                      }}
                      style={{ fontSize: 11, padding: '2px 7px', borderRadius: 6, border: 0, background: '#11654f', color: '#fff', cursor: 'pointer' }}
                    >
                      OK
                    </button>
                  </span>
                )}
              </div>
            )}

            {/* Resume session toggle */}
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
              <input
                type="checkbox"
                data-testid="resume-checkbox"
                checked={props.resumeSession}
                onChange={e => props.onChangeResumeSession(e.target.checked)}
              />
              <span>
                {t('resumeSession')}
                {props.resumeSessionId ? ` (${props.resumeSessionId.slice(0, 9)})` : ''}
              </span>
            </label>
          </div>

          <button
            type="button"
            data-testid="delegate-send-btn"
            onClick={handleSubmit}
            style={{
              background: '#11654f',
              color: '#ffffff',
              border: 0,
              borderRadius: 8,
              padding: '4px 12px',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            发送 ↵
          </button>
        </div>
      </div>
    </div>
  )
}
