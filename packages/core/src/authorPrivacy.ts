/** Ranges use the editor's UTF-16 offsets. An unfinished note stays private to the end of the chapter. */
type Span = { start: number; end: number }
const authorNote = /<!--\s*@note:[\s\S]*?(?:-->|$)/g

export function withoutAuthorNotes(text: string): string {
  return text.replace(authorNote, '')
}

// Reject obvious misplaced credentials at new data boundaries. Never rewrite
// manuscript text or use this heuristic as a substitute for SecretStorage.
export function resemblesCredential(value: string): boolean {
  return /(?:\bsk-[A-Za-z0-9_-]{16,}|\bBearer\s+\S{12,}|\bAIza[\w-]{30,}|(?:^|[\s"'，,;{])[\w-]*(?:api[_-]?key|access[_-]?token|private[_-]?key|client[_-]?secret|password|密钥|口令)["']?\s*[:=：]\s*["']?\S{8,})/iu.test(value)
}

/** Locate notes before slicing for display, excerpt limits, search or context budgets. */
export function privateSpans(lines: readonly string[]): Map<number, Span[]> {
  const spans = new Map<number, Span[]>()
  if (!lines.some(s => s.includes('<!--'))) return spans
  const joined = lines.join('\n\n')
  let line = 0
  let offset = 0
  for (const m of joined.matchAll(authorNote)) {
    const stop = m.index + m[0].length
    while (line < lines.length && offset < stop) {
      const length = lines[line].length
      const start = Math.max(0, m.index - offset)
      const end = Math.min(length, stop - offset)
      if (start < end) {
        const list = spans.get(line) ?? []
        list.push({ start, end })
        spans.set(line, list)
      }
      if (stop <= offset + length) break
      offset += length + 2
      line++
    }
  }
  return spans
}

// Scan once, including unchanged lines before the edited range. Paragraphs in
// a chapter can themselves contain several physical lines.
export function protectedParagraphs(lines: readonly string[]) {
  const blocked = new Set(privateSpans(lines).keys())
  let fence = ''
  let close = ''
  for (const [i, paragraph] of lines.entries()) {
    for (const raw of paragraph.split(/\r?\n/)) {
      const s = raw.trim()
      if (fence) {
        blocked.add(i)
        if (s.length >= fence.length && s.split(fence[0]).join('') === '') fence = ''
        continue
      }
      if (close) {
        blocked.add(i)
        const end = s.indexOf(close)
        if (end >= 0) {
          const tail = s.slice(end + close.length)
          close = tail.lastIndexOf('<!--') > tail.lastIndexOf('-->') ? '-->' : ''
        }
        continue
      }
      const open = /^(?:\x60{3,}|~{3,})/.exec(s)?.[0]
      if (open) {
        blocked.add(i)
        fence = open
      } else if (s.includes('<!--')) {
        blocked.add(i)
        if (s.lastIndexOf('<!--') > s.lastIndexOf('-->')) close = '-->'
      } else if (s.startsWith('$$') || s.startsWith('\\[')) {
        blocked.add(i)
        const end = s.startsWith('$$') ? '$$' : '\\]'
        if (!s.slice(2).includes(end)) close = end
      } else if (/^<(?:pre|code|script|style)(?:\s|>)/i.test(s)) {
        blocked.add(i)
        const tag = /^<(\w+)/.exec(s)?.[1]
        if (tag && !s.includes('</' + tag + '>')) close = '</' + tag + '>'
      }
    }
  }
  return blocked
}

export function publicSegments(length: number, hidden: readonly Span[] = []): Span[] {
  const result: Span[] = []
  let pos = 0
  for (const span of hidden) {
    if (pos < span.start) result.push({ start: pos, end: span.start })
    pos = span.end
  }
  if (pos < length) result.push({ start: pos, end: length })
  return result
}

export function publicParagraphs(lines: string[], keepOffsets = false): string[] {
  const hidden = privateSpans(lines)
  if (!hidden.size) return lines
  return lines.map((text, i) => {
    const spans = hidden.get(i)
    if (!spans) return text
    let cursor = 0
    let out = ''
    for (const { start, end } of spans) {
      out += text.slice(cursor, start)
      if (keepOffsets) out += text.slice(start, end).replace(/[^\r\n]/g, ' ')
      cursor = end
    }
    return out + text.slice(cursor)
  })
}

export function selectionTouchesNote(lines: string[], line: number, start: number, end: number): boolean {
  return privateSpans(lines).get(line)?.some(s => s.start < end && s.end > start) ?? false
}

/** A replacement may complete a comment delimiter using adjacent untouched characters. */
export function preservesAuthorNotes(before: string[], after: string[]): boolean {
  const notes = (lines: string[]) => lines.some(s => s.includes('<!--'))
    ? lines.join('\n\n').match(authorNote) ?? [] : []
  const old = notes(before)
  const next = notes(after)
  return old.length === next.length && old.every((value, i) => value === next[i])
}
