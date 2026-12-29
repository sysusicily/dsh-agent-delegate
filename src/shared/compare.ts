/**
 * Pure, isomorphic multi-agent result comparison & consensus synthesis engine.
 * Shared safely between Host (`src/host/`) and Shell (`src/shell/`).
 */
import type { DelegationRunSnapshot, LocalAgentId, RunStatus } from './protocol.js'

export interface AgentRef {
  runId: string
  agent: LocalAgentId
  displayName: string
}

export interface AgentComparisonEntry {
  runId: string
  agent: LocalAgentId
  displayName: string
  status: RunStatus
  model?: string
  durationMs: number
  filesChanged: number
  totalTokens: number
  costUsd?: number
  stepsTotal: number
  stepsFailed: number
  summary: string
  keyPoints: string[]
  changedFiles: string[]
  error?: string
  worktreePath?: string
  worktreeBranch?: string
  startedAt: string
}

export interface FileOverlapAgentEdit extends AgentRef {
  additions: number
  deletions: number
  patch: string
}

export interface FileOverlapEntry {
  path: string
  agents: FileOverlapAgentEdit[]
  /** True when >=2 agents modified the same file with differing patches. */
  conflict: boolean
  /** True when >=2 agents modified the same file with identical normalized patches. */
  identical: boolean
}

export interface ConsensusTheme {
  text: string
  supportingAgents: AgentRef[]
  agreementRatio: number
}

export interface DivergenceItem extends AgentRef {
  uniquePoints: string[]
  uniqueFiles: string[]
}

export interface ComparableRunGroup {
  groupId: string
  prompt: string
  sessionId?: string
  runs: DelegationRunSnapshot[]
}

export interface MultiAgentComparisonReport {
  comparedAt: string
  prompt?: string
  runs: AgentComparisonEntry[]
  /** 0–100 heuristic consensus score combining completion, shared points, and file alignment. */
  consensusScore: number
  statusBreakdown: {
    completed: number
    failed: number
    active: number
    aborted: number
  }
  sharedConclusions: ConsensusTheme[]
  divergences: DivergenceItem[]
  fileOverlaps: FileOverlapEntry[]
  recommendedRunId?: string
  recommendedReason?: string
  synthesizedMarkdown: string
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'been', 'will', 'into', 'your',
  'were', 'their', 'about', 'there', 'which', 'when', 'where', 'would', 'could', 'should',
  'also', 'only', 'using', 'used', 'after', 'before', 'then', 'than', 'some', 'more', 'most',
  'very', 'just', 'like', 'make', 'made', 'done', 'all', 'any', 'are', 'was', 'has', 'had',
  'not', 'but', 'can', 'our', 'out', 'per', 'via', 'its', 'you',
  '可以', '已经', '进行', '以及', '通过', '使用', '需要', '建议', '我们', '这个', '一个', '如果', '但是', '并且', '支持', '完成',
])

/**
 * Extract concise bullet points / key sentences from an agent's markdown summary.
 */
export function extractKeyPoints(summary: string, maxPoints = 8): string[] {
  const cleaned = summary.trim()
  if (!cleaned) return []

  const lines = cleaned.split(/\r?\n/)
  const points: string[] = []
  const seen = new Set<string>()

  const pushPoint = (raw: string) => {
    const normalized = raw
      .replace(/^[-*+•]\s+/, '')
      .replace(/^\d+[.)]\s+/, '')
      .replace(/^#{1,6}\s+/, '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
    if (normalized.length < 6) return
    const key = normalized.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    points.push(normalized.length > 220 ? `${normalized.slice(0, 217)}…` : normalized)
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (/^```/.test(trimmed)) continue
    if (/^[-*+•]\s+/.test(trimmed) || /^\d+[.)]\s+/.test(trimmed)) {
      pushPoint(trimmed)
    }
  }

  if (points.length === 0) {
    const sentences = cleaned
      .replace(/```[\s\S]*?```/g, ' ')
      .split(/(?<=[.!?。！？])\s+|\n+/)
    for (const s of sentences) {
      pushPoint(s)
      if (points.length >= maxPoints) break
    }
  }

  return points.slice(0, maxPoints)
}

function tokenizePoint(text: string): Set<string> {
  const tokens = new Set<string>()
  const lower = text.toLowerCase()

  // ASCII words / identifiers / file paths
  for (const m of lower.matchAll(/[a-z0-9_./-]{3,}/g)) {
    const tok = m[0]
    if (!STOPWORDS.has(tok)) tokens.add(tok)
  }

  // CJK 2-grams for Chinese semantic overlap without external NLP libs
  for (const m of lower.matchAll(/[\p{Script=Han}]{2,}/gu)) {
    const seg = m[0]
    if (seg.length <= 3) {
      if (!STOPWORDS.has(seg)) tokens.add(seg)
    } else {
      for (let i = 0; i < seg.length - 1; i++) {
        const bi = seg.slice(i, i + 2)
        if (!STOPWORDS.has(bi)) tokens.add(bi)
      }
    }
  }

  return tokens
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let inter = 0
  for (const tok of a) {
    if (b.has(tok)) inter++
  }
  const union = a.size + b.size - inter
  return union === 0 ? 0 : inter / union
}

function normalizePatch(patch: string): string {
  return patch
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter(line => !line.startsWith('index ') && !line.startsWith('@@ '))
    .join('\n')
    .trim()
}

function scoreEntryForRecommendation(entry: AgentComparisonEntry): { score: number; reason: string } {
  let score = 0
  const reasons: string[] = []

  if (entry.status === 'completed') {
    score += 50
    reasons.push('completed cleanly')
  } else if (entry.status === 'running' || entry.status === 'awaiting_approval') {
    score += 15
  }

  if (entry.summary.trim().length >= 30) {
    score += 20
    reasons.push('structured summary')
  } else if (entry.summary.trim().length > 0) {
    score += 10
  }

  if (entry.stepsFailed === 0 && entry.stepsTotal > 0) {
    score += 15
    reasons.push('zero failed steps')
  } else if (entry.stepsFailed > 0) {
    score -= Math.min(20, entry.stepsFailed * 8)
  }

  if (entry.filesChanged > 0) {
    score += 10
    reasons.push(`${entry.filesChanged} file(s) updated`)
  }

  // Gentle latency tie-breaker (up to +5)
  if (entry.durationMs > 0) {
    score += Math.max(0, 5 - Math.floor(entry.durationMs / 15000))
  }

  return {
    score,
    reason: reasons.length > 0 ? reasons.join(', ') : `status: ${entry.status}`,
  }
}

/**
 * Group runs that are naturally comparable (same session + normalized prompt with >=2 runs).
 */
export function groupComparableRuns(runs: readonly DelegationRunSnapshot[]): ComparableRunGroup[] {
  const buckets = new Map<string, DelegationRunSnapshot[]>()
  for (const run of runs) {
    const normPrompt = run.prompt.trim().replace(/\s+/g, ' ').toLowerCase()
    const key = `${run.sessionId ?? 'global'}::${normPrompt}`
    const list = buckets.get(key)
    if (list) list.push(run)
    else buckets.set(key, [run])
  }

  const groups: ComparableRunGroup[] = []
  let idx = 1
  for (const [, bucket] of buckets) {
    if (bucket.length < 2) continue
    const sorted = [...bucket].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    groups.push({
      groupId: `group_${idx++}`,
      prompt: sorted[0].prompt,
      sessionId: sorted[0].sessionId,
      runs: sorted,
    })
  }
  return groups
}

/**
 * Build a deterministic multi-agent comparison & consensus synthesis report from 1+ run snapshots.
 */
export function buildMultiAgentComparison(runs: readonly DelegationRunSnapshot[]): MultiAgentComparisonReport {
  const entries: AgentComparisonEntry[] = runs.map(run => {
    const totalTokens = (run.metrics.inputTokens ?? 0) + (run.metrics.outputTokens ?? 0)
    const stepsFailed = run.steps.filter(s => s.status === 'failed' || s.status === 'denied').length
    const changedFiles = Array.from(new Set(run.diffs.map(d => d.path)))
    return {
      runId: run.runId,
      agent: run.agent,
      displayName: run.displayName,
      status: run.status,
      model: run.model,
      durationMs: run.metrics.durationMs,
      filesChanged: run.metrics.filesChanged || changedFiles.length,
      totalTokens,
      costUsd: run.metrics.costUsd,
      stepsTotal: run.steps.length,
      stepsFailed,
      summary: run.summary,
      keyPoints: extractKeyPoints(run.summary),
      changedFiles,
      error: run.error,
      worktreePath: run.worktreePath,
      worktreeBranch: run.worktreeBranch,
      startedAt: run.startedAt,
    }
  })

  const statusBreakdown = {
    completed: 0,
    failed: 0,
    active: 0,
    aborted: 0,
  }
  for (const e of entries) {
    if (e.status === 'completed') statusBreakdown.completed++
    else if (e.status === 'failed' || e.status === 'timeout') statusBreakdown.failed++
    else if (e.status === 'aborted') statusBreakdown.aborted++
    else statusBreakdown.active++
  }

  // 1. File overlap & conflict analysis
  const fileMap = new Map<string, FileOverlapAgentEdit[]>()
  for (const run of runs) {
    for (const diff of run.diffs) {
      const list = fileMap.get(diff.path) ?? []
      list.push({
        runId: run.runId,
        agent: run.agent,
        displayName: run.displayName,
        additions: diff.additions,
        deletions: diff.deletions,
        patch: diff.patch,
      })
      fileMap.set(diff.path, list)
    }
  }

  const fileOverlaps: FileOverlapEntry[] = []
  for (const [path, agentEdits] of fileMap.entries()) {
    if (agentEdits.length < 2) continue
    const normalizedPatches = new Set(agentEdits.map(e => normalizePatch(e.patch)))
    const identical = normalizedPatches.size === 1 && agentEdits.every(e => normalizePatch(e.patch).length > 0)
    fileOverlaps.push({
      path,
      agents: agentEdits,
      conflict: !identical,
      identical,
    })
  }
  fileOverlaps.sort((a, b) => Number(b.conflict) - Number(a.conflict) || b.agents.length - a.agents.length || a.path.localeCompare(b.path))

  // 2. Consensus theme clustering across key points
  interface PointCluster {
    representative: string
    tokens: Set<string>
    agents: Map<string, AgentRef>
    memberIndices: Set<string>
  }

  const clusters: PointCluster[] = []
  const SIMILARITY_THRESHOLD = 0.34

  for (const entry of entries) {
    const ref: AgentRef = { runId: entry.runId, agent: entry.agent, displayName: entry.displayName }
    entry.keyPoints.forEach((pt, idx) => {
      const tokens = tokenizePoint(pt)
      const pointId = `${entry.runId}:${idx}`
      let bestCluster: PointCluster | undefined
      let bestSim = 0

      for (const c of clusters) {
        // Avoid merging two points from the same run unless already distinct agents match
        if (c.agents.has(entry.runId)) continue
        const sim = jaccardSimilarity(tokens, c.tokens)
        if (sim >= SIMILARITY_THRESHOLD && sim > bestSim) {
          bestSim = sim
          bestCluster = c
        }
      }

      if (bestCluster) {
        bestCluster.agents.set(entry.runId, ref)
        bestCluster.memberIndices.add(pointId)
        for (const t of tokens) bestCluster.tokens.add(t)
      } else {
        const map = new Map<string, AgentRef>()
        map.set(entry.runId, ref)
        clusters.push({
          representative: pt,
          tokens,
          agents: map,
          memberIndices: new Set([pointId]),
        })
      }
    })
  }

  const totalCompared = Math.max(1, entries.length)
  const sharedClusters = clusters
    .filter(c => c.agents.size >= 2)
    .sort((a, b) => b.agents.size - a.agents.size)

  const sharedPointIds = new Set<string>()
  for (const c of sharedClusters) {
    for (const pid of c.memberIndices) sharedPointIds.add(pid)
  }

  const sharedConclusions: ConsensusTheme[] = sharedClusters.map(c => ({
    text: c.representative,
    supportingAgents: [...c.agents.values()],
    agreementRatio: Number((c.agents.size / totalCompared).toFixed(2)),
  }))

  // 3. Per-agent divergences (unique points & unique files)
  const sharedFileSet = new Set(fileOverlaps.map(f => f.path))
  const divergences: DivergenceItem[] = entries.map(entry => {
    const uniquePoints = entry.keyPoints.filter((_, idx) => !sharedPointIds.has(`${entry.runId}:${idx}`))
    const uniqueFiles = entry.changedFiles.filter(f => !sharedFileSet.has(f))
    return {
      runId: entry.runId,
      agent: entry.agent,
      displayName: entry.displayName,
      uniquePoints,
      uniqueFiles,
    }
  })

  // 4. Consensus score (0–100)
  let consensusScore = 0
  if (entries.length === 1) {
    consensusScore = entries[0].status === 'completed' ? 100 : 0
  } else if (entries.length >= 2) {
    const completionRatio = statusBreakdown.completed / entries.length
    const totalPoints = entries.reduce((sum, e) => sum + e.keyPoints.length, 0)
    const matchedPoints = sharedPointIds.size
    const textAgreement = totalPoints > 0 ? matchedPoints / totalPoints : completionRatio

    const totalUniqueFiles = fileMap.size
    let fileAlignment = 1
    if (totalUniqueFiles > 0) {
      const alignedFiles = fileOverlaps.filter(f => f.identical).length
      const conflictFiles = fileOverlaps.filter(f => f.conflict).length
      fileAlignment = Math.max(0, Math.min(1, (alignedFiles + (totalUniqueFiles - fileOverlaps.length) * 0.5) / totalUniqueFiles - conflictFiles * 0.15))
    }

    consensusScore = Math.round(
      Math.max(0, Math.min(100, (completionRatio * 0.35 + textAgreement * 0.45 + fileAlignment * 0.2) * 100)),
    )
  }

  // 5. Recommended run
  let recommendedRunId: string | undefined
  let recommendedReason: string | undefined
  let bestScore = -Infinity
  for (const entry of entries) {
    const scored = scoreEntryForRecommendation(entry)
    if (scored.score > bestScore) {
      bestScore = scored.score
      recommendedRunId = entry.runId
      recommendedReason = scored.reason
    }
  }

  const prompt = runs[0]?.prompt

  // 6. Synthesized Markdown report
  const mdLines: string[] = [
    `## Multi-Agent Comparison & Consensus Synthesis`,
    `- **Agents compared**: ${entries.map(e => `${e.displayName} (${e.status})`).join(' · ') || 'None'}`,
    `- **Consensus score**: ${consensusScore}%`,
  ]
  if (prompt) {
    mdLines.push(`- **Task**: ${prompt}`)
  }
  if (recommendedRunId) {
    const winner = entries.find(e => e.runId === recommendedRunId)
    if (winner) {
      mdLines.push(`- **Recommended**: ${winner.displayName} (\`${winner.runId}\` — ${recommendedReason})`)
    }
  }

  if (sharedConclusions.length > 0) {
    mdLines.push('', '### Shared Agreements')
    for (const item of sharedConclusions) {
      const names = item.supportingAgents.map(a => a.displayName).join(', ')
      mdLines.push(`- ${item.text} _(${names})_`)
    }
  }

  const nonEmptyDivergences = divergences.filter(d => d.uniquePoints.length > 0 || d.uniqueFiles.length > 0)
  if (nonEmptyDivergences.length > 0) {
    mdLines.push('', '### Unique Insights & Divergences')
    for (const div of nonEmptyDivergences) {
      mdLines.push(`#### ${div.displayName}`)
      for (const pt of div.uniquePoints) {
        mdLines.push(`- ${pt}`)
      }
      if (div.uniqueFiles.length > 0) {
        mdLines.push(`- Unique files: ${div.uniqueFiles.map(f => `\`${f}\``).join(', ')}`)
      }
    }
  }

  if (fileOverlaps.length > 0) {
    mdLines.push('', '### Overlapping File Edits')
    for (const ov of fileOverlaps) {
      const tag = ov.conflict ? 'CONFLICT' : 'IDENTICAL'
      const detail = ov.agents.map(a => `${a.displayName} (+${a.additions}/-${a.deletions})`).join(', ')
      mdLines.push(`- \`${ov.path}\` [${tag}]: ${detail}`)
    }
  }

  return {
    comparedAt: new Date().toISOString(),
    prompt,
    runs: entries,
    consensusScore,
    statusBreakdown,
    sharedConclusions,
    divergences,
    fileOverlaps,
    recommendedRunId,
    recommendedReason,
    synthesizedMarkdown: mdLines.join('\n'),
  }
}
