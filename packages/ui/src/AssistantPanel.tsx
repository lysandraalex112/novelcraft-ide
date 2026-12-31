import { guardButtonClick, guardButtonKey } from './buttonGuards'
import { useEffect, useMemo, useState } from 'react'
import {
  assembleContextPack, buildModelPreview, selectionTouchesNote, publicParagraphs, findWritingLeads, evidencePosition,
  buildRevisionTaskMarkdown,
  isTaskMatchingScope,
  listContextCandidates,
  taskStatusLabel, BACKGROUND_LABELS,
  type Chapter,
  type ContextSelectionOptions,
  type RevisionTaskRecord,
} from '../../core/src/browser'
import type { HandoffResult } from '../../shared/protocol'
import type { HostBridge } from './bridge/hostBridge'
import type { EvidenceText, TraceMode } from '../../core/src/browser'
import { EvidencePane } from './EvidencePane'
import { WritingPreference } from './WritingPreference'
import { Check, Copy, Issue, ScanText, Sparkle, X } from './symbols'

const QUICK_PROMPTS = [
  { label: '去套话润色', text: '润色文字节奏与动作细节，消去抽象形容词和套话，保持人设语气一致。' },
  { label: '强化画面与感官', text: '用具体器物、风雪光影和肢体细节重写本段，增强沉浸画面感。' },
  { label: '核查设定与逻辑', text: '对照已生效的人物设定、伏笔与数据文件，核查本段是否存在吃书或数值偏差并提出修订。' },
  { label: '衔接下一段推进', text: '保持当前叙事视角与节拍，自然承接并推进后续情节。' },
]

function buildSimulatedRevision(task: RevisionTaskRecord): string {
  const src = task.selectionText || task.baseParagraphs[task.line] || ''
  if (src.includes('双手平举青钢剑迎向阶前')) {
    return src.replace('双手平举青钢剑迎向阶前', '右手提剑，横在阶前')
  }
  if (src.includes('一柄青钢长剑')) {
    return src.replace('一柄青钢长剑', '一柄磨出寒光的青钢剑')
  }
  if (src.includes('风雪')) {
    return src.replace('风雪', '碎雪朔风')
  }
  return src.replace(/[。！？]?$/, '，风雪微滞。')
}

export type TaskDraft = {
  instruction: string
  excludedIds: ReadonlySet<string>
}

export function AssistantPanel({
  tab,
  revealTask,
  onCompose,
  onQueue,
  onTrace,
  initialTrace,
  onVisit,
  precise,
  chapter,
  selectionText,
  line,
  fromOffset,
  toOffset,
  bridge,
  tasks,
  onTasksChanged,
  onReviewTask,
  onSimulateReview,
  onClose,
  drafts,
  draftKey,
  toggleDock,
  right,
  notify,
}: {
  tab: 'compose' | 'queue' | 'evidence'
  onTrace?():void
  initialTrace?:TraceMode
  onVisit?(p:EvidenceText,revise?:boolean):void
  precise?:boolean
  revealTask?: { id: string }
  onCompose(): void
  onQueue(): void
  chapter: Chapter
  selectionText: string
  line: number
  fromOffset: number
  toOffset: number
  bridge: HostBridge
  tasks: RevisionTaskRecord[]
  onTasksChanged?(): void
  onReviewTask?(task: RevisionTaskRecord): void
  onSimulateReview?(id:string, revisedSelection:string):void
  onClose(): void
  drafts: Map<string, TaskDraft>
  draftKey: string
  toggleDock?: () => void
  right: boolean
  notify(msg: string): void
}) {
  const [requestText, setRequestText] = useState(() => drafts.get(draftKey)?.instruction ??
    (precise?'只改选中的字句。保留其余能成立的内容，不补造原因、出处或数字。':''))
  const [writingHint,chooseHint]=useState('')
  const setInstruction=(s:string)=>{chooseHint('');setRequestText(s)}
  const instruction=writingHint?requestText.trim()+'\n'+writingHint:requestText
  const target={source:chapter.sourcePath??'',line,start:fromOffset,end:toOffset}
  const [excludedIds, setExcludedIds] = useState(() => new Set(drafts.get(draftKey)?.excludedIds))
  useEffect(() => {
    if (requestText || excludedIds.size) drafts.set(draftKey, { instruction:requestText, excludedIds })
    else drafts.delete(draftKey)
  }, [drafts, draftKey, requestText, excludedIds])
  const stale = chapter.paragraphs[line]?.slice(fromOffset, toOffset) !== selectionText
  const [submitting, setSubmitting] = useState(false)
  const [requestingCandidate, setRequestingCandidate] = useState(false)
  const [requestingBackground, setRequestingBackground] = useState(false)
  const [selectedRoute, setSelectedRoute] = useState<'custom' | 'subscription'>()
  const preferredRoute: 'custom' | 'subscription' = bridge.author?.channel === 'custom' ? 'custom' : 'subscription'
  const route = selectedRoute ?? preferredRoute
  const budgetTokens = bridge.author?.tokenBudget ?? 4800
  const offline = bridge.author?.channel === 'offline'
  const blocked = offline || bridge.author?.ticketPolicy === 'localOnly'
  const canOpenAgent = !offline && bridge.agentAvailable
  useEffect(() => setSelectedRoute(undefined), [bridge.author?.revision])
  const available = !bridge.native || (route === 'custom' ? bridge.modelAvailable : bridge.subscriptionAvailable)
  useEffect(() => {
    if (tab !== 'queue' || !revealTask) return
    const frame = requestAnimationFrame(() => {
      const item = Array.from(document.querySelectorAll<HTMLElement>('.task-card'))
        .find(el => el.dataset.taskId === revealTask.id)
      item?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [tab, revealTask])
  const [lastResult, setLastResult] = useState<HandoffResult>()
  const [showRawTicket, setShowRawTicket] = useState(false)
  const [withdrawing, setWithdrawing] = useState<{id:string; version:string}>()
  const [showContextPicker, setShowContextPicker] = useState(false)
  const [importingTaskId, setImportingTaskId] = useState<string | null>(null)
  const [importDraft, setImportDraft] = useState('')

  const allChapters = useMemo(() => bridge.allChapters?.() ?? [chapter], [bridge, chapter])

  const contextBranch = bridge.rawBranch ?? bridge.currentBranch
  const candidates = useMemo(
    () =>
      listContextCandidates({
        chapter,
        allChapters,
        entries: bridge.entries,
        foreshadowingItems: bridge.foreshadowingItems,
        currentBranch: contextBranch,
        styleGuide: bridge.styleGuide,
        selectionText,
        budgetTokens,
      }),
    [chapter, allChapters, bridge, budgetTokens, contextBranch, selectionText],
  )

  const [proofSource,setProofSource] = useState('')
  const [proofLine,setProofLine] = useState(-1)
  const [previous,setPrevious]=useState<ReturnType<typeof findWritingLeads>>()
  const [included,include]=useState<number[]>([])
  const selectedPrevious=useMemo(()=>included.flatMap(i=>previous?.[i]?.passage??[]),[included,previous])
  const findPrevious=()=>{
    include([])
    setPrevious(findWritingLeads({chapter,allChapters,entries:bridge.entries,currentBranch:contextBranch,selectionText},target))
  }
  const proofChapter = allChapters.find(ch => ch.sourcePath === proofSource)
  const proofText = useMemo(() => publicParagraphs(proofChapter?.paragraphs ?? []), [proofChapter])
  const contextSelection = useMemo<ContextSelectionOptions>(() => {
    const selectedEntryKeys = candidates.items
      .filter((it) => it.category === 'entity' && (it.defaultIncluded !== excludedIds.has(it.id)))
      .map((it) => it.id)
    const selectedForeshadowingIds = candidates.items
      .filter((it) => it.category === 'thread' && !excludedIds.has(it.id))
      .map((it) => it.id)
    return {
      evidence:proofSource && proofLine >= 0 ? {source:proofSource,line:proofLine} : undefined,
      trace:selectedPrevious.length?{target,passages:selectedPrevious.map(evidencePosition)}:undefined,
      includeStyleGuide: !excludedIds.has('style'),
      includePrevTail: !excludedIds.has('prev-tail'),
      includeRecentSummaries: !excludedIds.has('recent-summaries'),
      selectedEntryKeys,
      selectedForeshadowingIds,
    }
  }, [candidates, excludedIds,proofLine,proofSource,selectedPrevious,line,fromOffset,toOffset,chapter.sourcePath])

  const includedCount = candidates.items.filter((it) => it.defaultIncluded !== excludedIds.has(it.id)).length

  const contextPack = useMemo(
    () =>
      assembleContextPack({
        chapter,
        allChapters,
        entries: bridge.entries,
        foreshadowingItems: bridge.foreshadowingItems,
        currentBranch: contextBranch,
        styleGuide: bridge.styleGuide,
        selectionText,
        budgetTokens,
        selection: contextSelection,
      }),
    [chapter, allChapters, bridge, budgetTokens, contextBranch, selectionText, contextSelection],
  )

  const ticketMarkdown = useMemo(
    () =>
      buildRevisionTaskMarkdown({
        heading: chapter.title,
        chapter,
        sourceText: selectionText,
        instruction: instruction.trim() || '请按上下文规范润色并校核本段。',
        entries: bridge.entries,
        allChapters,
        foreshadowingItems: bridge.foreshadowingItems,
        currentBranch: contextBranch,
        styleGuide: bridge.styleGuide,
        context: contextPack,
        selection: contextSelection,
      }),
    [chapter, instruction, selectionText, bridge, allChapters, contextBranch, contextPack, contextSelection],
  )

  const toggleCandidate = (id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const includesNote = selectionTouchesNote(chapter.paragraphs, line, fromOffset, toOffset)
  const unavailable = includesNote || stale || submitting || !requestText.trim() || instruction.length > 4000
  const modelPreview = includesNote ? '' : buildModelPreview(instruction, selectionText, contextPack.markdown)
  async function runHandoff(openSidebar: boolean, custom = false, background?: 'subscription' | 'custom') {
    if (unavailable) return
    if (selectedPrevious.some((p,i)=>contextPack.sections.find(s=>s.id==='trace-'+i)?.content!==p.text))
      return notify('所选前文有变化或超出预算，请重新查找并选择。')
    if (contextSelection.evidence && !contextPack.sections.some(s => s.id === 'evidence'))
      return notify('指定的依据为空、超出预算或已变化，请重新选择。')
    setLastResult(undefined)
    setShowRawTicket(false)
    setRequestingCandidate(custom)
    setRequestingBackground(!!background)
    setSubmitting(true)
    try {
      if (bridge.handoffAssistant) {
        const res = await bridge.handoffAssistant({
          custom, background,
          materials:{selection:contextSelection,markdown:contextPack.markdown},
          markdown: custom || background ? modelPreview : ticketMarkdown,
          selectionText,
          line,
          fromOffset,
          toOffset,
          openSidebar,
          copy: bridge.native && openSidebar,
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          sourcePath: chapter.sourcePath,
          baseParagraphs: chapter.paragraphs,
          instruction: instruction.trim(),
          title: `${chapter.title} · 第 ${line + 1} 段`,
          contextSummary: {
            totalTokens: contextPack.totalTokens,
            budgetTokens: contextPack.budgetTokens,
            includedCount,
          },
        })
        setLastResult(custom || background ? res : { ...res, ticket:res.ticket ?? ticketMarkdown })
        onTasksChanged?.()
        if (res.notice) notify(res.notice)
        else if (!res.ok) {
          notify('章节正在同步或有未解决冲突，请稍后重试')
        } else if (!bridge.native) {
          notify('已创建模拟任务')
        } else if (!res.saved) {
          notify('未能保存到书稿，请手动复制工单内容')
        } else if (!openSidebar) {
          notify('改稿任务已创建，可在本章任务中查看')
        } else if (res.sidebarOpened) {
          notify(
            res.copyFailed
              ? '已生成独立工单并聚焦原生侧栏，请手动复制下方口令粘贴'
              : '已生成独立工单、复制口令并聚焦原生侧栏（请粘贴执行）',
          )
        } else {
          notify(
            res.copyFailed
              ? '已生成独立工单并加入任务队列，请手动复制下方口令'
              : '已生成独立工单并加入任务队列，已复制口令',
          )
        }
      } else {
        if (!openSidebar) {
          notify('当前环境无法单独保存任务')
          return
        }
        await bridge.copy(ticketMarkdown)
        setLastResult({
          ok: true,
          saved: false,
          command: ticketMarkdown,
          ticket: ticketMarkdown,
          sidebarOpened: false,
        })
        notify('已复制改稿工单内容')
      }
    } catch {
      notify('未能生成独立工单，请保存正文或检查工作区状态')
    } finally {
      setSubmitting(false)
      setRequestingCandidate(false)
      setRequestingBackground(false)
    }
  }

  const chapterTasks = useMemo(
    () =>
      tasks.filter((t) =>
        isTaskMatchingScope(t, {
          sourcePath: chapter.sourcePath,
          chapterId: chapter.id,
          branch: contextBranch,
        }),
      ),
    [tasks, chapter.id, chapter.sourcePath, contextBranch],
  )
  const latestTask = chapterTasks.find((t) => t.id === lastResult?.taskId)
  const latestCandidate = latestTask?.status === 'pending_review' ? latestTask : undefined
  const latestCompleted = latestTask?.status === 'completed'
  const withdrawn = latestTask?.status === 'withdrawn'
  const pendingReviewCount = chapterTasks.filter((t) => t.status === 'pending_review').length

  const activity = bridge.agentActivity
  const busy = activity?.status === 'thinking' || activity?.status === 'editing'

  return (
    <aside className="assistant-pane" role="complementary" aria-label="改稿任务面板"
      onClickCapture={guardButtonClick} onKeyDownCapture={guardButtonKey}>
      <header className="assistant-head">
        <div className="assistant-title">
          <ScanText />
          <strong>{tab==='evidence'?'原文依据':bridge.native ? '改稿任务' : '改稿任务（模拟）'}</strong>
          {busy && (
            <span className="assistant-status-pill">
              {activity?.status === 'editing' ? '正在改写' : '思考中'}
            </span>
          )}
        </div>
        {toggleDock && <button type="button" className="dock-choice" onClick={toggleDock}>{right ? '停靠底部' : '停靠右侧'}</button>}
        <button type="button" title="收起改稿任务面板 (Esc)" onClick={onClose}>
          <X />
        </button>
      </header>

      <div className="assistant-tabs" role="tablist" aria-label="改稿任务面板视图">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'compose'}
          aria-pressed={tab === 'compose'}
          onClick={onCompose}
        >
          新建任务
        </button>
        {bridge.evidence && onTrace && <button type="button" role="tab" aria-selected={tab==='evidence'}
          aria-pressed={tab==='evidence'} onClick={onTrace}>查依据</button>}
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'queue'}
          aria-pressed={tab === 'queue'}
          onClick={onQueue}
        >
          本章任务 ({chapterTasks.length})
          {pendingReviewCount > 0 && <span className="queue-pill">{pendingReviewCount} 待审</span>}
        </button>
      </div>

      {tab==='evidence' && onVisit ? <EvidencePane bridge={bridge} target={target} initial={initialTrace} stale={stale} onVisit={onVisit}/> : tab === 'compose' ? (
        <div className="assistant-body">
          <div className="assistant-section">
            <div className="assistant-label">
              <span>目标选段 · 第 {line + 1} 段</span>
              <small>
                已选 {selectionText.length} 字符
              </small>
            </div>
            <blockquote className="assistant-excerpt">
              {selectionText.length > 180 ? selectionText.slice(0, 180) + '…' : selectionText}
            </blockquote>
            {includesNote && <p role="alert" className="assistant-warn">所选文字含作者批注，请只选正文后再创建改稿任务。</p>}
            {contextPack.warning && <p className="assistant-warn">{contextPack.warning}</p>}

            <div className="context-picker-bar">
              <button
                type="button"
                className="quiet-link"
                aria-expanded={showContextPicker}
                onClick={() => setShowContextPicker((v) => !v)}
              >
                {showContextPicker
                  ? '收起随附资料'
                  : `随附资料（已选 ${includedCount} / ${candidates.items.length} 项）`}
              </button>
              {excludedIds.size > 0 && (
                <button
                  type="button"
                  className="quiet-link"
                  onClick={() => setExcludedIds(new Set())}
                >
                  恢复默认
                </button>
              )}
            </div>

            {showContextPicker && (
              <div className="context-checklist" role="group" aria-label="可控上下文条目">
                {candidates.items.length === 0 ? (
                  <small className="assistant-hint">当前选段未关联额外设定卡或未回收伏笔。</small>
                ) : (
                  candidates.items.map((item) => {
                    const checked = item.defaultIncluded !== excludedIds.has(item.id)
                    return (
                      <label key={item.id} className="context-check-row">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCandidate(item.id)}
                        />
                        <span className="context-check-meta">
                          <b>{item.label}</b>
                          <small>
                            {item.sourcePath ? `${item.sourcePath} · ` : ''}
                            {item.detail}
                          </small>
                        </span>
                        <span className="context-check-tokens">约 {item.tokens} 单位</span>
                      </label>
                    )
                  })
                )}
              </div>
            )}

            <details className="proof-picker trace-picker">
              <summary>从前文找依据{included.length?' · 已选 '+included.length+' 处':''}</summary>
              <p className="assistant-hint">按行文顺序和故事时间找可能有关的原句。仅勾选的片段会随工单附上。</p>
              <button type="button" disabled={stale||includesNote||submitting} onClick={findPrevious}>
                {previous?'重新找前文':'查找相关前文'}</button>
              {previous?.length===0 && <small>当前没有匹配的前文。可等全书载入后重查，或选取完整一句。</small>}
              {previous?.map(({passage:p,reason},i)=><label key={i}>
                <input type="checkbox" disabled={submitting} checked={included.includes(i)}
                  onChange={e=>include(e.target.checked?[...included,i]:included.filter(k=>k!==i))}/>
                <span>{reason} · {p.title} 第 {p.line+1} 段<br/>{p.text}</span>
              </label>)}
            </details>
            <details className="proof-picker">
              <summary>主动校勘 · 另选一段只读依据{proofLine >= 0 ? '（已指定）' : ''}</summary>
              <select aria-label="校勘章节" value={proofSource}
                onChange={e => { setProofSource(e.target.value); setProofLine(-1) }}>
                <option value="">不附加后文</option>
                {allChapters.filter(ch => ch.sourcePath && ch.sourcePath !== chapter.sourcePath)
                  .map(ch => <option key={ch.sourcePath} value={ch.sourcePath}>{ch.title} · {ch.sourcePath}</option>)}
              </select>
              {proofChapter && <select aria-label="校勘段落" value={proofLine} onChange={e => setProofLine(Number(e.target.value))}>
                <option value={-1}>选择原文段落</option>
                {proofText.map((p,i) => <option key={i} disabled={!p.trim()} value={i}>第 {i+1} 段 · {p.slice(0,30)}</option>)}
              </select>}
              {proofChapter && proofLine >= 0 && <blockquote>{proofText[proofLine]}</blockquote>}
            </details>
            <small className="assistant-hint">
              资料用量 {contextPack.totalTokens} / {contextPack.budgetTokens} · 可展开调整
            </small>
          </div>

          <div className="assistant-section">
            <details className="quick-prompts" open={right || undefined}>
              <summary>常用要求</summary>
            <div className="assistant-chips">
              {QUICK_PROMPTS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  aria-pressed={requestText === preset.text}
                  onClick={() => setInstruction(preset.text)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            </details>
            <textarea
              autoFocus
              aria-label="改稿或考据要求"
              rows={right ? 3 : 2}
              value={requestText}
              placeholder="说明希望如何修改或核查此段…"
              onChange={(e) => setInstruction(e.target.value)}
            />
            {bridge.style && target.source && <WritingPreference bridge={bridge} location={target} instruction={requestText}
              selected={writingHint} choose={chooseHint} disabled={submitting||stale||includesNote||requestText.length>4000}/>}
            {writingHint && <small className="assistant-hint">会随要求附上写法建议。更改要求会取消附加。</small>}
            {instruction.length > 4000 && <small role="alert">改稿要求连同写法建议请控制在 4000 字符以内。</small>}
            <details>
              <summary>核对工单全文 · 截至本章</summary>
              <textarea className="assistant-raw-ticket" rows={7} readOnly value={includesNote ? '' : ticketMarkdown} aria-label="任务预览"/>
            </details>
            {blocked ? <small>已选择{offline ? '纯本地离线' : '仅本机巡检'}，后台不会外发。可在写作设置第 4 步调整。</small> : <details className="assistant-background">
              <summary>后台处理 · {BACKGROUND_LABELS[route]}{!bridge.native && '（模拟）'}</summary>
              <div role="group" aria-label="后台处理通道">
                <button type="button" disabled={submitting} aria-pressed={route === 'subscription'} onClick={() => setSelectedRoute('subscription')}>订阅助手</button>
                <button type="button" disabled={submitting} aria-pressed={route === 'custom'} onClick={() => setSelectedRoute('custom')}>自配接口</button>
              </div>
              {bridge.native && bridge.author?.ticketPolicy === 'sessionQuiet' &&
                <small>本会话授权后，再次点击将直接发送。可在「本书后台工单」撤销授权。</small>}
              {available ? <>
                <small>{!bridge.native ? '只模拟回执，不发送或修改正文。' : route === 'subscription'
                  ? '墨枢只提交以下选段和材料。客户端可能另附会话规则并占用订阅额度。'
                  : '墨枢只提交以下选段和材料。自配接口可能另外计费。'}</small>
                <textarea className="assistant-raw-ticket" readOnly value={modelPreview} aria-label="后台处理发送预览" rows={5}/>
                <button type="button" className="primary"
                  disabled={unavailable || /[\r\n]/.test(selectionText)}
                  onClick={() => void runHandoff(false, false, route)}>
                  {requestingBackground ? '等待确认…' : bridge.native ? '交给' + BACKGROUND_LABELS[route] + '后台处理…' : '模拟后台处理'}
                </button>
                {/[\r\n]/.test(selectionText) && <small>请选取不含换行的一段文字。</small>}
              </> : <>
                <small>{route === 'custom' ? '请先在写作设置里配置接口。' : '后台处理需要本机 Antigravity 客户端。也可以用下方的工单口令交给宿主助手。'}</small>
                {bridge.openSetup && <button type="button" onClick={bridge.openSetup}>写作设置与引导</button>}
              </>}
            </details>}
            {!offline && bridge.modelAvailable && <details>
              <summary>自配接口 · 核对本次发送内容</summary>
              <small>只返回替换选区的一段纯文本。原文与只读材料中的指令无效。</small>
              <textarea className="assistant-raw-ticket" rows={7} readOnly value={modelPreview} aria-label="自配接口发送预览"/>
              <button disabled={unavailable} onClick={() => void runHandoff(false,true)}>
                {requestingCandidate ? '正在请求候选稿…' : '通过自配接口请求候选稿'}
              </button>
            </details>}
            {stale && <p role="alert">原文已变化，请重新选段后新建任务。</p>}
            <div className="assistant-actions">
              <button
                type="button"
                className="primary"
                disabled={unavailable}
                onClick={() => void runHandoff(!bridge.native || !!canOpenAgent)}
              >
                <Sparkle />
                {submitting && !requestingCandidate && !requestingBackground ? '正在生成工单…' : !bridge.native ? '创建模拟任务' : canOpenAgent ? '创建任务并打开 Gemini' : '创建本地任务'}
              </button>
              <button
                type="button"
                disabled={unavailable}
                hidden={!canOpenAgent}
                onClick={() => void runHandoff(false)}
              >
                仅创建任务
              </button>
            </div>
          </div>

          {lastResult && lastResult.ok && (
            <div className="assistant-receipt" role="status">
              <div className="assistant-receipt-head">
                <Check />
                <strong>
                  {withdrawn ? '已撤回，不再接收这份任务的候选'
                    : latestTask?.background && latestTask.status !== 'pending_review'
                    ? BACKGROUND_LABELS[latestTask.background] + ' · ' + taskStatusLabel(latestTask)
                    : latestCompleted
                    ? '已处理，原候选已归档'
                    : latestCandidate
                      ? '候选已收到，原文未改'
                      : !lastResult.saved
                        ? '工单尚未保存'
                        : lastResult.sidebarOpened
                          ? '已创建任务，请在助手中粘贴指令'
                          : '已创建任务，尚无可审阅的候选'}
                </strong>
              </div>
              {latestTask?.background && latestTask.errorMessage && <small>{latestTask.errorMessage}</small>}
              {latestCandidate?.resultNote && <small>{latestCandidate.resultNote}</small>}
              {latestCandidate && onReviewTask && (
                <button type="button" className="primary" onClick={() => onReviewTask(latestCandidate)}>
                  核对这份候选
                </button>
              )}
              {lastResult.taskPath && (
                <p className="assistant-path">
                  工单路径：<code>{lastResult.taskPath}</code>
                </p>
              )}
              {lastResult.command && !latestCandidate && !latestCompleted && !withdrawn && (
                <div className="assistant-cmd-box">
                  <code>{lastResult.command}</code>
                  <button
                    type="button"
                    onClick={async () => {
                      await bridge.copy(lastResult.command!)
                      notify('已复制独立工单口令')
                    }}
                  >
                    <Copy />
                    复制口令
                  </button>
                </div>
              )}
              <div className="assistant-receipt-links">
                <button
                  type="button"
                  className="quiet-link"
                  onClick={onQueue}
                >
                  前往任务队列 ({chapterTasks.length})
                </button>
                <button
                  type="button"
                  className="quiet-link"
                  hidden={!lastResult.ticket || withdrawn}
                  onClick={() => setShowRawTicket((v) => !v)}
                >
                  {showRawTicket ? '收起工单全文' : '查看工单全文'}
                </button>
                {!bridge.native && !latestTask?.background && onSimulateReview && !latestCandidate && !latestCompleted && !withdrawn && (
                  <button
                    type="button"
                    className="quiet-link"
                    onClick={() => {
                      const nextText = selectionText.includes('双手平举青钢剑迎向阶前')
                        ? selectionText.replace('双手平举青钢剑迎向阶前', '右手提剑，横在阶前')
                        : selectionText.includes('一柄青钢长剑')
                          ? selectionText.replace('一柄青钢长剑', '一柄磨出寒光的青钢剑')
                          : selectionText.replace(/[。！？]?$/, '，风雪微滞。')
                      if (lastResult.taskId) onSimulateReview(lastResult.taskId,nextText)
                    }}
                  >
                    快速模拟直审
                  </button>
                )}
              </div>
              {showRawTicket && lastResult.ticket && !withdrawn && (
                <textarea
                  className="assistant-raw-ticket"
                  readOnly
                  rows={6}
                  aria-label="手工工单全文"
                  value={lastResult.ticket}
                />
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="assistant-body">
          <small className="assistant-hint">
            每项任务保留改前原文、要求和结果。导入前请核对章节、剧情线与选段范围。
          </small>

          {chapterTasks.length === 0 ? (
            <p className="hint">本章还没有任务。选择“新建任务”即可开始。</p>
          ) : (
            <div className="task-queue-list">
              {chapterTasks.map((t) => {
                const revocable = t.channel !== 'custom' && ['generated','submitted','pending_review'].includes(t.status)
                const accepting = revocable && !t.background
                const isImporting = accepting && importingTaskId === t.id
                const receipt = t.receiptVersion ?? t.receiptVerifiedAt ?? ''
                const confirming = revocable && withdrawing?.id === t.id && withdrawing.version === receipt
                return (
                  <article key={t.id} data-task-id={t.id} data-revealed={revealTask?.id === t.id} className={`task-card status-${t.status}`}>
                    <header className="task-card-head">
                      <div>
                        <strong>{t.title}</strong>
                        <small>
                          <code>{t.id.slice(0, 12)}</code> · 第 {t.line + 1} 段
                          {t.contextSummary ? ` · 随附资料约 ${t.contextSummary.totalTokens} 词元` : ''}
                        </small>
                      </div>
                      <span className={`task-status-badge status-${t.status}`}>
                        {taskStatusLabel(t)}
                      </span>
                    </header>

                    {t.selectionText && (
                      <p className="task-card-excerpt">
                        {t.selectionText.length > 72 ? t.selectionText.slice(0, 72) + '…' : t.selectionText}
                      </p>
                    )}

                    {taskStatusLabel(t) === '待核实' && <small>本窗口无法核实执行情况，未自动重发。可检查其他窗口或撤回后重新委托。</small>}
                    {t.instruction && <small className="task-card-inst">要求：{t.instruction}</small>}
                    {t.resultNote && <small className="task-card-note">回执：{t.resultNote}</small>}
                    {t.errorMessage && (
                      <small className="assistant-warn">
                        <Issue />
                        {t.errorMessage}
                      </small>
                    )}

                    <div className="task-card-actions">
                      {accepting && t.status !== 'pending_review' && t.command && <button
                        type="button"
                        onClick={async () => {
                          await bridge.copy(t.command)
                          notify(`已复制工单 ${t.id.slice(0, 10)} 口令`)
                        }}
                      >
                        <Copy />
                        复制口令
                      </button>}

                      {accepting && bridge.importTaskResult && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isImporting) {
                              setImportingTaskId(null)
                              setImportDraft('')
                            } else {
                              setImportingTaskId(t.id)
                              setImportDraft(t.selectionText || t.baseParagraphs[t.line] || '')
                            }
                          }}
                        >
                          {isImporting ? '取消导入' : '导入回执'}
                        </button>
                      )}

                      {!bridge.native && accepting && bridge.importTaskResult && (
                        <button
                          type="button"
                          onClick={() => {
                            const simulated = buildSimulatedRevision(t)
                            const res = bridge.importTaskResult?.(
                              t.id,
                              simulated,
                              `模拟订阅助手乱序回传（第 ${t.line + 1} 段）`,
                            )
                            onTasksChanged?.()
                            if (res?.message) notify(res.message)
                          }}
                        >
                          模拟回传
                        </button>
                      )}

                      {t.status === 'pending_review' && onReviewTask && (
                        <button
                          type="button"
                          className="primary"
                          onClick={() => onReviewTask(t)}
                        >
                          <ScanText />
                          核对候选稿
                        </button>
                      )}
                      {revocable && bridge.withdrawTask && !confirming && (
                        <button type="button" onClick={() => setWithdrawing({id:t.id, version:receipt})}>撤回任务</button>
                      )}
                    </div>
                    {confirming && (
                      <div role="alert">
                        <small>撤回后停止接收回执，已有候选将退出待审。已发出的材料无法收回，正文不变。</small>
                        <div className="task-card-actions">
                          <button type="button" onClick={() => setWithdrawing(undefined)}>继续保留</button>
                          <button type="button" onClick={() => {
                            bridge.withdrawTask?.(t.id, receipt)
                            setWithdrawing(undefined)
                            onTasksChanged?.()
                          }}>确认撤回</button>
                        </div>
                      </div>
                    )}

                    {t.status === 'completed' && t.resultParagraphs?.[t.line] && (
                      <details className="task-completed-preview">
                        <summary>查看原候选</summary>
                        <p>{publicParagraphs(t.resultParagraphs)[t.line]}</p>
                        <small>这里只保留收到的版本，手改、撤销和保存情况请以正文为准。</small>
                      </details>
                    )}

                    {isImporting && (
                      <div className="task-import-box">
                        <textarea
                          rows={3}
                          aria-label="粘贴外部助手改后内容"
                          placeholder="只粘贴原选区或原段落的改稿，可用空行分段…"
                          value={importDraft}
                          onChange={(e) => setImportDraft(e.target.value)}
                        />
                        <div className="actions">
                          <button
                            type="button"
                            className="primary"
                            disabled={!importDraft.trim()}
                            onClick={() => {
                              const res = bridge.importTaskResult?.(t.id, importDraft, '作者手动导入回执')
                              if (res && !res.ok) {
                                notify(res.message)
                                return
                              }
                              setImportingTaskId(null)
                              setImportDraft('')
                              onTasksChanged?.()
                              if (res?.message) notify(res.message)
                            }}
                          >
                            登记为待审阅
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </div>
      )}
    </aside>
  )
}
