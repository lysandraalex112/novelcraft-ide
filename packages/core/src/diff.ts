import type {
  DiffToken,
  HunkDecision,
  ProposalNote,
  ProseDiffBlock,
  ProseDiffResult,
  ReviewItem,
  SentenceHunk,
  WordDiff,
} from './types'

const wordSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })

export function segmentWords(text: string): string[] {
  if (!text) return []
  return Array.from(wordSegmenter.segment(text), (t) => t.segment)
}

function lcsMatrix<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean): Uint16Array[] {
  const n = a.length
  const m = b.length
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i]
    const nextRow = dp[i + 1]
    for (let j = m - 1; j >= 0; j--) {
      row[j] = eq(a[i], b[j]) ? nextRow[j + 1] + 1 : Math.max(nextRow[j], row[j + 1])
    }
  }
  return dp
}

function mergeDiffTokens(raw: DiffToken[]): DiffToken[] {
  const compact: DiffToken[] = []
  for (const token of raw) {
    if (!token.text) continue
    const last = compact[compact.length - 1]
    if (last && last.kind === token.kind) {
      last.text += token.text
    } else {
      compact.push({ ...token })
    }
  }

  // Merge tiny 1-char equal islands sandwiched between edits to prevent "confetti" glare
  let changed = true
  while (changed) {
    changed = false
    for (let i = 1; i < compact.length - 1; i++) {
      const cur = compact[i]
      if (
        cur.kind === 'equal' &&
        cur.text.length <= 1 &&
        !/[。！？；\n]/.test(cur.text) &&
        compact[i - 1].kind !== 'equal' &&
        compact[i + 1].kind !== 'equal'
      ) {
        const prev = compact[i - 1]
        const next = compact[i + 1]
        // A shared character between two deletions (or insertions) must
        // survive on both sides. Folding it into one side loses that text.
        if (prev.kind === next.kind) continue
        const delText = prev.kind === 'delete' ? prev.text + cur.text : cur.text + next.text
        const insText = prev.kind === 'insert' ? prev.text + cur.text : cur.text + next.text
        compact.splice(i - 1, 3, { kind: 'delete', text: delText }, { kind: 'insert', text: insText })
        changed = true
        break
      }
    }
  }
  return compact
}

export function diffWordTokens(fromText: string, toText: string): DiffToken[] {
  if (fromText === toText) return fromText ? [{ kind: 'equal', text: fromText }] : []
  if (!fromText) return [{ kind: 'insert', text: toText }]
  if (!toText) return [{ kind: 'delete', text: fromText }]

  const a = segmentWords(fromText)
  const b = segmentWords(toText)

  // Fast trim common prefix and suffix before running LCS
  let start = 0
  let end = 0
  const minLen = Math.min(a.length, b.length)
  while (start < minLen && a[start] === b[start]) start++
  while (end < minLen - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++

  const midA = a.slice(start, a.length - end)
  const midB = b.slice(start, b.length - end)

  const raw: DiffToken[] = []
  if (start > 0) raw.push({ kind: 'equal', text: a.slice(0, start).join('') })

  if (midA.length * midB.length > 40000) {
    if (midA.length) raw.push({ kind: 'delete', text: midA.join('') })
    if (midB.length) raw.push({ kind: 'insert', text: midB.join('') })
  } else {
    const dp = lcsMatrix(midA, midB, (x, y) => x === y)
    let i = 0
    let j = 0
    while (i < midA.length && j < midB.length) {
      if (midA[i] === midB[j]) {
        raw.push({ kind: 'equal', text: midA[i] })
        i++
        j++
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        raw.push({ kind: 'delete', text: midA[i] })
        i++
      } else {
        raw.push({ kind: 'insert', text: midB[j] })
        j++
      }
    }
    // Group deletions before insertions within each local edit cluster
    while (i < midA.length) raw.push({ kind: 'delete', text: midA[i++] })
    while (j < midB.length) raw.push({ kind: 'insert', text: midB[j++] })
  }

  if (end > 0) raw.push({ kind: 'equal', text: a.slice(a.length - end).join('') })
  return mergeDiffTokens(raw)
}

export function diffWords(fromText: string, toText: string): WordDiff {
  const tokens = diffWordTokens(fromText, toText)
  const a = segmentWords(fromText)
  const b = segmentWords(toText)
  let start = 0
  let end = 0
  const len = Math.min(a.length, b.length)
  while (start < len && a[start] === b[start]) start++
  while (end < len - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return {
    prefix: a.slice(0, start).join(''),
    suffix: a.slice(a.length - end).join(''),
    before: a.slice(start, a.length - end).join(''),
    after: b.slice(start, b.length - end).join(''),
    tokens,
  }
}

/**
 * Splits a Chinese or mixed academic paragraph into complete sentences while
 * protecting closing quotes/brackets, decimal numbers (1.42 eV), and scholarly abbreviations.
 */
export function splitSentences(paragraph: string): { text: string; start: number; end: number }[] {
  if (!paragraph) return []
  const out: { text: string; start: number; end: number }[] = []
  const closers = new Set(['”', '’', '」', '』', '》', '）', ')', ']', '】', '"', "'"])
  let segStart = 0
  let i = 0

  while (i < paragraph.length) {
    const ch = paragraph[i]
    let boundary = false

    if (ch === '。' || ch === '！' || ch === '？' || ch === '!' || ch === '?') {
      boundary = true
    } else if (ch === '…' && paragraph[i + 1] === '…') {
      i++
      boundary = true
    } else if (ch === '.' && paragraph[i + 1] === ' ') {
      // Protect decimals (1. 4) and scholarly abbreviations (Fig., Eq., KrV., Vol., cf., e.g.)
      const before = paragraph.slice(Math.max(0, i - 6), i)
      if (!/(?:\b(?:[A-Z][A-Za-z]{0,4}|cf|vs|pp|ch|sec|al|e\.g|i\.e)|\d)$/.test(before)) {
        boundary = true
      }
    }

    if (boundary) {
      let end = i + 1
      while (end < paragraph.length && (closers.has(paragraph[end]) || paragraph[end] === ' ')) {
        end++
      }
      out.push({ text: paragraph.slice(segStart, end), start: segStart, end })
      segStart = end
      i = end
      continue
    }
    i++
  }

  if (segStart < paragraph.length) {
    out.push({ text: paragraph.slice(segStart), start: segStart, end: paragraph.length })
  }
  return out
}

function bigrams(text: string): Map<string, number> {
  const clean = text.replace(/\s+/g, '')
  const map = new Map<string, number>()
  if (clean.length < 2) {
    if (clean) map.set(clean, 1)
    return map
  }
  for (let i = 0; i < clean.length - 1; i++) {
    const bg = clean.slice(i, i + 2)
    map.set(bg, (map.get(bg) ?? 0) + 1)
  }
  return map
}

export function similarity(a: string, b: string): number {
  if (a === b) return 1
  if (!a || !b) return 0
  const ma = bigrams(a)
  const mb = bigrams(b)
  let overlap = 0
  let totalA = 0
  let totalB = 0
  for (const [k, countA] of ma) {
    totalA += countA
    const countB = mb.get(k) ?? 0
    overlap += Math.min(countA, countB)
  }
  for (const countB of mb.values()) totalB += countB
  return totalA + totalB === 0 ? 0 : (2 * overlap) / (totalA + totalB)
}

function findReason(baseText: string, targetText: string, proposals: ProposalNote[]): string | undefined {
  for (const p of proposals) {
    if ((p.from && baseText.includes(p.from)) || (p.to && targetText.includes(p.to))) {
      return p.why
    }
  }
  return undefined
}

function sentenceSimilarity(a: string, b: string): number {
  const bi = similarity(a, b)
  const ca = a.replace(/[\s，。！？、；：“”‘’（）().,!?;:'"-]/g, '')
  const cb = b.replace(/[\s，。！？、；：“”‘’（）().,!?;:'"-]/g, '')
  if (!ca || !cb) return bi
  const counts = new Map<string, number>()
  for (const ch of ca) counts.set(ch, (counts.get(ch) ?? 0) + 1)
  let shared = 0
  for (const ch of cb) {
    const rem = counts.get(ch) ?? 0
    if (rem > 0) {
      shared++
      counts.set(ch, rem - 1)
    }
  }
  const uni = (2 * shared) / (ca.length + cb.length)
  return Math.max(bi, uni * 0.85)
}

function diffParagraphSentences(
  basePara: string,
  targetPara: string,
  baseIndex: number,
  targetIndex: number,
  proposals: ProposalNote[],
): SentenceHunk[] {
  const baseSents = splitSentences(basePara)
  const targetSents = splitSentences(targetPara)

  // Align sentences by combined bigram/unigram similarity >= 0.22 or exact equality
  const n = baseSents.length
  const m = targetSents.length
  const score: Float32Array[] = Array.from({ length: n + 1 }, () => new Float32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const sim = sentenceSimilarity(baseSents[i].text, targetSents[j].text)
      const pairScore = sim >= 0.22 ? sim + 0.5 : -1
      score[i][j] = Math.max(
        score[i + 1][j],
        score[i][j + 1],
        pairScore > 0 ? pairScore + score[i + 1][j + 1] : -1,
      )
    }
  }

  const hunks: SentenceHunk[] = []
  let i = 0
  let j = 0
  let seq = 0
  while (i < n || j < m) {
    if (i < n && j < m) {
      const sim = sentenceSimilarity(baseSents[i].text, targetSents[j].text)
      const pairScore = sim >= 0.22 ? sim + 0.5 : -1
      if (pairScore > 0 && Math.abs(score[i][j] - (pairScore + score[i + 1][j + 1])) < 1e-4) {
        const b = baseSents[i]
        const t = targetSents[j]
        const equal = b.text === t.text
        hunks.push({
          id: `p${targetIndex}-s${seq++}`,
          paragraphIndex: targetIndex,
          baseParagraphIndex: baseIndex,
          kind: equal ? 'equal' : 'replace',
          baseText: b.text,
          targetText: t.text,
          tokens: equal ? [{ kind: 'equal', text: t.text }] : diffWordTokens(b.text, t.text),
          reason: equal ? undefined : findReason(b.text, t.text, proposals),
          startInParagraph: t.start,
          endInParagraph: t.end,
        })
        i++
        j++
        continue
      }
    }
    if (i < n && (j >= m || score[i + 1][j] >= score[i][j + 1])) {
      const b = baseSents[i]
      const anchor = j < m ? targetSents[j].start : targetPara.length
      hunks.push({
        id: `p${targetIndex}-s${seq++}`,
        paragraphIndex: targetIndex,
        baseParagraphIndex: baseIndex,
        kind: 'delete',
        baseText: b.text,
        targetText: '',
        tokens: [{ kind: 'delete', text: b.text }],
        reason: findReason(b.text, '', proposals),
        startInParagraph: anchor,
        endInParagraph: anchor,
      })
      i++
    } else if (j < m) {
      const t = targetSents[j]
      hunks.push({
        id: `p${targetIndex}-s${seq++}`,
        paragraphIndex: targetIndex,
        baseParagraphIndex: baseIndex,
        kind: 'insert',
        baseText: '',
        targetText: t.text,
        tokens: [{ kind: 'insert', text: t.text }],
        reason: findReason('', t.text, proposals),
        startInParagraph: t.start,
        endInParagraph: t.end,
      })
      j++
    }
  }
  return hunks
}

/**
 * Three-stage Chinese & Scholarly Semantic Diff:
 * Stage 1: Paragraph alignment (similarity-weighted DP >= 0.35)
 * Stage 2: Quote-aware Chinese/Multilingual sentence splitting
 * Stage 3: Intl.Segmenter('zh-CN') word-level LCS + micro-island merging
 */
export function computeProseDiff(
  chapterId: string,
  baseParagraphs: string[],
  targetParagraphs: string[],
  options: { baseLabel?: string; targetLabel?: string; proposals?: ProposalNote[] } = {},
): ProseDiffResult {
  const proposals = options.proposals ?? []
  const n = baseParagraphs.length
  const m = targetParagraphs.length

  const dp: Float32Array[] = Array.from({ length: n + 1 }, () => new Float32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const sim = similarity(baseParagraphs[i], targetParagraphs[j])
      const matchGain = sim >= 0.35 ? sim + 0.6 : -1
      dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1], matchGain > 0 ? matchGain + dp[i + 1][j + 1] : -1)
    }
  }

  const blocks: ProseDiffBlock[] = []
  let i = 0
  let j = 0
  let totalHunks = 0
  let addedChars = 0
  let removedChars = 0
  let unchangedParagraphs = 0

  while (i < n || j < m) {
    if (i < n && j < m) {
      const sim = similarity(baseParagraphs[i], targetParagraphs[j])
      const matchGain = sim >= 0.35 ? sim + 0.6 : -1
      if (matchGain > 0 && Math.abs(dp[i][j] - (matchGain + dp[i + 1][j + 1])) < 1e-4) {
        const baseText = baseParagraphs[i]
        const targetText = targetParagraphs[j]
        if (baseText === targetText) {
          unchangedParagraphs++
          blocks.push({
            baseIndex: i,
            targetIndex: j,
            kind: 'equal',
            baseText,
            targetText,
            hunks: [],
          })
        } else {
          const hunks = diffParagraphSentences(baseText, targetText, i, j, proposals)
          for (const h of hunks) {
            if (h.kind !== 'equal') {
              totalHunks++
              for (const tok of h.tokens) {
                if (tok.kind === 'insert') addedChars += tok.text.length
                else if (tok.kind === 'delete') removedChars += tok.text.length
              }
            }
          }
          blocks.push({
            baseIndex: i,
            targetIndex: j,
            kind: 'modified',
            baseText,
            targetText,
            hunks,
          })
        }
        i++
        j++
        continue
      }
    }

    if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) {
      const baseText = baseParagraphs[i]
      if (baseText.trim()) {
        totalHunks++
        removedChars += baseText.length
      }
      const anchorLine = Math.min(j, Math.max(0, m - 1))
      blocks.push({
        baseIndex: i,
        targetIndex: null,
        kind: 'delete',
        baseText,
        targetText: '',
        hunks: baseText.trim()
          ? [
              {
                id: `del-b${i}`,
                paragraphIndex: anchorLine,
                baseParagraphIndex: i,
                kind: 'delete',
                baseText,
                targetText: '',
                tokens: [{ kind: 'delete', text: baseText }],
                reason: findReason(baseText, '', proposals),
                startInParagraph: 0,
                endInParagraph: 0,
              },
            ]
          : [],
      })
      i++
    } else if (j < m) {
      const targetText = targetParagraphs[j]
      if (targetText.trim()) {
        totalHunks++
        addedChars += targetText.length
      }
      blocks.push({
        baseIndex: null,
        targetIndex: j,
        kind: 'insert',
        baseText: '',
        targetText,
        hunks: targetText.trim()
          ? [
              {
                id: `ins-t${j}`,
                paragraphIndex: j,
                baseParagraphIndex: null,
                kind: 'insert',
                baseText: '',
                targetText,
                tokens: [{ kind: 'insert', text: targetText }],
                reason: findReason('', targetText, proposals),
                startInParagraph: 0,
                endInParagraph: targetText.length,
              },
            ]
          : [],
      })
      j++
    }
  }

  return {
    chapterId,
    baseLabel: options.baseLabel ?? '改前基线',
    targetLabel: options.targetLabel ?? '当前稿',
    stats: { totalHunks, addedChars, removedChars, unchangedParagraphs },
    blocks,
  }
}

export function applyHunkDecisions(
  diffResult: ProseDiffResult,
  decisions: Record<string, HunkDecision>,
  defaultStatus: 'accepted' | 'rejected' = 'accepted',
): string[] {
  const out: string[] = []
  for (const block of diffResult.blocks) {
    if (block.kind === 'equal') {
      out.push(block.targetText)
      continue
    }
    if (block.kind === 'insert') {
      const hunk = block.hunks[0]
      if (!hunk) {
        out.push(block.targetText)
        continue
      }
      const d = decisions[hunk.id] ?? { status: defaultStatus }
      if (d.status === 'accepted') out.push(block.targetText)
      else if (d.status === 'edited') out.push(d.text)
      continue
    }
    if (block.kind === 'delete') {
      const hunk = block.hunks[0]
      if (!hunk) continue
      const d = decisions[hunk.id] ?? { status: defaultStatus }
      if (d.status === 'rejected') out.push(block.baseText)
      else if (d.status === 'edited') out.push(d.text)
      continue
    }
    // modified paragraph: reconstruct from sentence hunks
    let para = ''
    for (const h of block.hunks) {
      if (h.kind === 'equal') {
        para += h.targetText
        continue
      }
      const d = decisions[h.id] ?? { status: defaultStatus }
      if (d.status === 'accepted') para += h.targetText
      else if (d.status === 'rejected') para += h.baseText
      else para += d.text
    }
    out.push(para)
  }
  return out.length > 0 ? out : ['']
}

/**
 * Converts a baseline-vs-current diff into review items compatible with in-editor
 * sentence review (`from` = current text in editor or baseline depending on mode).
 * When reviewing an external edit that ALREADY modified the document:
 * - Current editor holds `targetParagraphs` (new AI/external version)
 * - Accepting keeps `targetText`; rejecting restores `baseText`!
 */
export function reviewItemsFromBaselineDiff(
  baseParagraphs: string[],
  currentParagraphs: string[],
  proposals: ProposalNote[] = [],
): ReviewItem[] {
  const result = computeProseDiff('active', baseParagraphs, currentParagraphs, { proposals })
  return pendingReviewItems(result, {}, currentParagraphs)
}

// Keep the initial IDs for the entire round. Only the visible positions change.
export function pendingReviewItems(
  result: ProseDiffResult,
  decisions: Record<string, HunkDecision>,
  currentParagraphs: string[],
): ReviewItem[] {
  const items: ReviewItem[] = []
  let line = 0
  for (const block of result.blocks) {
    let offset = 0
    const whole = block.hunks[0]
    const choice = whole && decisions[whole.id]
    const omitted = block.kind === 'delete'
      ? !choice || choice.status === 'accepted'
      : block.kind === 'insert' && choice?.status === 'rejected'
    for (const h of block.hunks) {
      const decision = decisions[h.id]
      const start = offset
      offset += decision?.status === 'edited' ? decision.text.length
        : decision?.status === 'rejected' ? h.baseText.length : h.targetText.length
      if (h.kind === 'equal' || decision) continue
      const row = Math.min(line, Math.max(0, currentParagraphs.length - 1))
      const anchor = line > row ? currentParagraphs[row]?.length ?? 0 : start
      items.push({
        id: h.id,
        source: 'diff',
        line: row,
        start: anchor,
        end: anchor + h.targetText.length,
        from: h.baseText,
        to: h.targetText,
        why:
          h.reason ??
          (h.kind === 'delete'
            ? '原文已被删除，可在标记处恢复。'
            : h.kind === 'insert'
              ? '新增内容，可保留或移除。'
              : '外部改动（对比改前基线）'),
        tokens: h.tokens,
      })
    }
    if (!omitted) line++
  }
  return items
}
