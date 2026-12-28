import { useEffect, useState, type ReactElement } from 'react'
import type { DelegationRunSnapshot } from '../shared/protocol.js'
import { defaultTranslator, type Translator } from './i18n.js'

export interface DiffDrawerProps {
  snapshot: DelegationRunSnapshot
  initialFile?: string
  readRawLog?: (runId: string) => Promise<string>
  onMergeWorktree?: (runId: string) => Promise<{ ok: boolean; error?: string }>
  onClose: () => void
  t?: Translator
}

const MAX_UNFOLDED_LINES = 500

export function DiffDrawer(props: DiffDrawerProps): ReactElement {
  const t = props.t ?? defaultTranslator
  const { snapshot } = props
  const [width, setWidth] = useState(560)
  const [tab, setTab] = useState<'diff' | 'logs'>('diff')
  const [selectedPath, setSelectedPath] = useState<string>(
    () => props.initialFile ?? snapshot.diffs[0]?.path ?? '',
  )
  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({})
  const [rawLog, setRawLog] = useState<string>('')
  const [loadingLog, setLoadingLog] = useState(false)
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null)
  const [mergeStatus, setMergeStatus] = useState<string | null>(null)

  useEffect(() => {
    if (tab !== 'logs' || !props.readRawLog) return
    let cancelled = false
    setLoadingLog(true)
    void props.readRawLog(snapshot.runId).then(text => {
      if (!cancelled) {
        setRawLog(text)
        setLoadingLog(false)
      }
    }).catch(() => {
      if (!cancelled) setLoadingLog(false)
    })
    return () => { cancelled = true }
  }, [tab, snapshot.runId, props.readRawLog])

  const selectedDiff = snapshot.diffs.find(d => d.path === selectedPath) ?? snapshot.diffs[0]
  const diffLines = selectedDiff ? selectedDiff.patch.split(/\r?\n/) : []
  const isOversized = diffLines.length > MAX_UNFOLDED_LINES
  const isExpanded = Boolean(selectedDiff && expandedFiles[selectedDiff.path])
  const visibleLines = isOversized && !isExpanded ? diffLines.slice(0, MAX_UNFOLDED_LINES) : diffLines

  const copyText = (text: string, label: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text)
    }
    setCopiedMsg(label)
    setTimeout(() => setCopiedMsg(null), 1600)
  }

  const startResize = (startClientX: number) => {
    const startW = width
    const onMove = (e: MouseEvent) => {
      const delta = startClientX - e.clientX
      setWidth(Math.max(480, Math.min(840, startW + delta)))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <aside
      data-testid="diff-drawer"
      style={{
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
      }}
    >
      {/* Drag Resize Handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        title="拖拽调整抽屉宽度（560px–840px）"
        onMouseDown={e => startResize(e.clientX)}
        style={{
          position: 'absolute',
          left: -3,
          top: 0,
          bottom: 0,
          width: 6,
          cursor: 'col-resize',
        }}
      />

      {/* Drawer Top Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 14px',
          background: '#f1f6f3',
          borderBottom: '1px solid #dce5e0',
          gap: 8,
        }}
      >
        <div style={{ fontSize: 12.5, fontWeight: 650 }}>
          {snapshot.displayName} 执行产物 ({snapshot.runId} · {(snapshot.metrics.durationMs / 1000).toFixed(1)}s)
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            data-testid="drawer-tab-diff"
            onClick={() => setTab('diff')}
            style={{
              padding: '3px 9px',
              borderRadius: 999,
              fontSize: 11.5,
              border: '1px solid #bcdcc9',
              background: tab === 'diff' ? '#e1f3ea' : '#ffffff',
              color: tab === 'diff' ? '#11654f' : '#586d68',
              cursor: 'pointer',
            }}
          >
            {t('tabDiff')} ({snapshot.diffs.length})
          </button>
          <button
            type="button"
            data-testid="drawer-tab-logs"
            onClick={() => setTab('logs')}
            style={{
              padding: '3px 9px',
              borderRadius: 999,
              fontSize: 11.5,
              border: '1px solid #dce5e0',
              background: tab === 'logs' ? '#e1f3ea' : '#ffffff',
              color: tab === 'logs' ? '#11654f' : '#586d68',
              cursor: 'pointer',
            }}
          >
            {t('tabLogs')}
          </button>
          <button
            type="button"
            data-testid="drawer-close-btn"
            onClick={props.onClose}
            style={{ padding: '3px 8px', borderRadius: 7, border: '1px solid #dce5e0', background: '#ffffff', cursor: 'pointer', fontSize: 11.5 }}
          >
            ✕ {t('closeDrawer')}
          </button>
        </div>
      </div>

      {tab === 'diff' ? (
        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '200px minmax(0, 1fr)', minHeight: 0 }}>
          {/* File Tree */}
          <div style={{ background: '#f6f9f7', borderRight: '1px solid #dce5e0', padding: 10, overflowY: 'auto' }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#586d68', marginBottom: 8 }}>
              本次变更文件 ({snapshot.diffs.length})
            </div>
            {snapshot.diffs.length === 0 ? (
              <div style={{ fontSize: 12, color: '#586d68' }}>未检测到工作区文件变更。</div>
            ) : (
              snapshot.diffs.map(d => {
                const active = selectedDiff?.path === d.path
                return (
                  <button
                    key={d.path}
                    type="button"
                    data-testid={`drawer-file-${d.path}`}
                    onClick={() => setSelectedPath(d.path)}
                    style={{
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
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {d.path.split('/').pop()}
                    </span>
                    <span style={{ flexShrink: 0, marginLeft: 6 }}>
                      <span style={{ color: '#0f8a6c' }}>+{d.additions}</span>{' '}
                      <span style={{ color: '#a63d2f' }}>-{d.deletions}</span>
                    </span>
                  </button>
                )
              })
            )}

            <div style={{ marginTop: 14, paddingTop: 10, borderTop: '1px solid #dce5e0', fontSize: 11.5, color: '#586d68', lineHeight: 1.7 }}>
              {snapshot.baseCommit && <div>基线：<code>HEAD ({snapshot.baseCommit})</code></div>}
              {snapshot.localSessionId && <div>会话：<code>{snapshot.localSessionId}</code></div>}
              {snapshot.metrics.costUsd !== undefined && <div>费用：<code>~${snapshot.metrics.costUsd.toFixed(2)}</code></div>}
              {snapshot.worktreeBranch && (
                <div style={{ marginTop: 8 }}>
                  <div>Worktree: <code>{snapshot.worktreeBranch}</code></div>
                  {props.onMergeWorktree && (
                    <button
                      type="button"
                      data-testid="merge-worktree-btn"
                      onClick={async () => {
                        const res = await props.onMergeWorktree!(snapshot.runId)
                        setMergeStatus(res.ok ? '已合并回主分支' : `合并失败: ${res.error ?? ''}`)
                      }}
                      style={{ marginTop: 6, width: '100%', padding: '4px 8px', borderRadius: 6, border: 0, background: '#11654f', color: '#fff', fontSize: 11.5, cursor: 'pointer' }}
                    >
                      {t('mergeWorktree')}
                    </button>
                  )}
                  {mergeStatus && <div style={{ marginTop: 4, fontSize: 11 }}>{mergeStatus}</div>}
                </div>
              )}
            </div>
          </div>

          {/* Code Diff Viewer */}
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #dce5e0', fontSize: 12 }}>
              <code>{selectedDiff?.path ?? '—'}</code>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {copiedMsg && <span style={{ fontSize: 11, color: '#11654f' }}>{copiedMsg}</span>}
                <button
                  type="button"
                  data-testid="copy-diff-btn"
                  disabled={!selectedDiff}
                  onClick={() => selectedDiff && copyText(selectedDiff.patch, t('copied'))}
                  style={{ padding: '2px 8px', borderRadius: 6, border: '1px solid #dce5e0', background: '#fff', fontSize: 11.5, cursor: 'pointer' }}
                >
                  {t('copyUnifiedDiff')}
                </button>
                <button
                  type="button"
                  data-testid="drawer-copy-summary-btn"
                  disabled={!snapshot.summary}
                  onClick={() => copyText(snapshot.summary, t('copied'))}
                  style={{ padding: '2px 8px', borderRadius: 6, border: '1px solid #bcdcc9', background: '#e1f3ea', color: '#11654f', fontSize: 11.5, cursor: 'pointer' }}
                >
                  {t('copySummary')}
                </button>
              </div>
            </div>

            <div style={{ flex: 1, overflow: 'auto', background: '#172724', color: '#dbe9e3', padding: '12px 14px' }}>
              {selectedDiff ? (
                <>
                  <pre data-testid="diff-code-pre" style={{ margin: 0, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.8, lineHeight: 1.65 }}>
                    {visibleLines.map((line, i) => {
                      const isAdd = line.startsWith('+') && !line.startsWith('+++')
                      const isDel = line.startsWith('-') && !line.startsWith('---')
                      const isHunk = line.startsWith('@@')
                      return (
                        <div
                          key={i}
                          style={{
                            background: isAdd ? '#124032' : isDel ? '#461f22' : 'transparent',
                            color: isAdd ? '#7ef0c1' : isDel ? '#fca5a5' : isHunk ? '#8fd3ff' : '#dbe9e3',
                          }}
                        >
                          {line}
                        </div>
                      )
                    })}
                  </pre>
                  {isOversized && !isExpanded && (
                    <div style={{ marginTop: 12, textAlign: 'center' }}>
                      <button
                        type="button"
                        data-testid="expand-oversized-diff-btn"
                        onClick={() => setExpandedFiles(prev => ({ ...prev, [selectedDiff.path]: true }))}
                        style={{
                          padding: '5px 14px',
                          borderRadius: 8,
                          border: '1px solid #4a7c6c',
                          background: '#203b35',
                          color: '#e1f3ea',
                          fontSize: 12,
                          cursor: 'pointer',
                        }}
                      >
                        {t('expandDiff')} ({diffLines.length} lines)
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div style={{ color: '#8cb8aa', fontSize: 12 }}>无 Diff 内容可预览</div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div style={{ flex: 1, overflow: 'auto', background: '#172724', color: '#dbe9e3', padding: 14 }}>
          {loadingLog ? (
            <div style={{ fontSize: 12, color: '#8cb8aa' }}>正在加载持久化 JSONL 日志…</div>
          ) : (
            <pre data-testid="raw-log-pre" style={{ margin: 0, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
              {rawLog || '暂无原始日志记录'}
            </pre>
          )}
        </div>
      )}
    </aside>
  )
}
