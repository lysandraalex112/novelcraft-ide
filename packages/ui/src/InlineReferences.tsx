import type { Editor } from '@tiptap/react'
import { Decoration } from '@tiptap/pm/view'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  detectReferenceTrigger,
  IncrementalCitationScanner,
  resolveEntityAtPoint,
  type AutocompleteTrigger,
  type Chapter,
  type CitationHit,
  type Diagnostic,
  type Entry,
  type ForeshadowingItem,
  type MarkPreset,
  type TimelineChapterInput,
} from '../../core/src/browser'
import {
  blockText,
  paragraphOffsetAt,
  references,
  registerTokenWidget,
  type RangeAnchor,
} from './editor'
import { kindOf, useEntries } from './entries'
import { ArrowUpRight, BookOpenText, Data, Flag, GitBranch, History, PanelBottom, Person } from './symbols'

export type TrayTab = 'versions' | 'references' | 'logic' | 'data' | 'timeline'

type PeekRect = { left: number; right: number; top: number; bottom: number }

type Peek = {
  x: number
  top?: number
  bottom?: number
  up: boolean
  index: number
  candidates?: number[]
  variantIdx: number
  locator?: string
  anchor: PeekRect
}

type PickerState = {
  x: number
  y: number
  fromPos: number
  toPos: number
  trigger: AutocompleteTrigger
  selected: number
}

function makeCitationLabelWidget(
  label: string,
  kind: string,
  entryIndex: number,
  variantId: string | undefined,
  locator: string | undefined,
  getPos: () => number | undefined,
  tokenLength: number,
): HTMLElement {
  const span = document.createElement('span')
  span.className = `inline-ref cite-rendered ref-${kind}`
  span.dataset.entry = String(entryIndex)
  if (variantId) span.dataset.variant = variantId
  if (locator) span.dataset.locator = locator
  span.title = '点击编辑引用版本或定位（Ctrl/Alt+点击直达考据）'
  span.setAttribute('contenteditable', 'false')
  registerTokenWidget(span, {
    kind: 'cite',
    getPos,
    length: tokenLength,
    cursorOffset: 2,
    entryIndex,
    variantId,
    locator,
  })
  span.textContent = label
  return span
}

function compactVariantSign(variantId: string): string {
  const stripped = variantId.replace(/\s*[（(][^()（）]*[)）]\s*/g, '').trim()
  const clean = stripped || variantId.trim()
  return clean.length <= 8 ? clean : `${clean.slice(0, 7)}…`
}

function buildResearchSign(
  item: Entry,
  baseSign: string | undefined,
  lineDiagnostics: Diagnostic[] | undefined,
  hit: CitationHit,
): string | undefined {
  if (item.dataBindings?.length) {
    const b = item.dataBindings[0]
    const live = b.liveValue ?? b.value
    const hasDrift = lineDiagnostics?.some(
      (d) => d.kind === 'drift' && d.entryIndex === hit.index,
    )
    if (live !== undefined) {
      return `${hasDrift ? '≠' : '✓'}${live}${b.unit ? b.unit : ''}`
    }
  }
  if (item.variants && item.variants.length >= 2) {
    return hit.variantId ? compactVariantSign(hit.variantId) : `${item.variants.length}版`
  }
  if (item.relations?.some((r) => r.kind === 'contradicts')) {
    return '待核'
  }
  if (item.relations?.length) {
    return baseSign ? `${baseSign}·链` : '链'
  }
  return baseSign
}

function isExplicitHitUnfolded(
  hit: CitationHit,
  start: number,
  end: number,
  collapsedCaret: number | null,
  innerEditRange: { from: number; to: number } | null,
): boolean {
  if (!hit.explicit) return false
  if (hit.syntax === 'reflink') {
    const closeBracket = hit.raw.indexOf('][')
    if (closeBracket > 1) {
      return collapsedCaret !== null && collapsedCaret > start + closeBracket && collapsedCaret < end
    }
    return false
  }
  if (hit.syntax === 'wikilink') {
    return collapsedCaret !== null && collapsedCaret > start && collapsedCaret < end
  }
  if (hit.syntax === 'pandoc') {
    // Pandoc citations stay rendered visually; single-click opens the CitationEditor popover
    return false
  }
  return false
}

function explicitUnfoldSignature(
  hits: CitationHit[],
  offset: number,
  collapsedCaret: number | null,
  innerEditRange: { from: number; to: number } | null,
): string {
  if (!hits.length || (collapsedCaret === null && innerEditRange === null)) return ''
  let sig = ''
  for (let i = 0; i < hits.length; i++) {
    const hit = hits[i]
    if (!hit.explicit || hit.broken || hit.index < 0) continue
    const start = offset + 1 + hit.start
    const end = start + hit.length
    if (isExplicitHitUnfolded(hit, start, end, collapsedCaret, innerEditRange)) {
      sig += `${i}:${hit.start},`
    }
  }
  return sig
}

export function buildLineRefDecorations(options: {
  hits: CitationHit[]
  signMap: Map<number, string>
  offset: number
  collapsedCaret: number | null
  innerEditRange: { from: number; to: number } | null
  reviewing: boolean
  pendingRanges: RangeAnchor[]
  entries: Entry[]
  markMode: MarkPreset
  lineDiagnostics?: Diagnostic[]
}): Decoration[] {
  const {
    hits,
    signMap,
    offset,
    collapsedCaret,
    innerEditRange,
    reviewing,
    pendingRanges,
    entries,
    markMode,
    lineDiagnostics,
  } = options
  const decorations: Decoration[] = []
  const quiet = markMode === 'immerse'

  // In research mode, also mark inline drift/conflict diagnostics directly
  if (markMode === 'research' && !reviewing && lineDiagnostics?.length) {
    for (const d of lineDiagnostics) {
      if (d.kind === 'note' || d.end <= d.start) continue
      const cls =
        d.severity === 'error'
          ? 'research-diag-error'
          : d.kind === 'drift' || d.kind === 'conflict'
            ? 'research-diag-warn'
            : 'research-diag-info'
      decorations.push(Decoration.inline(offset + 1 + d.start, offset + 1 + d.end, { class: cls }))
    }
  }

  for (const hit of hits) {
    if (quiet && !hit.explicit) continue
    const start = offset + 1 + hit.start
    const end = start + hit.length
    if (reviewing && pendingRanges.some((m) => start < m.end && end > m.pos)) continue

    if (hit.syntax === 'reflink' && !hit.broken && hit.index < 0) {
      const unfolded = isExplicitHitUnfolded(hit, start, end, collapsedCaret, innerEditRange)
      if (!unfolded) {
        const closeBracket = hit.raw.indexOf('][')
        if (closeBracket > 1) {
          decorations.push(Decoration.inline(start, start + 1, { class: 'md-syntax-hide' }))
          decorations.push(Decoration.inline(start + closeBracket, end, { class: 'md-syntax-hide' }))
        }
      }
      continue
    }

    if (hit.broken || hit.index < 0) {
      if (quiet) continue
      decorations.push(
        Decoration.inline(start, end, {
          class: 'inline-ref broken-cite',
        }),
      )
      continue
    }

    const item = entries[hit.index]
    const kind = kindOf(item)
    const unfolded = isExplicitHitUnfolded(hit, start, end, collapsedCaret, innerEditRange)
    const ambiguous = !quiet && Boolean(hit.candidateIndices && hit.candidateIndices.length > 1)
    const attrs: Record<string, string> = {
      class:
        'inline-ref ref-' +
        kind +
        (hit.explicit ? ' explicit-cite' : '') +
        (ambiguous ? ' ambiguous-ref' : '') +
        (unfolded ? ' md-token-editing' : ''),
      'data-entry': String(hit.index),
    }
    if (hit.candidateIndices && hit.candidateIndices.length > 1) {
      attrs['data-candidates'] = hit.candidateIndices.join(',')
    }

    const baseSign = signMap.get(hit.index)
    const sign = quiet
      ? undefined
      : markMode === 'research'
        ? buildResearchSign(item, baseSign, lineDiagnostics, hit)
        : !hit.explicit
          ? baseSign
          : undefined
    if (sign) attrs['data-sign'] = sign
    if (hit.variantId) attrs['data-variant'] = hit.variantId
    if (hit.locator) attrs['data-locator'] = hit.locator

    if (!unfolded && hit.explicit) {
      if (hit.syntax === 'reflink') {
        const closeBracket = hit.raw.indexOf('][')
        if (closeBracket > 1) {
          decorations.push(Decoration.inline(start, start + 1, { class: 'md-syntax-hide' }))
          decorations.push(Decoration.inline(start + 1, start + closeBracket, attrs))
          decorations.push(Decoration.inline(start + closeBracket, end, { class: 'md-syntax-hide' }))
          continue
        }
      } else if (hit.syntax === 'wikilink') {
        const inner = hit.raw.slice(2, -2)
        const pipeIdx = inner.indexOf('|')
        const hashIdx = inner.indexOf('#')
        if (pipeIdx > 0) {
          decorations.push(
            Decoration.inline(start, start + 2 + pipeIdx + 1, { class: 'md-syntax-hide' }),
          )
          decorations.push(Decoration.inline(start + 2 + pipeIdx + 1, end - 2, attrs))
          decorations.push(Decoration.inline(end - 2, end, { class: 'md-syntax-hide' }))
          continue
        } else if (hashIdx > 0) {
          decorations.push(Decoration.inline(start, start + 2, { class: 'md-syntax-hide' }))
          decorations.push(Decoration.inline(start + 2, start + 2 + hashIdx, attrs))
          decorations.push(Decoration.inline(start + 2 + hashIdx, end, { class: 'md-syntax-hide' }))
          continue
        } else {
          decorations.push(Decoration.inline(start, start + 2, { class: 'md-syntax-hide' }))
          decorations.push(Decoration.inline(start + 2, end - 2, attrs))
          decorations.push(Decoration.inline(end - 2, end, { class: 'md-syntax-hide' }))
          continue
        }
      } else if (hit.syntax === 'pandoc') {
        const shortLabel = hit.locator
          ? `(${hit.locator})`
          : hit.variantId
            ? `(${item.name} · ${compactVariantSign(hit.variantId)})`
            : item.dataBindings?.length
              ? `(${item.dataBindings[0].label ?? item.name})`
              : `(${item.name})`
        decorations.push(Decoration.inline(start, end, { class: 'md-syntax-hide' }))
        decorations.push(
          Decoration.widget(
            end,
            (_view, getPos) =>
              makeCitationLabelWidget(
                shortLabel,
                kind,
                hit.index,
                hit.variantId,
                hit.locator,
                getPos,
                end - start,
              ),
            { side: 1, key: `cite-${hit.start}-${shortLabel}`, ignoreSelection: true },
          ),
        )
        continue
      }
    }

    decorations.push(Decoration.inline(start, end, attrs))
  }

  return decorations
}

export function InlineReferences({
  editor,
  pendingRanges,
  refLinks,
  diagnostics = [],
  enabled,
  markMode,
  native,
  reviewing,
  currentChapter,
  allChapters,
  currentBranch,
  foreshadowingItems,
  openTray,
  openBeside,
  onAmbiguousPick,
}: {
  editor: Editor
  pendingRanges: RangeAnchor[]
  refLinks?: Record<string, string>
  diagnostics?: Diagnostic[]
  enabled: boolean
  markMode: MarkPreset
  native: boolean
  reviewing: boolean
  currentChapter?: Chapter
  allChapters?: TimelineChapterInput[]
  currentBranch?: string
  foreshadowingItems?: ForeshadowingItem[]
  openTray(index: number, tab?: TrayTab, variantId?: string): void
  openBeside?(index: number): void
  onAmbiguousPick?(candidates: number[], matchedText: string, intent: 'definition' | 'peek' | 'references', variantId?: string): void
}) {
  const entries = useEntries()
  const scannerRef = useRef(new IncrementalCitationScanner())
  const prevUnfoldedLineRef = useRef<number | null>(null)
  const prevUnfoldedSigRef = useRef<string>('')
  const hasExplicitRef = useRef<boolean[]>([])
  const hitsByLineRef = useRef<CitationHit[][]>([])
  const signsByLineRef = useRef<Array<Map<number, string>>>([])
  const draggingRef = useRef(false)
  const initializedRef = useRef(false)
  const [peek, setPeek] = useState<Peek>()
  const [picker, setPicker] = useState<PickerState>()
  const hideTimer = useRef(0)
  const showTimer = useRef(0)
  const hoveringCard = useRef(false)
  const hoveringAnchor = useRef(false)
  const activeSpanRef = useRef<HTMLElement | null>(null)
  const cardRef = useRef<HTMLElement | null>(null)
  const peekRef = useRef<Peek | undefined>(undefined)
  peekRef.current = peek
  const openTrayRef = useRef(openTray)
  openTrayRef.current = openTray
  const openBesideRef = useRef(openBeside)
  openBesideRef.current = openBeside
  const onAmbiguousPickRef = useRef(onAmbiguousPick)
  onAmbiguousPickRef.current = onAmbiguousPick

  const rangeSig = pendingRanges.map((m) => `${m.pos}:${m.end}`).join(',')
  const hoverEnabled = enabled && markMode !== 'immerse'
  const diagSig =
    markMode === 'research'
      ? diagnostics.map((d) => `${d.id}:${d.line}:${d.start}:${d.end}`).join(',')
      : ''

  const diagnosticsByLine = useMemo(() => {
    const map = new Map<number, Diagnostic[]>()
    if (markMode !== 'research') return map
    for (const d of diagnostics) {
      const list = map.get(d.line)
      if (list) list.push(d)
      else map.set(d.line, [d])
    }
    return map
  }, [diagnostics, markMode])

  useEffect(() => {
    const { view } = editor
    let frame = 0
    initializedRef.current = false
    scannerRef.current.reset()

    function readParagraphs(): string[] {
      const paragraphs: string[] = []
      view.state.doc.forEach((node) => paragraphs.push(blockText(node)))
      return paragraphs
    }

    function readEditContext() {
      const focused = view.hasFocus() && editor.isEditable
      if (!focused) {
        return {
          editLine: null as number | null,
          collapsedCaret: null as number | null,
          innerEditRange: null as { from: number; to: number } | null,
        }
      }
      const sel = view.state.selection
      const fromLine = sel.$from.index(0)
      const samePara = fromLine === sel.$to.index(0)
      const collapsedCaret = sel.empty && !draggingRef.current ? sel.from : null
      const canKeepInner =
        !draggingRef.current || (prevUnfoldedLineRef.current !== null && prevUnfoldedLineRef.current === fromLine)
      const editLine = samePara && canKeepInner ? fromLine : null
      const innerEditRange = editLine !== null ? { from: sel.from, to: sel.to } : null
      return { editLine, collapsedCaret, innerEditRange }
    }

    function paintFull() {
      if (view.isDestroyed || view.composing) return
      const { editLine, collapsedCaret, innerEditRange } = readEditContext()

      if (!enabled) {
        prevUnfoldedLineRef.current = null
        prevUnfoldedSigRef.current = ''
        const decos: Decoration[] = []
        if (reviewing) {
          for (const h of pendingRanges) {
            if (h.pos >= 1 && h.end <= view.state.doc.content.size && h.end > h.pos) {
              decos.push(Decoration.inline(h.pos, h.end, { class: 'pending-edit' }))
            }
          }
        }
        view.dispatch(
          view.state.tr
            .setMeta(references, { kind: 'set', decorations: decos })
            .setMeta('addToHistory', false),
        )
        initializedRef.current = true
        return
      }

      const paragraphs = readParagraphs()
      const res = scannerRef.current.update(paragraphs, entries, refLinks)
      hasExplicitRef.current = res.hasExplicitByLine
      hitsByLineRef.current = res.hitsByLine
      signsByLineRef.current = res.signsByLine

      prevUnfoldedLineRef.current = null
      prevUnfoldedSigRef.current = ''
      const decorations: Decoration[] = []
      let lineIdx = 0
      view.state.doc.forEach((_node, offset) => {
        const lineHits = res.hitsByLine[lineIdx] ?? []
        const lineCaret = editLine === lineIdx ? collapsedCaret : null
        const lineInner = editLine === lineIdx ? innerEditRange : null
        if (editLine === lineIdx && res.hasExplicitByLine[lineIdx]) {
          const sig = explicitUnfoldSignature(lineHits, offset, lineCaret, lineInner)
          if (sig) {
            prevUnfoldedLineRef.current = lineIdx
            prevUnfoldedSigRef.current = sig
          }
        }
        decorations.push(
          ...buildLineRefDecorations({
            hits: lineHits,
            signMap: res.signsByLine[lineIdx] ?? new Map(),
            offset,
            collapsedCaret: lineCaret,
            innerEditRange: lineInner,
            reviewing,
            pendingRanges,
            entries,
            markMode,
            lineDiagnostics: diagnosticsByLine.get(lineIdx),
          }),
        )
        lineIdx++
      })

      if (reviewing) {
        for (const h of pendingRanges) {
          if (h.pos >= 1 && h.end <= view.state.doc.content.size && h.end > h.pos) {
            decorations.push(Decoration.inline(h.pos, h.end, { class: 'pending-edit' }))
          }
        }
      }

      initializedRef.current = true
      view.dispatch(
        view.state.tr
          .setMeta(references, { kind: 'set', decorations })
          .setMeta('addToHistory', false),
      )
    }

    function paintIncremental(reason: 'doc' | 'selection') {
      if (view.isDestroyed || view.composing) return
      if (!enabled || reviewing || !initializedRef.current) {
        paintFull()
        return
      }

      const { editLine, collapsedCaret, innerEditRange } = readEditContext()
      const prevLine = prevUnfoldedLineRef.current
      const prevSig = prevUnfoldedSigRef.current

      // Pure caret/selection movement: 0 paragraphs scanned; patch ONLY if an explicit token unfolded/folded!
      if (reason === 'selection') {
        let nextUnfoldedLine: number | null = null
        let nextUnfoldedSig = ''
        if (editLine !== null && hasExplicitRef.current[editLine]) {
          const info = paragraphOffsetAt(view.state.doc, editLine)
          if (info) {
            const sig = explicitUnfoldSignature(
              hitsByLineRef.current[editLine] ?? [],
              info.offset,
              collapsedCaret,
              innerEditRange,
            )
            if (sig) {
              nextUnfoldedLine = editLine
              nextUnfoldedSig = sig
            }
          }
        }

        if (nextUnfoldedLine === prevLine && nextUnfoldedSig === prevSig) {
          return
        }

        prevUnfoldedLineRef.current = nextUnfoldedLine
        prevUnfoldedSigRef.current = nextUnfoldedSig

        const linesToTouch = new Set<number>()
        if (prevLine !== null && hasExplicitRef.current[prevLine]) linesToTouch.add(prevLine)
        if (nextUnfoldedLine !== null && hasExplicitRef.current[nextUnfoldedLine]) {
          linesToTouch.add(nextUnfoldedLine)
        }
        if (linesToTouch.size === 0) return

        const ranges: Array<{ from: number; to: number }> = []
        const add: Decoration[] = []
        for (const lineIdx of linesToTouch) {
          const info = paragraphOffsetAt(view.state.doc, lineIdx)
          if (!info) continue
          ranges.push({ from: info.offset, to: info.offset + info.node.nodeSize })
          add.push(
            ...buildLineRefDecorations({
              hits: hitsByLineRef.current[lineIdx] ?? [],
              signMap: signsByLineRef.current[lineIdx] ?? new Map(),
              offset: info.offset,
              collapsedCaret: editLine === lineIdx ? collapsedCaret : null,
              innerEditRange: editLine === lineIdx ? innerEditRange : null,
              reviewing: false,
              pendingRanges: [],
              entries,
              markMode,
              lineDiagnostics: diagnosticsByLine.get(lineIdx),
            }),
          )
        }
        view.dispatch(
          view.state.tr
            .setMeta(references, { kind: 'patch', ranges, add })
            .setMeta('addToHistory', false),
        )
        return
      }

      // Document changed: scan ONLY changed paragraphs + sign/reflink dependents
      const paragraphs = readParagraphs()
      const res = scannerRef.current.update(paragraphs, entries, refLinks)
      hasExplicitRef.current = res.hasExplicitByLine
      hitsByLineRef.current = res.hitsByLine
      signsByLineRef.current = res.signsByLine

      let nextUnfoldedLine: number | null = null
      let nextUnfoldedSig = ''
      if (editLine !== null && res.hasExplicitByLine[editLine]) {
        const info = paragraphOffsetAt(view.state.doc, editLine)
        if (info) {
          const sig = explicitUnfoldSignature(
            res.hitsByLine[editLine] ?? [],
            info.offset,
            collapsedCaret,
            innerEditRange,
          )
          if (sig) {
            nextUnfoldedLine = editLine
            nextUnfoldedSig = sig
          }
        }
      }

      const dirty = new Set<number>(res.dirtyLines)
      if (prevLine !== nextUnfoldedLine || prevSig !== nextUnfoldedSig) {
        if (prevLine !== null && prevLine < paragraphs.length && res.hasExplicitByLine[prevLine]) {
          dirty.add(prevLine)
        }
        if (
          nextUnfoldedLine !== null &&
          nextUnfoldedLine < paragraphs.length &&
          res.hasExplicitByLine[nextUnfoldedLine]
        ) {
          dirty.add(nextUnfoldedLine)
        }
      }
      prevUnfoldedLineRef.current = nextUnfoldedLine
      prevUnfoldedSigRef.current = nextUnfoldedSig

      if (dirty.size === 0) return

      const ranges: Array<{ from: number; to: number }> = []
      const add: Decoration[] = []
      for (const lineIdx of dirty) {
        const info = paragraphOffsetAt(view.state.doc, lineIdx)
        if (!info) continue
        ranges.push({ from: info.offset, to: info.offset + info.node.nodeSize })
        add.push(
          ...buildLineRefDecorations({
            hits: res.hitsByLine[lineIdx] ?? [],
            signMap: res.signsByLine[lineIdx] ?? new Map(),
            offset: info.offset,
            collapsedCaret: editLine === lineIdx ? collapsedCaret : null,
            innerEditRange: editLine === lineIdx ? innerEditRange : null,
            reviewing: false,
            pendingRanges: [],
            entries,
            markMode,
            lineDiagnostics: diagnosticsByLine.get(lineIdx),
          }),
        )
      }
      view.dispatch(
        view.state.tr
          .setMeta(references, { kind: 'patch', ranges, add })
          .setMeta('addToHistory', false),
      )
    }

    let pendingReason: 'doc' | 'selection' | null = null
    function schedule(reason: 'doc' | 'selection') {
      if (pendingReason !== 'doc') pendingReason = reason
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const r = pendingReason ?? 'doc'
        pendingReason = null
        paintIncremental(r)
      })
    }

    const onDocUpdate = () => schedule('doc')
    const onSelectionUpdate = () => schedule('selection')
    const onPointerDown = (e: MouseEvent) => {
      if (e.button === 0) draggingRef.current = true
    }
    const onPointerUp = () => {
      if (!draggingRef.current) return
      draggingRef.current = false
      schedule('selection')
    }
    const onBlur = () => {
      draggingRef.current = false
      schedule('selection')
    }

    paintFull()
    if (enabled) {
      editor.on('update', onDocUpdate)
      editor.on('selectionUpdate', onSelectionUpdate)
      editor.on('focus', onSelectionUpdate)
      editor.on('blur', onBlur)
      view.dom.addEventListener('compositionend', onDocUpdate)
      view.dom.addEventListener('mousedown', onPointerDown)
      window.addEventListener('mouseup', onPointerUp)
      window.addEventListener('pointercancel', onPointerUp)
    }
    return () => {
      cancelAnimationFrame(frame)
      draggingRef.current = false
      editor.off('update', onDocUpdate)
      editor.off('selectionUpdate', onSelectionUpdate)
      editor.off('focus', onSelectionUpdate)
      editor.off('blur', onBlur)
      view.dom.removeEventListener('compositionend', onDocUpdate)
      view.dom.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('mouseup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
    }
  }, [editor, entries, rangeSig, enabled, refLinks, reviewing, markMode, diagSig, diagnosticsByLine])

  // Interactive hover card with zero-jump positioning, hover bridge & safe diagonal corridor for short words
  useEffect(() => {
    const el = editor.view.dom
    function clearTimers() {
      clearTimeout(showTimer.current)
      clearTimeout(hideTimer.current)
      hideTimer.current = 0
    }
    function scheduleHide(delay = 280) {
      clearTimeout(showTimer.current)
      if (hideTimer.current) clearTimeout(hideTimer.current)
      hideTimer.current = window.setTimeout(() => {
        hideTimer.current = 0
        if (!hoveringCard.current && !hoveringAnchor.current) {
          activeSpanRef.current = null
          setPeek(undefined)
        }
      }, delay)
    }
    function findRefSpan(target: EventTarget | null) {
      return target instanceof Element ? target.closest<HTMLElement>('[data-entry]') : null
    }
    function isInsideSafeCorridor(clientX: number, clientY: number, current: Peek): boolean {
      const a = current.anchor
      // 1. Generous cushion around short (1–2 char) anchor word
      if (
        clientX >= a.left - 12 &&
        clientX <= a.right + 12 &&
        clientY >= a.top - 10 &&
        clientY <= a.bottom + 10
      ) {
        return true
      }
      const cardRect = cardRef.current?.getBoundingClientRect()
      if (!cardRect) return false
      // 2. Inside card (padded slightly)
      if (
        clientX >= cardRect.left - 10 &&
        clientX <= cardRect.right + 10 &&
        clientY >= cardRect.top - 10 &&
        clientY <= cardRect.bottom + 10
      ) {
        return true
      }
      // 3. Safe trapezoid corridor connecting the short word to the card edge
      const corrTop = current.up ? cardRect.bottom - 2 : a.top
      const corrBottom = current.up ? a.bottom : cardRect.top + 2
      if (clientY >= corrTop && clientY <= corrBottom) {
        const spanY = Math.max(1, corrBottom - corrTop)
        const t = current.up ? (corrBottom - clientY) / spanY : (clientY - corrTop) / spanY
        const leftBound = (a.left - 24) * (1 - t) + (cardRect.left - 12) * t
        const rightBound = (a.right + 24) * (1 - t) + (cardRect.right + 12) * t
        if (clientX >= leftBound && clientX <= rightBound) {
          return true
        }
      }
      return false
    }
    function onOver(e: MouseEvent) {
      const span = findRefSpan(e.target)
      if (
        !span ||
        !hoverEnabled ||
        e.buttons ||
        editor.view.composing ||
        !editor.state.selection.empty ||
        document.querySelector('.formula-popover, .citation-popover')
      ) {
        return
      }
      hoveringAnchor.current = true
      clearTimeout(hideTimer.current)
      hideTimer.current = 0
      // Already showing this exact span: keep it rock-steady without flickering
      if (activeSpanRef.current === span && peekRef.current) return

      clearTimeout(showTimer.current)
      showTimer.current = window.setTimeout(() => {
        if (
          !span.isConnected ||
          editor.view.composing ||
          !editor.state.selection.empty ||
          document.querySelector('.formula-popover, .citation-popover')
        ) {
          return
        }
        const index = Number(span.dataset.entry)
        const item = entries[index]
        if (!item) return
        const candidates = span.dataset.candidates
          ? span.dataset.candidates
              .split(',')
              .map(Number)
              .filter((n) => Number.isSafeInteger(n) && Boolean(entries[n]))
          : undefined
        const wantedVar = span.dataset.variant?.toLowerCase()
        let variantIdx = 0
        if (wantedVar && item.variants?.length) {
          const found = item.variants.findIndex(
            (v) =>
              v.id.toLowerCase() === wantedVar ||
              v.label.toLowerCase() === wantedVar ||
              v.label.toLowerCase().startsWith(wantedVar),
          )
          if (found >= 0) variantIdx = found
        }
        const r = span.getBoundingClientRect()
        const up = r.top > 260
        const cardW = Math.min(344, window.innerWidth * 0.93)
        const anchorMid = (r.left + r.right) / 2
        const x = Math.max(12, Math.min(window.innerWidth - cardW - 12, Math.round(anchorMid - Math.min(84, cardW * 0.25))))
        activeSpanRef.current = span
        setPeek({
          x,
          top: up ? undefined : Math.min(window.innerHeight - 120, Math.round(r.bottom + 6)),
          bottom: up ? Math.max(12, Math.round(window.innerHeight - r.top + 6)) : undefined,
          up,
          index,
          candidates: candidates && candidates.length > 1 ? candidates : undefined,
          variantIdx,
          locator: span.dataset.locator,
          anchor: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
        })
      }, 190)
    }
    function onOut(e: MouseEvent) {
      const leftSpan = findRefSpan(e.target)
      if (!leftSpan) return
      const nextSpan = findRefSpan(e.relatedTarget)
      if (nextSpan === leftSpan) return
      hoveringAnchor.current = false
      if (e.relatedTarget instanceof Element && e.relatedTarget.closest('.definition')) return
      scheduleHide(280)
    }
    function onPointerMove(e: PointerEvent) {
      const current = peekRef.current
      if (!current) return
      if (e.buttons || !editor.state.selection.empty) {
        forceClose()
        return
      }
      if (isInsideSafeCorridor(e.clientX, e.clientY, current)) {
        if (hideTimer.current) {
          clearTimeout(hideTimer.current)
          hideTimer.current = 0
        }
      } else if (!hoveringCard.current && !hoveringAnchor.current && !hideTimer.current) {
        scheduleHide(240)
      }
    }
    const forceClose = (e?: Event) => {
      if (e?.target instanceof Element && e.target.closest('.definition')) return
      hoveringCard.current = false
      hoveringAnchor.current = false
      activeSpanRef.current = null
      clearTimers()
      setPeek(undefined)
    }
    if (!hoverEnabled) forceClose()
    function onClick(e: MouseEvent) {
      forceClose()
      if (editor.view.composing) return
      const span = findRefSpan(e.target)
      if (!span || !enabled) return
      const idx = Number(span.dataset.entry)
      const candidates = span.dataset.candidates
        ? span.dataset.candidates
            .split(',')
            .map(Number)
            .filter((n) => Number.isSafeInteger(n) && Boolean(entries[n]))
        : undefined
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        if (candidates && candidates.length > 1 && onAmbiguousPickRef.current) {
          onAmbiguousPickRef.current(candidates, span.textContent ?? entries[idx]?.name ?? '', 'definition', span.dataset.variant)
        } else if (openBesideRef.current) {
          openBesideRef.current(idx)
        } else {
          openTrayRef.current(idx, 'versions', span.dataset.variant)
        }
      } else if (e.altKey) {
        e.preventDefault()
        if (candidates && candidates.length > 1 && onAmbiguousPickRef.current) {
          onAmbiguousPickRef.current(candidates, span.textContent ?? entries[idx]?.name ?? '', 'peek', span.dataset.variant)
        } else {
          openTrayRef.current(idx, 'versions', span.dataset.variant)
        }
      }
    }
    function onSelChange() {
      if (!editor.state.selection.empty) forceClose()
    }
    el.addEventListener('mouseover', onOver)
    el.addEventListener('mouseout', onOut)
    el.addEventListener('mousedown', onClick)
    el.addEventListener('compositionstart', forceClose)
    editor.on('selectionUpdate', onSelChange)
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('scroll', forceClose, true)
    return () => {
      clearTimers()
      el.removeEventListener('mouseover', onOver)
      el.removeEventListener('mouseout', onOut)
      el.removeEventListener('mousedown', onClick)
      el.removeEventListener('compositionstart', forceClose)
      editor.off('selectionUpdate', onSelChange)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('scroll', forceClose, true)
    }
  }, [editor, entries, enabled, hoverEnabled])

  // Chinese-IME-friendly `@` / `[[` / `【【` reference autocomplete
  const candidates = useMemo(() => {
    if (!picker) return []
    const q = picker.trigger.query.trim().toLowerCase()
    return entries
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => {
        if (!q) return true
        return [entry.name, entry.id, entry.originalTerm, entry.kind, ...(entry.aliases ?? [])]
          .filter((s): s is string => Boolean(s))
          .some((s) => s.toLowerCase().includes(q))
      })
      .slice(0, 7)
  }, [entries, picker])

  function insertCandidate(entryIndex: number) {
    if (!picker || editor.isDestroyed) return
    const target = entries[entryIndex]
    if (!target) return
    const sameNameCount = entries.filter((e) => e.name.trim() === target.name.trim()).length
    const hasUniqueId =
      Boolean(target.id?.trim()) &&
      entries.filter((e) => e.id?.trim().toLowerCase() === target.id!.trim().toLowerCase()).length === 1
    let textToInsert: string
    if (sameNameCount > 1 && hasUniqueId) {
      textToInsert =
        picker.trigger.style === 'wiki'
          ? `[[${target.id}|${target.name}]]`
          : /^[^\s#:\]]+$/.test(target.id!)
            ? `[@${target.id}]`
            : `[[${target.id}|${target.name}]]`
    } else if (picker.trigger.style === 'wiki') {
      textToInsert = `[[${target.name}]]`
    } else if (
      target.id &&
      /^[A-Za-z0-9._-]+$/.test(target.id) &&
      (target.explicit ||
        target.category === 'source' ||
        target.category === 'data' ||
        target.variants?.length)
    ) {
      textToInsert = `[@${target.id}]`
    } else if (target.explicit) {
      textToInsert = `[[${target.name}]]`
    } else {
      textToInsert = target.name
    }
    editor.view.dispatch(editor.state.tr.insertText(textToInsert, picker.fromPos, picker.toPos))
    editor.commands.focus()
    setPicker(undefined)
  }

  useEffect(() => {
    const view = editor.view
    function updatePicker() {
      if (view.isDestroyed || view.composing || !view.hasFocus() || !entries.length) {
        setPicker(undefined)
        return
      }
      const { selection } = view.state
      if (!selection.empty) {
        setPicker(undefined)
        return
      }
      const { $from } = selection
      const paraStart = $from.start()
      const beforeText = view.state.doc.textBetween(paraStart, $from.pos, '\n', (leaf) =>
        leaf.type.name === 'softBreak' ? '\n' : '',
      )
      const trigger = detectReferenceTrigger(beforeText)
      if (!trigger) {
        setPicker(undefined)
        return
      }
      const fromPos = paraStart + trigger.fromOffset
      const coords = view.coordsAtPos($from.pos)
      setPicker((prev) => ({
        x: Math.max(12, Math.min(window.innerWidth - 310, coords.left)),
        y: Math.min(window.innerHeight - 220, coords.bottom + 6),
        fromPos,
        toPos: $from.pos,
        trigger,
        selected: prev && prev.trigger.query === trigger.query ? prev.selected : 0,
      }))
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.isComposing || e.keyCode === 229 || view.composing) return
      if (e.altKey && e.key.toLowerCase() === 'r' && view.hasFocus()) {
        e.preventDefault()
        const { from } = view.state.selection
        view.dispatch(view.state.tr.insertText('@', from, from))
        return
      }
      if (!picker || candidates.length === 0) return
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        e.stopPropagation()
        setPicker((p) => (p ? { ...p, selected: (p.selected + 1) % candidates.length } : p))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        e.stopPropagation()
        setPicker((p) =>
          p ? { ...p, selected: (p.selected - 1 + candidates.length) % candidates.length } : p,
        )
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        const chosen = candidates[Math.min(picker.selected, candidates.length - 1)]
        if (chosen) insertCandidate(chosen.index)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setPicker(undefined)
      }
    }

    const onCompStart = () => setPicker(undefined)
    const onCompEnd = () => requestAnimationFrame(updatePicker)
    const onBlur = () => setTimeout(() => setPicker(undefined), 150)

    editor.on('selectionUpdate', updatePicker)
    editor.on('update', updatePicker)
    editor.on('blur', onBlur)
    view.dom.addEventListener('compositionstart', onCompStart)
    view.dom.addEventListener('compositionend', onCompEnd)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      editor.off('selectionUpdate', updatePicker)
      editor.off('update', updatePicker)
      editor.off('blur', onBlur)
      view.dom.removeEventListener('compositionstart', onCompStart)
      view.dom.removeEventListener('compositionend', onCompEnd)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [editor, entries, picker, candidates])

  const item = peek && entries[peek.index]
  const kind = item ? kindOf(item) : 'canon'
  const activeVariant = item?.variants?.[peek?.variantIdx ?? 0]
  const firstData = item?.dataBindings?.[0]
  const temporalSnap = useMemo(() => {
    if (!item || !currentChapter) return undefined
    const hasTimeline = Boolean(item.timeline?.length)
    const hasThreads = Boolean(foreshadowingItems?.length)
    if (!hasTimeline && !hasThreads) return undefined
    const snap = resolveEntityAtPoint({
      entry: item,
      chapter: currentChapter,
      allChapters: allChapters?.length ? allChapters : [currentChapter],
      currentBranch,
      foreshadowingItems,
      allEntries: entries,
    })
    const hasAnyContent =
      Object.keys(snap.currentState).length > 0 ||
      snap.items.length > 0 ||
      snap.knowledge.length > 0 ||
      snap.openForeshadowing.length > 0 ||
      snap.hiddenFutureCount > 0 ||
      snap.hiddenBranchCount > 0 ||
      snap.unverifiedEvents.length > 0
    return hasAnyContent ? snap : undefined
  }, [item, currentChapter, allChapters, currentBranch, foreshadowingItems, entries])

  return (
    <>
      {picker && candidates.length > 0 && (
        <div
          className="ref-picker"
          role="listbox"
          aria-label="插入词条或原典引用"
          style={{ left: picker.x, top: picker.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {candidates.map(({ entry, index }, idx) => (
            <button
              key={entry.id ?? entry.name}
              role="option"
              aria-selected={idx === picker.selected}
              className={idx === picker.selected ? 'active' : ''}
              onMouseEnter={() => setPicker((p) => (p ? { ...p, selected: idx } : p))}
              onClick={() => insertCandidate(index)}
            >
              <strong>{entry.name}</strong>
              {entry.originalTerm && <em className="orig">{entry.originalTerm}</em>}
              <small>{entry.kind}</small>
            </button>
          ))}
        </div>
      )}

      {peek && item && hoverEnabled && (
        <aside
          ref={cardRef}
          className={'definition ref-' + kind + (peek.up ? ' is-up' : ' is-down')}
          role="dialog"
          aria-label={item.name}
          style={{
            left: peek.x,
            top: peek.top,
            bottom: peek.bottom,
          }}
          onMouseEnter={() => {
            hoveringCard.current = true
            clearTimeout(hideTimer.current)
            hideTimer.current = 0
          }}
          onMouseLeave={(e) => {
            hoveringCard.current = false
            const related = e.relatedTarget
            if (related instanceof Element && related.closest('[data-entry]') === activeSpanRef.current) {
              return
            }
            clearTimeout(hideTimer.current)
            hideTimer.current = window.setTimeout(() => {
              hideTimer.current = 0
              if (!hoveringCard.current && !hoveringAnchor.current) {
                activeSpanRef.current = null
                setPeek(undefined)
              }
            }, 260)
          }}
        >
          <header>
            {kind === 'person' ? (
              <Person />
            ) : kind === 'thread' ? (
              <Flag />
            ) : kind === 'data' ? (
              <Data />
            ) : (
              <BookOpenText />
            )}
            <strong>{item.name}</strong>
            <span>{item.kind}</span>
            {item.id && item.id !== item.name && <small className="def-id">#{item.id}</small>}
          </header>
          {peek.candidates && peek.candidates.length > 1 && (
            <div className="def-homonyms" role="group" aria-label="同名词条切换">
              <small>同名 {peek.candidates.length} 项：</small>
              {peek.candidates.map((candIdx) => {
                const cand = entries[candIdx]
                if (!cand) return null
                return (
                  <button
                    key={candIdx}
                    aria-pressed={candIdx === peek.index}
                    onClick={() => setPeek({ ...peek, index: candIdx, variantIdx: 0 })}
                  >
                    {cand.id && cand.id !== cand.name ? cand.id : cand.summary.slice(0, 10) || cand.kind}
                  </button>
                )
              })}
            </div>
          )}
          {item.originalTerm && <div className="def-orig">{item.originalTerm}</div>}
          <p className="def-summary">{item.summary}</p>

          {temporalSnap && (
            <div className="def-temporal" aria-label="当时故事时间档案">
              <div className="def-temporal-head">
                <span>
                  故事时间 {temporalSnap.storyTime}
                  {temporalSnap.storyTimeLabel ? ` · ${temporalSnap.storyTimeLabel}` : ''}
                </span>
                {temporalSnap.isFlashback && <em className="ref-tag ambiguous">倒叙</em>}
                <small>{temporalSnap.branch === 'main' ? '主线' : temporalSnap.branch}</small>
              </div>
              {Object.keys(temporalSnap.currentState).length > 0 && (
                <div className="def-state-pills">
                  {Object.entries(temporalSnap.currentState).map(([sk, sv]) => (
                    <span key={sk} className="def-state-pill">
                      {sk}：{sv}
                    </span>
                  ))}
                </div>
              )}
              {temporalSnap.items.length > 0 && (
                <p className="def-temporal-line">
                  <b>所持物品：</b>
                  {temporalSnap.items.map((it) => it.summary).join('；')}
                </p>
              )}
              {temporalSnap.knowledge.length > 0 && (
                <p className="def-temporal-line">
                  <b>当时已知：</b>
                  {temporalSnap.knowledge.map((k) => k.summary).join('；')}
                </p>
              )}
              {temporalSnap.openForeshadowing.length > 0 && (
                <p className="def-temporal-line">
                  <b>未回收伏笔：</b>
                  {temporalSnap.openForeshadowing.map((f) => f.title).join('、')}
                </p>
              )}
              {(temporalSnap.hiddenFutureCount > 0 ||
                temporalSnap.hiddenBranchCount > 0 ||
                temporalSnap.unverifiedEvents.length > 0) && (
                <div className="def-temporal-mask">
                  {temporalSnap.hiddenFutureCount > 0 && (
                    <span>已屏蔽后续 {temporalSnap.hiddenFutureCount} 条</span>
                  )}
                  {temporalSnap.hiddenBranchCount > 0 && (
                    <span>已隔离他线 {temporalSnap.hiddenBranchCount} 条</span>
                  )}
                  {temporalSnap.unverifiedEvents.length > 0 && (
                    <span>待核实 {temporalSnap.unverifiedEvents.length} 条</span>
                  )}
                </div>
              )}
            </div>
          )}

          {item.variants && item.variants.length > 0 ? (
            <div className="def-variants">
              <div className="def-var-tabs">
                {item.variants.map((v, idx) => (
                  <button
                    key={v.id}
                    aria-pressed={idx === peek.variantIdx}
                    onClick={() => setPeek({ ...peek, variantIdx: idx })}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
              <p className="def-body">{activeVariant?.text}</p>
            </div>
          ) : (
            <p className="def-body">{item.detail}</p>
          )}

          {firstData && (
            <div className="def-data">
              <span>实盘值</span>
              <strong>
                {firstData.liveValue ?? firstData.value ?? '待读取'}
                {firstData.unit ? ' ' + firstData.unit : ''}
              </strong>
              <small>{firstData.file}</small>
            </div>
          )}

          <footer className="def-actions">
            <button
              onClick={() => {
                const vId = activeVariant?.id
                const idx = peek.index
                hoveringCard.current = false
                hoveringAnchor.current = false
                activeSpanRef.current = null
                setPeek(undefined)
                openTray(idx, 'versions', vId)
              }}
            >
              <PanelBottom />
              展开考据
            </button>
            <button
              onClick={() => {
                const idx = peek.index
                hoveringCard.current = false
                hoveringAnchor.current = false
                activeSpanRef.current = null
                setPeek(undefined)
                openTray(idx, 'references')
              }}
            >
              <GitBranch />
              反查引用
            </button>
            {temporalSnap && (
              <button
                onClick={() => {
                  const idx = peek.index
                  hoveringCard.current = false
                  hoveringAnchor.current = false
                  activeSpanRef.current = null
                  setPeek(undefined)
                  openTray(idx, 'timeline')
                }}
              >
                <History />
                时点档案
              </button>
            )}
            {openBeside && (
              <button
                onClick={() => {
                  const idx = peek.index
                  hoveringCard.current = false
                  hoveringAnchor.current = false
                  activeSpanRef.current = null
                  setPeek(undefined)
                  openBeside(idx)
                }}
              >
                编辑设定卡
                <ArrowUpRight />
              </button>
            )}
          </footer>
        </aside>
      )}
    </>
  )
}
