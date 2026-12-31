import { chapterFromText, withParagraphs } from './codec'
import { withoutAuthorNotes, privateSpans, publicSegments, selectionTouchesNote, preservesAuthorNotes } from './authorPrivacy'
import { splitSentences } from './diff'
import { createEntryMatcher } from './matcher'
import { entryUniqueKey } from './bookIndex'
import { isBranchCompatible, resolveEntityAtPoint } from './timeline'
import { displayEquation, displayEquationRange } from './latex'
import type { Chapter, CitationHit, Entry, RevisionTaskRecord } from './types'

export type ReadingUndoRecord = {
  source: string
  line: number
  start: number
  original: string
  applied: string
  paragraphAfter: string
  // Legacy records lack evidence that this paragraph was unique after the edit.
  uniqueAtApply?: boolean
}

export type ReadingUndoCompare = {
  source: string
  title: string
  original: string
  applied: string
  current: string
}

export type ReadingUndoTarget = { source: string; operation: string }

export type ReadingRequest =
  | { action:'role'; session:string; index:number; entryKey:string }
  | { action: 'stash'; session: string; index: number; draft: string }
  | { action: 'restore' | 'clear' | 'check' }
  | ({ action: 'undo' } & ReadingUndoTarget)
  | ({ action: 'inspectUndo' } & ReadingUndoTarget)
  | { action: 'find'; query: string; taskId?: string; receipt?: string; offset?: number; limit?: number }
  | { action: 'apply'; session: string; index: number; replacement: string }

export type Passage = {
  source: string
  title: string
  line: number
  start: number
  text: string
  candidate?: string
}

export type ReadingResult =
  | { status:'role'; title:string; name:string; state:string[]; items:string[]; knowledge:string[] }
  | { status: 'restored'; draft: string; source: string; text: string }
  | { status: 'checked'; report: string; undoable: (ReadingUndoTarget & { title: string })[] }
  | ({ status: 'undo_preview'; title: string; original: string; applied: string } & ReadingUndoTarget)
  | { status: 'stashed' | 'cleared' | 'empty' | 'undone' }
  | { status: 'undo_conflict'; compare: ReadingUndoCompare }
  | { status: 'ready'; session: string; passages: Passage[]; truncated: boolean; total?: number; offset?: number }
  | { status: 'applied' | 'stale' | 'readonly' | 'line_endings' | 'unknown' | 'same' | 'offline' }

type Book = {
  chapters: Chapter[]
  branch: string
  tasks: RevisionTaskRecord[]
  valid?: (task: RevisionTaskRecord) => boolean
  version?: (source: string) => number | undefined
}
export type ReadingEdit = {
  source: string
  before: string
  after: string
  start: number
  end: number
  insert: string
  chapter: Chapter
  task?: RevisionTaskRecord
}

function passageForTask(ch: Chapter, task: RevisionTaskRecord): Passage | undefined {
  const { line, baseParagraphs, resultParagraphs, selectionText } = task
  if (
    task.baseRaw !== undefined &&
    task.resultRaw !== undefined &&
    resultParagraphs &&
    withParagraphs(chapterFromText(task.baseRaw, task.chapterId), resultParagraphs) !== task.resultRaw
  )
    return
  const original = baseParagraphs[line]
  if (
    !resultParagraphs ||
    original === undefined ||
    !ch.sourcePath ||
    resultParagraphs.length !== baseParagraphs.length ||
    resultParagraphs.some((s, i) => i !== line && s !== baseParagraphs[i])
  )
    return
  // Do not relocate repeated text after structural changes.
  if (
    ch.paragraphs.length !== baseParagraphs.length ||
    ch.paragraphs[line] !== original ||
    (baseParagraphs.filter((s) => s === original).length > 1 &&
      ch.paragraphs.some((s, i) => s !== baseParagraphs[i]))
  )
    return
  const start = selectionText ? task.fromOffset : 0
  const end = selectionText ? task.toOffset : original.length
  const result = resultParagraphs[line]
  const tail = original.slice(end)
  if (
    (!selectionText && (task.fromOffset !== 0 || (task.toOffset !== 0 && task.toOffset !== original.length))) ||
    start < 0 ||
    end > original.length ||
    end <= start ||
    selectionTouchesNote(baseParagraphs, line, start, end) ||
    selectionTouchesNote(ch.paragraphs, line, start, end) ||
    !preservesAuthorNotes(baseParagraphs, resultParagraphs) ||
    original.slice(start, end) !== (selectionText || original) ||
    !result.startsWith(original.slice(0, start)) ||
    !result.endsWith(tail) ||
    result.length < start + tail.length
  )
    return
  return {
    source: ch.sourcePath,
    title: ch.title,
    line,
    start,
    text: original.slice(start, end),
    candidate: result.slice(start, result.length - tail.length),
  }
}

export function computeOffsetInRaw(
  before: string,
  target: Chapter,
  source: string,
  line: number,
  start: number,
  length: number,
  expectedText: string,
  replacement: string,
  after: string,
): number | undefined {
  const rawBefore = chapterFromText(before, target.id, target.eol, source)
  if (!rawBefore.sourceBlocks || !rawBefore.gaps) return undefined
  let offset = rawBefore.header.length + (rawBefore.gaps[0]?.length ?? 0)
  for (let i = 0; i < line; i++) {
    offset += rawBefore.sourceBlocks[i].length + rawBefore.gaps[i + 1].length
  }
  const block = rawBefore.sourceBlocks[line]
  let cursor = 0
  for (let i = 0; i < start; i++) cursor += block.startsWith('\r\n', cursor) ? 2 : 1
  offset += cursor
  if (
    before.slice(offset, offset + length) !== expectedText ||
    before.slice(0, offset) + replacement + before.slice(offset + length) !== after
  ) {
    return undefined
  }
  return offset
}

export function readingUndoRecord(edit: ReadingEdit, hit: Passage): ReadingUndoRecord {
  const lines = edit.chapter.paragraphs
  const paragraphAfter = lines[hit.line]
  return {
    source: hit.source, line: hit.line, start: hit.start, original: hit.text,
    applied: edit.insert, paragraphAfter,
    uniqueAtApply: lines.indexOf(paragraphAfter) === lines.lastIndexOf(paragraphAfter),
  }
}

export function planSafeReadingUndo(
  chapter: Chapter,
  op: ReadingUndoRecord,
  unchangedSinceApply = false,
):
  | { ok: true; edit: Omit<ReadingEdit, 'task'> }
  | { ok: false; current: string } {
  if (!chapter.sourcePath || chapter.sourcePath !== op.source || op.original === op.applied) {
    return { ok: false, current: chapter.paragraphs[op.line] ?? '' }
  }
  const matchesAt = (idx: number) =>
    chapter.paragraphs[idx] === op.paragraphAfter &&
    chapter.paragraphs[idx].slice(op.start, op.start + op.applied.length) === op.applied

  // A formerly duplicated paragraph can become unique when the author edits
  // the target. Neither that remaining copy nor the old line number identifies it.
  let targetLine = -1
  if (unchangedSinceApply && matchesAt(op.line)) {
    targetLine = op.line
  } else if (op.uniqueAtApply === true) {
    const line = chapter.paragraphs.indexOf(op.paragraphAfter)
    if (line >= 0 && line === chapter.paragraphs.lastIndexOf(op.paragraphAfter) && matchesAt(line)) {
      targetLine = line
    }
  }
  if (targetLine < 0 || selectionTouchesNote(chapter.paragraphs, targetLine, op.start, op.start + op.applied.length)) {
    return { ok: false, current: chapter.paragraphs[op.line] ?? '' }
  }

  const before = withParagraphs(chapter, chapter.paragraphs)
  const lines = [...chapter.paragraphs]
  const lineText = lines[targetLine]
  lines[targetLine] =
    lineText.slice(0, op.start) + op.original + lineText.slice(op.start + op.applied.length)
  if (!preservesAuthorNotes(chapter.paragraphs, lines)) return { ok: false, current: lineText }
  const after = withParagraphs(chapter, lines)
  const parsed = chapterFromText(after, chapter.id, chapter.eol, chapter.sourcePath)
  if (
    parsed.header !== chapter.header ||
    parsed.paragraphs.length !== lines.length ||
    parsed.paragraphs.some((s, i) => s !== lines[i])
  ) {
    return { ok: false, current: lineText }
  }
  const offset = computeOffsetInRaw(
    before,
    chapter,
    chapter.sourcePath,
    targetLine,
    op.start,
    op.applied.length,
    op.applied,
    op.original,
    after,
  )
  if (offset === undefined) {
    return { ok: false, current: lineText }
  }
  return {
    ok: true,
    edit: {
      source: chapter.sourcePath,
      before,
      after,
      start: offset,
      end: offset + op.applied.length,
      insert: op.original,
      chapter: { ...chapter, paragraphs: lines },
    },
  }
}

export function beginReading(
  book: Book,
  request: Extract<ReadingRequest, { action: 'find' }>,
  session: string,
) {
  const { branch, chapters } = book
  const limit = Math.max(1, Math.min(100, Math.floor(request.limit ?? 100)))
  const offset = Math.max(0, Math.floor(request.offset ?? 0))
  let total = 0
  const passages: Passage[] = []
  const chapterBySource = new Map<string, Chapter>()
  const query = request.query.trim()
  const task = request.taskId
    ? book.tasks.find(
        (t) =>
          t.id === request.taskId &&
          t.branch === branch &&
          t.status === 'pending_review' &&
          !!request.receipt &&
          (t.receiptVersion ?? t.receiptVerifiedAt) === request.receipt,
      )
    : undefined
  const signedScope = (t:RevisionTaskRecord) => JSON.stringify([
    t.id,t.branch,t.sourcePath,t.chapterId,t.line,t.fromOffset,t.toOffset,t.selectionText,t.instruction,
    t.baseParagraphs,t.baseRaw,t.channel,t.background,t.ticketDigest,t.materials,t.receiptSource,
    t.receiptVersion,t.receiptVerifiedAt,t.resultRaw,t.resultParagraphs,t.proposals,t.resultNote,
  ])
  const originalScope = task && signedScope(task)
  for (const ch of chapters) {
    const source = ch.sourcePath
    if (!source) continue
    chapterBySource.set(source, ch)
    if (request.taskId) {
      if (!task || task.sourcePath !== source || book.valid?.(task) === false) continue
      const passage = passageForTask(ch, task)
      if (passage) {
        if (total >= offset && passages.length < limit) passages.push(passage)
        total++
      }
    } else if (query) {
      const hidden = privateSpans(ch.paragraphs)
      for (const [line, paragraph] of ch.paragraphs.entries()) {
        if (!paragraph.includes(query)) continue
        for (const seg of publicSegments(paragraph.length, hidden.get(line))) {
          const text = paragraph.slice(seg.start, seg.end)
          let match = text.indexOf(query)
          if (match < 0) continue
          const sentences = splitSentences(text)
          // The two ends of a match move forward together. Repeated matches in one
          // sentence yield one candidate, even alongside a cross-sentence match.
          let first = 0, last = 0
          let previousStart = -1, previousEnd = -1
          while (match >= 0) {
            while (first + 1 < sentences.length && sentences[first].end <= match) first++
            last = Math.max(first, last)
            while (last + 1 < sentences.length && sentences[last].end < match + query.length) last++
            const start = sentences[first].start
            const end = sentences[last].end
            if (previousStart !== start || previousEnd !== end) {
              if (total >= offset && passages.length < limit) {
                passages.push({source, title:ch.title, line, start:seg.start + start, text:text.slice(start,end)})
              }
              total++
              previousStart = start
              previousEnd = end
            }
            match = text.indexOf(query, match + 1)
          }
        }
      }
    }
  }
  const truncated = offset + passages.length < total
  const evidence = new Map<string, { raw: string; version?: number }>()
  for (const p of passages) {
    if (evidence.has(p.source)) continue
    const ch = chapterBySource.get(p.source)
    if (ch) {
      evidence.set(p.source, {
        raw: withParagraphs(ch, ch.paragraphs),
        version: book.version?.(p.source),
      })
    }
  }
  const result: ReadingResult =
    request.taskId && !passages.length
      ? { status: 'stale' }
      : { status: 'ready', session, passages, truncated, total, offset }
  const unchanged = (current: Book) => {
    if (current.branch !== branch) return false
    if (task && current.valid?.(task) === false) return false
    if (
      task &&
      !current.tasks.some(
        (t) =>
          t.id === task.id && signedScope(t) === originalScope &&
          t.status === 'pending_review' &&
          t.sourcePath === task.sourcePath &&
          t.resultRaw === task.resultRaw &&
          t.baseRaw === task.baseRaw &&
          t.resultParagraphs?.[task.line] === task.resultParagraphs?.[task.line] &&
          (t.receiptVersion ?? t.receiptVerifiedAt) === request.receipt &&
          t.branch === branch,
      )
    )
      return false
    const bySource = new Map(current.chapters.map((ch) => [ch.sourcePath, ch]))
    for (const [source, snapshot] of evidence) {
      const ch = bySource.get(source)
      if (
        !ch ||
        snapshot.raw !== withParagraphs(ch, ch.paragraphs) ||
        (snapshot.version !== undefined && snapshot.version !== current.version?.(source))
      )
        return false
    }
    return true
  }
  let consumed = false
  function prepare(
    current: Book,
    action: Extract<ReadingRequest, { action: 'apply' }>,
  ): ReadingEdit | undefined {
    if (consumed || session !== action.session || current.branch !== branch) return
    consumed = true
    const p = passages[action.index]
    if (
      !p ||
      !action.replacement.trim() ||
      action.replacement === p.text ||
      /[\r\n]/.test(action.replacement) ||
      /[\r\n]/.test(p.text)
    )
      return
    if (!unchanged(current)) return
    const target = current.chapters.find((ch) => ch.sourcePath === p.source)!
    const before = evidence.get(p.source)!.raw
    const lines = [...target.paragraphs]
    const line = lines[p.line]
    if (
      line.slice(p.start, p.start + p.text.length) !== p.text ||
      selectionTouchesNote(lines, p.line, p.start, p.start + p.text.length)
    )
      return
    lines[p.line] = line.slice(0, p.start) + action.replacement + line.slice(p.start + p.text.length)
    if (!preservesAuthorNotes(target.paragraphs, lines)) return
    const after = withParagraphs(target, lines)
    const parsed = chapterFromText(after, target.id, target.eol, p.source)
    if (
      parsed.header !== target.header ||
      parsed.paragraphs.length !== lines.length ||
      parsed.paragraphs.some((s, i) => s !== lines[i])
    )
      return
    // Bound the edit to this occurrence even when adjacent sentences are identical.
    const offset = computeOffsetInRaw(
      before,
      target,
      p.source,
      p.line,
      p.start,
      p.text.length,
      p.text,
      action.replacement,
      after,
    )
    if (offset === undefined) return
    return {
      source: p.source,
      before,
      after,
      start: offset,
      end: offset + p.text.length,
      insert: action.replacement,
      chapter: { ...target, paragraphs: lines },
      task,
    }
  }
  // The passage, not the editor from which the search started, determines the story time.
  function role(current:Book, request:Extract<ReadingRequest,{action:'role'}>, entries:Entry[]):ReadingResult {
    const hit = passages[request.index]
    if (!hit || consumed || session !== request.session || !unchanged(current)) return {status:'stale'}
    const sources = current.chapters.filter(c => c.sourcePath === hit.source)
    const matches = entries.filter((e,i) => entryUniqueKey(e,i) === request.entryKey &&
      (e.category === 'character' || e.kind === '人物') && isBranchCompatible(e.branch,current.branch))
    if (sources.length !== 1 || matches.length !== 1) return {status:'stale'}
    const entry = matches[0]
    const chapter = sources[0]
    const snapshot = resolveEntityAtPoint({entry,chapter,allChapters:current.chapters,
      currentBranch:current.branch,allEntries:entries.filter(e=>isBranchCompatible(e.branch,current.branch))})
    const clean = (list:string[]) => list.map(withoutAuthorNotes).filter(s=>s.trim())
    return {
      status:'role',title:chapter.title,name:entry.name,
      state:clean(Object.entries(snapshot.currentState).map(([k,v])=>k+'='+v)),
      items:clean(snapshot.items.map(it=>it.summary)),
      knowledge:clean(snapshot.knowledge.map(it=>it.summary)),
    }
  }
  return { result, prepare, unchanged, role }
}

const citationMatcher = createEntryMatcher([])

type ResearchMark = { start: number; text: string; canonical: string }
export type ReadingMark = ResearchMark & (
  | { kind: 'formula'; tex: string; display: boolean }
  | { kind: 'citation'; hit: CitationHit }
  | { kind: 'quantity' }
)
export type ResearchChange = {
  label: '引文标记' | '公式' | '数值或单位'
  original: string[]
  proposed: string[]
  /** Available only for one unambiguous replacement, scoped to the exact candidate. */
  restore?: { start: number; expected: string; original: string }
}

// Keep UTF-16 offsets so a candidate can recover a single literal, including its exact whitespace.
function researchSpans(text: string) {
  const references: ReadingMark[] = []
  const formulas: ReadingMark[] = []
  const quantities: ReadingMark[] = []
  const mask = (value: string) => '\u0000'.repeat(value.length)
  const visible = text.replace(/<!--[\s\S]*?(?:-->|$)|`+[^`\n]*`+/g, mask)
  const block = text.includes('\\begin{') ? displayEquationRange(text) : undefined
  if (block && !visible.slice(block.start, block.end).includes('\u0000')) {
    const { start, raw, tex } = block
    formulas.push({ kind: 'formula', start, text: raw, canonical: raw, tex, display: true })
  }
  const math = /(?<!\\)\$\$(?:\\.|[^$\\])+\$\$|(?<![\\$])\$(?!\$|\s)(?:\\.|[^$\\\n])+(?<!\s)\$(?!\$)|(?<!\\)\\\(.+?\\\)|(?<!\\)\\\[[\s\S]+?\\\]/g
  const prose = block ? mask(visible) : visible.replace(math, (span: string, start: number) => {
    const display = displayEquation(span)
    const tex = display ?? (span.startsWith('\\(') ? span.slice(2, -2) : span.slice(1, -1))
    if (!span.includes('\u0000') && tex.trim()) {
      formulas.push({kind:'formula', start, text:span, canonical:span, tex, display:!!display})
    }
    return mask(span)
  })
  const units = /(?<!\d)[+−-]?\d+(?:\.\d+)?(?:[Ee][+−-]?\d+)?[ \t\u00a0\u3000]*(?:℃|°[CF]?|[%％‰]|(?:[μµnmckMGT]?)(?:eV|Hz|Pa|W|V|A|J|K|g|L|s|m|mol)(?:[²³]|\^[23])?(?:\/(?:[μµnmckMGT]?)(?:s|m|L|mol|g)(?:[²³]|\^[23])?)?(?![a-zA-Z])|毫秒|分钟|小时|秒|千米|公里|厘米|毫米|米|千克|克|毫升|升)/gu
  function collectQuantities(start: number, end: number) {
    for (const m of prose.slice(start, end).matchAll(units)) {
      quantities.push({kind:'quantity', start: start + m.index, text: m[0], canonical: m[0].replace(/\s/g, '')})
    }
  }
  let pos = 0
  for (const hit of citationMatcher.scanLine(prose)) {
    if (!hit.explicit) continue
    collectQuantities(pos, hit.start)
    if (!hit.raw.includes('\u0000')) {
      references.push({kind:'citation', hit, start: hit.start, text: hit.raw, canonical: hit.raw})
    }
    pos = hit.start + hit.length
  }
  collectQuantities(pos, prose.length)
  return { references, formulas, quantities }
}

// The reading preview and the restore action use the same source offsets.
export function readingMarks(text: string): ReadingMark[] {
  const { references, formulas, quantities } = researchSpans(text)
  return [...references, ...formulas, ...quantities].sort((a,b) => a.start - b.start)
}

/** Compare literals in order. Never guess pairings for insertions, duplicates or moved groups. */
export function compareResearchText(before: string, after: string): ResearchChange[] {
  if (before === after) return []
  const a = researchSpans(before)
  const b = researchSpans(after)
  const changes: ResearchChange[] = []
  for (const [key,label] of [['references','引文标记'],['formulas','公式'],['quantities','数值或单位']] as const) {
    const prev = a[key]
    const next = b[key]
    let start = 0
    while (start < prev.length && prev[start].canonical === next[start]?.canonical) start++
    if (start === prev.length && start === next.length) continue
    let leftEnd = prev.length
    let rightEnd = next.length
    while (leftEnd > start && rightEnd > start && prev[leftEnd-1].canonical === next[rightEnd-1].canonical) {
      leftEnd--
      rightEnd--
    }
    const change: ResearchChange = {
      label,
      original: prev.slice(start,leftEnd).map(s => s.text),
      proposed: next.slice(start,rightEnd).map(s => s.text),
    }
    if (leftEnd === start + 1 && rightEnd === start + 1 &&
        prev.filter(v => v.canonical === prev[start].canonical).length === 1 &&
        next.filter(v => v.canonical === next[start].canonical).length === 1) {
      change.restore = {start: next[start].start, expected: next[start].text, original: prev[start].text}
    }
    changes.push(change)
  }
  return changes
}

export function researchChanges(before: string, after: string): string[] {
  return compareResearchText(before, after).map(change => change.label)
}
