import { publicParagraphs } from './authorPrivacy'
import { isInsideDialogueOrApprox } from './derivedData'
import { visibleProse } from './codec'
import { displayEquation } from './latex'
import { splitSentences, segmentWords } from './diff'
import { createEntryMatcher, type EntryMatcher } from './matcher'
import type { Chapter, DataBinding, Diagnostic, Entry, WordStats } from './types'

export type LexiconConfig = {
  bannedWords?: string[]
  aiCliches?: { phrase: string; hint?: string }[]
  checkRepetition?: boolean
}

const DEFAULT_AI_CLICHES: { phrase: string; hint: string }[] = [
  { phrase: '嘴角勾起一抹不易察觉的弧度', hint: '常见 AI 套话，建议改为具体神态或手部微动作' },
  { phrase: '眼中闪过一丝不易察觉', hint: '常见 AI 套话，建议直接描写目光落点或动作停顿' },
  { phrase: '空气仿佛在这一刻凝固', hint: '高频陈词，建议用环境声响（风声/呼吸/器物声）衬托安静' },
  { phrase: '心中掀起了惊涛骇浪', hint: '抽象套话，建议改为生理或动作细节表现震惊' },
  { phrase: '不禁陷入了沉思', hint: '平淡套话，建议直接切入人物看到的线索或内心判断' },
  { phrase: '总而言之，综上所述', hint: '冗余过渡词，学术/论述文直接给出核心结论更有力' },
]

const REPETITION_STOPWORDS = new Set([
  '一个',
  '没有',
  '什么',
  '已经',
  '自己',
  '他们',
  '我们',
  '这个',
  '那个',
  '因为',
  '所以',
  '但是',
  '如果',
  '可以',
  '就是',
  '不是',
  '只是',
  '还是',
  '一样',
  '起来',
  '出来',
  '进去',
  '下来',
  '过来',
  '看着',
  '说道',
])

export function computeWordStats(paragraphs: string[]): WordStats {
  let hanChars = 0
  let platformChars = 0
  let totalChars = 0
  let nonEmptyParagraphs = 0
  let dialogueChars = 0

  for (const raw of publicParagraphs(paragraphs)) {
    const clean = visibleProse(raw)
    if (!clean.trim()) continue
    nonEmptyParagraphs++
    totalChars += clean.replace(/\s+/g, '').length
    const han = clean.match(/\p{Script=Han}/gu)?.length ?? 0
    const punct = clean.match(/[\u3000-\u303F\uFF00-\uFFEF“”‘’—…]/g)?.length ?? 0
    const asciiTokens = clean.match(/[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*/g)?.length ?? 0
    hanChars += han
    platformChars += han + punct + asciiTokens

    const quotes = clean.match(/“[^”]*”|「[^」]*」/g)
    if (quotes) {
      for (const q of quotes) dialogueChars += q.length
    }
  }

  const dialogueRatio =
    totalChars > 0 ? Math.min(1, Math.round((dialogueChars / totalChars) * 100) / 100) : 0
  const readingMinutes = Math.max(1, Math.ceil(Math.max(hanChars, platformChars) / 450))

  return {
    hanChars,
    platformChars,
    totalChars,
    paragraphs: nonEmptyParagraphs,
    dialogueRatio,
    readingMinutes,
  }
}

function checkDataBindingDriftInSentence(
  sentence: { text: string; start: number; end: number },
  line: number,
  entry: Entry,
  entryIndex: number,
  binding: DataBinding,
  para?: string,
): Diagnostic | null {
  const expectedRaw = binding.liveValue ?? binding.value
  if (expectedRaw === undefined) return null
  const expectedNum = typeof expectedRaw === 'number' ? expectedRaw : Number(expectedRaw)
  if (!Number.isFinite(expectedNum)) return null

  const tolerance = binding.tolerance ?? 1e-6
  const unitEsc = binding.unit ? binding.unit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : ''
  // Match numeric literal (preferably followed by unit if unit is defined, avoiding citation IDs like 300k inside [@...])
  const masked = sentence.text
    .replace(/<!--[\s\S]*?(?:-->|$)/g, (s) => ' '.repeat(s.length))
    .replace(/\[@[^\]]+\]/g, (s) => ' '.repeat(s.length))
    .replace(/\]\[[^\]]+\]/g, (s) => ' '.repeat(s.length))
    .replace(/\[\[[^\]]+\]\]/g, (s) => ' '.repeat(s.length))

  const numRegex = unitEsc
    ? new RegExp(`([+-]?(?:\\d+\\.\\d+|\\d+))(\\s*${unitEsc})`, 'g')
    : /([+-]?\d+\.\d+)/g

  let m: RegExpExecArray | null
  while ((m = numRegex.exec(masked)) !== null) {
    const foundNum = Number(m[1])
    if (!Number.isFinite(foundNum)) continue
    if (
      isInsideDialogueOrApprox(
        sentence.text,
        m.index,
        m.index + m[0].length,
        para !== undefined ? { text: para, offset: sentence.start } : undefined,
      )
    )
      continue
    if (Math.abs(foundNum - expectedNum) > tolerance) {
      const fullMatchStart = sentence.start + m.index
      const fullMatchEnd = fullMatchStart + m[0].length
      const unitSuffix = m[2] ?? (binding.unit ? ` ${binding.unit}` : '')
      const replacement = `${expectedRaw}${unitSuffix}`
      const delta = foundNum - expectedNum
      const sign = delta > 0 ? '+' : ''
      return {
        id: `drift-${line}-${fullMatchStart}`,
        kind: 'drift',
        severity: 'warning',
        line,
        start: fullMatchStart,
        end: fullMatchEnd,
        excerpt: sentence.text.slice(m.index, m.index + m[0].length),
        title: `数值漂移 · ${binding.label ?? binding.key}`,
        message: `正文写作 ${m[0].trim()}，实盘文件 ${binding.file} 最新值为 ${expectedRaw}${binding.unit ? ' ' + binding.unit : ''}（偏差 ${sign}${Number(delta.toPrecision(3))}）。`,
        replacement,
        entryIndex,
        sourceFile: binding.file,
      }
    }
  }
  return null
}

const SEVERITY_RANK = { error: 0, warning: 1, info: 2 } as const

function reindexDiagnostic(d: Diagnostic, line: number): Diagnostic {
  if (d.line === line) return d
  const id = d.id.replace(/^([a-z-]+-)\d+(-.*)$/, `$1${line}$2`)
  return { ...d, id, line }
}

function lintSingleParagraph(
  para: string,
  line: number,
  matcher: EntryMatcher,
  refLinks: Record<string, string> | undefined,
  entries: Entry[],
  banned: string[],
  cliches: { phrase: string; hint?: string }[],
  checkRepetition: boolean,
): { diagnostics: Diagnostic[]; hasRefLinkSyntax: boolean } {
  const diagnostics: Diagnostic[] = []
  const hasRefLinkSyntax = /\[[^\]]+\]\[[^\]]+\]/.test(para)

  // 1. Author notes in this paragraph
  const noteRegex = /<!--\s*@note:\s*([\s\S]*?)\s*-->/g
  let nm: RegExpExecArray | null
  while ((nm = noteRegex.exec(para)) !== null) {
    diagnostics.push({
      id: `note-${line}-${nm.index}`,
      kind: 'note',
      severity: 'info',
      line,
      start: nm.index,
      end: nm.index + nm[0].length,
      excerpt: nm[0],
      title: '作者批注',
      message: nm[1].trim(),
    })
  }

  const trimmed = para.trim()
  if (displayEquation(trimmed) || /^(?:\x60{3}|~~~)/.test(trimmed)) {
    return { diagnostics, hasRefLinkSyntax }
  }
  if (!trimmed || /^[ \t]{0,3}\[[^\]]+\]:[ \t]*\S+/.test(trimmed)) {
    return { diagnostics, hasRefLinkSyntax }
  }

  const hits = matcher.scanLine(para, refLinks)

  // 2. Broken citations or missing variants
  for (const hit of hits) {
    if (hit.broken) {
      const hint = hit.suggestion ? `，是否指「${hit.suggestion}」？` : '，请核对词条或数据文件是否存在。'
      const replacement =
        hit.suggestion && hit.targetKey ? hit.raw.replace(hit.targetKey, hit.suggestion) : undefined
      diagnostics.push({
        id: `broken-${line}-${hit.start}`,
        kind: 'broken-ref',
        severity: 'error',
        line,
        start: hit.start,
        end: hit.start + hit.length,
        excerpt: hit.raw,
        title: `引用未找到 · ${hit.targetKey ?? hit.raw}`,
        message:
          hit.index >= 0 && hit.variantId
            ? `词条「${entries[hit.index].name}」中不存在版本「${hit.variantId}」${hint}`
            : `未找到引用目标「${hit.targetKey ?? hit.raw}」${hint}`,
        replacement,
        entryIndex: hit.index >= 0 ? hit.index : undefined,
      })
    }
  }

  // 3. Data-binding numeric drift verification per sentence
  const dataHits = hits.filter((h) => h.index >= 0 && (entries[h.index]?.dataBindings?.length ?? 0) > 0)
  if (dataHits.length > 0) {
    const sentences = splitSentences(para)
    const seenDriftKeys = new Set<string>()
    for (const sent of sentences) {
      for (const h of dataHits) {
        if (h.start < sent.start || h.start >= sent.end) continue
        const entry = entries[h.index]
        for (const binding of entry.dataBindings ?? []) {
          if (
            h.locator &&
            h.locator !== entry.id &&
            h.locator !== entry.name &&
            binding.key !== h.locator &&
            binding.id !== h.locator
          ) {
            continue
          }
          const drift = checkDataBindingDriftInSentence(sent, line, entry, h.index, binding, para)
          if (drift) {
            const dk = JSON.stringify([drift.line, drift.start, drift.end, binding.file, binding.key])
            if (seenDriftKeys.has(dk)) continue
            seenDriftKeys.add(dk)
            diagnostics.push(drift)
          }
        }
      }
    }
  }

  // 4. Banned words
  for (const word of banned) {
    let idx = para.indexOf(word)
    while (idx >= 0) {
      diagnostics.push({
        id: `banned-${line}-${idx}`,
        kind: 'banned',
        severity: 'error',
        line,
        start: idx,
        end: idx + word.length,
        excerpt: word,
        title: `敏感/禁用词 · ${word}`,
        message: `命中工作区词表禁用词「${word}」，建议替换后再发布。`,
      })
      idx = para.indexOf(word, idx + word.length)
    }
  }

  // 5. High-frequency AI cliches
  for (const item of cliches) {
    const idx = para.indexOf(item.phrase)
    if (idx >= 0) {
      diagnostics.push({
        id: `cliche-${line}-${idx}`,
        kind: 'cliche',
        severity: 'warning',
        line,
        start: idx,
        end: idx + item.phrase.length,
        excerpt: item.phrase,
        title: '高频套话提示',
        message: item.hint ?? `「${item.phrase}」偏套路化，建议改写为具体细节。`,
      })
    }
  }

  // 6. Optional same-paragraph excessive word repetition (>= 4 times in one paragraph)
  if (checkRepetition && para.length >= 60) {
    const counts = new Map<string, { count: number; firstStart: number }>()
    let offset = 0
    for (const token of segmentWords(para)) {
      if (
        token.length >= 2 &&
        /\p{Script=Han}{2,}/u.test(token) &&
        !REPETITION_STOPWORDS.has(token) &&
        !hits.some((h) => offset >= h.start && offset < h.start + h.length)
      ) {
        const prev = counts.get(token)
        if (prev) prev.count++
        else counts.set(token, { count: 1, firstStart: offset })
      }
      offset += token.length
    }
    for (const [word, info] of counts) {
      if (info.count >= 4) {
        diagnostics.push({
          id: `rep-${line}-${info.firstStart}`,
          kind: 'repetition',
          severity: 'info',
          line,
          start: info.firstStart,
          end: info.firstStart + word.length,
          excerpt: word,
          title: `同段复词 · ${word}`,
          message: `「${word}」在本段重复出现 ${info.count} 次，可酌情删省或换用近义表达。`,
        })
        break
      }
    }
  }

  return { diagnostics, hasRefLinkSyntax }
}

function serializeRefLinks(refLinks?: Record<string, string>): string {
  if (!refLinks) return ''
  const keys = Object.keys(refLinks)
  if (keys.length === 0) return ''
  keys.sort()
  return keys.map((k) => `${k}=${refLinks[k]}`).join('\n')
}

function serializeLexicon(config: LexiconConfig): string {
  const banned = (config.bannedWords ?? []).filter((w) => w.trim().length > 0)
  const cliches = config.aiCliches ?? DEFAULT_AI_CLICHES
  return `${config.checkRepetition !== false ? '1' : '0'}|${banned.join('\u0001')}|${cliches
    .map((c) => `${c.phrase}:${c.hint ?? ''}`)
    .join('\u0001')}`
}

type CachedParaLint = {
  text: string
  hasRefLinkSyntax: boolean
  diagnostics: Diagnostic[]
}

/**
 * Per-paragraph incremental linter:
 * - Edits inside paragraph k only rescan paragraph k (prefix/suffix paragraphs reuse cached results).
 * - Changes to `[id]: target` reference definitions additionally rescan only dependent paragraphs using `[...][...]`.
 */
export class IncrementalChapterLinter {
  private entriesRef: Entry[] | null = null
  private matcher: EntryMatcher | null = null
  private configSig = ''
  private refLinksSig = ''
  private cache: CachedParaLint[] = []
  public lastScannedParagraphs = 0

  public reset() {
    this.cache = []
    this.lastScannedParagraphs = 0
  }

  public lint(chapter: Chapter, entries: Entry[], config: LexiconConfig = {}): Diagnostic[] {
    const cliches = config.aiCliches ?? DEFAULT_AI_CLICHES
    const banned = (config.bannedWords ?? []).filter((w) => w.trim().length > 0)
    const checkRepetition = config.checkRepetition !== false
    const nextConfigSig = serializeLexicon(config)
    const nextRefSig = serializeRefLinks(chapter.refLinks)

    const entriesChanged = this.entriesRef !== entries
    const configChanged = this.configSig !== nextConfigSig
    const refLinksChanged = this.refLinksSig !== nextRefSig

    if (entriesChanged || !this.matcher) {
      this.entriesRef = entries
      this.matcher = createEntryMatcher(entries)
    }

    const paragraphs = chapter.paragraphs
    const nextCache: CachedParaLint[] = new Array(paragraphs.length)
    let scanned = 0

    if (entriesChanged || configChanged || this.cache.length === 0) {
      for (let i = 0; i < paragraphs.length; i++) {
        const res = lintSingleParagraph(
          paragraphs[i],
          i,
          this.matcher,
          chapter.refLinks,
          entries,
          banned,
          cliches,
          checkRepetition,
        )
        nextCache[i] = { text: paragraphs[i], ...res }
        scanned++
      }
    } else {
      const old = this.cache
      const minLen = Math.min(old.length, paragraphs.length)
      let prefix = 0
      while (prefix < minLen && old[prefix].text === paragraphs[prefix]) prefix++
      let suffix = 0
      while (
        suffix < minLen - prefix &&
        old[old.length - 1 - suffix].text === paragraphs[paragraphs.length - 1 - suffix]
      ) {
        suffix++
      }

      // Reuse unchanged prefix (unless refLinks changed and this paragraph depends on refLinks)
      for (let i = 0; i < prefix; i++) {
        const cached = old[i]
        if (refLinksChanged && cached.hasRefLinkSyntax) {
          const res = lintSingleParagraph(
            paragraphs[i],
            i,
            this.matcher,
            chapter.refLinks,
            entries,
            banned,
            cliches,
            checkRepetition,
          )
          nextCache[i] = { text: paragraphs[i], ...res }
          scanned++
        } else {
          nextCache[i] = cached
        }
      }

      // Scan changed middle slice
      const midEnd = paragraphs.length - suffix
      for (let i = prefix; i < midEnd; i++) {
        const res = lintSingleParagraph(
          paragraphs[i],
          i,
          this.matcher,
          chapter.refLinks,
          entries,
          banned,
          cliches,
          checkRepetition,
        )
        nextCache[i] = { text: paragraphs[i], ...res }
        scanned++
      }

      // Reuse unchanged suffix (reindexing line numbers only if paragraph count shifted)
      const shift = paragraphs.length - old.length
      for (let k = 0; k < suffix; k++) {
        const newIdx = paragraphs.length - suffix + k
        const oldIdx = old.length - suffix + k
        const cached = old[oldIdx]
        if (refLinksChanged && cached.hasRefLinkSyntax) {
          const res = lintSingleParagraph(
            paragraphs[newIdx],
            newIdx,
            this.matcher,
            chapter.refLinks,
            entries,
            banned,
            cliches,
            checkRepetition,
          )
          nextCache[newIdx] = { text: paragraphs[newIdx], ...res }
          scanned++
        } else if (shift === 0 || cached.diagnostics.length === 0) {
          nextCache[newIdx] = cached
        } else {
          nextCache[newIdx] = {
            text: cached.text,
            hasRefLinkSyntax: cached.hasRefLinkSyntax,
            diagnostics: cached.diagnostics.map((d) => reindexDiagnostic(d, newIdx)),
          }
        }
      }
    }

    this.configSig = nextConfigSig
    this.refLinksSig = nextRefSig
    this.cache = nextCache
    this.lastScannedParagraphs = scanned

    const diagnostics: Diagnostic[] = []
    for (const item of nextCache) {
      if (item.diagnostics.length) diagnostics.push(...item.diagnostics)
    }
    diagnostics.sort(
      (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.line - b.line || a.start - b.start,
    )
    return diagnostics
  }
}

/**
 * 0-Token deterministic verification engine covering:
 * - Broken citations / missing variants (`broken-ref`)
 * - Live simulation / experiment numeric drift (`drift`)
 * - Banned words (`banned`) & AI cliches (`cliche`)
 * - Excessive same-paragraph word repetition (`repetition`)
 * - Author inline annotations (`note`)
 */
export function lintChapter(chapter: Chapter, entries: Entry[], config: LexiconConfig = {}): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const matcher = createEntryMatcher(entries)
  const cliches = config.aiCliches ?? DEFAULT_AI_CLICHES
  const banned = (config.bannedWords ?? []).filter((w) => w.trim().length > 0)
  const checkRepetition = config.checkRepetition !== false

  chapter.paragraphs.forEach((para, line) => {
    const res = lintSingleParagraph(
      para,
      line,
      matcher,
      chapter.refLinks,
      entries,
      banned,
      cliches,
      checkRepetition,
    )
    if (res.diagnostics.length) diagnostics.push(...res.diagnostics)
  })

  diagnostics.sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.line - b.line || a.start - b.start,
  )
  return diagnostics
}
