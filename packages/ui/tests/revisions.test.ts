import { expect, test } from 'bun:test'
import { applyReplacements } from '../src/revisions'

test('同一句出现两次时只改指定位置，整批用原始偏移', () => {
  const lines = ['甲甲甲甲', '灯亮，灯亮']
  const edits = [
    { line: 1, start: 3, from: '灯亮', to: '天明了' },
    { line: 0, start: 0, from: '甲', to: '风雪' },
    { line: 0, start: 3, from: '甲', to: '乙' },
  ]
  expect(applyReplacements(lines, edits)).toEqual(['风雪甲甲乙', '灯亮，天明了'])
  expect(applyReplacements(lines, [...edits, edits[0]])).toBeUndefined()
  expect(applyReplacements(['已变化'], edits)).toBeUndefined()
  expect(lines).toEqual(['甲甲甲甲', '灯亮，灯亮'])
})
