import { expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { importManuscript } from '../src'
import {
  displayEquation,
  lintChapter,
  chapterFromText,
  withParagraphs,
  reviewItemsFromBaselineDiff,
  smartFormatChineseProse,
} from '../src/browser'

test('追加新段不借用文件末尾空白，保存并重开仍是两个段落', () => {
  for (const nl of ['\n', '\r\n'] as const)
    for (const tail of ['', nl, nl + nl]) {
      const header = ['---', 'title: 试稿 # 保留', '---', ''].join(nl)
      const ch = chapterFromText(header + '甲。' + tail, '测试')
      const next = withParagraphs(ch, ['甲。', '新段。'])
      expect(next).toBe(header + '甲。' + nl + nl + '新段。' + tail)
      expect(chapterFromText(next, '测试').paragraphs).toEqual(['甲。', '新段。'])
    }
})

test('混合换行和原有空白在编辑时保真', () => {
  const text = '序\r\n甲\n乙。\r\n\r\n丙。\n \n尾。'
  const ch = chapterFromText(text, '试稿')
  expect(withParagraphs(ch, ch.paragraphs)).toBe(text)
  expect(withParagraphs(ch, ['序\n甲\n乙。', '丁。', '尾。'])).toBe(text.replace('丙', '丁'))
})

test('前文改字后再插段或删段，不规整经过的原有空白行', () => {
  const raw = '\uFEFF---\r\ntitle: "潮声"  # 保留\r\n附注: [甲, 乙]\r\n---\r\n\r\n' +
    '早潮。\r\n \r\n江心的船。\r\n\r\n\r\n雨夜。\r\n\t\r\n港口。\r\n  \r\n天明。\r\n'
  const old = chapterFromText(raw, '原稿')
  const first = raw.replace('早潮。', '早潮。迟来。')
  for (const edited of [
    first.replace('天明。', '潮平。\r\n\r\n天明。'),
    first.replace('雨夜。\r\n\t\r\n', ''),
    first.replace('港口。', '月色。\r\n\r\n港口。').replace('天明。', '天亮。'),
    first.replace('江心的船。', '水鸟。\r\n\r\n江心的船。').replace('天明。', '江月。\r\n\r\n天明。'),
  ]) {
    expect(withParagraphs(old, chapterFromText(edited, '改稿').paragraphs)).toBe(edited)
  }
})

test('插段与修改跨越代码围栏、重句和软换行时保留各自的原始行尾', () => {
  const raw = '首句。\r\n \r\n回声。\n\n\n```txt\n甲\r\n乙\n```\r\n\t\r\n回声。\r\n\r\n尾句。  \n'
  const ch = chapterFromText(raw, '原稿')
  const after = raw.replace('首句。', '改过。').replace('```txt', '原样。\r\n\r\n```txt').replace('尾句。', '改过的尾句。')
  const next = chapterFromText(after, '改稿')
  expect(withParagraphs(ch, next.paragraphs)).toBe(after)
  const changed = '岸\r\n桥\n风\r\n雨\n灯'
  const input = chapterFromText(changed, '软换行')
  expect(withParagraphs(input, ['新岸\n桥\n海\n风\n雨\n灯'])).toBe('新岸\r\n桥\n海\r\n风\r\n雨\n灯')
})

test('拆段在断开处补分隔符，旧段落末尾留白仍跟在后半段后面', () => {
  const raw = '起风。\n \n甲乙。\n\t\n丙。\n\n尾声。'
  const ch = chapterFromText(raw, '原稿')
  const next = ['起风。', '甲', '乙。', '丙。', '结尾。']
  expect(withParagraphs(ch, next)).toBe('起风。\n \n甲\n\n乙。\n\t\n丙。\n\n结尾。')
})

test('同一事务前插后删与前删后插，未动段的软换行、制表符与页首逐字节保留', () => {
  const raw = '\uFEFF---\r\ntitle: "潮声" # 不动\r\nz: 003\r\n---\r\n\r\n' +
    '甲。\r\n \r\n乙。\r\n\t\r\n公式 $a\\,b$。\n下句。\r\n  \r\n丙。\r\n\r\n\r\n丁。\r\n'
  for (const modified of [
    raw.replace('乙。', '插入。\r\n\r\n乙。').replace('丙。\r\n\r\n\r\n', ''),
    raw.replace('乙。\r\n\t\r\n', '').replace('丁。', '新增。\r\n\r\n丁。'),
    raw.replace('乙。', '插入。\r\n\r\n又一段。\r\n\r\n乙。').replace('丙。\r\n\r\n\r\n', ''),
  ]) {
    const updated = chapterFromText(modified, '改稿').paragraphs
    expect(withParagraphs(chapterFromText(raw, '底稿'), updated)).toBe(modified)
  }
})

test('长章中相隔数千段的两处插入保留中间各段，不扩展为整章比对表', () => {
  const raw = Array.from({length:8000}, (_, i) => '记事' + i + '。').join('\n \n')
  const chapter = chapterFromText(raw, '原稿')
  const out = raw.replace('记事8。','潮水。\n\n记事8。').replace('记事7990。','天明。\n\n记事7990。')
  const next = chapterFromText(out,'改稿')
  expect(withParagraphs(chapter, next.paragraphs) === out).toBe(true)
})

test('纯删除不能从审阅列表消失', () => {
  const items = reviewItemsFromBaselineDiff(['第一段。', '漏掉的原文。'], ['第一段。'])
  expect(items.map((i) => i.from)).toEqual(['漏掉的原文。'])
})
test('净排保留 Markdown 标记、技术内容及段尾硬换行', () => {
  const blocks = [
    '<!-- @note: 校对 -->',
    '参数 `--sigma`，原文...  ',
    '$$x^2$$',
    '   后文...',
    '[甲](https://example.org/a--b) 和 $a--b$',
    '---',
  ]
  const expected = [...blocks]
  expected[1] = expected[1].replace('...', '……')
  expected[3] = '后文……'
  expect(smartFormatChineseProse(blocks)).toEqual(expected)
})

test('公式后继续质检，未闭合环境保留源码', () => {
  expect(displayEquation('\\[x^2\\]')).toBe('x^2')
  expect(displayEquation('\\begin{equation}x=1\\end{equation}')).toBe('x=1')
  expect(displayEquation('\\begin{equation}x=1\\end{align}')).toBeUndefined()
  const ch = chapterFromText('$$\nx\n$$\n\n后文有待查词。', '稿')
  expect(lintChapter(ch, [], { bannedWords: ['待查词'] }).some((d) => d.kind === 'banned')).toBe(true)
})

test('预览 21 importManuscript 拒绝前导空白与修剪后的隐藏目录书名', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-imp-trim-'))
  try {
    expect(() => importManuscript(dir, '  .hidden', ['第一章\n正文'])).toThrow(/新书名/)
    expect(() => importManuscript(dir, '  新书', ['第一章\n正文'])).toThrow(/新书名/)
    expect(() => importManuscript(dir, '\t新书', ['第一章\n正文'])).toThrow(/新书名/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
