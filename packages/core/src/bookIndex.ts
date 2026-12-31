import { buildLogicChainFromHits } from './graph'
import { displayEquation } from './latex'
import { computeWordStats } from './lint'
import { createEntryMatcher, type EntryMatcher } from './matcher'
import type {
  Chapter,
  ChapterCatalogItem,
  ChapterMention,
  ChapterReferenceGroup,
  CitationHit,
  Entry,
  EntryReferenceReport,
  ForeshadowingItem,
  OutlineChapterRow,
  ReferenceHit,
  VolumeReferenceGroup,
} from './types'

export type IndexedChapterInput = Pick<
  Chapter,
  | 'id'
  | 'title'
  | 'beat'
  | 'summary'
  | 'pov'
  | 'status'
  | 'order'
  | 'storyTime'
  | 'storyTimeLabel'
  | 'paragraphs'
  | 'refLinks'
  | 'sourcePath'
>

type CachedParaScan = {
  text: string
  hasRefLinkSyntax: boolean
  hits: CitationHit[]
}

type ChapterIndexRecord = {
  sourcePath: string
  volume: string
  chapter: IndexedChapterInput
  wordCount: number
  refLinksSig: string
  entriesVersion: number
  dirty: boolean
  paraCache: CachedParaScan[]
  entryHits: Map<number, ReferenceHit[]>
  cooccurs: Map<number, Map<number, { count: number; line: number }>>
}

export function normalizeBookPath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/^\.\//, '')
}

export function volumeLabelFromPath(sourcePath?: string): string {
  if (!sourcePath) return '未分卷'
  const posix = normalizeBookPath(sourcePath)
  const parts = posix.split('/').filter(Boolean)
  const chIdx = parts.findIndex((p) => p.toLowerCase() === 'chapters')
  const relParts = chIdx >= 0 ? parts.slice(chIdx + 1, -1) : parts.slice(0, -1)
  if (relParts.length === 0) return '未分卷'
  return relParts
    .map((seg) => seg.replace(/^vol-0*(\d+)(?:-(.+))?$/i, (_m, n: string, rest?: string) => (rest ? `第${n}卷 ${rest}` : `第${n}卷`)))
    .join(' / ')
}

export function entryUniqueKey(entry: Entry, index?: number): string {
  if (entry.sourcePath && entry.category === 'foreshadowing' && entry.id) {
    return 'ledger:' + JSON.stringify([normalizeBookPath(entry.sourcePath), entry.id])
  }
  if (entry.sourcePath) return `path:${normalizeBookPath(entry.sourcePath)}`
  if (entry.id) return `id:${entry.id}`
  return `name:${entry.name}:${index ?? 0}`
}

function serializeRefLinks(refLinks?: Record<string, string>): string {
  if (!refLinks) return ''
  const keys = Object.keys(refLinks)
  if (keys.length === 0) return ''
  keys.sort()
  return keys.map((k) => `${k}=${refLinks[k]}`).join('\n')
}

function entryMatchingSignature(entries: Entry[]): string {
  return entries
    .map((e) =>
      [
        e.id ?? '',
        e.sourcePath ? normalizeBookPath(e.sourcePath) : '',
        e.name,
        e.explicit ? '1' : '0',
        (e.aliases ?? []).join('\u0002'),
        (e.excludePatterns ?? []).join('\u0002'),
        (e.variants ?? []).map((v) => `${v.id}:${v.label}`).join('\u0002'),
        (e.dataBindings ?? []).map((b) => `${b.id ?? ''}:${b.file}#${b.key}`).join('\u0002'),
      ].join('\u0001'),
    )
    .join('\u0000')
}

function makeExcerpt(para: string, start: number, length: number, maxLen = 78): string {
  if (para.length <= maxLen) return para
  const half = Math.floor((maxLen - length) / 2)
  let from = Math.max(0, start - Math.max(12, half))
  let to = Math.min(para.length, from + maxLen)
  if (to === para.length) from = Math.max(0, para.length - maxLen)
  const prefix = from > 0 ? '…' : ''
  const suffix = to < para.length ? '…' : ''
  return `${prefix}${para.slice(from, to)}${suffix}`
}

function isSkippableBlock(text: string): boolean {
  const trimmed = text.trim()
  return !trimmed || Boolean(displayEquation(trimmed)) || trimmed.startsWith('```') || trimmed.startsWith('~~~')
}

function scanParagraphForIndex(
  text: string,
  matcher: EntryMatcher,
  refLinks?: Record<string, string>,
): CachedParaScan {
  if (isSkippableBlock(text)) {
    return { text, hasRefLinkSyntax: false, hits: [] }
  }
  const hits = matcher.scanLine(text, refLinks).filter((h) => !h.broken && h.index >= 0)
  return {
    text,
    hasRefLinkSyntax: /\[[^\]]+\]\[[^\]]+\]/.test(text),
    hits,
  }
}

export class BookIndex {
  private entries: Entry[] = []
  private matcher: EntryMatcher = createEntryMatcher([])
  private entriesSig = ''
  private entriesVersion = 0
  private chapters = new Map<string, ChapterIndexRecord>()

  public lastScanStats = { scannedChapters: 0, scannedParagraphs: 0 }

  public getEntries(): Entry[] {
    return this.entries
  }

  public getMatcher(): EntryMatcher {
    return this.matcher
  }

  public getEntriesVersion(): number {
    return this.entriesVersion
  }

  public getChapterCount(): number {
    return this.chapters.size
  }

  public setEntries(entries: Entry[]): boolean {
    const nextSig = entryMatchingSignature(entries)
    const keysChanged = nextSig !== this.entriesSig
    this.entries = entries
    if (keysChanged) {
      this.entriesSig = nextSig
      this.entriesVersion++
      this.matcher = createEntryMatcher(entries)
      for (const rec of this.chapters.values()) {
        rec.dirty = true
      }
    }
    return keysChanged
  }

  public upsertChapter(sourcePath: string, chapter: IndexedChapterInput): { scannedParagraphs: number } {
    const key = normalizeBookPath(sourcePath || chapter.sourcePath || chapter.id)
    const normalizedChapter: IndexedChapterInput = { ...chapter, sourcePath: key }
    const volume = volumeLabelFromPath(key)
    const refLinksSig = serializeRefLinks(chapter.refLinks)
    const prev = this.chapters.get(key)

    if (!prev) {
      this.chapters.set(key, {
        sourcePath: key,
        volume,
        chapter: normalizedChapter,
        wordCount: computeWordStats(chapter.paragraphs).hanChars,
        refLinksSig,
        entriesVersion: -1,
        dirty: true,
        paraCache: [],
        entryHits: new Map(),
        cooccurs: new Map(),
      })
      this.lastScanStats = { scannedChapters: 0, scannedParagraphs: 0 }
      return { scannedParagraphs: 0 }
    }

    const sameParagraphs =
      prev.chapter.paragraphs.length === chapter.paragraphs.length &&
      prev.chapter.paragraphs.every((p, i) => p === chapter.paragraphs[i])
    const refLinksChanged = prev.refLinksSig !== refLinksSig
    const metaChanged =
      prev.chapter.id !== chapter.id ||
      prev.chapter.title !== chapter.title ||
      prev.volume !== volume

    prev.chapter = normalizedChapter
    prev.volume = volume
    prev.refLinksSig = refLinksSig
    if (!sameParagraphs) {
      prev.wordCount = computeWordStats(chapter.paragraphs).hanChars
    }

    if (prev.dirty || prev.entriesVersion !== this.entriesVersion) {
      this.lastScanStats = { scannedChapters: 0, scannedParagraphs: 0 }
      return { scannedParagraphs: 0 }
    }

    if (sameParagraphs && !refLinksChanged) {
      if (metaChanged) {
        this.rebuildChapterTables(prev)
      }
      this.lastScanStats = { scannedChapters: 0, scannedParagraphs: 0 }
      return { scannedParagraphs: 0 }
    }

    const scanned = this.scanChapterIncremental(prev, refLinksChanged)
    this.lastScanStats = { scannedChapters: scanned > 0 ? 1 : 0, scannedParagraphs: scanned }
    return { scannedParagraphs: scanned }
  }

  public removeChapter(sourcePath: string): boolean {
    return this.chapters.delete(normalizeBookPath(sourcePath))
  }

  public clearChapters() {
    this.chapters.clear()
  }

  public listChapterCatalog(): ChapterCatalogItem[] {
    return this.sortedRecords().map((rec) => ({
      sourcePath: rec.sourcePath,
      volume: rec.volume,
      id: rec.chapter.id,
      title: rec.chapter.title,
      beat: rec.chapter.beat,
      status: rec.chapter.status,
      order: rec.chapter.order,
      wordCount: rec.wordCount,
    }))
  }

  public buildBookOutline(foreshadowingItems: ForeshadowingItem[] = []): OutlineChapterRow[] {
    this.ensureAllIndexed()
    const sorted = this.sortedRecords()
    const chapterPosition = new Map<string, number>()
    sorted.forEach((rec, idx) => {
      if (!chapterPosition.has(rec.chapter.id)) chapterPosition.set(rec.chapter.id, idx)
    })

    let maxStoryTimeSoFar = -Infinity
    return sorted.map((rec, idx) => {
      const effectiveStoryTime =
        typeof rec.chapter.storyTime === 'number' && Number.isFinite(rec.chapter.storyTime)
          ? rec.chapter.storyTime
          : idx + 1
      const isFlashback = idx > 0 && effectiveStoryTime < maxStoryTimeSoFar
      if (effectiveStoryTime > maxStoryTimeSoFar) maxStoryTimeSoFar = effectiveStoryTime

      const characters: string[] = []
      for (const [entryIdx, hits] of rec.entryHits) {
        if (hits.length === 0) continue
        const e = this.entries[entryIdx]
        if (!e) continue
        if (e.category === 'character' || e.kind === '人物') {
          if (!characters.includes(e.name)) characters.push(e.name)
        }
      }

      const plantedThreads: string[] = []
      const expectedThreads: string[] = []
      const overdueThreads: string[] = []

      for (const item of foreshadowingItems) {
        if (item.plantedChapter === rec.chapter.id) {
          plantedThreads.push(item.title)
        }
        if (item.expectedResolveChapter === rec.chapter.id) {
          expectedThreads.push(item.title)
          if (item.status === 'open' && idx <= sorted.length - 1) {
            overdueThreads.push(item.title)
          }
        }
      }

      return {
        sourcePath: rec.sourcePath,
        volume: rec.volume,
        id: rec.chapter.id,
        title: rec.chapter.title,
        beat: rec.chapter.beat,
        pov: rec.chapter.pov ?? '',
        status: rec.chapter.status ?? 'drafting',
        order: rec.chapter.order,
        storyTime: rec.chapter.storyTime,
        storyTimeLabel: rec.chapter.storyTimeLabel,
        isFlashback: isFlashback || undefined,
        wordCount: rec.wordCount,
        characters,
        plantedThreads,
        expectedThreads,
        overdueThreads,
      }
    })
  }

  public getChapter(sourcePath: string): IndexedChapterInput | undefined {
    return this.chapters.get(normalizeBookPath(sourcePath))?.chapter
  }

  public resolveEntryIndex(entryKey: string, fallbackIndex?: number): number {
    if (entryKey) {
      const matches = this.entries.flatMap((e,i) => entryUniqueKey(e,i) === entryKey ? [i] : [])
      if (matches.length) return matches.length === 1 ? matches[0] : -1
      if (/^(ledger|path|id|name):/.test(entryKey)) return -1
      const resolved = this.matcher.resolveAllKeys(entryKey)
      return resolved.length === 1 ? resolved[0] : -1
    }
    if (
      fallbackIndex !== undefined &&
      fallbackIndex >= 0 &&
      fallbackIndex < this.entries.length
    ) {
      return fallbackIndex
    }
    return -1
  }

  public ensureAllIndexed(): { scannedChapters: number; scannedParagraphs: number } {
    let scannedChapters = 0
    let scannedParagraphs = 0
    for (const rec of this.chapters.values()) {
      if (rec.dirty || rec.entriesVersion !== this.entriesVersion) {
        const count = this.scanChapterFull(rec)
        scannedChapters++
        scannedParagraphs += count
      }
    }
    this.lastScanStats = { scannedChapters, scannedParagraphs }
    return this.lastScanStats
  }

  public findReferences(entryIndex: number): EntryReferenceReport {
    this.ensureAllIndexed()
    const target = this.entries[entryIndex]
    if (!target) {
      return {
        entryIndex,
        entryKey: '',
        entryName: '',
        totalHits: 0,
        chapterCount: 0,
        groups: [],
        logicChain: {
          entryIndex,
          upstream: [],
          downstream: [],
          conflicts: [],
          cooccurrences: [],
          mentions: [],
          hasCycle: false,
        },
      }
    }

    const volumeMap = new Map<string, ChapterReferenceGroup[]>()
    const mentions: ChapterMention[] = []
    const cooccurCounts = new Map<number, { count: number; chapterId: string; sourcePath?: string; line: number }>()
    let totalHits = 0
    let chapterCount = 0

    for (const rec of this.sortedRecords()) {
      const hits = rec.entryHits.get(entryIndex)
      if (hits && hits.length > 0) {
        chapterCount++
        totalHits += hits.length
        const group: ChapterReferenceGroup = {
          sourcePath: rec.sourcePath,
          chapterId: rec.chapter.id,
          chapterTitle: rec.chapter.title,
          volume: rec.volume,
          hits,
        }
        const volList = volumeMap.get(rec.volume)
        if (volList) volList.push(group)
        else volumeMap.set(rec.volume, [group])

        // Build one primary mention per paragraph (matching buildLogicChain semantics)
        const byLine = new Map<number, ReferenceHit[]>()
        for (const h of hits) {
          const list = byLine.get(h.line)
          if (list) list.push(h)
          else byLine.set(h.line, [h])
        }
        for (const lineHits of byLine.values()) {
          const primary =
            lineHits.find((h) => h.explicit && !h.ambiguous) ??
            lineHits.find((h) => !h.ambiguous) ??
            lineHits.find((h) => h.explicit) ??
            lineHits[0]
          mentions.push({
            sourcePath: primary.sourcePath,
            volume: primary.volume,
            chapterId: primary.chapterId,
            chapterTitle: primary.chapterTitle,
            line: primary.line,
            start: primary.start,
            length: primary.length,
            excerpt: primary.excerpt,
            explicit: primary.explicit,
            ambiguous: primary.ambiguous,
            variantId: primary.variantId,
            locator: primary.locator,
          })
        }
      }

      const chapterCooccurs = rec.cooccurs.get(entryIndex)
      if (chapterCooccurs) {
        for (const [peerIdx, info] of chapterCooccurs) {
          const prev = cooccurCounts.get(peerIdx)
          if (prev) prev.count += info.count
          else {
            cooccurCounts.set(peerIdx, {
              count: info.count,
              chapterId: rec.chapter.id,
              sourcePath: rec.sourcePath,
              line: info.line,
            })
          }
        }
      }
    }

    const groups: VolumeReferenceGroup[] = [...volumeMap.entries()].map(([volume, chapters]) => ({
      volume,
      chapters,
      hitCount: chapters.reduce((acc, ch) => acc + ch.hits.length, 0),
    }))

    const logicChain = buildLogicChainFromHits(
      entryIndex,
      this.entries,
      mentions,
      cooccurCounts,
      this.matcher,
    )

    return {
      entryIndex,
      entryKey: entryUniqueKey(target, entryIndex),
      entryName: target.name,
      totalHits,
      chapterCount,
      groups,
      logicChain,
    }
  }

  private sortedRecords(): ChapterIndexRecord[] {
    return [...this.chapters.values()].sort((a, b) => {
      const volCmp = a.volume.localeCompare(b.volume, 'zh-CN', { numeric: true })
      if (volCmp !== 0) return volCmp
      const ordA = a.chapter.order ?? Number.MAX_SAFE_INTEGER
      const ordB = b.chapter.order ?? Number.MAX_SAFE_INTEGER
      if (ordA !== ordB) return ordA - ordB
      return a.sourcePath.localeCompare(b.sourcePath, 'zh-CN', { numeric: true })
    })
  }

  private scanChapterFull(rec: ChapterIndexRecord): number {
    const paragraphs = rec.chapter.paragraphs
    const nextCache: CachedParaScan[] = new Array(paragraphs.length)
    for (let i = 0; i < paragraphs.length; i++) {
      nextCache[i] = scanParagraphForIndex(paragraphs[i], this.matcher, rec.chapter.refLinks)
    }
    rec.paraCache = nextCache
    rec.entriesVersion = this.entriesVersion
    rec.dirty = false
    this.rebuildChapterTables(rec)
    return paragraphs.length
  }

  private scanChapterIncremental(rec: ChapterIndexRecord, refLinksChanged: boolean): number {
    const paragraphs = rec.chapter.paragraphs
    const old = rec.paraCache
    const nextCache: CachedParaScan[] = new Array(paragraphs.length)
    let scanned = 0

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
      if (refLinksChanged && old[i].hasRefLinkSyntax) {
        nextCache[i] = scanParagraphForIndex(paragraphs[i], this.matcher, rec.chapter.refLinks)
        scanned++
      } else {
        nextCache[i] = old[i]
      }
    }

    const midEnd = paragraphs.length - suffix
    for (let i = prefix; i < midEnd; i++) {
      nextCache[i] = scanParagraphForIndex(paragraphs[i], this.matcher, rec.chapter.refLinks)
      scanned++
    }

    for (let k = 0; k < suffix; k++) {
      const newIdx = paragraphs.length - suffix + k
      const oldIdx = old.length - suffix + k
      if (refLinksChanged && old[oldIdx].hasRefLinkSyntax) {
        nextCache[newIdx] = scanParagraphForIndex(paragraphs[newIdx], this.matcher, rec.chapter.refLinks)
        scanned++
      } else {
        nextCache[newIdx] = old[oldIdx]
      }
    }

    rec.paraCache = nextCache
    rec.entriesVersion = this.entriesVersion
    rec.dirty = false
    this.rebuildChapterTables(rec)
    return scanned
  }

  private rebuildChapterTables(rec: ChapterIndexRecord) {
    const entryHits = new Map<number, ReferenceHit[]>()
    const cooccurs = new Map<number, Map<number, { count: number; line: number }>>()

    rec.paraCache.forEach((paraScan, line) => {
      if (paraScan.hits.length === 0) return
      const paraEntries = new Set<number>()

      for (const hit of paraScan.hits) {
        const ambiguous = Boolean(hit.candidateIndices && hit.candidateIndices.length > 1)
        const targets = hit.candidateIndices ?? [hit.index]
        const excerpt = makeExcerpt(paraScan.text, hit.start, hit.length)

        for (const entryIdx of targets) {
          if (entryIdx < 0) continue
          paraEntries.add(entryIdx)
          const refHit: ReferenceHit = {
            sourcePath: rec.sourcePath,
            chapterId: rec.chapter.id,
            chapterTitle: rec.chapter.title,
            volume: rec.volume,
            line,
            start: hit.start,
            length: hit.length,
            excerpt,
            explicit: hit.explicit,
            ambiguous: ambiguous || undefined,
            variantId: hit.variantId,
            locator: hit.locator,
          }
          const list = entryHits.get(entryIdx)
          if (list) list.push(refHit)
          else entryHits.set(entryIdx, [refHit])
        }
      }

      if (paraEntries.size > 1) {
        const list = [...paraEntries]
        for (let i = 0; i < list.length; i++) {
          const a = list[i]
          let peerMap = cooccurs.get(a)
          if (!peerMap) {
            peerMap = new Map()
            cooccurs.set(a, peerMap)
          }
          for (let j = 0; j < list.length; j++) {
            if (i === j) continue
            const b = list[j]
            const prev = peerMap.get(b)
            if (prev) prev.count++
            else peerMap.set(b, { count: 1, line })
          }
        }
      }
    })

    rec.entryHits = entryHits
    rec.cooccurs = cooccurs
  }
}
