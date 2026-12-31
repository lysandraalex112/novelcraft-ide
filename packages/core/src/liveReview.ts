import { patch } from './codec'
import { computeProseDiff } from './diff'
import type {
  HunkDecision,
  LiveReviewHunk,
  LiveReviewSession,
  ProposalNote,
} from './types'

export function createLiveReviewSession(
  chapterId: string,
  baselineLabel: string,
  baseParagraphs: string[],
  currentParagraphs: string[],
  proposals: ProposalNote[] = [],
): LiveReviewSession {
  const diff = computeProseDiff(chapterId, baseParagraphs, currentParagraphs, {
    baseLabel: baselineLabel,
    proposals,
  })
  const hunks: LiveReviewHunk[] = []
  let line = 0

  for (const block of diff.blocks) {
    if (block.kind === 'equal') {
      line++
      continue
    }
    if (block.kind === 'insert') {
      const h = block.hunks[0]
      if (h) {
        hunks.push({
          id: h.id,
          kind: 'insert-block',
          line,
          start: 0,
          end: h.targetText.length,
          baseText: '',
          targetText: h.targetText,
          why: h.reason ?? '新增段落，可保留或移除。',
          tokens: h.tokens,
          status: 'pending',
        })
      }
      line++
      continue
    }
    if (block.kind === 'delete') {
      const h = block.hunks[0]
      if (h) {
        const row = Math.min(line, Math.max(0, currentParagraphs.length - 1))
        const anchor = line > row ? currentParagraphs[row]?.length ?? 0 : 0
        hunks.push({
          id: h.id,
          kind: 'delete-block',
          line: row,
          start: anchor,
          end: anchor,
          baseText: h.baseText,
          targetText: '',
          why: h.reason ?? '原段落已被删除，可在标记处恢复。',
          tokens: h.tokens,
          status: 'pending',
        })
      }
      continue
    }
    // modified paragraph
    for (const h of block.hunks) {
      if (h.kind === 'equal') continue
      hunks.push({
        id: h.id,
        kind: h.kind,
        line,
        start: h.startInParagraph,
        end: h.endInParagraph,
        baseText: h.baseText,
        targetText: h.targetText,
        why:
          h.reason ??
          (h.kind === 'delete'
            ? '原文已被删除，可在标记处恢复。'
            : h.kind === 'insert'
              ? '新增内容，可保留或移除。'
              : '外部改动（对比改前基线）'),
        tokens: h.tokens,
        status: 'pending',
      })
    }
    line++
  }

  return {
    chapterId,
    baselineLabel,
    lines: [...currentParagraphs],
    hunks,
    manualEditCount: 0,
  }
}

export function pendingLiveHunks(session: LiveReviewSession): LiveReviewHunk[] {
  return session.hunks.filter((h) => h.status === 'pending')
}

function sameLines(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((s, i) => s === b[i])
}

/**
 * Reconciles a live review session after the author manually edits text in the editor:
 * - Edits outside a pending hunk remap its line/offset accurately.
 * - Edits overlapping a pending hunk smoothly retire that hunk as `manual` («已人工接管»).
 * - Untouched hunks remain pending at their exact new positions; manual edits are never clobbered.
 */
export function reconcileLiveReview(
  session: LiveReviewSession,
  nextLines: string[],
): { session: LiveReviewSession; newlyTakenOver: number } {
  const prevLines = session.lines
  if (sameLines(prevLines, nextLines)) {
    return { session, newlyTakenOver: 0 }
  }

  let newlyTakenOver = 0
  let nextHunks: LiveReviewHunk[]

  if (prevLines.length === nextLines.length) {
    const deltas = new Map<number, { start: number; end: number; shift: number }>()
    for (let i = 0; i < prevLines.length; i++) {
      if (prevLines[i] !== nextLines[i]) {
        const d = patch(prevLines[i], nextLines[i])
        if (d) {
          deltas.set(i, {
            start: d.start,
            end: d.end,
            shift: d.text.length - (d.end - d.start),
          })
        }
      }
    }

    const takenOverInsertLines = new Set<number>()
    for (const h of session.hunks) {
      if (h.status === 'pending' && h.kind === 'insert-block' && deltas.has(h.line)) {
        takenOverInsertLines.add(h.line)
      }
    }

    nextHunks = session.hunks.map((h) => {
      if (h.status !== 'pending') return h
      const delta = deltas.get(h.line)
      if (!delta) return h

      if (h.kind === 'insert-block') {
        newlyTakenOver++
        return { ...h, status: 'manual' }
      }

      if (h.kind === 'delete-block' && takenOverInsertLines.has(h.line)) {
        // Paired delete+insert block on the same paragraph: author rewrote the paragraph manually
        newlyTakenOver++
        return { ...h, status: 'manual' }
      }

      if (h.kind === 'delete' || h.kind === 'delete-block') {
        if (delta.end < h.start) {
          return { ...h, start: h.start + delta.shift, end: h.end + delta.shift }
        }
        if (delta.start > h.end) {
          return h
        }
        // Edit right at the deletion anchor: author manually rewrote/filled that spot
        newlyTakenOver++
        return { ...h, status: 'manual' }
      }

      // replace / insert inside paragraph
      if (delta.end <= h.start) {
        const nextStart = h.start + delta.shift
        const nextEnd = h.end + delta.shift
        if (nextLines[h.line]?.slice(nextStart, nextEnd) === h.targetText) {
          return { ...h, start: nextStart, end: nextEnd }
        }
      } else if (delta.start >= h.end) {
        if (nextLines[h.line]?.slice(h.start, h.end) === h.targetText) {
          return h
        }
      }

      newlyTakenOver++
      return { ...h, status: 'manual' }
    })
  } else {
    // Paragraph count changed (Enter split, Backspace merge, block insert/delete)
    const minLen = Math.min(prevLines.length, nextLines.length)
    let prefix = 0
    while (prefix < minLen && prevLines[prefix] === nextLines[prefix]) prefix++
    let suffix = 0
    while (
      suffix < minLen - prefix &&
      prevLines[prevLines.length - 1 - suffix] === nextLines[nextLines.length - 1 - suffix]
    ) {
      suffix++
    }
    const lineDelta = nextLines.length - prevLines.length
    const prevMidEnd = prevLines.length - suffix
    const nextMidEnd = nextLines.length - suffix

    nextHunks = session.hunks.map((h) => {
      if (h.status !== 'pending') return h
      if (h.line < prefix) return h
      if (h.line >= prevMidEnd) {
        const mappedLine = h.line + lineDelta
        if (
          h.kind === 'delete' ||
          h.kind === 'delete-block' ||
          nextLines[mappedLine]?.slice(h.start, h.end) === h.targetText
        ) {
          return { ...h, line: mappedLine }
        }
        newlyTakenOver++
        return { ...h, status: 'manual' }
      }

      // Inside modified middle slice: try exact unambiguous relocation when paragraph was split outside hunk
      if (h.targetText && h.kind !== 'delete' && h.kind !== 'delete-block') {
        let foundLine = -1
        let foundStart = -1
        let matchCount = 0
        for (let ln = prefix; ln < nextMidEnd; ln++) {
          const text = nextLines[ln]
          if (h.kind === 'insert-block') {
            if (text === h.targetText) {
              foundLine = ln
              foundStart = 0
              matchCount++
            }
          } else {
            let pos = text.indexOf(h.targetText)
            while (pos >= 0) {
              foundLine = ln
              foundStart = pos
              matchCount++
              pos = text.indexOf(h.targetText, pos + 1)
            }
          }
        }
        if (matchCount === 1 && foundLine >= 0) {
          return {
            ...h,
            line: foundLine,
            start: foundStart,
            end: foundStart + h.targetText.length,
          }
        }
      }

      newlyTakenOver++
      return { ...h, status: 'manual' }
    })
  }

  return {
    session: {
      ...session,
      lines: [...nextLines],
      hunks: nextHunks,
      manualEditCount: session.manualEditCount + 1,
    },
    newlyTakenOver,
  }
}

/**
 * Applies a single hunk decision surgically onto `session.lines`, preserving
 * every manual edit made elsewhere in the chapter (and even elsewhere in the same paragraph).
 */
export function applyLiveReviewDecision(
  session: LiveReviewSession,
  hunkId: string,
  decision: HunkDecision,
): { session: LiveReviewSession; lines: string[]; changed: boolean } {
  const idx = session.hunks.findIndex((h) => h.id === hunkId && h.status === 'pending')
  if (idx < 0) {
    return { session, lines: session.lines, changed: false }
  }
  const target = session.hunks[idx]

  // Accepting keeps the current targetText in place without touching any other edits
  if (decision.status === 'accepted') {
    const nextHunks = session.hunks.map((h, i) => (i === idx ? { ...h, status: 'accepted' as const } : h))
    return {
      session: { ...session, hunks: nextHunks },
      lines: session.lines,
      changed: false,
    }
  }

  const replacement = decision.status === 'rejected' ? target.baseText : decision.text
  const nextStatus = decision.status === 'rejected' ? ('rejected' as const) : ('edited' as const)
  const nextLines = [...session.lines]

  if (target.kind === 'insert-block') {
    if (nextLines[target.line] !== target.targetText) {
      const retired = session.hunks.map((h, i) => (i === idx ? { ...h, status: 'manual' as const } : h))
      return { session: { ...session, hunks: retired }, lines: session.lines, changed: false }
    }
    if (decision.status === 'rejected' || replacement === '') {
      if (nextLines.length > 1) {
        nextLines.splice(target.line, 1)
        const nextHunks = session.hunks.map((h, i) => {
          if (i === idx) return { ...h, status: nextStatus }
          if (h.status === 'pending' && h.line > target.line) return { ...h, line: h.line - 1 }
          return h
        })
        return { session: { ...session, lines: nextLines, hunks: nextHunks }, lines: nextLines, changed: true }
      }
      nextLines[0] = ''
      const nextHunks = session.hunks.map((h, i) => (i === idx ? { ...h, status: nextStatus } : h))
      return { session: { ...session, lines: nextLines, hunks: nextHunks }, lines: nextLines, changed: true }
    }
    nextLines[target.line] = replacement
    const nextHunks = session.hunks.map((h, i) => (i === idx ? { ...h, status: nextStatus } : h))
    return { session: { ...session, lines: nextLines, hunks: nextHunks }, lines: nextLines, changed: true }
  }

  if (target.kind === 'delete-block') {
    if (!replacement) {
      const nextHunks = session.hunks.map((h, i) => (i === idx ? { ...h, status: nextStatus } : h))
      return { session: { ...session, hunks: nextHunks }, lines: session.lines, changed: false }
    }
    const anchorRow = Math.max(0, Math.min(target.line, Math.max(0, nextLines.length - 1)))
    const insertAt = target.start > 0 ? anchorRow + 1 : anchorRow
    nextLines.splice(insertAt, 0, replacement)
    const nextHunks = session.hunks.map((h, i) => {
      if (i === idx) return { ...h, status: nextStatus }
      if (h.status === 'pending' && h.line >= insertAt) return { ...h, line: h.line + 1 }
      return h
    })
    return { session: { ...session, lines: nextLines, hunks: nextHunks }, lines: nextLines, changed: true }
  }

  // Intra-paragraph replace / insert / delete
  const para = nextLines[target.line]
  if (para === undefined || para.slice(target.start, target.end) !== target.targetText) {
    const retired = session.hunks.map((h, i) => (i === idx ? { ...h, status: 'manual' as const } : h))
    return { session: { ...session, hunks: retired }, lines: session.lines, changed: false }
  }

  const nextPara = para.slice(0, target.start) + replacement + para.slice(target.end)
  const delta = replacement.length - (target.end - target.start)
  nextLines[target.line] = nextPara

  const nextHunks = session.hunks.map((h, i) => {
    if (i === idx) return { ...h, status: nextStatus }
    if (h.status === 'pending' && h.line === target.line && h.start >= target.end) {
      return { ...h, start: h.start + delta, end: h.end + delta }
    }
    return h
  })

  return {
    session: { ...session, lines: nextLines, hunks: nextHunks },
    lines: nextLines,
    changed: nextPara !== para,
  }
}

/**
 * Rejects all remaining pending hunks surgically while keeping every manual edit,
 * already-accepted hunk, and custom-edited hunk intact.
 */
export function rejectRemainingPendingHunks(
  session: LiveReviewSession,
): { session: LiveReviewSession; lines: string[]; revertedCount: number } {
  let cur = session
  let revertedCount = 0
  // Process in reverse order so earlier offsets stay even simpler
  const pendingIds = pendingLiveHunks(cur)
    .map((h) => h.id)
    .reverse()
  for (const id of pendingIds) {
    const res = applyLiveReviewDecision(cur, id, { status: 'rejected' })
    cur = res.session
    if (res.changed) revertedCount++
  }
  return { session: cur, lines: cur.lines, revertedCount }
}
