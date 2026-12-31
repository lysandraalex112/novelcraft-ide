import type { Editor } from '@tiptap/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { selectedTokenBounds } from './editor'
import { findEntry, useEntries } from './entries'
import { BookOpen, Flag, PenLine, Sparkle } from './symbols'

type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>
type SelectionAnchor = { start: Bounds; end: Bounds; bounds: Bounds; entity: number }
export function SelectionActions({
  editor,
  task,
  readBook,
  traceEvidence,
  lookup,
  addNote,
  registerThread,
}: {
  editor: Editor
  task(): void
  readBook?(): void
  traceEvidence?(): void
  lookup(index: number): void
  addNote?(): void
  registerThread?(): void
}) {
  const lore = useEntries()
  const [anchor, set] = useState<SelectionAnchor>()
  const menu = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = menu.current
    if (!anchor || !el) return
    const { start, end, bounds } = anchor
    const pad = 8
    el.style.maxWidth = `${Math.max(0, bounds.right - bounds.left - 2 * pad)}px`
    const { width, height } = el.getBoundingClientRect()
    const minTop = bounds.top + pad
    const maxTop = Math.max(minTop, bounds.bottom - height - pad)
    const above = Math.min(start.top, end.top) - height - pad
    const below = Math.max(start.bottom, end.bottom) + pad
    const aboveFits = above >= minTop
    const top = aboveFits ? Math.min(maxTop, above) : below <= maxTop ? Math.max(minTop, below) : minTop
    const x = Math.abs(start.top - end.top) < 10
      ? (start.left + end.right) / 2
      : aboveFits ? start.left + width / 2 : end.right - width / 2
    const left = Math.max(bounds.left + width / 2 + pad, Math.min(bounds.right - width / 2 - pad, x))
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }, [anchor])
  useEffect(() => {
    const view = editor.view
    const scroller = view.dom.closest('.scroller')
    let dragging = false
    const hide = () => set(undefined)
    function measure() {
      if (dragging || view.isDestroyed || view.composing || !view.hasFocus()) return hide()
      const { selection, doc } = view.state
      if (selection.empty) return hide()
      const { from, to } = selection
      const text = doc.textBetween(from, to, '\n')
      const entity = findEntry(text, lore)
      let start: Bounds
      let end: Bounds
      try {
        const widget = selectedTokenBounds(view)
        start = widget ?? view.coordsAtPos(from)
        end = widget ?? view.coordsAtPos(to, -1)
      } catch {
        return hide()
      }
      const bounds = scroller?.getBoundingClientRect() ?? {
        left: 0,
        right: window.innerWidth,
        top: 0,
        bottom: window.innerHeight,
      }
      if (Math.max(start.bottom, end.bottom) < bounds.top + 4 ||
          Math.min(start.top, end.top) > bounds.bottom - 4) return hide()
      set({ entity, start, end, bounds })
    }
    let frame = 0
    const refresh = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      dragging = true
      hide()
    }
    const onPointerUp = () => {
      if (!dragging) return
      dragging = false
      refresh()
    }
    refresh()
    editor.on('focus', refresh)
    editor.on('selectionUpdate', refresh)
    editor.on('blur', hide)
    view.dom.addEventListener('pointerdown', onPointerDown)
    view.dom.addEventListener('compositionstart', hide)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    scroller?.addEventListener('scroll', hide)
    const resize = new ResizeObserver(() => {
      if (menu.current) refresh()
    })
    if (scroller) resize.observe(scroller)
    resize.observe(view.dom)
    return () => {
      cancelAnimationFrame(frame)
      editor.off('focus', refresh)
      editor.off('selectionUpdate', refresh)
      editor.off('blur', hide)
      view.dom.removeEventListener('pointerdown', onPointerDown)
      view.dom.removeEventListener('compositionstart', hide)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      scroller?.removeEventListener('scroll', hide)
      resize.disconnect()
    }
  }, [editor, lore])
  if (!anchor) return null
  return (
    <div
      className="selection-actions"
      ref={menu}
      onMouseDown={(e) => e.preventDefault()}
    >
      {readBook && <button onClick={readBook}>查本书</button>}
      {traceEvidence && <button onClick={traceEvidence}>查依据</button>}
      {anchor.entity >= 0 && (
        <button onClick={() => lookup(anchor.entity)}>
          <BookOpen />
          考据对照
        </button>
      )}
      {addNote && (
        <button title="插入页边批注 (Ctrl+Alt+M)" onClick={addNote}>
          <PenLine />
          批注
        </button>
      )}
      {registerThread && (
        <button title="登记选中句为新伏笔" onClick={registerThread}>
          <Flag />
          登记伏笔
        </button>
      )}
      <button onClick={task}>
        <Sparkle />
        助手协作
      </button>
    </div>
  )
}
