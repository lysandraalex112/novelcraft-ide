import { useEffect, useMemo, useRef, useState } from 'react'
import type { ForeshadowingItem, ForeshadowingStatus } from '../../core/src/browser'
import type { LedgerBridge } from './bridge/hostBridge'
import { ArrowUpRight, Check, Delete, Flag, ListTree, Plus, Search, Source } from './symbols'

type LedgerFilter = 'all' | 'open' | 'resolved' | 'overdue'

function cloneItems(items: ForeshadowingItem[]): ForeshadowingItem[] {
  return items.map((it) => ({ ...it }))
}

export function LedgerEditor({
  bridge,
  epoch,
  notify,
}: {
  bridge: LedgerBridge
  epoch: number
  notify(msg: string): void
}) {
  const { document: ledgerDoc, chapters } = bridge
  const [items, setItems] = useState<ForeshadowingItem[]>(() => cloneItems(ledgerDoc.items))
  const [filter, setFilter] = useState<LedgerFilter>('all')
  const [query, setQuery] = useState('')
  const [showRaw, setShowRaw] = useState(false)
  const syncTimerRef = useRef<number>(0)
  const latestRef = useRef(items)
  latestRef.current = items

  useEffect(() => {
    setItems(cloneItems(ledgerDoc.items))
    setShowRaw(false)
  }, [epoch, ledgerDoc.sourcePath])

  const dirty = useMemo(
    () => JSON.stringify(items) !== JSON.stringify(ledgerDoc.items),
    [items, ledgerDoc.items],
  )

  const chapterIndexById = useMemo(() => {
    const map = new Map<string, number>()
    chapters.forEach((c, idx) => {
      if (!map.has(c.id)) map.set(c.id, idx)
    })
    return map
  }, [chapters])

  const isOverdue = (it: ForeshadowingItem) =>
    it.status === 'open' &&
    Boolean(it.expectedResolveChapter) &&
    chapterIndexById.has(it.expectedResolveChapter)

  const commit = (next: ForeshadowingItem[], immediate = false) => {
    setItems(next)
    latestRef.current = next
    clearTimeout(syncTimerRef.current)
    if (bridge.native) {
      if (immediate) bridge.saveItems(next)
      else syncTimerRef.current = window.setTimeout(() => bridge.saveItems(latestRef.current), 240)
    }
  }

  const handleSave = () => {
    clearTimeout(syncTimerRef.current)
    const ok = bridge.saveItems(latestRef.current)
    if (ok) {
      bridge.saveFile?.()
      if (!bridge.native) notify('已无损保存伏笔台账（保留注释与自定义字段）')
    }
  }

  const handleOpenSource = () => {
    if (bridge.native) {
      clearTimeout(syncTimerRef.current)
      if (dirty) bridge.saveItems(latestRef.current)
      bridge.openSource?.()
    } else {
      setShowRaw((v) => !v)
    }
  }

  useEffect(() => () => clearTimeout(syncTimerRef.current), [])

  useEffect(() => {
    return bridge.onCommand?.((cmd) => {
      if (cmd === 'source') handleOpenSource()
    })
  })

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        handleSave()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const openCount = items.filter((i) => i.status === 'open').length
  const resolvedCount = items.filter((i) => i.status === 'resolved').length
  const overdueCount = items.filter(isOverdue).length

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items
      .map((item, idx) => ({ item, idx, overdue: isOverdue(item) }))
      .filter(({ item, overdue }) => {
        if (filter === 'open' && item.status !== 'open') return false
        if (filter === 'resolved' && item.status !== 'resolved') return false
        if (filter === 'overdue' && !overdue) return false
        if (!q) return true
        return [item.id, item.title, item.keyword, item.description, item.plantedChapter, item.expectedResolveChapter]
          .join(' ')
          .toLowerCase()
          .includes(q)
      })
  }, [items, filter, query, chapterIndexById])

  const addItem = () => {
    const used = new Set(items.map((i) => i.id.toLowerCase()))
    let seq = items.length + 1
    while (used.has(`fs-${String(seq).padStart(3, '0')}`)) seq++
    const next: ForeshadowingItem[] = [
      ...items,
      {
        id: `fs-${String(seq).padStart(3, '0')}`,
        title: '新伏笔线索',
        keyword: '',
        description: '',
        status: 'open',
        plantedChapter: chapters[0]?.id ?? 'ch-001',
        expectedResolveChapter: '',
      },
    ]
    commit(next, true)
  }

  const updateItem = (idx: number, patchItem: Partial<ForeshadowingItem>, immediate = false) => {
    const next = items.map((it, i) => (i === idx ? { ...it, ...patchItem } : it))
    commit(next, immediate)
  }

  const removeItem = (idx: number) => {
    commit(items.filter((_, i) => i !== idx), true)
  }

  const preservedInfo = [
    ledgerDoc.unknownItemKeys.length > 0
      ? `${ledgerDoc.unknownItemKeys.length} 项自定义字段（${ledgerDoc.unknownItemKeys.slice(0, 4).join('、')}）`
      : '',
    ledgerDoc.hasComments ? 'YAML 注释' : '',
  ]
    .filter(Boolean)
    .join(' 与 ')

  return (
    <main className="panel workspace entity-workbench ledger-workbench" aria-label="伏笔与假设台账工作台">
      <div role="toolbar" aria-label="伏笔台账工具" className="toolbar entity-toolbar">
        <div className="indicators">
          <span className="entity-crumb">
            <Flag />
            <strong title={ledgerDoc.sourcePath}>伏笔与假设台账</strong>
          </span>
          <span className={'entity-save-pill' + (dirty ? ' is-dirty' : '')}>
            {dirty ? '未保存' : '已同步'}
          </span>
        </div>

        <div className="tools">
          {!bridge.native && bridge.openOutline && (
            <button title="切换到全书大纲工作台" onClick={() => bridge.openOutline?.()}>
              <ListTree />
              <span>全书大纲</span>
            </button>
          )}
          <button title="新建伏笔或假设条目" onClick={addItem}>
            <Plus />
            <span>新建伏笔</span>
          </button>
          <button className="primary entity-save-btn" title="保存台账 (Ctrl+S)" onClick={handleSave}>
            <Check />
            <span>保存台账</span>
          </button>
          <button
            hidden={bridge.native}
            aria-pressed={showRaw}
            title={bridge.native ? '切换到 YAML 源码' : '切换源码预览'}
            onClick={handleOpenSource}
          >
            <Source />
            <span>源码</span>
          </button>
        </div>
      </div>

      {bridge.conflict && (
        <div role="alert" className="sync-alert">
          <span>{bridge.conflict}</span>
          <button className="primary" onClick={handleOpenSource}>
            切换到源码
          </button>
          {bridge.reload && <button onClick={() => bridge.reload?.()}>重新载入</button>}
        </div>
      )}

      {!bridge.conflict && ledgerDoc.hasComplexYaml && (
        <div role="status" className="sync-alert recovery-alert">
          <span>检测到台账包含锚点、流式对象或复杂 YAML 语法，为避免覆盖原格式请切换到源码修改。</span>
          <button onClick={handleOpenSource}>打开源码</button>
        </div>
      )}

      {showRaw && !bridge.native && bridge.rawSource ? (
        <pre className="source entity-raw-source">{bridge.rawSource()}</pre>
      ) : (
        <div className="workbench-body">
          {preservedInfo && (
            <div className="entity-preserve-note" role="note">
              <Check />
              <span>已自动识别并保护 {preservedInfo}，局部修改保存时原样保留。</span>
            </div>
          )}

          <div className="workbench-controls">
            <div className="ref-filter-pills" role="group" aria-label="伏笔状态筛选">
              <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                全部 ({items.length})
              </button>
              <button aria-pressed={filter === 'open'} onClick={() => setFilter('open')}>
                待回收 ({openCount})
              </button>
              <button aria-pressed={filter === 'resolved'} onClick={() => setFilter('resolved')}>
                已回收 ({resolvedCount})
              </button>
              <button aria-pressed={filter === 'overdue'} onClick={() => setFilter('overdue')}>
                已到预期章 ({overdueCount})
              </button>
            </div>
            <label className="workbench-search">
              <Search />
              <input
                aria-label="筛选伏笔"
                placeholder="搜索标题、关键词、章节或说明…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          </div>

          <datalist id="nc-ledger-chapters">
            {chapters.map((ch) => (
              <option key={ch.sourcePath} value={ch.id}>
                {ch.title}（{ch.volume}）
              </option>
            ))}
          </datalist>

          {visibleItems.length === 0 ? (
            <div className="entity-card">
              <p className="empty-col">当前筛选条件下暂无伏笔记录，可点击右上角「新建伏笔」添加。</p>
            </div>
          ) : (
            <div className="ledger-list">
              {visibleItems.map(({ item, idx, overdue }) => {
                const plantedTarget = chapters.find((c) => c.id === item.plantedChapter)
                return (
                  <article
                    key={`${item.id}-${idx}`}
                    className={'entity-card ledger-row' + (overdue ? ' is-overdue' : '')}
                  >
                    <div className="ledger-row-top">
                      <code className="tray-id">{item.id}</code>
                      <input
                        aria-label={`伏笔标题 ${idx + 1}`}
                        className="ledger-title-input"
                        value={item.title}
                        placeholder="伏笔或研究假设标题"
                        onChange={(e) => updateItem(idx, { title: e.target.value })}
                      />
                      <select
                        aria-label={`伏笔状态 ${idx + 1}`}
                        className="ledger-status-select"
                        value={item.status}
                        onChange={(e) =>
                          updateItem(idx, { status: e.target.value as ForeshadowingStatus }, true)
                        }
                      >
                        <option value="open">待回收</option>
                        <option value="resolved">已回收</option>
                        <option value="dropped">已放弃</option>
                      </select>
                      {overdue && <span className="ref-tag ambiguous">已到预期章</span>}
                      {plantedTarget && bridge.jump && (
                        <button
                          type="button"
                          className="quiet-link"
                          title={`跳转到埋设章：${plantedTarget.title}`}
                          onClick={() =>
                            bridge.jump?.({
                              id: plantedTarget.id,
                              sourcePath: plantedTarget.sourcePath,
                              line: 0,
                            })
                          }
                        >
                          跳转埋设章
                          <ArrowUpRight />
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn"
                        title="删除此伏笔"
                        onClick={() => removeItem(idx)}
                      >
                        <Delete />
                      </button>
                    </div>

                    <div className="entity-grid-3">
                      <label>
                        <span>正文触发关键词</span>
                        <input
                          aria-label={`触发关键词 ${idx + 1}`}
                          value={item.keyword}
                          placeholder="如 残缺玉简"
                          onChange={(e) => updateItem(idx, { keyword: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>埋设章节</span>
                        <input
                          aria-label={`埋设章节 ${idx + 1}`}
                          list="nc-ledger-chapters"
                          value={item.plantedChapter}
                          placeholder="如 ch-001"
                          onChange={(e) => updateItem(idx, { plantedChapter: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>预计回收章节</span>
                        <input
                          aria-label={`预计回收章节 ${idx + 1}`}
                          list="nc-ledger-chapters"
                          value={item.expectedResolveChapter}
                          placeholder="如 ch-015"
                          onChange={(e) => updateItem(idx, { expectedResolveChapter: e.target.value })}
                        />
                      </label>
                    </div>

                    <div className="entity-grid-3">
                      <label>
                        <span>推进章节（逗号分隔）</span>
                        <input
                          aria-label={`推进章节 ${idx + 1}`}
                          value={(item.progressChapters ?? []).join(', ')}
                          placeholder="如 ch-002, ch-008"
                          onChange={(e) => {
                            const list = e.target.value
                              .split(/[,，、\s]+/)
                              .map((s) => s.trim())
                              .filter(Boolean)
                            updateItem(idx, { progressChapters: list.length ? list : undefined })
                          }}
                        />
                      </label>
                      <label>
                        <span>实际回收章节</span>
                        <input
                          aria-label={`实际回收章节 ${idx + 1}`}
                          list="nc-ledger-chapters"
                          value={item.resolvedChapter ?? ''}
                          placeholder="已回收时填写"
                          onChange={(e) =>
                            updateItem(idx, { resolvedChapter: e.target.value.trim() || undefined })
                          }
                        />
                      </label>
                      <label>
                        <span>剧情线范围</span>
                        <input
                          aria-label={`剧情线范围 ${idx + 1}`}
                          value={item.branch ?? ''}
                          placeholder="留空=全部，或 main / story/..."
                          onChange={(e) => updateItem(idx, { branch: e.target.value.trim() || undefined })}
                        />
                      </label>
                    </div>

                    <label className="entity-field-full">
                      <span>线索说明与回收构思</span>
                      <textarea
                        rows={2}
                        aria-label={`线索说明 ${idx + 1}`}
                        value={item.description}
                        placeholder="记录埋设方式、关联人物及预期回收节点…"
                        onChange={(e) => updateItem(idx, { description: e.target.value })}
                      />
                    </label>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      )}
    </main>
  )
}
