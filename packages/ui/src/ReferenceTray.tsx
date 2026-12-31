import { useEffect, useMemo, useState } from 'react'
import {
  buildLogicChain,
  diffWordTokens,
  resolveEntityAtPoint,
  type Chapter,
  type EntryReferenceReport,
  type ForeshadowingItem,
  type ReferenceHit,
  type TimelineChapterInput,
} from '../../core/src/browser'
import type { HostBridge, JumpRequest } from './bridge/hostBridge'
import { useEntries } from './entries'
import type { TrayTab } from './InlineReferences'
import { ArrowLeft, ArrowUpRight, Copy, Data, Difference, GitBranch, History, Issue, Layers, Search, X } from './symbols'

type RefFilter = 'all' | 'explicit' | 'ambiguous'

export function ReferenceTray({
  right,
  toggleDock,
  entryIndex,
  initialTab = 'versions',
  initialVariantId,
  chapters,
  currentChapter,
  currentChapterId,
  currentSourcePath,
  currentBranch,
  foreshadowingItems,
  bridge,
  canReturn,
  onReturnOrigin,
  onNavigateEntry,
  onTabChange,
  onJumpReference,
  onEditDefinition,
  onClose,
  notify,
}: {
  right: boolean
  toggleDock?: () => void
  entryIndex: number
  initialTab?: TrayTab
  initialVariantId?: string
  chapters: Pick<Chapter, 'refLinks' | 'id' | 'title' | 'paragraphs' | 'sourcePath' | 'storyTime' | 'storyTimeLabel' | 'pov'>[]
  currentChapter?: Chapter
  currentChapterId: string
  currentSourcePath?: string
  currentBranch?: string
  foreshadowingItems?: ForeshadowingItem[]
  bridge: HostBridge
  canReturn?: boolean
  onReturnOrigin?(): void
  onNavigateEntry(index: number): void
  onTabChange?(tab: TrayTab, variantId?: string): void
  onJumpReference(target: JumpRequest): void
  onEditDefinition?(index: number): void
  onClose(): void
  notify(msg: string): void
}) {
  const entries = useEntries()
  const entry = entries[entryIndex]
  const [tab, setTab] = useState<TrayTab>(initialTab)
  const [history, setHistory] = useState<number[]>([])
  const [leftVar, setLeftVar] = useState(0)
  const [rightVar, setRightVar] = useState(1)
  const [compareVariants, setCompareVariants] = useState(false)
  const [refFilter, setRefFilter] = useState<RefFilter>('all')
  const [report, setReport] = useState<EntryReferenceReport>()
  const [loadingRefs, setLoadingRefs] = useState(false)

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab, entryIndex])

  useEffect(() => {
    setRefFilter('all')
  }, [entryIndex])

  useEffect(() => {
    if (!entry?.variants?.length) {
      setLeftVar(0)
      setRightVar(1)
      setCompareVariants(false)
      return
    }
    if (initialVariantId) {
      const wanted = initialVariantId.toLowerCase()
      const idx = entry.variants.findIndex(
        (v) =>
          v.id.toLowerCase() === wanted ||
          v.label.toLowerCase() === wanted ||
          v.label.toLowerCase().startsWith(wanted),
      )
      if (idx >= 0) setLeftVar(idx)
    } else {
      setLeftVar(0)
    }
    setRightVar(entry.variants.length > 1 ? 1 : 0)
  }, [entry, initialVariantId])

  useEffect(() => {
    if (!entry || !bridge.queryReferences) {
      setReport(undefined)
      return
    }
    let alive = true
    setLoadingRefs(true)
    void bridge
      .queryReferences(entryIndex)
      .then((next) => {
        if (alive) {
          setReport(next)
          setLoadingRefs(false)
        }
      })
      .catch(() => {
        if (alive) setLoadingRefs(false)
      })
    return () => {
      alive = false
    }
  }, [bridge, entry, entryIndex, chapters])

  const fallbackChain = useMemo(
    () => (report ? report.logicChain : buildLogicChain(entryIndex, entries, chapters)),
    [report, entryIndex, entries, chapters],
  )
  const chain = report?.logicChain ?? fallbackChain

  const isScholar = useMemo(() => {
    if (bridge.preset === 'scholarly') return true
    if (bridge.preset === 'novel') return false
    return entries.some(
      (e) =>
        e.category === 'source' ||
        e.category === 'concept' ||
        e.category === 'proposition' ||
        e.category === 'data' ||
        Boolean(e.dataBindings?.length),
    )
  }, [bridge.preset, entries])

  const filteredGroups = useMemo(() => {
    if (!report) return []
    const accept = (h: ReferenceHit) =>
      refFilter === 'all' ? true : refFilter === 'explicit' ? h.explicit : Boolean(h.ambiguous)
    return report.groups
      .map((vol) => {
        const chs = vol.chapters
          .map((ch) => ({ ...ch, hits: ch.hits.filter(accept) }))
          .filter((ch) => ch.hits.length > 0)
        return {
          ...vol,
          chapters: chs,
          hitCount: chs.reduce((sum, ch) => sum + ch.hits.length, 0),
        }
      })
      .filter((vol) => vol.hitCount > 0)
  }, [report, refFilter])

  const ambiguousCount = useMemo(() => {
    if (!report) return 0
    let count = 0
    for (const v of report.groups) {
      for (const ch of v.chapters) {
        for (const h of ch.hits) {
          if (h.ambiguous) count++
        }
      }
    }
    return count
  }, [report])

  const explicitCount = useMemo(() => {
    if (!report) return 0
    let count = 0
    for (const v of report.groups) {
      for (const ch of v.chapters) {
        for (const h of ch.hits) {
          if (h.explicit) count++
        }
      }
    }
    return count
  }, [report])

  if (!entry) return null

  const variants = entry.variants ?? []
  const hasVariants = variants.length >= 2
  const hasData = (entry.dataBindings?.length ?? 0) > 0
  const vA = variants[Math.min(leftVar, Math.max(0, variants.length - 1))]
  const vB = variants[Math.min(rightVar, Math.max(0, variants.length - 1))]
  const variantDiff = hasVariants && compareVariants && vA && vB ? diffWordTokens(vA.text, vB.text) : null
  const cooccurrences = chain.cooccurrences ?? []
  const totalRefs = report ? report.totalHits : chain.mentions.length
  const showTimelineTab = !isScholar || Boolean(entry.timeline?.length)

  const timelineChapters = useMemo<TimelineChapterInput[]>(() => {
    if (bridge.chapterTimes?.length) {
      return bridge.chapterTimes.map((ct) => ({
        id: ct.chapterId,
        title: ct.chapterTitle,
        sourcePath: ct.sourcePath,
        storyTime: ct.explicitStoryTime ? ct.storyTime : undefined,
        storyTimeLabel: ct.storyTimeLabel,
      }))
    }
    if (chapters.length > 0) return chapters
    return currentChapter ? [currentChapter] : []
  }, [bridge.chapterTimes, chapters, currentChapter])

  const temporalSnap = useMemo(() => {
    if (!currentChapter) return undefined
    return resolveEntityAtPoint({
      entry,
      chapter: currentChapter,
      allChapters: timelineChapters,
      currentBranch: currentBranch ?? bridge.currentBranch,
      foreshadowingItems: foreshadowingItems ?? bridge.foreshadowingItems,
      allEntries: entries,
    })
  }, [entry, currentChapter, timelineChapters, currentBranch, bridge.currentBranch, foreshadowingItems, bridge.foreshadowingItems, entries])

  function drillTo(nextIdx: number) {
    if (nextIdx === entryIndex || !entries[nextIdx]) return
    setHistory((h) => [...h, entryIndex])
    onNavigateEntry(nextIdx)
  }

  function goBack() {
    if (!history.length) return
    const prev = history[history.length - 1]
    setHistory((h) => h.slice(0, -1))
    onNavigateEntry(prev)
  }

  function cycleLeft() {
    if (variants.length < 2) return
    const next = (leftVar + 1) % variants.length
    setLeftVar(next)
    if (next === rightVar) setRightVar((next + 1) % variants.length)
  }

  function cycleRight() {
    if (variants.length < 2) return
    const next = (rightVar + 1) % variants.length
    setRightVar(next)
    if (next === leftVar) setLeftVar((next + 1) % variants.length)
  }

  return (
    <section className="reference-tray" role="region" aria-label="考据与引用反查台">
      <header className="tray-header">
        <div className="tray-title">
          {history.length > 0 && (
            <button title="返回上一节点" className="tray-back" onClick={goBack}>
              <ArrowLeft />
              返回
            </button>
          )}
          <strong>{entry.name}</strong>
          {entry.id && entry.id !== entry.name && <code className="tray-id">@{entry.id}</code>}
          {entry.originalTerm && <span className="tray-orig">{entry.originalTerm}</span>}
          <small className="tray-kind">{entry.kind}</small>
        </div>

        <div
          className="tray-tabs tabs"
          role="tablist"
          aria-label="考据视图"
          onKeyDown={(e) => {
            if (e.altKey || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return
            const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]'))
            const current = tabs.findIndex((n) => n === document.activeElement)
            const i =
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? tabs.length - 1
                  : (current + tabs.length + (e.key === 'ArrowLeft' ? -1 : 1)) % tabs.length
            e.preventDefault()
            tabs[i].focus()
            tabs[i].click()
          }}
        >
          <button
            role="tab"
            aria-selected={tab === 'versions'}
            tabIndex={tab === 'versions' ? 0 : -1}
            aria-pressed={tab === 'versions'}
            onClick={() => {
              setTab('versions')
              onTabChange?.('versions', vA?.id)
            }}
          >
            <Layers />
            {hasVariants ? `版本 (${variants.length})` : '词条'}
          </button>
          <button
            role="tab"
            aria-selected={tab === 'references'}
            tabIndex={tab === 'references' ? 0 : -1}
            aria-pressed={tab === 'references'}
            onClick={() => {
              setTab('references')
              onTabChange?.('references', vA?.id)
            }}
          >
            <Search />
            引用反查 ({totalRefs})
          </button>
          <button
            role="tab"
            aria-selected={tab === 'logic'}
            tabIndex={tab === 'logic' ? 0 : -1}
            aria-pressed={tab === 'logic'}
            onClick={() => {
              setTab('logic')
              onTabChange?.('logic', vA?.id)
            }}
          >
            <GitBranch />
            {isScholar ? '论证关系' : '关系线索'} ({chain.upstream.length + chain.downstream.length + chain.conflicts.length + cooccurrences.length})
          </button>
          {showTimelineTab && (
            <button
              role="tab"
              aria-selected={tab === 'timeline'}
              tabIndex={tab === 'timeline' ? 0 : -1}
              aria-pressed={tab === 'timeline'}
              onClick={() => {
                setTab('timeline')
                onTabChange?.('timeline', vA?.id)
              }}
            >
              <History />
              时点档案
            </button>
          )}
          {hasData && (
            <button
              role="tab"
              aria-selected={tab === 'data'}
              tabIndex={tab === 'data' ? 0 : -1}
              aria-pressed={tab === 'data'}
              onClick={() => {
                setTab('data')
                onTabChange?.('data', vA?.id)
              }}
            >
              <Data />
              实验数据 ({entry.dataBindings!.length})
            </button>
          )}
        </div>

        <div className="tray-tools">
          {canReturn && onReturnOrigin && (
            <button
              className="tray-action"
              title="返回跳转前的原选区"
              onClick={onReturnOrigin}
            >
              <ArrowLeft />
              <span>返回原选区</span>
            </button>
          )}
          {tab === 'versions' && hasVariants && (
            <button
              className="tray-action"
              title="两版对照"
              aria-pressed={compareVariants}
              onClick={() => setCompareVariants(!compareVariants)}
            >
              <Difference />
              <span>两版对照</span>
            </button>
          )}
          {onEditDefinition && (
            <button
              className="tray-action"
              title="打开设定卡可视化编辑器 (F12)"
              onClick={() => onEditDefinition(entryIndex)}
            >
              <span>编辑设定卡</span>
              <ArrowUpRight />
            </button>
          )}
          {toggleDock && (
            <button title={right ? '停靠到底部' : '停靠到右侧'} onClick={toggleDock}>
              {right ? '底部' : '右侧'}
            </button>
          )}
          <button title="收起考据台并回到原选区 (Esc)" onClick={onClose}>
            <X />
          </button>
        </div>
      </header>

      <div className="tray-body">
        {tab === 'versions' && (
          <div className="tray-versions">
            {variants.length > 0 ? (
              compareVariants && vA && vB && variantDiff ? (
                <div className="variant-compare">
                  <div className="variant-col">
                    <header>
                      <button className="variant-switch" title="点击切换基准版本" onClick={cycleLeft}>
                        <strong>{vA.label}</strong>
                        {vA.locus && <small>{vA.locus}</small>}
                      </button>
                      <button
                        className="quiet-link"
                        onClick={async () => {
                          await bridge.copy(vA.text)
                          notify(`已复制「${vA.label}」原文`)
                        }}
                      >
                        <Copy />
                        复制
                      </button>
                    </header>
                    <p>
                      {variantDiff
                        .filter((t) => t.kind !== 'insert')
                        .map((tok, idx) =>
                          tok.kind === 'delete' ? (
                            <mark className="diff-del" key={idx}>
                              {tok.text}
                            </mark>
                          ) : (
                            <span key={idx}>{tok.text}</span>
                          ),
                        )}
                    </p>
                  </div>
                  <div className="variant-col">
                    <header>
                      <button className="variant-switch" title="点击切换对照版本" onClick={cycleRight}>
                        <strong>{vB.label}</strong>
                        {vB.locus && <small>{vB.locus}</small>}
                      </button>
                      <button
                        className="quiet-link"
                        onClick={async () => {
                          await bridge.copy(vB.text)
                          notify(`已复制「${vB.label}」原文`)
                        }}
                      >
                        <Copy />
                        复制
                      </button>
                    </header>
                    <p>
                      {variantDiff
                        .filter((t) => t.kind !== 'delete')
                        .map((tok, idx) =>
                          tok.kind === 'insert' ? (
                            <mark className="diff-ins" key={idx}>
                              {tok.text}
                            </mark>
                          ) : (
                            <span key={idx}>{tok.text}</span>
                          ),
                        )}
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="variant-bar">
                    <div className="variant-strip">
                      {variants.map((v, i) => (
                        <button
                          key={v.id}
                          aria-pressed={leftVar === i}
                          onClick={() => {
                            setLeftVar(i)
                            onTabChange?.(tab, v.id)
                          }}
                        >
                          {v.label}
                        </button>
                      ))}
                    </div>
                    {vA && (
                      <div className="variant-meta">
                        {vA.locus && <span>{vA.locus}</span>}
                        <button
                          className="quiet-link"
                          onClick={async () => {
                            await bridge.copy(vA.text)
                            notify(`已复制「${vA.label}」原文`)
                          }}
                        >
                          <Copy />
                          复制引文
                        </button>
                      </div>
                    )}
                  </div>
                  {vA && <p className="tray-prose">{vA.text}</p>}
                </>
              )
            ) : (
              <>
                <p className="tray-overview">
                  {entry.summary}
                  {entry.origin && <small> · {entry.origin}</small>}
                </p>
                {entry.aliases && entry.aliases.length > 0 && (
                  <p className="tray-aliases">
                    别名：{entry.aliases.join('、')}
                    {entry.explicit ? '（仅显式引用匹配）' : ''}
                  </p>
                )}
                <p className="tray-prose">{entry.detail}</p>
              </>
            )}
          </div>
        )}

        {tab === 'references' && (
          <div className="tray-refs">
            <div className="ref-filter-bar">
              <div className="ref-filter-pills" role="group" aria-label="引用筛选">
                <button aria-pressed={refFilter === 'all'} onClick={() => setRefFilter('all')}>
                  全部 ({totalRefs})
                </button>
                <button aria-pressed={refFilter === 'explicit'} onClick={() => setRefFilter('explicit')}>
                  明确引用 ({explicitCount})
                </button>
                {ambiguousCount > 0 && (
                  <button aria-pressed={refFilter === 'ambiguous'} onClick={() => setRefFilter('ambiguous')}>
                    同名待确认 ({ambiguousCount})
                  </button>
                )}
              </div>
              <small className="ref-summary-meta">
                {loadingRefs
                  ? '正在增量汇总全书引用…'
                  : report
                    ? `共 ${report.chapterCount} 章命中 ${report.totalHits} 处`
                    : `共 ${chain.mentions.length} 处`}
              </small>
            </div>

            {filteredGroups.length === 0 ? (
              <p className="empty-col">
                {loadingRefs ? '正在检索全书索引…' : '当前筛选条件下未找到全书正文引用'}
              </p>
            ) : (
              <div className="ref-volume-list">
                {filteredGroups.map((vol) => (
                  <div key={vol.volume} className="ref-volume-group">
                    <h4 className="ref-volume-title">
                      <span>{vol.volume}</span>
                      <small>{vol.hitCount} 处</small>
                    </h4>
                    {vol.chapters.map((ch) => {
                      const isCurrent =
                        (currentSourcePath && ch.sourcePath === currentSourcePath) ||
                        (!currentSourcePath && ch.chapterId === currentChapterId)
                      return (
                        <div key={ch.sourcePath} className="ref-chapter-group">
                          <div className="ref-chapter-head">
                            <strong>{ch.chapterTitle}</strong>
                            {isCurrent && <span className="ref-badge current">本章</span>}
                            <small>{ch.hits.length} 处</small>
                          </div>
                          <div className="ref-hit-list">
                            {ch.hits.map((hit, idx) => (
                              <button
                                key={`${hit.line}-${hit.start}-${idx}`}
                                className="logic-item mention ref-hit-row"
                                onClick={() =>
                                  onJumpReference({
                                    id: hit.chapterId,
                                    sourcePath: hit.sourcePath,
                                    line: hit.line,
                                    fromOffset: hit.start,
                                    toOffset: hit.start + hit.length,
                                  })
                                }
                              >
                                <span className="ref-hit-meta">
                                  <b>¶{String(hit.line + 1).padStart(2, '0')}</b>
                                  {hit.explicit && <em className="ref-tag explicit">明确引用</em>}
                                  {hit.ambiguous && <em className="ref-tag ambiguous">同名</em>}
                                  {hit.variantId && <em className="ref-tag">{hit.variantId}</em>}
                                  {hit.locator && <em className="ref-tag">{hit.locator}</em>}
                                </span>
                                <small>{hit.excerpt}</small>
                              </button>
                            ))}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'logic' && (
          <div className="tray-logic">
            {chain.hasCycle && (
              <div className="logic-cycle-alert">
                <Issue />
                检测到概念依赖环路，请复核前提与推论定义顺序。
              </div>
            )}
            <div className="logic-grid">
              <div className="logic-col">
                <h4>{isScholar ? '上游依据 · 前提与数据' : '明确关系 · 上游与来源'}</h4>
                {chain.upstream.length === 0 ? (
                  <small className="empty-col">
                    {isScholar ? '无显式上游前提（基础设定或公理）' : '尚未在设定卡记录明确上游关系'}
                  </small>
                ) : (
                  chain.upstream.map((u, i) => (
                    <button
                      key={i}
                      className="logic-item"
                      disabled={u.entryIndex === null}
                      onClick={() => u.entryIndex !== null && drillTo(u.entryIndex)}
                    >
                      <strong>{u.label}</strong>
                      {u.detail && <small>{u.detail}</small>}
                    </button>
                  ))
                )}
              </div>

              <div className="logic-col">
                <h4>{isScholar ? '下游推论 · 商榷与引用' : '明确关系 · 影响与冲突'}</h4>
                {chain.conflicts.map((c, i) => (
                  <button
                    key={'c-' + i}
                    className="logic-item conflict"
                    disabled={c.entryIndex === null}
                    onClick={() => c.entryIndex !== null && drillTo(c.entryIndex)}
                  >
                    <strong>
                      <Issue />
                      {c.label}
                    </strong>
                    <small>{c.detail ?? '存在理论或设定冲突'}</small>
                  </button>
                ))}
                {chain.downstream.length === 0 && chain.conflicts.length === 0 ? (
                  <small className="empty-col">
                    {isScholar ? '暂无明确记录的下游推论或商榷' : '暂无明确记录的关联或冲突（同段出现请看右侧共现线索）'}
                  </small>
                ) : (
                  chain.downstream.map((d, i) => (
                    <button
                      key={i}
                      className="logic-item"
                      disabled={d.entryIndex === null}
                      onClick={() => d.entryIndex !== null && drillTo(d.entryIndex)}
                    >
                      <strong>{d.label}</strong>
                      {d.detail && <small>{d.detail}</small>}
                    </button>
                  ))
                )}
              </div>

              <div className="logic-col">
                <h4>同段共现线索 ({cooccurrences.length})</h4>
                {cooccurrences.length === 0 ? (
                  <small className="empty-col">暂无与其他词条的同段共现记录</small>
                ) : (
                  cooccurrences.map((co, i) => (
                    <button
                      key={i}
                      className="logic-item cooccur"
                      disabled={co.entryIndex === null}
                      onClick={() => co.entryIndex !== null && drillTo(co.entryIndex)}
                    >
                      <strong>{co.label}</strong>
                      <small>{co.detail ?? '正文同段出现'}（仅线索，非因果依赖）</small>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'timeline' && temporalSnap && (
          <div className="tray-timeline">
            <div className="timeline-banner">
              <span>
                第 {temporalSnap.narrativeOrder} 章 · 故事时间 <b>{temporalSnap.storyTime}</b>
                {temporalSnap.storyTimeLabel ? `（${temporalSnap.storyTimeLabel}）` : ''}
              </span>
              {temporalSnap.isFlashback && <span className="ref-tag ambiguous">倒叙/插叙</span>}
              <span className="ref-tag explicit">
                剧情线：{temporalSnap.branch === 'main' ? '主线' : temporalSnap.branch}
              </span>
              {temporalSnap.hiddenFutureCount > 0 && (
                <span className="ref-tag">已屏蔽后续 {temporalSnap.hiddenFutureCount} 条</span>
              )}
              {temporalSnap.hiddenBranchCount > 0 && (
                <span className="ref-tag">已隔离他线 {temporalSnap.hiddenBranchCount} 条</span>
              )}
            </div>

            <div className="timeline-grid">
              <div className="timeline-card">
                <h4>当时状态与所持物品</h4>
                {Object.keys(temporalSnap.currentState).length === 0 && temporalSnap.items.length === 0 ? (
                  <small className="empty-col">截至当前故事时间暂无已记录状态或物品</small>
                ) : (
                  <>
                    {Object.keys(temporalSnap.currentState).length > 0 && (
                      <div className="def-state-pills">
                        {Object.entries(temporalSnap.currentState).map(([k, v]) => (
                          <span key={k} className="def-state-pill">
                            {k}：{v}
                          </span>
                        ))}
                      </div>
                    )}
                    {temporalSnap.items.map((it) => (
                      <div key={it.id} className="timeline-ev-row">
                        <span>
                          <b>{it.keyword || '物品'}</b> · {it.summary}
                        </span>
                        {it.chapter && (
                          <button
                            type="button"
                            className="quiet-link"
                            onClick={() =>
                              onJumpReference({
                                id: it.chapter!,
                                line: it.sourceLine ?? 0,
                              })
                            }
                          >
                            {it.chapter}
                            <ArrowUpRight />
                          </button>
                        )}
                      </div>
                    ))}
                  </>
                )}
              </div>

              <div className="timeline-card">
                <h4>角色当时已知信息 ({temporalSnap.knowledge.length})</h4>
                {temporalSnap.knowledge.length === 0 ? (
                  <small className="empty-col">截至本故事时间，该角色尚未掌握后续秘密</small>
                ) : (
                  temporalSnap.knowledge.map((k) => (
                    <div key={k.id} className="timeline-ev-row">
                      <span>{k.summary}</span>
                      {k.chapter && (
                        <button
                          type="button"
                          className="quiet-link"
                          onClick={() =>
                            onJumpReference({
                              id: k.chapter!,
                              line: k.sourceLine ?? 0,
                            })
                          }
                        >
                          {k.chapter}
                          <ArrowUpRight />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="timeline-card">
                <h4>已发生履历 ({temporalSnap.recentEvents.length})</h4>
                {temporalSnap.recentEvents.length === 0 ? (
                  <small className="empty-col">暂无此时间点前的履历事件（可在设定卡中添加动态时间线）</small>
                ) : (
                  temporalSnap.recentEvents.map((ev) => (
                    <div key={ev.id} className="timeline-ev-row">
                      <span>
                        <small>{ev.storyTimeLabel || (ev.chapter ? ev.chapter : `T=${ev.storyTime}`)}</small>{' '}
                        {ev.summary}
                      </span>
                      {ev.chapter && (
                        <button
                          type="button"
                          className="quiet-link"
                          onClick={() =>
                            onJumpReference({
                              id: ev.chapter!,
                              line: ev.sourceLine ?? 0,
                            })
                          }
                        >
                          回看原文
                          <ArrowUpRight />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="timeline-card">
                <h4>
                  未回收伏笔 ({temporalSnap.openForeshadowing.length})
                  {temporalSnap.unverifiedEvents.length > 0 && ` · 待核实 (${temporalSnap.unverifiedEvents.length})`}
                </h4>
                {temporalSnap.openForeshadowing.length === 0 && temporalSnap.unverifiedEvents.length === 0 ? (
                  <small className="empty-col">当前无关联未回收伏笔或待核实记录</small>
                ) : (
                  <>
                    {temporalSnap.openForeshadowing.map((f) => (
                      <div key={f.id} className="timeline-ev-row">
                        <span>
                          <b>{f.title}</b>（{f.plantedChapter} 埋设
                          {f.expectedResolveChapter ? ` · 预计 ${f.expectedResolveChapter} 回收` : ''}）
                        </span>
                        {f.plantedChapter && (
                          <button
                            type="button"
                            className="quiet-link"
                            onClick={() => onJumpReference({ id: f.plantedChapter, line: 0 })}
                          >
                            埋设章
                            <ArrowUpRight />
                          </button>
                        )}
                      </div>
                    ))}
                    {temporalSnap.unverifiedEvents.map((u) => (
                      <div key={u.id} className="timeline-ev-row is-unverified">
                        <span>
                          <em className="ref-tag ambiguous">待核实</em> {u.summary}（缺少有效章节或故事时间）
                        </span>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'data' && hasData && (
          <div className="tray-data">
            {entry.dataBindings!.map((b, i) => (
              <div key={i} className="data-row">
                <div className="data-meta">
                  <strong>{b.label ?? b.key}</strong>
                  <small>
                    <code>{b.file}</code> · <code>{b.key}</code>
                    {b.generatedBy ? ` · ${b.generatedBy}` : ''}
                  </small>
                </div>
                <div className="data-val">
                  <span className="live-value">
                    {b.liveValue ?? b.value ?? '未读取'}
                    {b.unit ? ' ' + b.unit : ''}
                  </span>
                  {bridge.openFile && (
                    <button className="quiet-link" onClick={() => bridge.openFile?.(b.file)}>
                      打开数据
                      <ArrowUpRight />
                    </button>
                  )}
                  {bridge.openFile && b.generatedBy && (
                    <button className="quiet-link" onClick={() => bridge.openFile?.(b.generatedBy!)}>
                      打开脚本
                      <ArrowUpRight />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
