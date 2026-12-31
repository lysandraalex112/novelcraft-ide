import { privateSpans, publicParagraphs, resemblesCredential } from './authorPrivacy'
import { extractReferenceLinks } from './codec'
import { splitSentences } from './diff'
import { analyzeResearchClaims, type ResearchAuditOptions, type ResearchFinding } from './researchAudit'
import type { Chapter, Entry } from './types'

export type ResearchEdit = {
  line: number
  start: number
  /** Exact text at the current location, including an already applied live diff. */
  current: string
  original: string
  proposed: string
}

export type RevisionFinding = ResearchFinding & { state: 'new' | 'remaining' }

/** Match each previous occurrence at most once, even when the author shifts its offset. */
export function compareFindings(previous: ResearchFinding[], next: ResearchFinding[]): RevisionFinding[] {
  const identity = (f: ResearchFinding) => JSON.stringify([f.line, f.kind, f.quote, f.reason, f.evidence])
  const old = new Map<string, number>()
  for (const f of previous) old.set(identity(f), (old.get(identity(f)) ?? 0) + 1)
  return next.map(f => {
    const id = identity(f)
    const count = old.get(id) ?? 0
    if (count) old.set(id, count - 1)
    return { ...f, state: count ? 'remaining' : 'new' }
  })
}

export function researchSnapshot(chapter: Chapter, paragraphs: string[]): Chapter {
  // Keep host-resolved references that have no in-document definition.
  const refLinks: Record<string, string> = Object.assign(Object.create(null), chapter.refLinks)
  for (const key of Object.keys(extractReferenceLinks(chapter.paragraphs))) delete refLinks[key]
  Object.assign(refLinks, extractReferenceLinks(publicParagraphs(paragraphs)))
  return { ...chapter, paragraphs, refLinks }
}

/** Compare only the edited sentences in two read-only projections of this chapter.
 * Undefined means stale, overlapping or private positions, never a clean verdict. */
export function reviewResearchEdits(
  chapter: Chapter,
  edits: readonly ResearchEdit[],
  entries: readonly Entry[],
  options: ResearchAuditOptions = {},
): RevisionFinding[] | undefined {
  if (!edits.length) return []
  const byLine = new Map<number, ResearchEdit[]>()
  const hidden = privateSpans(chapter.paragraphs)
  for (const edit of edits) {
    const { line, start, original, current, proposed } = edit
    const text = chapter.paragraphs[line]
    if (!Number.isInteger(line) || !Number.isInteger(start) || text === undefined || start < 0 || start > text.length ||
        text.slice(start, start + current.length) !== current ||
        hidden.get(line)?.some(s => start < s.end && start + current.length >= s.start) ||
        [original, current, proposed].some(s => s.includes('<!--') || s.includes('-->') || resemblesCredential(s))) return
    const list = byLine.get(line) ?? []
    list.push(edit)
    byLine.set(line, list)
  }
  const before = [...chapter.paragraphs]
  const after = [...chapter.paragraphs]
  const touched = new Map<number, Array<{ start: number; end: number }>>()
  for (const [line, changes] of byLine) {
    const current = chapter.paragraphs[line]
    let cursor = 0
    let original = ''
    let proposed = ''
    const spans: { start: number; end: number }[] = []
    for (const edit of changes.sort((a, b) => a.start - b.start)) {
      if (edit.start < cursor) return
      const prefix = current.slice(cursor, edit.start)
      original += prefix + edit.original
      proposed += prefix
      spans.push({ start: proposed.length, end: proposed.length + edit.proposed.length })
      proposed += edit.proposed
      cursor = edit.start + edit.current.length
    }
    before[line] = original + current.slice(cursor)
    after[line] = proposed + current.slice(cursor)
    touched.set(line, splitSentences(after[line]).filter(sentence =>
      spans.some(s => s.start < sentence.end && (s.end > sentence.start || s.start === sentence.start))))
  }
  const scope = { ...options, targetLines: new Set(byLine.keys()) }
  const old = analyzeResearchClaims(researchSnapshot(chapter, before), entries, scope)
  const current = analyzeResearchClaims(researchSnapshot(chapter, after), entries, scope)
  return compareFindings(old, current).filter(f => f.state === 'new' ||
    touched.get(f.line)?.some(s => s.start < f.end && f.start < s.end))
}
