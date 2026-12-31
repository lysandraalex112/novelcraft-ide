import { normalizeBookPath } from './bookIndex'
import { displayEquation } from './latex'
import type {
  Chapter,
  Diagnostic,
  EntityTemporalSnapshot,
  EntityTimelineEvent,
  Entry,
  ForeshadowingItem,
  ResolvedChapterTime,
} from './types'

export type TimelineChapterInput = Pick<
  Chapter,
  'id' | 'title' | 'storyTime' | 'storyTimeLabel' | 'sourcePath' | 'pov'
>

export type ChapterTimelineIndex = {
  list: ResolvedChapterTime[]
  byId: Map<string, ResolvedChapterTime | null>
  bySourcePath: Map<string, ResolvedChapterTime | null>
}

export function normalizeBranchName(raw?: string): string {
  const label = (raw ?? '').trim()
  // 原始分支名不能包含空格。仅解析带空格的旧界面标签，保留合法名称中的前缀和大小写。
  if (label === '定稿分支 · main') return 'main'
  const branch = label.match(/\s\((\S+)\)$/)?.[1] ?? label.replace(/^支线\s+[·:：-]\s*/, '')
  if (!branch || branch === '主线' || branch === 'main' || branch === 'master') return 'main'
  return branch
}

export function isBranchCompatible(eventBranch?: string, currentBranch?: string): boolean {
  const raw = (eventBranch ?? '').trim()
  if (!raw || raw === '*' || raw.toLowerCase() === 'all' || raw === '全部') return true
  return normalizeBranchName(raw) === normalizeBranchName(currentBranch)
}

export function resolveChapterTimeline(chapters: TimelineChapterInput[]): ChapterTimelineIndex {
  const list: ResolvedChapterTime[] = []
  const byId = new Map<string, ResolvedChapterTime | null>()
  const bySourcePath = new Map<string, ResolvedChapterTime | null>()

  let maxStoryTimeSoFar = -Infinity
  chapters.forEach((ch, idx) => {
    const explicitStoryTime = typeof ch.storyTime === 'number' && Number.isFinite(ch.storyTime)
    const storyTime = explicitStoryTime ? ch.storyTime! : idx + 1
    const isFlashback = idx > 0 && storyTime < maxStoryTimeSoFar
    if (storyTime > maxStoryTimeSoFar) maxStoryTimeSoFar = storyTime

    const sourcePath = ch.sourcePath ? normalizeBookPath(ch.sourcePath) : ch.id
    const resolved: ResolvedChapterTime = {
      sourcePath,
      chapterId: ch.id,
      chapterTitle: ch.title,
      narrativeIndex: idx,
      storyTime,
      storyTimeLabel: ch.storyTimeLabel,
      explicitStoryTime,
      isFlashback,
    }
    list.push(resolved)
    if (ch.sourcePath) {
      if (bySourcePath.has(sourcePath)) {
        bySourcePath.set(sourcePath, null)
      } else {
        bySourcePath.set(sourcePath, resolved)
      }
    }
    if (byId.has(ch.id)) {
      // Ambiguous duplicate chapter ID: never guess visibility from an ambiguous ID
      byId.set(ch.id, null)
    } else {
      byId.set(ch.id, resolved)
    }
  })

  return { list, byId, bySourcePath }
}

export function resolveChapterPoint(
  index: ChapterTimelineIndex,
  chapter: TimelineChapterInput,
): ResolvedChapterTime {
  if (chapter.sourcePath) {
    const byPath = index.bySourcePath.get(normalizeBookPath(chapter.sourcePath))
    if (byPath) return byPath
  }
  const byId = index.byId.get(chapter.id)
  if (byId) return byId
  const explicitStoryTime = typeof chapter.storyTime === 'number' && Number.isFinite(chapter.storyTime)
  return {
    sourcePath: chapter.sourcePath ? normalizeBookPath(chapter.sourcePath) : chapter.id,
    chapterId: chapter.id,
    chapterTitle: chapter.title,
    narrativeIndex: Math.max(0, index.list.length),
    storyTime: explicitStoryTime ? chapter.storyTime! : index.list.length + 1,
    storyTimeLabel: chapter.storyTimeLabel,
    explicitStoryTime,
    isFlashback: false,
  }
}

export function lookupChapterRef(
  index: ChapterTimelineIndex,
  ref?: string,
): { found: ResolvedChapterTime | null; ambiguous: boolean } {
  const key = (ref ?? '').trim()
  if (!key) return { found: null, ambiguous: false }
  const normPath = normalizeBookPath(key)
  if (index.bySourcePath.has(normPath)) {
    const val = index.bySourcePath.get(normPath)
    return val ? { found: val, ambiguous: false } : { found: null, ambiguous: true }
  }
  if (index.byId.has(key)) {
    const val = index.byId.get(key)
    return val ? { found: val, ambiguous: false } : { found: null, ambiguous: true }
  }
  return { found: null, ambiguous: false }
}

export type ResolvedEventPoint = {
  storyTime: number | null
  narrativeIndex: number | null
  chapterInfo?: ResolvedChapterTime
  unverified: boolean
}

export function resolveEventPoint(
  event: EntityTimelineEvent,
  index: ChapterTimelineIndex,
): ResolvedEventPoint {
  if (event.verified === false) {
    const ref = lookupChapterRef(index, event.chapter)
    return {
      storyTime: typeof event.storyTime === 'number' && Number.isFinite(event.storyTime)
        ? event.storyTime
        : ref.found?.storyTime ?? null,
      narrativeIndex: ref.found?.narrativeIndex ?? null,
      chapterInfo: ref.found ?? undefined,
      unverified: true,
    }
  }

  const ref = lookupChapterRef(index, event.chapter)
  if (typeof event.storyTime === 'number' && Number.isFinite(event.storyTime)) {
    return {
      storyTime: event.storyTime,
      narrativeIndex: ref.found?.narrativeIndex ?? null,
      chapterInfo: ref.found ?? undefined,
      unverified: false,
    }
  }
  if (event.chapter) {
    if (ref.found) {
      return {
        storyTime: ref.found.storyTime,
        narrativeIndex: ref.found.narrativeIndex,
        chapterInfo: ref.found,
        unverified: false,
      }
    }
    // Missing or ambiguous chapter reference => 待核实
    return { storyTime: null, narrativeIndex: null, unverified: true }
  }
  // Neither storyTime nor chapter => 待核实
  return { storyTime: null, narrativeIndex: null, unverified: true }
}

function isAfterCurrentPoint(ev: ResolvedEventPoint, cur: ResolvedChapterTime): boolean {
  if (ev.storyTime === null) return true
  if (ev.storyTime > cur.storyTime) return true
  if (
    ev.storyTime === cur.storyTime &&
    ev.narrativeIndex !== null &&
    ev.narrativeIndex > cur.narrativeIndex
  ) {
    return true
  }
  return false
}

function matchesEntityIdentity(entry: Entry, token: string): boolean {
  const t = token.trim().toLowerCase()
  if (!t) return false
  if (entry.name.toLowerCase() === t) return true
  if (entry.id && entry.id.toLowerCase() === t) return true
  return (entry.aliases ?? []).some((a) => a.toLowerCase() === t)
}

function foreshadowingMatchesEntry(item: ForeshadowingItem, entry: Entry): boolean {
  const blob = [item.title, item.keyword, item.description].join(' ')
  if (blob.includes(entry.name)) return true
  if (entry.id && blob.includes(entry.id)) return true
  return (entry.aliases ?? []).some((a) => a.length >= 2 && blob.includes(a))
}

export function resolveEntityAtPoint(options: {
  entry: Entry
  chapter: TimelineChapterInput
  allChapters?: TimelineChapterInput[]
  currentBranch?: string
  foreshadowingItems?: ForeshadowingItem[]
  allEntries?: Entry[]
}): EntityTemporalSnapshot {
  const { entry, chapter, currentBranch, foreshadowingItems = [], allEntries = [] } = options
  const allChapters = options.allChapters?.length ? options.allChapters : [chapter]
  const index = resolveChapterTimeline(allChapters)
  const cur = resolveChapterPoint(index, chapter)
  const branch = normalizeBranchName(currentBranch)

  const available = entry.availableFromChapter ? lookupChapterRef(index,entry.availableFromChapter).found : cur
  const visible = isBranchCompatible(entry.branch, branch) && !!available &&
    (available.storyTime < cur.storyTime || (available.storyTime === cur.storyTime && available.narrativeIndex <= cur.narrativeIndex))
  const active: Array<{ event: EntityTimelineEvent; point: ResolvedEventPoint; seq: number }> = []
  const unverifiedEvents: EntityTimelineEvent[] = []
  let hiddenFutureCount = 0
  let hiddenBranchCount = 0

  ;(visible ? entry.timeline ?? [] : []).forEach((event, seq) => {
    if (!isBranchCompatible(event.branch, branch)) {
      hiddenBranchCount++
      return
    }
    const point = resolveEventPoint(event, index)
    if (point.unverified || point.storyTime === null) {
      unverifiedEvents.push(event)
      return
    }
    if (isAfterCurrentPoint(point, cur)) {
      hiddenFutureCount++
      return
    }
    active.push({ event, point, seq })
  })

  active.sort(
    (a, b) =>
      (a.point.storyTime ?? 0) - (b.point.storyTime ?? 0) ||
      (a.point.narrativeIndex ?? 0) - (b.point.narrativeIndex ?? 0) ||
      a.seq - b.seq,
  )

  const currentState: Record<string, string> = {}
  const items: EntityTimelineEvent[] = []
  const knowledge: EntityTimelineEvent[] = []
  const relations: EntityTemporalSnapshot['relations'] = []
  const knowledgeIds = new Set<string>()

  for (const { event, point } of active) {
    if (event.fields) {
      for (const [k, v] of Object.entries(event.fields)) {
        if (k.trim()) currentState[k.trim()] = v
      }
    }
    if (event.kind === 'item') {
      items.push(event)
    } else if (event.kind === 'knowledge') {
      if (!event.knownBy?.length || event.knownBy.some((who) => matchesEntityIdentity(entry, who))) {
        knowledge.push(event)
        knowledgeIds.add(event.id)
      }
    } else if (event.kind === 'relation') {
      relations.push({
        target: event.fields?.target ?? event.keyword ?? event.summary,
        label: event.fields?.relation ?? event.summary,
        chapter: event.chapter,
        storyTime: point.storyTime ?? undefined,
        sourceLine: event.sourceLine,
      })
    }
  }

  // Pull shared knowledge events recorded on other cards whose `knownBy` includes this entity
  for (const other of visible ? allEntries : []) {
    if (!isBranchCompatible(other.branch, branch)) continue
    if (other === entry || (other.id && entry.id && other.id === entry.id)) continue
    for (const ev of other.timeline ?? []) {
      if (ev.kind !== 'knowledge' || !ev.knownBy?.some((who) => matchesEntityIdentity(entry, who))) {
        continue
      }
      if (!isBranchCompatible(ev.branch, branch)) continue
      const point = resolveEventPoint(ev, index)
      if (point.unverified || point.storyTime === null || isAfterCurrentPoint(point, cur)) continue
      const compositeId = `${other.id ?? other.name}:${ev.id}`
      if (!knowledgeIds.has(compositeId) && !knowledgeIds.has(ev.id)) {
        knowledgeIds.add(compositeId)
        knowledge.push(ev)
      }
    }
  }

  // Open foreshadowing active at current story time on this branch
  const openForeshadowing: ForeshadowingItem[] = []
  for (const f of visible ? foreshadowingItems : []) {
    if (f.status === 'dropped') continue
    if (!isBranchCompatible(f.branch, branch)) continue
    const planted = lookupChapterRef(index, f.plantedChapter).found
    if (!planted || isAfterCurrentPoint({ storyTime: planted.storyTime, narrativeIndex: planted.narrativeIndex, unverified: false }, cur)) {
      continue
    }
    if (f.status === 'resolved') {
      const resolved = lookupChapterRef(index, f.resolvedChapter).found
      if (!resolved || !isAfterCurrentPoint({ storyTime: resolved.storyTime, narrativeIndex: resolved.narrativeIndex, unverified: false }, cur)) {
        continue
      }
    }
    if (foreshadowingMatchesEntry(f, entry)) {
      openForeshadowing.push(f)
    }
  }

  const recentEvents = [...active].reverse().map((a) => a.event)

  return {
    entryId: entry.id,
    entryName: entry.name,
    chapterId: cur.chapterId,
    chapterTitle: cur.chapterTitle,
    narrativeOrder: cur.narrativeIndex + 1,
    storyTime: cur.storyTime,
    storyTimeLabel: cur.storyTimeLabel,
    isFlashback: cur.isFlashback,
    branch,
    currentState,
    items,
    knowledge,
    relations,
    recentEvents,
    openForeshadowing,
    unverifiedEvents,
    hiddenFutureCount,
    hiddenBranchCount,
  }
}

function maskHtmlComments(para: string): string {
  return para.replace(/<!--[\s\S]*?(?:-->|$)/g, (m) => ' '.repeat(m.length))
}

function findKeywordInParagraphs(paragraphs: string[], keyword: string): { line: number; start: number; end: number } | null {
  const kw = keyword.trim()
  if (kw.length < 2) return null
  for (let line = 0; line < paragraphs.length; line++) {
    const raw = paragraphs[line]
    const trimmed = raw.trim()
    if (!trimmed || displayEquation(trimmed) || /^(?:```|~~~)/.test(trimmed)) continue
    const masked = maskHtmlComments(raw)
    const idx = masked.indexOf(kw)
    if (idx >= 0) {
      return { line, start: idx, end: idx + kw.length }
    }
  }
  return null
}

/**
 * Checks story-time, epistemic (premature knowledge), premature item, branch-leak,
 * and overdue foreshadowing contradictions for a chapter, attaching both violation
 * location and source event origin for author judgment.
 */
export function lintChapterTimeline(
  chapter: Chapter,
  options: {
    allChapters?: TimelineChapterInput[]
    entries: Entry[]
    foreshadowingItems?: ForeshadowingItem[]
    currentBranch?: string
  },
): Diagnostic[] {
  const { entries, foreshadowingItems = [], currentBranch } = options
  const allChapters = options.allChapters?.length ? options.allChapters : [chapter]
  const index = resolveChapterTimeline(allChapters)
  const cur = resolveChapterPoint(index, chapter)
  const branch = normalizeBranchName(currentBranch)
  const diagnostics: Diagnostic[] = []
  const seenIds = new Set<string>()

  const pushDiag = (d: Diagnostic) => {
    if (seenIds.has(d.id)) return
    seenIds.add(d.id)
    diagnostics.push(d)
  }

  entries.forEach((entry, entryIndex) => {
    if (!isBranchCompatible(entry.branch, branch)) return
    // 1. Check timeline events (premature items, premature knowledge, branch leaks)
    for (const ev of entry.timeline ?? []) {
      const kw = ev.keyword?.trim()
      if (!kw || kw.length < 2) continue
      if (ev.kind !== 'item' && ev.kind !== 'knowledge') continue

      const branchOk = isBranchCompatible(ev.branch, branch)
      const point = resolveEventPoint(ev, index)
      const isFuture = !point.unverified && point.storyTime !== null && isAfterCurrentPoint(point, cur)

      if (!branchOk || isFuture) {
        const hit = findKeywordInParagraphs(chapter.paragraphs, kw)
        if (!hit) continue

        const originLabel = point.chapterInfo
          ? `${point.chapterInfo.chapterTitle}（${point.chapterInfo.chapterId}，故事时间 ${point.chapterInfo.storyTime}）`
          : ev.chapter
            ? ev.chapter
            : point.storyTime !== null
              ? `故事时间 ${point.storyTime}`
              : '后续设定'

        if (!branchOk) {
          const evBranchLabel = normalizeBranchName(ev.branch) === 'main' ? '主线' : ev.branch!
          pushDiag({
            id: `timeline-branch-${entryIndex}-${ev.id}-${hit.line}-${hit.start}`,
            kind: 'timeline',
            severity: 'warning',
            line: hit.line,
            start: hit.start,
            end: hit.end,
            excerpt: kw,
            title: ev.kind === 'item' ? `跨支线物品串入 · ${kw}` : `跨支线知情串入 · ${kw}`,
            message: `当前位于「${branch === 'main' ? '主线' : branch}」，但「${entry.name}」的「${ev.summary}」仅属于剧情线「${evBranchLabel}」（出处：${originLabel}），请核对是否串线。`,
            entryIndex,
            originChapterId: point.chapterInfo?.chapterId ?? ev.chapter,
            originSourcePath: point.chapterInfo?.sourcePath,
            originLine: ev.sourceLine ?? 0,
          })
        } else {
          pushDiag({
            id: `timeline-future-${entryIndex}-${ev.id}-${hit.line}-${hit.start}`,
            kind: 'timeline',
            severity: 'warning',
            line: hit.line,
            start: hit.start,
            end: hit.end,
            excerpt: kw,
            title: ev.kind === 'item' ? `物品提前出现 · ${kw}` : `角色提前知情 · ${kw}`,
            message:
              ev.kind === 'item'
                ? `本章故事时间（${cur.storyTime}${cur.storyTimeLabel ? ` · ${cur.storyTimeLabel}` : ''}）早于「${entry.name}」获得「${kw}」的节点（${originLabel}：${ev.summary}）。`
                : `本章故事时间（${cur.storyTime}${cur.storyTimeLabel ? ` · ${cur.storyTimeLabel}` : ''}）早于「${entry.name}」得知此秘密的节点（${originLabel}：${ev.summary}），请核对是否提前知情。`,
            entryIndex,
            originChapterId: point.chapterInfo?.chapterId ?? ev.chapter,
            originSourcePath: point.chapterInfo?.sourcePath,
            originLine: ev.sourceLine ?? 0,
          })
        }
      }
    }

    // 2. Check availableFromChapter against storyTime (catches flashback / chronological conflicts)
    if (entry.availableFromChapter) {
      const avail = lookupChapterRef(index, entry.availableFromChapter).found
      if (
        avail &&
        isAfterCurrentPoint(
          { storyTime: avail.storyTime, narrativeIndex: avail.narrativeIndex, unverified: false },
          cur,
        )
      ) {
        const hit = findKeywordInParagraphs(chapter.paragraphs, entry.name)
        if (hit) {
          pushDiag({
            id: `timeline-avail-${entryIndex}-${hit.line}-${hit.start}`,
            kind: 'timeline',
            severity: 'warning',
            line: hit.line,
            start: hit.start,
            end: hit.end,
            excerpt: entry.name,
            title: `时间线冲突 · ${entry.name}`,
            message: `词条「${entry.name}」生效于「${avail.chapterTitle}」（${avail.chapterId}，故事时间 ${avail.storyTime}），晚于当前章故事时间（${cur.storyTime}${cur.isFlashback ? ' · 倒叙/插叙' : ''}）。`,
            entryIndex,
            originChapterId: avail.chapterId,
            originSourcePath: avail.sourcePath,
            originLine: 0,
          })
        }
      }
    }
  })

  // 3. Check overdue open foreshadowing (expectedResolveChapter storyTime <= current storyTime)
  for (const item of foreshadowingItems) {
    if (item.status !== 'open') continue
    if (!isBranchCompatible(item.branch, branch)) continue
    if (!item.expectedResolveChapter) continue

    const expected = lookupChapterRef(index, item.expectedResolveChapter).found
    if (!expected) continue
    const planted = lookupChapterRef(index, item.plantedChapter).found
    if (
      planted &&
      isAfterCurrentPoint(
        { storyTime: planted.storyTime, narrativeIndex: planted.narrativeIndex, unverified: false },
        cur,
      )
    ) {
      continue
    }

    const reachedExpected =
      cur.storyTime > expected.storyTime ||
      (cur.storyTime === expected.storyTime && cur.narrativeIndex >= expected.narrativeIndex)
    if (!reachedExpected) continue

    const hit =
      (item.keyword ? findKeywordInParagraphs(chapter.paragraphs, item.keyword) : null) ?? {
        line: 0,
        start: 0,
        end: Math.min((chapter.paragraphs[0] ?? '').length, 12),
      }
    const isExactExpected = expected.chapterId === cur.chapterId
    pushDiag({
      id: `timeline-overdue-${item.id}-${cur.chapterId}`,
      kind: 'timeline',
      severity: isExactExpected ? 'info' : 'warning',
      line: hit.line,
      start: hit.start,
      end: hit.end,
      excerpt: (chapter.paragraphs[hit.line] ?? '').slice(hit.start, hit.end) || item.title,
      title: isExactExpected ? `伏笔计划本章回收 · ${item.title}` : `伏笔逾期未回收 · ${item.title}`,
      message: `伏笔「${item.title}」埋设于 ${item.plantedChapter || '前文'}，计划在「${expected.chapterTitle}」（${expected.chapterId}）回收，当前仍为待回收状态。`,
      originChapterId: planted?.chapterId ?? (item.plantedChapter || undefined),
      originSourcePath: planted?.sourcePath,
      originLine: 0,
    })
  }

  return diagnostics
}
