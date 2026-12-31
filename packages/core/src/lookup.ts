import { similarity } from './diff'
import { createEntryMatcher, type EntryMatcher } from './matcher'
import type { ChapterWorkspaceSnapshot, CitationHit, Entry } from './types'

export type CaretEntityMatch = {
  entryIndex: number
  candidateIndices?: number[]
  variantId?: string
  locator?: string
  hit?: CitationHit
}

function hitToMatch(hit: CitationHit): CaretEntityMatch {
  return {
    entryIndex: hit.index,
    candidateIndices: hit.candidateIndices,
    variantId: hit.variantId,
    locator: hit.locator,
    hit,
  }
}

/**
 * Resolves the entity/citation directly targeted by the author's selection or caret.
 * Never falls back to an unrelated earlier entity in the chapter.
 */
export function resolveCaretEntity(
  paragraphs: string[],
  refLinks: Record<string, string> | undefined,
  entries: Entry[],
  selection: { line: number; fromOffset: number; toOffset: number; selectedText?: string },
  matcher?: EntryMatcher,
): CaretEntityMatch | null {
  if (entries.length === 0) return null
  const activeMatcher = matcher ?? createEntryMatcher(entries)
  const para = paragraphs[selection.line] ?? ''
  const hits = activeMatcher.scanLine(para, refLinks).filter((h) => h.index >= 0 && !h.broken)

  const from = Math.max(0, Math.min(selection.fromOffset, para.length))
  const to = Math.max(from, Math.min(selection.toOffset, para.length))

  // 1. Explicit non-empty selection takes top priority
  if (to > from || (selection.selectedText && selection.selectedText.trim())) {
    const selected = (selection.selectedText ?? para.slice(from, to)).trim()
    if (to > from) {
      let bestHit: CitationHit | undefined
      let bestOverlap = 0
      for (const h of hits) {
        const hEnd = h.start + h.length
        const overlap = Math.min(to, hEnd) - Math.max(from, h.start)
        if (overlap > bestOverlap) {
          bestOverlap = overlap
          bestHit = h
        }
      }
      if (bestHit) {
        return hitToMatch(bestHit)
      }
    }
    if (selected) {
      const directAll = activeMatcher.resolveAllKeys(selected)
      if (directAll.length > 0) {
        return {
          entryIndex: directAll[0],
          candidateIndices: directAll.length > 1 ? directAll : undefined,
        }
      }
      const selHit = activeMatcher.scanLine(selected, refLinks).find((h) => h.index >= 0 && !h.broken)
      if (selHit) {
        return hitToMatch(selHit)
      }
    }
    return null
  }

  // 2. Collapsed caret: strictly inside > right at start > right at end
  const inside = hits.find((h) => h.start < from && from < h.start + h.length)
  if (inside) return hitToMatch(inside)
  const atStart = hits.find((h) => h.start === from)
  if (atStart) return hitToMatch(atStart)
  const atEnd = hits.find((h) => h.start + h.length === from)
  if (atEnd) return hitToMatch(atEnd)
  return null
}

/**
 * Generates a short fingerprint of a paragraph so session restore can track
 * shifted paragraphs after external insertions/deletions.
 */
export function paragraphFingerprint(text: string): string {
  return text.trim().slice(0, 64)
}

/**
 * Restores caret line & offset from a saved workspace snapshot, gracefully
 * falling back to moved paragraphs or the nearest valid paragraph if changed/deleted.
 */
export function resolveRestoredCaret(
  paragraphs: string[],
  saved: Pick<ChapterWorkspaceSnapshot, 'line' | 'offset' | 'paragraphFingerprint'>,
): { line: number; offset: number; relocated: boolean } {
  if (paragraphs.length === 0) return { line: 0, offset: 0, relocated: false }

  const clampedLine = Math.max(0, Math.min(saved.line, paragraphs.length - 1))
  const fp = saved.paragraphFingerprint?.trim()

  if (fp) {
    const currentText = paragraphs[clampedLine] ?? ''
    const currentFp = paragraphFingerprint(currentText)
    if (
      saved.line < paragraphs.length &&
      (currentFp === fp || currentText.includes(fp) || similarity(currentFp, fp) >= 0.45)
    ) {
      return {
        line: clampedLine,
        offset: Math.max(0, Math.min(saved.offset, currentText.length)),
        relocated: false,
      }
    }

    // Search for the moved paragraph, preferring minimal distance from saved.line
    let bestLine = -1
    let bestScore = 0
    let bestDist = Infinity
    for (let i = 0; i < paragraphs.length; i++) {
      const pFp = paragraphFingerprint(paragraphs[i])
      if (!pFp) continue
      const score = pFp === fp || paragraphs[i].includes(fp) ? 1 : similarity(pFp, fp)
      const dist = Math.abs(i - saved.line)
      if (score >= 0.55 && (score > bestScore + 0.05 || (Math.abs(score - bestScore) <= 0.05 && dist < bestDist))) {
        bestScore = score
        bestDist = dist
        bestLine = i
      }
    }
    if (bestLine >= 0) {
      return {
        line: bestLine,
        offset: Math.max(0, Math.min(saved.offset, paragraphs[bestLine].length)),
        relocated: bestLine !== saved.line,
      }
    }
  }

  return {
    line: clampedLine,
    offset: Math.max(0, Math.min(saved.offset, paragraphs[clampedLine].length)),
    relocated: clampedLine !== saved.line,
  }
}
