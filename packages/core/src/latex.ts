/**
 * Zero-dependency offline LaTeX-to-MathML renderer targeting Chromium/Electron native MathML.
 * Supports display (`$$...$$`) and inline (`$...$`) academic formulas across physics,
 * chemistry, materials science, and symbolic logic without external CDN or font bundles.
 */

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const SYMBOLS: Record<string, { char: string; tag: 'mi' | 'mo' | 'mn' }> = {
  // Lowercase Greek
  alpha: { char: 'α', tag: 'mi' },
  beta: { char: 'β', tag: 'mi' },
  gamma: { char: 'γ', tag: 'mi' },
  delta: { char: 'δ', tag: 'mi' },
  epsilon: { char: 'ϵ', tag: 'mi' },
  varepsilon: { char: 'ε', tag: 'mi' },
  zeta: { char: 'ζ', tag: 'mi' },
  eta: { char: 'η', tag: 'mi' },
  theta: { char: 'θ', tag: 'mi' },
  vartheta: { char: 'ϑ', tag: 'mi' },
  iota: { char: 'ι', tag: 'mi' },
  kappa: { char: 'κ', tag: 'mi' },
  lambda: { char: 'λ', tag: 'mi' },
  mu: { char: 'μ', tag: 'mi' },
  nu: { char: 'ν', tag: 'mi' },
  xi: { char: 'ξ', tag: 'mi' },
  pi: { char: 'π', tag: 'mi' },
  rho: { char: 'ρ', tag: 'mi' },
  sigma: { char: 'σ', tag: 'mi' },
  tau: { char: 'τ', tag: 'mi' },
  upsilon: { char: 'υ', tag: 'mi' },
  phi: { char: 'ϕ', tag: 'mi' },
  varphi: { char: 'φ', tag: 'mi' },
  chi: { char: 'χ', tag: 'mi' },
  psi: { char: 'ψ', tag: 'mi' },
  omega: { char: 'ω', tag: 'mi' },
  // Uppercase Greek
  Gamma: { char: 'Γ', tag: 'mi' },
  Delta: { char: 'Δ', tag: 'mi' },
  Theta: { char: 'Θ', tag: 'mi' },
  Lambda: { char: 'Λ', tag: 'mi' },
  Xi: { char: 'Ξ', tag: 'mi' },
  Pi: { char: 'Π', tag: 'mi' },
  Sigma: { char: 'Σ', tag: 'mi' },
  Upsilon: { char: 'Υ', tag: 'mi' },
  Phi: { char: 'Φ', tag: 'mi' },
  Psi: { char: 'Ψ', tag: 'mi' },
  Omega: { char: 'Ω', tag: 'mi' },
  // Operators, physics, chemistry & logic
  pm: { char: '±', tag: 'mo' },
  mp: { char: '∓', tag: 'mo' },
  times: { char: '×', tag: 'mo' },
  cdot: { char: '·', tag: 'mo' },
  div: { char: '÷', tag: 'mo' },
  ast: { char: '∗', tag: 'mo' },
  star: { char: '⋆', tag: 'mo' },
  circ: { char: '°', tag: 'mo' },
  deg: { char: '°', tag: 'mo' },
  degree: { char: '°', tag: 'mo' },
  neq: { char: '≠', tag: 'mo' },
  ne: { char: '≠', tag: 'mo' },
  approx: { char: '≈', tag: 'mo' },
  sim: { char: '∼', tag: 'mo' },
  simeq: { char: '≃', tag: 'mo' },
  equiv: { char: '≡', tag: 'mo' },
  propto: { char: '∝', tag: 'mo' },
  le: { char: '≤', tag: 'mo' },
  leq: { char: '≤', tag: 'mo' },
  ge: { char: '≥', tag: 'mo' },
  geq: { char: '≥', tag: 'mo' },
  ll: { char: '≪', tag: 'mo' },
  gg: { char: '≫', tag: 'mo' },
  to: { char: '→', tag: 'mo' },
  rightarrow: { char: '→', tag: 'mo' },
  leftarrow: { char: '←', tag: 'mo' },
  leftrightarrow: { char: '↔', tag: 'mo' },
  Rightarrow: { char: '⇒', tag: 'mo' },
  Leftarrow: { char: '⇐', tag: 'mo' },
  Leftrightarrow: { char: '⇔', tag: 'mo' },
  iff: { char: '⟺', tag: 'mo' },
  implies: { char: '⟹', tag: 'mo' },
  mapsto: { char: '↦', tag: 'mo' },
  sum: { char: '∑', tag: 'mo' },
  prod: { char: '∏', tag: 'mo' },
  int: { char: '∫', tag: 'mo' },
  iint: { char: '∬', tag: 'mo' },
  oint: { char: '∮', tag: 'mo' },
  partial: { char: '∂', tag: 'mo' },
  nabla: { char: '∇', tag: 'mo' },
  infty: { char: '∞', tag: 'mi' },
  hbar: { char: 'ℏ', tag: 'mi' },
  ell: { char: 'ℓ', tag: 'mi' },
  AA: { char: 'Å', tag: 'mi' },
  forall: { char: '∀', tag: 'mo' },
  exists: { char: '∃', tag: 'mo' },
  nexists: { char: '∄', tag: 'mo' },
  neg: { char: '¬', tag: 'mo' },
  lnot: { char: '¬', tag: 'mo' },
  land: { char: '∧', tag: 'mo' },
  lor: { char: '∨', tag: 'mo' },
  vdash: { char: '⊢', tag: 'mo' },
  models: { char: '⊨', tag: 'mo' },
  in: { char: '∈', tag: 'mo' },
  notin: { char: '∉', tag: 'mo' },
  subset: { char: '⊂', tag: 'mo' },
  subseteq: { char: '⊆', tag: 'mo' },
  supset: { char: '⊃', tag: 'mo' },
  supseteq: { char: '⊇', tag: 'mo' },
  cup: { char: '∪', tag: 'mo' },
  cap: { char: '∩', tag: 'mo' },
  emptyset: { char: '∅', tag: 'mi' },
  varnothing: { char: '∅', tag: 'mi' },
  langle: { char: '⟨', tag: 'mo' },
  rangle: { char: '⟩', tag: 'mo' },
  dots: { char: '…', tag: 'mo' },
  ldots: { char: '…', tag: 'mo' },
  cdots: { char: '⋯', tag: 'mo' },
  cdotp: { char: '·', tag: 'mo' },
  prime: { char: '′', tag: 'mo' },
  dagger: { char: '†', tag: 'mo' },
  perp: { char: '⊥', tag: 'mo' },
  parallel: { char: '∥', tag: 'mo' },
  angle: { char: '∠', tag: 'mo' },
}

const FUNCTIONS = new Set([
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
  'lim',
  'sup',
  'inf',
  'max',
  'min',
  'arg',
  'det',
  'dim',
  'ker',
  'hom',
  'deg',
  'gcd',
  'Pr',
])

const BIG_OPS = new Set(['sum', 'prod', 'int', 'iint', 'oint', 'lim', 'sup', 'inf', 'max', 'min'])

const ACCENTS: Record<string, string> = {
  hat: '^',
  widehat: '^',
  bar: '¯',
  overline: '¯',
  vec: '→',
  tilde: '~',
  widetilde: '~',
  dot: '˙',
  ddot: '¨',
}

const SPACES: Record<string, string> = {
  ',': '0.167em',
  ':': '0.222em',
  ';': '0.278em',
  ' ': '0.25em',
  quad: '1em',
  qquad: '2em',
  '!': '-0.167em',
}

class LatexParser {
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

  private parseAtom(): { xml: string; isBigOp?: boolean } {
    this.skipWs()
    if (this.eof()) return { xml: '' }
    const ch = this.peek()

    if (ch === '{') {
      this.pos++
      const inner = this.parseSequence('}')
      if (this.peek() === '}') this.pos++
      return { xml: `<mrow>${inner}</mrow>` }
    }

    if (ch === '\\') {
      const cmd = this.readCommandName()
      if (cmd in SPACES) {
        return { xml: `<mspace width="${SPACES[cmd]}"/>` }
      }
      if (cmd === '{' || cmd === '}' || cmd === '%' || cmd === '_' || cmd === '&' || cmd === '#') {
        return { xml: `<mo>${escapeXml(cmd)}</mo>` }
      }
      if (cmd === '\\') {
        return { xml: `<mspace linebreak="newline"/>` }
      }
      if (cmd === 'left' || cmd === 'right') {
        this.skipWs()
        let delim = ''
        if (this.peek() === '\\') {
          const dCmd = this.readCommandName()
          delim = dCmd in SYMBOLS ? SYMBOLS[dCmd].char : dCmd
        } else if (!this.eof()) {
          delim = this.src[this.pos++]
        }
        if (delim === '.' || !delim) return { xml: '' }
        return { xml: `<mo stretchy="true">${escapeXml(delim)}</mo>` }
      }
      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
        const num = this.parseArg()
        const den = this.parseArg()
        return { xml: `<mfrac><mrow>${num}</mrow><mrow>${den}</mrow></mfrac>` }
      }
      if (cmd === 'sqrt') {
        const idx = this.readBracketGroup()
        const body = this.parseArg()
        if (idx !== null) {
          const idxXml = new LatexParser(idx).parseAll()
          return { xml: `<mroot><mrow>${body}</mrow><mrow>${idxXml}</mrow></mroot>` }
        }
        return { xml: `<msqrt><mrow>${body}</mrow></msqrt>` }
      }
      if (
        cmd === 'text' ||
        cmd === 'textrm' ||
        cmd === 'mathrm' ||
        cmd === 'operatorname' ||
        cmd === 'textbf' ||
        cmd === 'mathbf' ||
        cmd === 'boldsymbol' ||
        cmd === 'mathit' ||
        cmd === 'mathcal' ||
        cmd === 'mathbb' ||
        cmd === 'ce'
      ) {
        const raw = this.readRawBraceGroup()
        const variant =
          cmd === 'textbf' || cmd === 'mathbf' || cmd === 'boldsymbol'
            ? ' mathvariant="bold"'
            : cmd === 'mathit'
              ? ' mathvariant="italic"'
              : cmd === 'mathcal'
                ? ' mathvariant="script"'
                : cmd === 'mathbb'
                  ? ' mathvariant="double-struck"'
                  : ' mathvariant="normal"'
        const tag = cmd === 'text' || cmd === 'textrm' || cmd === 'textbf' ? 'mtext' : 'mi'
        return { xml: `<${tag}${variant}>${escapeXml(raw)}</${tag}>` }
      }
      if (cmd in ACCENTS) {
        const base = this.parseArg()
        return { xml: `<mover accent="true"><mrow>${base}</mrow><mo>${ACCENTS[cmd]}</mo></mover>` }
      }
      if (cmd === 'underline') {
        const base = this.parseArg()
        return { xml: `<munder><mrow>${base}</mrow><mo>_</mo></munder>` }
      }
      if (cmd === 'begin') {
        const env = this.readRawBraceGroup().trim()
        return { xml: this.parseEnvironment(env) }
      }
      if (FUNCTIONS.has(cmd)) {
        return { xml: `<mi mathvariant="normal">${escapeXml(cmd)}</mi>`, isBigOp: BIG_OPS.has(cmd) }
      }
      if (cmd in SYMBOLS) {
        const sym = SYMBOLS[cmd]
        return { xml: `<${sym.tag}>${sym.char}</${sym.tag}>`, isBigOp: BIG_OPS.has(cmd) }
      }
      return { xml: `<mi>${escapeXml(cmd)}</mi>` }
    }

    // Numeric literal (including decimals like 1.38)
    if (/[0-9]/.test(ch)) {
      const start = this.pos
      while (!this.eof() && /[0-9.]/.test(this.src[this.pos])) this.pos++
      return { xml: `<mn>${escapeXml(this.src.slice(start, this.pos))}</mn>` }
    }

    // ASCII identifier
    if (/[A-Za-z]/.test(ch)) {
      this.pos++
      return { xml: `<mi>${escapeXml(ch)}</mi>` }
    }

    // Non-ASCII letters (e.g. CJK words inside formula)
    if (/\p{L}/u.test(ch)) {
      const start = this.pos
      while (!this.eof() && /\p{L}/u.test(this.src[this.pos]) && !/[A-Za-z]/.test(this.src[this.pos])) {
        this.pos++
      }
      return { xml: `<mtext>${escapeXml(this.src.slice(start, this.pos))}</mtext>` }
    }

    // Single operator / delimiter
    this.pos++
    const mapped = ch === '-' ? '−' : ch === "'" ? '′' : ch
    return { xml: `<mo>${escapeXml(mapped)}</mo>` }
  }

  private parseArg(): string {
    this.skipWs()
    if (this.peek() === '{') {
      this.pos++
      const inner = this.parseSequence('}')
      if (this.peek() === '}') this.pos++
      return inner
    }
    return this.parseAtom().xml
  }

  private parseEnvironment(env: string): string {
    const endTag = `\\end{${env}}`
    const endIdx = this.src.indexOf(endTag, this.pos)
    const body = endIdx >= 0 ? this.src.slice(this.pos, endIdx) : this.src.slice(this.pos)
    this.pos = endIdx >= 0 ? endIdx + endTag.length : this.src.length

    const rows = body
      .split(/\\\\/)
      .map((r) => r.trim())
      .filter(Boolean)
      .map((row) => {
        const cols = row
          .split('&')
          .map((c) => `<mtd>${new LatexParser(c.trim()).parseAll()}</mtd>`)
          .join('')
        return `<mtr>${cols}</mtr>`
      })
      .join('')
    const table = `<mtable>${rows}</mtable>`
    if (env === 'pmatrix')
      return `<mrow><mo stretchy="true">(</mo>${table}<mo stretchy="true">)</mo></mrow>`
    if (env === 'bmatrix')
      return `<mrow><mo stretchy="true">[</mo>${table}<mo stretchy="true">]</mo></mrow>`
    if (env === 'vmatrix')
      return `<mrow><mo stretchy="true">|</mo>${table}<mo stretchy="true">|</mo></mrow>`
    if (env === 'cases') return `<mrow><mo stretchy="true">{</mo>${table}</mrow>`
    return table
  }

  private parseItem(): string {
    const base = this.parseAtom()
    if (!base.xml) return ''
    let sub: string | null = null
    let sup: string | null = null

    while (true) {
      this.skipWs()
      const next = this.peek()
      if (next === '_' && sub === null) {
        this.pos++
        sub = this.parseArg()
      } else if (next === '^' && sup === null) {
        this.pos++
        sup = this.parseArg()
      } else if (next === "'" && sup === null) {
        let primes = ''
        while (this.peek() === "'") {
          primes += '′'
          this.pos++
        }
        sup = `<mo>${primes}</mo>`
      } else {
        break
      }
    }

    if (sub !== null && sup !== null) {
      const tag = base.isBigOp ? 'munderover' : 'msubsup'
      return `<${tag}>${base.xml}<mrow>${sub}</mrow><mrow>${sup}</mrow></${tag}>`
    }
    if (sub !== null) {
      const tag = base.isBigOp ? 'munder' : 'msub'
      return `<${tag}>${base.xml}<mrow>${sub}</mrow></${tag}>`
    }
    if (sup !== null) {
      const tag = base.isBigOp ? 'mover' : 'msup'
      return `<${tag}>${base.xml}<mrow>${sup}</mrow></${tag}>`
    }
    return base.xml
  }

  private parseSequence(stopChar?: string): string {
    const parts: string[] = []
    while (!this.eof()) {
      this.skipWs()
      if (this.eof()) break
      if (stopChar && this.peek() === stopChar) break
      if (this.peek() === '}' && stopChar !== '}') {
        this.pos++
        continue
      }
      const before = this.pos
      const item = this.parseItem()
      if (item) parts.push(item)
      if (this.pos === before) this.pos++
    }
    return parts.join('')
  }

  parseAll(): string {
    return this.parseSequence()
  }
}

/** Only complete delimiters are rendered. An unfinished equation remains editable. */
// A note next to a display equation belongs to the paragraph, never to the
// editable LaTeX range. Preserve UTF-16 positions and all surrounding spacing.
export function displayEquationRange(text: string) {
  const visible = text.includes('<!--')
    ? text.replace(/<!--\s*@note:[\s\S]*?-->/g, note => ' '.repeat(note.length))
    : text
  const start = visible.search(/\S/)
  if (start < 0) return
  const end = visible.trimEnd().length
  const raw = text.slice(start, end)
  if (raw.includes('<!--')) return
  const tex = displayEquation(raw)
  if (tex) return { start, end, raw, tex }
}

export function displayEquation(text: string): string | undefined {
  const source = text.trim()
  const delimited = /^\$\$([\s\S]+)\$\$$/.exec(source) ?? /^\\\[([\s\S]+)\\\]$/.exec(source)
  if (delimited) return delimited[1].trim() || undefined
  const env = /^\\begin\{((?:equation|align|gather|multline|aligned)\*?)\}([\s\S]*?)\\end\{\1\}$/.exec(
    source,
  )
  if (!env) return
  return env[1].startsWith('equation') ? env[2].trim() || undefined : source
}

export function renderLatexToMathML(tex: string, display: boolean): string {
  const cleaned = tex
    .trim()
    .replace(/^\$\$\s*/, '')
    .replace(/\s*\$\$$/, '')
    .replace(/^\$/, '')
    .replace(/\$$/, '')
    .trim()
  if (!cleaned) return ''
  const inner = new LatexParser(cleaned).parseAll()
  return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${display ? 'block' : 'inline'}"><mrow>${inner}</mrow></math>`
}
