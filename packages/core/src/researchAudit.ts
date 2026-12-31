import { publicParagraphs, resemblesCredential } from './authorPrivacy'
import { extractReferenceLinks } from './codec'
import { splitSentences } from './diff'
import { createEntryMatcher } from './matcher'
import { checkClaims, relatedMeasurements, type Report, type ResearchSource } from './researchClaims'
import { isBranchCompatible, lookupChapterRef, resolveChapterPoint, resolveChapterTimeline, type TimelineChapterInput } from './timeline'
import type { Chapter, CitationHit, Entry, EntryVariant } from './types'

export type ResearchEvidence = {
  label: string
  quote: string
  sourcePath?: string
  entryIndex?: number
}

export type ResearchFinding = {
  kind: 'source' | 'locator' | 'quotation' | 'measurement' | 'unit' | 'condition' |
        'comparison' | 'causality' | 'significance' | 'scope'
  line: number
  start: number
  end: number
  quote: string
  reason: string
  evidence: ResearchEvidence[]
}

export type ResearchAuditOptions = {
  currentBranch?: string
  allChapters?: readonly TimelineChapterInput[]
  /** Other paragraphs still set comment and code boundaries. */
  targetLines?: ReadonlySet<number>
}

type RecordRef = { entry: Entry; entryIndex: number }
const blank = (s: string) => ' '.repeat(s.length)
const key = (s?: string) => s?.trim().toLowerCase() ?? ''
const protectedText = /<!--[\s\S]*?(?:-->|$)|\x60+[^\x60\n]*\x60+|\$\$[\s\S]*?(?:\$\$|$)|\$(?:\\.|[^\n$\\])+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g
const quotation = /“[^”\n]+”|「[^」\n]+」|『[^』\n]+』|‘[^’\n]+’|"[^"\n]+"/g

function usable(entry: Entry) {
  const academic = !entry.category || ['source', 'reference', 'data', 'concept', 'proposition', 'other'].includes(entry.category)
  return academic && !!(entry.dataBindings?.length || entry.variants?.length ||
    ['source', 'reference', 'data'].includes(entry.category ?? '') || ['原典', '文献', '实验数据'].includes(entry.kind))
}

function sourceFor({ entry, entryIndex }: RecordRef, variant?: EntryVariant): ResearchSource {
  const raw = variant?.text ?? entry.detail
  const generated = entry.category === 'data' && entry.dataBindings?.some(b => b.file === entry.sourcePath)
  const text = generated || raw === '暂无更多记录' || resemblesCredential(raw) ? '' : raw.replace(protectedText, '\0').trim()
  return {
    label: [entry.name, variant?.label, variant?.locus].filter(Boolean).join(' · '),
    origin: entry.origin.replace(protectedText, '\0'),
    sourcePath: entry.sourcePath, entryIndex, text, bindings: entry.dataBindings ?? [],
    // Bibliographic metadata can identify a source, but does not establish its contents.
    summary: !variant && entry.summary !== entry.kind && !resemblesCredential(entry.summary) ? entry.summary : '',
    canQuote: !!variant || (!entry.dataBindings?.length && entry.category !== 'data'),
  }
}

function excerpts(sources: readonly ResearchSource[], kind: ResearchFinding['kind']): ResearchEvidence[] {
  const evidence: ResearchEvidence[] = []
  for (const { label, text, summary, entryIndex, sourcePath, bindings } of sources) {
    const sourceText = text || summary.replace(protectedText, '\0')
    const chunks = sourceText.split('\0').map(s => s.trim()).filter(Boolean)
    const focus = kind === 'significance' ? /检验|统计|显著|[pPα]\s*[=<>≤≥]/ :
      kind === 'causality' || kind === 'comparison' ? /对照|基线|随机|混杂/ : /\d/
    const part = chunks.find(s => focus.test(s)) ?? chunks[0]
    if (part) {
      const start = Math.max(0, part.search(focus) - 80)
      evidence.push({ label: text ? label : label + ' · 摘要', quote: part.slice(start, start + 200), entryIndex, sourcePath })
    }
    // A live scalar is a literal field value. Its unit belongs to the binding metadata.
    for (const b of bindings) {
      if (b.missingInputs?.length || !String(b.liveValue ?? '').trim() || !Number.isFinite(Number(b.liveValue)) ||
        resemblesCredential(b.key + '=' + b.liveValue)) continue
      if (bindings.length > 1 && !(kind === 'significance' && /^(?:p(?:[_-]?value|值)?|alpha|α|显著性水平)$/i.test(b.key))) continue
      evidence.push({ label: [label, b.label || b.key, b.unit].filter(Boolean).join(' · '),
        quote: String(b.liveValue), entryIndex, sourcePath: b.file })
    }
  }
  return evidence.filter(e => [e.label, e.quote, e.sourcePath].every(x => !x || (!x.includes('<!--') && !resemblesCredential(x))))
}

function locusMatches(raw: string | undefined, locator: string) {
  if (!raw) return false
  // A short locator such as B131 may omit the title in “KrV B131”, but never part of the number.
  return key(raw) === key(locator) || key(raw).endsWith(' ' + key(locator))
}

function resolveSource(ref: RecordRef, hit: CitationHit, report: Report): ResearchSource | undefined {
  const { entry } = ref
  const hashIsVariant = hit.syntax === 'reflink' && hit.locator &&
    entry.variants?.some(v => [key(v.id), key(v.label)].includes(key(hit.locator)))
  const variantId = hashIsVariant ? hit.locator : hit.variantId
  const locator = hashIsVariant ? undefined : hit.locator
  const problem = (token: string | undefined, reason: string, source?: ResearchSource) => {
    const index = token ? hit.raw.lastIndexOf(token) : -1
    report('locator', hit.start + Math.max(0, index), index >= 0 && token ? token : hit.raw, reason, source ? [source] : [])
    return undefined
  }
  let variants = entry.variants ?? []
  if (variantId) {
    const exact = variants.filter(v => [key(v.id), key(v.label)].includes(key(variantId)))
    variants = exact.length ? exact : variants.filter(v => key(v.label).startsWith(key(variantId)))
    if (!variants.length) return problem(variantId, '在当前词条里找不到所引版本，请回看版本名。')
  }
  const bindings = entry.dataBindings ?? []
  const field = locator || hit.targetKey
  const exactFields = bindings.filter(b => [b.key, b.id].some(k => k && key(k) === key(field)))
  const matched = exactFields.length ? exactFields : bindings.filter(b => b.label && key(b.label) === key(field))
  if (locator && !matched.length && ![key(entry.name), key(entry.id)].includes(key(locator))) {
    if (variants.length) {
      const located = variants.filter(v => locusMatches(v.locus, locator))
      if (!located.length) return problem(locator, '该版本没有与此定位相符的出处，请对照卷页或表号。',
        variants.length === 1 ? sourceFor(ref, variants[0]) : undefined)
      variants = located
    } else if (![entry.origin, ...entry.summary.split(' · ')].some(s => locusMatches(s, locator))) {
      return problem(locator, bindings.length ? '当前资料找不到这个数据字段。' : '现有摘录无法定位到所引卷页，请回看原文。')
    }
  }
  if (variants.length > 1) return problem(variantId, '此处可对应多个版本，请指定版本或卷页后再核对。')
  if (matched.length > 1) return problem(field, '这个标记对应多个数据字段，请核对指向的记录。')
  const result = sourceFor(ref, variants[0])
  if (matched.length) result.bindings = matched
  return result
}

function checkQuote(text: string, start: number, sources: ResearchSource[], report: Report) {
  const count = sources.reduce((n, s) => {
    const first = s.text.indexOf(text)
    return n + (first < 0 ? 0 : s.text.indexOf(text, first + 1) < 0 ? 1 : 2)
  }, 0)
  if (count === 1) return
  report('quotation', start, text, count ? '同一引文出现多次，请补足能区分位置的上下文。' :
    sources.some(s => s.text) ? '在所引版本的现有摘录中没有找到这段原话，请核对字句和版本。' :
    '当前只有条目信息，缺少可逐字核对的原文。', sources)
}

// Quote contents and citation ids must not supply the author's assertions. Preserve the
// visible value in [1.42 eV][result], along with its original UTF-16 offset.
function proseFor(line: string, hits: CitationHit[]) {
  let text = ''
  let offset = 0
  for (const hit of hits) {
    if (!hit.explicit) continue
    text += line.slice(offset, hit.start)
    const label = hit.syntax === 'reflink' ? hit.raw.slice(1, hit.raw.indexOf(']')) : ''
    text += label ? ' ' + label + blank(hit.raw.slice(1 + label.length)) : blank(hit.raw)
    offset = hit.start + hit.length
  }
  text += line.slice(offset)
  const quotes = [...text.matchAll(quotation)]
  const prose = text.replace(quotation, blank)
  return { prose, quotes }
}

function statements(prose: string, hits: CitationHit[]) {
  const sentences = splitSentences(prose.replace(/[；;\n]/g, '。'))
  // A citation after a closing full stop still belongs to that sentence.
  if (sentences.length > 1 && !sentences.at(-1)!.text.trim()) sentences[sentences.length - 2].end = sentences.pop()!.end
  const parts: Array<{ start: number; end: number }> = []
  for (const { start, end } of sentences) {
    let from = start
    let previous: CitationHit | undefined
    for (const h of hits) {
      if (!h.explicit || h.start < start || h.start >= end) continue
      if (previous) {
        const between = previous.start + previous.length
        const separator = /[，,](?=[^，,]*[\p{L}\d])/u.exec(prose.slice(between, h.start))
        if (separator) {
          const split = between + separator.index + 1
          parts.push({ start: from, end: split })
          from = split
        }
      }
      previous = h
    }
    parts.push({ start: from, end })
  }
  return parts
}

/**
 * Read-only review of an already authorized chapter and current entry snapshots.
 * An empty list means these local checks found no gap. It does not certify a paper,
 * validate an external source or establish that an interpretation is true.
 */
export function analyzeResearchClaims(
  chapter: Chapter, entries: readonly Entry[], options: ResearchAuditOptions = {},
): ResearchFinding[] {
  const timeline = resolveChapterTimeline(options.allChapters?.length ? [...options.allChapters] : [chapter])
  const point = resolveChapterPoint(timeline, chapter)
  const identified = lookupChapterRef(timeline, chapter.sourcePath || chapter.id).found
  const records: RecordRef[] = []
  entries.forEach((entry, entryIndex) => {
    if (!isBranchCompatible(entry.branch, options.currentBranch) ||
      /^(?:已?撤回|已?失效|已?撤稿|withdrawn|retracted)$/i.test(entry.status?.trim() ?? '')) return
    if (entry.availableFromChapter) {
      const available = lookupChapterRef(timeline, entry.availableFromChapter).found
      if (!identified || !available || available.narrativeIndex > point.narrativeIndex || available.storyTime > point.storyTime) return
    }
    records.push({ entry, entryIndex })
  })
  const matcher = createEntryMatcher(records.map(r => r.entry))
  const links = new Map<number, ResearchSource[]>()
  // Only an explicit, unambiguous relation may bring another record into a cited
  // statement. Such records cannot replace the cited version or its bound value.
  for (const ref of records) {
    const { entry } = ref
    if (!usable(entry) || (entry.variants?.length ?? 0) > 1) continue
    for (const rel of entry.relations ?? []) {
      if (rel.kind !== 'supports' && rel.kind !== 'contradicts') continue
      const candidates = matcher.resolveAllKeys(rel.target)
      if (candidates.length !== 1) continue
      const target = records[candidates[0]]
      if (target === ref || target.entry.variants?.length) continue
      const linked = links.get(target.entryIndex) ?? []
      linked.push({ ...sourceFor(ref, entry.variants?.[0]), relation: rel.kind })
      links.set(target.entryIndex, linked)
    }
  }
  const results: ResearchFinding[] = []
  let measurements: ResearchSource[] | undefined
  const refLinks: Record<string, string> = Object.assign(Object.create(null), chapter.refLinks)
  const paragraphs = publicParagraphs(chapter.paragraphs, true)
  if (paragraphs !== chapter.paragraphs) {
    for (const id of Object.keys(extractReferenceLinks(chapter.paragraphs))) delete refLinks[id]
    Object.assign(refLinks, extractReferenceLinks(paragraphs))
  }
  let fence = ''
  for (const [line, paragraph] of paragraphs.entries()) {
    const visible = paragraph.replace(/[^\r\n]+/g, row => {
      const marker = row.trim().match(/^(?:\x60{3,}|~{3,})/)?.[0]
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length && row.trim() === marker) fence = ''
        return blank(row)
      }
      if (marker) fence = marker
      return fence || /^\s*\[[^\]]+\]:\s*\S+/.test(row) ? blank(row) : row
    }).replace(protectedText, blank)
    if ((options.targetLines && !options.targetLines.has(line)) || !visible.trim() || resemblesCredential(visible)) continue
    const report: Report = (kind, start, text, reason, sources = []) => {
      const end = start + text.length
      if (!text.trim() || chapter.paragraphs[line].slice(start, end) !== text ||
        reason.includes('<!--') || resemblesCredential(reason)) return
      results.push({ line, start, end, quote: text, kind, reason, evidence: excerpts(sources, kind) })
    }
    const hits = matcher.scanLine(visible, refLinks).map(hit => {
      // A Markdown reference definition overrides an entry whose id happens
      // to equal the link label. Never silently fall back to the old dataset.
      if (hit.syntax !== 'reflink') return hit
      const mapped = refLinks[key(hit.targetKey)]
      if (!mapped || !mapped.includes('#')) return hit
      const [base, locator] = mapped.split('#')
      const full = matcher.resolveAllKeys(mapped)
      const targets = full.length ? full : matcher.resolveAllKeys(base)
      return { ...hit, index: targets[0] ?? -1, locator, candidateIndices: targets.length > 1 ? targets : undefined }
    })
    const { prose, quotes } = proseFor(visible, hits)
    let previous: ResearchSource[] = []
    for (const { start, end } of statements(prose, hits)) {
      const claim = prose.slice(start, end)
      const refs = hits.filter(h => h.start >= start && h.start < end)
      const explicit = refs.filter(h => h.explicit)
      const antecedent = previous
      previous = []
      const sources: ResearchSource[] = []
      for (const hit of explicit.length ? explicit : refs) {
        const record = records[hit.index]
        if (hit.candidateIndices?.length || !record) {
          if (hit.explicit && (hit.syntax === 'pandoc' || (record && usable(record.entry)) ||
            (hit.syntax === 'reflink' && /^\[[^\]]*\d/.test(hit.raw)))) {
            report('source', hit.start, hit.raw, record ? '该引文对应多个条目，请确认所指来源。' : '当前可用资料中找不到这个引用目标。')
          }
          continue
        }
        if (!usable(record.entry)) continue
        if (!hit.explicit && record.entry.variants?.length) continue
        const source = resolveSource(record, hit, report)
        if (source && !sources.some(s => s.entryIndex === source.entryIndex && s.label === source.label &&
          s.bindings[0] === source.bindings[0])) sources.push(source)
      }
      if (!sources.length && explicit.length) continue
      if (sources.length) previous = sources
      else if (/^\s*(?:这(?:一结果|组数据|些结果)?(?:表明|说明|证明|显示|意味着)|据此|由此|因此|可见)/.test(claim)) {
        sources.push(...antecedent)
      }
      if (!sources.length && /\d/.test(claim) && /组|测得|均值|平均|检验|实验|研究|样本|显著/.test(claim)) {
        measurements ??= records.filter(r => usable(r.entry) && !r.entry.variants?.length).map(r => sourceFor(r))
        const { matches, observation } = relatedMeasurements(claim, measurements)
        if (matches.length === 1) sources.push(...matches)
        else if (observation) report('source', start + observation.start, observation.raw, matches.length ?
          '有多份资料涉及这项测量，请确认所用的表格或数据字段。' : '现有资料中没有定位到对应的测量记录，请回看实验出处。', matches)
      }
      if (!sources.length) continue
      for (const q of quotes) {
        if (q.index < start || q.index >= end || !explicit.length) continue
        if (!sources.some(s => s.canQuote) && !/原文|原话|记载|引文|载曰/.test(claim)) continue
        checkQuote(q[0].slice(1, -1), q.index + 1, sources, report)
      }
      const related = sources.flatMap(s => links.get(s.entryIndex) ?? [])
        .filter(s => !sources.some(direct => direct.entryIndex === s.entryIndex))
      checkClaims(claim, sources, (kind, offset, text, reason, refs) =>
        report(kind, start + offset, text, reason, refs ?? sources), related)
    }
  }
  return results.sort((a, b) => a.line - b.line || a.start - b.start)
}
