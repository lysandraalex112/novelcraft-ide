import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import {
  deleteBackwardAt,
  deleteForwardAt,
  detectTextStyleAtCursor,
  getRowAtPath,
  insertAccentAt,
  insertAtomsAt,
  insertBigOpAt,
  insertDelimAt,
  insertFractionAt,
  insertMatrixAt,
  insertScriptAt,
  insertSqrtAt,
  insertTypedTextAt,
  insertUnitAt,
  makeSymbolAtom,
  moveCursorLeft,
  moveCursorRight,
  moveCursorTab,
  moveCursorVertical,
  parseLatexToAst,
  renderLatexToMathML,
  sameMathPath,
  serializeAstToLatex,
  type AccentCmd,
  type MathAtom,
  type MathCursor,
  type MathEditResult,
  type MathPath,
  type MathRow,
  type TextStyle,
} from '../../core/src/browser'
import { Check, Delete, Source, X } from './symbols'
import { useTokenPosition, type TokenAnchor } from './useTokenPosition'

type FormulaStep = MathEditResult & { source: string }

export type FormulaEditorTarget = TokenAnchor & {
  tex: string
  display: boolean
  isNew?: boolean
}

type PaletteTab = 'struct' | 'greek' | 'ops' | 'units'

const GREEK_KEYS: Array<{ cmd: string; glyph: string; title: string }> = [
  { cmd: 'alpha', glyph: 'α', title: 'alpha' },
  { cmd: 'beta', glyph: 'β', title: 'beta' },
  { cmd: 'gamma', glyph: 'γ', title: 'gamma' },
  { cmd: 'delta', glyph: 'δ', title: 'delta' },
  { cmd: 'varepsilon', glyph: 'ε', title: 'epsilon' },
  { cmd: 'theta', glyph: 'θ', title: 'theta' },
  { cmd: 'lambda', glyph: 'λ', title: 'lambda' },
  { cmd: 'mu', glyph: 'μ', title: 'mu' },
  { cmd: 'nu', glyph: 'ν', title: 'nu' },
  { cmd: 'pi', glyph: 'π', title: 'pi' },
  { cmd: 'rho', glyph: 'ρ', title: 'rho' },
  { cmd: 'sigma', glyph: 'σ', title: 'sigma' },
  { cmd: 'tau', glyph: 'τ', title: 'tau' },
  { cmd: 'varphi', glyph: 'φ', title: 'phi' },
  { cmd: 'chi', glyph: 'χ', title: 'chi' },
  { cmd: 'psi', glyph: 'ψ', title: 'psi' },
  { cmd: 'omega', glyph: 'ω', title: 'omega' },
  { cmd: 'Gamma', glyph: 'Γ', title: 'Gamma' },
  { cmd: 'Delta', glyph: 'Δ', title: 'Delta' },
  { cmd: 'Theta', glyph: 'Θ', title: 'Theta' },
  { cmd: 'Lambda', glyph: 'Λ', title: 'Lambda' },
  { cmd: 'Pi', glyph: 'Π', title: 'Pi' },
  { cmd: 'Sigma', glyph: 'Σ', title: 'Sigma' },
  { cmd: 'Phi', glyph: 'Φ', title: 'Phi' },
  { cmd: 'Psi', glyph: 'Ψ', title: 'Psi' },
  { cmd: 'Omega', glyph: 'Ω', title: 'Omega' },
]

const OP_KEYS: Array<{ label: string; cmd?: string; char?: string; title: string }> = [
  { label: '=', char: '=', title: '等于' },
  { label: '+', char: '+', title: '加' },
  { label: '−', char: '-', title: '减' },
  { label: '×', cmd: 'times', title: '乘' },
  { label: '·', cmd: 'cdot', title: '点乘' },
  { label: '÷', cmd: 'div', title: '除' },
  { label: '±', cmd: 'pm', title: '正负' },
  { label: '≠', cmd: 'neq', title: '不等于' },
  { label: '≈', cmd: 'approx', title: '约等于' },
  { label: '≡', cmd: 'equiv', title: '恒等于' },
  { label: '≤', cmd: 'leq', title: '小于等于' },
  { label: '≥', cmd: 'geq', title: '大于等于' },
  { label: '∝', cmd: 'propto', title: '正比于' },
  { label: '→', cmd: 'to', title: '趋于 / 推出' },
  { label: '↔', cmd: 'leftrightarrow', title: '双向箭头' },
  { label: '⇒', cmd: 'Rightarrow', title: '蕴含' },
  { label: '⇔', cmd: 'Leftrightarrow', title: '当且仅当' },
  { label: '∂', cmd: 'partial', title: '偏导' },
  { label: '∇', cmd: 'nabla', title: '梯度 / 散度' },
  { label: '∞', cmd: 'infty', title: '无穷' },
  { label: '∀', cmd: 'forall', title: '全称量词' },
  { label: '∃', cmd: 'exists', title: '存在量词' },
  { label: '¬', cmd: 'neg', title: '逻辑非' },
  { label: '∧', cmd: 'land', title: '逻辑与' },
  { label: '∨', cmd: 'lor', title: '逻辑或' },
  { label: '⊢', cmd: 'vdash', title: '可推导出' },
  { label: '⊨', cmd: 'models', title: '语义蕴含' },
  { label: '∈', cmd: 'in', title: '属于' },
  { label: '∉', cmd: 'notin', title: '不属于' },
  { label: '⊂', cmd: 'subset', title: '子集' },
  { label: '⊆', cmd: 'subseteq', title: '包含于' },
  { label: '∪', cmd: 'cup', title: '并集' },
  { label: '∩', cmd: 'cap', title: '交集' },
  { label: '∅', cmd: 'emptyset', title: '空集' },
]

const UNIT_KEYS = ['eV', 'K', '°', 'nm', 'Å', 'cm⁻¹', 'mol', 'Pa', 'GPa', 'Hz', 's', 'V', 'mA']

const ACCENT_GLYPHS: Record<AccentCmd, string> = {
  hat: '^',
  bar: '¯',
  vec: '→',
  tilde: '~',
  dot: '˙',
  ddot: '¨',
  overline: '¯',
  underline: '_',
}

function charDisplay(ch: string): string {
  if (ch === '-') return '−'
  if (ch === "'") return '′'
  return ch
}

function charClass(value: string, style: TextStyle = 'math'): string {
  if (style === 'text') return 'mf-char mf-text'
  if (style === 'bold') return 'mf-char mf-bold'
  if (style === 'cal') return 'mf-char mf-cal'
  if (style === 'bb') return 'mf-char mf-bb'
  if (value === '=' || value === '+' || value === '-' || value === '<' || value === '>') {
    return 'mf-char mf-op'
  }
  if (/[A-Za-z]/.test(value)) return 'mf-char mf-var'
  return 'mf-char mf-num'
}

export function FormulaEditor({
  target,
  onApply,
  onDelete,
  onCancel,
}: {
  target: FormulaEditorTarget
  onApply(nextTex: string, display: boolean): void
  onDelete?(): void
  onCancel(): void
}) {
  const initialAst = useMemo(() => parseLatexToAst(target.tex), [target.tex])
  const [root, setRoot] = useState<MathRow>(initialAst)
  const [cursor, setCursor] = useState<MathCursor>(() => ({ path: [], offset: initialAst.length }))
  const [display, setDisplay] = useState(target.display)
  const [tab, setTab] = useState<PaletteTab>('struct')
  const [showSource, setShowSource] = useState(false)
  const [sourceDraft, setSourceDraft] = useState(target.tex)
  const [styleOverride, setStyleOverride] = useState<TextStyle | null>(null)
  const [dirty, setDirty] = useState(Boolean(target.isNew))

  const cardRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const composingRef = useRef(false)
  const undoStack = useRef<FormulaStep[]>([])
  const redoStack = useRef<FormulaStep[]>([])

  const detectedStyle = useMemo(() => detectTextStyleAtCursor(root, cursor), [root, cursor])
  const activeStyle: TextStyle = styleOverride ?? detectedStyle

  const pos = useTokenPosition(cardRef, target, 10)

  useEffect(() => {
    if (!showSource) {
      inputRef.current?.focus({ preventScroll: true })
    }
  }, [showSource])

  // Close & commit when clicking outside popover
  const latestCommitRef = useRef<() => void>(() => {})
  latestCommitRef.current = () => commit()

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (cardRef.current && e.target instanceof Node && cardRef.current.contains(e.target)) return
      latestCommitRef.current()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [])

  function applyEdit(next: MathEditResult) {
    undoStack.current.push({ root, cursor, source: sourceDraft })
    if (undoStack.current.length > 60) undoStack.current.shift()
    redoStack.current = []
    // Only a visual edit warrants regenerating LaTeX from the tree.
    setSourceDraft(serializeAstToLatex(next.root))
    setRoot(next.root)
    setCursor(next.cursor)
    setDirty(true)
    inputRef.current?.focus({ preventScroll: true })
  }

  function moveTo(nextCursor: MathCursor) {
    setCursor(nextCursor)
    setStyleOverride(null)
    inputRef.current?.focus({ preventScroll: true })
  }

  function commit() {
    const finalTex = sourceDraft.trim()
    if (!dirty && display === target.display) {
      onCancel()
      return
    }
    if (!finalTex) {
      onCancel()
      return
    }
    onApply(finalTex, display)
  }

  function handleUndo() {
    const prev = undoStack.current.pop()
    if (!prev) return
    redoStack.current.push({ root, cursor, source: sourceDraft })
    setSourceDraft(prev.source)
    setRoot(prev.root)
    setCursor(prev.cursor)
    setDirty(true)
  }

  function handleRedo() {
    const next = redoStack.current.pop()
    if (!next) return
    undoStack.current.push({ root, cursor, source: sourceDraft })
    setSourceDraft(next.source)
    setRoot(next.root)
    setCursor(next.cursor)
    setDirty(true)
  }

  function handleKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) return

    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey || cursor.path.length === 0) {
        commit()
      } else {
        moveTo(moveCursorTab(root, cursor, false))
      }
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) handleRedo()
      else handleUndo()
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      handleRedo()
      return
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      moveTo(moveCursorLeft(root, cursor))
      return
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      moveTo(moveCursorRight(root, cursor))
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      moveTo(moveCursorVertical(root, cursor, 'up'))
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      moveTo(moveCursorVertical(root, cursor, 'down'))
      return
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      moveTo(moveCursorTab(root, cursor, e.shiftKey))
      return
    }
    if (e.key === 'Home') {
      e.preventDefault()
      moveTo({ path: cursor.path, offset: 0 })
      return
    }
    if (e.key === 'End') {
      e.preventDefault()
      const row = getRowAtPath(root, cursor.path)
      moveTo({ path: cursor.path, offset: row?.length ?? 0 })
      return
    }
    if (e.key === 'Backspace') {
      e.preventDefault()
      applyEdit(deleteBackwardAt(root, cursor))
      return
    }
    if (e.key === 'Delete') {
      e.preventDefault()
      applyEdit(deleteForwardAt(root, cursor))
      return
    }
  }

  function flushInputValue(val: string) {
    if (!val) return
    applyEdit(insertTypedTextAt(root, cursor, val, styleOverride ?? undefined))
  }

  function clickAtom(e: ReactMouseEvent, path: MathPath, atomIndex: number) {
    e.stopPropagation()
    e.preventDefault()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const after = e.clientX >= rect.left + rect.width / 2
    moveTo({ path, offset: after ? atomIndex + 1 : atomIndex })
  }

  function clickRow(e: ReactMouseEvent, path: MathPath, rowLen: number) {
    e.stopPropagation()
    e.preventDefault()
    moveTo({ path, offset: rowLen })
  }

  function renderRow(row: MathRow, path: MathPath, placeholder?: string) {
    const isActiveRow = sameMathPath(cursor.path, path)
    return (
      <span
        className={
          'mf-row' +
          (row.length === 0 ? ' is-empty' : '') +
          (isActiveRow ? ' is-active' : '')
        }
        onMouseDown={(e) => clickRow(e, path, row.length)}
      >
        {row.length === 0 && (
          <span className="mf-slot-empty" aria-hidden="true">
            {isActiveRow ? <span className="mf-caret" /> : (placeholder ?? '')}
          </span>
        )}
        {row.map((atom, idx) => (
          <span key={atom.id} className="mf-item-wrap">
            {isActiveRow && cursor.offset === idx && <span className="mf-caret" />}
            {renderAtom(atom, path, idx)}
          </span>
        ))}
        {row.length > 0 && isActiveRow && cursor.offset === row.length && (
          <span className="mf-caret" />
        )}
      </span>
    )
  }

  function renderAtom(atom: MathAtom, path: MathPath, idx: number) {
    switch (atom.kind) {
      case 'char':
        return (
          <span
            className={charClass(atom.value, atom.style)}
            onMouseDown={(e) => clickAtom(e, path, idx)}
          >
            {charDisplay(atom.value)}
          </span>
        )
      case 'symbol':
        return (
          <span
            className={
              'mf-sym' +
              (atom.category === 'rel' || atom.category === 'op' ? ' mf-op' : '') +
              (atom.category === 'fn' ? ' mf-fn' : '')
            }
            onMouseDown={(e) => clickAtom(e, path, idx)}
          >
            {atom.glyph}
          </span>
        )
      case 'space':
        return (
          <span
            className="mf-space"
            data-space={atom.cmd}
            onMouseDown={(e) => clickAtom(e, path, idx)}
          >
            &#8201;
          </span>
        )
      case 'script':
        return (
          <span className="mf-script">
            <span className="mf-base">{renderRow(atom.base, [...path, { atomIndex: idx, slot: 'base' }])}</span>
            <span className="mf-scripts">
              {atom.sup !== undefined && (
                <span className="mf-sup">{renderRow(atom.sup, [...path, { atomIndex: idx, slot: 'sup' }])}</span>
              )}
              {atom.sub !== undefined && (
                <span className="mf-sub">{renderRow(atom.sub, [...path, { atomIndex: idx, slot: 'sub' }])}</span>
              )}
            </span>
          </span>
        )
      case 'frac':
        return (
          <span className="mf-frac">
            <span className="mf-frac-num">
              {renderRow(atom.num, [...path, { atomIndex: idx, slot: 'num' }])}
            </span>
            <span className="mf-frac-bar" />
            <span className="mf-frac-den">
              {renderRow(atom.den, [...path, { atomIndex: idx, slot: 'den' }])}
            </span>
          </span>
        )
      case 'sqrt':
        return (
          <span className="mf-sqrt">
            {atom.index !== undefined && (
              <span className="mf-sqrt-idx">
                {renderRow(atom.index, [...path, { atomIndex: idx, slot: 'index' }])}
              </span>
            )}
            <span className="mf-sqrt-rad" aria-hidden="true">
              √
            </span>
            <span className="mf-sqrt-body">
              {renderRow(atom.body, [...path, { atomIndex: idx, slot: 'body' }])}
            </span>
          </span>
        )
      case 'accent':
        return (
          <span className={'mf-accent' + (atom.cmd === 'underline' ? ' is-under' : '')}>
            {atom.cmd !== 'underline' && (
              <span className="mf-accent-mark" aria-hidden="true">
                {ACCENT_GLYPHS[atom.cmd]}
              </span>
            )}
            <span className="mf-accent-body">
              {renderRow(atom.body, [...path, { atomIndex: idx, slot: 'body' }])}
            </span>
          </span>
        )
      case 'bigop':
        return (
          <span className="mf-bigop">
            {atom.upper !== undefined && (
              <span className="mf-bigop-lim">
                {renderRow(atom.upper, [...path, { atomIndex: idx, slot: 'upper' }])}
              </span>
            )}
            <span
              className={'mf-bigop-glyph' + (atom.cmd === 'lim' ? ' is-word' : '')}
              onMouseDown={(e) => clickAtom(e, path, idx)}
            >
              {atom.glyph}
            </span>
            {atom.lower !== undefined && (
              <span className="mf-bigop-lim">
                {renderRow(atom.lower, [...path, { atomIndex: idx, slot: 'lower' }])}
              </span>
            )}
          </span>
        )
      case 'delim':
        return (
          <span className="mf-delim">
            {atom.left && (
              <span className="mf-delim-br" onMouseDown={(e) => clickAtom(e, path, idx)}>
                {atom.left}
              </span>
            )}
            <span className="mf-delim-body">
              {renderRow(atom.body, [...path, { atomIndex: idx, slot: 'body' }])}
            </span>
            {atom.right && (
              <span className="mf-delim-br" onMouseDown={(e) => clickAtom(e, path, idx)}>
                {atom.right}
              </span>
            )}
          </span>
        )
      case 'matrix': {
        const leftBr =
          atom.env === 'pmatrix'
            ? '('
            : atom.env === 'bmatrix'
              ? '['
              : atom.env === 'vmatrix'
                ? '|'
                : atom.env === 'cases'
                  ? '{'
                  : ''
        const rightBr =
          atom.env === 'pmatrix'
            ? ')'
            : atom.env === 'bmatrix'
              ? ']'
              : atom.env === 'vmatrix'
                ? '|'
                : ''
        const colCount = Math.max(1, ...atom.rows.map((r) => r.length))
        return (
          <span className="mf-matrix-wrap">
            {leftBr && <span className="mf-delim-br">{leftBr}</span>}
            <span
              className="mf-matrix-grid"
              style={{ gridTemplateColumns: `repeat(${colCount}, auto)` }}
            >
              {atom.rows.map((r, ri) =>
                r.map((cell, ci) => (
                  <span key={`${ri}-${ci}`} className="mf-matrix-cell">
                    {renderRow(cell, [...path, { atomIndex: idx, slot: 'cell', row: ri, col: ci }])}
                  </span>
                )),
              )}
            </span>
            {rightBr && <span className="mf-delim-br">{rightBr}</span>}
          </span>
        )
      }
      case 'raw':
        return (
          <span
            className="mf-raw"
            title={atom.tex}
            onMouseDown={(e) => clickAtom(e, path, idx)}
            dangerouslySetInnerHTML={{ __html: renderLatexToMathML(atom.tex, false) || atom.tex }}
          />
        )
    }
  }

  return (
    <div
      ref={cardRef}
      className="formula-popover"
      role="dialog"
      aria-label="可视化公式编辑"
      style={{ left: pos.left, top: pos.top }}
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).tagName !== 'INPUT') {
          e.preventDefault()
          if (!showSource) inputRef.current?.focus({ preventScroll: true })
        }
      }}
    >
      {/* Visual WYSIWYG formula canvas */}
      <div
        className={'formula-stage' + (display ? ' is-display' : '')}
        onMouseDown={(e) => {
          e.preventDefault()
          moveTo({ path: [], offset: root.length })
        }}
      >
        <input
          ref={inputRef}
          className="mf-hidden-input"
          aria-label="公式可视化输入"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          onKeyDown={handleKeyDown}
          onCompositionStart={() => {
            composingRef.current = true
          }}
          onCompositionEnd={(e) => {
            composingRef.current = false
            const val = e.currentTarget.value
            e.currentTarget.value = ''
            flushInputValue(val)
          }}
          onInput={(e) => {
            if (composingRef.current) return
            const val = e.currentTarget.value
            e.currentTarget.value = ''
            flushInputValue(val)
          }}
        />
        <div className="mf-canvas" role="presentation">
          {renderRow(root, [], '点击或直接输入公式')}
        </div>
      </div>

      {/* Category tabs & compact visual symbol/structure keypad */}
      <div className="formula-palette-head">
        <div className="formula-tabs" role="tablist">
          {(
            [
              ['struct', '结构'],
              ['greek', '希腊'],
              ['ops', '符号'],
              ['units', '单位'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="formula-style-btn"
          aria-pressed={activeStyle === 'text'}
          title="切换正体文本 / 斜体数学变量（用于下标文字与单位）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setStyleOverride(activeStyle === 'text' ? 'math' : 'text')
            inputRef.current?.focus({ preventScroll: true })
          }}
        >
          {activeStyle === 'text' ? '正体' : '斜体'}
        </button>
      </div>

      <div className="formula-keys">
        {tab === 'struct' && (
          <>
            <button type="button" title="下标 (快捷键 _)" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertScriptAt(root, cursor, 'sub'))}>
              x<sub>n</sub>
            </button>
            <button type="button" title="上标 (快捷键 ^)" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertScriptAt(root, cursor, 'sup'))}>
              x<sup>n</sup>
            </button>
            <button type="button" title="上下标" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertScriptAt(root, cursor, 'both'))}>
              x<sub>n</sub><sup>m</sup>
            </button>
            <button type="button" title="分式 (快捷键 /)" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertFractionAt(root, cursor, true))}>
              a/b
            </button>
            <button type="button" title="平方根" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertSqrtAt(root, cursor, false))}>
              √x
            </button>
            <button type="button" title="n 次方根" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertSqrtAt(root, cursor, true))}>
              <sup>n</sup>√x
            </button>
            <button type="button" title="求和" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertBigOpAt(root, cursor, 'sum', true))}>
              ∑
            </button>
            <button type="button" title="积分" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertBigOpAt(root, cursor, 'int', true))}>
              ∫
            </button>
            <button type="button" title="极限" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertBigOpAt(root, cursor, 'lim', true))}>
              lim
            </button>
            <button type="button" title="自适应圆括号" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertDelimAt(root, cursor, '(', ')'))}>
              ( )
            </button>
            <button type="button" title="尖括号 / 态矢" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertDelimAt(root, cursor, '⟨', '⟩'))}>
              ⟨ ⟩
            </button>
            <button type="button" title="向量箭头" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertAccentAt(root, cursor, 'vec'))}>
              x⃗
            </button>
            <button type="button" title="上划线 / 均值" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertAccentAt(root, cursor, 'bar'))}>
              x̄
            </button>
            <button type="button" title="算符帽" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertAccentAt(root, cursor, 'hat'))}>
              x̂
            </button>
            <button type="button" title="2×2 矩阵" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertMatrixAt(root, cursor, 'pmatrix', 2, 2))}>
              矩阵
            </button>
            <button type="button" title="分段函数" onMouseDown={(e) => e.preventDefault()} onClick={() => applyEdit(insertMatrixAt(root, cursor, 'cases', 2, 2))}>
              分段
            </button>
          </>
        )}
        {tab === 'greek' &&
          GREEK_KEYS.map((g) => (
            <button
              key={g.cmd}
              type="button"
              title={g.title}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyEdit(insertAtomsAt(root, cursor, [makeSymbolAtom(g.cmd)]))}
            >
              {g.glyph}
            </button>
          ))}
        {tab === 'ops' &&
          OP_KEYS.map((op) => (
            <button
              key={op.label}
              type="button"
              title={op.title}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() =>
                applyEdit(
                  op.cmd
                    ? insertAtomsAt(root, cursor, [makeSymbolAtom(op.cmd)])
                    : insertTypedTextAt(root, cursor, op.char ?? '', 'math'),
                )
              }
            >
              {op.label}
            </button>
          ))}
        {tab === 'units' &&
          UNIT_KEYS.map((u) => (
            <button
              key={u}
              type="button"
              className="formula-unit-key"
              title={`插入单位 ${u}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyEdit(insertUnitAt(root, cursor, u))}
            >
              {u}
            </button>
          ))}
      </div>

      {/* Optional power-user LaTeX source toggle (hidden by default) */}
      {showSource && (
        <div className="formula-source-row">
          <textarea
            rows={Math.min(5, sourceDraft.split('\n').length)}
            wrap="off"
            spellCheck={false}
            aria-label="LaTeX 源码"
            value={sourceDraft}
            onChange={(e) => {
              const val = e.target.value
              setSourceDraft(val)
              redoStack.current = []
              const parsed = parseLatexToAst(val)
              setRoot(parsed)
              setCursor({ path: [], offset: parsed.length })
              setDirty(true)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                commit()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                onCancel()
              }
            }}
            placeholder="可选：直接粘贴或修改 LaTeX 源码"
          />
        </div>
      )}

      {/* Calm Material 3 footer */}
      <div className="formula-footer">
        <div className="formula-mode-seg" role="group" aria-label="公式排版方式">
          <button
            type="button"
            aria-pressed={!display}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setDisplay(false)
              setDirty(true)
            }}
          >
            行内
          </button>
          <button
            type="button"
            aria-pressed={display}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setDisplay(true)
              setDirty(true)
            }}
          >
            居中
          </button>
        </div>

        <div className="formula-footer-actions">
          <button
            type="button"
            className="formula-source-toggle"
            aria-pressed={showSource}
            title="展开或收起底层 LaTeX 源码（默认隐藏）"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setShowSource(v => !v)}
          >
            <Source />
            <span>源码</span>
          </button>
          {!target.isNew && onDelete && (
            <button
              type="button"
              className="formula-delete-btn"
              title="删除此公式"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onDelete}
            >
              <Delete />
            </button>
          )}
          <button
            type="button"
            title="取消 (Esc)"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onCancel}
          >
            <X />
          </button>
          <button
            type="button"
            className="primary formula-done-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={commit}
          >
            <Check />
            完成
          </button>
        </div>
      </div>
    </div>
  )
}
