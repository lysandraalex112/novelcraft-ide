import { useEffect, useMemo, useState } from 'react'
import type { OutlineChapterRow } from '../../core/src/browser'
import type { OutlineBridge } from './bridge/hostBridge'
import { ArrowUpRight, Check, Flag, Layers, ListTree, Search } from './symbols'

const CHAPTER_STATUS_OPTIONS = [
  { value: 'drafting', label: '草稿' },
  { value: 'revising', label: '修订中' },
  { value: 'polished', label: '已润色' },
  { value: 'final', label: '定稿' },
]

type RowDraft = {
  title: string
  beat: string
  pov: string
  status: string
  storyTimeText: string
  storyTimeLabel: string
}

export function OutlineWorkbench({
  bridge,
  epoch,
  notify,
}: {
  bridge: OutlineBridge
  epoch: number
  notify(msg: string): void
}) {
  const [view, setView] = useState<'table' | 'cards'>('table')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({})

  useEffect(() => {
    setDrafts({})
  }, [epoch])

  const totalWords = useMemo(
    () => bridge.rows.reduce((sum, r) => sum + r.wordCount, 0),
    [bridge.rows],
  )

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = bridge.rows.filter((r) => {
      if (statusFilter !== 'all' && (r.status || 'drafting') !== statusFilter) return false
      if (!q) return true
      return [
        r.id,
        r.title,
        r.beat,
        r.pov,
        r.volume,
        ...r.characters,
        ...r.plantedThreads,
        ...r.expectedThreads,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
    const map = new Map<string, OutlineChapterRow[]>()
    for (const row of filtered) {
      const list = map.get(row.volume)
      if (list) list.push(row)
      else map.set(row.volume, [row])
    }
    return [...map.entries()]
  }, [bridge.rows, query, statusFilter])

  const draftOf = (row: OutlineChapterRow): RowDraft =>
    drafts[row.sourcePath] ?? {
      title: row.title,
      beat: row.beat,
      pov: row.pov,
      status: row.status || 'drafting',
      storyTimeText: row.storyTime === undefined ? '' : String(row.storyTime),
      storyTimeLabel: row.storyTimeLabel ?? '',
    }

  const isRowDirty = (row: OutlineChapterRow) => {
    const d = drafts[row.sourcePath]
    if (!d) return false
    const origTime = row.storyTime === undefined ? '' : String(row.storyTime)
    return (
      d.title !== row.title ||
      d.beat !== row.beat ||
      d.pov !== row.pov ||
      d.status !== (row.status || 'drafting') ||
      d.storyTimeText !== origTime ||
      d.storyTimeLabel !== (row.storyTimeLabel ?? '')
    )
  }

  const editRow = (row: OutlineChapterRow, patchRow: Partial<RowDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [row.sourcePath]: { ...draftOf(row), ...patchRow },
    }))
  }

  const saveRow = (row: OutlineChapterRow) => {
    const d = draftOf(row)
    if (!d.title.trim()) {
      notify('章节标题不能为空')
      return
    }
    const rawTime = d.storyTimeText.trim()
    let storyTime: number | null | undefined
    if (rawTime === '') {
      storyTime = row.storyTime !== undefined ? null : undefined
    } else {
      const parsed = Number(rawTime)
      if (!Number.isFinite(parsed)) {
        notify('故事时间请输入数字（如 1、10 或倒叙 -30）')
        return
      }
      storyTime = parsed
    }
    const ok = bridge.updateChapter({
      sourcePath: row.sourcePath,
      title: d.title.trim(),
      beat: d.beat.trim(),
      pov: d.pov.trim(),
      status: d.status,
      storyTime,
      storyTimeLabel: d.storyTimeLabel.trim(),
    })
    if (ok) {
      setDrafts((prev) => {
        const next = { ...prev }
        delete next[row.sourcePath]
        return next
      })
    }
  }

  return (
    <main className="panel workspace entity-workbench outline-workbench" aria-label="全书大纲编排工作台">
      <div role="toolbar" aria-label="大纲工具" className="toolbar entity-toolbar">
        <div className="indicators">
          <span className="entity-crumb">
            <ListTree />
            <strong>{bridge.native ? '全书大纲' : '全书大纲 · ' + bridge.bookTitle}</strong>
            <small>
              {bridge.rows.length} 章 · {totalWords.toLocaleString('zh-CN')} 字
            </small>
          </span>
        </div>

        <div className="tools">
          <div className="preset-segment" role="group" aria-label="大纲视图切换">
            <button title="表格" aria-label="表格" aria-pressed={view === 'table'} onClick={() => setView('table')}>
              <ListTree />
              <span>表格</span>
            </button>
            <button title="卡片墙" aria-label="卡片墙" aria-pressed={view === 'cards'} onClick={() => setView('cards')}>
              <Layers />
              <span>卡片墙</span>
            </button>
          </div>
          {!bridge.native && bridge.openLedger && (
            <button title="打开伏笔台账" onClick={() => bridge.openLedger?.()}>
              <Flag />
              <span>伏笔台账</span>
            </button>
          )}
          {bridge.reload && (
            <button title="刷新全书大纲" onClick={() => bridge.reload?.()}>
              刷新
            </button>
          )}
        </div>
      </div>

      <div className="workbench-body">
        <div className="workbench-controls">
          <div className="ref-filter-pills" role="group" aria-label="状态筛选">
            <button aria-pressed={statusFilter === 'all'} onClick={() => setStatusFilter('all')}>
              全部 ({bridge.rows.length})
            </button>
            {CHAPTER_STATUS_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                aria-pressed={statusFilter === opt.value}
                onClick={() => setStatusFilter(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <label className="workbench-search">
            <Search />
            <input
              aria-label="搜索大纲"
              placeholder="按章名、提要、POV、出场人物或伏笔筛选…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>

        {grouped.length === 0 ? (
          <div className="entity-card">
            <p className="empty-col">暂无匹配的章节记录。</p>
          </div>
        ) : (
          grouped.map(([volume, rows]) => (
            <section key={volume} className="outline-volume">
              <header className="outline-volume-head">
                <h3>{volume}</h3>
                <small>
                  {rows.length} 章 · {rows.reduce((s, r) => s + r.wordCount, 0).toLocaleString('zh-CN')} 字
                </small>
              </header>

              <div className={view === 'cards' ? 'outline-cards' : 'outline-table'}>
                {rows.map((row) => {
                  const d = draftOf(row)
                  const dirty = isRowDirty(row)
                  return (
                    <article key={row.sourcePath} className={'entity-card outline-row' + (dirty ? ' is-dirty' : '')}>
                      <div className="outline-row-head">
                        <code className="tray-id">{row.id}</code>
                        {row.isFlashback && <span className="ref-tag ambiguous">倒叙/插叙</span>}
                        <input
                          aria-label={`章名 ${row.id}`}
                          className="outline-title-input"
                          value={d.title}
                          onChange={(e) => editRow(row, { title: e.target.value })}
                        />
                        <input
                          aria-label={`故事时间 ${row.id}`}
                          className="outline-time-input"
                          value={d.storyTimeText}
                          placeholder="故事时间"
                          title="数字时序（支持负数如 -30 表示倒叙）"
                          onChange={(e) => editRow(row, { storyTimeText: e.target.value })}
                        />
                        <input
                          aria-label={`时间标注 ${row.id}`}
                          className="outline-timelabel-input"
                          value={d.storyTimeLabel}
                          placeholder="时间标注（如 初雪夜）"
                          onChange={(e) => editRow(row, { storyTimeLabel: e.target.value })}
                        />
                        <input
                          aria-label={`视角 ${row.id}`}
                          className="outline-pov-input"
                          value={d.pov}
                          placeholder="视角 POV"
                          onChange={(e) => editRow(row, { pov: e.target.value })}
                        />
                        <select
                          aria-label={`完成状态 ${row.id}`}
                          className="ledger-status-select"
                          value={d.status}
                          onChange={(e) => editRow(row, { status: e.target.value })}
                        >
                          {CHAPTER_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <span className="outline-words">{row.wordCount.toLocaleString('zh-CN')} 字</span>
                        {dirty && (
                          <button
                            type="button"
                            className="primary entity-save-btn"
                            onClick={() => saveRow(row)}
                          >
                            <Check />
                            保存
                          </button>
                        )}
                        <button
                          type="button"
                          className="quiet-link"
                          title={`打开「${row.title}」`}
                          onClick={() =>
                            bridge.jump({
                              id: row.id,
                              sourcePath: row.sourcePath,
                              line: 0,
                            })
                          }
                        >
                          打开
                          <ArrowUpRight />
                        </button>
                      </div>

                      <input
                        aria-label={`提要 ${row.id}`}
                        className="outline-beat-input"
                        value={d.beat}
                        placeholder="一句话记录本章戏剧节拍或核心论题…"
                        onChange={(e) => editRow(row, { beat: e.target.value })}
                      />

                      {(row.characters.length > 0 ||
                        row.plantedThreads.length > 0 ||
                        row.expectedThreads.length > 0) && (
                        <div className="outline-badges">
                          {row.characters.map((name) => (
                            <span className="ref-tag" key={`c-${name}`}>
                              {name}
                            </span>
                          ))}
                          {row.plantedThreads.map((t) => (
                            <span className="ref-tag explicit" key={`p-${t}`}>
                              埋设 · {t}
                            </span>
                          ))}
                          {row.expectedThreads.map((t) => (
                            <span
                              className={
                                'ref-tag ' + (row.overdueThreads.includes(t) ? 'ambiguous' : 'explicit')
                              }
                              key={`e-${t}`}
                            >
                              {row.overdueThreads.includes(t) ? '待回收 · ' : '预期回收 · '}
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>
            </section>
          ))
        )}
      </div>
    </main>
  )
}
