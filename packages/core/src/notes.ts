import { extractAuthorNotes } from './codec'
import { readingMarks } from './reading'
import type { AuthorNote } from './types'

export function sanitizeAuthorNoteText(raw: string): string {
  return raw
    .replace(/\r\n?/g, ' ')
    .replace(/\n+/g, ' ')
    .replace(/-->/g, '-- >')
    .replace(/<!--/g, '< !--')
    .trim()
}

export function formatAuthorNote(raw: string): string {
  const clean = sanitizeAuthorNoteText(raw)
  return clean ? `<!-- @note: ${clean} -->` : ''
}

// A closing tag inserted into an unfinished note would expose the rest of that note.
function safeNoteOffset(lines: string[], line: number, offset: number): number | undefined {
  const text = lines[line]
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length) return
  let pos = offset
  if (pos > 0 && pos < text.length && /[\uDC00-\uDFFF]/.test(text[pos])) pos++
  let base = 0
  for (let i = 0; i < line; i++) base += lines[i].length + 1
  for (const m of lines.join('\n').matchAll(/<!--[\s\S]*?(-->|$)/g)) {
    const start = m.index - base
    if (start >= pos) break
    const end = start + m[0].length
    if (end < pos || (end === pos && m[1])) continue
    // Only a complete local comment has a safe end in this paragraph.
    if (start < 0 || end > text.length || !m[1]) return
    pos = end
    break
  }
  // A partial selection must never split a citation or an equation.
  for (const mark of readingMarks(text)) {
    if (mark.kind !== 'quantity' && mark.start < pos && pos < mark.start + mark.text.length) {
      return mark.start + mark.text.length
    }
  }
  return pos
}

export function insertAuthorNote(
  paragraphs: string[],
  line: number,
  offset: number,
  noteText: string,
): { paragraphs: string[]; note?: AuthorNote } {
  const tag = formatAuthorNote(noteText)
  if (!tag || !Number.isSafeInteger(line) || line < 0 || line >= paragraphs.length) {
    return { paragraphs }
  }
  const para = paragraphs[line]
  const at = safeNoteOffset(paragraphs, line, offset)
  if (at === undefined) return { paragraphs }
  const nextPara = para.slice(0, at) + tag + para.slice(at)
  const next = paragraphs.map((p, i) => (i === line ? nextPara : p))
  const inserted = extractAuthorNotes(next).find((n) => n.line === line && n.start === at)
  return inserted ? { paragraphs: next, note: inserted } : { paragraphs }
}

export function updateAuthorNote(
  paragraphs: string[],
  note: Pick<AuthorNote, 'line' | 'start' | 'end' | 'raw'>,
  nextText: string,
): { paragraphs: string[]; changed: boolean } {
  if (!Number.isSafeInteger(note.line) || note.line < 0 || note.line >= paragraphs.length) {
    return { paragraphs, changed: false }
  }
  const para = paragraphs[note.line]
  const span = extractAuthorNotes([para]).find(n =>
    n.start === note.start && n.end === note.end && n.raw === note.raw,
  )
  if (!span || safeNoteOffset(paragraphs, note.line, note.start) !== note.start) {
    return { paragraphs, changed: false }
  }
  const tag = formatAuthorNote(nextText)
  const nextPara = para.slice(0, span.start) + tag + para.slice(span.end)
  if (nextPara === para) return { paragraphs, changed: false }
  return {
    paragraphs: paragraphs.map((p, i) => (i === note.line ? nextPara : p)),
    changed: true,
  }
}

export function removeAuthorNote(
  paragraphs: string[],
  note: Pick<AuthorNote, 'line' | 'start' | 'end' | 'raw'>,
): { paragraphs: string[]; changed: boolean } {
  return updateAuthorNote(paragraphs, note, '')
}
