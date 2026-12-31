import { guardButtonClick, guardButtonKey } from './buttonGuards'
import { ResearchReview, type ResearchReviewProps } from './ResearchReview'
import { createContext, useContext, useLayoutEffect, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  applyMergeChoices,
  renameChapterHeader,
  assembleContextPack,
  buildRevisionTaskMarkdown,
  planRecovery,
  computeProseDiff,
  createEntryMatcher,
  diffWordTokens,

  stripCleanProse, withoutAuthorNotes,
  type Diagnostic,
  type EntryReferenceReport,
  type DiffToken,
  type MarkPreset,
  type MergeConflictChoice,
  type ParallelSource,
  type RecoveryDraft,
} from '../../core/src/browser'
import {
  fonts,
  markModes,
  themes,
  type ConflictState,
  type HostBridge,
  type Preferences,
} from './bridge/hostBridge'
import { chapterNo, markdown, type Chapter } from './book'
import { findEntry, useEntries } from './entries'
import type { TrayTab } from './InlineReferences'
import { ArrowLeft, ArrowUpRight, Check, ChevronLeft, ChevronRight, Copy, Issue, PencilLine, X } from './symbols'

export type ActiveReview = {
  start: number
  id: string
  pos: number
  end: number
  line: number
  from: string
  to: string
  why: string
  tokens: DiffToken[]
  baselineMode: boolean
}

// One in-memory store per open chapter and branch. Never persist manuscript text in browser storage.
export const DialogDrafts = createContext<Map<string, unknown> | null>(null)
function useDialogDraft<T>(key: string, initial: T) {
  const store = useContext(DialogDrafts)
  const [value, set] = useState<T>(() => store?.has(key) ? store.get(key) as T : initial)
  useLayoutEffect(() => { store?.set(key, value) }, [store, key, value])
  return [value, set, () => store?.delete(key)] as const
}

export function Dialog({ title, close, children, sheet, context }: { sheet?: 'standard' | 'wide'; context?: string; title: string; close(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  function dismiss() {
    const back = ref.current?.querySelector<HTMLButtonElement>('[data-dialog-back]')
    if (back) back.click()
    else close()
  }
  useLayoutEffect(() => {
    const modal = ref.current!
    modal.showModal()
    const initial = modal.querySelector<HTMLElement>('[data-initial], input:not([type=checkbox]),textarea:not([readonly])')
    if (!modal.querySelector('.conflict-resolver')) initial?.focus()
    if (initial instanceof HTMLInputElement && initial.hasAttribute('data-select')) initial.select()
    return () => modal.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={sheet ? 'writing-sheet sheet-' + sheet : undefined}
      aria-label={title}
      onCancel={e => { e.preventDefault(); dismiss() }}
      onClickCapture={guardButtonClick}
      onKeyDownCapture={e => {
        guardButtonKey(e)
        if ((e.nativeEvent.isComposing || e.keyCode === 229) && (e.key === 'Escape' || e.key === 'Enter')) {
          e.stopPropagation()
          if (e.key === 'Escape') e.preventDefault()
        }
      }}
      onClick={(e) => {
        if (e.target === ref.current) dismiss()
      }}
    >
      <div className="dialog-body">
        <header>
          <h2>{title}</h2>
          {context && <span>{context}</span>}
          <button title="关闭" onClick={dismiss}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export function Appearance({ prefs, change }: { prefs: Preferences; change(prefs: Preferences): void }) {
  const applyPreset = (mode: MarkPreset) => {
    change({
      ...prefs,
      markMode: mode,
      marks: mode !== 'immerse',
      notes: mode === 'research' ? true : prefs.notes,
    })
  }
  return (
    <div className="appearance">
      <fieldset>
        <legend>正文标识预设</legend>
        <div className="font-options preset-options" role="group" aria-label="正文标识预设">
          {(['immerse', 'write', 'research'] as MarkPreset[]).map((k) => (
            <button
              key={k}
              aria-pressed={prefs.markMode === k}
              onClick={() => applyPreset(k)}
            >
              {markModes[k].label}
            </button>
          ))}
        </div>
        <small className="preset-desc">{markModes[prefs.markMode].desc}</small>
      </fieldset>
      <fieldset>
        <legend>纸面</legend>
        <div className="swatches">
          {(Object.keys(themes) as (keyof typeof themes)[]).map((k) => (
            <button key={k} aria-pressed={prefs.theme === k} onClick={() => change({ ...prefs, theme: k })}>
              <i data-theme={k}>{prefs.theme === k && <Check />}</i>
              {themes[k]}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>正文字体</legend>
        <div className="font-options">
          {(Object.keys(fonts) as (keyof typeof fonts)[]).map((k) => (
            <button
              key={k}
              data-font={k}
              aria-pressed={prefs.font === k}
              onClick={() => change({ ...prefs, font: k })}
            >
              {fonts[k]}
            </button>
          ))}
        </div>
      </fieldset>
      <label>
        字号
        <input
          type="range"
          min="15"
          max="24"
          value={prefs.size}
          onChange={(e) => change({ ...prefs, size: e.target.valueAsNumber })}
        />
        <output>{prefs.size}</output>
      </label>
      <label>
        行距
        <input
          type="range"
          min="1.6"
          max="2.4"
          step=".1"
          value={prefs.line}
          onChange={(e) => change({ ...prefs, line: e.target.valueAsNumber })}
        />
        <output>{prefs.line.toFixed(1)}</output>
      </label>
      <label>
        首行缩进
        <input
          type="checkbox"
          checked={prefs.indent}
          onChange={(e) => change({ ...prefs, indent: e.target.checked })}
        />
      </label>
      <label>
        段落编号
        <input
          type="checkbox"
          checked={prefs.numbers}
          onChange={(e) => change({ ...prefs, numbers: e.target.checked })}
        />
      </label>
      <label>
        行内标识
        <input
          type="checkbox"
          checked={prefs.marks}
          onChange={(e) =>
            change({
              ...prefs,
              marks: e.target.checked,
              markMode: e.target.checked ? (prefs.markMode === 'immerse' ? 'write' : prefs.markMode) : 'immerse',
            })
          }
        />
      </label>
      <label>
        随文校勘
        <input
          type="checkbox"
          checked={prefs.notes}
          onChange={(e) => change({ ...prefs, notes: e.target.checked })}
        />
      </label>
    </div>
  )
}

export function NewChapter({ add }: { add(title: string): void }) {
  const [name, set] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (name.trim()) add(name.trim())
      }}
    >
      <input
        aria-label="章节名"
        onChange={(e) => set(e.target.value)}
        placeholder="输入章节或小节标题"
        maxLength={60}
        autoFocus
      />
      <div className="actions">
        <button className="primary" disabled={!name.trim()}>
          创建并开始写作
        </button>
      </div>
    </form>
  )
}

export function ChapterMetaEditor({
  cancel,
  focusBeat,
  number,
  chapter,
  save,
}: {
  chapter: Chapter
  number: string
  focusBeat: boolean
  cancel(): void
  save(title: string, beat: string): void
}) {
  const [title, setTitle] = useState(chapter.title)
  const [beat, setBeat] = useState(chapter.beat)
  return (
    <form
      className="meta-form inline-heading"
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Escape') { e.stopPropagation(); cancel() }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          e.currentTarget.requestSubmit()
        }
      }}
      onSubmit={(e) => {
        e.preventDefault()
        if (title.trim()) save(title === chapter.title ? title : title.trim(), beat === chapter.beat ? beat : beat.trim())
      }}
    >
      {number && <div className="chapter-number">{number}</div>}
      <label>
        <span>章节标题</span>
        <input
          aria-label="章节标题" onFocus={e => e.currentTarget.select()}
          value={title}
          maxLength={80}
          autoFocus={!focusBeat}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label>
        <span>章节提要</span>
        <input
          aria-label="章节提要"
          autoFocus={focusBeat}
          value={beat}
          maxLength={140}
          placeholder="补一句本章提要（可选）"
          onChange={(e) => setBeat(e.target.value)}
        />
      </label>
      <div className="actions">
        {!title.trim() && <small>请填写章节标题</small>}
        <button type="button" onClick={cancel}>取消</button>
        <button className="primary" disabled={!title.trim()}>
          保存
        </button>
      </div>
    </form>
  )
}

export function Export({
  cancel,
  chapter,
  heading,
  bridge,
}: {
  chapter: Chapter
  heading: string
  cancel(): void
  bridge: HostBridge
}) {
  const [format, setFormat] = useState<'clean'|'academic'|'raw'>('clean')
  const md = format !== 'clean'
  const [status, setStatus] = useState('')
  const copyRequest = useRef(0)
  const text = format === 'academic' ? withoutAuthorNotes(markdown(chapter)) : md ? markdown(chapter) : stripCleanProse(heading, chapter)
  const filename = heading + (md ? '.md' : '.txt')
  return (
    <>
      <div className="delivery">
        <label><input autoFocus type="radio" name="format" checked={!md}
          onChange={() => { copyRequest.current++; setFormat('clean'); setStatus('') }}/>净稿正文<span>TXT · 去掉批注和引用标记</span></label>
        <label><input type="radio" name="format" checked={format === 'academic'}
          onChange={() => { copyRequest.current++; setFormat('academic'); setStatus('') }}/>考据稿<span>保留引文和公式，去掉批注</span></label>
        <label><input type="radio" name="format" checked={format === 'raw'}
          onChange={() => { copyRequest.current++; setFormat('raw'); setStatus('') }}/>保留标记<span>Markdown · 保留原稿格式</span></label>
      </div>
      <div className="file-info" aria-live="polite">{filename}　·　{Array.from(text.replace(/\s/g,'')).length} 字符</div>
      <pre key={filename} tabIndex={0} aria-label="导出预览" className="delivery-text">{text}</pre>
      <div className="actions">
        <button className="push" onClick={async () => {
          const request = ++copyRequest.current
          try { await bridge.copy(text); if (request === copyRequest.current) setStatus('已复制') }
          catch { if (request === copyRequest.current) setStatus('请手动复制') }
        }}>{status || '复制'}</button>
        <button className="primary" onClick={() => bridge.download(filename, text)}>导出{format === 'academic' ? '考据稿' : md ? '原稿' : '净稿'}</button>
        <button onClick={cancel}>取消</button>
      </div>
    </>
  )
}

const QUICK_INTENTS = [
  { label: '去 AI 味润色', text: '消除抽象套话与生硬过渡，改用具体动作、器物与语境细节自然呈现。' },
  { label: '拉高叙事张力', text: '压缩冗余铺垫，加快对话或动作节奏，强化潜台词与压迫感。' },
  { label: '防吃书与逻辑核查', text: '严格对照关联设定、上游前提与实盘数值，指出并修正任何前后矛盾。' },
  { label: '学术严谨化审校', text: '统一术语译名与原典页码标注，收紧推论衔接，确保论据与数值准确对应。' },
]

export function Task({
  source,
  chapter,
  heading,
  bridge,
  notify,
  cancel,
}: {
  source: string
  chapter: Chapter
  heading: string
  bridge: HostBridge
  notify(text: string): void
  cancel(): void
}) {
  const lore = useEntries()
  const [prompt, setPrompt] = useState('')
  const [copyAfter, setCopyAfter] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const pack = useMemo(
    () =>
      assembleContextPack({
        chapter,
        allChapters: bridge.allChapters?.() ?? [chapter],
        entries: lore,
        foreshadowingItems: bridge.foreshadowingItems,
        currentBranch: bridge.rawBranch ?? bridge.currentBranch,
        styleGuide: bridge.styleGuide,
        selectionText: source,
      }),
    [chapter, bridge, bridge.rawBranch, bridge.currentBranch, lore, source],
  )

  const taskMarkdown = useMemo(
    () =>
      buildRevisionTaskMarkdown({
        heading,
        chapter,
        sourceText: source,
        instruction: prompt || '请按上下文规范润色并校核本段。',
        entries: lore,
        allChapters: bridge.allChapters?.() ?? [chapter],
        foreshadowingItems: bridge.foreshadowingItems,
        currentBranch: bridge.rawBranch ?? bridge.currentBranch,
        styleGuide: bridge.styleGuide,
        context: pack,
      }),
    [heading, chapter, source, prompt, lore, bridge, bridge.rawBranch, bridge.currentBranch, pack],
  )

  const [savedTask, setSavedTask] = useState<string>()
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        try {
          if (bridge.submitTask) {
            setSubmitting(true)
            const result = await bridge.submitTask(taskMarkdown, copyAfter)
            if (!copyAfter || result.copyFailed) {
              setSavedTask(result.taskPath)
              if (result.taskPath) return
            }
            if (result.copyFailed) {
              notify('工单已保存，复制失败。请使用下方独立工单路径。')
              return
            }
            if (result.saved) {
              if (result.archivedPath) {
                notify(
                  copyAfter
                    ? `旧工单已归档至 ${result.archivedPath}，新工单与口令已就绪`
                    : `旧工单已归档至 ${result.archivedPath}，新工单已写入`,
                )
              } else {
                notify(copyAfter ? '已备份原稿、写入工单并复制口令' : '已备份原稿并写入工单')
              }
            } else {
              notify('完整改稿工单已复制，可粘贴到订阅助手')
            }
            return
          } else {
            await bridge.copy(taskMarkdown)
          }
          notify('完整改稿工单已复制，可粘贴到订阅助手')
        } catch {
          bridge.download('改稿工单.md', taskMarkdown)
          notify('工单提交未完成，已打开导出选项')
        } finally {
          setSubmitting(false)
        }
      }}
    >
      <blockquote>{source}</blockquote>
      {savedTask && <div className="task-archive-notice" role="status">
        <span>工单已保存，口令未复制。可手动复制下方口令。
          <input aria-label="独立工单口令" readOnly onFocus={e => e.currentTarget.select()}
            value={'请仅按 ' + savedTask + ' 执行本次改稿，先核对剧情线和原稿。'} />
        </span>
      </div>}
      <small>仅附选段内批注。未标注生效章节的小说设定只提供名称与类别。</small>
      {pack.warning && <div role="alert" className="task-archive-notice">{pack.warning}</div>}
      {bridge.native && bridge.activeTask?.exists && (
        <div className="task-archive-notice" role="note">
          <Issue />
          <span>
            当前已有兼容工单{bridge.activeTask.heading ? `「${bridge.activeTask.heading}」` : ''}，继续生成会自动将其归档至{' '}
            <code>.novel/tasks/archive/</code>；取消不会改动原文件。
          </span>
        </div>
      )}
      <div className="intent-chips" role="group" aria-label="快捷改稿意图">
        {QUICK_INTENTS.map((item) => (
          <button
            type="button"
            key={item.label}
            onClick={() => setPrompt((cur) => (cur.trim() ? `${cur}\n${item.text}` : item.text))}
          >
            {item.label}
          </button>
        ))}
      </div>
      <textarea
        placeholder="输入改稿或考据要求，或点选上方快捷意图…"
        aria-label="改稿要求"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        autoFocus
        rows={3}
      />
      <div className="actions">
        <small>{bridge.loadingBook ? '正在加载书稿…' : `上下文约 ${pack.totalTokens} / ${pack.budgetTokens} 词元`}</small>
        {bridge.native && (
          <label className="copy-option">
            <input type="checkbox" checked={copyAfter} onChange={(e) => setCopyAfter(e.target.checked)} />
            复制口令
          </label>
        )}
        <button type="button" onClick={cancel} disabled={submitting}>
          {savedTask ? '关闭' : '取消'}
        </button>
        <button className="primary" disabled={!prompt.trim() || bridge.loadingBook || submitting}>
          <Copy />
          {bridge.native ? '生成工单' : '复制完整工单'}
        </button>
      </div>
    </form>
  )
}

export function Review({
  bridge,
  chapter,
  item,
  step,
  total,
  takenOverCount,
  move,
  accept,
  reject,
  edit,
}: ResearchReviewProps & {
  item: ActiveReview
  step: number
  total: number
  takenOverCount?: number
  move(delta: number): void
  accept(): void
  reject(): void
  edit(): void
}) {
  return (
    <div className="review-card">
      <header>
        <strong>{item.baselineMode ? '可编辑审稿' : '修订建议'}</strong>
        <small>
          {step} / {total}
        </small>
        <button disabled={total <= 1} title="上一条 (Alt+K)" onClick={() => move(-1)}>
          <ChevronLeft />
        </button>
        <button disabled={total <= 1} title="下一条 (Alt+J)" onClick={() => move(1)}>
          <ChevronRight />
        </button>
      </header>
      {item.baselineMode && (
        <div className="review-live-badge" role="status">
          {takenOverCount && takenOverCount > 0
            ? `正文可直接修改 · 已人工接管 ${takenOverCount} 处（不被覆盖）`
            : '正文可直接边审边改 · 手动修改将自动转为人工接管'}
        </div>
      )}
      <div className="variants">
        {item.from && (
          <p className="row-del">
            {item.tokens
              .filter((t) => t.kind !== 'insert')
              .map((t, idx) =>
                t.kind === 'delete' ? <del key={idx}>{t.text}</del> : <span key={idx}>{t.text}</span>,
              )}
          </p>
        )}
        {item.to && (
          <p className="row-ins">
            {item.tokens
              .filter((t) => t.kind !== 'delete')
              .map((t, idx) =>
                t.kind === 'insert' ? <ins key={idx}>{t.text}</ins> : <span key={idx}>{t.text}</span>,
              )}
          </p>
        )}
      </div>
      <small>{item.why}</small>
      <ResearchReview bridge={bridge} chapter={chapter} items={[item]} />
      <div className="actions">
        <button className="primary" title="采纳 (Alt+A)" onClick={accept}>
          <Check />
          {item.baselineMode && !item.to ? '确认删除' : '采纳'}
        </button>
        <button title={item.baselineMode ? '恢复改前内容 (Alt+R)' : '保留原句 (Alt+R)'} onClick={reject}>
          {item.baselineMode ? (item.from ? '恢复原文' : '移除新增') : '保留原句'}
        </button>
        <button title="微调 (Alt+E)" onClick={edit}>
          <PencilLine />
          <span>微调</span>
        </button>
      </div>
      <div className="hotkey-hint">Alt+J/K 切换 · Alt+A 采纳 · Alt+R 恢复 · 正文可直接编辑</div>
    </div>
  )
}

function summarizeText(text: string, limit = 18): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > limit ? `${clean.slice(0, limit)}…` : clean
}

export function ConfirmAcceptAll({
  bridge,
  chapter,
  items,
  baselineMode,
  takenOverCount = 0,
  cancel,
  confirm,
}: ResearchReviewProps & {
  items: ActiveReview[]
  baselineMode: boolean
  takenOverCount?: number
  cancel(): void
  confirm(): void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const id = requestAnimationFrame(() => cancelRef.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(id)
  }, [])
  const preview = items.slice(0, 5)
  const rest = items.length - preview.length
  return (
    <div className="confirm-accept-all">
      <p className="confirm-summary">
        {baselineMode
          ? `将采纳本章剩余 ${items.length} 处待审修改并结束本轮审稿。`
          : `将一次性采纳本章全部 ${items.length} 条修订建议并写入正文（完成后可撤销）。`}
      </p>
      {baselineMode && takenOverCount > 0 && (
        <p className="confirm-note">
          你已手动修改接管的 {takenOverCount} 处内容会原样保留，不会被覆盖。
        </p>
      )}
      {baselineMode && (
        <p className="confirm-note">确认后将更新审稿基线，不再逐条保留改前对照。</p>
      )}
      {preview.length > 0 && (
        <ul className="confirm-preview-list" aria-label="待采纳修改摘要">
          {preview.map((item) => (
            <li key={item.id}>
              <strong>第 {item.line + 1} 段</strong>
              <span>
                {!item.to
                  ? `删除「${summarizeText(item.from)}」`
                  : !item.from
                    ? `新增「${summarizeText(item.to)}」`
                    : `${summarizeText(item.from)} → ${summarizeText(item.to)}`}
              </span>
            </li>
          ))}
          {rest > 0 && <li className="confirm-preview-more">等共 {items.length} 处待审项</li>}
        </ul>
      )}
      <ResearchReview bridge={bridge} chapter={chapter} items={items} />
      <div className="actions">
        <button ref={cancelRef} type="button" onClick={cancel}>
          取消
        </button>
        <button type="button" className="primary" onClick={confirm}>
          确认全部采纳
        </button>
      </div>
    </div>
  )
}

export function EditChange({ item, apply, cancel, bridge, chapter }: ResearchReviewProps & {
  cancel(): void; item: ActiveReview; apply(text: string): void
}) {
  const [value, set, clear] = useDialogDraft(JSON.stringify(['edit',item.id,item.from,item.to]), item.to || item.from)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim() && value.trim() !== item.from) { apply(value); clear() }
      }}
    >
      <div className="sheet-fields">
      <div>改前原句<div className="original-line">{item.from || '（新增）'}</div></div>
      <label>调整后的文字
      <textarea
        autoFocus
        rows={3}
        aria-label="调整后的文字"
        onKeyDown={e => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }
        }}
        value={value}
        onChange={(e) => set(e.target.value.replace(/[\r\n]/g, ''))}
      />
      </label>
      </div>
      <ResearchReview bridge={bridge} chapter={chapter} items={[item]} draft={value} />
      <div className="actions">
        <button className="push" type="button" disabled={value === (item.to || item.from)}
          onClick={e => {set(item.to || item.from); e.currentTarget.form?.querySelector('textarea')?.focus()}}>还原建议</button>
        <button className="primary" disabled={!value.trim() || value.trim() === item.from}>采纳调整</button>
        <button type="button" onClick={cancel}>取消</button>
      </div>
    </form>
  )
}

export type ParallelRow = {
  index: number
  left: string
  right: string
  changed: boolean
  tokens: DiffToken[]
  entityIndex: number
}

export function buildParallelRows(
  leftParagraphs: string[],
  rightParagraphs: string[],
  entries: ReturnType<typeof useEntries>,
): ParallelRow[] {
  const max = Math.max(leftParagraphs.length, rightParagraphs.length)
  const rows: ParallelRow[] = []
  for (let i = 0; i < max; i++) {
    const left = leftParagraphs[i] ?? ''
    const right = rightParagraphs[i] ?? ''
    const changed = left !== right
    const tokens = changed ? diffWordTokens(left, right) : [{ kind: 'equal' as const, text: left }]
    const entityIndex = changed ? findEntry(left + ' ' + right, entries) : -1
    rows.push({ index: i, left, right, changed, tokens, entityIndex })
  }
  return rows
}

export function Parallel({
  chapter,
  source,
  onlyDiff,
  activeDiffRow,
  adoptParagraph,
  copyQuote,
  lookup,
}: {
  chapter: Chapter
  source?: ParallelSource
  onlyDiff: boolean
  activeDiffRow?: number
  adoptParagraph(lineIndex: number, newText: string): void
  copyQuote(text: string): void
  lookup(index: number): void
}) {
  const lore = useEntries()
  const rowRefs = useRef<Map<number, HTMLElement>>(new Map())

  const leftParas = source?.leftParagraphs ?? chapter.paragraphs
  const rightParas = source?.paragraphs ?? []
  const leftTitle = source?.leftLabel ?? '当前稿'
  const rightTitle = source?.label ?? '对照版本'

  const rows = useMemo(
    () => (source ? buildParallelRows(leftParas, rightParas, lore) : []),
    [source, leftParas, rightParas, lore],
  )
  const visibleRows = onlyDiff ? rows.filter((r) => r.changed) : rows

  useEffect(() => {
    if (activeDiffRow === undefined) return
    const el = rowRefs.current.get(activeDiffRow)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [activeDiffRow])

  if (!source) {
    return (
      <div className="parallel">
        <p className="hint">
          当前暂无可对照的平行分支、历史快照或多版本词条。可在右上角菜单保存快照，或在 Git 中创建平行分支。
        </p>
      </div>
    )
  }

  return (
    <div className="parallel">
      <header>
        <strong>{leftTitle}</strong>
        <strong>{rightTitle}</strong>
      </header>
      {visibleRows.length === 0 ? (
        <p className="hint">两版内容完全一致，未检测到差异段落。</p>
      ) : (
        <div className="pair-scroll">
          {visibleRows.map((row) => (
            <section
              className={'pair' + (row.index === activeDiffRow ? ' active-pair' : '')}
              key={row.index}
              ref={(el) => {
                if (el) rowRefs.current.set(row.index, el)
                else rowRefs.current.delete(row.index)
              }}
            >
              <div>
                <small>{leftTitle}</small>
                <p>
                  {row.changed
                    ? row.tokens
                        .filter((t) => t.kind !== 'insert')
                        .map((t, idx) =>
                          t.kind === 'delete' ? (
                            <mark key={idx}>{t.text}</mark>
                          ) : (
                            <span key={idx}>{t.text}</span>
                          ),
                        )
                    : row.left}
                </p>
                {row.changed && row.entityIndex >= 0 && (
                  <button className="cite" onClick={() => lookup(row.entityIndex)}>
                    考据 · {lore[row.entityIndex].name}
                  </button>
                )}
              </div>
              <div>
                <small>{rightTitle}</small>
                <p>
                  {row.changed
                    ? row.tokens
                        .filter((t) => t.kind !== 'delete')
                        .map((t, idx) =>
                          t.kind === 'insert' ? (
                            <mark key={idx}>{t.text}</mark>
                          ) : (
                            <span key={idx}>{t.text}</span>
                          ),
                        )
                    : row.right}
                </p>
                {row.changed &&
                  row.right &&
                  (source.readOnly ? (
                    <button onClick={() => copyQuote(row.right)}>
                      <Copy />
                      复制此版引文
                    </button>
                  ) : (
                    row.index < chapter.paragraphs.length && (
                      <button onClick={() => adoptParagraph(row.index, row.right)}>
                        <ArrowLeft />
                        采用这处改写
                      </button>
                    )
                  ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

type Decisions = Record<string, MergeConflictChoice | undefined>
type MergeDraft = {
  choices: Decisions
  manual: Record<string,string>
  undo?: Decisions
  at: number
  selection?: [number,number]
  pendingOnly: boolean
}

function ExportCopy({bridge, name, text, back}: {bridge:HostBridge; name:string; text:string; back():void}) {
  const [message,setMessage] = useState('')
  return <>
    <h3>另存副本 · {name}</h3>
    <textarea aria-label="副本预览" readOnly rows={12} className="export-text" value={text}/>
    <div className="actions">
      <small role="status">{message}</small>
      <button data-dialog-back autoFocus onClick={back}>返回</button>
      <button onClick={async () => {
        try { await bridge.copy(text); setMessage('已复制全文') }
        catch { setMessage('请选中预览内容手动复制') }
      }}>复制</button>
      <button className="primary" onClick={() => bridge.download(name,text)}>另存副本</button>
    </div>
  </>
}

export function ConflictResolver({
  conflict, chapter, bridge, onApply, onClose, source = 'disk', copyText, blocked,
}: {
  conflict: ConflictState
  chapter: Chapter
  bridge: HostBridge
  onApply(lines: string[], title?: string, beat?: string): void
  onClose(): void
  source?: string
  copyText?: string
  blocked?: string
}) {
  const { merge, metaMerge, local, external } = conflict
  const other = external.chapter
  const recovery = source === 'recovery'
  const left = recovery ? '恢复稿' : source === 'disk' ? '本地稿' : '我的现稿'
  const right = recovery ? '当前稿' : source === 'disk' ? '文件新稿' : '改稿回执'
  const rows = [
    ...(metaMerge.titleConflict ? [{id:'$title',label:'章节标题',a:local.title,b:other.title}] : []),
    ...(metaMerge.beatConflict ? [{id:'$beat',label:'章节提要',a:local.beat,b:other.beat}] : []),
    ...merge.conflicts.map(h => ({
      id:h.id, label:h.baseIndex === null ? '同处新增' : '第 ' + (h.baseIndex+1) + ' 段',
      a:h.localText,b:h.externalText,h,
    })),
  ]
  const key = useMemo(() => JSON.stringify([source,local,other.paragraphs,other.title,other.beat,conflict.base]),[source,local,other,conflict.base])
  const [draft,set] = useDialogDraft<MergeDraft>(key,{choices:{},manual:{},at:0,pendingOnly:false})
  const {choices,manual,undo,at,pendingOnly} = draft
  const [check,setCheck] = useState(!rows.length)
  const [copy,setCopy] = useState<string>()
  const [copyError,setCopyError] = useState('')
  function localCopy() {
    if (copyText !== undefined) return copyText
    const original = renameChapterHeader(chapter,local.title,local.beat)
    return markdown({...original,paragraphs:local.lines})
  }
  const list = useRef<HTMLDivElement>(null)
  const complete = (id:string) => {
    const c = choices[id]
    return !!c && (c.kind !== 'manual' || !!c.text.trim())
  }
  const remaining = rows.filter(r => !complete(r.id)).length
  const visible = rows.map((_,i) => i).filter(i => !pendingOnly || !complete(rows[i].id) || (i === at && choices[rows[i].id]?.kind === 'manual'))
  const firstPending = rows.findIndex(r => !complete(r.id))
  const current = rows[at]
  const editing = current && choices[current.id]?.kind === 'manual'
  useEffect(() => {
    const card = list.current?.querySelector<HTMLElement>('[data-row="'+at+'"]')
    const field = card?.querySelector('textarea')
    const target = field ?? card?.querySelector<HTMLElement>('[aria-pressed=true]') ?? card?.querySelector('button')
    target?.focus({preventScroll:true})
    if (field && draft.selection) field.setSelectionRange(...draft.selection)
    card?.scrollIntoView({block:'nearest'})
  },[at,editing,check,copy,pendingOnly])
  function choose(id:string, choice:MergeConflictChoice) {
    const previous = undo && {...undo}
    if (previous) delete previous[id]
    const index = rows.findIndex(r => r.id === id)
    const next = pendingOnly && choice.kind !== 'manual' ? visible.find(i => i !== index && !complete(rows[i].id)) : undefined
    set({...draft,choices:{...choices,[id]:choice},undo:previous,at:next ?? index,
      pendingOnly:pendingOnly && (choice.kind === 'manual' || next !== undefined),
      selection: index === at ? draft.selection : undefined,
      manual:choice.kind === 'manual' ? {...manual,[id]:choice.text} : manual})
  }
  function bulk(kind:'local'|'external') {
    const next = {...choices}
    const previous: Decisions = {}
    for (const i of visible) {
      const id = rows[i].id
      previous[id] = choices[id]
      next[id] = {kind}
    }
    set({...draft,choices:next,undo:previous,pendingOnly:false})
  }
  function go(index:number) {
    set({...draft,at:index,selection:undefined,pendingOnly:false})
    setCheck(false)
  }
  const back = () => rows.length ? setCheck(false) : onClose()
  if (copy !== undefined) return <ExportCopy name={chapter.id + '-' + left + '.md'} bridge={bridge}
    text={copy} back={() => setCopy(undefined)}/>
  const exportButton = <>
    {copyError && <small role="alert">{copyError}</small>}
    <button className="push" onClick={() => {
      try { setCopy(localCopy()) }
      catch { setCopyError('页首格式复杂，请从源码另存本地稿') }
    }}>导出{left}</button>
  </>
  if (check && !remaining) {
    const resolved: Record<string,MergeConflictChoice> = {}
    for (const [id,c] of Object.entries(choices)) if (c) resolved[id] = c
    const lines = applyMergeChoices(merge,resolved)
    const title = metaMerge.titleConflict ? choices.$title?.kind === 'local' ? local.title : other.title : metaMerge.title
    const beat = metaMerge.beatConflict ? choices.$beat?.kind === 'local' ? local.beat : other.beat : metaMerge.beat
    return <div className="conflict-resolver">
      <h3>核对结果</h3>
      <div className="recovery-diff-list">
        <strong>章节标题 · {title}</strong><p>章节提要 · {beat || '（空）'}</p>
        {rows.map((r,i) => <button key={r.id} onClick={() => go(i)}>
          修改 · {r.label} · {({local:left,external:right,both:'保留两段',manual:'手动合并'})[resolved[r.id].kind]}
          {'h' in r && ((resolved[r.id].kind === 'local' && !r.a) || (resolved[r.id].kind === 'external' && !r.b)) && ' · 删除此段'}
        </button>)}
        {lines.map((line,i) => <p key={i}>第 {i+1} 段　{line}</p>)}
      </div>
      <div className="actions">
        {exportButton}
        <button autoFocus data-dialog-back onClick={back}>返回{rows.length ? '修改' : '预览'}</button>
        {blocked && <small role="alert">{blocked}</small>}
        <button className="primary" disabled={!!blocked} onClick={e => { if (e.detail <= 1) onApply(lines,title,beat) }}>
          {recovery ? '确认恢复' : '应用合并结果'}
        </button>
      </div>
    </div>
  }
  return <div className="conflict-resolver">
    <div className="resolver-summary">
      <span role="status">自动合并 {merge.stats.fromLocal + merge.stats.fromExternal} 处　·　{rows.length} 处冲突</span>
      {rows.length > 1 && <div className="resolver-bulk">
        {[-1,1].map(step => <button key={step} disabled={visible[visible.indexOf(at)+step] === undefined} onClick={() =>
          set({...draft,selection:undefined,at:visible[visible.indexOf(at)+step]})}>{step < 0 ? '上一处':'下一处'}</button>)}
        <button aria-pressed={pendingOnly} onClick={() => set({...draft,pendingOnly:!pendingOnly,at:firstPending < 0 ? at : firstPending})}>只看待处理 ({remaining})</button>
      </div>}
      {rows.length > 1 && <div className="resolver-bulk bulk-choices">
        <button disabled={!visible.length} onClick={() => bulk('local')}>全部保留{left}</button>
        <button disabled={!visible.length} onClick={() => bulk('external')}>全部采用{right}</button>
        {undo && <button onClick={() => set({...draft,choices:{...choices,...undo},undo:undefined})}>撤销批量</button>}
      </div>}
    </div>
    <div className="conflict-list" ref={list}>
      {!visible.length && <p>所有分歧都已处理，可以核对结果。</p>}
      {visible.map(i => {
        const r = rows[i]
        const c = choices[r.id]
        const h = 'h' in r ? r.h : undefined
        return <section className="conflict-card" data-row={i} key={r.id}>
          <header><strong>{r.label}{h && h.baseIndex !== null && (h.reason === 'delete-vs-edit' ? ' · 删改冲突' : ' · 双方改写')}</strong>
            <small>{complete(r.id) ? '已选' : '待处理'}</small></header>
          {h?.baseText && <div className="conflict-base"><small>改前</small><p>{h.baseText}</p></div>}
          <div className="conflict-sides">
            {(['local','external'] as const).map(kind => {
              const a = kind === 'local'
              const text = a ? r.a : r.b
              const tokens = a ? h?.localTokens : h?.externalTokens
              return <div key={kind} className={'conflict-side'+(c?.kind === kind || c?.kind === 'both' ? ' picked':'')}>
                <small>{a ? left:right}</small>
                <p>{text ? tokens?.filter(t=>t.kind!=='delete').map((t,j)=>t.kind==='insert'?<ins key={j}>{t.text}</ins>:t.text) ?? text : h ? '（已删除）':'（空）'}</p>
              </div>
            })}
          </div>
          <div className="choice-group">
            <button aria-pressed={c?.kind==='local'} onClick={() => choose(r.id,{kind:'local'})}>{h && !r.a ? '删除此段' : '保留' + left}</button>
            <button aria-pressed={c?.kind==='external'} onClick={() => choose(r.id,{kind:'external'})}>{h && !r.b ? '删除此段' : '采用' + right}</button>
            {h && r.a && r.b && <button aria-pressed={c?.kind==='both'} onClick={() => choose(r.id,{kind:'both'})}>保留两段</button>}
            {h && <button aria-pressed={c?.kind==='manual'} onClick={() => choose(r.id,{kind:'manual',text:manual[r.id] ?? (r.a || r.b)})}>手动合并</button>}
          </div>
          {c?.kind==='manual' && <>
            <textarea className="conflict-manual" aria-invalid={!c.text.trim()} rows={3} aria-label={'第 '+(i+1)+' 处手动合并内容'} value={c.text}
              onSelect={e => {
                const {selectionStart:start,selectionEnd:end} = e.currentTarget
                set(prev=>({...prev,at:i,selection:[start,end]}))
              }}
              onChange={e=>choose(r.id,{kind:'manual',text:e.target.value})}/>
            {!c.text.trim() && <small role="alert">请填写合并内容，或选择一侧稿件。</small>}
          </>}
        </section>
      })}
    </div>
    <div className="actions">
      {exportButton}
      <button data-dialog-back onClick={onClose}>{recovery ? '返回预览':'稍后处理'}</button>
      <button className="primary" disabled={!!remaining} onClick={() => setCheck(true)}>核对结果</button>
    </div>
  </div>
}

export function RecoveryPreview({
  draft,
  currentChapter,
  bridge,
  onRestore,
  onDiscard,
  onClose,
}: {
  draft: RecoveryDraft
  currentChapter: Chapter
  bridge: HostBridge
  onRestore(paragraphs: string[], title?: string, beat?: string): void
  onDiscard(): void
  onClose(): void
}) {
  const diff = useMemo(
    () =>
      computeProseDiff(currentChapter.id, currentChapter.paragraphs, draft.paragraphs, {
        baseLabel: '磁盘当前稿',
        targetLabel: '异常退出前草稿',
      }),
    [currentChapter.id, currentChapter.paragraphs, draft.paragraphs],
  )
  const diskText = useMemo(() => markdown(currentChapter), [currentChapter])
  const diskChangedSinceBase = draft.baseText !== diskText
  const changedBlocks = diff.blocks.filter((b) => b.kind !== 'equal')
  const savedTime = useMemo(() => {
    try {
      const d = new Date(draft.savedAt)
      return d.toLocaleString('zh-CN', { month:'long', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false })
    } catch {
      return draft.savedAt
    }
  }, [draft.savedAt])

  const [stage,setStage] = useState<'preview'|'discard'|'copy'>('preview')
  const [resolving, setResolving] = useState(false)
  const plan = useMemo(
    () => planRecovery(draft, currentChapter, draft.fallbackTitle),
    [draft, currentChapter],
  )
  const { needsChoice } = plan
  const conflict: ConflictState = {
    ...plan,
    external: { chapter: currentChapter, entries: bridge.entries, version: 0, example: bridge.example },
  }
  if (stage === 'copy') return <ExportCopy bridge={bridge} name={currentChapter.id+'-恢复草稿.md'} text={draft.draftText} back={() => setStage('preview')}/>
  if (stage === 'discard') return <>
    <p>确定丢弃 {savedTime} 的恢复草稿？磁盘原稿保持不变，丢弃后无法撤销。</p>
    <div className="actions">
      <button data-dialog-back autoFocus onClick={() => setStage('preview')}>返回预览</button>
      <button onClick={e => { if (e.detail <= 1) onDiscard() }}>确认丢弃</button>
    </div>
  </>
  if (resolving) return <ConflictResolver key={diskText} source="recovery" copyText={draft.draftText}
    conflict={conflict} chapter={currentChapter} bridge={bridge}
    onApply={onRestore} onClose={() => setResolving(false)} />
  return (
    <div className="recovery-preview">
      <div className="resolver-summary">
        <span>{savedTime}</span>
        <span>{changedBlocks.length + Number(currentChapter.title !== plan.local.title) + Number(currentChapter.beat !== plan.local.beat)} 处变化　+{diff.stats.addedChars} 字　−{diff.stats.removedChars} 字</span>
      </div>
      {diskChangedSinceBase && <p className="review-warn">退出后当前稿也有修改，互不重叠的改动将自动合并。</p>}
      <div className="recovery-diff-list">
        {(['title','beat'] as const).map(field => currentChapter[field] !== plan.local[field] &&
          <section className="conflict-card" key={field}>
            <strong>{field === 'title' ? '章节标题':'章节提要'}</strong>
            <div className="conflict-sides">
              <div className="conflict-side"><small>当前稿</small><p>{currentChapter[field] || '（空）'}</p></div>
              <div className="conflict-side"><small>恢复稿</small><p>{plan.local[field] || '（空）'}</p></div>
            </div>
          </section>)}
        {changedBlocks.map((block, idx) => {
          const tokens = diffWordTokens(block.baseText, block.targetText)
          return <section key={idx} className="conflict-card">
            <strong>{block.kind === 'insert' ? `第 ${(block.targetIndex ?? 0)+1} 段 · 新增`
              : block.kind === 'delete' ? `原第 ${(block.baseIndex ?? 0)+1} 段 · 删去`
              : `第 ${(block.targetIndex ?? block.baseIndex ?? 0)+1} 段 · 改写`}</strong>
            <div className="conflict-sides">
              <div className="conflict-side"><small>当前稿</small>
                <p>{block.baseText ? tokens.map((t,i) => t.kind === 'insert' ? null : t.kind === 'delete' ? <del key={i}>{t.text}</del> : t.text) : '无此段'}</p>
              </div>
              <div className="conflict-side"><small>恢复稿</small>
                <p>{block.targetText ? tokens.map((t,i) => t.kind === 'delete' ? null : t.kind === 'insert' ? <ins key={i}>{t.text}</ins> : t.text) : '已删除此段'}</p>
              </div>
            </div>
          </section>
        })}
      </div>
      <div className="actions">
        <button
          type="button"
          className="push" onClick={() => setStage('copy')}
        >
          导出恢复稿
        </button>
        <button type="button" className="discard" onClick={() => setStage('discard')}>
          丢弃…
        </button>
        <button type="button" onClick={onClose}>
          稍后
        </button>
        <button type="button" className="primary" onClick={() => setResolving(true)}>
          {needsChoice ? '逐处处理冲突' : '核对恢复内容'}
        </button>
      </div>
    </div>
  )
}

function ReferenceSample({ query, index }: { query: HostBridge['queryReferences']; index: number }) {
  const [report, setReport] = useState<EntryReferenceReport>()
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!query) return
    let active = true
    query(index).then(result => { if (active) setReport(result) },
      () => { if (active) setError(true) })
    return () => { active = false }
  }, [query, index])
  if (!query) return null
  if (error) return <p>暂时无法读取引用。</p>
  if (!report) return <p>正在查找引用…</p>
  const hits = report.groups.flatMap(group => group.chapters.flatMap(ch => ch.hits))
  return <div className="reference-sample">
    <small>全书 {report.totalHits} 处引用</small>
    {hits.slice(0, 3).map((hit,i) => <p key={i}>{hit.chapterTitle} · 第 {hit.line + 1} 段　{hit.excerpt}</p>)}
  </div>
}

export function AmbiguousEntityPicker({
  queryReferences,
  matchedText,
  candidates,
  intent,
  onPick,
  onClose,
}: {
  queryReferences?: HostBridge['queryReferences']
  matchedText: string
  candidates: number[]
  intent: 'definition' | 'peek' | 'references'
  onPick(index: number): void
  onClose(): void
}) {
  const entries = useEntries()
  const [selected, setSelected] = useDialogDraft(JSON.stringify(['lookup',matchedText,candidates,intent]),0)
  const [detail,show] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const items = useMemo(
    () =>
      candidates
        .map((index) => ({ index, entry: entries[index] }))
        .filter((x): x is { index: number; entry: NonNullable<typeof x.entry> } => Boolean(x.entry)),
    [candidates, entries],
  )
  const clamped = Math.max(0, Math.min(selected, Math.max(0, items.length - 1)))
  const actionLabel =
    intent === 'definition' ? '跳转到设定卡' : intent === 'references' ? '反查全书引用' : '在考据台预览'

  const target = items[clamped]
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
  },[clamped,detail])
  if (detail && target) return <>
    <h3>{target.entry.name} · {target.entry.kind}</h3>
    <p>{target.entry.summary}</p>
    {intent === 'references' && <ReferenceSample query={queryReferences} index={target.index}/>}
    <p className="hint">{target.entry.aliases?.join('、')} {target.entry.sourcePath}</p>
    <div className="actions">
      <button autoFocus data-dialog-back onClick={() => show(false)}>返回候选</button>
      <button className="primary" onClick={() => onPick(target.index)}>{actionLabel}</button>
    </div>
  </>
  return (
    <div
      className="entity-quick-pick ambiguous-picker"
      tabIndex={-1}
      data-initial ref={(el) => { if (el && !el.contains(document.activeElement)) el.focus() }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'ArrowDown' && items.length) {
          e.preventDefault()
          setSelected((clamped + 1) % items.length)
        } else if (e.key === 'ArrowUp' && items.length) {
          e.preventDefault()
          setSelected((clamped - 1 + items.length) % items.length)
        } else if (e.key === 'Enter' && items[clamped]) {
          e.preventDefault()
          show(true)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          onClose()
        }
      }}
    >
      <div ref={list} className="quick-pick-list" role="listbox" aria-label="同名词条候选列表">
        {items.map((item, idx) => (
          <button
            type="button"
            key={item.entry.sourcePath ?? item.entry.id ?? `${item.entry.name}-${item.index}`}
            role="option"
            aria-selected={idx === clamped}
            className={'quick-pick-item' + (idx === clamped ? ' active' : '')}
            onMouseMove={() => setSelected(idx)}
            onClick={() => { setSelected(idx); show(true) }}
          >
            <span>
              <strong>{item.entry.name}</strong>
              {item.entry.id && <span>　{item.entry.id}</span>}
              <small className="ambiguous-summary">{item.entry.summary || item.entry.sourcePath}</small>
            </span>
            <small title={item.entry.sourcePath}>{item.entry.kind}</small>
          </button>
        ))}
      </div>
    </div>
  )
}

export function EntityQuickPick({
  queryReferences,
  references,
  chapter,
  activeLine,
  onPick,
  onClose,
}: {
  queryReferences?: HostBridge['queryReferences']
  references?: boolean
  chapter: Chapter
  activeLine: number
  onPick(index: number, tab?: TrayTab): void
  onClose(): void
}) {
  const entries = useEntries()
  const [query, setQuery] = useDialogDraft('search-query','')
  const [selected, setSelected] = useDialogDraft('search',0)
  const [detail,show] = useState(false)
  const list = useRef<HTMLDivElement>(null)

  const ranked = useMemo(() => {
    const matcher = createEntryMatcher(entries)
    const inPara = new Set<number>()
    const inChapter = new Set<number>()
    const activePara = chapter.paragraphs[activeLine] ?? ''
    for (const h of matcher.scanLine(activePara, chapter.refLinks)) {
      if (h.index >= 0) inPara.add(h.index)
    }
    for (const p of chapter.paragraphs) {
      for (const h of matcher.scanLine(p, chapter.refLinks)) {
        if (h.index >= 0) inChapter.add(h.index)
      }
    }

    const q = query.trim().toLowerCase()
    return entries
      .map((entry, index) => ({
        entry,
        index,
        scope: inPara.has(index) ? '当前段' : inChapter.has(index) ? '本章' : '全书',
        rank: inPara.has(index) ? 0 : inChapter.has(index) ? 1 : 2,
      }))
      .filter(({ entry }) => {
        if (!q) return true
        return [entry.name, entry.id, entry.originalTerm, entry.kind, ...(entry.aliases ?? [])]
          .filter((s): s is string => Boolean(s))
          .some((s) => s.toLowerCase().includes(q))
      })
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
  }, [entries, chapter, activeLine, query])

  const clamped = Math.max(0, Math.min(selected, Math.max(0, ranked.length - 1)))

  const target = ranked[clamped]
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
  },[clamped,detail])
  if (detail && target) return <>
    <h3>{target.entry.name} · {target.entry.kind}</h3>
    <p>{target.entry.summary}</p>
    {references && <ReferenceSample query={queryReferences} index={target.index}/>}
    <p className="hint">{target.entry.aliases?.join('、')} {target.entry.sourcePath}</p>
    <div className="actions">
      <button autoFocus data-dialog-back onClick={() => show(false)}>返回候选</button>
      <button className="primary" onClick={() => onPick(target.index, target.entry.dataBindings?.length ? 'data' : 'versions')}>{references ? '查看全部引用' : '在考据台打开'}</button>
    </div>
  </>
  return (
    <div
      className="entity-quick-pick"
      onKeyDown={(e) => {
        if (e.target instanceof Element && e.target.closest('.actions')) return
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'ArrowDown' && ranked.length) {
          e.preventDefault()
          setSelected((clamped + 1) % ranked.length)
        } else if (e.key === 'ArrowUp' && ranked.length) {
          e.preventDefault()
          setSelected((clamped - 1 + ranked.length) % ranked.length)
        } else if (e.key === 'Enter' && ranked[clamped]) {
          e.preventDefault()
          show(true)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          onClose()
        }
      }}
    >
      <input
        aria-label="搜索词条或设定"
        placeholder="输入词条名称或别名"
        value={query}
        autoFocus
        onChange={(e) => {
          setQuery(e.target.value)
          setSelected(0)
        }}
      />
      <div ref={list} className="quick-pick-list" role="listbox" aria-label="词条候选列表">
        {ranked.length === 0 ? (
          <p className="hint">未找到匹配的词条</p>
        ) : (
          ranked.map((item, idx) => (
            <button
              type="button"
              key={item.entry.id ?? `${item.entry.name}-${item.index}`}
              role="option"
              aria-selected={idx === clamped}
              className={'quick-pick-item' + (idx === clamped ? ' active' : '')}
              onMouseMove={() => setSelected(idx)}
              onClick={() => { setSelected(idx); show(true) }}
            >
              <span>
                <strong>{item.entry.name}</strong> <span>{item.entry.kind}</span>
                {item.entry.originalTerm && <em>{item.entry.originalTerm}</em>}
              </span>
              <small>
                {idx === 0 || ranked[idx-1].scope !== item.scope ? item.scope : ''}
              </small>
            </button>
          ))
        )}
      </div>
      <div className="actions">
        <small>{ranked.length} 个词条</small>
        <button className="primary" disabled={!target} onClick={() => show(true)}>{references ? '查看引用' : '查看词条'}</button>
        <button onClick={onClose}>取消</button>
      </div>
    </div>
  )
}

export function ResearchRail({
  diagnostics,
  activeLine,
  onJump,
  onSync,
  onOpenTray,
  onOpenFile,
}: {
  diagnostics: Diagnostic[]
  activeLine: number
  onJump(line: number): void
  onSync(d: Diagnostic): void
  onOpenTray(entryIndex: number, tab: TrayTab): void
  onOpenFile?(filePath: string): void
}) {
  if (diagnostics.length === 0) return null
  const labelOf = (kind: Diagnostic['kind']) => {
    switch (kind) {
      case 'drift':
        return '数据校验'
      case 'conflict':
        return '待核矛盾'
      case 'timeline':
        return '时间线/知情'
      case 'broken-ref':
        return '引文断链'
      case 'note':
        return '作者批注'
      case 'banned':
        return '禁用词'
      case 'cliche':
        return '套话提示'
      default:
        return '复词提示'
    }
  }
  return (
    <div className="research-rail" role="region" aria-label="考据校勘摘要">
      <header className="research-rail-head">
        <strong>考据校勘</strong>
        <small>{diagnostics.length} 项</small>
      </header>
      <div className="research-rail-list">
        {diagnostics.slice(0, 12).map((d) => (
          <div
            key={d.id}
            className={
              'research-item sev-' + d.severity + (d.line === activeLine ? ' is-current-line' : '')
            }
          >
            <button type="button" className="research-item-head" onClick={() => onJump(d.line)}>
              {labelOf(d.kind) !== d.title && <small className="research-tag">{labelOf(d.kind)}</small>}
              <b>{d.title}</b>
              <span className="research-para">¶{String(d.line + 1).padStart(2, '0')}</span>
            </button>
            <p>{d.message}</p>
            <div className="actions">
              {d.replacement && (
                <button type="button" onClick={() => onSync(d)}>
                  {d.replacement.length <= 10 ? `同步 ${d.replacement}` : '采用建议'}
                </button>
              )}
              {d.entryIndex !== undefined && (
                <button
                  type="button"
                  onClick={() => onOpenTray(d.entryIndex!, d.kind === 'drift' ? 'data' : 'versions')}
                >
                  考据
                  <ArrowUpRight />
                </button>
              )}
              {d.sourceFile && onOpenFile && (
                <button type="button" onClick={() => onOpenFile(d.sourceFile!)}>
                  数据
                  <ArrowUpRight />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function RegisterForeshadowingForm({
  excerpt,
  chapterId,
  chapters,
  onSubmit,
  onCancel,
}: {
  excerpt: string
  chapterId: string
  chapters: Array<{ id: string; title: string; order?: number }>
  onSubmit(payload: {
    title: string
    keyword: string
    description: string
    plantedChapter: string
    expectedResolveChapter: string
  }): boolean
  onCancel(): void
}) {
  const clean = excerpt.replace(/\s+/g, ' ').trim()
  const [draft, set, clear] = useDialogDraft('seed:' + clean, {
    title: clean.slice(0, 60), keyword: '', description: '',
    plantedChapter: chapterId, expectedResolveChapter: '', expanded: false,
  })
  const options = chapters.map((c,i) => <option key={c.id} value={c.id}>{chapterNo(c.order || i+1)} {c.title}</option>)
  return (
    <form className="seed-form" onSubmit={e => {
      e.preventDefault()
      if (draft.title.trim() && onSubmit({
        title: draft.title.trim(), keyword: draft.keyword.trim(), description: draft.description.trim(),
        plantedChapter: draft.plantedChapter, expectedResolveChapter: draft.expectedResolveChapter,
      })) clear()
    }}>
      <div className="sheet-fields">
      <label>伏笔名称<input data-select aria-label="伏笔名称" aria-invalid={!draft.title.trim()} autoFocus maxLength={60} value={draft.title}
        onChange={e => set({...draft,title:e.target.value})}/>
        {!draft.title.trim() && <small role="alert">请输入伏笔名称。</small>}</label>
      <div className="two-fields">
      <label>埋设章节<select aria-label="埋设章节" value={draft.plantedChapter}
        onChange={e => set({...draft, plantedChapter:e.target.value})}>
        {!chapters.some(c => c.id === chapterId) && <option>{chapterId}</option>}{options}
      </select></label>
      <label>预计回收章节<select aria-label="预计回收章节" value={draft.expectedResolveChapter}
        onChange={e => set({...draft, expectedResolveChapter:e.target.value})}>
        <option value="">暂不指定</option>{options}
      </select></label>
      </div>
      <details open={draft.expanded} onToggle={e => {
        const expanded = e.currentTarget.open
        if (expanded !== draft.expanded) set(prev => ({...prev,expanded}))
      }}>
        <summary>触发词与说明</summary>
        <div className="sheet-fields">
        <label>触发词<input aria-label="触发词" placeholder="正文中需要标记的词语" maxLength={32} value={draft.keyword}
          onChange={e => set({...draft,keyword:e.target.value})}/></label>
        <label>线索说明<textarea aria-label="线索说明" rows={3} value={draft.description}
          onChange={e => set({...draft,description:e.target.value})}/></label>
        </div>
      </details>
      </div>
      <div className="actions">
        <button type="submit" className="primary" disabled={!draft.title.trim()}>登记伏笔</button>
        <button type="button" onClick={onCancel}>取消</button>
      </div>
    </form>
  )
}
