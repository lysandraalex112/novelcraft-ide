import { entryUniqueKey, normalizeBookPath } from './bookIndex'
import { chapterFromText, entryFromText, withParagraphs } from './codec'
import { diffWordTokens } from './diff'
import { displayEquation } from './latex'
import { createEntryMatcher } from './matcher'
import { updateFrontmatterScalar } from './yaml'
import type {
  Chapter,
  Entry,
  RenameAppliedSpan,
  RenameFileGroup,
  RenameFileSnapshot,
  RenameOccurrence,
  RenameOccurrenceKind,
  RenamePlan,
  RenameUndoConflict,
} from './types'

type TextRange = { start: number; end: number }

type BlockMaskState = {
  inHtmlComment: boolean
  fenceChar: '`' | '~' | null
  fenceLen: number
  mathDelim: '$$' | '\\[' | null
}

function createBlockMaskState(): BlockMaskState {
  return { inHtmlComment: false, fenceChar: null, fenceLen: 0, mathDelim: null }
}

function insideMasked(start: number, end: number, masked: TextRange[]): boolean {
  return masked.some((r) => start < r.end && end > r.start)
}

function isEscaped(text: string, index: number): boolean {
  let slashes = 0
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) slashes++
  return slashes % 2 === 1
}

/**
 * Scans inline code spans first so comment/math/link syntax inside backticks never alters outer state.
 */
function findInlineCodeRanges(para: string): TextRange[] {
  const ranges: TextRange[] = []
  let i = 0
  while (i < para.length) {
    if (para[i] === '`' && !isEscaped(para, i)) {
      let ticks = 1
      while (i + ticks < para.length && para[i + ticks] === '`') ticks++
      const closeMarker = '`'.repeat(ticks)
      let search = i + ticks
      let found = -1
      while (search < para.length) {
        const idx = para.indexOf(closeMarker, search)
        if (idx < 0) break
        const beforeOk = idx === 0 || para[idx - 1] !== '`'
        const afterOk = idx + ticks >= para.length || para[idx + ticks] !== '`'
        if (beforeOk && afterOk && !para.slice(i + ticks, idx).includes('\n')) {
          found = idx
          break
        }
        search = idx + 1
      }
      if (found >= 0) {
        ranges.push({ start: i, end: found + ticks })
        i = found + ticks
        continue
      }
      i += ticks
      continue
    }
    i++
  }
  return ranges
}

/**
 * Scans Markdown link/image destinations `](url_or_path "title")`, masking everything inside `(...)`
 * while keeping the visible `[label]` editable.
 */
function findMarkdownDestinationRanges(para: string, protectedRanges: TextRange[]): TextRange[] {
  const ranges: TextRange[] = []
  let i = 0
  while (i < para.length - 1) {
    if (para[i] === ']' && para[i + 1] === '(' && !isEscaped(para, i) && !insideMasked(i, i + 2, protectedRanges)) {
      const openIdx = i + 1
      let j = openIdx + 1
      let depth = 1
      let inAngle = false
      while (j < para.length && depth > 0) {
        const ch = para[j]
        if (ch === '\n') break
        if (ch === '\\') {
          j += 2
          continue
        }
        if (ch === '<' && j === openIdx + 1) inAngle = true
        else if (ch === '>' && inAngle) inAngle = false
        else if (!inAngle && ch === '(') depth++
        else if (!inAngle && ch === ')') depth--
        j++
      }
      if (depth === 0) {
        ranges.push({ start: openIdx, end: j })
        i = j
        continue
      }
    }
    i++
  }
  return ranges
}

/**
 * Masks all non-prose constructs within a paragraph while updating cross-paragraph block state:
 * - Cross-blank-line HTML comments (`<!-- ...` across blank lines `... -->`)
 * - Fenced code blocks (` ``` ` / `~~~`) & inline backtick code spans
 * - LaTeX display & inline equations (`$$...$$`, `\[...\]`, `\(...\)`, `$...$`, including multi-paragraph `$$` / `\[`)
 * - Markdown link/image destination URLs & file paths `](...)`, autolinks `<https://...>`, bare URLs & file paths
 */
function maskParagraphWithState(para: string, state: BlockMaskState): { skipWhole: boolean; ranges: TextRange[] } {
  const trimmed = para.trim()

  // 1. Cross-paragraph fenced code block tracking
  if (state.fenceChar) {
    const closeRe = new RegExp(`^[ \\t]{0,3}${state.fenceChar}{${state.fenceLen},}[ \\t]*$`, 'm')
    if (closeRe.test(para)) {
      state.fenceChar = null
      state.fenceLen = 0
    }
    return { skipWhole: true, ranges: [{ start: 0, end: para.length }] }
  }
  const fenceOpen = para.match(/^[ \t]{0,3}(`{3,}|~{3,})/)
  if (fenceOpen) {
    const marker = fenceOpen[1]
    const ch = marker[0] as '`' | '~'
    const len = marker.length
    const lines = para.split('\n')
    const closeRe = new RegExp(`^[ \\t]{0,3}${ch}{${len},}[ \\t]*$`)
    const closedInside = lines.slice(1).some((l) => closeRe.test(l))
    if (!closedInside) {
      state.fenceChar = ch
      state.fenceLen = len
    }
    return { skipWhole: true, ranges: [{ start: 0, end: para.length }] }
  }

  // 2. Cross-paragraph display math tracking (`$$` or `\[` ... `\]`)
  if (state.mathDelim) {
    const closeToken = state.mathDelim === '$$' ? '$$' : '\\]'
    const closeIdx = para.indexOf(closeToken)
    if (closeIdx < 0) {
      return { skipWhole: true, ranges: [{ start: 0, end: para.length }] }
    }
    state.mathDelim = null
    // Mask through closeToken and continue scanning any prose after it on the same paragraph
    const afterCloseStart = closeIdx + closeToken.length
    const rest = maskParagraphWithState(para.slice(afterCloseStart), state)
    return {
      skipWhole: false,
      ranges: [
        { start: 0, end: afterCloseStart },
        ...rest.ranges.map((r) => ({ start: r.start + afterCloseStart, end: r.end + afterCloseStart })),
      ],
    }
  }

  if (displayEquation(trimmed)) {
    return { skipWhole: true, ranges: [{ start: 0, end: para.length }] }
  }

  const ranges: TextRange[] = []
  const codeRanges = findInlineCodeRanges(para)
  ranges.push(...codeRanges)

  // 3. Cross-paragraph & inline HTML comments (`<!-- ... -->`)
  let pos = 0
  while (pos < para.length) {
    if (state.inHtmlComment) {
      const closeIdx = para.indexOf('-->', pos)
      if (closeIdx < 0) {
        ranges.push({ start: pos, end: para.length })
        return { skipWhole: pos === 0, ranges }
      }
      ranges.push({ start: pos, end: closeIdx + 3 })
      state.inHtmlComment = false
      pos = closeIdx + 3
      continue
    }
    const openIdx = para.indexOf('<!--', pos)
    if (openIdx < 0) break
    if (insideMasked(openIdx, openIdx + 4, codeRanges)) {
      pos = openIdx + 4
      continue
    }
    const closeIdx = para.indexOf('-->', openIdx + 4)
    if (closeIdx < 0) {
      ranges.push({ start: openIdx, end: para.length })
      state.inHtmlComment = true
      break
    }
    ranges.push({ start: openIdx, end: closeIdx + 3 })
    pos = closeIdx + 3
  }

  // 4. Inline & opening display math (`\[...\]`, `$$...$$`, `\(...\)`, `$...$`)
  const mathPatterns: Array<{ re: RegExp; multiDelim?: '$$' | '\\[' }> = [
    { re: /(?<!\\)\\\[[\s\S]*?(?<!\\)\\\]/g },
    { re: /(?<!\\)\$\$[\s\S]*?(?<!\\)\$\$/g },
    { re: /(?<!\\)\\\([\s\S]*?(?<!\\)\\\)/g },
    { re: /(?<![\\$])\$(?!\$|\s)[^$\n]+?(?<![\s\\])\$(?!\$)/g },
  ]
  for (const { re } of mathPatterns) {
    let m: RegExpExecArray | null
    while ((m = re.exec(para)) !== null) {
      if (!insideMasked(m.index, m.index + m[0].length, ranges)) {
        ranges.push({ start: m.index, end: m.index + m[0].length })
      }
    }
  }

  // Detect unclosed multi-paragraph `\[` or `$$` opening after masking closed equations
  let scanIdx = 0
  while (scanIdx < para.length) {
    if (para.startsWith('\\[', scanIdx) && !isEscaped(para, scanIdx) && !insideMasked(scanIdx, scanIdx + 2, ranges)) {
      ranges.push({ start: scanIdx, end: para.length })
      state.mathDelim = '\\['
      break
    }
    if (para.startsWith('$$', scanIdx) && !isEscaped(para, scanIdx) && !insideMasked(scanIdx, scanIdx + 2, ranges)) {
      ranges.push({ start: scanIdx, end: para.length })
      state.mathDelim = '$$'
      break
    }
    scanIdx++
  }

  // 5. Markdown link/image destination URLs & file paths `](...)`
  ranges.push(...findMarkdownDestinationRanges(para, ranges))

  // 6. Autolinks `<https://...>`, bare URLs `https?://...` / `file://...`, and bare relative/Windows file paths
  const urlAndPathPatterns = [
    /<(?:https?|ftp|file|mailto):[^>\s]+>/gi,
    /(?:https?|ftp|file):\/\/[^\s<>()[\]"'，。！？；：]+/gi,
    /(?<![A-Za-z0-9_])(?:[A-Za-z]:\\|\.\.?\/|[A-Za-z0-9_.-]+\/)[^\s<>()[\]"'，。！？；：]+/g,
  ]
  for (const re of urlAndPathPatterns) {
    let m: RegExpExecArray | null
    while ((m = re.exec(para)) !== null) {
      if (!insideMasked(m.index, m.index + m[0].length, ranges)) {
        ranges.push({ start: m.index, end: m.index + m[0].length })
      }
    }
  }

  return { skipWhole: false, ranges }
}

function excerptAround(para: string, start: number, end: number, radius = 16): { before: string; after: string } {
  const bStart = Math.max(0, start - radius)
  const aEnd = Math.min(para.length, end + radius)
  return {
    before: (bStart > 0 ? '…' : '') + para.slice(bStart, start),
    after: para.slice(end, aEnd) + (aEnd < para.length ? '…' : ''),
  }
}

/**
 * Computes exact replaceable slice inside a matched citation token so unique-ID syntax
 * (`[@char-lin]`, `[[char-lin|林风]]`) never breaks while visible prose & labels update cleanly.
 */
function resolveReplaceableSpan(
  para: string,
  hit: { start: number; length: number; syntax: string; raw: string },
  oldName: string,
  aliases: string[],
): { start: number; end: number; matched: string; isAlias: boolean } | null {
  if (hit.syntax === 'pandoc') {
    return null
  }
  if (hit.syntax === 'wikilink') {
    const inner = hit.raw.slice(2, -2)
    const pipeIdx = inner.indexOf('|')
    if (pipeIdx > 0) {
      const displayStart = hit.start + 2 + pipeIdx + 1
      const displayEnd = hit.start + hit.length - 2
      const displayText = para.slice(displayStart, displayEnd)
      if (displayText === oldName) {
        return { start: displayStart, end: displayEnd, matched: displayText, isAlias: false }
      }
      if (aliases.includes(displayText)) {
        return { start: displayStart, end: displayEnd, matched: displayText, isAlias: true }
      }
      return null
    }
    const hashIdx = inner.indexOf('#')
    const targetStart = hit.start + 2
    const targetEnd = hashIdx > 0 ? targetStart + hashIdx : hit.start + hit.length - 2
    const targetText = para.slice(targetStart, targetEnd)
    if (targetText === oldName) {
      return { start: targetStart, end: targetEnd, matched: targetText, isAlias: false }
    }
    if (aliases.includes(targetText)) {
      return { start: targetStart, end: targetEnd, matched: targetText, isAlias: true }
    }
    return null
  }
  if (hit.syntax === 'reflink') {
    const closeBracket = hit.raw.indexOf('][')
    if (closeBracket <= 1) return null
    const labelStart = hit.start + 1
    const labelEnd = hit.start + closeBracket
    const labelText = para.slice(labelStart, labelEnd)
    if (labelText === oldName) {
      return { start: labelStart, end: labelEnd, matched: labelText, isAlias: false }
    }
    if (aliases.includes(labelText)) {
      return { start: labelStart, end: labelEnd, matched: labelText, isAlias: true }
    }
    return null
  }
  const matched = para.slice(hit.start, hit.start + hit.length)
  if (matched === oldName) {
    return { start: hit.start, end: hit.start + hit.length, matched, isAlias: false }
  }
  if (aliases.includes(matched)) {
    return { start: hit.start, end: hit.start + hit.length, matched, isAlias: true }
  }
  return null
}

export function planEntityRename(options: {
  entryIndex: number
  entries: Entry[]
  chapters: Pick<Chapter, 'id' | 'title' | 'paragraphs' | 'refLinks' | 'sourcePath'>[]
  newName: string
}): RenamePlan {
  const { entryIndex, entries, chapters } = options
  const target = entries[entryIndex]
  const oldName = target?.name ?? ''
  const newName = options.newName.trim()
  const entryKey = target ? entryUniqueKey(target, entryIndex) : ''

  if (!target || !oldName || !newName || newName === oldName) {
    return {
      entryIndex,
      entryKey,
      oldName,
      newName,
      totalCount: 0,
      definitionCount: 0,
      primaryCount: 0,
      aliasCount: 0,
      ambiguousCount: 0,
      files: [],
      occurrences: [],
    }
  }

  const aliases = (target.aliases ?? []).filter((a) => a.trim().length > 0 && a !== oldName)
  const matcher = createEntryMatcher(entries)
  const occurrences: RenameOccurrence[] = []
  const fileGroups = new Map<string, RenameFileGroup>()

  const pushOccurrence = (occ: RenameOccurrence, groupLabel: string) => {
    occurrences.push(occ)
    const groupKey = `${occ.fileKind}:${occ.sourcePath}`
    const existing = fileGroups.get(groupKey)
    if (existing) {
      existing.occurrences.push(occ)
    } else {
      fileGroups.set(groupKey, {
        sourcePath: occ.sourcePath,
        fileKind: occ.fileKind,
        label: groupLabel,
        occurrences: [occ],
      })
    }
  }

  // 1. Entity definition card itself
  if (target.sourcePath) {
    const defPath = normalizeBookPath(target.sourcePath)
    pushOccurrence(
      {
        id: `def:${defPath}`,
        kind: 'definition',
        fileKind: 'entity',
        sourcePath: defPath,
        line: 0,
        start: 0,
        end: oldName.length,
        matchedText: oldName,
        replacementText: newName,
        excerptBefore: 'name: ',
        excerptAfter: '',
        defaultSelected: true,
      },
      `设定卡 · ${target.name}（${defPath}）`,
    )
  }

  // 2. Scan every chapter paragraph safely with cross-paragraph comment/fence/math tracking
  for (const ch of chapters) {
    const chPath = normalizeBookPath(ch.sourcePath ?? ch.id)
    const blockState = createBlockMaskState()
    ch.paragraphs.forEach((para, line) => {
      const trimmed = para.trim()
      const { skipWhole, ranges: masked } = maskParagraphWithState(para, blockState)
      if (skipWhole || !trimmed || /^[ \t]{0,3}\[[^\]]+\]:[ \t]*\S+/.test(trimmed)) {
        return
      }
      const hits = matcher.scanLine(para, ch.refLinks)
      for (const hit of hits) {
        if (hit.broken) continue
        const candidates = hit.candidateIndices ?? (hit.index >= 0 ? [hit.index] : [])
        if (!candidates.includes(entryIndex)) continue

        const span = resolveReplaceableSpan(para, hit, oldName, aliases)
        if (!span) continue
        if (insideMasked(span.start, span.end, masked)) continue

        const ambiguous = candidates.length > 1
        const kind: RenameOccurrenceKind = ambiguous
          ? 'ambiguous'
          : span.isAlias
            ? 'alias'
            : 'primary'
        const { before, after } = excerptAround(para, span.start, span.end)
        pushOccurrence(
          {
            id: `ch:${chPath}:${line}:${span.start}:${span.end}`,
            kind,
            fileKind: 'chapter',
            sourcePath: chPath,
            chapterId: ch.id,
            chapterTitle: ch.title,
            line,
            start: span.start,
            end: span.end,
            matchedText: span.matched,
            replacementText: newName,
            excerptBefore: before,
            excerptAfter: after,
            defaultSelected: kind === 'primary',
            candidateNames: ambiguous
              ? candidates
                  .map((idx) => entries[idx])
                  .filter(Boolean)
                  .map((e) => (e.id ? `${e.name} (@${e.id})` : e.name))
              : undefined,
          },
          `${ch.title}（${ch.id}）`,
        )
      }
    })
  }

  const definitionCount = occurrences.filter((o) => o.kind === 'definition').length
  const primaryCount = occurrences.filter((o) => o.kind === 'primary').length
  const aliasCount = occurrences.filter((o) => o.kind === 'alias').length
  const ambiguousCount = occurrences.filter((o) => o.kind === 'ambiguous').length

  return {
    entryIndex,
    entryKey,
    oldName,
    newName,
    totalCount: occurrences.length,
    definitionCount,
    primaryCount,
    aliasCount,
    ambiguousCount,
    files: [...fileGroups.values()],
    occurrences,
  }
}

/**
 * Applies only checked chapter occurrences and returns both the updated paragraphs
 * AND exact post-rename coordinate spans (`appliedSpans`) for surgical non-clobbering rollback.
 */
export function applyRenameToParagraphsWithSpans(
  paragraphs: string[],
  occurrences: RenameOccurrence[],
): { paragraphs: string[]; appliedCount: number; appliedSpans: RenameAppliedSpan[] } {
  if (occurrences.length === 0) return { paragraphs, appliedCount: 0, appliedSpans: [] }
  const byLine = new Map<number, RenameOccurrence[]>()
  for (const occ of occurrences) {
    const list = byLine.get(occ.line)
    if (list) list.push(occ)
    else byLine.set(occ.line, [occ])
  }

  let appliedCount = 0
  const appliedSpans: RenameAppliedSpan[] = []
  const next = paragraphs.map((para, line) => {
    const list = byLine.get(line)
    if (!list?.length) return para
    // Validate & select non-overlapping occurrences in ascending order so post-rename offsets are exact
    const ascending = [...list].sort((a, b) => a.start - b.start)
    const valid: RenameOccurrence[] = []
    let prevEnd = -1
    for (const occ of ascending) {
      if (occ.start < prevEnd) continue
      if (para.slice(occ.start, occ.end) !== occ.matchedText) continue
      valid.push(occ)
      prevEnd = occ.end
    }
    if (valid.length === 0) return para

    let out = ''
    let cursor = 0
    for (const occ of valid) {
      out += para.slice(cursor, occ.start)
      const afterStart = out.length
      out += occ.replacementText
      const afterEnd = out.length
      appliedSpans.push({
        line,
        afterStart,
        afterEnd,
        originalText: occ.matchedText,
        replacementText: occ.replacementText,
      })
      cursor = occ.end
      appliedCount++
    }
    out += para.slice(cursor)
    return out
  })
  return { paragraphs: next, appliedCount, appliedSpans }
}

export function applyRenameToParagraphs(
  paragraphs: string[],
  occurrences: RenameOccurrence[],
): { paragraphs: string[]; appliedCount: number } {
  const { paragraphs: next, appliedCount } = applyRenameToParagraphsWithSpans(paragraphs, occurrences)
  return { paragraphs: next, appliedCount }
}

function paragraphSimilarity(a: string, b: string): number {
  if (a === b) return 1
  if (!a.length || !b.length) return 0
  if (b.includes(a) || a.includes(b)) {
    return 0.7 + 0.3 * (Math.min(a.length, b.length) / Math.max(a.length, b.length))
  }
  const tokens = diffWordTokens(a, b)
  let eqLen = 0
  for (const t of tokens) {
    if (t.kind === 'equal') eqLen += t.text.length
  }
  return (2 * eqLen) / (a.length + b.length)
}

/**
 * Aligns paragraph indices from `afterParas` (state immediately after rename)
 * to `currentParas` (state right now, possibly with inserted/appended/edited paragraphs).
 */
function alignAfterToCurrentParagraphs(afterParas: string[], currentParas: string[]): Array<number | null> {
  const n = afterParas.length
  const m = currentParas.length
  const mapping = new Array<number | null>(n).fill(null)

  // Appending or prepending paragraphs is common. Avoid a quadratic table for these cases.
  const offset = m - n
  if (offset >= 0) {
    if (afterParas.every((p, i) => currentParas[i] === p)) return afterParas.map((_, i) => i)
    if (afterParas.every((p, i) => currentParas[offset + i] === p)) return afterParas.map((_, i) => offset + i)
  }
  // For large rewrites accept only unchanged paragraphs. Duplicate checks run before rollback.
  if (n * m > 4_000_000) {
    const positions = new Map(currentParas.map((p, i) => [p, i]))
    return afterParas.map(p => positions.get(p) ?? null)
  }

  // Step 1: Exact-line LCS anchors
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (afterParas[i] === currentParas[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1])
      }
    }
  }
  const anchors: Array<[number, number]> = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (afterParas[i] === currentParas[j]) {
      mapping[i] = j
      anchors.push([i, j])
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++
    } else {
      j++
    }
  }

  // Step 2: Inside each unmatched gap between anchors, match modified paragraphs by best similarity
  const segments: Array<[number, number, number, number]> = []
  let prevA = 0
  let prevC = 0
  for (const [aIdx, cIdx] of anchors) {
    if (aIdx > prevA && cIdx > prevC) segments.push([prevA, aIdx, prevC, cIdx])
    prevA = aIdx + 1
    prevC = cIdx + 1
  }
  if (n > prevA && m > prevC) segments.push([prevA, n, prevC, m])

  for (const [aStart, aEnd, cStart, cEnd] of segments) {
    if ((aEnd - aStart) * (cEnd - cStart) > 10000) continue
    const bestA = new Map<number, number>()
    const bestC = new Map<number, number>()
    function consider(scores: Map<number, number>, index: number, score: number) {
      const best = scores.get(index) ?? 0
      if (score > Math.abs(best)) scores.set(index, score)
      else if (score === Math.abs(best)) scores.set(index, -score)
    }
    const pairs: Array<{ a: number; c: number; score: number }> = []
    for (let ai = aStart; ai < aEnd; ai++) {
      for (let ci = cStart; ci < cEnd; ci++) {
        const score = paragraphSimilarity(afterParas[ai], currentParas[ci])
        if (score < 0.4) continue
        consider(bestA, ai, score)
        consider(bestC, ci, score)
        pairs.push({ a: ai, c: ci, score })
      }
    }
    // Only mutually unique best matches are eligible. Negative scores mark ties.
    for (const p of pairs) {
      if (bestA.get(p.a) !== p.score || bestC.get(p.c) !== p.score) continue
      mapping[p.a] = p.c
    }
  }

  return mapping
}

/**
 * Maps post-rename spans `[afterStart, afterEnd)` from `afterPara` onto `currentPara`,
 * succeeding ONLY when every single renamed span remains completely untouched inside `currentPara`.
 */
function mapSpansOntoCurrentParagraph(
  afterPara: string,
  currentPara: string,
  spans: RenameAppliedSpan[],
): Array<{ start: number; end: number; originalText: string; replacementText: string }> | null {
  if (afterPara === currentPara) {
    return spans.map((s) => ({
      start: s.afterStart,
      end: s.afterEnd,
      originalText: s.originalText,
      replacementText: s.replacementText,
    }))
  }

  const first = currentPara.indexOf(afterPara)
  if (first >= 0 && currentPara.indexOf(afterPara, first + 1) >= 0) return null

  // General token-level LCS alignment between afterPara and currentPara
  const tokens = diffWordTokens(afterPara, currentPara)
  const equalBlocks: Array<{
    aStart: number
    aEnd: number
    cStart: number
    cEnd: number
    touchedBefore: boolean
    touchedAfter: boolean
  }> = []
  let aPos = 0
  let cPos = 0
  let pendingTouchBefore = false
  for (const tok of tokens) {
    if (tok.kind === 'equal') {
      const len = tok.text.length
      const prev = equalBlocks[equalBlocks.length - 1]
      if (prev && prev.aEnd === aPos && prev.cEnd === cPos && !pendingTouchBefore) {
        prev.aEnd += len
        prev.cEnd += len
      } else {
        equalBlocks.push({
          aStart: aPos,
          aEnd: aPos + len,
          cStart: cPos,
          cEnd: cPos + len,
          touchedBefore: pendingTouchBefore,
          touchedAfter: false,
        })
      }
      pendingTouchBefore = false
      aPos += len
      cPos += len
    } else {
      if (equalBlocks.length > 0 && !pendingTouchBefore) {
        equalBlocks[equalBlocks.length - 1].touchedAfter = true
      }
      pendingTouchBefore = true
      if (tok.kind === 'delete') aPos += tok.text.length
      else cPos += tok.text.length
    }
  }

  const WORD_CHAR_RE = /[\p{Script=Han}A-Za-z0-9_]/u
  const mapped: Array<{ start: number; end: number; originalText: string; replacementText: string }> = []
  for (const s of spans) {
    // Require the ENTIRE renamed span to lie untouched inside a single equal block
    const host = equalBlocks.find((b) => s.afterStart >= b.aStart && s.afterEnd <= b.aEnd)
    if (!host) return null
    const start = host.cStart + (s.afterStart - host.aStart)
    const end = host.cStart + (s.afterEnd - host.aStart)
    if (currentPara.slice(start, end) !== s.replacementText) return null
    // If an edit glued a word/Han character directly onto the left or right boundary of the renamed name
    // (e.g. "林云" -> "林云飞" or "陈林云"), refuse automatic rollback as a conflict.
    if (s.afterStart === host.aStart && host.touchedBefore && start > 0 && WORD_CHAR_RE.test(currentPara[start - 1])) {
      return null
    }
    if (s.afterEnd === host.aEnd && host.touchedAfter && end < currentPara.length && WORD_CHAR_RE.test(currentPara[end])) {
      return null
    }
    mapped.push({
      start,
      end,
      originalText: s.originalText,
      replacementText: s.replacementText,
    })
  }
  return mapped
}

/**
 * Plans a surgical, non-clobbering rollback for a single file:
 * - If nothing changed since rename (`currentText === snap.afterText`), returns exact `snap.beforeText`.
 * - If author edited/appended text after rename, reverts ONLY the originally renamed spans while preserving
 *   100% of post-rename edits, headers, BOM, and line endings.
 * - If a renamed occurrence or entity name itself was altered/deleted after rename, returns a conflict
 *   so the caller stops BEFORE writing any file.
 */
export function planSafeRenameRollbackForFile(
  snap: RenameFileSnapshot,
  currentText: string,
  oldName: string,
  newName: string,
): { ok: true; nextText: string; exact: boolean } | { ok: false; conflict: RenameUndoConflict } {
  if (currentText === snap.afterText) {
    return { ok: true, nextText: snap.beforeText, exact: true }
  }

  if (snap.fileKind === 'entity') {
    const headerMatch = currentText.match(
      /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/,
    )
    const curHeader = headerMatch?.[0] ?? ''
    const curBody = currentText.slice(curHeader.length)
    if (snap.afterHeader && curHeader === snap.afterHeader && snap.beforeHeader !== undefined) {
      return { ok: true, nextText: snap.beforeHeader + curBody, exact: false }
    }
    const parsedCurrent = entryFromText(currentText, '', snap.sourcePath)
    if (parsedCurrent.name !== newName) {
      return {
        ok: false,
        conflict: {
          sourcePath: snap.sourcePath,
          fileKind: 'entity',
          reason: `设定卡名称当前为「${parsedCurrent.name || '未知'}」（预期为「${newName}」），已在改名后被修改，无法自动撤销。`,
        },
      }
    }
    try {
      const eol: '\n' | '\r\n' = currentText.includes('\r\n') ? '\r\n' : '\n'
      const nextHeader = updateFrontmatterScalar(curHeader, 'name', oldName, eol)
      return { ok: true, nextText: nextHeader + curBody, exact: false }
    } catch {
      return {
        ok: false,
        conflict: {
          sourcePath: snap.sourcePath,
          fileKind: 'entity',
          reason: '设定卡页首在改名后变为复杂 YAML，无法自动安全撤销。',
        },
      }
    }
  }

  // Chapter file surgical rollback
  const spans = snap.appliedSpans
  if (!spans || spans.length === 0) {
    return {
      ok: false,
      conflict: {
        sourcePath: snap.sourcePath,
        fileKind: 'chapter',
        reason: '文件在改名后已被修改，且缺少改名位置快照，无法自动安全撤销。',
      },
    }
  }

  const afterEol: '\n' | '\r\n' = snap.afterText.includes('\r\n') ? '\r\n' : '\n'
  const curEol: '\n' | '\r\n' = currentText.includes('\r\n') ? '\r\n' : '\n'
  const stemName = snap.sourcePath.split('/').pop()?.replace(/\.md$/i, '') ?? 'chapter'
  const afterCh = chapterFromText(snap.afterText, stemName, afterEol, snap.sourcePath)
  const curCh = chapterFromText(currentText, stemName, curEol, snap.sourcePath)

  const sameBody = afterCh.paragraphs.length === curCh.paragraphs.length &&
    afterCh.paragraphs.every((p, i) => p === curCh.paragraphs[i])
  const lineMap = sameBody ? afterCh.paragraphs.map((_, i) => i)
    : alignAfterToCurrentParagraphs(afterCh.paragraphs, curCh.paragraphs)
  function duplicates(lines: string[]) {
    const seen = new Set<string>()
    const repeated = new Set<string>()
    for (const line of lines) {
      if (seen.has(line)) repeated.add(line)
      seen.add(line)
    }
    return repeated
  }
  const oldDuplicates = duplicates(afterCh.paragraphs)
  const newDuplicates = duplicates(curCh.paragraphs)
  const spansByAfterLine = new Map<number, RenameAppliedSpan[]>()
  for (const s of spans) {
    const arr = spansByAfterLine.get(s.line)
    if (arr) arr.push(s)
    else spansByAfterLine.set(s.line, [s])
  }

  const nextParas = [...curCh.paragraphs]
  for (const [afterLine, lineSpans] of spansByAfterLine) {
    const targetCurLine = lineMap[afterLine]
    if (targetCurLine === null || targetCurLine === undefined || nextParas[targetCurLine] === undefined) {
      return {
        ok: false,
        conflict: {
          sourcePath: snap.sourcePath,
          fileKind: 'chapter',
          line: afterLine,
          reason: `${snap.sourcePath} 第 ${afterLine + 1} 段在改名后已被删除或大幅重写，无法自动撤销。`,
        },
      }
    }
    if (!sameBody && (oldDuplicates.has(afterCh.paragraphs[afterLine]) ||
        newDuplicates.has(curCh.paragraphs[targetCurLine]))) {
      return {
        ok: false,
        conflict: {
          sourcePath: snap.sourcePath,
          fileKind: 'chapter',
          line: afterLine,
          reason: `${snap.sourcePath} 第 ${afterLine + 1} 段存在重复内容，无法确认原改名位置。`,
        },
      }
    }
    const mapped = mapSpansOntoCurrentParagraph(
      afterCh.paragraphs[afterLine] ?? '',
      nextParas[targetCurLine],
      lineSpans,
    )
    if (!mapped) {
      return {
        ok: false,
        conflict: {
          sourcePath: snap.sourcePath,
          fileKind: 'chapter',
          line: targetCurLine,
          reason: `${snap.sourcePath} 第 ${targetCurLine + 1} 段中被改名的词条已被继续修改，无法自动撤销。`,
        },
      }
    }
    // Apply reverse replacements in descending offset order
    let out = nextParas[targetCurLine]
    const desc = [...mapped].sort((a, b) => b.start - a.start)
    for (const m of desc) {
      out = out.slice(0, m.start) + m.originalText + out.slice(m.end)
    }
    nextParas[targetCurLine] = out
  }

  return { ok: true, nextText: withParagraphs(curCh, nextParas), exact: false }
}
