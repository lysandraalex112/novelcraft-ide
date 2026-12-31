import { splitSentences } from './diff'
import { createEntryMatcher } from './matcher'
import type { Chapter, DataBinding, DataMetricExcludedUsage, Entry } from './types'

export type FormulaResult =
  | { ok: true; value: number }
  | { ok: false; reason: string; missing?: string[] }

const APPROX_PREFIX_RE = /(?:大约|约莫|大概|将近|差不多|几乎|不到|超过|约|近)\s*$/
const APPROX_SUFFIX_RE = /^\s*(?:左右|上下|余|多|开外|前后|来)/

const QUOTE_PAIRS: ReadonlyArray<[string, string]> = [
  ['“', '”'],
  ['「', '」'],
  ['『', '』'],
]

/**
 * Safe recursive-descent arithmetic evaluator (zero eval / Function).
 * Supports +, -, *, /, ^, unary +/-, parentheses, numbers, identifiers, and abs/sqrt/round/min/max.
 */
export function evaluateDerivedFormula(
  expr: string,
  vars: Record<string, number>,
): FormulaResult {
  const src = expr.trim()
  if (!src) return { ok: false, reason: '公式为空' }
  let pos = 0
  const missing = new Set<string>()

  const skipWs = () => {
    while (pos < src.length && /\s/.test(src[pos])) pos++
  }

  const peek = () => {
    skipWs()
    return src[pos] ?? ''
  }

  const parseIdent = (): string => {
    skipWs()
    const start = pos
    while (pos < src.length && /[A-Za-z0-9_]/.test(src[pos])) pos++
    return src.slice(start, pos)
  }

  const parseNumber = (): number => {
    skipWs()
    const m = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(pos))
    if (!m) throw new Error('无效数字')
    pos += m[0].length
    const n = Number(m[0])
    if (!Number.isFinite(n)) throw new Error('数值溢出')
    return n
  }

  const parseExpr = (): number => {
    let val = parseTerm()
    while (true) {
      const ch = peek()
      if (ch === '+') {
        pos++
        val += parseTerm()
      } else if (ch === '-') {
        pos++
        val -= parseTerm()
      } else {
        break
      }
    }
    return val
  }

  const parseTerm = (): number => {
    let val = parsePower()
    while (true) {
      const ch = peek()
      if (ch === '*') {
        pos++
        val *= parsePower()
      } else if (ch === '/') {
        pos++
        const denom = parsePower()
        if (denom === 0) {
          if (missing.size > 0) return 0
          throw new Error('除数不能为零')
        }
        val /= denom
      } else {
        break
      }
    }
    return val
  }

  const parsePower = (): number => {
    const base = parseUnary()
    if (peek() === '^') {
      pos++
      const exp = parsePower()
      return Math.pow(base, exp)
    }
    return base
  }

  const parseUnary = (): number => {
    const ch = peek()
    if (ch === '+') {
      pos++
      return parseUnary()
    }
    if (ch === '-') {
      pos++
      return -parseUnary()
    }
    return parsePrimary()
  }

  const parsePrimary = (): number => {
    const ch = peek()
    if (!ch) throw new Error('公式不完整')
    if (ch === '(') {
      pos++
      const val = parseExpr()
      if (peek() !== ')') throw new Error('括号未闭合')
      pos++
      return val
    }
    if (/[0-9.]/.test(ch)) {
      return parseNumber()
    }
    if (/[A-Za-z_]/.test(ch)) {
      const ident = parseIdent()
      if (peek() === '(') {
        pos++
        const args: number[] = []
        if (peek() !== ')') {
          args.push(parseExpr())
          while (peek() === ',') {
            pos++
            args.push(parseExpr())
          }
        }
        if (peek() !== ')') throw new Error('函数括号未闭合')
        pos++
        switch (ident) {
          case 'abs':
            if (args.length !== 1) throw new Error('abs 需要 1 个参数')
            return Math.abs(args[0])
          case 'sqrt':
            if (args.length !== 1 || args[0] < 0) throw new Error('sqrt 参数无效')
            return Math.sqrt(args[0])
          case 'round':
            if (args.length === 1) return Math.round(args[0])
            if (args.length === 2) {
              const factor = Math.pow(10, Math.round(args[1]))
              return Math.round(args[0] * factor) / factor
            }
            throw new Error('round 参数数量无效')
          case 'min':
            if (!args.length) throw new Error('min 需要参数')
            return Math.min(...args)
          case 'max':
            if (!args.length) throw new Error('max 需要参数')
            return Math.max(...args)
          default:
            throw new Error(`不支持的函数：${ident}`)
        }
      }
      if (!Object.hasOwn(vars, ident) || !Number.isFinite(vars[ident])) {
        missing.add(ident)
        return 0
      }
      return vars[ident]
    }
    throw new Error(`不支持的字符：${ch}`)
  }

  try {
    const raw = parseExpr()
    skipWs()
    if (pos < src.length) {
      return { ok: false, reason: `存在无法解析的片段：${src.slice(pos)}` }
    }
    if (missing.size > 0) {
      const list = [...missing]
      return { ok: false, reason: `缺少计算依赖：${list.join('、')}`, missing: list }
    }
    if (!Number.isFinite(raw)) {
      return { ok: false, reason: '计算结果不是有限数值' }
    }
    return { ok: true, value: Number(raw.toPrecision(12)) }
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : '公式解析失败' }
  }
}

export function isInsideDialogueOrApprox(
  sentenceText: string,
  matchIndex: number,
  matchEnd: number,
  paragraphContext?: { text: string; offset: number },
): 'dialogue' | 'approx' | null {
  const quoteText = paragraphContext ? paragraphContext.text : sentenceText
  const quoteLimit = paragraphContext ? paragraphContext.offset + matchIndex : matchIndex
  for (const [open, close] of QUOTE_PAIRS) {
    let depth = 0
    for (let i = 0; i < quoteLimit; i++) {
      if (quoteText[i] === open) depth++
      else if (quoteText[i] === close && depth > 0) depth--
    }
    if (depth > 0) return 'dialogue'
  }
  const before = sentenceText.slice(Math.max(0, matchIndex - 8), matchIndex)
  const after = sentenceText.slice(matchEnd, Math.min(sentenceText.length, matchEnd + 4))
  if (APPROX_PREFIX_RE.test(before) || APPROX_SUFFIX_RE.test(after)) {
    return 'approx'
  }
  return null
}

export function classifyDataSentenceMatch(
  sentenceText: string,
  matchIndex: number,
  matchEnd: number,
  hasExplicitBinding: boolean,
  paragraphContext?: { text: string; offset: number },
): 'bound' | 'dialogue' | 'approx' | 'unbound' {
  const excl = isInsideDialogueOrApprox(sentenceText, matchIndex, matchEnd, paragraphContext)
  if (excl) return excl
  return hasExplicitBinding ? 'bound' : 'unbound'
}

export type BoundDataUpdate = {
  chapterTitle: string
  sourcePath: string
  line: number
  start: number
  end: number
  foundText: string
  replacement: string
  bindingKey: string
  file: string
}

export type MissingDependencyNotice = {
  entryName: string
  file: string
  key: string
  formula: string
  missingInputs: string[]
  resolvedInputs: Record<string, number>
}

export function planBoundDataUpdates(
  chapters: Chapter[],
  entries: Entry[],
): {
  updates: BoundDataUpdate[]
  excluded: DataMetricExcludedUsage[]
  missingDependencies: MissingDependencyNotice[]
} {
  const updates: BoundDataUpdate[] = []
  const excluded: DataMetricExcludedUsage[] = []
  const missingDependencies: MissingDependencyNotice[] = []
  const seenUpdateKeys = new Set<string>()
  const seenExcludedKeys = new Set<string>()
  const matcher = createEntryMatcher(entries)

  for (const entry of entries) {
    for (const binding of entry.dataBindings ?? []) {
      if (binding.missingInputs?.length) {
        missingDependencies.push({
          entryName: entry.name,
          file: binding.file,
          key: binding.key,
          formula: binding.formula ?? '',
          missingInputs: binding.missingInputs,
          resolvedInputs: binding.resolvedInputs ?? {},
        })
      }
    }
  }

  const checkBindingInSentence = (
    ch: Chapter,
    line: number,
    para: string,
    sent: { text: string; start: number; end: number },
    binding: DataBinding,
    hasExplicitBinding: boolean,
  ) => {
    if (binding.missingInputs?.length) return
    const expectedRaw = binding.liveValue ?? binding.value
    if (expectedRaw === undefined) return
    const expectedNum = typeof expectedRaw === 'number' ? expectedRaw : Number(expectedRaw)
    if (!Number.isFinite(expectedNum)) return
    const tolerance = binding.tolerance ?? 1e-6
    const unitEsc = binding.unit ? binding.unit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : ''
    const masked = sent.text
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
      if (!Number.isFinite(foundNum) || Math.abs(foundNum - expectedNum) <= tolerance) continue
      const cls = classifyDataSentenceMatch(sent.text, m.index, m.index + m[0].length, hasExplicitBinding, {
        text: para,
        offset: sent.start,
      })
      const absStart = sent.start + m.index
      const absEnd = absStart + m[0].length
      const unitSuffix = m[2] ?? (binding.unit ? ` ${binding.unit}` : '')
      const dedupeKey = JSON.stringify([ch.sourcePath ?? ch.id, line, absStart, absEnd, binding.file, binding.key])
      if (cls === 'bound') {
        if (seenUpdateKeys.has(dedupeKey)) continue
        seenUpdateKeys.add(dedupeKey)
        updates.push({
          chapterTitle: ch.title,
          sourcePath: ch.sourcePath ?? ch.id,
          line,
          start: absStart,
          end: absEnd,
          foundText: sent.text.slice(m.index, m.index + m[0].length),
          replacement: `${expectedRaw}${unitSuffix}`,
          bindingKey: binding.key,
          file: binding.file,
        })
      } else {
        if (seenExcludedKeys.has(dedupeKey)) continue
        seenExcludedKeys.add(dedupeKey)
        excluded.push({
          file: binding.file,
          bindingKey: binding.key,
          chapterTitle: ch.title,
          sourcePath: ch.sourcePath ?? ch.id,
          line,
          excerpt: sent.text,
          reason: cls,
        })
      }
    }
  }

  for (const ch of chapters) {
    ch.paragraphs.forEach((para, line) => {
      if (!para.trim() || /^[ \t]{0,3}\[[^\]]+\]:[ \t]*\S+/.test(para.trim())) return
      const hits = matcher.scanLine(para, ch.refLinks)
      const dataHits = hits.filter((h) => h.index >= 0 && (entries[h.index]?.dataBindings?.length ?? 0) > 0)
      if (!dataHits.length) return
      for (const sent of splitSentences(para)) {
        for (const h of dataHits) {
          // Allow citations placed immediately after a sentence-ending closing quote (`。” [@id]`)
          if (h.start < sent.start || h.start >= sent.end) {
            const between = para.slice(sent.end, h.start)
            if (!(h.start >= sent.end && /^[ \t]*$/.test(between))) continue
          }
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
            const explicit = h.explicit && !h.broken && !h.candidateIndices?.length &&
              (entry.dataBindings?.length === 1 || (!!binding.id && h.locator === binding.id) || h.locator === binding.key)
            checkBindingInSentence(ch, line, para, sent, binding, explicit)
          }
        }
      }
    })
  }

  return { updates, excluded, missingDependencies }
}
