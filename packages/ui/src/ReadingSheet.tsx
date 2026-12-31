import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  compareResearchText, publicParagraphs,
  entryUniqueKey,
  isBranchCompatible,
  type ReadingRequest,
  type ReadingResult,
  type ReadingUndoCompare, type ReadingUndoTarget,
  type RevisionTaskRecord,
} from '../../core/src/browser'
import type { HostBridge } from './bridge/hostBridge'
import { Dialog } from './Panels'
import { ReadingComparison, ReadingText } from './ReadingText'
import { ResearchReview } from './ResearchReview'

type TrialDraft = { trial:string; speaker:string; roleEntryKey:string }
type Role = Extract<ReadingResult,{status:'role'}>
type Start = { query: string; task?: RevisionTaskRecord }
const PAGE_SIZE = 100
const messages = {
  checked: '已核对。',
  restored: '已取回手改，仅供对照。',
  cleared: '已清除本机暂存。',
  empty: '本机暂无手改。',
  stashed: '本机已暂存这一处。',
  undone: '已局部撤销上次应用，其余段落与后续输入保持不变。',
  undo_conflict: '目标段已发生后续改动或存在重复，已停止自动撤销，请对照下方原文手动处理。',
  stale: '原文、依据或回执已变化。请重新核对，手改仍在本轮保留。',
  offline: '暂时无法读取本书，请稍后重试。',
  readonly: '当前只能对读，未改动正文。可暂存手改或复制候选。',
  line_endings: '原文件的换行格式无法原样保存。未改动正文，可复制候选或先备份并统一换行后再核对。',
  unknown: '结果未确认，请先查看目标章。请勿重复应用。',
  same: '内容已一致，来源未确认。',
  applied: '已应用到编辑器。请在目标章核对保存状态。',
}

export function ReadingSheet({
  start,
  bridge,
  close,
  changed,
}: {
  start?: Start
  bridge: HostBridge
  close(): void
  changed(): void
}) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState<Extract<ReadingResult, { status: 'ready' }>>()
  const [active, select] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [notice, say] = useState('')
  const [stashNotice, reportStash] = useState('')
  const [locked, lock] = useState(false)
  const [sourceMode, setSourceMode] = useState(false)
  const drafts = useRef(new Map<string, string>())
  const kept = useRef(new Set<string>())
  const [draft, setDraft] = useState('')
  const [suspended, setSuspended] = useState(false)
  const [last, lastQuery] = useState('')
  const serial = useRef(0)
  const applying = useRef(false)
  const [saved, setSaved] = useState<Extract<ReadingResult, { status: 'restored' }>>()
  const [appliedTarget, setAppliedTarget] = useState<ReadingUndoTarget>()
  const [undoable, setUndoable] = useState<Extract<ReadingResult,{status:'checked'}>['undoable']>([])
  const [undoPreview, setUndoPreview] = useState<Extract<ReadingResult,{status:'undo_preview'}>>()
  const [undoCompare, setUndoCompare] = useState<ReadingUndoCompare>()
  const [trials, setTrials] = useState(new Map<string,TrialDraft>())
  const [roleSnapshot, setRoleSnapshot] = useState<Role>()
  const [showRoleKnowledge, setShowRoleKnowledge] = useState(false)
  const roleRequest = useRef(0)
  const [confirmDiscardTrial, setConfirmDiscardTrial] = useState(false)
  const dialogue = useRef<HTMLTextAreaElement>(null)
  const [draftHistory, setDraftHistory] = useState<{ text:string; kind:'试词' | '考据' }[]>([])
  const lastChange = draftHistory.at(-1)
  function changeDraft(text: string, kind?: '试词' | '考据' | '撤销') {
    if (busy || active === undefined) return
    reportStash('')
    kept.current.delete(key(active))
    drafts.current.set(key(active), text)
    if (kind === '撤销') setDraftHistory(prev => prev.slice(0,-1))
    else if (kind) setDraftHistory(prev => [...prev.slice(-5), {text:draft,kind}])
    else setDraftHistory([])
    setDraft(text)
  }

  const currentBranch = bridge.rawBranch ?? bridge.currentBranch ?? 'main'
  const characterEntries = useMemo(() => {
    const out: { key: string; entry: (typeof bridge.entries)[number] }[] = []
    bridge.entries.forEach((entry, idx) => {
      if ((entry.category === 'character' || entry.kind === '人物') && isBranchCompatible(entry.branch, currentBranch)) {
        out.push({ key: entryUniqueKey(entry, idx), entry })
      }
    })
    return out
  }, [bridge.entries, currentBranch])

  const task = start?.task
  const receipt = task?.receiptVersion ?? task?.receiptVerifiedAt
  const key = (i: number) => JSON.stringify([task?.id, receipt, page?.passages[i]])
  const trialKey = active === undefined ? '' : key(active)
  const {trial, speaker, roleEntryKey} = trials.get(trialKey) ?? { trial:'', speaker:'', roleEntryKey:'' }
  const selectedRole = characterEntries.find(c => c.key === roleEntryKey)?.entry
  function writeTrial(update?:Partial<TrialDraft>) {
    setTrials(prev => {
      const next = new Map(prev)
      if (!update) next.delete(trialKey)
      else next.set(trialKey, {trial,speaker,roleEntryKey,...update})
      return next
    })
    setConfirmDiscardTrial(false)
  }
  useLayoutEffect(() => {
    roleRequest.current++
    setShowRoleKnowledge(false)
    setRoleSnapshot(undefined)
    setConfirmDiscardTrial(false)
  },[start,trialKey,page?.session,roleEntryKey])
  async function inspectRole(show:boolean) {
    const round = ++roleRequest.current
    setShowRoleKnowledge(show)
    setRoleSnapshot(undefined)
    if (!show || !page || active === undefined || !bridge.reading) return
    const result = await bridge.reading({action:'role',session:page.session,index:active,entryKey:roleEntryKey})
      .catch(() => ({status:'offline'} as const))
    if (roleRequest.current !== round) return
    if (result.status === 'role' && result.name === selectedRole?.name) setRoleSnapshot(result)
    else {
      setShowRoleKnowledge(false)
      say('人物或所选原文已变化，暂时无法核对知情范围。请重新查找。')
    }
  }

  function resetChecks() {
    setUndoable([])
    setUndoPreview(undefined)
    setUndoCompare(undefined)
  }
  async function local(request: ReadingRequest) {
    if (!bridge.reading || busy || applying.current) return
    const id = ++serial.current
    if (request.action === 'undo') applying.current = true
    setBusy(true)
    resetChecks()
    const result = await bridge.reading(request)
      .catch(() => ({status: request.action === 'undo' ? 'unknown' as const : 'offline' as const}))
    if (request.action === 'undo') applying.current = false
    if (serial.current !== id) return
    setBusy(false)
    if (request.action === 'stash') {
      if (result.status === 'stashed') setSaved(undefined)
      reportStash(result.status === 'stashed' ? messages.stashed : '未能暂存。离开前请先复制手改。')
      return
    }
    if (result.status === 'ready' || result.status === 'role') return
    if (result.status === 'undo_preview') {
      setUndoPreview(result)
      say('')
      return
    }
    if (result.status === 'checked') {
      if (active === undefined) setUndoable(result.undoable)
      say(result.report)
      return
    }
    if (result.status === 'cleared') setSaved(undefined)
    if (result.status === 'restored') setSaved(result)
    if (request.action === 'undo' && ['undone','unknown','stale'].includes(result.status)) {
      setAppliedTarget(undefined)
    }
    if (result.status === 'undone') changed()
    if (result.status === 'undo_conflict') setUndoCompare(result.compare)
    if ((request.action === 'undo' || request.action === 'inspectUndo') && result.status === 'stale') {
      say('这次改动已失效或被更新，未撤销。请重新核对各章最近应用。')
      return
    }
    say(messages[result.status])
  }
  const latestTask = task ? bridge.tasks?.find((t) => t.id === task.id) : undefined
  const taskUpdated =
    !!task &&
    bridge.tasks !== undefined &&
    (!latestTask || latestTask.status !== 'pending_review' ||
      (latestTask.receiptVersion ?? latestTask.receiptVerifiedAt) !== receipt)
  function choose(i: number) {
    setSourceMode(false)
    reportStash('')
    const p = page!.passages[i]
    setDraftHistory([])
    resetChecks()
    setAppliedTarget(undefined)
    select(i)
    setDraft(drafts.current.get(key(i)) ?? p.candidate ?? p.text)
  }
  async function find(text: string, offset = 0) {
    if (applying.current || !bridge.reading) return
    const id = ++serial.current
    setBusy(true)
    setDraftHistory([])
    resetChecks()
    setAppliedTarget(undefined)
    setPage(undefined)
    select(undefined)
    say('')
    lock(false)
    setSourceMode(false)
    reportStash('')
    setSuspended(false)
    lastQuery(text)
    const result = await bridge
      .reading({ action: 'find', query: text, taskId: task?.id, receipt, offset, limit: PAGE_SIZE })
      .catch(() => ({ status: 'offline' }) as const)
    if (serial.current !== id) return
    setBusy(false)
    if (result.status !== 'ready') return say(result.status === 'role' || result.status === 'undo_preview' ? messages.stale : messages[result.status])
    setPage(result)
    if (task && result.passages.length) {
      const p = result.passages[0]
      select(0)
      setDraft(drafts.current.get(JSON.stringify([task.id, receipt, p])) ?? p.candidate ?? p.text)
    }
  }
  useLayoutEffect(() => {
    if (!start) {
      resetChecks()
      serial.current++
      return
    }
    const text = start.query || last
    setQuery(text)
    reportStash('')
    if ((text || task) && (!suspended || start.query || task)) void find(text, 0)
    else {
      setPage(undefined)
      select(undefined)
      setBusy(false)
      say('')
    }
  }, [start])
  if (!start) return null
  const p = active === undefined ? undefined : page?.passages[active]
  const dirty = !!p && draft !== p.text
  const changedSpans = dirty && !locked ? compareResearchText(p.text, draft) : []
  const noteText = task?.resultNote?.trim() || ''
  const uniqueReasons = Array.from(
    new Set(
      (task?.proposals ?? [])
        .map((item) => item.why.trim())
        .filter((why) => why && why !== noteText),
    ),
  )
  function leave() {
    reportStash('')
    if (p && !task && !locked) select(undefined)
    else close()
  }
  async function apply() {
    if (!page || active === undefined || !bridge.reading || applying.current || locked || taskUpdated) return
    applying.current = true
    setBusy(true)
    lock(true)
    setUndoCompare(undefined)
    const targetSource = page.passages[active]?.source
    const result = await bridge
      .reading({ action: 'apply', session: page.session, index: active, replacement: draft })
      .catch(() => ({ status: 'unknown' }) as const)
    applying.current = false
    setBusy(false)
    if (result.status === 'ready' || result.status === 'role' || result.status === 'undo_preview') return
    say(result.status === 'applied' && !bridge.native ? '已应用到浏览器样书。' : messages[result.status])
    if (result.status === 'applied') {
      drafts.current.delete(key(active))
      if (targetSource) setAppliedTarget({source:targetSource, operation:page.session})
      changed()
    }
  }

  const pageOffset = page?.offset ?? 0
  const pageTotal = page?.total ?? page?.passages.length ?? 0
  const pageRange = !page || page.passages.length === 1
    ? String(pageOffset + 1)
    : (pageOffset + 1) + '–' + (pageOffset + page.passages.length)
  const pageCount = Math.ceil(pageTotal / PAGE_SIZE)
  const pageNumber = Math.floor(pageOffset / PAGE_SIZE) + 1
  const hasPrevPage = pageOffset > 0
  const hasNextPage = !!page && pageOffset + page.passages.length < pageTotal

  return (
    <Dialog title={task ? '核对改稿' : '跨章对读'} sheet="wide" close={close}>
      <div className="reading-sheet">
        {!task && !p && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!busy && query.trim()) void find(query.trim(), 0)
            }}
          >
            <input
              aria-label="查本书"
              data-select
              placeholder="输入原文字词（支持段内跨句）"
              value={query}
              maxLength={200}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button className="primary" disabled={busy || !query.trim()}>
              查本书
            </button>
          </form>
        )}
        <div role="status">{busy ? '正在核对…' : [notice,stashNotice].filter(Boolean).join('\n')}</div>
        {!p && (
          <div className="reading-actions">
            <button disabled={busy} onClick={() => void local({ action: 'restore' })}>
              取回本机手改
            </button>
            <button disabled={busy} onClick={() => void local({ action: 'check' })}>
              核对各章最近应用
            </button>
          </div>
        )}
        {!p && undoable.length > 0 && (
          <div className="reading-actions" aria-label="最近应用的改动">
            {undoable.map(({operation,source,title}) => (
              <button key={operation} title={source} disabled={busy}
                onClick={() => void local({action:'inspectUndo',source,operation})}>
                核对「{title}」这次改动
              </button>
            ))}
          </div>
        )}
        {!p && undoPreview && (
          <article aria-label="撤销前对照">
            <small>{undoPreview.title} · {undoPreview.source} · 只撤销这一次改动</small>
            <p>上次应用　<ReadingText text={undoPreview.applied}/></p>
            <p>将还原为　<ReadingText text={undoPreview.original}/></p>
            <div className="reading-actions">
              <button onClick={() => setUndoPreview(undefined)}>保留现稿</button>
              <button disabled={busy} onClick={() => void local({
                action:'undo',source:undoPreview.source,operation:undoPreview.operation,
              })}>
                撤销「{undoPreview.title}」这次应用
              </button>
            </div>
          </article>
        )}
        {saved && (
          <article>
            <small>{saved.source} · 本机暂存</small>
            <p><ReadingText text={saved.text}/></p>
            <p><ReadingText text={saved.draft}/></p>
            <button onClick={() => void bridge.copy(saved.draft).catch(() => say('请手动复制暂存。'))}>
              复制暂存
            </button>
            <button onClick={() => void local({ action: 'clear' })}>清除本机暂存</button>
            <button onClick={() => setSaved(undefined)}>收起</button>
          </article>
        )}
        {undoCompare && (
          <article aria-label="撤销冲突对照">
            <small>{undoCompare.title} · {undoCompare.source} · 撤销冲突对照（未改稿）</small>
            <p>原句：<ReadingText text={undoCompare.original}/></p>
            <p>上次应用：<ReadingText text={undoCompare.applied}/></p>
            <p>现稿：<ReadingText text={undoCompare.current}/></p>
            <div className="reading-actions">
              <button onClick={() => void bridge.copy(undoCompare.original).catch(() => say('请手动复制原句。'))}>
                复制原句
              </button>
              <button onClick={() => setUndoCompare(undefined)}>收起对照</button>
            </div>
          </article>
        )}
        {page && !p && (
          <>
            {hasPrevPage && !page.passages.length ? (
              <div className="reading-actions">
                <small>本书的命中数已变化，这一页没有原文。</small>
                <button disabled={busy} onClick={() => void find(last, 0)}>回到第一页</button>
              </div>
            ) : (
              <small>
                「{last}」 · {pageTotal > page.passages.length
                  ? `共 ${pageTotal} 处原文（第 ${pageRange} 处）`
                  : `${page.passages.length} 处原文`}
                {page.truncated && !hasNextPage && !hasPrevPage ? '（结果已截断）' : ''}
              </small>
            )}
            {pageCount > 2 && page.passages.length > 0 && (
              <form
                className="reading-pages"
                key={page.session}
                aria-label="对读翻页"
                onSubmit={e => {
                  e.preventDefault()
                  if (busy) return
                  const value = String(new FormData(e.currentTarget).get('toPage')).trim().normalize('NFKC')
                  const target = Number(value)
                  if (!/^[0-9]+$/.test(value) || target < 1 || target > pageCount) {
                    say('请填写 1 至 ' + pageCount + ' 之间的页码。')
                    return
                  }
                  say('')
                  if (target !== pageNumber) void find(last, (target - 1) * PAGE_SIZE)
                }}
              >
                <label>
                  第
                  <input name="toPage" aria-label="对读页码" inputMode="numeric" maxLength={8}
                    defaultValue={pageNumber} onFocus={e => e.currentTarget.select()} />
                  页，共 {pageCount} 页
                </label>
                <button disabled={busy}>前往</button>
                {hasNextPage && (
                  <button type="button" disabled={busy} onClick={() => void find(last, (pageCount - 1) * PAGE_SIZE)}>
                    末页
                  </button>
                )}
                {hasPrevPage && (
                  <button type="button" disabled={busy} onClick={() => void find(last, 0)}>首页</button>
                )}
              </form>
            )}
            {page.passages.map((item, i) => (
              <article key={i}>
                <small title={item.source}>
                  {item.title} · 第 {item.line + 1} 段 · 第 {item.start + 1} 字起
                </small>
                <p><ReadingText text={item.text}/></p>
                <button onClick={() => choose(i)}>
                  {kept.current.has(key(i))
                    ? '重新考虑'
                    : drafts.current.has(key(i))
                      ? '继续手改'
                      : '只改这一处'}
                </button>
              </article>
            ))}
            {page.passages.length > 0 && (hasPrevPage || hasNextPage) && (
              <div className="reading-actions">
                <button disabled={busy || !hasPrevPage} onClick={() => void find(last, Math.max(0, pageOffset - PAGE_SIZE))}>
                  上一页
                </button>
                <button disabled={busy || !hasNextPage} onClick={() => void find(last, pageOffset + PAGE_SIZE)}>
                  下一页
                </button>
              </div>
            )}
          </>
        )}
        {p && active !== undefined && (
          <>
            <small>
              {p.title} · 第 {p.line + 1} 段 · {p.source}
            </small>
            <ReadingComparison key={page!.session + '-' + active} text={p.text} draft={draft}
              busy={busy} source={sourceMode} toggleSource={() => setSourceMode(v => !v)} change={changeDraft}/>
            {task && (noteText || uniqueReasons.length > 0) && (
              <article className="reading-reason" aria-label="改稿理由">
                <small>改稿说明与理由 · 只读</small>
                {noteText && <div className="reading-reason-note">{noteText}</div>}
                {uniqueReasons.length > 0 && (
                  <ul>
                    {uniqueReasons.map((why, idx) => (
                      <li key={idx}>{why}</li>
                    ))}
                  </ul>
                )}
              </article>
            )}
            {page && page.passages.length > 1 && (
              <details>
                <summary>对照其余 {page.passages.length - 1} 处原文 · 只读</summary>
                {page.passages.map((other, i) =>
                  i === active ? null : (
                    <article key={i}>
                      <small>
                        {other.title} · 第 {other.line + 1} 段 · {other.source}
                      </small>
                      <p><ReadingText text={other.text}/></p>
                    </article>
                  ),
                )}
              </details>
            )}
            {!locked && (
              <details className="role-trial">
                <summary>角色试词</summary>
                <small>试词随选段保留，关闭编辑页后清空。摘句只放入候选。</small>
                {characterEntries.length > 0 && (
                  <select
                    aria-label="关联人物卡"
                    value={roleEntryKey}
                    onChange={(e) => {
                      const nextKey = e.target.value
                      const found = characterEntries.find((c) => c.key === nextKey)
                      writeTrial({roleEntryKey:nextKey, speaker:found?.entry.name ?? ''})
                    }}
                  >
                    <option value="">不关联人物卡</option>
                    {characterEntries.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.entry.name}{c.entry.id ? ` (${c.entry.id})` : ''}
                      </option>
                    ))}
                  </select>
                )}
                {selectedRole && (
                  <label className="role-scope">
                    <input
                      type="checkbox"
                      checked={showRoleKnowledge}
                      onChange={(e) => void inspectRole(e.target.checked)}
                    />
                    <span>查看截至「{p.title}」的知情范围</span>
                  </label>
                )}
                {roleSnapshot && selectedRole && (
                  <article aria-label="角色截至本章知情">
                    <small>{roleSnapshot.name} · 截至「{roleSnapshot.title}」只读</small>
                    {roleSnapshot.state.length > 0 && (
                      <p>当前状态：{roleSnapshot.state.join('；')}</p>
                    )}
                    {roleSnapshot.items.length > 0 && (
                      <p>持有物品：{roleSnapshot.items.join('；')}</p>
                    )}
                    {roleSnapshot.knowledge.length > 0 ? (
                      <p>已知线索：{roleSnapshot.knowledge.join('；')}</p>
                    ) : (
                      <p>截至本章暂无额外已登记知情条目。</p>
                    )}
                  </article>
                )}
                <input
                  aria-label="说话人"
                  placeholder="说话人"
                  value={speaker}
                  onChange={(e) => writeTrial({speaker:e.target.value})}
                />
                <textarea
                  ref={dialogue}
                  aria-label="试词"
                  value={trial}
                  placeholder={speaker ? speaker + '说…' : '写下几种说法…'}
                  onChange={(e) => writeTrial({trial:e.target.value})}
                />
                <div className="reading-actions">
                  <button
                    onClick={() => {
                      const el = dialogue.current
                      const excerpt = el && trial.slice(el.selectionStart, el.selectionEnd)
                      if (!excerpt?.trim()) return say('请在对话里选中要试的文字。')
                      changeDraft(excerpt, '试词')
                    }}
                  >
                    选中部分放入候选
                  </button>
                  {lastChange?.kind === '试词' && (
                    <button onClick={() => changeDraft(lastChange.text, '撤销')}>撤销摘录</button>
                  )}
                  <button
                    onClick={() => {
                      const el = dialogue.current
                      const excerpt = (el && trial.slice(el.selectionStart, el.selectionEnd).trim()) || trial.trim()
                      if (!excerpt) return say('请先写下要整理为设定草稿的内容。')
                      const note = [
                        speaker ? `说话人：${speaker}` : '',
                        `出处：${p.title}（${p.source} · 第 ${p.line + 1} 段）`,
                        `试词草稿：${excerpt}`,
                      ].filter(Boolean).join('\n')
                      void bridge
                        .copy(note)
                        .then(() => say('已复制设定草稿，不会自动修改人物卡或世界书。'))
                        .catch(() => say('请手动复制试词内容。'))
                    }}
                  >
                    整理为设定草稿（仅复制）
                  </button>
                  <button
                    onClick={() => {
                      if (!trial.trim()) {
                        writeTrial()
                        return
                      }
                      setConfirmDiscardTrial(true)
                    }}
                  >
                    丢弃未保存的试词
                  </button>
                </div>
                {confirmDiscardTrial && (
                  <div role="alert">
                    <small>丢弃未保存的试词不会改动正文或人物卡，确定清空？</small>
                    <div className="reading-actions">
                      <button
                        onClick={() => {
                          writeTrial()
                          say('已清空未保存的试词，正文与人物卡未改动。')
                        }}
                      >
                        确认丢弃
                      </button>
                      <button onClick={() => setConfirmDiscardTrial(false)}>继续保留</button>
                    </div>
                  </div>
                )}
              </details>
            )}
            {dirty && !locked && !taskUpdated && <ResearchReview bridge={bridge} passage={p} draft={draft} />}
            {changedSpans.length > 0 && (
              <details className="research-changes">
                <summary>
                  <span role="status" aria-label="考据变动提醒">请复核{changedSpans.map(c => c.label).join('、')}的改动</span>
                </summary>
                <small>原文 → 候选。还原只改候选，原文和资料不变。</small>
                {changedSpans.map(({label,original,proposed,restore}) => (
                  <div key={label} className="research-item" role="group" aria-label={label}>
                    <strong>{label}</strong>
                    <div className="research-pair">
                      <span aria-label="原文"><ReadingText text={original.join('　') || '无'} source={sourceMode}/></span>
                      <span className="research-arrow" aria-hidden="true">→</span>
                      <span aria-label="候选"><ReadingText text={proposed.join('　') || '无'} source={sourceMode}/></span>
                    </div>
                    {restore ? (
                        <button disabled={busy} aria-label={'还原候选中的' + label} onClick={() => {
                          const {start,expected,original:old} = restore
                          if (draft.slice(start,start + expected.length) !== expected) return
                          changeDraft(draft.slice(0,start) + old + draft.slice(start + expected.length), '考据')
                        }}>还原此项</button>
                    ) : <small>请手动核改</small>}
                  </div>
                ))}
              </details>
            )}
            {!locked && lastChange?.kind === '考据' && (
              <div className="reading-actions">
                <small role="status">已还原到候选，原文未改。</small>
                <button disabled={busy} onClick={() => changeDraft(lastChange.text, '撤销')}>撤销还原</button>
              </div>
            )}
            <small role={task ? 'status' : undefined}>
              {taskUpdated && !locked
                ? (latestTask?.status === 'pending_review' ? '已有新回执。' : '这份回执已退出待审。') +
                  '请先复制或暂存手改，再到本章任务重新核对。'
                : '只替换上方原句，其余原文仅供核对。关闭编辑页前可将手改暂存本机。'}
            </small>
            <div className="reading-actions">
              <button onClick={() => void bridge.copy(draft).catch(() => say('请选中候选文字手动复制。'))}>
                复制候选
              </button>
              <button
                disabled={busy}
                title="仅此书和剧情线，替换上一份暂存"
                onClick={() => void local({ action: 'stash', session: page!.session, index: active, draft })}
              >
                暂存本机（覆盖上次）
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  setDraftHistory([])
                  reportStash('')
                  drafts.current.delete(key(active))
                  setDraft(p.candidate ?? p.text)
                }}
              >
                清除手改
              </button>
              {!locked && (
                <button
                  disabled={busy}
                  onClick={() => {
                    kept.current.add(key(active))
                    leave()
                  }}
                >
                  保留原句
                </button>
              )}
              {!locked && (
                <button
                  key={page?.session + '-' + active + '-' + draft}
                  className="primary"
                  disabled={!dirty || busy || taskUpdated || !draft.trim() || /[\r\n]/.test(draft + p.text)}
                  onClick={() => void apply()}
                >
                  应用到「{p.title}」 · 1 处
                </button>
              )}
              {locked && !busy && appliedTarget && (
                <button onClick={() => void local({ action: 'undo', ...appliedTarget })}>
                  撤销本次应用
                </button>
              )}
              {locked && !busy && !task && <button onClick={() => void find(last, pageOffset)}>重新核对</button>}
              {locked && !busy && bridge.native && (
                <button onClick={() => void local({ action: 'check' })}>
                  核对各章最近应用
                </button>
              )}
            </div>
          </>
        )}
        {!p && task && notice && (
          <details>
            <summary>查看原回执</summary>
            <p><ReadingText text={publicParagraphs(task.resultParagraphs ?? [])[task.line] ?? ''}/></p>
          </details>
        )}
        <div className="reading-actions">
          {p && !task && !locked && (
            <button data-dialog-back onClick={leave}>
              返回对读
            </button>
          )}
          {!task && !p && page && (
            <button
              onClick={() => {
                setSuspended(true)
                close()
              }}
            >
              保留悬念
            </button>
          )}
          <button onClick={close}>返回写作</button>
        </div>
      </div>
    </Dialog>
  )
}
