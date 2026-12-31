import { expect, test } from 'bun:test'
import { dictionary } from '../src/entries'

test('标识优先命中长词，按编辑器使用的 UTF-16 位置对齐别名和特殊符号', () => {
  const base = { kind: '人物', summary: '', detail: '', origin: '' }
  const lookup = dictionary([
    { ...base, name: '沈秋' },
    { ...base, name: '沈秋水', aliases: ['沈(二)', '小[秋]'] },
  ])
  expect(lookup('𠮷沈秋水、沈秋、沈(二)与小[秋]')).toEqual([
    { start: 2, length: 3, index: 1 },
    { start: 6, length: 2, index: 0 },
    { start: 9, length: 4, index: 1 },
    { start: 14, length: 4, index: 1 },
  ])
  expect(dictionary([])('林风')).toEqual([])
})
