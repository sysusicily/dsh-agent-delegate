import { useMemo, useState, type ReactElement } from 'react'
import {
  buildMultiAgentComparison,
  type MultiAgentComparisonReport,
} from '../shared/compare.js'
import {
  getAgentBrandToken,
  STATUS_TOKENS,
  type DelegationRunSnapshot,
} from '../shared/protocol.js'
import { defaultTranslator, type Translator } from './i18n.js'

export interface MultiAgentCompareViewProps {
  runs: DelegationRunSnapshot[]
  /** Optional precomputed report (defaults to computing deterministically from `runs`). */
  report?: MultiAgentComparisonReport
  onOpenDiff?: (snapshot: DelegationRunSnapshot, focusFile?: string) => void
  onAdoptRun?: (snapshot: DelegationRunSnapshot) => void
  onMergeWorktree?: (runId: string) => void
  onCopySynthesis?: (markdown: string) => void
  onClose?: () => void
  t?: Translator
}

function consensusBadgeColors(score: number): { fg: string; bg: string; border: string } {
  if (score >= 70) return { fg: '#11654f', bg: '#e1f3ea', border: '#bcdcc9' }
  if (score >= 40) return { fg: STATUS_TOKENS.warn.fg, bg: STATUS_TOKENS.warn.bg, border: STATUS_TOKENS.warn.line }
  return { fg: STATUS_TOKENS.danger.fg, bg: STATUS_TOKENS.danger.bg, border: STATUS_TOKENS.danger.line }
}

function statusPillColors(status: DelegationRunSnapshot['status']): { fg: string; bg: string; border: string } {
  if (status === 'completed') return { fg: '#11654f', bg: '#e1f3ea', border: '#bcdcc9' }
  if (status === 'failed' || status === 'timeout') {
    return { fg: STATUS_TOKENS.danger.fg, bg: STATUS_TOKENS.danger.bg, border: STATUS_TOKENS.danger.line }
  }
  if (status === 'aborted') return { fg: '#586d68', bg: '#f4f6f5', border: '#dce5e0' }
  return { fg: STATUS_TOKENS.warn.fg, bg: STATUS_TOKENS.warn.bg, border: STATUS_TOKENS.warn.line }
}

/**
 * Multi-agent side-by-side comparison & automatic consensus synthesis view.
 * Computes shared agreements, unique divergences, overlapping file edit conflicts,
 * a recommended run, and a copyable Markdown synthesis report.
 */
export function MultiAgentCompareView(props: MultiAgentCompareViewProps): ReactElement {
  const t = props.t ?? defaultTranslator
  const [activeTab, setActiveTab] = useState<'synthesis' | 'side-by-side'>('synthesis')
  const [copied, setCopied] = useState(false)

  const report = useMemo(
    () => props.report ?? buildMultiAgentComparison(props.runs),
    [props.report, props.runs],
  )

  const runById = useMemo(
    () => new Map(props.runs.map(r => [r.runId, r])),
    [props.runs],
  )

  const winnerEntry = report.recommendedRunId
    ? report.runs.find(r => r.runId === report.recommendedRunId)
    : undefined
  const winnerSnapshot = report.recommendedRunId ? runById.get(report.recommendedRunId) : undefined
  const scoreStyle = consensusBadgeColors(report.consensusScore)

  const handleCopySynthesis = () => {
    if (props.onCopySynthesis) {
      props.onCopySynthesis(report.synthesizedMarkdown)
    } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(report.synthesizedMarkdown)
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  return (
    <section
      data-testid="multi-agent-compare-view"
      aria-label={t('compareTitle')}
      style={{
        background: '#ffffff',
        border: '1px solid #c6dcd2',
        borderRadius: 12,
        padding: '14px 16px',
        marginTop: 14,
        boxShadow: '0 4px 14px rgba(17, 101, 79, 0.06)',
        fontFamily: 'inherit',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, paddingBottom: 10, borderBottom: '1px solid #eef3f0' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14.5, color: '#172a27' }}>{t('compareTitle')}</strong>
            <span
              data-testid="compare-consensus-score"
              style={{
                fontSize: 11.5,
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: 999,
                background: scoreStyle.bg,
                color: scoreStyle.fg,
                border: `1px solid ${scoreStyle.border}`,
              }}
            >
              {t('consensusScore')}: {report.consensusScore}%
            </span>
            <span style={{ fontSize: 11.5, color: '#586d68' }}>
              {report.runs.length} agents · {report.statusBreakdown.completed} completed
              {report.statusBreakdown.failed > 0 ? ` · ${report.statusBreakdown.failed} failed` : ''}
            </span>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {report.runs.map(entry => {
              const tok = getAgentBrandToken(entry.agent)
              return (
                <span
                  key={entry.runId}
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    padding: '1px 8px',
                    borderRadius: 999,
                    background: tok.soft,
                    color: tok.accent,
                    border: `1px solid ${tok.line}`,
                  }}
                >
                  {tok.mark} {entry.displayName}
                </span>
              )
            })}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="copy-synthesis-btn"
            onClick={handleCopySynthesis}
            style={outlineBtnStyle}
          >
            {copied ? t('copied') : t('copySynthesis')}
          </button>
          {props.onClose && (
            <button
              type="button"
              data-testid="close-compare-btn"
              onClick={props.onClose}
              style={outlineBtnStyle}
            >
              {t('closeDrawer')}
            </button>
          )}
        </div>
      </div>

      {/* Mode Tabs */}
      <div role="tablist" style={{ display: 'flex', gap: 6, marginTop: 10, marginBottom: 12 }}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'synthesis'}
          data-testid="compare-tab-synthesis"
          onClick={() => setActiveTab('synthesis')}
          style={{
            ...tabBtnStyle,
            background: activeTab === 'synthesis' ? '#e1f3ea' : '#f4f6f5',
            color: activeTab === 'synthesis' ? '#11654f' : '#4a605b',
            borderColor: activeTab === 'synthesis' ? '#bcdcc9' : '#dce5e0',
          }}
        >
          {t('compareTabSynthesis')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'side-by-side'}
          data-testid="compare-tab-side-by-side"
          onClick={() => setActiveTab('side-by-side')}
          style={{
            ...tabBtnStyle,
            background: activeTab === 'side-by-side' ? '#e1f3ea' : '#f4f6f5',
            color: activeTab === 'side-by-side' ? '#11654f' : '#4a605b',
            borderColor: activeTab === 'side-by-side' ? '#bcdcc9' : '#dce5e0',
          }}
        >
          {t('compareTabSideBySide')} ({report.runs.length})
        </button>
      </div>

      {report.runs.length === 0 ? (
        <div style={{ fontSize: 12.5, color: '#586d68', padding: '12px 4px' }}>
          {t('compareEmpty')}
        </div>
      ) : activeTab === 'synthesis' ? (
        <div data-testid="compare-synthesis-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Recommended Run Callout */}
          {winnerEntry && (
            <div
              data-testid="compare-recommended-card"
              style={{
                background: '#f3fbf7',
                border: '1px solid #bcdcc9',
                borderRadius: 10,
                padding: '10px 12px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
              }}
            >
              <div style={{ fontSize: 12.5 }}>
                <span style={{ fontWeight: 700, color: '#11654f' }}>★ {t('recommendedSolution')}:</span>{' '}
                <strong>{winnerEntry.displayName}</strong>
                {report.recommendedReason && (
                  <span style={{ color: '#4a605b', marginLeft: 6 }}>({report.recommendedReason})</span>
                )}
                <div style={{ fontSize: 11.5, color: '#586d68', marginTop: 2, fontFamily: 'ui-monospace, Menlo, monospace' }}>
                  {(winnerEntry.durationMs / 1000).toFixed(1)}s · {winnerEntry.filesChanged} files
                  {winnerEntry.totalTokens > 0 ? ` · ${winnerEntry.totalTokens.toLocaleString()} tok` : ''}
                  {winnerEntry.costUsd !== undefined ? ` · $${winnerEntry.costUsd.toFixed(4)}` : ''}
                </div>
              </div>
              {winnerSnapshot && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {props.onOpenDiff && (
                    <button
                      type="button"
                      data-testid={`compare-winner-diff-${winnerSnapshot.runId}`}
                      onClick={() => props.onOpenDiff?.(winnerSnapshot)}
                      style={outlineBtnStyle}
                    >
                      {t('viewDiff')}
                    </button>
                  )}
                  {winnerSnapshot.worktreePath && props.onMergeWorktree && (
                    <button
                      type="button"
                      data-testid={`compare-winner-merge-${winnerSnapshot.runId}`}
                      onClick={() => props.onMergeWorktree?.(winnerSnapshot.runId)}
                      style={outlineBtnStyle}
                    >
                      {t('mergeWorktree')}
                    </button>
                  )}
                  {props.onAdoptRun && (
                    <button
                      type="button"
                      data-testid={`compare-adopt-${winnerSnapshot.runId}`}
                      onClick={() => props.onAdoptRun?.(winnerSnapshot)}
                      style={primaryBtnStyle}
                    >
                      {t('adoptSolution')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Shared Agreements */}
          <div data-testid="compare-shared-agreements" style={sectionBoxStyle}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: '#172a27', marginBottom: 6 }}>
              {t('sharedAgreements')} ({report.sharedConclusions.length})
            </div>
            {report.sharedConclusions.length === 0 ? (
              <div style={{ fontSize: 12, color: '#586d68' }}>{t('noSharedAgreements')}</div>
            ) : (
              <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 }}>
                {report.sharedConclusions.map((item, idx) => (
                  <li key={idx}>
                    <span>{item.text}</span>
                    <span style={{ marginLeft: 8, display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
                      {item.supportingAgents.map(a => {
                        const tok = getAgentBrandToken(a.agent)
                        return (
                          <span
                            key={a.runId}
                            style={{
                              fontSize: 10.5,
                              padding: '0px 6px',
                              borderRadius: 999,
                              background: tok.soft,
                              color: tok.accent,
                              border: `1px solid ${tok.line}`,
                            }}
                          >
                            {a.displayName}
                          </span>
                        )
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Divergences & Unique Insights */}
          <div data-testid="compare-divergences" style={sectionBoxStyle}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: '#172a27', marginBottom: 6 }}>
              {t('agentDivergences')}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
              {report.divergences.map(div => {
                const tok = getAgentBrandToken(div.agent)
                return (
                  <div
                    key={div.runId}
                    style={{
                      background: '#fbfdfb',
                      border: `1px solid ${tok.line}`,
                      borderRadius: 8,
                      padding: '8px 10px',
                      fontSize: 12,
                    }}
                  >
                    <div style={{ fontWeight: 700, color: tok.accent, marginBottom: 4 }}>
                      {tok.mark} {div.displayName}
                    </div>
                    {div.uniquePoints.length === 0 && div.uniqueFiles.length === 0 ? (
                      <div style={{ color: '#586d68', fontSize: 11.5 }}>—</div>
                    ) : (
                      <>
                        {div.uniquePoints.length > 0 && (
                          <ul style={{ margin: '0 0 4px', paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 3 }}>
                            {div.uniquePoints.slice(0, 4).map((pt, idx) => (
                              <li key={idx}>{pt}</li>
                            ))}
                          </ul>
                        )}
                        {div.uniqueFiles.length > 0 && (
                          <div style={{ fontSize: 11, color: '#586d68', fontFamily: 'ui-monospace, Menlo, monospace' }}>
                            {div.uniqueFiles.join(', ')}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          {/* Overlapping File Edits Matrix */}
          {report.fileOverlaps.length > 0 && (
            <div data-testid="compare-file-overlaps" style={sectionBoxStyle}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#172a27', marginBottom: 6 }}>
                {t('fileOverlapMatrix')} ({report.fileOverlaps.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {report.fileOverlaps.map(ov => (
                  <div
                    key={ov.path}
                    data-testid={`overlap-file-${ov.path}`}
                    style={{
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
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <code style={{ fontWeight: 600 }}>{ov.path}</code>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          padding: '1px 6px',
                          borderRadius: 999,
                          background: ov.conflict ? STATUS_TOKENS.danger.bg : '#e1f3ea',
                          color: ov.conflict ? STATUS_TOKENS.danger.fg : '#11654f',
                        }}
                      >
                        {ov.conflict ? t('overlapConflict') : t('overlapIdentical')}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      {ov.agents.map(ed => {
                        const snap = runById.get(ed.runId)
                        return (
                          <button
                            key={ed.runId}
                            type="button"
                            onClick={() => snap && props.onOpenDiff?.(snap, ov.path)}
                            style={{
                              ...outlineBtnStyle,
                              fontSize: 11,
                              padding: '2px 7px',
                            }}
                          >
                            {ed.displayName} (+{ed.additions}/-{ed.deletions})
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Raw Synthesized Markdown Preview */}
          <details data-testid="compare-markdown-details" style={{ fontSize: 12 }}>
            <summary style={{ cursor: 'pointer', color: '#4a605b', fontWeight: 600 }}>
              {t('synthesizedMarkdown')}
            </summary>
            <pre
              data-testid="compare-markdown-preview"
              style={{
                marginTop: 6,
                padding: '10px 12px',
                borderRadius: 8,
                background: '#f6faf8',
                border: '1px solid #dce5e0',
                fontSize: 11.5,
                whiteSpace: 'pre-wrap',
                overflowX: 'auto',
                fontFamily: 'ui-monospace, Menlo, monospace',
              }}
            >
              {report.synthesizedMarkdown}
            </pre>
          </details>
        </div>
      ) : (
        /* Side-by-Side Comparison Grid */
        <div
          data-testid="compare-side-by-side-panel"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}
        >
          {report.runs.map(entry => {
            const tok = getAgentBrandToken(entry.agent)
            const stStyle = statusPillColors(entry.status)
            const snap = runById.get(entry.runId)
            const isWinner = entry.runId === report.recommendedRunId

            return (
              <div
                key={entry.runId}
                data-testid={`compare-col-${entry.runId}`}
                style={{
                  border: `1px solid ${isWinner ? '#11654f' : '#dce5e0'}`,
                  borderRadius: 10,
                  padding: '10px 12px',
                  background: isWinner ? '#f9fdfb' : '#ffffff',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: tok.soft,
                      color: tok.accent,
                      border: `1px solid ${tok.line}`,
                    }}
                  >
                    {tok.mark} {entry.displayName}
                  </span>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    {isWinner && (
                      <span style={{ fontSize: 10.5, fontWeight: 700, color: '#11654f' }}>★</span>
                    )}
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 600,
                        padding: '1px 7px',
                        borderRadius: 999,
                        background: stStyle.bg,
                        color: stStyle.fg,
                        border: `1px solid ${stStyle.border}`,
                      }}
                    >
                      {entry.status}
                    </span>
                  </div>
                </div>

                <div style={{ fontSize: 11.5, color: '#586d68', fontFamily: 'ui-monospace, Menlo, monospace' }}>
                  {(entry.durationMs / 1000).toFixed(1)}s · {entry.filesChanged} files · {entry.stepsTotal} steps
                  {entry.totalTokens > 0 ? ` · ${entry.totalTokens.toLocaleString()} tok` : ''}
                  {entry.costUsd !== undefined ? ` · $${entry.costUsd.toFixed(4)}` : ''}
                </div>

                {entry.error ? (
                  <div style={{ fontSize: 12, color: STATUS_TOKENS.danger.fg, background: STATUS_TOKENS.danger.bg, padding: '6px 8px', borderRadius: 6 }}>
                    {entry.error}
                  </div>
                ) : (
                  <div style={{ fontSize: 12.5, lineHeight: 1.5, color: '#172a27', whiteSpace: 'pre-wrap', flex: 1 }}>
                    {entry.summary || '—'}
                  </div>
                )}

                {entry.changedFiles.length > 0 && (
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {entry.changedFiles.map(file => (
                      <code key={file} style={{ fontSize: 11, padding: '1px 6px', borderRadius: 6, background: '#f2f6f4', color: '#334d47' }}>
                        {file}
                      </code>
                    ))}
                  </div>
                )}

                {snap && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px solid #eef3f0' }}>
                    {props.onOpenDiff && (
                      <button type="button" onClick={() => props.onOpenDiff?.(snap)} style={outlineBtnStyle}>
                        {t('viewDiff')}
                      </button>
                    )}
                    {snap.worktreePath && props.onMergeWorktree && (
                      <button type="button" onClick={() => props.onMergeWorktree?.(snap.runId)} style={outlineBtnStyle}>
                        {t('mergeWorktree')}
                      </button>
                    )}
                    {props.onAdoptRun && (
                      <button type="button" onClick={() => props.onAdoptRun?.(snap)} style={primaryBtnStyle}>
                        {t('adoptSolution')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

const sectionBoxStyle = {
  background: '#ffffff',
  border: '1px solid #e4ece8',
  borderRadius: 10,
  padding: '10px 12px',
} as const

const tabBtnStyle = {
  padding: '4px 10px',
  borderRadius: 8,
  border: '1px solid #dce5e0',
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
} as const

const outlineBtnStyle = {
  padding: '4px 10px',
  borderRadius: 8,
  border: '1px solid #dce5e0',
  background: '#ffffff',
  color: '#1b302d',
  fontSize: 12,
  cursor: 'pointer',
} as const

const primaryBtnStyle = {
  padding: '4px 12px',
  borderRadius: 8,
  border: 0,
  background: '#11654f',
  color: '#ffffff',
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
} as const
