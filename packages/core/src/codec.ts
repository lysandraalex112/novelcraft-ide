import { publicParagraphs, withoutAuthorNotes } from './authorPrivacy'
export { withoutAuthorNotes } from './authorPrivacy'
import {
  isRecord,
  type AuthorNote,
  type Chapter,
  type DataBinding,
  type EntityTimelineEvent,
  type EntityTimelineKind,
  type Entry,
  type EntryCategory,
  type EntryRelation,
  type EntryVariant,
  type RelationKind,
} from './types'
import { parseYamlMap, removeFrontmatterKey, updateFrontmatterNumber, updateFrontmatterScalar } from './yaml'

export function splitFrontmatter(text: string) {
  const header =
    text.match(/^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/)?.[0] ?? ''
  const yamlBody = header
    ? header.replace(/^\uFEFF?---[ \t]*\r?\n/, '').replace(/(?:---|\.\.\.)[ \t]*(?:\r?\n|$)$/, '')
    : ''
  const meta = yamlBody ? parseYamlMap(yamlBody) : {}
  return { header, meta, body: text.slice(header.length) }
}

type BodyPartition = {
  paragraphs: string[]
  gaps?: string[]
  rawEmptyBody?: string
}

function fenceMarker(trimmed: string): '```' | '~~~' | '$$' | null {
  if (trimmed.startsWith('```')) return '```'
  if (trimmed.startsWith('~~~')) return '~~~'
  if (trimmed === '$$' || trimmed.startsWith('$$ ')) return '$$'
  return null
}

/**
 * Splits Markdown body into fence-aware logical blocks while recording exact
 * inter-block newline/whitespace gaps so untouched sections round-trip byte-for-byte.
 */
export function partitionBody(body: string): BodyPartition {
  if (body === '' || /^[\r\n \t]*$/.test(body)) {
    return { paragraphs: [''], rawEmptyBody: body }
  }

  const lineRegex = /[^\r\n]*(\r?\n|$)/g
  type PhysicalLine = { start: number; end: number; contentEnd: number; blank: boolean; trimmed: string }
  const phys: PhysicalLine[] = []
  let m: RegExpExecArray | null
  while ((m = lineRegex.exec(body)) !== null) {
    if (m.index === body.length) break
    const full = m[0]
    const nl = m[1]
    const content = full.slice(0, full.length - nl.length)
    const trimmed = content.trim()
    phys.push({
      start: m.index,
      end: m.index + full.length,
      contentEnd: m.index + content.length,
      blank: trimmed === '',
      trimmed,
    })
    if (full.length === 0) break
  }

  const blockSpans: { start: number; end: number }[] = []
  let i = 0
  while (i < phys.length) {
    while (i < phys.length && phys[i].blank) i++
    if (i >= phys.length) break
    const blockStart = phys[i].start
    let fence: '```' | '~~~' | '$$' | null = null
    let lastContentEnd = phys[i].contentEnd
    while (i < phys.length) {
      const line = phys[i]
      if (!fence && line.blank) break
      // A trailing private note does not turn a closing $$ into a new opening
      // fence. Only inspect this copy for boundaries, never change the source.
      const boundary = line.trimmed.includes('$$') && line.trimmed.includes('<!--')
        ? line.trimmed.replace(/<!--\s*@note:.*?-->/g, '').trim()
        : line.trimmed
      const marker = fenceMarker(boundary)
      if (marker) {
        if (!fence) {
          // Single-line $$...$$ does not open a multi-line fence
          const singleDollar = marker === '$$' && boundary.length > 4 && boundary.endsWith('$$')
          if (!singleDollar) fence = marker
        } else if (marker === fence) {
          fence = null
        }
      }
      lastContentEnd = line.contentEnd
      i++
    }
    blockSpans.push({ start: blockStart, end: lastContentEnd })
  }

  if (blockSpans.length === 0) {
    return { paragraphs: [''], rawEmptyBody: body }
  }

  const paragraphs: string[] = []
  const gaps: string[] = []
  let cursor = 0
  for (const span of blockSpans) {
    gaps.push(body.slice(cursor, span.start))
    paragraphs.push(body.slice(span.start, span.end))
    cursor = span.end
  }
  gaps.push(body.slice(cursor))
  return { paragraphs, gaps }
}

export function extractReferenceLinks(paragraphs: string[]): Record<string, string> {
  const map: Record<string, string> = {}
  const defRegex = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*(\S+)(?:[ \t]+["'(].*["')])?[ \t]*$/gm
  for (const block of paragraphs) {
    let m: RegExpExecArray | null
    while ((m = defRegex.exec(block)) !== null) {
      const key = m[1].trim().toLowerCase()
      const target = m[2].replace(/^<|>$/g, '').trim()
      if (key && target) map[key] = target
    }
  }
  return map
}

export function extractAuthorNotes(paragraphs: string[]): AuthorNote[] {
  const notes: AuthorNote[] = []
  const regex = /<!--\s*@note:\s*([\s\S]*?)\s*-->/g
  paragraphs.forEach((lineText, line) => {
    let m: RegExpExecArray | null
    regex.lastIndex = 0
    while ((m = regex.exec(lineText)) !== null) {
      notes.push({
        id: `note-${line}-${m.index}`,
        line,
        start: m.index,
        end: m.index + m[0].length,
        raw: m[0],
        text: m[1].trim(),
      })
    }
  })
  return notes
}

export function chapterFromText(
  text: string,
  name: string,
  fallbackEol: '\n' | '\r\n' = '\n',
  sourcePath?: string,
): Chapter {
  const { header, meta, body } = splitFrontmatter(text)
  const detected = text.match(/\r?\n/)?.[0]
  const eol: '\n' | '\r\n' = detected === '\r\n' ? '\r\n' : detected === '\n' ? '\n' : fallbackEol
  const { paragraphs, gaps, rawEmptyBody } = partitionBody(body)
  const normalizedParagraphs = paragraphs.map((p) => p.replace(/\r\n?/g, '\n'))
  const rawStoryTime = meta.storyTime
  const storyTime =
    typeof rawStoryTime === 'number' && Number.isFinite(rawStoryTime)
      ? rawStoryTime
      : typeof rawStoryTime === 'string' && rawStoryTime.trim() !== '' && Number.isFinite(Number(rawStoryTime))
        ? Number(rawStoryTime)
        : undefined
  const storyTimeLabel =
    typeof meta.storyTimeLabel === 'string' && meta.storyTimeLabel.trim()
      ? meta.storyTimeLabel.trim()
      : undefined
  return {
    id: typeof meta.id === 'string' && meta.id.trim() ? meta.id.trim() : name,
    title: typeof meta.title === 'string' && meta.title.trim() ? meta.title.trim() : name,
    beat: typeof meta.goal === 'string' ? meta.goal : typeof meta.beat === 'string' ? meta.beat : '',
    summary: typeof meta.summary === 'string' ? meta.summary : undefined,
    pov: typeof meta.pov === 'string' ? meta.pov : undefined,
    status: typeof meta.status === 'string' ? meta.status : undefined,
    order: typeof meta.order === 'number' && meta.order > 0 ? meta.order : undefined,
    storyTime,
    storyTimeLabel,
    eol,
    header,
    paragraphs: normalizedParagraphs,
    sourceBlocks: paragraphs,
    gaps,
    rawEmptyBody,
    refLinks: extractReferenceLinks(normalizedParagraphs),
    sourcePath,
    dismissed: [],
  }
}

// A separator belongs to the preceding block. Pair unchanged blocks throughout
// a draft, not just at its two ends. Every original separator can be used at
// most once. New boundaries get the file's normal line ending.
function sourceSlots(original: string[], next: string[]): Int32Array | undefined {
  // A single transaction can add AND remove blocks. Net length alone cannot
  // identify their separators. Anchor unique survivors in manuscript order
  // (patience diff), then match each intervening edit independently.
  let first = 0
  while (first < original.length && original[first] === next[first]) first++
  let oldEnd = original.length
  let newEnd = next.length
  while (oldEnd > first && newEnd > first && original[oldEnd - 1] === next[newEnd - 1]) {
    oldEnd--
    newEnd--
  }
  if (oldEnd - first < 2 || newEnd - first < 2) return pairBlocks(original, next)

  const unique = (blocks: string[], end: number) => {
    const positions = new Map<string, number>()
    for (let i = first; i < end; i++) positions.set(blocks[i], positions.has(blocks[i]) ? -1 : i)
    return positions
  }
  const from = unique(original, oldEnd)
  const to = unique(next, newEnd)
  const tails: number[] = []
  const prev = new Int32Array(newEnd)
  for (let i = first; i < newEnd; i++) {
    const pos = from.get(next[i]) ?? -1
    if (pos < 0 || to.get(next[i]) !== i) continue
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (from.get(next[tails[mid]])! < pos) lo = mid + 1
      else hi = mid
    }
    prev[i] = lo ? tails[lo - 1] : -1
    tails[lo] = i
  }
  if (!tails.length) return pairBlocks(original, next)
  const result = new Int32Array(next.length).fill(-1)
  for (let i = 0; i < first; i++) result[i] = i
  for (let i = newEnd; i < next.length; i++) result[i] = oldEnd + i - newEnd
  function gap(a: number, b: number) {
    if (a === oldEnd || b === newEnd) return
    const local = pairBlocks(original.slice(a, oldEnd), next.slice(b, newEnd))
    for (let i = b; i < newEnd; i++) {
      const offset = local?.[i - b] ?? i - b
      if (offset >= 0) result[i] = a + offset
    }
  }
  for (let i = tails[tails.length - 1]; i >= 0; i = prev[i]) {
    const pos = from.get(next[i])!
    gap(pos + 1, i + 1)
    result[i] = pos
    oldEnd = pos
    newEnd = i
  }
  gap(first, first)
  return result
}

function pairBlocks(original: string[], next: string[]): Int32Array | undefined {
  if (original.length === next.length) return
  const added = original.length < next.length
  const short = added ? original : next
  const long = added ? next : original
  const extra = long.length - short.length
  const slots = new Int32Array(next.length).fill(-1)
  function pair(i: number, shift: number) {
    if (added) slots[i + shift] = i
    else slots[i] = i + shift
  }

  let first = 0
  let end = short.length
  while (first < end && short[first] === long[first]) pair(first++, 0)
  while (end > first && short[end - 1] === long[end - 1 + extra]) pair(--end, extra)
  if (first === end) return slots

  // Match in order, reserving room for every remaining block. Occurrences
  // are consumed once, even in a long chapter with repeated dialogue.
  const positions = new Map<string, number[]>()
  for (let i = end + extra - 1; i >= first; i--) {
    const list = positions.get(long[i])
    if (list) list.push(i)
    else positions.set(long[i], [i])
  }
  let shift = 0
  let pending = first
  function pairChanges(until: number, nextShift: number) {
    // Preserve the trailing gap on the final piece of a split (or the second
    // half of a join). Other rewrites keep their original place in order.
    while (pending < until) {
      const block = short[pending]
      let part = pending + shift
      let length = 0
      while (
        part <= pending + nextShift &&
        length < block.length &&
        long[part] &&
        block.startsWith(long[part], length)
      ) {
        length += long[part++].length
      }
      if (length && length === block.length) shift = part - pending - 1
      pair(pending++, shift)
    }
    shift = nextShift
  }
  for (let i = first; i < end; i++) {
    const list = positions.get(short[i])
    if (!list) continue
    while (list.length && list[list.length - 1] < i + shift) list.pop()
    const match = list.at(-1)
    if (match === undefined || match > i + extra) continue
    pairChanges(i, match - i)
    pair(pending++, shift)
  }
  pairChanges(end, extra)
  return slots
}

function restoreLineEndings(source: string | undefined, text: string, eol: string): string {
  if (!text.includes('\n')) return text
  const endings = source?.match(/\r?\n/g)
  if (!source || !endings || !endings.some(value => value !== eol)) return text.replaceAll('\n', eol)
  const lines = text.split('\n')
  const slots = sourceSlots(source.split(/\r?\n/), lines)
  return lines.map((line, i) => i === lines.length - 1
    ? line
    : line + (endings[slots?.[i] ?? i] ?? eol)).join('')
}

export function withParagraphs(chapter: Chapter, blocks: string[]): string {
  const eol = chapter.eol ?? '\n'
  const { header } = chapter

  if (blocks.length === 0 || (blocks.length === 1 && blocks[0] === '')) {
    if (chapter.rawEmptyBody !== undefined) {
      return header + chapter.rawEmptyBody
    }
    const trailing = chapter.gaps?.[chapter.gaps.length - 1] ?? ''
    return header + trailing
  }

  const old = chapter.sourceBlocks ?? chapter.paragraphs
  const original = old.map((text) => text.replace(/\r\n?/g, '\n'))
  const next = blocks.map((text) => text.replace(/\r\n?/g, '\n'))
  const slots = sourceSlots(original, next)
  const gaps = chapter.gaps?.length === old.length + 1 ? chapter.gaps : undefined
  let body = gaps?.[0] ?? ''
  for (let i = 0; i < next.length; i++) {
    const at = slots?.[i] ?? i
    if (original[at] === next[i]) body += old[at]
    else body += restoreLineEndings(old[at], next[i], eol)
    if (i + 1 < next.length) {
      // Leading and trailing whitespace belong to the file, not to inserted paragraphs.
      body += gaps && at >= 0 && at + 1 < old.length ? gaps[at + 1] : eol + eol
    }
  }
  body += gaps?.[old.length] ?? chapter.rawEmptyBody ?? ''

  const separator = header && !header.endsWith('\n') && body && !/^\r?\n/.test(body) ? eol : ''
  return header + separator + body
}

export function renameChapterHeader(chapter: Chapter, nextTitle: string, nextBeat?: string): Chapter {
  const eol = chapter.eol ?? '\n'
  let header = chapter.header
  if (nextTitle !== chapter.title) header = updateFrontmatterScalar(header, 'title', nextTitle, eol)
  if (nextBeat !== undefined && nextBeat !== chapter.beat) {
    const meta = splitFrontmatter(header).meta
    const key = typeof meta.goal !== 'string' && typeof meta.beat === 'string' ? 'beat' : 'goal'
    header = updateFrontmatterScalar(header, key, nextBeat, eol)
  }
  return {
    ...chapter,
    title: nextTitle,
    beat: nextBeat ?? chapter.beat,
    header,
  }
}

export function patchChapterMeta(
  chapter: Chapter,
  changes: {
    title?: string
    beat?: string
    pov?: string
    status?: string
    storyTime?: number | null
    storyTimeLabel?: string
  },
): Chapter {
  const eol = chapter.eol ?? '\n'
  let next = renameChapterHeader(
    chapter,
    changes.title !== undefined ? changes.title : chapter.title,
    changes.beat !== undefined ? changes.beat : chapter.beat,
  )
  let header = next.header

  if (changes.pov !== undefined && changes.pov !== (chapter.pov ?? '')) {
    header = changes.pov.trim()
      ? updateFrontmatterScalar(header, 'pov', changes.pov.trim(), eol)
      : removeFrontmatterKey(header, 'pov', eol)
  }

  if (changes.status !== undefined && changes.status !== (chapter.status ?? '')) {
    header = changes.status.trim()
      ? updateFrontmatterScalar(header, 'status', changes.status.trim(), eol)
      : removeFrontmatterKey(header, 'status', eol)
  }

  let nextStoryTime = chapter.storyTime
  if (changes.storyTime !== undefined) {
    if (changes.storyTime === null) {
      if (chapter.storyTime !== undefined) {
        header = removeFrontmatterKey(header, 'storyTime', eol)
      }
      nextStoryTime = undefined
    } else if (Number.isFinite(changes.storyTime) && changes.storyTime !== chapter.storyTime) {
      header = updateFrontmatterNumber(header, 'storyTime', changes.storyTime, eol)
      nextStoryTime = changes.storyTime
    }
  }

  let nextStoryTimeLabel = chapter.storyTimeLabel
  if (changes.storyTimeLabel !== undefined && changes.storyTimeLabel !== (chapter.storyTimeLabel ?? '')) {
    const trimmed = changes.storyTimeLabel.trim()
    header = trimmed
      ? updateFrontmatterScalar(header, 'storyTimeLabel', trimmed, eol)
      : removeFrontmatterKey(header, 'storyTimeLabel', eol)
    nextStoryTimeLabel = trimmed || undefined
  }

  return {
    ...next,
    header,
    pov: changes.pov !== undefined ? changes.pov.trim() || undefined : chapter.pov,
    status: changes.status !== undefined ? changes.status.trim() || undefined : chapter.status,
    storyTime: nextStoryTime,
    storyTimeLabel: nextStoryTimeLabel,
  }
}

const CATEGORY_LABELS: Record<string, { kind: string; category: EntryCategory }> = {
  character: { kind: '人物', category: 'character' },
  person: { kind: '人物', category: 'character' },
  item: { kind: '道具', category: 'item' },
  location: { kind: '地点', category: 'location' },
  faction: { kind: '势力', category: 'faction' },
  rule: { kind: '门规', category: 'rule' },
  foreshadowing: { kind: '伏笔', category: 'foreshadowing' },
  concept: { kind: '概念', category: 'concept' },
  source: { kind: '原典', category: 'source' },
  primary: { kind: '原典', category: 'source' },
  proposition: { kind: '命题', category: 'proposition' },
  claim: { kind: '命题', category: 'proposition' },
  data: { kind: '实验数据', category: 'data' },
  dataset: { kind: '实验数据', category: 'data' },
  reference: { kind: '文献', category: 'reference' },
}

const RELATION_KINDS: RelationKind[] = [
  'dependsOn',
  'supports',
  'contradicts',
  'refines',
  'cites',
  'resolves',
]

function slugId(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]+/gu, '')
    .toLowerCase()
}

function parseMarkdownHeadingVariants(body: string): { overview: string; variants: EntryVariant[] } {
  const normalized = body.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return { overview: '', variants: [] }

  const lines = normalized.split('\n')
  const sections: { heading: string; content: string[] }[] = []
  const intro: string[] = []
  let current: { heading: string; content: string[] } | null = null
  let inFence = false

  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) inFence = !inFence
    const h2 = !inFence ? line.match(/^##\s+(.+?)\s*$/) : null
    if (h2) {
      if (current) sections.push(current)
      current = { heading: h2[1], content: [] }
    } else if (current) {
      current.content.push(line)
    } else {
      intro.push(line)
    }
  }
  if (current) sections.push(current)

  if (sections.length < 2) {
    return { overview: normalized, variants: [] }
  }

  const variants: EntryVariant[] = sections
    .map((sec, idx) => {
      const parts = sec.heading.split(/\s*[·｜|]\s*/)
      const label = parts[0].trim()
      const locus = parts[1]?.trim()
      const text = sec.content.join('\n').trim()
      const id = slugId(label) || `v${idx + 1}`
      return { id, label, locus, text }
    })
    .filter((v) => v.text.length > 0)

  if (variants.length < 2) {
    return { overview: normalized, variants: [] }
  }

  const overview = intro.join('\n').trim() || variants[0].text.slice(0, 240)
  return { overview, variants }
}

function parseRelations(meta: Record<string, unknown>): EntryRelation[] {
  const out: EntryRelation[] = []
  if (Array.isArray(meta.relations)) {
    for (const item of meta.relations) {
      if (!isRecord(item) || typeof item.target !== 'string' || !item.target.trim()) continue
      const kind = RELATION_KINDS.includes(item.kind as RelationKind)
        ? (item.kind as RelationKind)
        : 'dependsOn'
      out.push({
        kind,
        target: item.target.trim(),
        label: typeof item.label === 'string' ? item.label : undefined,
      })
    }
  }
  for (const kind of RELATION_KINDS) {
    const raw = meta[kind]
    if (typeof raw === 'string' && raw.trim()) {
      out.push({ kind, target: raw.trim() })
    } else if (Array.isArray(raw)) {
      for (const target of raw) {
        if (typeof target === 'string' && target.trim()) {
          out.push({ kind, target: target.trim() })
        }
      }
    }
  }
  return out
}

function parseVariants(meta: Record<string, unknown>, bodyVariants: EntryVariant[]): EntryVariant[] {
  if (Array.isArray(meta.variants)) {
    const parsed: EntryVariant[] = []
    for (const v of meta.variants) {
      if (!isRecord(v) || typeof v.text !== 'string') continue
      const label =
        typeof v.label === 'string' && v.label.trim()
          ? v.label.trim()
          : typeof v.id === 'string'
            ? v.id
            : `版本${parsed.length + 1}`
      const id = typeof v.id === 'string' && v.id.trim() ? v.id.trim() : slugId(label) || label
      parsed.push({
        id,
        label,
        locus: typeof v.locus === 'string' ? v.locus : undefined,
        text: v.text,
        note: typeof v.note === 'string' ? v.note : undefined,
      })
    }
    if (parsed.length > 0) return parsed
  }
  return bodyVariants
}

function parseBindingInputs(raw: unknown): Record<string, { file?: string; key?: string; value?: number }> | undefined {
  if (!isRecord(raw)) return undefined
  const out: Record<string, { file?: string; key?: string; value?: number }> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = { value: v }
    } else if (isRecord(v)) {
      const inp: { file?: string; key?: string; value?: number } = {}
      if (typeof v.file === 'string' && v.file.trim()) inp.file = v.file.trim()
      if (typeof v.key === 'string' && v.key.trim()) inp.key = v.key.trim()
      if (typeof v.value === 'number' && Number.isFinite(v.value)) inp.value = v.value
      if (inp.file !== undefined || inp.key !== undefined || inp.value !== undefined) {
        out[k] = inp
      }
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function parseDataBindings(meta: Record<string, unknown>): DataBinding[] {
  const out: DataBinding[] = []
  if (Array.isArray(meta.dataBindings)) {
    for (const item of meta.dataBindings) {
      if (!isRecord(item) || typeof item.file !== 'string' || typeof item.key !== 'string') continue
      out.push({
        id: typeof item.id === 'string' ? item.id : undefined,
        file: item.file.trim(),
        key: item.key.trim(),
        label: typeof item.label === 'string' ? item.label : undefined,
        unit: typeof item.unit === 'string' ? item.unit : undefined,
        value: typeof item.value === 'number' || typeof item.value === 'string' ? item.value : undefined,
        tolerance: typeof item.tolerance === 'number' ? item.tolerance : undefined,
        generatedBy: typeof item.generatedBy === 'string' ? item.generatedBy : undefined,
        formula: typeof item.formula === 'string' && item.formula.trim() ? item.formula.trim() : undefined,
        inputs: parseBindingInputs(item.inputs),
      })
    }
  }
  if (typeof meta.dataFile === 'string' && typeof meta.dataKey === 'string') {
    out.push({
      file: meta.dataFile.trim(),
      key: meta.dataKey.trim(),
      label: typeof meta.label === 'string' ? meta.label : undefined,
      unit: typeof meta.unit === 'string' ? meta.unit : undefined,
      value:
        typeof meta.expectedValue === 'number' || typeof meta.expectedValue === 'string'
          ? meta.expectedValue
          : undefined,
      tolerance: typeof meta.tolerance === 'number' ? meta.tolerance : undefined,
      generatedBy: typeof meta.generatedBy === 'string' ? meta.generatedBy : undefined,
      formula: typeof meta.formula === 'string' && meta.formula.trim() ? meta.formula.trim() : undefined,
      inputs: parseBindingInputs(meta.inputs),
    })
  }
  return out
}

function parseTimelineKind(raw: unknown): EntityTimelineKind {
  if (raw === 'state' || raw === 'knowledge' || raw === 'item' || raw === 'relation' || raw === 'event') {
    return raw
  }
  return 'event'
}

function parseTimeline(meta: Record<string, unknown>): EntityTimelineEvent[] {
  if (!Array.isArray(meta.timeline)) return []
  const out: EntityTimelineEvent[] = []
  meta.timeline.forEach((raw, idx) => {
    if (!isRecord(raw)) return
    const summary = typeof raw.summary === 'string' ? raw.summary.trim() : ''
    let fields: Record<string, string> | undefined
    if (isRecord(raw.fields)) {
      const map: Record<string, string> = {}
      for (const [k, v] of Object.entries(raw.fields)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          map[k] = String(v)
        }
      }
      if (Object.keys(map).length > 0) fields = map
    }
    if (!summary && !fields) return
    const rawTime = raw.storyTime
    const storyTime =
      typeof rawTime === 'number' && Number.isFinite(rawTime)
        ? rawTime
        : typeof rawTime === 'string' && rawTime.trim() !== '' && Number.isFinite(Number(rawTime))
          ? Number(rawTime)
          : undefined
    const knownBy = Array.isArray(raw.knownBy)
      ? raw.knownBy.filter((s): s is string => typeof s === 'string' && Boolean(s.trim())).map((s) => s.trim())
      : undefined
    const sourceLine =
      typeof raw.sourceLine === 'number' && Number.isInteger(raw.sourceLine) && raw.sourceLine >= 0
        ? raw.sourceLine
        : undefined
    out.push({
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `ev-${String(idx + 1).padStart(3, '0')}`,
      kind: parseTimelineKind(raw.kind),
      chapter: typeof raw.chapter === 'string' && raw.chapter.trim() ? raw.chapter.trim() : undefined,
      scene: typeof raw.scene === 'string' && raw.scene.trim() ? raw.scene.trim() : undefined,
      storyTime,
      storyTimeLabel:
        typeof raw.storyTimeLabel === 'string' && raw.storyTimeLabel.trim() ? raw.storyTimeLabel.trim() : undefined,
      branch: typeof raw.branch === 'string' && raw.branch.trim() ? raw.branch.trim() : undefined,
      summary,
      keyword: typeof raw.keyword === 'string' && raw.keyword.trim() ? raw.keyword.trim() : undefined,
      fields,
      knownBy: knownBy && knownBy.length > 0 ? knownBy : undefined,
      sourceLine,
      verified: raw.verified === false ? false : undefined,
    })
  })
  return out
}

export function entryFromText(text: string, fallback: string, sourcePath?: string): Entry {
  const { meta, body } = splitFrontmatter(text)
  const name = typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : fallback
  const id = typeof meta.id === 'string' && meta.id.trim() ? meta.id.trim() : fallback
  const rawType = typeof meta.type === 'string' ? meta.type.trim().toLowerCase() : ''
  const mapped = CATEGORY_LABELS[rawType]
  const kind =
    typeof meta.kind === 'string' && meta.kind.trim() ? meta.kind.trim() : mapped ? mapped.kind : '设定'
  const category: EntryCategory = mapped ? mapped.category : 'other'

  const state = isRecord(meta.currentState) ? meta.currentState : {}
  const { overview, variants: bodyVariants } = parseMarkdownHeadingVariants(withoutAuthorNotes(body))
  const variants = parseVariants(meta, bodyVariants)
  const relations = parseRelations(meta)
  const dataBindings = parseDataBindings(meta)
  const timeline = parseTimeline(meta)

  const summaryParts = [meta.summary, meta.role, state.realm, state.location, meta.locus, meta.era].filter(
    (v): v is string => typeof v === 'string' && Boolean(v.trim()),
  )

  const detailParts = [state.health, state.status, overview.slice(0, 800)].filter(
    (v): v is string => typeof v === 'string' && Boolean(v.trim()),
  )

  return {
    id,
    name,
    kind,
    category,
    branch: typeof meta.branch === 'string' ? meta.branch.trim() : undefined,
    availableFromChapter: typeof meta.availableFromChapter === 'string' ? meta.availableFromChapter : undefined,
    originalTerm:
      typeof meta.originalTerm === 'string'
        ? meta.originalTerm
        : typeof meta.original === 'string'
          ? meta.original
          : undefined,
    origin:
      typeof meta.origin === 'string' && meta.origin.trim() ? meta.origin.trim() : `${kind} · ${name}`,
    aliases: Array.isArray(meta.aliases)
      ? meta.aliases.filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
      : [],
    explicit: meta.explicit === true || meta.matchMode === 'explicit',
    excludePatterns: Array.isArray(meta.excludePatterns)
      ? meta.excludePatterns.filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
      : undefined,
    summary: summaryParts.join(' · ') || kind,
    detail: detailParts.join('\n') || '暂无更多记录',
    variants: variants.length > 0 ? variants : undefined,
    relations: relations.length > 0 ? relations : undefined,
    dataBindings: dataBindings.length > 0 ? dataBindings : undefined,
    timeline: timeline.length > 0 ? timeline : undefined,
    status: typeof meta.status === 'string' ? meta.status : undefined,
    generatedBy: typeof meta.generatedBy === 'string' ? meta.generatedBy : undefined,
    sourcePath,
  }
}

export function foreshadowingFromText(text: string, sourcePath?: string): Entry[] {
  const { items } = parseYamlMap(text)
  if (!Array.isArray(items)) return []
  return items.flatMap((v: unknown) => {
    if (!isRecord(v) || typeof v.title !== 'string' || !v.title.trim()) return []
    const planted = typeof v.plantedChapter === 'string' ? v.plantedChapter : ''
    const expected = typeof v.expectedResolveChapter === 'string' ? v.expectedResolveChapter : ''
    const originParts = ['伏笔台账']
    if (planted) originParts.push(`${planted} 埋设`)
    if (expected) originParts.push(`预计 ${expected} 回收`)
    return [
      {
        id: typeof v.id === 'string' ? v.id : slugId(v.title),
        branch: typeof v.branch === 'string' ? v.branch.trim() : undefined,
        name: v.title.trim(),
        kind: '伏笔',
        category: 'foreshadowing' as const,
        availableFromChapter: planted || undefined,
        summary: v.status === 'resolved' ? '已回收' : '待回收',
        status: typeof v.status === 'string' ? v.status : 'open',
        aliases: typeof v.keyword === 'string' && v.keyword.trim() ? [v.keyword.trim()] : [],
        detail:
          typeof v.description === 'string' && v.description.trim() ? v.description.trim() : v.title.trim(),
        origin: originParts.join(' · '),
        sourcePath,
      },
    ]
  })
}

/** A working copy for model-facing analysis. Keep paragraph offsets and drop the raw manuscript buffers. */
export function chapterForAssistant(chapter: Chapter): Chapter {
  const { sourceBlocks: _raw, rawEmptyBody: _empty, ...fields } = chapter
  const paragraphs = publicParagraphs(chapter.paragraphs, true)
  return {
    ...fields, header: '', paragraphs,
    refLinks: extractReferenceLinks(paragraphs),
  }
}

export function visibleProse(block: string) {
  const withoutDefs = block.replace(/^[ \t]*\[[^\]]+\]:[ \t]*\S+.*(?:\r?\n|$)/gm, '')
  return withoutAuthorNotes(withoutDefs)
    .replace(/\[@[^\]]+\]/g, '')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g,
      (_m, target:string, alias?:string) => (alias ?? target).trim())
    .replace(/!?\[([^\]]+)\](?:\[[^\]]*\]|\((?:<[^>]+>|[^()\s]*(?:\([^()]*\)[^()\s]*)*)\))/g, '$1')
    .trim()
}

export function stripCleanProse(heading: string, chapter: Chapter): string {
  const eol = chapter.eol ?? '\n'
  const cleaned = publicParagraphs(chapter.paragraphs).map(visibleProse).filter(Boolean)
    .map((block) => {
      if (/^(?:#{1,6}\s|>|\*\*\*|---|```|~~~|\$\$|\|)/.test(block)) return block
      return '　　' + block
    })
  return `${heading}${eol}${eol}${cleaned.join(eol + eol)}`
}

export function smartFormatChineseProse(paragraphs: string[]): string[] {
  // Blocks already contain the whole fence. Never carry a toggle to the next block.
  let inComment = false
  return paragraphs.map((block) => {
    const trimmed = block.trimStart()
    if (inComment || block.includes('<!--')) {
      if (block.lastIndexOf('<!--') > block.lastIndexOf('-->')) inComment = true
      else if (block.includes('-->')) inComment = false
      return block
    }
    if (/^(?:\x60{3}|~~~|\$\$|\\\[|\\begin\{|[|>#]|-{3,}\s*$|\[[^\]]+\]:|(?: {4}|\t))/.test(block))
      return block
    // Only transform prose. Markdown links/URLs, code, citations, command
    // options and inline TeX stay byte-for-byte intact.
    const spans =
      /(\x60+[^\x60]*\x60+|\$\$[\s\S]*?\$\$|\$[^$\n]*\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|!?\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])?|\[\[[^\]]+\]\]|https?:\/\/\S+|<[^>]*>|--[A-Za-z][\w-]*)/g
    return block
      .split(spans)
      .map((text, index) => {
        if (index % 2) return text
        const plain = index === 0 ? text.replace(/^[ \t\u3000]+/, '') : text
        return plain.replace(/\.{3,}/g, '……').replace(/--+/g, '——')
      })
      .join('')
  })
}

/**
 * Computes minimal single-range edit patch without splitting CRLF or UTF-16 surrogate pairs.
 */
export function patch(before: string, after: string) {
  if (before === after) return
  let start = 0
  let tail = 0
  const limit = Math.min(before.length, after.length)
  const unsafe = (s: string, n: number) =>
    n > 0 && n < s.length && (s[n - 1] === '\r' || /[\uDC00-\uDFFF]/.test(s[n]))
  while (start < limit && before[start] === after[start]) start++
  if (unsafe(before, start) || unsafe(after, start)) start--
  while (tail < limit - start && before.at(-1 - tail) === after.at(-1 - tail)) tail++
  if (unsafe(before, before.length - tail) || unsafe(after, after.length - tail)) tail--
  return { start, end: before.length - tail, text: after.slice(start, after.length - tail) }
}
