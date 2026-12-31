import { expect, test } from 'bun:test'
import { stripMathDelimiters } from '../../core/src/mathAst'
import { editedFormula } from '../src/formulaSource'

test('直接改源码沿用作者选择的定界符、缩进、行尾空格与换行', () => {
  for (const [original, display] of [
    ['$$  v=  3.2\\,\\mathrm{m/s}  $$', true],
    ['$$\n  v=3.2  \n$$', true],
    ['\\[v=3.2\\]', true],
    ['\\( v=3.2 \\)', false],
    ['$v=3.2$', false],
    ['\\begin{equation}\nv=3.2\n\\end{equation}', true],
  ] as const) {
    const tex = stripMathDelimiters(original)
    expect(editedFormula(original, tex.replace('3.2', '3.4'), display)).toBe(original.replace('3.2','3.4'))
  }
})

test('新公式与主动切换排版才选择相应的默认定界符', () => {
  expect(editedFormula('', 'a+b', true)).toBe('$$\na+b\n$$')
  expect(editedFormula('$$x$$', 'x', false)).toBe('$x$')
  expect(editedFormula('\\(v\\)', 'v', true)).toBe('$$\nv\n$$')
})
