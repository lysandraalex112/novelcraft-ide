import { expect, test } from 'bun:test'
import { resolveCaretEntity } from '../../core/src/browser'
import {
  book,
  chapterNo,
  diff,
  locate,
  lore,
  makeChapter,
  markdown,
  scholarlyBook,
  scholarlyLore,
  suggestions,
  wordCount,
} from '../src/book'
import { createBrowserBridge, normalizeMarkMode, restore } from '../src/bridge/hostBridge'

test('新建章节含中文章序和带引号的标题', () => {
  expect([9, 10, 11, 20, 23].map(chapterNo)).toEqual([
    '第九章',
    '第十章',
    '第十一章',
    '第二十章',
    '第二十三章',
  ])
  expect(makeChapter(2, '雪夜 "归人"').header).toContain('title: "雪夜 \\"归人\\""')
})

test('本地草稿往返保留头部原文、特殊字符和空段', () => {
  const draft = makeChapter(1, '断桥听雪', '', ['　雪* & _ \u005c “一”', '', '霜落。', ''])
  draft.header = draft.header.replace('status: drafting', 'status: drafting   # 初稿')
  const text = markdown(draft)
  const restored = restore({ ...draft, text }, draft.id)
  expect(restored).toEqual(draft)
  if (!restored) throw Error('未恢复')
  restored.paragraphs[2] = '霜落！'
  expect(markdown(restored)).toBe(text.replace('霜落。', '霜落！'))
  expect(wordCount(restored)).toBe(4)
})

test('不把无效的数据恢复到当前章节', () => {
  expect(restore({}, 'ch-001')).toBeUndefined()
  expect(restore({ ...book[0], text: markdown(book[0]) }, 'ch-002')).toBeUndefined()
  expect(restore({ ...book[0], text: markdown(book[0]), dismissed: [1] }, 'ch-001')).toBeUndefined()
})

test('按实际段落计算编辑器位置，包括空行和非 BMP 字符', () => {
  const change = suggestions[0]
  const chapter = makeChapter(1, '例子', '', ['甲𠀀乙', '', '在这里' + change.from + '。'])
  const hit = locate(chapter, change)
  expect(hit?.pos).toBe(12)
  expect(hit?.end).toBe(12 + change.from.length)
  expect(hit?.line).toBe(2)
})

test('拒绝失效、同段重复或跨段重复的建议', () => {
  const change = suggestions[0]
  for (const lines of [['原文已变'], [change.from.repeat(2)], [change.from, '', change.from]]) {
    expect(locate(makeChapter(1, '例子', '', lines), change)).toBeUndefined()
  }
})

test('按中文词边界 LCS 展示修订，既可还原原句又保留句中未改片段', () => {
  for (const change of [...suggestions, { from: '风起。', to: '风起雪落。', why: '' }]) {
    const { prefix, before, after, suffix } = diff(change)
    expect(prefix + before + suffix).toBe(change.from)
    expect(prefix + after + suffix).toBe(change.to)
  }
  expect(diff(suggestions[0]).prefix).toBe('林风')
  const midDiff = diff({ from: '他慢步走上断桥尽头', to: '他快步走上断桥石阶', why: '' })
  expect(midDiff.tokens.some((t) => t.kind === 'equal' && t.text.includes('走上断桥'))).toBe(true)
})

test('学术考据预览预设包含康德多版本原典与钙钛矿模拟数值漂移检测', () => {
  const bridge = createBrowserBridge('scholarly')
  expect(scholarlyLore[0].variants?.length).toBe(3)
  const diags = bridge.diagnostics?.(scholarlyBook[1]) ?? []
  const drift = diags.find((d) => d.kind === 'drift')
  expect(drift).toBeDefined()
  expect(drift?.replacement).toBe('1.38 eV')
})

test('青云问道第一章中光标位于苏晴时精确打开苏晴而非首个词条林风，且三档预设兼容旧配置', () => {
  const ch1 = book[0]
  const lineIdx = ch1.paragraphs.findIndex((p) => p.includes('苏晴'))
  const col = ch1.paragraphs[lineIdx].indexOf('苏晴')
  const matched = resolveCaretEntity(ch1.paragraphs, ch1.refLinks, lore, {
    line: lineIdx,
    fromOffset: col + 1,
    toOffset: col + 1,
  })
  expect(matched).not.toBeNull()
  expect(lore[matched!.entryIndex].name).toBe('苏晴')

  expect(normalizeMarkMode('immerse', true)).toBe('immerse')
  expect(normalizeMarkMode('research', true)).toBe('research')
  expect(normalizeMarkMode(undefined, false)).toBe('immerse')
  expect(normalizeMarkMode(undefined, true)).toBe('write')
})
