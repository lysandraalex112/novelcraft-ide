import { useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import SearchWorker from './find.worker?worker&inline'
import { currentHitIndex, findProse, type FindPosition, type SearchRequest, type SearchResult } from './find'
import { posForLineOffset } from './editor'
import { applyReplacements } from './revisions'
import { ArrowUp, ChevronDown, X } from './symbols'

export type FindCommand = { replace: boolean; selection?: string }

export function ChapterFind({ editor, lines, command, commit, close, notify }: {
  editor: Editor
  lines: string[]
  command: FindCommand
  commit(lines?: string[]): boolean
  close(): void
  notify(message: string): void
}) {
  const input = useRef<HTMLInputElement>(null)
  const replaceInput = useRef<HTMLInputElement>(null)
  const prevQueryRef = useRef(command.selection ?? '')
  const [query, setQuery] = useState(command.selection ?? '')
  const [to, setTo] = useState('')
  const [expanded, setExpanded] = useState(command.replace)
  const [options, setOptions] = useState({ exact: false, whole: false, regex: false })
  const [position, setPosition] = useState<FindPosition>(0)
  const request = useMemo(() => ({ lines, query, ...options }), [lines, query, options])
  const totalChars = useMemo(() => lines.reduce((sum, l) => sum + l.length + 1, 0), [lines])
  const useSyncSearch = Boolean(query) && !options.regex && totalChars <= 80_000
  const syncResult = useMemo<SearchResult | undefined>(
    () => (useSyncSearch ? findProse(request) : undefined),
    [useSyncSearch, request],
  )
  const [result, setResult] = useState<SearchResult & { request: SearchRequest }>()
  const ready = useSyncSearch ? syncResult : result?.request === request ? result : undefined
  const hits = ready?.hits ?? []
  const current = currentHitIndex(hits, position)
  const hit = hits[current]
  useEffect(() => {
    setExpanded(command.replace)
    if (command.selection) setQuery(command.selection)
    if (command.replace && command.selection) replaceInput.current?.focus({ preventScroll: true })
    else input.current?.select()
  }, [command])
  useEffect(() => setPosition(0), [options, query, command])
  useEffect(() => {
    if (!query || useSyncSearch) return
    const sameQuery = prevQueryRef.current === query
    prevQueryRef.current = query
    let worker: Worker | undefined
    let timeout: number
    const finish = (data: SearchResult) => {
      clearTimeout(timeout)
      worker?.terminate()
      setResult({ request, ...data })
    }
    const delay = window.setTimeout(() => {
      try {
        worker = new SearchWorker()
        worker.onmessage = (e: MessageEvent<SearchResult>) => finish(e.data)
        worker.onerror = () => finish({ hits: [], error: '查找服务不可用' })
        timeout = window.setTimeout(() => finish({ hits: [], error: '查找超时，请简化条件' }), 1500)
        worker.postMessage(request)
      } catch {
        finish({ hits: [], error: '查找服务不可用' })
      }
    }, sameQuery ? 0 : 80)
    return () => { clearTimeout(delay); clearTimeout(timeout); worker?.terminate() }
  }, [request, query, useSyncSearch])

  useEffect(() => {
    if (!hit || editor.isDestroyed || editor.view.composing) return
    const pos = posForLineOffset(editor.state.doc, hit.line, hit.start)
    const a = editor.view.domAtPos(pos, 1)
    const b = editor.view.domAtPos(pos + hit.from.length, -1)
    const range = new Range()
    range.setStart(a.node, a.offset)
    range.setEnd(b.node, b.offset)
    const scroller = editor.view.dom.closest('.scroller')
    if (scroller && !editor.isFocused) {
      const box = scroller.getBoundingClientRect()
      const rect = range.getBoundingClientRect()
      if (rect.top < (scroller.closest(".workspace")?.querySelector(".chapter-find")?.getBoundingClientRect().bottom ?? box.top) || rect.bottom > box.bottom)
        scroller.scrollTop += rect.top - box.top - box.height / 2
    }
    if (!('highlights' in CSS)) return
    CSS.highlights.set('chapter-match', new Highlight(range))
    return () => { CSS.highlights.delete('chapter-match') }
  }, [hit, editor])

  function replace(all: boolean) {
    if (!hit || editor.view.composing) return
    const edits = (all ? hits : [hit]).filter(h => h.from !== to).map(h => ({ ...h, to }))
    if (!edits.length) return notify('替换前后相同')
    if (edits.length * to.length > 2_000_000) return notify('替换内容过长，请缩小范围')
    if (commit(applyReplacements(lines, edits))) {
      setPosition(all ? 0 : { line: hit.line, start: hit.start + to.length })
      if (expanded) replaceInput.current?.focus({ preventScroll: true })
      else input.current?.focus({ preventScroll: true })
      notify('已替换 ' + edits.length + ' 处，可撤销')
    }
  }
  function move(step: number) {
    if (!hits.length) return
    const from = current < 0 && step < 0 ? 0 : current
    setPosition((from + step + hits.length) % hits.length)
  }
  return <section className="chapter-find" role="search" aria-label="章内查找" onKeyDown={e => {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || editor.view.composing) return
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault()
      if (e.target === input.current) move(e.shiftKey ? -1 : 1)
      else replace(false)
    }
  }}>
    <div>
      <input ref={input} aria-label="查找正文" placeholder="查找正文" value={query} maxLength={512}
        onChange={e => setQuery(e.target.value)} />
      <output>{!query ? '' : !ready ? '…' : !hits.length ? '0 / 0' : current < 0 ? '已到末尾' : (current+1) + ' / ' + hits.length}</output>
      <button title="上一处 (Shift+Enter)" disabled={!hits.length} onClick={() => move(-1)}><ArrowUp /></button>
      <button title="下一处 (Enter)" disabled={!hits.length} onClick={() => move(1)}><ChevronDown /></button>
      <button title="关闭查找 (Esc)" onClick={close}><X /></button>
    </div>
    <div>
      {([['exact','区分大小写'], ['whole','全词'], ['regex','正则']] as const).map(([k,label]) =>
        <button key={k} aria-pressed={options[k]} onClick={() => setOptions({ ...options, [k]: !options[k] })}>{label}</button>)}
      <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '收起替换' : '展开替换'}</button>
    </div>
    {expanded && <div>
      <input ref={replaceInput} aria-label="替换为" maxLength={4096} placeholder="替换为（留空删除）" value={to} onChange={e => setTo(e.target.value)} />
      <button disabled={!hit} onClick={() => replace(false)}>替换</button>
      <button disabled={!hit} onClick={() => replace(true)}>全部替换</button>
    </div>}
    <small role="status">{ready?.error ?? '跳过公式、显式引用、代码和批注。替换文本按原样写入。'}</small>
  </section>
}
