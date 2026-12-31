import type { Node as PmNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import type { AuthorNote } from '../../core/src/browser'

export type NoteDraft = {
  from: number
  to: number
  line: number
  offset: number
  original?: AuthorNote
  excerpt?: string
  text: string
  stale?: boolean
}

// Paragraph text and ProseMirror both count UTF-16 code units. A soft break is one unit.
export function noteAtPosition(doc: PmNode, notes: AuthorNote[], from: number, to: number, raw: string) {
  if (from < 1 || to > doc.content.size || to - from !== raw.length) return
  const start = doc.resolve(from)
  return notes.find(n => n.line === start.index(0) && n.start === start.parentOffset && n.raw === raw)
}

function anchor(doc: PmNode, from: number, to: number, editing: boolean) {
  const a = doc.resolve(from)
  const b = doc.resolve(to)
  // Single paragraph selections are annotated at the end. A multi-paragraph
  // selection belongs to its first paragraph, at the original start.
  const offset = !editing && a.sameParent(b) ? b.parentOffset : a.parentOffset
  return { from, to, line: a.index(0), offset }
}

export function startNoteDraft(doc: PmNode, from: number, to: number, original?: AuthorNote): NoteDraft {
  const excerpt = original ? undefined : doc.textBetween(from, to, '\n', '\n').trim().slice(0, 80)
  return { ...anchor(doc, from, to, !!original), original, excerpt, text: original?.text ?? '' }
}

// Retain unsaved text even when the anchor is lost. Never search for the first
// matching string. A new copy in a different location is not the same note.
export function mapNoteDraft(draft: NoteDraft, tr: Transaction): NoteDraft {
  if (draft.stale || !tr.docChanged) return draft
  if (draft.from < 1 || draft.to > tr.before.content.size - 1) return { ...draft, stale: true }
  const point = draft.from === draft.to
  const start = tr.mapping.mapResult(draft.from, point ? -1 : 1)
  const end = point ? start : tr.mapping.mapResult(draft.to, -1)
  if (start.pos < 1 || end.pos >= tr.doc.content.size || start.deletedAcross ||
      (!point && (start.deleted || end.deleted || start.pos >= end.pos)) ||
      !tr.before.slice(draft.from, draft.to).eq(tr.doc.slice(start.pos, end.pos))) {
    return { ...draft, stale: true }
  }
  const next = anchor(tr.doc, start.pos, end.pos, !!draft.original)
  if (next.from === draft.from && next.to === draft.to && next.line === draft.line && next.offset === draft.offset) {
    return draft
  }
  return { ...draft, ...next }
}

export function editingNote(notes: AuthorNote[], draft?: NoteDraft) {
  if (!draft?.original || draft.stale) return
  return notes.find(n => n.line === draft.line && n.start === draft.offset && n.raw === draft.original?.raw)
}
