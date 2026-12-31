import { displayEquation } from './latex'
import type { CitationHit, Entry } from './types'

function normalizeKey(s: string): string {
  return s.trim().toLowerCase()
}

function editDistance(a: string, b: string): number {
  const s = a.toLowerCase()
  const t = b.toLowerCase()
  if (s === t) return 0
  if (!s.length) return t.length
  if (!t.length) return s.length
  const prev = Array.from({ length: t.length + 1 }, (_, i) => i)
  const curr = new Array<number>(t.length + 1).fill(0)
  for (let i = 1; i <= s.length; i++) {
    curr[0] = i
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
    }
    for (let j = 0; j <= t.length; j++) prev[j] = curr[j]
  }
  return prev[t.length]
}

export type EntryMatcher = {
  scanLine(line: string, refLinks?: Record<string, string>): CitationHit[]
  resolveKey(key: string): number
  resolveAllKeys(key: string): number[]
  suggestKey(key: string): string | undefined
}

function pushUnique(map: Map<string, number[]>, key: string, index: number) {
  const list = map.get(key)
  if (!list) {
    map.set(key, [index])
  } else if (!list.includes(index)) {
    list.push(index)
  }
}

export function createEntryMatcher(entries: Entry[]): EntryMatcher {
  const byId = new Map<string, number[]>()
  const bySourcePath = new Map<string, number[]>()
  const byBinding = new Map<string, number[]>()
  const byNameOrAlias = new Map<string, number[]>()
  const byAnyKey = new Map<string, number[]>()
  const implicitByName = new Map<string, number[]>()
  const allKeys: string[] = []
  const seenKeyText = new Set<string>()

  const recordKey = (key: string, index: number, targetMap: Map<string, number[]>) => {
    const trimmed = key.trim()
    if (!trimmed) return
    const norm = normalizeKey(trimmed)
    pushUnique(targetMap, norm, index)
    pushUnique(byAnyKey, norm, index)
    if (!seenKeyText.has(norm)) {
      seenKeyText.add(norm)
      allKeys.push(trimmed)
    }
  }

  entries.forEach((entry, index) => {
    if (typeof entry.id === 'string' && entry.id.trim()) {
      recordKey(entry.id, index, byId)
    }
    if (typeof entry.sourcePath === 'string' && entry.sourcePath.trim()) {
      const posix = entry.sourcePath.replace(/\\/g, '/')
      recordKey(posix, index, bySourcePath)
    }
    if (typeof entry.name === 'string' && entry.name.trim()) {
      recordKey(entry.name, index, byNameOrAlias)
    }
    for (const alias of entry.aliases ?? []) {
      if (typeof alias === 'string' && alias.trim()) {
        recordKey(alias, index, byNameOrAlias)
      }
    }
    for (const b of entry.dataBindings ?? []) {
      for (const k of [b.id, b.key, `${b.file}#${b.key}`]) {
        if (typeof k === 'string' && k.trim()) {
          recordKey(k, index, byBinding)
        }
      }
    }

    if (!entry.explicit) {
      for (const name of [entry.name, ...(entry.aliases ?? [])]) {
        const trimmed = name.trim()
        if (trimmed) {
          pushUnique(implicitByName, trimmed, index)
        }
      }
    }
  })

  const implicitNames = [...implicitByName.keys()].sort((a, b) => b.length - a.length)
  const implicitPattern = implicitNames.length
    ? new RegExp(implicitNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gu')
    : null

  function resolveAllKeys(rawKey: string): number[] {
    const norm = normalizeKey(rawKey)
    if (!norm) return []

    // 1. Exact source path match is always uniquely authoritative
    const sourceHits = bySourcePath.get(norm)
    if (sourceHits?.length) return [...sourceHits]

    // 2. Explicit unique ID beats name/alias ONLY when that ID is unique AND does not
    //    collide with multiple entries sharing that same name/alias (e.g. fallback stem == name).
    const idHits = byId.get(norm)
    const nameHits = byNameOrAlias.get(norm)
    if (idHits?.length === 1) {
      const onlyIdIdx = idHits[0]
      const nameIsAmbiguous = (nameHits?.length ?? 0) > 1
      if (!nameIsAmbiguous) return [onlyIdIdx]
      // If name is ambiguous, only treat id as unique when the entry's name differs from this key
      // (meaning the author deliberately typed an ID distinct from the shared display name).
      if (normalizeKey(entries[onlyIdIdx]?.name ?? '') !== norm) return [onlyIdIdx]
    }

    // 3. Exact data-binding match
    const bindingHits = byBinding.get(norm)
    if (bindingHits?.length) return [...bindingHits]

    // 4. Combined exact match across IDs / names / aliases
    const exact = byAnyKey.get(norm)
    if (exact?.length) return [...exact]

    // 5. Trailing path stem or file#key suffix fallback
    const suffixMatches: number[] = []
    for (const [k, indices] of byAnyKey) {
      if (norm.endsWith('/' + k) || k.endsWith('/' + norm)) {
        for (const idx of indices) {
          if (!suffixMatches.includes(idx)) suffixMatches.push(idx)
        }
      }
    }
    return suffixMatches
  }

  function resolveKey(rawKey: string): number {
    const all = resolveAllKeys(rawKey)
    return all.length > 0 ? all[0] : -1
  }

  function suggestKey(rawKey: string): string | undefined {
    const norm = normalizeKey(rawKey)
    let best: string | undefined
    let bestDist = Infinity
    for (const candidate of allKeys) {
      const cNorm = normalizeKey(candidate)
      if (cNorm.includes(norm) || norm.includes(cNorm)) return candidate
      const d = editDistance(norm, cNorm)
      if (d < bestDist && d <= Math.max(2, Math.floor(norm.length * 0.45))) {
        bestDist = d
        best = candidate
      }
    }
    return best
  }

  function checkVariant(entryIndex: number, variantId?: string): boolean {
    if (!variantId || entryIndex < 0) return true
    const variants = entries[entryIndex]?.variants
    if (!variants || variants.length === 0) return false
    const norm = normalizeKey(variantId)
    return variants.some(
      (v) =>
        normalizeKey(v.id) === norm ||
        normalizeKey(v.label) === norm ||
        normalizeKey(v.label).startsWith(norm),
    )
  }

  function scanLine(line: string, refLinks?: Record<string, string>): CitationHit[] {
    if (!line) return []
    // Skip reference link definition lines: [id]: path
    if (/^[ \t]{0,3}\[[^\]]+\]:[ \t]*\S+/.test(line)) return []

    const hits: CitationHit[] = []
    const occupied: { start: number; end: number }[] = []

    const markOccupied = (start: number, end: number) => {
      occupied.push({ start, end })
    }
    const overlaps = (start: number, end: number) =>
      occupied.some((r) => start < r.end && end > r.start)

    // Mask out HTML comments (including <!-- @note: ... -->)
    const commentRegex = /<!--[\s\S]*?-->/g
    let cm: RegExpExecArray | null
    while ((cm = commentRegex.exec(line)) !== null) {
      markOccupied(cm.index, cm.index + cm[0].length)
    }

    // 1. Pandoc citations: [@id], [@id#variant], [@id:locator], [@id#variant:locator]
    const pandocRegex = /\[@([^\]#:\s]+)(?:#([^:\]]+))?(?::([^\]]+))?\]/g
    let m: RegExpExecArray | null
    while ((m = pandocRegex.exec(line)) !== null) {
      const start = m.index
      const end = start + m[0].length
      if (overlaps(start, end)) continue
      const targetKey = m[1].trim()
      const variantId = m[2]?.trim()
      const locator = m[3]?.trim()
      const allMatches = resolveAllKeys(targetKey)
      const matchedByVariant = variantId ? allMatches.filter((idx) => checkVariant(idx, variantId)) : allMatches
      const resolvedList = matchedByVariant.length > 0 ? matchedByVariant : allMatches
      const index = resolvedList[0] ?? -1
      const variantOk = checkVariant(index, variantId)
      const broken = index < 0 || !variantOk
      markOccupied(start, end)
      hits.push({
        start,
        length: m[0].length,
        index,
        candidateIndices: resolvedList.length > 1 ? resolvedList : undefined,
        explicit: true,
        syntax: 'pandoc',
        raw: m[0],
        variantId,
        locator,
        broken,
        targetKey,
        suggestion: index < 0 ? suggestKey(targetKey) : !variantOk ? entries[index]?.variants?.[0]?.id : undefined,
      })
    }

    // 2. Wikilinks: [[name]], [[name#variant]], [[name|label]], [[name#variant|label]]
    const wikiRegex = /\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g
    while ((m = wikiRegex.exec(line)) !== null) {
      const start = m.index
      const end = start + m[0].length
      if (overlaps(start, end)) continue
      const targetKey = m[1].trim()
      const variantId = m[2]?.trim()
      const allMatches = resolveAllKeys(targetKey)
      const matchedByVariant = variantId ? allMatches.filter((idx) => checkVariant(idx, variantId)) : allMatches
      const resolvedList = matchedByVariant.length > 0 ? matchedByVariant : allMatches
      const index = resolvedList[0] ?? -1
      const variantOk = checkVariant(index, variantId)
      const broken = index < 0 || !variantOk
      markOccupied(start, end)
      hits.push({
        start,
        length: m[0].length,
        index,
        candidateIndices: resolvedList.length > 1 ? resolvedList : undefined,
        explicit: true,
        syntax: 'wikilink',
        raw: m[0],
        variantId,
        broken,
        targetKey,
        suggestion: index < 0 ? suggestKey(targetKey) : !variantOk ? entries[index]?.variants?.[0]?.label : undefined,
      })
    }

    // 3. CommonMark reference links: [1.42 eV][eg-300k]
    const refRegex = /\[([^\]]+)\]\[([^\]]+)\]/g
    while ((m = refRegex.exec(line)) !== null) {
      const start = m.index
      const end = start + m[0].length
      if (overlaps(start, end)) continue
      const refKey = m[2].trim()
      const mappedTarget = refLinks?.[normalizeKey(refKey)] ?? refKey
      const [baseTarget, hashPart] = mappedTarget.split('#')
      let resolvedList = resolveAllKeys(refKey)
      if (resolvedList.length === 0 && mappedTarget !== refKey) {
        resolvedList = resolveAllKeys(mappedTarget)
        if (resolvedList.length === 0) resolvedList = resolveAllKeys(baseTarget)
        if (resolvedList.length === 0 && hashPart) resolvedList = resolveAllKeys(hashPart)
      }
      const index = resolvedList[0] ?? -1
      const broken = index < 0 && !(refLinks && normalizeKey(refKey) in refLinks)
      markOccupied(start, end)
      hits.push({
        start,
        length: m[0].length,
        index,
        candidateIndices: resolvedList.length > 1 ? resolvedList : undefined,
        explicit: true,
        syntax: 'reflink',
        raw: m[0],
        locator: hashPart,
        broken,
        targetKey: refKey,
        suggestion: broken ? suggestKey(refKey) : undefined,
      })
    }

    // 4. Implicit dictionary terms (longest-match-first, boundary-safe)
    if (implicitPattern) {
      implicitPattern.lastIndex = 0
      while ((m = implicitPattern.exec(line)) !== null) {
        const matched = m[0]
        const start = m.index
        const end = start + matched.length
        if (overlaps(start, end)) continue

        // ASCII word boundary guard so "PBE" does not hit inside "APBE2"
        if (/^[A-Za-z0-9]/.test(matched) && start > 0 && /[A-Za-z0-9_]/.test(line[start - 1])) {
          continue
        }
        if (/[A-Za-z0-9]$/.test(matched) && end < line.length && /[A-Za-z0-9_]/.test(line[end])) {
          continue
        }

        const rawCandidates = implicitByName.get(matched)
        if (!rawCandidates?.length) continue

        const windowStart = Math.max(0, start - 6)
        const windowEnd = Math.min(line.length, end + 6)
        const ctx = line.slice(windowStart, windowEnd)
        const activeCandidates = rawCandidates.filter((idx) => {
          const entry = entries[idx]
          if (!entry?.excludePatterns?.length) return true
          return !entry.excludePatterns.some((ex) => {
            let pos = ctx.indexOf(ex)
            while (pos >= 0) {
              const absStart = windowStart + pos
              const absEnd = absStart + ex.length
              if (absStart <= start && absEnd >= end) return true
              pos = ctx.indexOf(ex, pos + 1)
            }
            return false
          })
        })
        if (activeCandidates.length === 0) continue

        markOccupied(start, end)
        hits.push({
          start,
          length: matched.length,
          index: activeCandidates[0],
          candidateIndices: activeCandidates.length > 1 ? activeCandidates : undefined,
          explicit: false,
          syntax: 'implicit',
          raw: matched,
        })
      }
    }

    hits.sort((a, b) => a.start - b.start)
    return hits
  }

  return { scanLine, resolveKey, resolveAllKeys, suggestKey }
}

type CachedParaHits = {
  text: string
  hasRefLinkSyntax: boolean
  hasExplicit: boolean
  hits: CitationHit[]
  signMap: Map<number, string>
}

export type IncrementalScanResult = {
  hitsByLine: CitationHit[][]
  signsByLine: Map<number, string>[]
  hasExplicitByLine: boolean[]
  dirtyLines: Set<number>
  scannedParagraphs: number
  totalParagraphs: number
}

function serializeRefLinksForScan(refLinks?: Record<string, string>): string {
  if (!refLinks) return ''
  const keys = Object.keys(refLinks)
  if (keys.length === 0) return ''
  keys.sort()
  return keys.map((k) => `${k}=${refLinks[k]}`).join('\n')
}

function entrySignCategory(entry: Entry): 'thread' | 'canon' | null {
  if (entry.variants?.length) return null
  if (entry.category === 'foreshadowing' || entry.kind === '伏笔') return 'thread'
  if (
    entry.category === 'data' ||
    entry.kind === '实验数据' ||
    entry.dataBindings?.length ||
    entry.kind === '人物' ||
    entry.kind === '概念' ||
    entry.category === 'character' ||
    entry.category === 'concept' ||
    entry.kind === '命题' ||
    entry.category === 'proposition'
  ) {
    return null
  }
  return 'canon'
}

function mapsEqual(a: Map<number, string>, b: Map<number, string>): boolean {
  if (a.size !== b.size) return false
  for (const [k, v] of a) {
    if (b.get(k) !== v) return false
  }
  return true
}

/**
 * Per-paragraph incremental citation & reference scanner:
 * - Only scans paragraphs whose text changed (or dependent `[...][...]` paragraphs when refLinks changed).
 * - Incrementally tracks first-occurrence `伏N` / `§N` signs across the chapter and marks any affected
 *   dependent paragraphs dirty when first-occurrence ownership shifts.
 */
export class IncrementalCitationScanner {
  private entries: Entry[] = []
  private matcher: EntryMatcher | null = null
  private refLinksSig = ''
  private cache: CachedParaHits[] = []
  public lastScannedParagraphs = 0

  public reset() {
    this.cache = []
    this.lastScannedParagraphs = 0
  }

  public update(paragraphs: string[], entries: Entry[], refLinks?: Record<string, string>): IncrementalScanResult {
    const entriesChanged = this.entries !== entries || !this.matcher
    const nextRefSig = serializeRefLinksForScan(refLinks)
    const refLinksChanged = this.refLinksSig !== nextRefSig

    if (entriesChanged) {
      this.entries = entries
      this.matcher = createEntryMatcher(entries)
    }

    const scanPara = (text: string): { hits: CitationHit[]; hasExplicit: boolean; hasRefLinkSyntax: boolean } => {
      const trimmed = text.trim()
      if (!trimmed || displayEquation(trimmed) || trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
        return { hits: [], hasExplicit: false, hasRefLinkSyntax: false }
      }
      const rawHits = this.matcher!.scanLine(text, refLinks)
      const seenImplicit = new Set<number>()
      const filtered: CitationHit[] = []
      let hasExplicit = false
      for (const h of rawHits) {
        if (!h.explicit) {
          if (seenImplicit.has(h.index)) continue
          seenImplicit.add(h.index)
        } else {
          hasExplicit = true
        }
        filtered.push(h)
      }
      return {
        hits: filtered,
        hasExplicit,
        hasRefLinkSyntax: /\[[^\]]+\]\[[^\]]+\]/.test(text),
      }
    }

    const dirtyLines = new Set<number>()
    const nextCache: CachedParaHits[] = new Array(paragraphs.length)
    let scanned = 0

    if (entriesChanged || this.cache.length === 0) {
      for (let i = 0; i < paragraphs.length; i++) {
        const res = scanPara(paragraphs[i])
        nextCache[i] = { text: paragraphs[i], ...res, signMap: new Map() }
        dirtyLines.add(i)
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

      for (let i = 0; i < prefix; i++) {
        const cached = old[i]
        if (refLinksChanged && cached.hasRefLinkSyntax) {
          const res = scanPara(paragraphs[i])
          nextCache[i] = { text: paragraphs[i], ...res, signMap: new Map() }
          dirtyLines.add(i)
          scanned++
        } else {
          nextCache[i] = cached
        }
      }

      const midEnd = paragraphs.length - suffix
      for (let i = prefix; i < midEnd; i++) {
        const res = scanPara(paragraphs[i])
        nextCache[i] = { text: paragraphs[i], ...res, signMap: new Map() }
        dirtyLines.add(i)
        scanned++
      }

      for (let k = 0; k < suffix; k++) {
        const newIdx = paragraphs.length - suffix + k
        const oldIdx = old.length - suffix + k
        const cached = old[oldIdx]
        if (refLinksChanged && cached.hasRefLinkSyntax) {
          const res = scanPara(paragraphs[newIdx])
          nextCache[newIdx] = { text: paragraphs[newIdx], ...res, signMap: new Map() }
          dirtyLines.add(newIdx)
          scanned++
        } else {
          nextCache[newIdx] = cached
        }
      }
    }

    // Recompute lightweight chapter-level first-occurrence signs (`伏1`, `§1`)
    // Only marks a paragraph dirty if its signMap actually changed!
    const signed = new Set<number>()
    let threadCount = 0
    let ruleCount = 0
    for (let i = 0; i < nextCache.length; i++) {
      const item = nextCache[i]
      const nextSign = new Map<number, string>()
      for (const hit of item.hits) {
        if (hit.broken || hit.index < 0 || hit.explicit) continue
        if (signed.has(hit.index)) continue
        const entry = entries[hit.index]
        if (!entry) continue
        const cat = entrySignCategory(entry)
        if (cat === 'thread') {
          nextSign.set(hit.index, '伏' + ++threadCount)
          signed.add(hit.index)
        } else if (cat === 'canon') {
          nextSign.set(hit.index, '§' + ++ruleCount)
          signed.add(hit.index)
        }
      }
      if (!mapsEqual(item.signMap, nextSign)) {
        item.signMap = nextSign
        dirtyLines.add(i)
      }
    }

    this.refLinksSig = nextRefSig
    this.cache = nextCache
    this.lastScannedParagraphs = scanned

    return {
      hitsByLine: nextCache.map((c) => c.hits),
      signsByLine: nextCache.map((c) => c.signMap),
      hasExplicitByLine: nextCache.map((c) => c.hasExplicit),
      dirtyLines,
      scannedParagraphs: scanned,
      totalParagraphs: paragraphs.length,
    }
  }
}

export type AutocompleteTrigger = {
  fromOffset: number
  query: string
  style: 'at' | 'wiki'
}

/**
 * Detects `@query` (Chinese IME friendly!), `[@query`, `[[query`, or `【【query`
 * right before the caret so authors can insert references without switching IME.
 */
export function detectReferenceTrigger(textBeforeCaret: string): AutocompleteTrigger | null {
  const wikiMatch = textBeforeCaret.match(/(?:\[\[|【【)([^\]】\s]{0,24})$/)
  if (wikiMatch && wikiMatch.index !== undefined) {
    return {
      fromOffset: wikiMatch.index,
      query: wikiMatch[1],
      style: 'wiki',
    }
  }
  const pandocMatch = textBeforeCaret.match(/\[@([^\]\s]{0,24})$/)
  if (pandocMatch && pandocMatch.index !== undefined) {
    return {
      fromOffset: pandocMatch.index,
      query: pandocMatch[1],
      style: 'at',
    }
  }
  const atMatch = textBeforeCaret.match(/(?:^|[^A-Za-z0-9_@\[])(@([^\s@\[\]【】，。！？；：,.!?;:]{0,24}))$/)
  if (atMatch && atMatch.index !== undefined) {
    const offset = textBeforeCaret.length - atMatch[1].length
    return {
      fromOffset: offset,
      query: atMatch[2],
      style: 'at',
    }
  }
  return null
}
