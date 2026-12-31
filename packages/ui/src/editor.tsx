import { Extension, Node } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import Paragraph from '@tiptap/extension-paragraph'
import Text from '@tiptap/extension-text'
import { closeHistory } from '@tiptap/pm/history'
import { UndoRedo } from '@tiptap/extensions'
import { Fragment, Slice, type Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { useEditor, type Editor } from '@tiptap/react'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { displayEquationRange, extractAuthorNotes, renderLatexToMathML, type MarkPreset } from '../../core/src/browser'
import type { Chapter } from './book'
import { editedFormula } from './formulaSource'

export type RangeAnchor = { pos: number; end: number }

export type ReferencesMeta =
  | { kind: 'set'; decorations: Decoration[] }
  | { kind: 'patch'; ranges: Array<{ from: number; to: number }>; add: Decoration[] }

export type MarginMeta = {
  mark: Decoration | null
  gutterDecos?: Decoration[]
}

const marginKey = new PluginKey<DecorationSet>('margin-annotation')
export const references = new PluginKey<DecorationSet>('inline-references')
export const formatKey = new PluginKey<{
  focused: boolean
  activeLine: number | null
  collapsedCaret: number | null
  innerEditRange: { from: number; to: number } | null
  innerEditLine: number | null
  markMode: MarkPreset
  decos: DecorationSet
  lastScannedParagraphs: number
}>('block-format-render')

export type TokenWidgetKind = 'math' | 'cite' | 'note'

export type TokenEditRequest = {
  kind: TokenWidgetKind
  from: number
  to: number
  raw: string
  display?: boolean
  entryIndex?: number
  variantId?: string
  locator?: string
  bounds(): DOMRect
}

type TokenWidgetMeta = {
  kind: TokenWidgetKind
  getPos: () => number | undefined
  length: number
  cursorOffset: number
  display?: boolean
  entryIndex?: number
  variantId?: string
  locator?: string
}

const tokenWidgets = new WeakMap<HTMLElement, TokenWidgetMeta>()

export function registerTokenWidget(
  el: HTMLElement,
  meta: {
    kind: TokenWidgetKind
    getPos: () => number | undefined
    length: number
    cursorOffset?: number
    display?: boolean
    entryIndex?: number
    variantId?: string
    locator?: string
  },
) {
  el.dataset.tokenWidget = meta.kind
  tokenWidgets.set(el, {
    kind: meta.kind,
    getPos: meta.getPos,
    length: meta.length,
    cursorOffset: meta.cursorOffset ?? 1,
    display: meta.display,
    entryIndex: meta.entryIndex,
    variantId: meta.variantId,
    locator: meta.locator,
  })
}

export function markActiveEditToken(
  view: EditorView | null | undefined,
  range: { from: number; to: number } | null,
) {
  if (!view || view.isDestroyed) return
  const nodes = view.dom.querySelectorAll<HTMLElement>('[data-token-widget]')
  for (const el of nodes) {
    let active = false
    if (range) {
      const meta = tokenWidgets.get(el)
      const endPos = meta?.getPos()
      if (meta && typeof endPos === 'number') {
        const startPos = endPos - meta.length
        active = startPos === range.from && endPos === range.to
      }
    }
    el.classList.toggle('is-editing-target', active)
  }
}

// Hidden markup occupies a different rectangle from its rendered widget.
export function selectedTokenBounds(view: EditorView) {
  const { $from, $to, from, to } = view.state.selection
  if (!$from.depth || !$from.sameParent($to)) return
  const block = view.nodeDOM($from.before(1))
  if (!(block instanceof HTMLElement)) return
  for (const el of block.querySelectorAll<HTMLElement>('[data-token-widget]')) {
    const meta = tokenWidgets.get(el)
    const end = meta?.getPos()
    if (meta && end !== undefined && from >= end - meta.length && to <= end) return el.getBoundingClientRect()
  }
}

function syncSelectedTokenWidgets(view: EditorView) {
  if (view.isDestroyed) return
  const { selection } = view.state
  const active = !selection.empty && view.hasFocus()
  const from = selection.from
  const to = selection.to
  const nodes = view.dom.querySelectorAll<HTMLElement>('[data-token-widget]')
  for (const el of nodes) {
    let selected = false
    if (active) {
      const meta = tokenWidgets.get(el)
      const endPos = meta?.getPos()
      if (meta && typeof endPos === 'number') {
        const startPos = endPos - meta.length
        selected = from < endPos && to > startPos
      }
    }
    el.classList.toggle('is-selected', selected)
  }
}

const SoftBreak = Node.create({
  name: 'softBreak',
  inline: true,
  group: 'inline',
  selectable: false,
  parseHTML() {
    return [{ tag: 'br' }]
  },
  renderHTML() {
    return ['br']
  },
  addKeyboardShortcuts() {
    return {
      'Shift-Enter': () => {
        if (this.editor.view.composing) return false
        return this.editor.commands.first(({ commands }) => [() => commands.insertContent({ type: this.name })])
      },
    }
  },
})

export function blockText(node: PmNode): string {
  return node.textBetween(0, node.content.size, '\n', (leaf) =>
    leaf.type.name === 'softBreak' ? '\n' : '',
  )
}

export function paragraphOffsetAt(doc: PmNode, lineIndex: number): { node: PmNode; offset: number } | null {
  if (lineIndex < 0 || lineIndex >= doc.childCount) return null
  let offset = 0
  for (let i = 0; i < lineIndex; i++) {
    offset += doc.child(i).nodeSize
  }
  return { node: doc.child(lineIndex), offset }
}

function affectedParagraphIndices(tr: Transaction, newDoc: PmNode): Set<number> {
  const indices = new Set<number>()
  const childCount = newDoc.childCount
  if (childCount === 0) return indices

  const collectRange = (from: number, to: number) => {
    const clampedFrom = Math.max(0, Math.min(from, newDoc.content.size))
    const clampedTo = Math.max(clampedFrom, Math.min(to, newDoc.content.size))
    const startIdx = newDoc.resolve(clampedFrom).index(0)
    const endIdx = newDoc.resolve(clampedTo).index(0)
    const lo = Math.max(0, Math.min(startIdx, childCount - 1))
    const hi = Math.max(lo, Math.min(endIdx, childCount - 1))
    for (let i = lo; i <= hi; i++) indices.add(i)
  }

  const maps = tr.mapping.maps
  for (let i = 0; i < maps.length; i++) {
    const tail = tr.mapping.slice(i + 1)
    maps[i].forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      const mappedFrom = tail.map(newStart, -1)
      const mappedTo = tail.map(newEnd, 1)
      collectRange(mappedFrom, mappedTo)
    })
  }
  return indices
}

function createMathWidget(
  tex: string,
  display: boolean,
  getPos?: () => number | undefined,
  tokenLength?: number,
): HTMLElement {
  const el = document.createElement(display ? 'div' : 'span')
  el.className = display ? 'math-display' : 'math-inline'
  el.setAttribute('contenteditable', 'false')
  el.title = '点击可视化编辑公式'
  if (getPos && tokenLength && tokenLength > 0) {
    registerTokenWidget(el, { kind: 'math', getPos, length: tokenLength, display })
  }
  el.innerHTML = renderLatexToMathML(tex, display)
  return el
}

function createNotePillWidget(
  noteText: string,
  getPos?: () => number | undefined,
  tokenLength?: number,
): HTMLElement {
  const span = document.createElement('span')
  span.className = 'note-pill'
  span.setAttribute('contenteditable', 'false')
  if (getPos && tokenLength && tokenLength > 0) {
    registerTokenWidget(span, { kind: 'note', getPos, length: tokenLength, cursorOffset: 1 })
  }
  span.title = noteText
  span.textContent = noteText.length <= 16 ? `注：${noteText}` : `注：${noteText.slice(0, 15)}…`
  return span
}

type FormatContext = {
  isActivePara: boolean
  collapsedCaret: number | null
  innerEditRange: { from: number; to: number } | null
  markMode: MarkPreset
}

function buildParagraphFormatDecorations(
  node: PmNode,
  offset: number,
  ctx: FormatContext,
): Decoration[] {
  const decos: Decoration[] = []
  const text = blockText(node)
  const trimmed = text.trim()
  const base = offset + 1
  const end = offset + 1 + node.content.size
  const nodeEnd = offset + node.nodeSize
  const { isActivePara, collapsedCaret, innerEditRange, markMode } = ctx

  const caretTouching = (s: number, e: number) =>
    collapsedCaret !== null && collapsedCaret >= s && collapsedCaret <= e
  const editingInside = (s: number, e: number) =>
    innerEditRange !== null && innerEditRange.from > s && innerEditRange.to < e

  if (isActivePara) {
    decos.push(Decoration.node(offset, nodeEnd, { class: 'is-active-para' }))
  }

  if (!trimmed) return decos

  const occupied: { start: number; end: number }[] = []
  const overlaps = (s: number, e: number) => occupied.some((r) => s < r.end && e > r.start)
  // Keep a note next to an equation independently editable, including when
  // the note itself contains formula or emphasis markup.
  function decorateNotes() {
    if (!text.includes('<!--')) return
    for (const { start: s, end: e, text: noteText, raw } of extractAuthorNotes([text])) {
      if (overlaps(s, e)) continue
      occupied.push({ start: s, end: e })
      const absS = base + s
      const absE = base + e
      if (!editingInside(absS, absE)) {
        decos.push(Decoration.inline(absS, absE, { class: 'md-syntax-hide' }))
        if (markMode === 'research' && noteText) {
          decos.push(
            Decoration.widget(
              absE,
              (_view, getPos) => createNotePillWidget(noteText, getPos, absE - absS),
              {
                side: 1,
                key: `note-${s}-${raw}`,
                ignoreSelection: true,
              },
            ),
          )
        }
      } else {
        decos.push(Decoration.inline(absS, absE, { class: 'md-token-editing' }))
      }
    }
  }

  // 1. Display Math Block: $$ ... $$ or \[ ... \] — always rendered visually; click opens WYSIWYG formula editor
  const equation = displayEquationRange(text)
  if (equation) {
    decorateNotes()
    const from = base + equation.start
    const to = base + equation.end
    decos.push(
      Decoration.node(offset, nodeEnd, {
        class: 'md-block md-math is-rendered',
      }),
    )
    decos.push(Decoration.inline(from, to, { class: 'md-raw-hidden' }))
    decos.push(
      Decoration.widget(
        to,
        (_view, getPos) => createMathWidget(equation.tex, true, getPos, to - from),
        {
          side: 1,
          key: `math-b-${equation.raw}`,
          ignoreSelection: true,
        },
      ),
    )
    return decos
  }

  // 2. Code Fence Block: ``` ... ```
  if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
    const editingCode = caretTouching(base, end) || editingInside(base, end)
    decos.push(
      Decoration.node(offset, nodeEnd, {
        class: 'md-block md-code' + (editingCode ? ' is-editing' : ''),
      }),
    )
    if (!editingCode) {
      const firstNl = text.indexOf('\n')
      const lastNl = text.lastIndexOf('\n')
      if (firstNl > 0) {
        decos.push(Decoration.inline(base, base + firstNl + 1, { class: 'md-syntax-hide' }))
      }
      if (lastNl > firstNl && /^(?:```|~~~)\s*$/.test(text.slice(lastNl + 1).trim())) {
        decos.push(Decoration.inline(base + lastNl, end, { class: 'md-syntax-hide' }))
      }
    }
    return decos
  }

  // 3. Reference Link Definition: [id]: target
  if (/^[ \t]{0,3}\[[^\]]+\]:[ \t]*\S+/.test(trimmed)) {
    decos.push(Decoration.node(offset, nodeEnd, { class: 'md-block md-refdef' }))
    return decos
  }

  // 4. Table Block
  if (/^\|.+\|/.test(trimmed)) {
    decos.push(Decoration.node(offset, nodeEnd, { class: 'md-block md-table' }))
    return decos
  }

  // 5. Scene / Section Divider: *** or ---
  if (/^(?:\*\*\*|---)\s*$/.test(trimmed)) {
    const editingDiv = caretTouching(base, end) || editingInside(base, end)
    decos.push(
      Decoration.node(offset, nodeEnd, {
        class: 'md-block md-divider' + (editingDiv ? '' : ' is-rendered'),
      }),
    )
    if (!editingDiv && node.content.size > 0) {
      decos.push(Decoration.inline(base, end, { class: 'md-raw-hidden' }))
    }
    return decos
  }

  // 6. Headings: # / ## / ### ... (only unmask `## ` when collapsed caret touches prefix)
  const headingMatch = text.match(/^(#{1,6}[ \t]+)/)
  if (headingMatch) {
    const level = Math.min(3, headingMatch[1].trim().length)
    decos.push(
      Decoration.node(offset, nodeEnd, {
        class: `md-block md-heading md-h${level}`,
      }),
    )
    if (!caretTouching(base, base + headingMatch[1].length)) {
      decos.push(Decoration.inline(base, base + headingMatch[1].length, { class: 'md-syntax-hide' }))
    }
  }

  // 7. Blockquotes: > ... (only unmask `> ` when collapsed caret touches prefix)
  const isQuote = /^>[ \t]?/.test(text)
  if (isQuote) {
    decos.push(Decoration.node(offset, nodeEnd, { class: 'md-block md-quote' }))
    const quotePrefix = /(?:^|\n)(>[ \t]?)/g
    let qm: RegExpExecArray | null
    while ((qm = quotePrefix.exec(text)) !== null) {
      const markStart = qm.index + (qm[0].startsWith('\n') ? 1 : 0)
      const absFrom = base + markStart
      const absTo = absFrom + qm[1].length
      if (!caretTouching(absFrom, absTo)) {
        decos.push(Decoration.inline(absFrom, absTo, { class: 'md-syntax-hide' }))
      }
    }
  }

  // 8. Token-level live preview: each inline token stays rendered until caret enters THAT token
  decorateNotes()
  let m: RegExpExecArray | null
  const inlineCode = /`([^`\n]+)`/g
  while ((m = inlineCode.exec(text)) !== null) {
    const s = m.index
    const e = s + m[0].length
    if (overlaps(s, e)) continue
    occupied.push({ start: s, end: e })
    const absS = base + s
    const absE = base + e
    if (!caretTouching(absS, absE)) {
      decos.push(Decoration.inline(absS, absS + 1, { class: 'md-syntax-hide' }))
      decos.push(Decoration.inline(absS + 1, absE - 1, { class: 'md-inline-code' }))
      decos.push(Decoration.inline(absE - 1, absE, { class: 'md-syntax-hide' }))
    }
  }

  const inlineMath = /(?<!\\)\\\((.+?)\\\)|(?<![\\$])\$(?!\$|\s)([^$\n]+?)(?<![\s\\])\$(?!\$)/g
  while ((m = inlineMath.exec(text)) !== null) {
    const s = m.index
    const e = s + m[0].length
    const tex = m[1] ?? m[2]
    if (overlaps(s, e)) continue
    occupied.push({ start: s, end: e })
    const absS = base + s
    const absE = base + e
    // Always stay rendered visually in prose — click opens the WYSIWYG formula editor with 0 prose reflow
    decos.push(Decoration.inline(absS, absE, { class: 'md-syntax-hide' }))
    decos.push(
      Decoration.widget(
        absE,
        (_view, getPos) => createMathWidget(tex, false, getPos, absE - absS),
        {
          side: 1,
          key: `math-i-${s}-${tex}`,
          ignoreSelection: true,
        },
      ),
    )
  }

  const boldRegex = /\*\*([^*\n]+)\*\*/g
  while ((m = boldRegex.exec(text)) !== null) {
    const s = m.index
    const e = s + m[0].length
    if (overlaps(s, e)) continue
    occupied.push({ start: s, end: e })
    const absS = base + s
    const absE = base + e
    if (!caretTouching(absS, absE)) {
      decos.push(Decoration.inline(absS, absS + 2, { class: 'md-syntax-hide' }))
      decos.push(Decoration.inline(absS + 2, absE - 2, { class: 'md-bold' }))
      decos.push(Decoration.inline(absE - 2, absE, { class: 'md-syntax-hide' }))
    }
  }

  const italicRegex = /(?<!\*)\*(?!\*)([^*\n]+?)(?<!\*)\*(?!\*)/g
  while ((m = italicRegex.exec(text)) !== null) {
    const s = m.index
    const e = s + m[0].length
    if (overlaps(s, e)) continue
    occupied.push({ start: s, end: e })
    const absS = base + s
    const absE = base + e
    if (!caretTouching(absS, absE)) {
      decos.push(Decoration.inline(absS, absS + 1, { class: 'md-syntax-hide' }))
      decos.push(Decoration.inline(absS + 1, absE - 1, { class: 'md-italic' }))
      decos.push(Decoration.inline(absE - 1, absE, { class: 'md-syntax-hide' }))
    }
  }

  return decos
}

function buildAllFormatDecorations(
  doc: PmNode,
  activeLine: number | null,
  collapsedCaret: number | null,
  innerEditRange: { from: number; to: number } | null,
  markMode: MarkPreset,
): DecorationSet {
  const decos: Decoration[] = []
  let lineIdx = 0
  doc.forEach((node, offset) => {
    decos.push(
      ...buildParagraphFormatDecorations(node, offset, {
        isActivePara: activeLine === lineIdx,
        collapsedCaret,
        innerEditRange,
        markMode,
      }),
    )
    lineIdx++
  })
  return DecorationSet.create(doc, decos)
}

function sameRange(
  a: { from: number; to: number } | null,
  b: { from: number; to: number } | null,
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.from === b.from && a.to === b.to
}

const ManuscriptDecorations = Extension.create({
  name: 'manuscriptDecorations',
  addProseMirrorPlugins() {
    let composing = false
    let dragging = false
    let downPoint: { x: number; y: number } | null = null
    let flushFrame = 0
    return [
      new Plugin({
        key: formatKey,
        state: {
          init: (_, state) => ({
            focused: false,
            activeLine: null as number | null,
            collapsedCaret: null as number | null,
            innerEditRange: null as { from: number; to: number } | null,
            innerEditLine: null as number | null,
            markMode: 'write' as MarkPreset,
            decos: buildAllFormatDecorations(state.doc, null, null, null, 'write'),
            lastScannedParagraphs: state.doc.childCount,
          }),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(formatKey) as
              | { focused?: boolean; markMode?: MarkPreset; flush?: boolean; rebuildAll?: boolean }
              | undefined
            const focused = meta?.focused ?? prev.focused
            const markMode = meta?.markMode ?? prev.markMode
            const sel = newState.selection
            const fromLine = sel.$from.index(0)
            const samePara = fromLine === sel.$to.index(0)
            const activeLine = focused && sel.empty ? fromLine : null
            const collapsedCaret = focused && sel.empty && !dragging ? sel.from : null
            const canKeepInnerOnDrag = !dragging || (prev.innerEditLine !== null && prev.innerEditLine === fromLine)
            const innerEditLine = focused && samePara && canKeepInnerOnDrag ? fromLine : null
            const innerEditRange = innerEditLine !== null ? { from: sel.from, to: sel.to } : null

            // Suspend DOM-mutating format rebuilds while IME composition is active
            if (composing && !meta?.flush && !meta?.rebuildAll) {
              return {
                focused,
                activeLine,
                collapsedCaret,
                innerEditRange,
                innerEditLine,
                markMode,
                decos: tr.docChanged ? prev.decos.map(tr.mapping, newState.doc) : prev.decos,
                lastScannedParagraphs: 0,
              }
            }

            if (
              !tr.docChanged &&
              activeLine === prev.activeLine &&
              collapsedCaret === prev.collapsedCaret &&
              innerEditLine === prev.innerEditLine &&
              sameRange(innerEditRange, prev.innerEditRange) &&
              focused === prev.focused &&
              markMode === prev.markMode &&
              !meta?.flush &&
              !meta?.rebuildAll
            ) {
              return prev
            }

            if (meta?.rebuildAll || markMode !== prev.markMode) {
              return {
                focused,
                activeLine,
                collapsedCaret,
                innerEditRange,
                innerEditLine,
                markMode,
                decos: buildAllFormatDecorations(
                  newState.doc,
                  activeLine,
                  collapsedCaret,
                  innerEditRange,
                  markMode,
                ),
                lastScannedParagraphs: newState.doc.childCount,
              }
            }

            // Incremental update: map existing decorations and rebuild only affected paragraphs
            let nextDecos = tr.docChanged ? prev.decos.map(tr.mapping, newState.doc) : prev.decos
            const dirtyLines = tr.docChanged ? affectedParagraphIndices(tr, newState.doc) : new Set<number>()
            const addLine = (idx: number | null) => {
              if (idx !== null && idx >= 0 && idx < newState.doc.childCount) dirtyLines.add(idx)
            }
            if (prev.activeLine !== activeLine) {
              addLine(prev.activeLine)
              addLine(activeLine)
            }
            if (prev.innerEditLine !== innerEditLine) {
              addLine(prev.innerEditLine)
              addLine(innerEditLine)
            } else if (
              innerEditLine !== null &&
              (prev.collapsedCaret !== collapsedCaret || !sameRange(prev.innerEditRange, innerEditRange))
            ) {
              addLine(innerEditLine)
            }
            if (meta?.flush) {
              addLine(activeLine)
              addLine(innerEditLine)
            }

            for (const lineIdx of dirtyLines) {
              const info = paragraphOffsetAt(newState.doc, lineIdx)
              if (!info) continue
              const { node, offset } = info
              const nodeEnd = offset + node.nodeSize
              const stale = nextDecos
                .find(offset, nodeEnd)
                .filter((d) => d.from >= offset && d.to <= nodeEnd)
              if (stale.length > 0) nextDecos = nextDecos.remove(stale)
              const fresh = buildParagraphFormatDecorations(node, offset, {
                isActivePara: activeLine === lineIdx,
                collapsedCaret: innerEditLine === lineIdx ? collapsedCaret : null,
                innerEditRange: innerEditLine === lineIdx ? innerEditRange : null,
                markMode,
              })
              if (fresh.length > 0) nextDecos = nextDecos.add(newState.doc, fresh)
            }

            return {
              focused,
              activeLine,
              collapsedCaret,
              innerEditRange,
              innerEditLine,
              markMode,
              decos: nextDecos,
              lastScannedParagraphs: dirtyLines.size,
            }
          },
        },
        view(editorView) {
          const onWinMouseUp = () => {
            if (!dragging) return
            dragging = false
            downPoint = null
            if (!editorView.isDestroyed && !editorView.composing) {
              requestAnimationFrame(() => {
                if (editorView.isDestroyed || editorView.composing) return
                editorView.dispatch(
                  editorView.state.tr.setMeta(formatKey, { flush: true }).setMeta('addToHistory', false),
                )
              })
            }
          }
          window.addEventListener('mouseup', onWinMouseUp)
          window.addEventListener('pointercancel', onWinMouseUp)
          syncSelectedTokenWidgets(editorView)
          return {
            update(view) {
              syncSelectedTokenWidgets(view)
            },
            destroy() {
              window.removeEventListener('mouseup', onWinMouseUp)
              window.removeEventListener('pointercancel', onWinMouseUp)
            },
          }
        },
        props: {
          decorations: (state) => formatKey.getState(state)?.decos,
          handleDOMEvents: {
            mousedown(_view, e) {
              if (e.button === 0) {
                dragging = true
                downPoint = { x: e.clientX, y: e.clientY }
              }
              return false
            },
            mouseup(view, e) {
              const wasDragging = dragging
              dragging = false
              const moved =
                downPoint !== null
                  ? Math.hypot(e.clientX - downPoint.x, e.clientY - downPoint.y)
                  : 99
              downPoint = null

              // Single click directly on a rendered math/citation/note widget
              if (
                wasDragging &&
                moved < 4 &&
                e.detail === 1 &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.altKey &&
                !view.composing &&
                view.editable &&
                e.target instanceof Element
              ) {
                const tokenEl = e.target.closest<HTMLElement>('[data-token-widget]')
                const meta = tokenEl ? tokenWidgets.get(tokenEl) : undefined
                const endPos = meta?.getPos()
                if (tokenEl && meta && typeof endPos === 'number') {
                  const startPos = endPos - meta.length
                  if (meta.kind === 'math' || meta.kind === 'cite' || meta.kind === 'note') {
                    const doc = view.state.doc
                    const raw = doc.textBetween(startPos, endPos, '\n', (leaf) =>
                      leaf.type.name === 'softBreak' ? '\n' : '',
                    )
                    const rect = tokenEl.getBoundingClientRect()
                    const detail: TokenEditRequest = {
                      kind: meta.kind,
                      from: startPos,
                      to: endPos,
                      raw,
                      display: meta.display,
                      entryIndex: meta.entryIndex,
                      variantId: meta.variantId,
                      locator: meta.locator,
                      bounds: () => tokenEl.isConnected ? tokenEl.getBoundingClientRect() : rect,
                    }
                    requestAnimationFrame(() => {
                      if (view.isDestroyed || view.composing || view.state.doc !== doc) return
                      view.dom.dispatchEvent(
                        new CustomEvent<TokenEditRequest>('novelcraft:edit-token', { detail }),
                      )
                    })
                    return false
                  }
                  const insidePos = Math.max(
                    1,
                    Math.min(
                      view.state.doc.content.size,
                      Math.max(startPos + 1, Math.min(endPos - 1, startPos + meta.cursorOffset)),
                    ),
                  )
                  requestAnimationFrame(() => {
                    if (view.isDestroyed || view.composing) return
                    view.focus()
                    view.dispatch(
                      view.state.tr
                        .setSelection(TextSelection.create(view.state.doc, insidePos))
                        .setMeta(formatKey, { focused: true, flush: true })
                        .setMeta('addToHistory', false),
                    )
                  })
                  return false
                }
              }

              if (wasDragging && !view.isDestroyed && !view.composing) {
                requestAnimationFrame(() => {
                  if (view.isDestroyed || view.composing) return
                  view.dispatch(
                    view.state.tr.setMeta(formatKey, { flush: true }).setMeta('addToHistory', false),
                  )
                })
              }
              return false
            },
            compositionstart() {
              composing = true
              cancelAnimationFrame(flushFrame)
              return false
            },
            compositionend(view) {
              composing = false
              cancelAnimationFrame(flushFrame)
              flushFrame = requestAnimationFrame(() => {
                if (view.isDestroyed || view.composing) return
                view.dispatch(
                  view.state.tr.setMeta(formatKey, { flush: true }).setMeta('addToHistory', false),
                )
              })
              return false
            },
            focus(view) {
              if (composing || view.composing) return false
              view.dispatch(
                view.state.tr.setMeta(formatKey, { focused: true }).setMeta('addToHistory', false),
              )
              return false
            },
            blur(view) {
              dragging = false
              downPoint = null
              if (composing || view.composing) return false
              view.dispatch(
                view.state.tr.setMeta(formatKey, { focused: false }).setMeta('addToHistory', false),
              )
              return false
            },
          },
        },
      }),
      new Plugin<DecorationSet>({
        key: references,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, current) {
            const meta = tr.getMeta(references) as ReferencesMeta | Decoration[] | undefined
            if (Array.isArray(meta)) {
              return DecorationSet.create(tr.doc, meta)
            }
            if (meta?.kind === 'set') {
              return DecorationSet.create(tr.doc, meta.decorations)
            }
            let mapped = tr.docChanged ? current.map(tr.mapping, tr.doc) : current
            if (meta?.kind === 'patch') {
              for (const range of meta.ranges) {
                const stale = mapped
                  .find(range.from, range.to)
                  .filter((d) => d.from >= range.from && d.to <= range.to)
                if (stale.length > 0) mapped = mapped.remove(stale)
              }
              if (meta.add.length > 0) mapped = mapped.add(tr.doc, meta.add)
            }
            return mapped
          },
        },
        props: { decorations: (state) => references.getState(state) },
      }),
      new Plugin<DecorationSet>({
        key: marginKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, current) {
            const meta = tr.getMeta(marginKey) as MarginMeta | Decoration | null | undefined
            if (meta === null) return DecorationSet.empty
            if (meta && 'mark' in meta) {
              const list: Decoration[] = []
              if (meta.gutterDecos?.length) list.push(...meta.gutterDecos)
              if (meta.mark) list.push(meta.mark)
              return DecorationSet.create(tr.doc, list)
            }
            if (meta) return DecorationSet.create(tr.doc, [meta])
            return tr.docChanged ? current.map(tr.mapping, tr.doc) : current
          },
        },
        props: { decorations: (state) => marginKey.getState(state) },
      }),
    ]
  },
})

function paragraphJson(text: string) {
  if (!text) return { type: 'paragraph', content: [] }
  const parts = text.split('\n')
  const content: Array<{ type: 'text'; text: string } | { type: 'softBreak' }> = []
  parts.forEach((seg, idx) => {
    if (seg) content.push({ type: 'text', text: seg })
    if (idx < parts.length - 1) content.push({ type: 'softBreak' })
  })
  return { type: 'paragraph', content }
}

function contentOf(lines: string[]) {
  const rows = lines.length ? lines : ['']
  return {
    type: 'doc',
    content: rows.map((text) => paragraphJson(text)),
  }
}

export function posForLineOffset(doc: PmNode, line: number, charOffset: number): number {
  const clampedLine = Math.max(0, Math.min(line, Math.max(0, doc.childCount - 1)))
  const info = paragraphOffsetAt(doc, clampedLine)
  if (!info) return 1
  const clamped = Math.max(0, Math.min(charOffset, info.node.content.size))
  return info.offset + 1 + clamped
}

export function getEditorSelectionPosition(editor: Editor): {
  line: number
  fromOffset: number
  toOffset: number
  selectedText: string
} {
  const { doc, selection } = editor.state
  const line = selection.$from.index(0)
  const paraStart = selection.$from.start()
  const fromOffset = doc.textBetween(paraStart, selection.from, '\n', (leaf) =>
    leaf.type.name === 'softBreak' ? '\n' : '',
  ).length
  const samePara = selection.$to.index(0) === line
  const toOffset = samePara
    ? doc.textBetween(paraStart, selection.to, '\n', (leaf) =>
        leaf.type.name === 'softBreak' ? '\n' : '',
      ).length
    : fromOffset
  const selectedText = selection.empty
    ? ''
    : doc.textBetween(selection.from, selection.to, '\n', (leaf) =>
        leaf.type.name === 'softBreak' ? '\n' : '',
      )
  return { line, fromOffset, toOffset, selectedText }
}

export function restoreEditorCaret(editor: Editor | null, line: number, offset: number, focus = false) {
  if (!editor || editor.isDestroyed) return
  const pos = posForLineOffset(editor.state.doc, line, offset)
  const tr = editor.state.tr
    .setSelection(TextSelection.create(editor.state.doc, pos))
    .setMeta('addToHistory', false)
  editor.view.dispatch(tr)
  if (focus) editor.view.focus()
}

export function restoreEditorAnchorHead(
  editor: Editor | null,
  anchor: number,
  head: number,
  focus = true,
) {
  if (!editor || editor.isDestroyed) return
  const max = editor.state.doc.content.size
  const clampedAnchor = Math.max(0, Math.min(anchor, max))
  const clampedHead = Math.max(0, Math.min(head, max))
  const tr = editor.state.tr
    .setSelection(TextSelection.create(editor.state.doc, clampedAnchor, clampedHead))
    .setMeta('addToHistory', false)
  editor.view.dispatch(tr)
  if (focus) editor.view.focus()
}

export function restoreEditorSelection(
  editor: Editor | null,
  line: number,
  fromOffset: number,
  toOffset: number,
  focus = true,
  scroll = true,
) {
  if (!editor || editor.isDestroyed) return
  const from = posForLineOffset(editor.state.doc, line, fromOffset)
  const to = posForLineOffset(editor.state.doc, line, Math.max(fromOffset, toOffset))
  const tr = editor.state.tr
    .setSelection(TextSelection.create(editor.state.doc, from, to))
    .setMeta('addToHistory', false)
  editor.view.dispatch(tr)
  if (scroll) {
    const info = paragraphOffsetAt(editor.state.doc, Math.max(0, Math.min(line, editor.state.doc.childCount - 1)))
    if (info) {
      const dom = editor.view.nodeDOM(info.offset)
      if (dom instanceof HTMLElement) {
        dom.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
    }
  }
  if (focus) editor.view.focus()
}

// All programmatic body edits use one mapped ProseMirror transaction. Only
// changes received from the host bypass local history and the update callback.
export function replaceParagraphs(
  editor: Editor,
  lines: string[],
  source: 'edit' | 'host' = 'edit',
  dismissed?: string[],
) {
  const { doc, tr, schema } = editor.state
  const next = schema.nodeFromJSON(contentOf(lines))
  const start = doc.content.findDiffStart(next.content)
  if (start == null) return false
  const end = doc.content.findDiffEnd(next.content)!
  const overlap = Math.max(0, start - Math.min(end.a, end.b))
  if (source === 'edit') closeHistory(tr)
  tr.replace(start, end.a + overlap, next.slice(start, end.b + overlap))
  if (source === 'host') tr.setMeta('preventUpdate', true).setMeta('addToHistory', false)
  if (source === 'edit') tr.setMeta('novelcraft:programmatic', true)
  if (dismissed) tr.setMeta('novelcraft:dismissed', dismissed)
  editor.view.dispatch(tr)
  if (source === 'edit') editor.view.dispatch(closeHistory(editor.state.tr))
  return true
}

function sameLines(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((s, i) => s === b[i])
}

export function useManuscript(
  chapter: Chapter,
  update: (lines: string[], dismissed?: string[], manual?:boolean) => void,
  epoch: number,
  onActiveLine?: (line: number) => void,
  markMode: MarkPreset = 'write',
) {
  const hosted = chapter.eol !== undefined
  const composingRef = useRef(false)
  const pendingCompositionRef = useRef<{ dismissed?: string[] } | null>(null)
  const lastEmittedRef = useRef<string[]>(chapter.paragraphs)
  const updateRef = useRef(update)
  updateRef.current = update
  const onActiveLineRef = useRef(onActiveLine)
  onActiveLineRef.current = onActiveLine

  const editor = useEditor({
    extensions: [
      Document,
      Paragraph,
      Text,
      SoftBreak,
      ...(hosted ? [] : [UndoRedo]),
      ManuscriptDecorations,
    ],
    content: contentOf(chapter.paragraphs),
    editorProps: {
      handleKeyDown(view, e) {
        if (e.isComposing || e.keyCode === 229 || view.composing || composingRef.current) {
          return false
        }
        return hosted && (e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())
      },
      attributes: {
        'aria-label': '章节正文',
        role: 'textbox',
        'aria-multiline': 'true',
        spellcheck: 'false',
        lang: 'zh-CN',
      },
      handlePaste(view, event) {
        if (view.composing || composingRef.current) return false
        const text = event.clipboardData?.getData('text/plain')
        if (!text) return false
        event.preventDefault()
        const { schema, tr } = view.state
        const normalized = text.replace(/\r\n?/g, '\n')
        const logicalBlocks = normalized.includes('\n\n')
          ? normalized.split(/\n{2,}/)
          : normalized.split('\n')
        const blocks = logicalBlocks.map((block) => schema.nodeFromJSON(paragraphJson(block)))
        view.dispatch(tr.replaceSelection(new Slice(Fragment.fromArray(blocks), 1, 1)).setMeta('novelcraft:programmatic',true).scrollIntoView())
        return true
      },
    },
    shouldRerenderOnTransaction: false,
    onSelectionUpdate({ editor }) {
      if (editor.view.composing || composingRef.current) return
      const { $from } = editor.state.selection
      onActiveLineRef.current?.($from.index(0))
    },
    onUpdate({ editor, transaction }) {
      const dismissed = transaction.getMeta('novelcraft:dismissed') as string[] | undefined
      if (editor.view.composing || composingRef.current) {
        pendingCompositionRef.current = { dismissed }
        return
      }
      const lines: string[] = []
      editor.state.doc.forEach((p) => lines.push(blockText(p)))
      lastEmittedRef.current = lines
      updateRef.current(lines, dismissed, !transaction.getMeta('novelcraft:programmatic') && !transaction.getMeta('history$'))
    },
  })

  // Flush any deferred IME update once composition commits cleanly (or ignore if cancelled via Esc)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const dom = editor.view.dom
    let frame = 0
    const onStart = () => {
      composingRef.current = true
      cancelAnimationFrame(frame)
    }
    const onEnd = () => {
      composingRef.current = false
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (editor.isDestroyed || editor.view.composing) return
        const pending = pendingCompositionRef.current
        pendingCompositionRef.current = null
        const lines: string[] = []
        editor.state.doc.forEach((p) => lines.push(blockText(p)))
        if (pending || !sameLines(lines, lastEmittedRef.current)) {
          if (!sameLines(lines, lastEmittedRef.current)) {
            lastEmittedRef.current = lines
            updateRef.current(lines, pending?.dismissed, true)
          }
        }
        onActiveLineRef.current?.(editor.state.selection.$from.index(0))
      })
    }
    dom.addEventListener('compositionstart', onStart)
    dom.addEventListener('compositionend', onEnd)
    return () => {
      cancelAnimationFrame(frame)
      dom.removeEventListener('compositionstart', onStart)
      dom.removeEventListener('compositionend', onEnd)
    }
  }, [editor])

  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return
    lastEmittedRef.current = chapter.paragraphs
    replaceParagraphs(editor, chapter.paragraphs, 'host')
  }, [editor, epoch])

  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed || editor.view.composing) return
    const current = formatKey.getState(editor.state)
    if (current?.markMode !== markMode) {
      editor.view.dispatch(
        editor.state.tr.setMeta(formatKey, { markMode }).setMeta('addToHistory', false),
      )
    }
  }, [editor, markMode])

  return editor
}

export type GutterIssue = { line: number; severity: 'error' | 'warning' | 'info' }

export function useMargin(
  editor: Editor | null,
  page: RefObject<HTMLDivElement | null>,
  target: RangeAnchor | undefined,
  review: boolean,
  hidden: boolean,
  epoch: number,
  markMode: MarkPreset = 'write',
  gutterIssues: GutterIssue[] = [],
) {
  const [anchor, setAnchor] = useState({ top: 0, bottom: 0 })
  const from = target?.pos
  const to = target?.end
  const gutterSig = gutterIssues.map((g) => `${g.line}:${g.severity}`).join(',')

  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed || !page.current) return
    const node = page.current
    const applyMargin = () => {
      if (editor.isDestroyed || editor.view.composing) return
      const doc = editor.state.doc
      const maxPos = doc.content.size
      const active =
        !hidden && from !== undefined && to !== undefined && from >= 1 && to <= maxPos && from <= to

      const gutterDecos: Decoration[] = []
      if (!hidden && gutterIssues.length > 0) {
        const byLine = new Map<number, 'error' | 'warning' | 'info'>()
        const rank = { error: 0, warning: 1, info: 2 }
        for (const item of gutterIssues) {
          const prev = byLine.get(item.line)
          if (!prev || rank[item.severity] < rank[prev]) byLine.set(item.line, item.severity)
        }
        for (const [line, severity] of byLine) {
          const info = paragraphOffsetAt(doc, line)
          if (!info) continue
          gutterDecos.push(
            Decoration.node(info.offset, info.offset + info.node.nodeSize, {
              class: `para-has-issue para-sev-${severity}`,
            }),
          )
        }
      }

      const suppressInlineCheck = markMode === 'immerse' && !review
      const mark =
        !active || suppressInlineCheck
          ? null
          : to > from
            ? Decoration.inline(from, to, { class: review ? 'mark-review' : 'mark-check' })
            : Decoration.widget(
                from,
                () => {
                  const marker = document.createElement('span')
                  marker.className = 'deletion-anchor'
                  marker.setAttribute('aria-label', '此处有删除内容')
                  marker.contentEditable = 'false'
                  return marker
                },
                { side: -1 },
              )
      editor.view.dispatch(
        editor.state.tr.setMeta(marginKey, { mark, gutterDecos }).setMeta('addToHistory', false),
      )
    }

    applyMargin()
    const onCompEnd = () => requestAnimationFrame(applyMargin)
    editor.view.dom.addEventListener('compositionend', onCompEnd)

    const maxPos = editor.state.doc.content.size
    const active =
      !hidden && from !== undefined && to !== undefined && from >= 1 && to <= maxPos && from <= to
    if (!active) {
      return () => {
        editor.view.dom.removeEventListener('compositionend', onCompEnd)
      }
    }
    function measure() {
      if (
        !editor ||
        editor.isDestroyed ||
        from === undefined ||
        to === undefined ||
        to > editor.state.doc.content.size
      )
        return
      const offset = node.getBoundingClientRect().top
      const top = Math.round(editor.view.coordsAtPos(from).top - offset)
      const endPos = to > from ? to : from
      const bottom = Math.round(editor.view.coordsAtPos(endPos, -1).bottom - offset)
      setAnchor((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }))
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(node)
    resize.observe(editor.view.dom)
    return () => {
      editor.view.dom.removeEventListener('compositionend', onCompEnd)
      resize.disconnect()
    }
  }, [editor, page, from, to, review, hidden, epoch, markMode, gutterSig])
  return anchor
}

export function replaceRangeText(
  editor: Editor,
  pos: number,
  end: number,
  expectedFrom: string,
  replacement: string,
): boolean {
  const { doc } = editor.state
  if (pos < 1 || end > doc.content.size) return false
  const current = doc.textBetween(pos, end, '\n', (leaf) => (leaf.type.name === 'softBreak' ? '\n' : ''))
  if (expectedFrom && current !== expectedFrom) return false
  editor.view.dispatch(editor.state.tr.insertText(replacement, pos, end))
  return true
}

export function applyFormulaEdit(
  editor: Editor,
  target: { from: number; to: number; display: boolean; isNew?: boolean },
  nextTex: string,
  nextDisplay: boolean,
): boolean {
  if (editor.isDestroyed) return false
  const { doc, schema, tr } = editor.state
  const cleanTex = nextTex.trim()
  if (!cleanTex) return false
  const from = Math.max(1, Math.min(target.from, doc.content.size))
  const to = Math.max(from, Math.min(target.to, doc.content.size))

  // Editing a token in place must not replace its paragraph, split off an
  // adjoining note or convert an existing delimiter into a different style.
  const original = doc.textBetween(from, to, '\n', '\n')
  const token = editedFormula(target.isNew ? '' : original, cleanTex, nextDisplay)
  if (!nextDisplay || (!target.isNew && target.display)) {
    if (token !== original) {
      const content = schema.nodeFromJSON(paragraphJson(token)).content
      editor.view.dispatch(tr.replaceWith(from, to, content).scrollIntoView())
    }
    editor.view.focus()
    return true
  }

  const $from = doc.resolve(from)
  const $to = doc.resolve(to)
  const pStart = $from.before(1)
  const pEnd = $to.after(1)
  const beforeText = doc.textBetween($from.start(1), from, '\n', (leaf) =>
    leaf.type.name === 'softBreak' ? '\n' : '',
  )
  const afterText = doc.textBetween(to, $to.end(1), '\n', (leaf) =>
    leaf.type.name === 'softBreak' ? '\n' : '',
  )
  const blocks: PmNode[] = []
  if (beforeText.trim()) {
    blocks.push(schema.nodeFromJSON(paragraphJson(beforeText.replace(/[ \t]+$/, ''))))
  }
  blocks.push(schema.nodeFromJSON(paragraphJson(token)))
  if (afterText.trim()) {
    blocks.push(schema.nodeFromJSON(paragraphJson(afterText.replace(/^[ \t]+/, ''))))
  }
  editor.view.dispatch(
    tr.replace(pStart, pEnd, new Slice(Fragment.fromArray(blocks), 0, 0)).scrollIntoView(),
  )
  editor.view.focus()
  return true
}

export function deleteFormulaToken(
  editor: Editor,
  target: { from: number; to: number; display: boolean },
): boolean {
  if (editor.isDestroyed) return false
  const { doc, tr } = editor.state
  const from = Math.max(1, Math.min(target.from, doc.content.size))
  const to = Math.max(from, Math.min(target.to, doc.content.size))
  if (target.display && doc.childCount > 1) {
    const $from = doc.resolve(from)
    const $to = doc.resolve(to)
    const before = doc.textBetween($from.start(1), from, '\n', (l) => (l.type.name === 'softBreak' ? '\n' : ''))
    const after = doc.textBetween(to, $to.end(1), '\n', (l) => (l.type.name === 'softBreak' ? '\n' : ''))
    if (!before.trim() && !after.trim()) {
      editor.view.dispatch(tr.delete($from.before(1), $to.after(1)).scrollIntoView())
      editor.view.focus()
      return true
    }
  }
  editor.view.dispatch(tr.delete(from, to).scrollIntoView())
  editor.view.focus()
  return true
}

// Rewrapping one very long paragraph can move the insertion point by several
// screens. Anchor the visible selection head, without setting focus or selection.
export function useWritingLine(editor: Editor | null, scroller: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const pane = scroller.current
    if (!editor || editor.isDestroyed || !pane) return
    const view = editor.view
    let width = view.dom.clientWidth
    let paneWidth = pane.clientWidth
    let anchor: { head: number; doc: PmNode; y: number; scrollTop: number } | undefined
    const read = () => {
      if (editor.isDestroyed || view.composing || !view.hasFocus()) return
      const { doc, selection: { head } } = view.state
      const y = view.coordsAtPos(head).top - pane.getBoundingClientRect().top
      return { head, doc, y, scrollTop: pane.scrollTop }
    }
    const remember = () => {
      // A scroll event caused by a resize may precede ResizeObserver.
      if (editor.isDestroyed || view.dom.clientWidth !== width || pane.clientWidth !== paneWidth) return
      const point = read()
      // Fractional zoom rounds scrollTop to a device pixel. A scroll event
      // from our own correction must not shift the reference for the next
      // resize. Real scrolling, edits and caret moves set a fresh reference.
      if (point && anchor && point.doc === anchor.doc && point.head === anchor.head &&
          point.scrollTop === anchor.scrollTop && Math.abs(point.y - anchor.y) < 1) return
      anchor = point && point.y >= 0 && point.y < pane.clientHeight ? point : undefined
    }
    let frame = 0
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(remember)
    }
    const resize = new ResizeObserver(() => {
      if (editor.isDestroyed) return
      const next = view.dom.clientWidth
      if (!next || (next === width && pane.clientWidth === paneWidth)) return
      width = next
      paneWidth = pane.clientWidth
      const point = read()
      if (point && anchor && anchor.doc === point.doc && anchor.head === point.head) {
        pane.scrollTop += point.y - anchor.y
        anchor.scrollTop = pane.scrollTop
      }
      remember()
    })
    resize.observe(view.dom)
    resize.observe(pane)
    pane.addEventListener('scroll', schedule)
    document.addEventListener('selectionchange', schedule)
    view.dom.addEventListener('focus', schedule)
    remember()
    return () => {
      resize.disconnect()
      cancelAnimationFrame(frame)
      pane.removeEventListener('scroll', schedule)
      document.removeEventListener('selectionchange', schedule)
      view.dom.removeEventListener('focus', schedule)
    }
  }, [editor, scroller])
}

export function scrollToParagraph(editor: Editor | null, line: number) {
  if (!editor || editor.isDestroyed) return
  const pos = posForLineOffset(editor.state.doc, line, 0)
  editor.commands.focus(pos)
  const dom = editor.view.nodeDOM(pos - 1)
  if (dom instanceof HTMLElement) {
    dom.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
}
