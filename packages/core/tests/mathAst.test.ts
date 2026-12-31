import { describe, expect, test } from 'bun:test'
import {
  deleteBackwardAt,
  insertBigOpAt,
  insertFractionAt,
  insertMatrixAt,
  insertScriptAt,
  insertSqrtAt,
  insertTypedTextAt,
  insertUnitAt,
  moveCursorLeft,
  moveCursorRight,
  moveCursorTab,
  moveCursorVertical,
  parseLatexToAst,
  serializeAstToLatex,
  type MathCursor,
} from '../src/mathAst'

describe('离线可视化公式 AST 解析、编辑与 LaTeX 往返', () => {
  test('学术示例中的所有真实公式无损解析并干净序列化回 LaTeX', () => {
    const samples = [
      'E_{\\text{cut}} = 520\\,\\text{eV}',
      '\\alpha\\text{-CsPbI}_3',
      '300\\,\\text{K}',
      'E_g',
      'E_g^{\\text{HSE06+SOC}} = E_{\\text{CBM}} - E_{\\text{VBM}} = 1.38\\,\\text{eV}',
      '(110)',
      '\\delta\\text{-CsPbI}_3',
    ]
    for (const tex of samples) {
      const ast = parseLatexToAst(tex)
      expect(serializeAstToLatex(ast)).toBe(tex)
    }
  })

  test('直接点击槽位可视化修改数值与下标，无需手写 LaTeX 代码', () => {
    let ast = parseLatexToAst('E_{\\text{cut}} = 520\\,\\text{eV}')
    // Root atoms: [0: script(E, sub: cut), 1: '=', 2: '5', 3: '2', 4: '0', 5: space(','), 6: 'e', 7: 'V']
    // Delete '20' and type '50' -> 550
    let cursor: MathCursor = { path: [], offset: 5 }
    ;({ root: ast, cursor } = deleteBackwardAt(ast, cursor)) // remove '0'
    ;({ root: ast, cursor } = deleteBackwardAt(ast, cursor)) // remove '2'
    ;({ root: ast, cursor } = insertTypedTextAt(ast, cursor, '50'))
    expect(serializeAstToLatex(ast)).toBe('E_{\\text{cut}} = 550\\,\\text{eV}')

    // Edit subscript 'cut' -> 'cutoff' (automatically inherits upright text style!)
    cursor = { path: [{ atomIndex: 0, slot: 'sub' }], offset: 3 }
    ;({ root: ast, cursor } = insertTypedTextAt(ast, cursor, 'off'))
    expect(serializeAstToLatex(ast)).toBe('E_{\\text{cutoff}} = 550\\,\\text{eV}')
  })

  test('通过自然按键 /、_、^ 与运算捷径搭建分式、上下标与希腊符号', () => {
    let ast = parseLatexToAst('')
    let cursor: MathCursor = { path: [], offset: 0 }
    ;({ root: ast, cursor } = insertTypedTextAt(ast, cursor, 'E_g'))
    expect(serializeAstToLatex(ast)).toBe('E_g')

    // Exit subscript, add '=' and a fraction via '/'
    cursor = moveCursorRight(ast, cursor)
    ;({ root: ast, cursor } = insertTypedTextAt(ast, cursor, '=hc/'))
    ;({ root: ast, cursor } = insertTypedTextAt(ast, cursor, 'x'))
    expect(serializeAstToLatex(ast)).toBe('E_g = \\frac{hc}{x}')

    // Vertical navigation between denominator and numerator
    const up = moveCursorVertical(ast, cursor, 'up')
    expect(up.path[up.path.length - 1]).toEqual({ atomIndex: 2, slot: 'num' })
    const down = moveCursorVertical(ast, up, 'down')
    expect(down.path[down.path.length - 1]).toEqual({ atomIndex: 2, slot: 'den' })

    // Auto-convert <= and -> in math mode
    cursor = moveCursorTab(ast, down)
    ;({ root: ast, cursor } = insertTypedTextAt(ast, cursor, '<=1.5'))
    ;({ root: ast, cursor } = insertUnitAt(ast, cursor, 'eV'))
    expect(serializeAstToLatex(ast)).toBe('E_g = \\frac{hc}{x}\\leq1.5\\,\\text{eV}')
  })

  test('支持根号、求和、矩阵与未知宏原样保留，退格安全展开不误删整块', () => {
    let ast = parseLatexToAst('')
    let cursor: MathCursor = { path: [], offset: 0 }
    ;({ root: ast, cursor } = insertBigOpAt(ast, cursor, 'sum', true))
    ;({ root: ast, cursor } = insertTypedTextAt(ast, cursor, 'i=1'))
    cursor = moveCursorTab(ast, cursor)
    ;({ root: ast, cursor } = insertTypedTextAt(ast, cursor, 'n'))
    cursor = moveCursorTab(ast, cursor)
    ;({ root: ast, cursor } = insertSqrtAt(ast, cursor, false))
    ;({ root: ast, cursor } = insertTypedTextAt(ast, cursor, 'x_i'))
    expect(serializeAstToLatex(ast)).toBe('\\sum_{i = 1}^n\\sqrt{x_i}')

    // Matrix creation & round-trip
    let matAst = parseLatexToAst('')
    let matCur: MathCursor = { path: [], offset: 0 }
    ;({ root: matAst, cursor: matCur } = insertMatrixAt(matAst, matCur, 'pmatrix', 2, 2))
    ;({ root: matAst, cursor: matCur } = insertTypedTextAt(matAst, matCur, '1'))
    matCur = moveCursorTab(matAst, matCur)
    ;({ root: matAst, cursor: matCur } = insertTypedTextAt(matAst, matCur, '0'))
    matCur = moveCursorTab(matAst, matCur)
    ;({ root: matAst, cursor: matCur } = insertTypedTextAt(matAst, matCur, '0'))
    matCur = moveCursorTab(matAst, matCur)
    ;({ root: matAst, cursor: matCur } = insertTypedTextAt(matAst, matCur, '1'))
    expect(serializeAstToLatex(matAst)).toBe('\\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}')
    expect(serializeAstToLatex(parseLatexToAst(serializeAstToLatex(matAst)))).toBe(
      '\\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}',
    )

    // Backspace inside empty denominator unwraps numerator back into parent row
    let fAst = parseLatexToAst('x')
    let fCur: MathCursor = { path: [], offset: 1 }
    ;({ root: fAst, cursor: fCur } = insertFractionAt(fAst, fCur, true))
    ;({ root: fAst, cursor: fCur } = deleteBackwardAt(fAst, fCur))
    expect(serializeAstToLatex(fAst)).toBe('x')
    expect(fCur).toEqual({ path: [], offset: 1 })

    // Backspace after non-empty script steps inside rather than wiping whole script
    let sAst = parseLatexToAst('E_g')
    const stepped = deleteBackwardAt(sAst, { path: [], offset: 1 })
    expect(stepped.cursor).toEqual({ path: [{ atomIndex: 0, slot: 'sub' }], offset: 1 })
    expect(serializeAstToLatex(stepped.root)).toBe('E_g')

    // Unknown macro preserved losslessly
    const exotic = parseLatexToAst('\\customMacro{foo} + x')
    expect(serializeAstToLatex(exotic)).toBe('\\customMacro{foo} + x')

    // Left cursor traversal returns cleanly to root 0
    let walkCur: MathCursor = { path: [], offset: 1 }
    let guard = 0
    while ((walkCur.path.length > 0 || walkCur.offset > 0) && guard < 20) {
      walkCur = moveCursorLeft(sAst, walkCur)
      guard++
    }
    expect(walkCur).toEqual({ path: [], offset: 0 })
  })

  test('在已有下标的基础上补充上标不会覆盖原下标', () => {
    let ast = parseLatexToAst('E_g')
    let cursor: MathCursor = { path: [], offset: 1 }
    ;({ root: ast, cursor } = insertScriptAt(ast, cursor, 'sup'))
    ;({ root: ast, cursor } = insertTypedTextAt(ast, cursor, '0'))
    expect(serializeAstToLatex(ast)).toBe('E_g^0')
  })
})
