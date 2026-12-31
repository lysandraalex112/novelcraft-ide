import { expect, test } from 'bun:test'
import { currentHitIndex, findProse, type SearchRequest } from '../src/find'
import { applyReplacements } from '../src/revisions'

function search(lines: string[], query: string, options: Partial<SearchRequest> = {}) {
  return findProse({ lines, query, exact: false, whole: false, regex: false, ...options })
}

test('逐处替换跳过新写入的同名词，跨段后停在末尾，删除时保留相邻命中', () => {
  const hits = search(['林风师兄林风', '林风'], '林风').hits
  expect(currentHitIndex(hits, {line: 0, start: 4})).toBe(1)
  expect(currentHitIndex(hits, {line: 0, start: 8})).toBe(2)
  expect(currentHitIndex(hits, {line: 1, start: 4})).toBe(-1)
  expect(currentHitIndex(hits, {line: 0, start: 0})).toBe(0)
})

test('查找以原文偏移替换，保留软换行、表情和显式引用', () => {
  const lines = ['🌨雪\n雪，[[雪|雪]][@雪][雪][雪][雪](路径(雪))<!-- @note: 雪 -->雪', '[雪]: 雪.md']
  const { hits } = search(lines, '雪')
  expect(hits.map(h => h.start)).toEqual([2, 4, lines[0].length - 1])
  expect(applyReplacements(lines, hits.map(h => ({ ...h, to: '细雨' })))).toEqual([
    '🌨细雨\n细雨，[[雪|雪]][@雪][雪][雪][雪](路径(雪))<!-- @note: 雪 -->细雨', lines[1],
  ])
  expect(search(lines, '雪，[[雪').hits).toHaveLength(0)
})

test('跨段公式、代码和批注不改动，未闭合结构保守跳过', () => {
  const lines = [
    '雪$雪$\\(雪\\)\\[雪\\]$$雪', '雪$$雪', '\\begin{align*}雪', '雪\\end{align*}',
    '~~~md', '雪', '~~~', '\x60雪\x60雪<!-- @note: 雪', '雪 -->雪', '$$雪', '雪',
  ]
  expect(search(lines, '雪').hits.map(h => h.line)).toEqual([0, 1, 7, 8])
})

test('全词匹配遵循中文分词，支持字面符号、大小写和非空正则匹配', () => {
  expect(search(['北京，北京大学。'], '北', { whole: true }).hits).toHaveLength(0)
  expect(search(['北京，春天。'], '北京', { whole: true }).hits).toHaveLength(1)
  expect(search(['A.a.a'], 'a.').hits).toHaveLength(2)
  expect(search(['A.a.a'], 'a.', { exact: true }).hits).toHaveLength(1)
  expect(search(['雪落雪停'], '雪[落停]', { regex: true }).hits).toHaveLength(2)
  expect(search(['雪落'], '(?=雪)', { regex: true }).hits).toHaveLength(0)
  expect(search(['雪落'], '(', { regex: true }).error).toBe('正则表达式有误')
  expect(search(['雪'.repeat(10001)], '雪').hits).toHaveLength(0)
})
