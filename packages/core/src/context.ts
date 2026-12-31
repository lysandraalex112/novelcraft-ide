import { withoutAuthorNotes as withoutNotes, publicParagraphs, selectionTouchesNote } from './authorPrivacy'
import { entryUniqueKey } from './bookIndex'
import { buildLogicChain } from './graph'
import { createEntryMatcher } from './matcher'
import { cleanEvidenceText, EvidenceIndex, type EvidenceLocation } from './evidenceSearch'
import {
  isBranchCompatible,
  lookupChapterRef,
  normalizeBranchName,
  resolveChapterPoint,
  resolveChapterTimeline,
  resolveEntityAtPoint,
} from './timeline'
import type { Chapter, ContextPack, ContextSection, Entry, ForeshadowingItem } from './types'

import type { ContextSelectionOptions } from './types'
export type { ContextSelectionOptions } from './types'

export type ContextCandidateItem = {
  id: string
  category: 'style' | 'entity' | 'thread' | 'prev-tail' | 'recent-summaries'
  label: string
  detail?: string
  sourcePath?: string
  tokens: number
  defaultIncluded: boolean
}

export type ContextCandidatesReport = {
  chapterId: string
  storyTime: number
  storyTimeLabel?: string
  isFlashback: boolean
  branch: string
  items: ContextCandidateItem[]
}

export type AssembleContextOptions = {
  chapter: Chapter
  allChapters?: Pick<
    Chapter,
    'id' | 'title' | 'summary' | 'beat' | 'paragraphs' | 'storyTime' | 'storyTimeLabel' | 'sourcePath' | 'pov'
  >[]
  entries: Entry[]
  foreshadowingItems?: ForeshadowingItem[]
  currentBranch?: string
  styleGuide?: string
  selectionText?: string
  budgetTokens?: number
  selection?: ContextSelectionOptions
}

/**
 * Accurate zero-dependency token estimator for mixed Simplified Chinese + English/code text:
 * ~1.5 tokens per CJK character + ~1.3 tokens per whitespace/punctuation-delimited ASCII word.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  const cjk = text.match(/[\p{Script=Han}\u3000-\u303F\uFF00-\uFFEF]/gu)?.length ?? 0
  const nonCjk = text.replace(/[\p{Script=Han}\u3000-\u303F\uFF00-\uFFEF]/gu, ' ')
  const asciiWords = nonCjk.trim() ? nonCjk.trim().split(/\s+/).length : 0
  return Math.ceil(cjk * 1.45 + asciiWords * 1.3)
}

function renderEntryContextBlock(
  e: Entry,
  chapter: Chapter,
  allChapters: NonNullable<AssembleContextOptions['allChapters']>,
  branch: string,
  foreshadowingItems: ForeshadowingItem[] | undefined,
  allEntries: Entry[],
): string {
  const header = `### ${e.name}${e.originalTerm ? ` (${e.originalTerm})` : ''} [${e.kind}]`
  const temporalLines: string[] = []
  if (e.timeline?.length) {
    const snap = resolveEntityAtPoint({
      entry: e,
      chapter,
      allChapters,
      currentBranch: branch,
      foreshadowingItems,
      allEntries,
    })
    const statePairs = Object.entries(snap.currentState)
    if (statePairs.length > 0) {
      temporalLines.push(`- 当时状态：${statePairs.map(([k, v]) => `${k}=${v}`).join('；')}`)
    }
    if (snap.items.length > 0) {
      temporalLines.push(`- 当时所持物品：${snap.items.map((it) => it.summary).join('；')}`)
    }
    if (snap.knowledge.length > 0) {
      temporalLines.push(`- 角色当时已知：${snap.knowledge.map((k) => k.summary).join('；')}`)
    }
    if (snap.relations.length > 0) {
      temporalLines.push(
        `- 当时关系：${snap.relations.map((r) => `${r.target}（${r.label}）`).join('；')}`,
      )
    }
    const otherEvents = snap.recentEvents.filter((ev) => ev.kind === 'event' || (ev.kind === 'state' && !ev.fields))
    if (otherEvents.length > 0) {
      temporalLines.push(
        `- 已发生事实：${otherEvents
          .slice(0, 4)
          .map((ev) => `${ev.chapter ? `[${ev.chapter}] ` : ''}${ev.summary}`)
          .join('；')}`,
      )
    }
    if (snap.unverifiedEvents.length > 0) {
      temporalLines.push(`- （注：另有 ${snap.unverifiedEvents.length} 条缺少时点依据的记录已标为待核实，未自动引入）`)
    }
  }
  const variantLines =
    e.variants
      ?.map((v) => `- ${v.label}${v.locus ? ` (${v.locus})` : ''}：${v.text.slice(0, 260)}`)
      .join('\n') ?? ''
  const dataLines =
    e.dataBindings
      ?.map(
        (b) =>
          `- 实盘数据 ${b.file}#${b.key} = ${b.liveValue ?? b.value ?? '未知'}${b.unit ? ' ' + b.unit : ''}`,
      )
      .join('\n') ?? ''
  return [
    header,
    e.summary,
    temporalLines.join('\n'),
    e.detail.slice(0, 360),
    variantLines,
    dataLines,
  ]
    .filter(Boolean)
    .join('\n')
}

function resolveContextInputs(options: AssembleContextOptions) {
  const { chapter, styleGuide, selectionText, currentBranch, foreshadowingItems } = options
  const allChapters = options.allChapters ?? [chapter]
  const chapterTimeline = resolveChapterTimeline(allChapters)
  const curPoint = resolveChapterPoint(chapterTimeline, chapter)
  const branch = normalizeBranchName(currentBranch)
  const currentIdx = curPoint.narrativeIndex

  const entries: Entry[] = []
  const entryKeys: string[] = []
  options.entries.forEach((entry, origIndex) => {
    if (!isBranchCompatible(entry.branch, branch)) return
    if (foreshadowingItems?.length && entry.category === 'foreshadowing') return
    const first = entry.availableFromChapter
    if (first) {
      const ref = lookupChapterRef(chapterTimeline, first)
      if (
        !ref.found ||
        ref.ambiguous ||
        ref.found.storyTime > curPoint.storyTime ||
        (ref.found.storyTime === curPoint.storyTime && ref.found.narrativeIndex > curPoint.narrativeIndex)
      ) {
        return
      }
    }
    if (!first && (entry.category === 'foreshadowing' || entry.kind === '伏笔')) return
    const key = entryUniqueKey(entry, origIndex)
    const academic = ['concept', 'source', 'proposition', 'data', 'reference'].includes(entry.category ?? '')
    const hasTimeline = Boolean(entry.timeline?.length)
    if (!first && !academic && !hasTimeline) {
      const { id, name, kind, category, aliases, explicit, sourcePath } = entry
      entries.push({ id, name, kind, category, aliases, explicit, sourcePath, summary: '', detail: '', origin: '' })
      entryKeys.push(key)
    } else if (hasTimeline) {
      const { id, name, kind, category, aliases, explicit, relations, timeline, sourcePath } = entry
      entries.push({
        id,
        name,
        kind,
        category,
        aliases,
        explicit,
        relations,
        timeline,
        sourcePath,
        summary: '',
        detail: '',
        origin: '',
      })
      entryKeys.push(key)
    } else {
      entries.push(entry)
      entryKeys.push(key)
    }
  })

  const unique = new Set(entryKeys)
  const duplicateNames: string[] = []
  if (unique.size !== entryKeys.length) {
    const seen = new Set<string>()
    for (const key of entryKeys) {
      if (seen.has(key)) unique.delete(key)
      seen.add(key)
    }
    for (let i = entries.length - 1; i >= 0; i--) {
      if (!unique.has(entryKeys[i])) {
        const dupName = entries[i].name
        if (dupName && !duplicateNames.includes(dupName)) duplicateNames.push(dupName)
        entries.splice(i, 1)
        entryKeys.splice(i, 1)
      }
    }
  }
  const ambiguous = new Set<number>()
  const matcher = createEntryMatcher(entries)
  const focusText = selectionText?.trim() ? withoutNotes(selectionText) : publicParagraphs(chapter.paragraphs).join('\n\n')
  const referencedIndices = new Set<number>()
  for (const line of focusText.split('\n')) {
    for (const hit of matcher.scanLine(line, chapter.refLinks)) {
      if (hit.candidateIndices?.length) {
        for (const i of hit.candidateIndices) ambiguous.add(i)
        continue
      }
      if (hit.index >= 0) referencedIndices.add(hit.index)
    }
  }
  for (const idx of [...referencedIndices]) {
    const entry = entries[idx]
    for (const rel of entry?.relations ?? []) {
      if (rel.kind !== 'dependsOn' && rel.kind !== 'cites' && rel.kind !== 'refines') continue
      const targets = matcher.resolveAllKeys(rel.target)
      if (targets.length > 1) {
        for (const t of targets) ambiguous.add(t)
      }
    }
    const chain = buildLogicChain(idx, entries, [])
    for (const up of chain.upstream) {
      if (up.entryIndex !== null && !ambiguous.has(up.entryIndex)) referencedIndices.add(up.entryIndex)
    }
  }

  const styleContent = styleGuide?.trim() ? withoutNotes(styleGuide).trim().slice(0, 1200) : ''

  let prevTailText = ''
  let prevTitle = ''
  let recentSummariesText = ''
  if (currentIdx > 0 && currentIdx < allChapters.length) {
    const prev = allChapters[currentIdx - 1]
    const prevPoint = resolveChapterPoint(chapterTimeline, prev)
    if (prevPoint.storyTime <= curPoint.storyTime) {
      prevTailText = publicParagraphs(prev.paragraphs).slice(-2).filter(Boolean).join('\n\n').slice(-600)
      prevTitle = prev.title
    }
    recentSummariesText = allChapters
      .slice(Math.max(0, currentIdx - 4), currentIdx)
      .filter((c) => resolveChapterPoint(chapterTimeline, c).storyTime <= curPoint.storyTime)
      .map((c) => `- ${c.title}：${c.summary || c.beat || (publicParagraphs(c.paragraphs)[0] ?? '').slice(0, 80) || ''}`)
      .join('\n')
  }

  const activeLedgerThreads: ForeshadowingItem[] = []
  const openEntryThreads: Array<{ id: string; title: string; line: string; sourcePath?: string }> = []
  if (foreshadowingItems && foreshadowingItems.length > 0) {
    for (const f of foreshadowingItems) {
      if (f.status !== 'open') continue
      if (!isBranchCompatible(f.branch, branch)) continue
      const planted = lookupChapterRef(chapterTimeline, f.plantedChapter).found
      if (!planted) continue
      if (foreshadowingItems.some(other => other !== f && other.id === f.id)) {
        if (f.title && !duplicateNames.includes(f.title)) duplicateNames.push(f.title)
        continue
      }
      if (
        planted.storyTime > curPoint.storyTime ||
        (planted.storyTime === curPoint.storyTime && planted.narrativeIndex > curPoint.narrativeIndex)
      ) {
        continue
      }
      activeLedgerThreads.push(f)
    }
  } else {
    entries.forEach((e, idx) => {
      if (
        !referencedIndices.has(idx) && !ambiguous.has(idx) &&
        (e.category === 'foreshadowing' || e.kind === '伏笔') &&
        e.status !== 'resolved'
      ) {
        openEntryThreads.push({
          id: entryKeys[idx],
          title: e.name,
          line: `- ${e.name}（${e.summary}）：${e.detail.slice(0, 140)}`,
          sourcePath: e.sourcePath,
        })
      }
    })
  }

  return {
    allChapters,
    curPoint,
    branch,
    entries,
    entryKeys,
    referencedIndices,
    ambiguous,
    duplicateNames,
    styleContent,
    prevTailText,
    prevTitle,
    recentSummariesText,
    activeLedgerThreads,
    openEntryThreads,
  }
}

/**
 * Inspects every selectable context item (with exact source & token cost) before generating a task,
 * so authors can explicitly check/uncheck which cards, threads, style guide, and previous summaries enter the task.
 */
export function listContextCandidates(options: AssembleContextOptions): ContextCandidatesReport {
  const ctx = resolveContextInputs(options)
  const items: ContextCandidateItem[] = []

  if (ctx.styleContent) {
    items.push({
      id: 'style',
      category: 'style',
      label: '写作与体例准则',
      detail: '工作区文风规范（自动剥离作者批注）',
      tokens: estimateTokens(ctx.styleContent),
      defaultIncluded: true,
    })
  }

  for (const idx of new Set([...ctx.referencedIndices, ...ctx.ambiguous])) {
    const e = ctx.entries[idx]
    const block = renderEntryContextBlock(
      e,
      options.chapter,
      ctx.allChapters,
      ctx.branch,
      options.foreshadowingItems,
      ctx.entries,
    )
    items.push({
      id: ctx.entryKeys[idx],
      category: 'entity',
      label: `${e.name} [${e.kind}]`,
      detail: e.timeline?.length
        ? `动态时点档案 · 截至时间 ${ctx.curPoint.storyTime}`
        : e.summary || e.origin || '关联词条',
      sourcePath: e.sourcePath,
      tokens: estimateTokens(block),
      defaultIncluded: ctx.referencedIndices.has(idx),
    })
  }

  for (const f of ctx.activeLedgerThreads.slice(0, 8)) {
    const line = `- ${f.title}（${f.plantedChapter} 埋设${f.expectedResolveChapter ? ` · 预计 ${f.expectedResolveChapter} 回收` : ''}）：${f.description.slice(0, 140)}`
    items.push({
      id: f.id,
      category: 'thread',
      label: `伏笔 · ${f.title}`,
      detail: `${f.plantedChapter} 埋设${f.branch && f.branch !== 'main' ? ` · ${f.branch}` : ''}`,
      tokens: estimateTokens(line),
      defaultIncluded: true,
    })
  }

  for (const t of ctx.openEntryThreads.slice(0, 8)) {
    items.push({
      id: t.id,
      category: 'thread',
      label: `伏笔 · ${t.title}`,
      detail: '未回收线索',
      sourcePath: t.sourcePath,
      tokens: estimateTokens(t.line),
      defaultIncluded: true,
    })
  }

  if (ctx.prevTailText) {
    items.push({
      id: 'prev-tail',
      category: 'prev-tail',
      label: `上章衔接尾段（${ctx.prevTitle}）`,
      detail: '用于承接上章结尾节奏',
      tokens: estimateTokens(ctx.prevTailText),
      defaultIncluded: true,
    })
  }

  if (ctx.recentSummariesText.trim()) {
    items.push({
      id: 'recent-summaries',
      category: 'recent-summaries',
      label: '前情摘要',
      detail: '前四章摘要（已按故事时间过滤）',
      tokens: estimateTokens(ctx.recentSummariesText),
      defaultIncluded: true,
    })
  }

  return {
    chapterId: options.chapter.id,
    storyTime: ctx.curPoint.storyTime,
    storyTimeLabel: ctx.curPoint.storyTimeLabel,
    isFlashback: ctx.curPoint.isFlashback,
    branch: ctx.branch,
    items,
  }
}

/** Only the standalone writing tool may choose these by default. A numbered
 * work order uses the author's frozen selection for its whole lifetime. */
export function findWritingLeads(options:AssembleContextOptions,point?:EvidenceLocation) {
  const {chapter,selectionText:text,entries}=options
  if (!text || !chapter.sourcePath || !cleanEvidenceText(text) || text.length>2400) return []
  if (!point) {
    const source=chapter.sourcePath
    for (const [line,raw] of chapter.paragraphs.entries()) {
      const start=raw.indexOf(text)
      if(start<0) continue
      if(point || raw.lastIndexOf(text)!==start) return []
      point={source,line,start,end:start+text.length}
    }
  }
  if(!point || chapter.sourcePath!==point.source) return []
  const index=new EvidenceIndex({chapters:options.allChapters??[chapter],entries,branch:options.currentBranch??'main'})
  try {
    const target=index.focus(point)
    if (target.text!==text) return []
    return index.search(target,{limit:12}).filter(h=>h.rank>0).slice(0,6)
  } catch {return []}
}
export const evidencePosition=({source,line,start,end}:EvidenceLocation)=>({source,line,start,end})

function writingSections(options:AssembleContextOptions):ContextSection[] {
  const plan=options.selection?.trace
  if(!plan || !Array.isArray(plan.passages) || plan.passages.length>6 || !plan.target) return []
  const {chapter,selectionText}=options
  const {source,line,start,end}=plan.target
  if(chapter.sourcePath!==source || !selectionText || chapter.paragraphs[line]?.slice(start,end)!==selectionText ||
    selectionTouchesNote(chapter.paragraphs,line,start,end)) return []
  const chapters=options.allChapters??[chapter]
  const timeline=resolveChapterTimeline(chapters)
  const at=timeline.bySourcePath.get(source)
  if(!at) return []
  const sections:ContextSection[]=[]
  for(const [i,p] of plan.passages.entries()) {
    if (!p || typeof p.source!=='string' || ![p.line,p.start,p.end].every(n=>Number.isSafeInteger(n)&&n>=0) ||
        p.start>=p.end || p.end-p.start>480) return []
    const ref=timeline.bySourcePath.get(p.source)
    if (!ref || ref.storyTime>at.storyTime || ref.narrativeIndex>at.narrativeIndex ||
        (ref.narrativeIndex===at.narrativeIndex && (p.line>line || (p.line===line && p.end>start)))) return []
    const ch=ref.narrativeIndex===at.narrativeIndex?chapter:chapters[ref.narrativeIndex]
    const content=ch.paragraphs[p.line]?.slice(p.start,p.end)
    if (!content || content.length!==p.end-p.start || !cleanEvidenceText(content) ||
        !cleanEvidenceText(ch.title) || selectionTouchesNote(ch.paragraphs,p.line,p.start,p.end)) return []
    sections.push({id:'trace-'+i,title:'相关前文 · 只读 · '+ch.title+' 第 '+(p.line+1)+' 段（不代表人物已知）',
      content,required:true,tokens:estimateTokens(content)})
  }
  return sections
}
export function assembleContextPack(options: AssembleContextOptions): ContextPack {
  const { chapter, currentBranch, foreshadowingItems, selection } = options
  const budgetTokens = Number.isFinite(options.budgetTokens) ? Math.max(0, Math.floor(options.budgetTokens!)) : 6000
  const ctx = resolveContextInputs(options)
  const { curPoint, branch, entries, entryKeys, referencedIndices } = ctx

  const candidateSections: ContextSection[] = []

  // 1. Style guide (controllable via selection.includeStyleGuide)
  if (ctx.styleContent && selection?.includeStyleGuide !== false) {
    candidateSections.push({
      id: 'style',
      title: '写作与体例准则',
      required: true,
      tokens: estimateTokens(ctx.styleContent),
      content: ctx.styleContent,
    })
  }

  // 2. Current chapter meta, story time & branch (required)
  const metaLines = [
    `章节：${chapter.title}（${chapter.id}）`,
    curPoint.explicitStoryTime || curPoint.storyTimeLabel || curPoint.isFlashback
      ? `故事时间：${curPoint.storyTime}${curPoint.storyTimeLabel ? `（${curPoint.storyTimeLabel}）` : ''}${curPoint.isFlashback ? ' [倒叙/插叙：晚于此故事时间的事件已自动屏蔽]' : ''}`
      : '',
    currentBranch ? `当前剧情线：${branch === 'main' ? '主线' : currentBranch}` : '',
    chapter.pov ? `视角：${chapter.pov}` : '',
    chapter.beat ? `本章目标：${chapter.beat}` : '',

  ]
    .filter(Boolean)
    .join('\n')
  candidateSections.push({
    id: 'goal',
    title: '当前章节定位',
    required: true,
    tokens: estimateTokens(metaLines),
    content: metaLines,
  })

  const proof = selection?.evidence
  const trace=writingSections(options)
  candidateSections.push(...trace)
  if (proof) {
    const matches = ctx.allChapters.filter(ch => ch.sourcePath === proof.source)
    const content = matches.length === 1 && (publicParagraphs(matches[0].paragraphs)[proof.line] ?? '').trim()
    if (content) candidateSections.push({
      id:'evidence',title:'作者指定校勘 · 只读 · '+matches[0].title+' 第 '+(proof.line+1)+' 段 · '+proof.source,
      content,required:true,tokens:estimateTokens(content),
    })
  }

  // 3. Referenced entities (controllable via selection.selectedEntryKeys)
  const selectedEntrySet = selection?.selectedEntryKeys ? new Set(selection.selectedEntryKeys) : null
  const chosenIndices = [...referencedIndices].filter((idx) =>
    selectedEntrySet ? selectedEntrySet.has(entryKeys[idx]) : true,
  )
  // Also honor explicitly selected non-referenced entries (if they passed temporal filtering)
  if (selectedEntrySet) {
    entries.forEach((_, idx) => {
      if (!chosenIndices.includes(idx) && selectedEntrySet.has(entryKeys[idx])) {
        chosenIndices.push(idx)
      }
    })
  }
  if (chosenIndices.length > 0) {
    const chosenEntries = chosenIndices.map(i => entries[i])
    const entryBlocks = chosenIndices.map((idx) =>
      renderEntryContextBlock(entries[idx], chapter, ctx.allChapters, branch, undefined, chosenEntries),
    )
    const content = entryBlocks.join('\n\n')
    candidateSections.push({
      id: 'entities',
      title: `关联设定 / 原典 / 数据 (${chosenIndices.length})`,
      required: true,
      tokens: estimateTokens(content),
      content,
    })
  }

  // 4. Open foreshadowing / pending threads (controllable via selection.selectedForeshadowingIds)
  const selectedThreadSet = selection?.selectedForeshadowingIds
    ? new Set(selection.selectedForeshadowingIds)
    : null
  if (foreshadowingItems && foreshadowingItems.length > 0) {
    const activeThreads = ctx.activeLedgerThreads.filter((f) =>
      selectedThreadSet ? selectedThreadSet.has(f.id) : true,
    )
    if (activeThreads.length > 0) {
      const content = activeThreads
        .map(
          (t) =>
            `- ${t.title}（${t.plantedChapter} 埋设${t.expectedResolveChapter ? ` · 预计 ${t.expectedResolveChapter} 回收` : ''}）：${t.description.slice(0, 140)}`,
        )
        .join('\n')
      candidateSections.push({
        id: 'threads',
        title: '待回收伏笔 / 悬置线索',
        required: false,
        tokens: estimateTokens(content),
        content,
      })
    }
  } else {
    const openThreads = ctx.openEntryThreads.filter((t) =>
      selectedThreadSet ? selectedThreadSet.has(t.id) : true,
    )
    if (openThreads.length > 0) {
      const content = openThreads
        .map((t) => t.line)
        .join('\n')
      candidateSections.push({
        id: 'threads',
        title: '待回收伏笔 / 悬置线索',
        required: false,
        tokens: estimateTokens(content),
        content,
      })
    }
  }

  // 5. Previous chapter tail & rolling summaries (controllable)
  if (ctx.prevTailText && selection?.includePrevTail !== false) {
    candidateSections.push({
      id: 'prev-tail',
      title: `上章衔接尾段（${ctx.prevTitle}）`,
      required: false,
      tokens: estimateTokens(ctx.prevTailText),
      content: ctx.prevTailText,
    })
  }
  if (ctx.recentSummariesText.trim() && selection?.includeRecentSummaries !== false) {
    candidateSections.push({
      id: 'recent-summaries',
      title: '前情摘要',
      required: false,
      tokens: estimateTokens(ctx.recentSummariesText),
      content: ctx.recentSummariesText,
    })
  }

  const chosen: ContextSection[] = []
  let markdown = ''
  let omitted = 0
  // Chapter identity has priority even when the style guide is very long.
  candidateSections.sort((a, b) => Number(b.id === 'goal') - Number(a.id === 'goal'))
  for (const section of candidateSections) {
    const content = withoutNotes(section.content)
    const title = withoutNotes(section.title)
    const rendered = '## ' + title + '\n' + content
    const next = markdown ? markdown + '\n\n' + rendered : rendered
    if (estimateTokens(next) > budgetTokens) {
      omitted++
      continue
    }
    chosen.push({ ...section, title, content, tokens: estimateTokens(rendered) })
    markdown = next
  }
  const warnings: string[] = []
  if (selection?.trace && trace.length!==selection.trace.passages?.length) {
    warnings.push('所选前文位置、时点或权限有变化，请重新选取。')
  }
  if (ctx.duplicateNames.length > 0) {
    warnings.push(
      `检测到同名同编号的重复项（${ctx.duplicateNames.join('、')}），已保守排除，请补齐唯一编号后重选。`,
    )
  }
  if (omitted) {
    warnings.push('上下文超出预算，已省略 ' + omitted + ' 项内容。')
  }
  return {
    chapterId: chapter.id,
    budgetTokens,
    totalTokens: estimateTokens(markdown),
    warning: warnings.length > 0 ? warnings.join(' ') : undefined,
    sections: chosen,
    markdown,
  }
}

export function buildRevisionTaskMarkdown(options: {
  heading: string
  chapter: Chapter
  sourceText: string
  instruction: string
  entries: Entry[]
  allChapters?: Pick<
    Chapter,
    'id' | 'title' | 'summary' | 'beat' | 'paragraphs' | 'storyTime' | 'storyTimeLabel' | 'sourcePath' | 'pov'
  >[]
  foreshadowingItems?: ForeshadowingItem[]
  currentBranch?: string
  styleGuide?: string
  context?: ContextPack
  selection?: ContextSelectionOptions
  taskId?: string
}): string {
  const pack =
    options.context ??
    assembleContextPack({
      chapter: options.chapter,
      allChapters: options.allChapters,
      entries: options.entries,
      foreshadowingItems: options.foreshadowingItems,
      currentBranch: options.currentBranch,
      styleGuide: options.styleGuide,
      selectionText: options.sourceText,
      selection: options.selection,
    })

  return [
    `# 改稿工单 · ${options.heading}`,
    options.taskId ? `工单编号：\`${options.taskId}\`` : '',
    options.chapter.sourcePath ? `目标文件：\`${options.chapter.sourcePath}\`` : '',
    '## 改稿要求',
    options.instruction.trim(),
    '## 待处理原文',
    options.sourceText,
    '## 自动挂载上下文（防吃书 / 原典考据 / 实盘数据）',
    pack.warning ?? '',
    pack.markdown,
    '## 交付约定',
    '只通过 novel_submit_revision_result 提交所选范围的候选稿（replacement）和修改理由。保留页首、空行及其余文字。禁止直接改写文稿。',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Shared by the local preview, host approval and transport. */
export function buildModelPreview(instruction: string, selection: string, materials: string): string {
  return ['改稿要求', instruction.trim(), '待改原文', selection, '只读材料', materials].join('\n\n')
}

/** A partial selection must not accidentally include text inside an author note. */
export function overlapsAuthorNote(paragraph: string, start: number, end: number): boolean {
  return selectionTouchesNote([paragraph], 0, start, end)
}
