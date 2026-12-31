/**
 * Zero-dependency Visual Math AST parser, serializer, and cursor-based editing engine.
 * Enables true WYSIWYG formula editing (clicking into subscripts, superscripts, fractions,
 * roots, big operators, delimiters, and matrices without writing raw LaTeX) while
 * serializing 1:1 back to clean, idiomatic LaTeX in Markdown.
 */

export type TextStyle = 'math' | 'text' | 'bold' | 'cal' | 'bb'

export type SpaceCmd = ',' | ':' | ';' | 'quad' | 'qquad' | ' '

export type AccentCmd =
  | 'hat'
  | 'bar'
  | 'vec'
  | 'tilde'
  | 'dot'
  | 'ddot'
  | 'overline'
  | 'underline'

export type BigOpCmd = 'sum' | 'prod' | 'int' | 'iint' | 'oint' | 'lim'

export type MatrixEnv = 'pmatrix' | 'bmatrix' | 'vmatrix' | 'cases' | 'aligned'

export type MathRow = MathAtom[]

export type MathAtom =
  | { id: string; kind: 'char'; value: string; style?: TextStyle }
  | { id: string; kind: 'symbol'; cmd: string; glyph: string; category: 'greek' | 'op' | 'fn' | 'rel' }
  | { id: string; kind: 'space'; cmd: SpaceCmd }
  | { id: string; kind: 'script'; base: MathRow; sub?: MathRow; sup?: MathRow }
  | { id: string; kind: 'frac'; num: MathRow; den: MathRow }
  | { id: string; kind: 'sqrt'; body: MathRow; index?: MathRow }
  | { id: string; kind: 'accent'; cmd: AccentCmd; body: MathRow }
  | { id: string; kind: 'bigop'; cmd: BigOpCmd; glyph: string; lower?: MathRow; upper?: MathRow }
  | { id: string; kind: 'delim'; left: string; right: string; body: MathRow }
  | { id: string; kind: 'matrix'; env: MatrixEnv; rows: MathRow[][] }
  | { id: string; kind: 'raw'; tex: string }

export type SlotKey =
  | 'base'
  | 'sub'
  | 'sup'
  | 'num'
  | 'den'
  | 'body'
  | 'index'
  | 'lower'
  | 'upper'

export type SlotStep =
  | { atomIndex: number; slot: SlotKey }
  | { atomIndex: number; slot: 'cell'; row: number; col: number }

export type MathPath = SlotStep[]

export interface MathCursor {
  path: MathPath
  offset: number
}

export interface MathEditResult {
  root: MathRow
  cursor: MathCursor
}

let idCounter = 1
export function nextAtomId(): string {
  return `m${idCounter++}`
}

export const MATH_SYMBOLS: Record<
  string,
  { glyph: string; category: 'greek' | 'op' | 'fn' | 'rel' }
> = {
  // Lowercase Greek
  alpha: { glyph: 'α', category: 'greek' },
  beta: { glyph: 'β', category: 'greek' },
  gamma: { glyph: 'γ', category: 'greek' },
  delta: { glyph: 'δ', category: 'greek' },
  epsilon: { glyph: 'ϵ', category: 'greek' },
  varepsilon: { glyph: 'ε', category: 'greek' },
  zeta: { glyph: 'ζ', category: 'greek' },
  eta: { glyph: 'η', category: 'greek' },
  theta: { glyph: 'θ', category: 'greek' },
  vartheta: { glyph: 'ϑ', category: 'greek' },
  iota: { glyph: 'ι', category: 'greek' },
  kappa: { glyph: 'κ', category: 'greek' },
  lambda: { glyph: 'λ', category: 'greek' },
  mu: { glyph: 'μ', category: 'greek' },
  nu: { glyph: 'ν', category: 'greek' },
  xi: { glyph: 'ξ', category: 'greek' },
  pi: { glyph: 'π', category: 'greek' },
  rho: { glyph: 'ρ', category: 'greek' },
  sigma: { glyph: 'σ', category: 'greek' },
  tau: { glyph: 'τ', category: 'greek' },
  upsilon: { glyph: 'υ', category: 'greek' },
  phi: { glyph: 'ϕ', category: 'greek' },
  varphi: { glyph: 'φ', category: 'greek' },
  chi: { glyph: 'χ', category: 'greek' },
  psi: { glyph: 'ψ', category: 'greek' },
  omega: { glyph: 'ω', category: 'greek' },
  // Uppercase Greek
  Gamma: { glyph: 'Γ', category: 'greek' },
  Delta: { glyph: 'Δ', category: 'greek' },
  Theta: { glyph: 'Θ', category: 'greek' },
  Lambda: { glyph: 'Λ', category: 'greek' },
  Xi: { glyph: 'Ξ', category: 'greek' },
  Pi: { glyph: 'Π', category: 'greek' },
  Sigma: { glyph: 'Σ', category: 'greek' },
  Upsilon: { glyph: 'Υ', category: 'greek' },
  Phi: { glyph: 'Φ', category: 'greek' },
  Psi: { glyph: 'Ψ', category: 'greek' },
  Omega: { glyph: 'Ω', category: 'greek' },
  // Operators & constants
  pm: { glyph: '±', category: 'op' },
  mp: { glyph: '∓', category: 'op' },
  times: { glyph: '×', category: 'op' },
  cdot: { glyph: '·', category: 'op' },
  div: { glyph: '÷', category: 'op' },
  ast: { glyph: '∗', category: 'op' },
  star: { glyph: '⋆', category: 'op' },
  circ: { glyph: '°', category: 'op' },
  deg: { glyph: '°', category: 'op' },
  degree: { glyph: '°', category: 'op' },
  partial: { glyph: '∂', category: 'op' },
  nabla: { glyph: '∇', category: 'op' },
  infty: { glyph: '∞', category: 'greek' },
  hbar: { glyph: 'ℏ', category: 'greek' },
  ell: { glyph: 'ℓ', category: 'greek' },
  AA: { glyph: 'Å', category: 'greek' },
  // Relations & logic
  neq: { glyph: '≠', category: 'rel' },
  ne: { glyph: '≠', category: 'rel' },
  approx: { glyph: '≈', category: 'rel' },
  sim: { glyph: '∼', category: 'rel' },
  simeq: { glyph: '≃', category: 'rel' },
  equiv: { glyph: '≡', category: 'rel' },
  propto: { glyph: '∝', category: 'rel' },
  le: { glyph: '≤', category: 'rel' },
  leq: { glyph: '≤', category: 'rel' },
  ge: { glyph: '≥', category: 'rel' },
  geq: { glyph: '≥', category: 'rel' },
  ll: { glyph: '≪', category: 'rel' },
  gg: { glyph: '≫', category: 'rel' },
  to: { glyph: '→', category: 'rel' },
  rightarrow: { glyph: '→', category: 'rel' },
  leftarrow: { glyph: '←', category: 'rel' },
  leftrightarrow: { glyph: '↔', category: 'rel' },
  Rightarrow: { glyph: '⇒', category: 'rel' },
  Leftarrow: { glyph: '⇐', category: 'rel' },
  Leftrightarrow: { glyph: '⇔', category: 'rel' },
  iff: { glyph: '⟺', category: 'rel' },
  implies: { glyph: '⟹', category: 'rel' },
  mapsto: { glyph: '↦', category: 'rel' },
  forall: { glyph: '∀', category: 'op' },
  exists: { glyph: '∃', category: 'op' },
  nexists: { glyph: '∄', category: 'op' },
  neg: { glyph: '¬', category: 'op' },
  lnot: { glyph: '¬', category: 'op' },
  land: { glyph: '∧', category: 'rel' },
  lor: { glyph: '∨', category: 'rel' },
  vdash: { glyph: '⊢', category: 'rel' },
  models: { glyph: '⊨', category: 'rel' },
  in: { glyph: '∈', category: 'rel' },
  notin: { glyph: '∉', category: 'rel' },
  subset: { glyph: '⊂', category: 'rel' },
  subseteq: { glyph: '⊆', category: 'rel' },
  supset: { glyph: '⊃', category: 'rel' },
  supseteq: { glyph: '⊇', category: 'rel' },
  cup: { glyph: '∪', category: 'rel' },
  cap: { glyph: '∩', category: 'rel' },
  emptyset: { glyph: '∅', category: 'greek' },
  varnothing: { glyph: '∅', category: 'greek' },
  langle: { glyph: '⟨', category: 'op' },
  rangle: { glyph: '⟩', category: 'op' },
  dots: { glyph: '…', category: 'op' },
  ldots: { glyph: '…', category: 'op' },
  cdots: { glyph: '⋯', category: 'op' },
  cdotp: { glyph: '·', category: 'op' },
  prime: { glyph: '′', category: 'op' },
  dagger: { glyph: '†', category: 'op' },
  perp: { glyph: '⊥', category: 'rel' },
  parallel: { glyph: '∥', category: 'rel' },
  angle: { glyph: '∠', category: 'op' },
}

const MATH_FUNCTIONS = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'log',
  'ln',
  'exp',
  'sup',
  'inf',
  'max',
  'min',
  'arg',
  'det',
  'dim',
  'ker',
  'hom',
  'gcd',
  'Pr',
])

export const BIG_OP_GLYPHS: Record<BigOpCmd, string> = {
  sum: '∑',
  prod: '∏',
  int: '∫',
  iint: '∬',
  oint: '∮',
  lim: 'lim',
}

const ACCENT_CMDS = new Set<AccentCmd>([
  'hat',
  'bar',
  'vec',
  'tilde',
  'dot',
  'ddot',
  'overline',
  'underline',
])

const MATRIX_ENVS = new Set<MatrixEnv>(['pmatrix', 'bmatrix', 'vmatrix', 'cases', 'aligned'])

const SPACE_CMDS = new Set<SpaceCmd>([',', ':', ';', 'quad', 'qquad', ' '])

const TEXT_STYLE_CMDS: Record<string, TextStyle> = {
  text: 'text',
  textrm: 'text',
  mathrm: 'text',
  operatorname: 'text',
  ce: 'text',
  textbf: 'bold',
  mathbf: 'bold',
  boldsymbol: 'bold',
  mathcal: 'cal',
  mathbb: 'bb',
}

export function makeCharAtom(value: string, style: TextStyle = 'math'): MathAtom {
  return { id: nextAtomId(), kind: 'char', value, style }
}

export function makeSymbolAtom(cmd: string): MathAtom {
  const sym = MATH_SYMBOLS[cmd]
  if (sym) {
    return { id: nextAtomId(), kind: 'symbol', cmd, glyph: sym.glyph, category: sym.category }
  }
  if (MATH_FUNCTIONS.has(cmd)) {
    return { id: nextAtomId(), kind: 'symbol', cmd, glyph: cmd, category: 'fn' }
  }
  return { id: nextAtomId(), kind: 'raw', tex: `\\${cmd}` }
}

export function makeTextChars(str: string, style: TextStyle = 'text'): MathAtom[] {
  return Array.from(str).map((ch) => makeCharAtom(ch, style))
}

class AstLatexParser {
  private pos = 0
  constructor(private readonly src: string) {}

  private eof() {
    return this.pos >= this.src.length
  }

  private peek() {
    return this.src[this.pos] ?? ''
  }

  private skipWs() {
    while (!this.eof() && /\s/.test(this.src[this.pos])) this.pos++
  }

  private readCommandName(): string {
    this.pos++ // skip '\'
    if (this.eof()) return ''
    if (!/[A-Za-z]/.test(this.src[this.pos])) {
      return this.src[this.pos++]
    }
    const start = this.pos
    while (!this.eof() && /[A-Za-z]/.test(this.src[this.pos])) this.pos++
    return this.src.slice(start, this.pos)
  }

  private readRawBraceGroup(): string {
    this.skipWs()
    if (this.peek() !== '{') {
      if (this.peek() === '\\') {
        const start = this.pos
        this.pos++
        if (!this.eof() && /[A-Za-z]/.test(this.src[this.pos])) {
          while (!this.eof() && /[A-Za-z]/.test(this.src[this.pos])) this.pos++
        } else if (!this.eof()) {
          this.pos++
        }
        return this.src.slice(start, this.pos)
      }
      const ch = this.src[this.pos] ?? ''
      if (ch) this.pos++
      return ch
    }
    this.pos++ // skip '{'
    let depth = 1
    const start = this.pos
    while (!this.eof() && depth > 0) {
      const ch = this.src[this.pos]
      if (ch === '\\' && this.pos + 1 < this.src.length) {
        this.pos += 2
        continue
      }
      if (ch === '{') depth++
      else if (ch === '}') depth--
      if (depth > 0) this.pos++
    }
    const content = this.src.slice(start, this.pos)
    if (this.peek() === '}') this.pos++
    return content
  }

  private readBracketGroup(): string | null {
    this.skipWs()
    if (this.peek() !== '[') return null
    this.pos++
    const start = this.pos
    let depth = 1
    while (!this.eof() && depth > 0) {
      const ch = this.src[this.pos]
      if (ch === '[') depth++
      else if (ch === ']') depth--
      if (depth > 0) this.pos++
    }
    const content = this.src.slice(start, this.pos)
    if (this.peek() === ']') this.pos++
    return content
  }

  private readDelimiterToken(): string {
    this.skipWs()
    if (this.eof()) return ''
    if (this.peek() === '\\') {
      const cmd = this.readCommandName()
      if (cmd === '{' || cmd === '}' || cmd === '|') return cmd
      if (cmd === 'langle') return '⟨'
      if (cmd === 'rangle') return '⟩'
      return MATH_SYMBOLS[cmd]?.glyph ?? cmd
    }
    return this.src[this.pos++]
  }

  private parseArgRow(): MathRow {
    this.skipWs()
    if (this.peek() === '{') {
      this.pos++
      const inner = this.parseSequence('}')
      if (this.peek() === '}') this.pos++
      return inner
    }
    const atoms = this.parseAtom()
    return atoms
  }

  private parseDelimBody(): { body: MathRow; right: string } {
    const body: MathRow = []
    let right = ')'
    while (!this.eof()) {
      this.skipWs()
      if (this.eof()) break
      if (this.src.startsWith('\\right', this.pos)) {
        const afterRight = this.src[this.pos + 6] ?? ''
        if (!/[A-Za-z]/.test(afterRight)) {
          this.pos += 6
          right = this.readDelimiterToken()
          break
        }
      }
      const before = this.pos
      const items = this.parseItem()
      body.push(...items)
      if (this.pos === before) this.pos++
    }
    return { body, right: right === '.' ? '' : right }
  }

  private parseEnvironment(env: string): MathAtom[] {
    const endTag = `\\end{${env}}`
    const endIdx = this.src.indexOf(endTag, this.pos)
    const body = endIdx >= 0 ? this.src.slice(this.pos, endIdx) : this.src.slice(this.pos)
    this.pos = endIdx >= 0 ? endIdx + endTag.length : this.src.length

    if (MATRIX_ENVS.has(env as MatrixEnv)) {
      const rawRows = body
        .split(/\\\\/)
        .map((r) => r.trim())
        .filter((r, i, arr) => r.length > 0 || i < arr.length - 1)
      const rows = (rawRows.length ? rawRows : ['']).map((row) =>
        row.split('&').map((cell) => new AstLatexParser(cell.trim()).parseAll()),
      )
      return [{ id: nextAtomId(), kind: 'matrix', env: env as MatrixEnv, rows }]
    }

    return [{ id: nextAtomId(), kind: 'raw', tex: `\\begin{${env}}${body}\\end{${env}}` }]
  }

  private parseAtom(): MathAtom[] {
    this.skipWs()
    if (this.eof()) return []
    const ch = this.peek()

    if (ch === '{') {
      this.pos++
      const inner = this.parseSequence('}')
      if (this.peek() === '}') this.pos++
      return inner
    }

    if (ch === '\\') {
      const cmdStart = this.pos
      const cmd = this.readCommandName()
      if (!cmd) return []
      if (SPACE_CMDS.has(cmd as SpaceCmd)) {
        return [{ id: nextAtomId(), kind: 'space', cmd: cmd as SpaceCmd }]
      }
      if (cmd === '!') {
        return []
      }
      if (cmd === '{' || cmd === '}' || cmd === '%' || cmd === '_' || cmd === '&' || cmd === '#') {
        return [makeCharAtom(cmd, 'math')]
      }
      if (cmd === 'left') {
        const left = this.readDelimiterToken()
        const { body, right } = this.parseDelimBody()
        return [
          {
            id: nextAtomId(),
            kind: 'delim',
            left: left === '.' ? '' : left,
            right,
            body,
          },
        ]
      }
      if (cmd === 'right') {
        this.readDelimiterToken()
        return []
      }
      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
        const num = this.parseArgRow()
        const den = this.parseArgRow()
        return [{ id: nextAtomId(), kind: 'frac', num, den }]
      }
      if (cmd === 'sqrt') {
        const idxRaw = this.readBracketGroup()
        const body = this.parseArgRow()
        const index = idxRaw !== null ? new AstLatexParser(idxRaw).parseAll() : undefined
        return [{ id: nextAtomId(), kind: 'sqrt', body, index }]
      }
      if (cmd in TEXT_STYLE_CMDS) {
        const raw = this.readRawBraceGroup()
        const style = TEXT_STYLE_CMDS[cmd]
        return makeTextChars(raw, style)
      }
      if (cmd === 'mathit') {
        const raw = this.readRawBraceGroup()
        return makeTextChars(raw, 'math')
      }
      if (cmd === 'widehat' || cmd === 'widetilde') {
        const normalized = cmd === 'widehat' ? 'hat' : 'tilde'
        const body = this.parseArgRow()
        return [{ id: nextAtomId(), kind: 'accent', cmd: normalized, body }]
      }
      if (ACCENT_CMDS.has(cmd as AccentCmd)) {
        const body = this.parseArgRow()
        return [{ id: nextAtomId(), kind: 'accent', cmd: cmd as AccentCmd, body }]
      }
      if (cmd in BIG_OP_GLYPHS) {
        const opCmd = cmd as BigOpCmd
        return [{ id: nextAtomId(), kind: 'bigop', cmd: opCmd, glyph: BIG_OP_GLYPHS[opCmd] }]
      }
      if (cmd === 'begin') {
        const env = this.readRawBraceGroup().trim()
        return this.parseEnvironment(env)
      }
      if (MATH_FUNCTIONS.has(cmd)) {
        return [{ id: nextAtomId(), kind: 'symbol', cmd, glyph: cmd, category: 'fn' }]
      }
      if (cmd in MATH_SYMBOLS) {
        const sym = MATH_SYMBOLS[cmd]
        return [{ id: nextAtomId(), kind: 'symbol', cmd, glyph: sym.glyph, category: sym.category }]
      }
      // Preserve unknown macro verbatim (and its optional brace argument if immediately attached)
      let rawTex = this.src.slice(cmdStart, this.pos)
      if (this.peek() === '{') {
        const arg = this.readRawBraceGroup()
        rawTex += `{${arg}}`
      }
      return [{ id: nextAtomId(), kind: 'raw', tex: rawTex }]
    }

    // Unicode CJK text directly inside formula
    if (/\p{L}/u.test(ch) && !/[A-Za-z]/.test(ch)) {
      this.pos++
      return [makeCharAtom(ch, 'text')]
    }

    this.pos++
    return [makeCharAtom(ch, 'math')]
  }

  private parseItem(): MathAtom[] {
    const base = this.parseAtom()
    if (!base.length) return []

    let sub: MathRow | undefined
    let sup: MathRow | undefined

    while (true) {
      this.skipWs()
      const next = this.peek()
      if (next === '_' && sub === undefined) {
        this.pos++
        sub = this.parseArgRow()
      } else if (next === '^' && sup === undefined) {
        this.pos++
        sup = this.parseArgRow()
      } else if (next === "'" && sup === undefined) {
        const primes: MathAtom[] = []
        while (this.peek() === "'") {
          primes.push(makeSymbolAtom('prime'))
          this.pos++
        }
        sup = primes
      } else {
        break
      }
    }

    if (sub === undefined && sup === undefined) {
      return base
    }

    // Attach limits directly onto BigOp nodes (\sum_{i=1}^{n}, \int_0^\infty, \lim_{x\to 0})
    if (base.length === 1 && base[0].kind === 'bigop') {
      const op = base[0]
      return [{ ...op, lower: sub, upper: sup }]
    }

    return [{ id: nextAtomId(), kind: 'script', base, sub, sup }]
  }

  private parseSequence(stopChar?: string): MathRow {
    const out: MathRow = []
    while (!this.eof()) {
      this.skipWs()
      if (this.eof()) break
      if (stopChar && this.peek() === stopChar) break
      if (this.peek() === '}' && stopChar !== '}') {
        this.pos++
        continue
      }
      const before = this.pos
      const items = this.parseItem()
      out.push(...items)
      if (this.pos === before) this.pos++
    }
    return out
  }

  parseAll(): MathRow {
    return this.parseSequence()
  }
}

export function stripMathDelimiters(tex: string): string {
  return tex
    .trim()
    .replace(/^\$\$\s*/, '')
    .replace(/\s*\$\$$/, '')
    .replace(/^\\\[\s*/, '')
    .replace(/\s*\\\]$/, '')
    .replace(/^\\\(/, '')
    .replace(/\\\)$/, '')
    .replace(/^\$/, '')
    .replace(/\$$/, '')
    .trim()
}

export function parseLatexToAst(tex: string): MathRow {
  const cleaned = stripMathDelimiters(tex)
  if (!cleaned) return []
  return new AstLatexParser(cleaned).parseAll()
}

function formatDelimLatex(delim: string, fallback: string): string {
  if (!delim) return '.'
  if (delim === '{' || delim === '}') return `\\${delim}`
  if (delim === '⟨') return '\\langle'
  if (delim === '⟩') return '\\rangle'
  return delim || fallback
}

function needsScriptBraces(tex: string): boolean {
  if (tex.length <= 1) return false
  return true
}

function serializeScriptArg(row: MathRow): string {
  const s = serializeAstToLatex(row)
  if (!s) return '{}'
  return needsScriptBraces(s) ? `{${s}}` : s
}

function needsSpaceBetween(prev: string, next: string): boolean {
  if (!prev || !next) return false
  // If prev ends with a LaTeX command like `\alpha` and next starts with an ASCII letter
  if (/\\[A-Za-z]+$/.test(prev) && /^[A-Za-z]/.test(next)) return true
  // Clean spacing around binary/relational operators in serialized output
  const prevTrim = prev[prev.length - 1]
  const nextFirst = next[0]
  if (
    prevTrim === '=' ||
    prevTrim === '+' ||
    (prevTrim === '-' && !prev.endsWith('{') && !prev.endsWith('(')) ||
    nextFirst === '=' ||
    nextFirst === '+'
  ) {
    return true
  }
  return false
}

const STYLE_TO_CMD: Record<Exclude<TextStyle, 'math'>, string> = {
  text: 'text',
  bold: 'mathbf',
  cal: 'mathcal',
  bb: 'mathbb',
}

function serializeStyledRun(style: Exclude<TextStyle, 'math'>, chars: string): string {
  return `\\${STYLE_TO_CMD[style]}{${chars}}`
}

export function serializeAstToLatex(row: MathRow): string {
  const tokens: string[] = []
  let i = 0
  while (i < row.length) {
    const atom = row[i]

    // Coalesce adjacent styled text runs (\text{cut}, \text{HSE06+SOC}, \mathbf{F})
    if (atom.kind === 'char' && atom.style && atom.style !== 'math') {
      const style = atom.style
      let buf = atom.value
      i++
      while (i < row.length) {
        const next = row[i]
        if (next.kind === 'char' && next.style === style) {
          buf += next.value
          i++
        } else {
          break
        }
      }
      tokens.push(serializeStyledRun(style, buf))
      continue
    }

    i++
    switch (atom.kind) {
      case 'char': {
        if (atom.value === '{' || atom.value === '}' || atom.value === '%' || atom.value === '_' || atom.value === '&' || atom.value === '#') {
          tokens.push(`\\${atom.value}`)
        } else {
          tokens.push(atom.value)
        }
        break
      }
      case 'symbol': {
        tokens.push(`\\${atom.cmd}`)
        break
      }
      case 'space': {
        tokens.push(`\\${atom.cmd}`)
        break
      }
      case 'script': {
        const baseTex = serializeAstToLatex(atom.base)
        const firstBase = atom.base[0]
        const singleStyledRun =
          firstBase?.kind === 'char' &&
          firstBase.style !== undefined &&
          firstBase.style !== 'math' &&
          atom.base.every((a) => a.kind === 'char' && a.style === firstBase.style)
        const baseWrapped = atom.base.length > 1 && !singleStyledRun ? `{${baseTex}}` : baseTex || '{}'
        let out = baseWrapped
        if (atom.sub !== undefined) {
          out += `_${serializeScriptArg(atom.sub)}`
        }
        if (atom.sup !== undefined) {
          if (
            atom.sup.length > 0 &&
            atom.sup.every((a) => a.kind === 'symbol' && a.cmd === 'prime')
          ) {
            out += "'".repeat(atom.sup.length)
          } else {
            out += `^${serializeScriptArg(atom.sup)}`
          }
        }
        tokens.push(out)
        break
      }
      case 'frac': {
        tokens.push(`\\frac{${serializeAstToLatex(atom.num)}}{${serializeAstToLatex(atom.den)}}`)
        break
      }
      case 'sqrt': {
        const idx = atom.index && atom.index.length > 0 ? `[${serializeAstToLatex(atom.index)}]` : ''
        tokens.push(`\\sqrt${idx}{${serializeAstToLatex(atom.body)}}`)
        break
      }
      case 'accent': {
        tokens.push(`\\${atom.cmd}{${serializeAstToLatex(atom.body)}}`)
        break
      }
      case 'bigop': {
        let out = `\\${atom.cmd}`
        if (atom.lower !== undefined) out += `_${serializeScriptArg(atom.lower)}`
        if (atom.upper !== undefined) out += `^${serializeScriptArg(atom.upper)}`
        tokens.push(out)
        break
      }
      case 'delim': {
        const l = formatDelimLatex(atom.left, '(')
        const r = formatDelimLatex(atom.right, ')')
        tokens.push(`\\left${l}${serializeAstToLatex(atom.body)}\\right${r}`)
        break
      }
      case 'matrix': {
        const body = atom.rows
          .map((r) => r.map((cell) => serializeAstToLatex(cell)).join(' & '))
          .join(' \\\\ ')
        tokens.push(`\\begin{${atom.env}} ${body} \\end{${atom.env}}`)
        break
      }
      case 'raw': {
        tokens.push(atom.tex)
        break
      }
    }
  }

  let result = ''
  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx]
    if (!tok) continue
    if (result) {
      const prevTok = tokens[idx - 1] ?? ''
      const isOperatorSpaced =
        tok === '=' ||
        tok === '+' ||
        tok === '-' ||
        prevTok === '=' ||
        prevTok === '+' ||
        prevTok === '-'
      // Keep unary `-` tight at start or after `=` / `(` / `+`
      const isUnaryMinus =
        tok === '-' &&
        (idx === 0 || prevTok === '=' || prevTok === '(' || prevTok === '+' || prevTok === ',')
      const prevWasUnaryMinus =
        prevTok === '-' &&
        (idx === 1 ||
          tokens[idx - 2] === '=' ||
          tokens[idx - 2] === '(' ||
          tokens[idx - 2] === '+' ||
          tokens[idx - 2] === ',')
      if (
        (isOperatorSpaced && !isUnaryMinus && !prevWasUnaryMinus && !result.endsWith(' ')) ||
        needsSpaceBetween(result, tok)
      ) {
        if (!result.endsWith(' ') && !tok.startsWith(' ')) {
          result += ' '
        }
      }
    }
    result += tok
  }
  return result.trim()
}

// ============================================================================
// Pure Immutable AST Navigation & Editing Primitives
// ============================================================================

export function sameMathPath(a: MathPath, b: MathPath): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const sa = a[i]
    const sb = b[i]
    if (sa.atomIndex !== sb.atomIndex || sa.slot !== sb.slot) return false
    if (sa.slot === 'cell' && sb.slot === 'cell' && (sa.row !== sb.row || sa.col !== sb.col)) {
      return false
    }
  }
  return true
}

export function getRowAtPath(root: MathRow, path: MathPath): MathRow | null {
  let row: MathRow = root
  for (const step of path) {
    const atom = row[step.atomIndex]
    if (!atom) return null
    const next = getAtomSlot(atom, step)
    if (!next) return null
    row = next
  }
  return row
}

function getAtomSlot(atom: MathAtom, step: SlotStep): MathRow | null {
  if (step.slot === 'cell') {
    if (atom.kind !== 'matrix') return null
    return atom.rows[step.row]?.[step.col] ?? null
  }
  switch (atom.kind) {
    case 'script':
      if (step.slot === 'base') return atom.base
      if (step.slot === 'sub') return atom.sub ?? null
      if (step.slot === 'sup') return atom.sup ?? null
      return null
    case 'frac':
      if (step.slot === 'num') return atom.num
      if (step.slot === 'den') return atom.den
      return null
    case 'sqrt':
      if (step.slot === 'body') return atom.body
      if (step.slot === 'index') return atom.index ?? null
      return null
    case 'accent':
      return step.slot === 'body' ? atom.body : null
    case 'bigop':
      if (step.slot === 'lower') return atom.lower ?? null
      if (step.slot === 'upper') return atom.upper ?? null
      return null
    case 'delim':
      return step.slot === 'body' ? atom.body : null
    default:
      return null
  }
}

function setAtomSlot(atom: MathAtom, step: SlotStep, nextRow: MathRow): MathAtom {
  if (step.slot === 'cell' && atom.kind === 'matrix') {
    const rows = atom.rows.map((r, ri) =>
      ri === step.row ? r.map((c, ci) => (ci === step.col ? nextRow : c)) : r,
    )
    return { ...atom, rows }
  }
  if (step.slot === 'cell') return atom
  switch (atom.kind) {
    case 'script':
      if (step.slot === 'base') return { ...atom, base: nextRow }
      if (step.slot === 'sub') return { ...atom, sub: nextRow }
      if (step.slot === 'sup') return { ...atom, sup: nextRow }
      return atom
    case 'frac':
      if (step.slot === 'num') return { ...atom, num: nextRow }
      if (step.slot === 'den') return { ...atom, den: nextRow }
      return atom
    case 'sqrt':
      if (step.slot === 'body') return { ...atom, body: nextRow }
      if (step.slot === 'index') return { ...atom, index: nextRow }
      return atom
    case 'accent':
      return step.slot === 'body' ? { ...atom, body: nextRow } : atom
    case 'bigop':
      if (step.slot === 'lower') return { ...atom, lower: nextRow }
      if (step.slot === 'upper') return { ...atom, upper: nextRow }
      return atom
    case 'delim':
      return step.slot === 'body' ? { ...atom, body: nextRow } : atom
    default:
      return atom
  }
}

export function updateRowAtPath(
  root: MathRow,
  path: MathPath,
  updater: (row: MathRow) => MathRow,
): MathRow {
  if (path.length === 0) return updater(root)
  const [head, ...tail] = path
  const atom = root[head.atomIndex]
  if (!atom) return root
  const child = getAtomSlot(atom, head)
  if (!child) return root
  const updatedChild = updateRowAtPath(child, tail, updater)
  const updatedAtom = setAtomSlot(atom, head, updatedChild)
  return root.map((a, idx) => (idx === head.atomIndex ? updatedAtom : a))
}

export function orderedSlotsOfAtom(atom: MathAtom, atomIndex: number): SlotStep[] {
  switch (atom.kind) {
    case 'script': {
      const steps: SlotStep[] = [{ atomIndex, slot: 'base' }]
      if (atom.sub !== undefined) steps.push({ atomIndex, slot: 'sub' })
      if (atom.sup !== undefined) steps.push({ atomIndex, slot: 'sup' })
      return steps
    }
    case 'frac':
      return [
        { atomIndex, slot: 'num' },
        { atomIndex, slot: 'den' },
      ]
    case 'sqrt': {
      const steps: SlotStep[] = []
      if (atom.index !== undefined) steps.push({ atomIndex, slot: 'index' })
      steps.push({ atomIndex, slot: 'body' })
      return steps
    }
    case 'accent':
      return [{ atomIndex, slot: 'body' }]
    case 'bigop': {
      const steps: SlotStep[] = []
      if (atom.lower !== undefined) steps.push({ atomIndex, slot: 'lower' })
      if (atom.upper !== undefined) steps.push({ atomIndex, slot: 'upper' })
      return steps
    }
    case 'delim':
      return [{ atomIndex, slot: 'body' }]
    case 'matrix': {
      const steps: SlotStep[] = []
      for (let r = 0; r < atom.rows.length; r++) {
        for (let c = 0; c < atom.rows[r].length; c++) {
          steps.push({ atomIndex, slot: 'cell', row: r, col: c })
        }
      }
      return steps
    }
    default:
      return []
  }
}

export function clampCursor(root: MathRow, cursor: MathCursor): MathCursor {
  const row = getRowAtPath(root, cursor.path)
  if (!row) return { path: [], offset: root.length }
  return {
    path: cursor.path,
    offset: Math.max(0, Math.min(row.length, cursor.offset)),
  }
}

export function detectTextStyleAtCursor(root: MathRow, cursor: MathCursor): TextStyle {
  const row = getRowAtPath(root, cursor.path)
  if (!row) return 'math'
  const before = cursor.offset > 0 ? row[cursor.offset - 1] : undefined
  if (before?.kind === 'char' && before.style && before.style !== 'math') return before.style
  const after = cursor.offset < row.length ? row[cursor.offset] : undefined
  if (after?.kind === 'char' && after.style && after.style !== 'math') return after.style
  return 'math'
}

export function moveCursorRight(root: MathRow, rawCursor: MathCursor): MathCursor {
  const cursor = clampCursor(root, rawCursor)
  const row = getRowAtPath(root, cursor.path)
  if (!row) return cursor

  if (cursor.offset < row.length) {
    const atom = row[cursor.offset]
    const slots = orderedSlotsOfAtom(atom, cursor.offset)
    if (slots.length > 0) {
      return { path: [...cursor.path, slots[0]], offset: 0 }
    }
    return { path: cursor.path, offset: cursor.offset + 1 }
  }

  // At end of current slot: step to next sibling slot or exit parent atom
  if (cursor.path.length === 0) return cursor
  const parentPath = cursor.path.slice(0, -1)
  const lastStep = cursor.path[cursor.path.length - 1]
  const parentRow = getRowAtPath(root, parentPath)
  if (!parentRow) return cursor
  const parentAtom = parentRow[lastStep.atomIndex]
  if (!parentAtom) return cursor
  const slots = orderedSlotsOfAtom(parentAtom, lastStep.atomIndex)
  const curIdx = slots.findIndex((s) => sameMathPath([s], [lastStep]))
  if (curIdx >= 0 && curIdx + 1 < slots.length) {
    return { path: [...parentPath, slots[curIdx + 1]], offset: 0 }
  }
  return { path: parentPath, offset: lastStep.atomIndex + 1 }
}

export function moveCursorLeft(root: MathRow, rawCursor: MathCursor): MathCursor {
  const cursor = clampCursor(root, rawCursor)
  const row = getRowAtPath(root, cursor.path)
  if (!row) return cursor

  if (cursor.offset > 0) {
    const atom = row[cursor.offset - 1]
    const slots = orderedSlotsOfAtom(atom, cursor.offset - 1)
    if (slots.length > 0) {
      const lastSlot = slots[slots.length - 1]
      const targetPath = [...cursor.path, lastSlot]
      const targetRow = getRowAtPath(root, targetPath)
      return { path: targetPath, offset: targetRow?.length ?? 0 }
    }
    return { path: cursor.path, offset: cursor.offset - 1 }
  }

  // At start of current slot: step to previous sibling slot or exit before parent atom
  if (cursor.path.length === 0) return cursor
  const parentPath = cursor.path.slice(0, -1)
  const lastStep = cursor.path[cursor.path.length - 1]
  const parentRow = getRowAtPath(root, parentPath)
  if (!parentRow) return cursor
  const parentAtom = parentRow[lastStep.atomIndex]
  if (!parentAtom) return cursor
  const slots = orderedSlotsOfAtom(parentAtom, lastStep.atomIndex)
  const curIdx = slots.findIndex((s) => sameMathPath([s], [lastStep]))
  if (curIdx > 0) {
    const prevSlot = slots[curIdx - 1]
    const targetPath = [...parentPath, prevSlot]
    const targetRow = getRowAtPath(root, targetPath)
    return { path: targetPath, offset: targetRow?.length ?? 0 }
  }
  return { path: parentPath, offset: lastStep.atomIndex }
}

export function moveCursorVertical(
  root: MathRow,
  rawCursor: MathCursor,
  dir: 'up' | 'down',
): MathCursor {
  const cursor = clampCursor(root, rawCursor)
  // Walk up path until we find a vertically navigable container (frac, script, bigop, matrix)
  for (let depth = cursor.path.length - 1; depth >= 0; depth--) {
    const parentPath = cursor.path.slice(0, depth)
    const step = cursor.path[depth]
    const parentRow = getRowAtPath(root, parentPath)
    const atom = parentRow?.[step.atomIndex]
    if (!atom) continue

    if (atom.kind === 'frac') {
      if (dir === 'down' && step.slot === 'num') {
        return {
          path: [...parentPath, { atomIndex: step.atomIndex, slot: 'den' }],
          offset: Math.min(cursor.offset, atom.den.length),
        }
      }
      if (dir === 'up' && step.slot === 'den') {
        return {
          path: [...parentPath, { atomIndex: step.atomIndex, slot: 'num' }],
          offset: Math.min(cursor.offset, atom.num.length),
        }
      }
    } else if (atom.kind === 'script') {
      if (dir === 'up' && (step.slot === 'sub' || step.slot === 'base') && atom.sup) {
        return {
          path: [...parentPath, { atomIndex: step.atomIndex, slot: 'sup' }],
          offset: Math.min(cursor.offset, atom.sup.length),
        }
      }
      if (dir === 'down' && (step.slot === 'sup' || step.slot === 'base') && atom.sub) {
        return {
          path: [...parentPath, { atomIndex: step.atomIndex, slot: 'sub' }],
          offset: Math.min(cursor.offset, atom.sub.length),
        }
      }
    } else if (atom.kind === 'bigop') {
      if (dir === 'up' && step.slot === 'lower' && atom.upper) {
        return {
          path: [...parentPath, { atomIndex: step.atomIndex, slot: 'upper' }],
          offset: Math.min(cursor.offset, atom.upper.length),
        }
      }
      if (dir === 'down' && step.slot === 'upper' && atom.lower) {
        return {
          path: [...parentPath, { atomIndex: step.atomIndex, slot: 'lower' }],
          offset: Math.min(cursor.offset, atom.lower.length),
        }
      }
    } else if (atom.kind === 'matrix' && step.slot === 'cell') {
      const nextR = dir === 'up' ? step.row - 1 : step.row + 1
      if (nextR >= 0 && nextR < atom.rows.length) {
        const nextC = Math.min(step.col, atom.rows[nextR].length - 1)
        return {
          path: [...parentPath, { atomIndex: step.atomIndex, slot: 'cell', row: nextR, col: nextC }],
          offset: Math.min(cursor.offset, atom.rows[nextR][nextC].length),
        }
      }
    }
  }
  return cursor
}

export function moveCursorTab(root: MathRow, rawCursor: MathCursor, reverse = false): MathCursor {
  const cursor = clampCursor(root, rawCursor)
  if (cursor.path.length > 0) {
    const parentPath = cursor.path.slice(0, -1)
    const lastStep = cursor.path[cursor.path.length - 1]
    const parentRow = getRowAtPath(root, parentPath)
    const parentAtom = parentRow?.[lastStep.atomIndex]
    if (parentAtom) {
      const slots = orderedSlotsOfAtom(parentAtom, lastStep.atomIndex)
      const curIdx = slots.findIndex((s) => sameMathPath([s], [lastStep]))
      if (!reverse && curIdx >= 0 && curIdx + 1 < slots.length) {
        const nextSlot = slots[curIdx + 1]
        const targetPath = [...parentPath, nextSlot]
        const targetRow = getRowAtPath(root, targetPath)
        return { path: targetPath, offset: targetRow?.length ?? 0 }
      }
      if (reverse && curIdx > 0) {
        const prevSlot = slots[curIdx - 1]
        const targetPath = [...parentPath, prevSlot]
        const targetRow = getRowAtPath(root, targetPath)
        return { path: targetPath, offset: targetRow?.length ?? 0 }
      }
      return { path: parentPath, offset: reverse ? lastStep.atomIndex : lastStep.atomIndex + 1 }
    }
  }
  return reverse ? moveCursorLeft(root, cursor) : moveCursorRight(root, cursor)
}

export function insertAtomsAt(
  root: MathRow,
  rawCursor: MathCursor,
  atoms: MathAtom[],
): MathEditResult {
  const cursor = clampCursor(root, rawCursor)
  const nextRoot = updateRowAtPath(root, cursor.path, (row) => [
    ...row.slice(0, cursor.offset),
    ...atoms,
    ...row.slice(cursor.offset),
  ])
  return {
    root: nextRoot,
    cursor: { path: cursor.path, offset: cursor.offset + atoms.length },
  }
}

const AUTO_PAIR_SYMBOLS: Record<string, string> = {
  '<=': 'leq',
  '>=': 'geq',
  '!=': 'neq',
  '->': 'to',
  '=>': 'Rightarrow',
  '+-': 'pm',
  '~=': 'approx',
}

export function insertTypedTextAt(
  root: MathRow,
  rawCursor: MathCursor,
  text: string,
  forcedStyle?: TextStyle,
): MathEditResult {
  let curRoot = root
  let curCursor = clampCursor(root, rawCursor)

  for (const ch of Array.from(text)) {
    const inherited = forcedStyle ?? detectTextStyleAtCursor(curRoot, curCursor)
    const isCjk = /\p{L}/u.test(ch) && !/[A-Za-z]/.test(ch)
    const style: TextStyle = isCjk ? 'text' : inherited

    // Intuitive visual math shortcuts in math mode (never hijack upright text editing)
    if (style === 'math') {
      if (ch === '_') {
        const res = insertScriptAt(curRoot, curCursor, 'sub')
        curRoot = res.root
        curCursor = res.cursor
        continue
      }
      if (ch === '^') {
        const res = insertScriptAt(curRoot, curCursor, 'sup')
        curRoot = res.root
        curCursor = res.cursor
        continue
      }
      if (ch === '/') {
        const res = insertFractionAt(curRoot, curCursor, true)
        curRoot = res.root
        curCursor = res.cursor
        continue
      }
      if (ch === '*') {
        const res = insertAtomsAt(curRoot, curCursor, [makeSymbolAtom('cdot')])
        curRoot = res.root
        curCursor = res.cursor
        continue
      }
      if (ch === ' ') {
        const row = getRowAtPath(curRoot, curCursor.path)
        const prev = row && curCursor.offset > 0 ? row[curCursor.offset - 1] : undefined
        // Avoid doubling thin spaces
        if (prev?.kind !== 'space') {
          const res = insertAtomsAt(curRoot, curCursor, [{ id: nextAtomId(), kind: 'space', cmd: ',' }])
          curRoot = res.root
          curCursor = res.cursor
        }
        continue
      }
      // Two-char operator shortcuts (<=, >=, !=, ->, =>, +-, ~=)
      const row = getRowAtPath(curRoot, curCursor.path)
      const prev = row && curCursor.offset > 0 ? row[curCursor.offset - 1] : undefined
      if (prev?.kind === 'char' && (prev.style ?? 'math') === 'math') {
        const pair = prev.value + ch
        const cmd = AUTO_PAIR_SYMBOLS[pair]
        if (cmd) {
          curRoot = updateRowAtPath(curRoot, curCursor.path, (r) => [
            ...r.slice(0, curCursor.offset - 1),
            makeSymbolAtom(cmd),
            ...r.slice(curCursor.offset),
          ])
          continue
        }
      }
    }

    const res = insertAtomsAt(curRoot, curCursor, [makeCharAtom(ch, style)])
    curRoot = res.root
    curCursor = res.cursor
  }

  return { root: curRoot, cursor: curCursor }
}

export function insertScriptAt(
  root: MathRow,
  rawCursor: MathCursor,
  mode: 'sub' | 'sup' | 'both',
): MathEditResult {
  const cursor = clampCursor(root, rawCursor)
  const row = getRowAtPath(root, cursor.path)
  if (!row) return { root, cursor }

  // If cursor is right after an existing script or bigop, enrich/enter its sub/sup slot!
  if (cursor.offset > 0) {
    const prev = row[cursor.offset - 1]
    if (prev.kind === 'script') {
      const nextSub = mode === 'sub' || mode === 'both' ? (prev.sub ?? []) : prev.sub
      const nextSup = mode === 'sup' || mode === 'both' ? (prev.sup ?? []) : prev.sup
      const updated: MathAtom = { ...prev, sub: nextSub, sup: nextSup }
      const nextRoot = updateRowAtPath(root, cursor.path, (r) =>
        r.map((a, idx) => (idx === cursor.offset - 1 ? updated : a)),
      )
      const targetSlot: SlotKey = mode === 'sup' ? 'sup' : 'sub'
      const targetRow = targetSlot === 'sup' ? nextSup : nextSub
      return {
        root: nextRoot,
        cursor: {
          path: [...cursor.path, { atomIndex: cursor.offset - 1, slot: targetSlot }],
          offset: targetRow?.length ?? 0,
        },
      }
    }
    if (prev.kind === 'bigop') {
      const nextLower = mode === 'sub' || mode === 'both' ? (prev.lower ?? []) : prev.lower
      const nextUpper = mode === 'sup' || mode === 'both' ? (prev.upper ?? []) : prev.upper
      const updated: MathAtom = { ...prev, lower: nextLower, upper: nextUpper }
      const nextRoot = updateRowAtPath(root, cursor.path, (r) =>
        r.map((a, idx) => (idx === cursor.offset - 1 ? updated : a)),
      )
      const targetSlot: SlotKey = mode === 'sup' ? 'upper' : 'lower'
      const targetRow = targetSlot === 'upper' ? nextUpper : nextLower
      return {
        root: nextRoot,
        cursor: {
          path: [...cursor.path, { atomIndex: cursor.offset - 1, slot: targetSlot }],
          offset: targetRow?.length ?? 0,
        },
      }
    }

    // Wrap preceding character/symbol/delim/sqrt as the base of the new script
    const canAttach =
      prev.kind === 'char'
        ? !['=', '+', '-', ',', '(', '[', '{'].includes(prev.value)
        : prev.kind === 'symbol'
          ? prev.category === 'greek' || prev.category === 'fn'
          : prev.kind === 'delim' || prev.kind === 'sqrt' || prev.kind === 'accent'
    if (canAttach) {
      const scriptAtom: MathAtom = {
        id: nextAtomId(),
        kind: 'script',
        base: [prev],
        sub: mode === 'sub' || mode === 'both' ? [] : undefined,
        sup: mode === 'sup' || mode === 'both' ? [] : undefined,
      }
      const nextRoot = updateRowAtPath(root, cursor.path, (r) => [
        ...r.slice(0, cursor.offset - 1),
        scriptAtom,
        ...r.slice(cursor.offset),
      ])
      const targetSlot: SlotKey = mode === 'sup' ? 'sup' : 'sub'
      return {
        root: nextRoot,
        cursor: {
          path: [...cursor.path, { atomIndex: cursor.offset - 1, slot: targetSlot }],
          offset: 0,
        },
      }
    }
  }

  // Otherwise insert a standalone script template with cursor in base so user types base first
  const scriptAtom: MathAtom = {
    id: nextAtomId(),
    kind: 'script',
    base: [],
    sub: mode === 'sub' || mode === 'both' ? [] : undefined,
    sup: mode === 'sup' || mode === 'both' ? [] : undefined,
  }
  const nextRoot = updateRowAtPath(root, cursor.path, (r) => [
    ...r.slice(0, cursor.offset),
    scriptAtom,
    ...r.slice(cursor.offset),
  ])
  return {
    root: nextRoot,
    cursor: {
      path: [...cursor.path, { atomIndex: cursor.offset, slot: 'base' }],
      offset: 0,
    },
  }
}

export function insertFractionAt(
  root: MathRow,
  rawCursor: MathCursor,
  capturePreceding = false,
): MathEditResult {
  const cursor = clampCursor(root, rawCursor)
  const row = getRowAtPath(root, cursor.path)
  if (!row) return { root, cursor }

  let start = cursor.offset
  if (capturePreceding && cursor.offset > 0) {
    // Capture immediately preceding term (digits/letters/scripts/symbols before an operator)
    let i = cursor.offset - 1
    while (i >= 0) {
      const a = row[i]
      if (a.kind === 'char' && ['=', '+', '-', ',', '(', '[', '{'].includes(a.value)) break
      if (a.kind === 'symbol' && (a.category === 'rel' || a.category === 'op')) break
      if (a.kind === 'space') break
      start = i
      i--
    }
  }

  const captured = row.slice(start, cursor.offset)
  const fracAtom: MathAtom = {
    id: nextAtomId(),
    kind: 'frac',
    num: captured,
    den: [],
  }
  const nextRoot = updateRowAtPath(root, cursor.path, (r) => [
    ...r.slice(0, start),
    fracAtom,
    ...r.slice(cursor.offset),
  ])
  return {
    root: nextRoot,
    cursor: {
      path: [...cursor.path, { atomIndex: start, slot: captured.length > 0 ? 'den' : 'num' }],
      offset: 0,
    },
  }
}

export function insertSqrtAt(
  root: MathRow,
  rawCursor: MathCursor,
  withIndex = false,
): MathEditResult {
  const cursor = clampCursor(root, rawCursor)
  const atom: MathAtom = {
    id: nextAtomId(),
    kind: 'sqrt',
    body: [],
    index: withIndex ? [] : undefined,
  }
  const nextRoot = updateRowAtPath(root, cursor.path, (r) => [
    ...r.slice(0, cursor.offset),
    atom,
    ...r.slice(cursor.offset),
  ])
  return {
    root: nextRoot,
    cursor: {
      path: [...cursor.path, { atomIndex: cursor.offset, slot: withIndex ? 'index' : 'body' }],
      offset: 0,
    },
  }
}

export function insertBigOpAt(
  root: MathRow,
  rawCursor: MathCursor,
  cmd: BigOpCmd,
  withLimits = true,
): MathEditResult {
  const cursor = clampCursor(root, rawCursor)
  const atom: MathAtom = {
    id: nextAtomId(),
    kind: 'bigop',
    cmd,
    glyph: BIG_OP_GLYPHS[cmd],
    lower: withLimits ? [] : undefined,
    upper: withLimits && cmd !== 'lim' ? [] : undefined,
  }
  const nextRoot = updateRowAtPath(root, cursor.path, (r) => [
    ...r.slice(0, cursor.offset),
    atom,
    ...r.slice(cursor.offset),
  ])
  return {
    root: nextRoot,
    cursor: withLimits
      ? { path: [...cursor.path, { atomIndex: cursor.offset, slot: 'lower' }], offset: 0 }
      : { path: cursor.path, offset: cursor.offset + 1 },
  }
}

export function insertAccentAt(
  root: MathRow,
  rawCursor: MathCursor,
  cmd: AccentCmd,
): MathEditResult {
  const cursor = clampCursor(root, rawCursor)
  const row = getRowAtPath(root, cursor.path)
  if (row && cursor.offset > 0) {
    const prev = row[cursor.offset - 1]
    if (prev.kind === 'char' && /[A-Za-z]/.test(prev.value)) {
      const atom: MathAtom = { id: nextAtomId(), kind: 'accent', cmd, body: [prev] }
      const nextRoot = updateRowAtPath(root, cursor.path, (r) => [
        ...r.slice(0, cursor.offset - 1),
        atom,
        ...r.slice(cursor.offset),
      ])
      return { root: nextRoot, cursor: { path: cursor.path, offset: cursor.offset } }
    }
  }
  const atom: MathAtom = { id: nextAtomId(), kind: 'accent', cmd, body: [] }
  const nextRoot = updateRowAtPath(root, cursor.path, (r) => [
    ...r.slice(0, cursor.offset),
    atom,
    ...r.slice(cursor.offset),
  ])
  return {
    root: nextRoot,
    cursor: { path: [...cursor.path, { atomIndex: cursor.offset, slot: 'body' }], offset: 0 },
  }
}

export function insertDelimAt(
  root: MathRow,
  rawCursor: MathCursor,
  left: string,
  right: string,
): MathEditResult {
  const cursor = clampCursor(root, rawCursor)
  const atom: MathAtom = { id: nextAtomId(), kind: 'delim', left, right, body: [] }
  const nextRoot = updateRowAtPath(root, cursor.path, (r) => [
    ...r.slice(0, cursor.offset),
    atom,
    ...r.slice(cursor.offset),
  ])
  return {
    root: nextRoot,
    cursor: { path: [...cursor.path, { atomIndex: cursor.offset, slot: 'body' }], offset: 0 },
  }
}

export function insertMatrixAt(
  root: MathRow,
  rawCursor: MathCursor,
  env: MatrixEnv,
  rowCount = 2,
  colCount = 2,
): MathEditResult {
  const cursor = clampCursor(root, rawCursor)
  const rows: MathRow[][] = Array.from({ length: rowCount }, () =>
    Array.from({ length: colCount }, () => []),
  )
  const atom: MathAtom = { id: nextAtomId(), kind: 'matrix', env, rows }
  const nextRoot = updateRowAtPath(root, cursor.path, (r) => [
    ...r.slice(0, cursor.offset),
    atom,
    ...r.slice(cursor.offset),
  ])
  return {
    root: nextRoot,
    cursor: {
      path: [...cursor.path, { atomIndex: cursor.offset, slot: 'cell', row: 0, col: 0 }],
      offset: 0,
    },
  }
}

function isAtomEmpty(atom: MathAtom): boolean {
  switch (atom.kind) {
    case 'script':
      return atom.base.length === 0 && (atom.sub?.length ?? 0) === 0 && (atom.sup?.length ?? 0) === 0
    case 'frac':
      return atom.num.length === 0 && atom.den.length === 0
    case 'sqrt':
      return atom.body.length === 0 && (atom.index?.length ?? 0) === 0
    case 'accent':
    case 'delim':
      return atom.body.length === 0
    case 'bigop':
      return false
    case 'matrix':
      return atom.rows.every((r) => r.every((c) => c.length === 0))
    default:
      return false
  }
}

export function deleteBackwardAt(root: MathRow, rawCursor: MathCursor): MathEditResult {
  const cursor = clampCursor(root, rawCursor)
  const row = getRowAtPath(root, cursor.path)
  if (!row) return { root, cursor }

  if (cursor.offset > 0) {
    const targetIdx = cursor.offset - 1
    const prev = row[targetIdx]
    const slots = orderedSlotsOfAtom(prev, targetIdx)
    if (slots.length > 0 && !isAtomEmpty(prev)) {
      // Step into end of the structured atom instead of abruptly deleting the whole structure
      const lastSlot = slots[slots.length - 1]
      const targetPath = [...cursor.path, lastSlot]
      const targetRow = getRowAtPath(root, targetPath)
      return { root, cursor: { path: targetPath, offset: targetRow?.length ?? 0 } }
    }
    const nextRoot = updateRowAtPath(root, cursor.path, (r) => [
      ...r.slice(0, targetIdx),
      ...r.slice(targetIdx + 1),
    ])
    return { root: nextRoot, cursor: { path: cursor.path, offset: targetIdx } }
  }

  // At offset 0 inside a child slot: gracefully unwrap or exit parent structure
  if (cursor.path.length === 0) return { root, cursor }
  const parentPath = cursor.path.slice(0, -1)
  const lastStep = cursor.path[cursor.path.length - 1]
  const parentRow = getRowAtPath(root, parentPath)
  const parentAtom = parentRow?.[lastStep.atomIndex]
  if (!parentRow || !parentAtom) return { root, cursor }

  if (parentAtom.kind === 'script') {
    if (lastStep.slot === 'sub' && (parentAtom.sub?.length ?? 0) === 0) {
      if (parentAtom.sup === undefined) {
        // Unwrap base back into parent row
        const nextRoot = updateRowAtPath(root, parentPath, (r) => [
          ...r.slice(0, lastStep.atomIndex),
          ...parentAtom.base,
          ...r.slice(lastStep.atomIndex + 1),
        ])
        return {
          root: nextRoot,
          cursor: { path: parentPath, offset: lastStep.atomIndex + parentAtom.base.length },
        }
      }
      const nextAtom: MathAtom = { ...parentAtom, sub: undefined }
      const nextRoot = updateRowAtPath(root, parentPath, (r) =>
        r.map((a, idx) => (idx === lastStep.atomIndex ? nextAtom : a)),
      )
      return {
        root: nextRoot,
        cursor: {
          path: [...parentPath, { atomIndex: lastStep.atomIndex, slot: 'base' }],
          offset: parentAtom.base.length,
        },
      }
    }
    if (lastStep.slot === 'sup' && (parentAtom.sup?.length ?? 0) === 0) {
      if (parentAtom.sub === undefined) {
        const nextRoot = updateRowAtPath(root, parentPath, (r) => [
          ...r.slice(0, lastStep.atomIndex),
          ...parentAtom.base,
          ...r.slice(lastStep.atomIndex + 1),
        ])
        return {
          root: nextRoot,
          cursor: { path: parentPath, offset: lastStep.atomIndex + parentAtom.base.length },
        }
      }
      const nextAtom: MathAtom = { ...parentAtom, sup: undefined }
      const nextRoot = updateRowAtPath(root, parentPath, (r) =>
        r.map((a, idx) => (idx === lastStep.atomIndex ? nextAtom : a)),
      )
      return {
        root: nextRoot,
        cursor: {
          path: [...parentPath, { atomIndex: lastStep.atomIndex, slot: 'sub' }],
          offset: parentAtom.sub.length,
        },
      }
    }
    if (
      lastStep.slot === 'base' &&
      parentAtom.base.length === 0 &&
      (parentAtom.sub?.length ?? 0) === 0 &&
      (parentAtom.sup?.length ?? 0) === 0
    ) {
      const nextRoot = updateRowAtPath(root, parentPath, (r) => [
        ...r.slice(0, lastStep.atomIndex),
        ...r.slice(lastStep.atomIndex + 1),
      ])
      return { root: nextRoot, cursor: { path: parentPath, offset: lastStep.atomIndex } }
    }
  }

  if (parentAtom.kind === 'frac') {
    if (lastStep.slot === 'den' && parentAtom.den.length === 0) {
      const nextRoot = updateRowAtPath(root, parentPath, (r) => [
        ...r.slice(0, lastStep.atomIndex),
        ...parentAtom.num,
        ...r.slice(lastStep.atomIndex + 1),
      ])
      return {
        root: nextRoot,
        cursor: { path: parentPath, offset: lastStep.atomIndex + parentAtom.num.length },
      }
    }
    if (lastStep.slot === 'num' && parentAtom.num.length === 0 && parentAtom.den.length === 0) {
      const nextRoot = updateRowAtPath(root, parentPath, (r) => [
        ...r.slice(0, lastStep.atomIndex),
        ...r.slice(lastStep.atomIndex + 1),
      ])
      return { root: nextRoot, cursor: { path: parentPath, offset: lastStep.atomIndex } }
    }
  }

  if (
    (parentAtom.kind === 'sqrt' || parentAtom.kind === 'accent' || parentAtom.kind === 'delim') &&
    lastStep.slot === 'body'
  ) {
    const nextRoot = updateRowAtPath(root, parentPath, (r) => [
      ...r.slice(0, lastStep.atomIndex),
      ...parentAtom.body,
      ...r.slice(lastStep.atomIndex + 1),
    ])
    return { root: nextRoot, cursor: { path: parentPath, offset: lastStep.atomIndex } }
  }

  if (parentAtom.kind === 'bigop') {
    if (lastStep.slot === 'lower' && (parentAtom.lower?.length ?? 0) === 0) {
      const nextAtom: MathAtom = { ...parentAtom, lower: undefined }
      const nextRoot = updateRowAtPath(root, parentPath, (r) =>
        r.map((a, idx) => (idx === lastStep.atomIndex ? nextAtom : a)),
      )
      return { root: nextRoot, cursor: { path: parentPath, offset: lastStep.atomIndex } }
    }
    if (lastStep.slot === 'upper' && (parentAtom.upper?.length ?? 0) === 0) {
      const nextAtom: MathAtom = { ...parentAtom, upper: undefined }
      const nextRoot = updateRowAtPath(root, parentPath, (r) =>
        r.map((a, idx) => (idx === lastStep.atomIndex ? nextAtom : a)),
      )
      return {
        root: nextRoot,
        cursor: parentAtom.lower
          ? {
              path: [...parentPath, { atomIndex: lastStep.atomIndex, slot: 'lower' }],
              offset: parentAtom.lower.length,
            }
          : { path: parentPath, offset: lastStep.atomIndex + 1 },
      }
    }
  }

  // Fallback: step left out of current slot
  return { root, cursor: moveCursorLeft(root, cursor) }
}

export function deleteForwardAt(root: MathRow, rawCursor: MathCursor): MathEditResult {
  const cursor = clampCursor(root, rawCursor)
  const row = getRowAtPath(root, cursor.path)
  if (!row || cursor.offset >= row.length) return { root, cursor }
  const next = row[cursor.offset]
  const slots = orderedSlotsOfAtom(next, cursor.offset)
  if (slots.length > 0 && !isAtomEmpty(next)) {
    return { root, cursor: { path: [...cursor.path, slots[0]], offset: 0 } }
  }
  const nextRoot = updateRowAtPath(root, cursor.path, (r) => [
    ...r.slice(0, cursor.offset),
    ...r.slice(cursor.offset + 1),
  ])
  return { root: nextRoot, cursor }
}

export function insertUnitAt(root: MathRow, rawCursor: MathCursor, unit: string): MathEditResult {
  const cursor = clampCursor(root, rawCursor)
  const row = getRowAtPath(root, cursor.path)
  const prev = row && cursor.offset > 0 ? row[cursor.offset - 1] : undefined
  const needSpace =
    prev !== undefined &&
    prev.kind !== 'space' &&
    !(prev.kind === 'char' && ['=', '+', '-', '('].includes(prev.value))
  const atoms: MathAtom[] = []
  if (needSpace && unit !== '°') {
    atoms.push({ id: nextAtomId(), kind: 'space', cmd: ',' })
  }
  if (unit === '°') {
    atoms.push(makeSymbolAtom('circ'))
  } else if (unit === 'Å') {
    atoms.push(makeSymbolAtom('AA'))
  } else if (unit === 'cm⁻¹') {
    atoms.push({
      id: nextAtomId(),
      kind: 'script',
      base: makeTextChars('cm', 'text'),
      sup: [makeCharAtom('-', 'math'), makeCharAtom('1', 'math')],
    })
  } else {
    atoms.push(...makeTextChars(unit, 'text'))
  }
  return insertAtomsAt(root, cursor, atoms)
}
