import { useEffect, useRef, useMemo, useState } from 'react'
import type { Entry, RenameOccurrenceKind, RenamePlan } from '../../core/src/browser'
import { Check, Issue } from './symbols'

const KIND_LABELS: Record<RenameOccurrenceKind, string> = {
  definition: '设定卡',
  primary: '本名',
  alias: '别名',
  ambiguous: '同名歧义',
}

export function RenameModal({
  entries,
  initialEntryIndex,
  planRename,
  executeRename,
  onClose,
  notify,
}: {
  entries: Entry[]
  initialEntryIndex: number
  planRename(entryIndex: number, newName: string): Promise<RenamePlan>
  executeRename(
    entryIndex: number,
    newName: string,
    selectedIds: string[],
  ): Promise<{ ok: boolean; message: string; canUndo: boolean }>
  onClose(): void
  notify(msg: string): void
}) {
  const safeInitial = initialEntryIndex >= 0 && initialEntryIndex < entries.length ? initialEntryIndex : -1
  const [entryIndex, setEntryIndex] = useState(safeInitial)
  const targetEntry = entries[entryIndex]
  const [newName, setNewName] = useState('')
  const [plan, setPlan] = useState<RenamePlan | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [filterKind, setFilterKind] = useState<'all' | RenameOccurrenceKind>('all')
  const callbacks = useRef({ planRename, notify })
  useEffect(() => { callbacks.current = { planRename, notify } }, [planRename, notify])
  const [confirming,setConfirming] = useState(false)
  const [loading, setLoading] = useState(false)
  const [executing, setExecuting] = useState(false)

  useEffect(() => {
    setConfirming(false)
    setNewName('')
    setPlan(null)
    setSelectedIds(new Set())
    setFilterKind('all')
  }, [entryIndex, targetEntry?.name, targetEntry?.id])

  useEffect(() => {
    const trimmed = newName.trim()
    setPlan(null)
    setFilterKind('all')
    setLoading(false)
    if (!targetEntry || !trimmed || trimmed === targetEntry.name) {
      setPlan(null)
      setSelectedIds(new Set())
      return
    }
    let cancelled = false
    setLoading(true)
    const timer = window.setTimeout(() => {
      void callbacks.current.planRename(entryIndex, trimmed)
        .then((nextPlan) => {
          if (cancelled) return
          setPlan(nextPlan)
          const defaults = new Set<string>()
          for (const occ of nextPlan.occurrences) {
            if (occ.defaultSelected) defaults.add(occ.id)
          }
          setSelectedIds(defaults)
        })
        .catch(() => {
          if (!cancelled) callbacks.current.notify('未能生成全书改名预览，请稍后重试')
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 120)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [entryIndex, newName, targetEntry])

  const filteredFiles = useMemo(() => {
    if (!plan) return []
    if (filterKind === 'all') return plan.files
    return plan.files
      .map((f) => ({
        ...f,
        occurrences: f.occurrences.filter((o) => o.kind === filterKind),
      }))
      .filter((f) => f.occurrences.length > 0)
  }, [plan, filterKind])

  const selectedCount = useMemo(() => {
    if (!plan) return 0
    return plan.occurrences.filter((o) => selectedIds.has(o.id)).length
  }, [plan, selectedIds])

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectPrimaryOnly = () => {
    if (!plan) return
    setSelectedIds(new Set(plan.occurrences.filter((o) => o.defaultSelected).map((o) => o.id)))
  }

  const selectAllVisible = () => {
    if (!plan) return
    setSelectedIds((prev) => {
      const next = new Set(prev)
      for (const f of filteredFiles) {
        for (const o of f.occurrences) next.add(o.id)
      }
      return next
    })
  }

  const visibleIds = new Set(filteredFiles.flatMap(f => f.occurrences.map(o => o.id)))
  const hidden = [...selectedIds].filter(id => !visibleIds.has(id)).length
  const clearVisible = () => setSelectedIds(new Set([...selectedIds].filter(id => !visibleIds.has(id))))

  async function handleExecute() {
    if (!plan || loading || plan.newName !== newName.trim() || plan.oldName !== targetEntry?.name || selectedCount === 0 || executing) return
    setExecuting(true)
    try {
      const res = await executeRename(entryIndex, plan.newName, [...selectedIds])
      notify(res.message)
      if (res.ok) onClose()
    } catch {
      notify('全书改名未完成，请检查文件状态')
    } finally {
      setExecuting(false)
    }
  }

  if (confirming && plan) {
    const risks = plan.occurrences.filter(o => selectedIds.has(o.id) && (o.kind === 'alias' || o.kind === 'ambiguous'))
    return <div className="rename-modal">
      <h3>将「{plan.oldName}」改为「{plan.newName}」</h3>
      <p>全书共替换 {selectedCount} 处，其中筛选外已选 {hidden} 处。</p>
      {risks.length > 0 && <div className="recovery-diff-list">
        <strong>请核对以下别名及同名歧义</strong>
        {risks.map(o => <p key={o.id}>{KIND_LABELS[o.kind]} · {o.excerptBefore}<mark>{o.matchedText}</mark>{o.excerptAfter} {o.candidateNames?.join(' / ')}</p>)}
      </div>}
      <div className="actions">
        <button autoFocus data-dialog-back disabled={executing} onClick={() => setConfirming(false)}>返回勾选</button>
        <button className="primary" disabled={executing} onClick={e => { if(e.detail <= 1) void handleExecute() }}>{executing ? '正在改名…':'确认执行改名'}</button>
      </div>
    </div>
  }

  if (entries.length === 0) {
    return (
      <div className="rename-modal">
        <p className="hint">当前工作区暂无可改名的设定词条。</p>
        <div className="actions">
          <button type="button" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    )
  }

  const unchanged = !newName.trim() || newName.trim() === targetEntry?.name

  return (
    <div className="rename-modal">
      <div className="rename-form-row">
        <label>
          <span>目标词条</span>
          <select
            data-initial={!targetEntry || undefined}
            aria-label="选择要改名的词条"
            value={entryIndex}
            onChange={(e) => setEntryIndex(Number(e.target.value))}
          >
            <option value={-1} disabled>选择需要改名的词条</option>
            {entries.map((e, idx) => (
              <option key={e.sourcePath ?? e.id ?? `${e.name}-${idx}`} value={idx}>
                {e.name} [{e.kind}]{e.id ? ` (@${e.id})` : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>新名称</span>
          <input
            disabled={!targetEntry}
            aria-label="输入新名称"
            autoFocus={!!targetEntry}
            value={newName}
            maxLength={60}
            placeholder="输入新名称"
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && plan) {
                e.preventDefault()
                e.currentTarget.closest('.rename-modal')?.querySelector<HTMLInputElement>('input[type=checkbox]')?.focus()
              }
            }}
          />
        </label>
      </div>

      {loading && <p className="hint">正在扫描全书命中位置…</p>}
      {!loading && unchanged && <p className="hint">{targetEntry ? '请输入与当前名称不同的新名称。' : '先选择一个词条。'}</p>}

      {!loading && plan && (
        <>
          <div className="rename-summary-bar">
            <select aria-label="按命中类型筛选" value={filterKind} onChange={e => {
              const kind = e.target.value
              if (kind === 'all' || kind === 'primary' || kind === 'alias' || kind === 'ambiguous' || kind === 'definition') setFilterKind(kind)
            }}>
              <option value="all">全部 ({plan.totalCount})</option>
              <option value="primary">本名 ({plan.primaryCount})</option>
              {plan.occurrences.some(o => o.kind === 'definition') && <option value="definition">设定卡</option>}
              {!!plan.aliasCount && <option value="alias">别名 ({plan.aliasCount})</option>}
              {!!plan.ambiguousCount && <option value="ambiguous">同名 ({plan.ambiguousCount})</option>}
            </select>
            <div className="rename-bulk-btns">
              <button type="button" onClick={selectPrimaryOnly}>
                仅选定义与本名
              </button>
              <button type="button" onClick={selectAllVisible}>
                全选当前
              </button>
              <button type="button" onClick={clearVisible}>
                清空当前
              </button>
            </div>
          </div>

          {filteredFiles.length === 0 ? (
            <p className="hint">当前筛选下无匹配项。</p>
          ) : (
            <div className="rename-groups">
              {filteredFiles.map((group) => (
                <section className="rename-file-group" key={`${group.fileKind}:${group.sourcePath}`}>
                  <header>
                    <strong>{group.label}</strong>
                    <small>
                      {group.occurrences.filter((o) => selectedIds.has(o.id)).length} / {group.occurrences.length} 处已选
                    </small>
                  </header>
                  <div className="rename-occ-list">
                    {group.occurrences.map((occ) => {
                      const checked = selectedIds.has(occ.id)
                      return (
                        <label
                          key={occ.id}
                          className={'rename-occ-row' + (occ.kind === 'ambiguous' ? ' is-ambiguous' : '')}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleId(occ.id)}
                          />
                          <span className={`rename-kind-badge kind-${occ.kind}`}>
                            {KIND_LABELS[occ.kind]}
                          </span>
                          <span className="rename-occ-body">
                            <span className="rename-occ-snippet">
                              {occ.fileKind === 'chapter' && (
                                <em className="rename-line-no">第 {occ.line + 1} 段</em>
                              )}
                              <span>{occ.excerptBefore}</span>
                              <del>{occ.matchedText}</del>
                              <span className="rename-arrow">→</span>
                              <ins>{occ.replacementText}</ins>
                              <span>{occ.excerptAfter}</span>
                            </span>
                            {occ.kind === 'ambiguous' && occ.candidateNames && (
                              <small className="rename-ambig-warn">
                                <Issue />
                                存在同名词条：{occ.candidateNames.join(' / ')}（默认不勾选，确认无误再勾）
                              </small>
                            )}
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}

      <div className="actions">
        <small>
          {plan ? `已勾选 ${selectedCount} / ${plan.totalCount} 处替换 · 筛选外已选 ${hidden} 处` : ''}
        </small>
        <button type="button" onClick={onClose} disabled={executing}>
          取消
        </button>
        <button
          type="button"
          className="primary"
          disabled={!plan || loading || plan.newName !== newName.trim() || plan.oldName !== targetEntry?.name || selectedCount === 0 || executing}
          onClick={() => setConfirming(true)}
        >
          {executing ? (
            '正在应用改名…'
          ) : (
            <>
              核对改名…
            </>
          )}
        </button>
      </div>
    </div>
  )
}
