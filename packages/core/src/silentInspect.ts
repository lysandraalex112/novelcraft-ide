import { protectedParagraphs, resemblesCredential } from './authorPrivacy'
import { analyzeResearchClaims, type ResearchAuditOptions } from './researchAudit'
import { compareFindings, researchSnapshot } from './researchRevision'
import type { Chapter, Diagnostic, Entry } from './types'
import type { QuoteStyleKind, SilentCheckKind } from '../../shared/authorPresets'

export type SilentInspectionSuggestion = {
  kind: SilentCheckKind
  line: number
  fromOffset: number
  toOffset: number
  selectionText: string
  replacement?: string
  note: string
}

type Options = {
  checks: readonly SilentCheckKind[]
  quoteStyle?: QuoteStyleKind
  autoPunctuation?: boolean
  diagnostics?: readonly Diagnostic[]
  cliches?: readonly string[]
  research?: ResearchAuditOptions & { chapter: Chapter; entries: readonly Entry[] }
}

// Return unprotected intervals in UTF-16 offsets. Keep the whole link including
// a nested destination, rather than replacing punctuation in a file name.
// Ambiguous markup (an unclosed link, delimiter, etc.) gets no automatic edit.
function proseIntervals(text: string) {
  const intervals: { start: number; end: number }[] = []
  const balanced = (start: number, open: string, close: string) => {
    let depth = 0
    for (let p = start; p < text.length; p++) {
      if (text[p] === '\\') p++
      else if (text[p] === open) depth++
      else if (text[p] === close && --depth === 0) return p + 1
    }
    return -1
  }
  const token = /\x60+|\${1,2}|\\[[(]|\\.|https?:\/\/[^\s<>\u3000，。！？；]+|www\.[^\s<>\u3000，。！？；]+|<|\[/gi
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = token.exec(text))) {
    const [open] = match
    const start = match.index
    let end = token.lastIndex
    if (open === '[') {
      end = balanced(start, '[', ']')
      if (text[end] === '(') end = balanced(end, '(', ')')
      if (text[end] === '[') end = balanced(end, '[', ']')
    } else if (open === '<' || open === '\\(' || open === '\\[' || /^[\x60$]/.test(open)) {
      const close = open === '<' ? '>' : open === '\\(' ? '\\)' : open === '\\[' ? '\\]' : open
      let hit = text.indexOf(close, end)
      while (hit >= 0 && text[hit - 1] === '\\') hit = text.indexOf(close, hit + close.length)
      if (hit < 0) return []
      end = hit + close.length
    }
    if (end < 0) return []
    if (start > cursor) intervals.push({ start: cursor, end: start })
    cursor = token.lastIndex = end
  }
  if (cursor < text.length) intervals.push({ start: cursor, end: text.length })
  return intervals
}

function normalize(text: string, parts: ReturnType<typeof proseIntervals>, options: Options) {
  const reasons = new Set<string>()
  const corner = options.quoteStyle === 'corner'
  const map: Record<string, string> = corner
    ? { '“': '「', '”': '」', '‘': '『', '’': '』' }
    : { '「': '“', '」': '”', '『': '‘', '』': '’' }
  const quotes = parts.map(p => text.slice(p.start, p.end)).join('').replace(corner ? /[^“”‘’]/g : /[^「」『』]/g, '')
  const pairs: Record<string, string> = { '“': '”', '‘': '’', '「': '」', '『': '』' }
  const stack: string[] = []
  // Avoid changing a partial quotation, mismatched pairs or English apostrophes.
  const matched = quotes.length > 0 && [...quotes].every(ch => {
    if (pairs[ch]) { stack.push(pairs[ch]); return true }
    return stack.pop() === ch
  }) && stack.length === 0
  let result = ''
  let cursor = 0
  for (const { start, end } of parts) {
    result += text.slice(cursor, start)
    let part = text.slice(start, end)
    if (options.autoPunctuation !== false) {
      part = part.replace(/\.{3,}|-{2,}/g, (m: string, index: number) => {
        if (m === '...' || m === '......') {
          if (/[a-z0-9]/i.test(part[index - 1] ?? '') && /[a-z0-9]/i.test(part[index + m.length] ?? '')) return m
          reasons.add('省略号')
          return '……'
        }
        if (m === '--' && !/[a-z0-9_]/i.test(part[index + 2] ?? '') && !/[a-z0-9_]/i.test(part[index - 1] ?? '')) {
          reasons.add('破折号')
          return '——'
        }
        return m
      })
    }
    if (matched) {
      part = part.replace(/[“”‘’「」『』]/g, ch => map[ch] ?? ch)
      reasons.add('引号样式')
    }
    result += part
    cursor = end
  }
  return { result: result + text.slice(cursor), reasons: [...reasons].join('、') }
}

function checkKind(d: Diagnostic): SilentCheckKind | undefined {
  switch (d.kind) {
    case 'banned': case 'cliche': return 'cliche'
    case 'drift': return 'dataDrift'
    case 'timeline': return d.id.startsWith('timeline-overdue-') ? 'foreshadow' : 'timeline'
    case 'conflict': return 'timeline'
    default: return undefined
  }
}

function changedRange(before: readonly string[], after: readonly string[]) {
  let start = 0
  while (start < before.length && before[start] === after[start]) start++
  let end = after.length
  let previousEnd = before.length
  while (end > start && previousEnd > start && before[previousEnd - 1] === after[end - 1]) {
    end--
    previousEnd--
  }
  return { start, end, previousEnd }
}

// Manual checks pass [] as the baseline. The normal chapter linter remains the
// source of truth for the lexicon, timeline, ledger and experimental data.
export function inspectChapterSilently(before: readonly string[], after: readonly string[], options: Options) {
  const issues: SilentInspectionSuggestion[] = []
  const { start, end } = changedRange(before, after)
  if (start >= end || !options.checks.length) return issues
  const skip = protectedParagraphs(after)
  const enabled = new Set(options.checks)
  const prose = new Map<number, ReturnType<typeof proseIntervals>>()
  for (let line = start; line < end; line++) {
    const paragraph = after[line]
    if (!paragraph || paragraph === before[line] || skip.has(line) || resemblesCredential(paragraph) ||
        paragraph.length > 4000 || /^(?: {4}|\t| {0,3}[#>]| {0,3}\[[^\]]+\]:)|[\r\n]/.test(paragraph)) {
      skip.add(line)
      continue
    }
    const parts = proseIntervals(paragraph)
    prose.set(line, parts)
    if (enabled.has('punctuation') && parts.some(p => /\p{Script=Han}/u.test(paragraph.slice(p.start, p.end)))) {
      const { result, reasons } = normalize(paragraph, parts, options)
      if (result !== paragraph) {
        const selectionText = paragraph.trim()
        const fromOffset = paragraph.indexOf(selectionText)
        issues.push({
          kind: 'punctuation', line, fromOffset, toOffset: fromOffset + selectionText.length,
          selectionText, replacement: result.trim(),
          note: '仅在本机检查中文排印（' + reasons + '），未发送给助手。',
        })
      }
    }
    if (enabled.has('cliche') && options.cliches) {
      for (const phrase of options.cliches) {
        if (!phrase || phrase.length < 2) continue
        const fromOffset = paragraph.indexOf(phrase)
        if (parts.some(p => p.start <= fromOffset && p.end >= fromOffset + phrase.length)) {
          issues.push({ kind: 'cliche', line, fromOffset, toOffset: fromOffset + phrase.length, selectionText: phrase,
            note: '本段含有「' + phrase + '」，请核对是否需要换一种说法。' })
          break
        }
      }
    }
  }
  for (const diagnostic of options.diagnostics ?? []) {
    const kind = checkKind(diagnostic)
    const { line, start: fromOffset, end: toOffset, title } = diagnostic
    const paragraph = after[line]
    if (!kind || !enabled.has(kind) || (kind === 'dataDrift' && options.research) || !paragraph || skip.has(line) ||
        (kind !== 'foreshadow' && (line < start || line >= end)) || fromOffset < 0 ||
        toOffset < fromOffset || toOffset > paragraph.length || resemblesCredential(title) || resemblesCredential(paragraph)) continue
    if (kind === 'cliche' && !prose.get(line)?.some(p => p.start <= fromOffset && p.end >= toOffset)) continue
    issues.push({ kind, line, fromOffset, toOffset, selectionText: paragraph.slice(fromOffset, toOffset),
      note: title.replace(/[\r\n]+/g, ' ').slice(0, 120) })
  }
  const research = options.research
  if (enabled.has('dataDrift') && research && research.chapter.paragraphs.length === after.length &&
      after.every((p, line) => p === research.chapter.paragraphs[line])) {
    const targetLines = new Set<number>()
    for (let line = start; line < end; line++) {
      if (!skip.has(line) && after[line] !== before[line]) targetLines.add(line)
    }
    if (targetLines.size) {
      const { entries, chapter, currentBranch, allChapters } = research
      const scope = { currentBranch, allChapters, targetLines }
      const previous = before.length ? analyzeResearchClaims(researchSnapshot(chapter, [...before]), entries, scope) : []
      const next = analyzeResearchClaims(researchSnapshot(chapter, [...after]), entries, scope)
      for (const f of compareFindings(previous, next)) {
        if (f.state === 'remaining') continue
        // A legacy diagnostic can widen the jump to a literal plus its unit only
        // when the authorized source and text agree. Never forward its title,
        // replacement or evidence from an out-of-scope entry.
        const drift = f.kind === 'measurement' ? options.diagnostics?.find(d =>
          d.kind === 'drift' && d.line === f.line && d.start === f.start && d.end >= f.end &&
          after[d.line].slice(d.start, d.end) === d.excerpt && d.entryIndex !== undefined &&
          f.evidence.some(e => e.entryIndex === d.entryIndex && e.sourcePath === d.sourceFile)) : undefined
        issues.push({ kind: 'dataDrift', line: f.line, fromOffset: f.start, toOffset: drift?.end ?? f.end,
          selectionText: drift?.excerpt ?? f.quote, note: f.reason })
      }
    }
  }
  return issues.sort((a, b) => a.line - b.line)
}

export function inspectParagraphSilently(before: readonly string[], after: readonly string[], options: Options) {
  const { start, end, previousEnd } = changedRange(before, after)
  if (end !== start + 1 || previousEnd > start + 1) return
  return inspectChapterSilently(before, after, options)[0]
}
