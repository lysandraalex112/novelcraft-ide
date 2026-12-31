import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  applyMergeChoices,
  chapterFromText,
  clearRecoveryDraft,
  hasRecoveryDifference,
  IncrementalChapterLinter,
  IncrementalCitationScanner,
  inspectActiveTask,
  lintChapter,
  mergeThreeWayMeta,
  mergeThreeWayParagraphs,
  paragraphFingerprint,
  readRecoveryDraft,
  resolveCaretEntity,
  resolveRestoredCaret,
  withParagraphs,
  writeActiveTaskWithBackup,
  writeRecoveryDraft,
  type Entry,
} from '../src/index'

const SAMPLE_ENTRIES: Entry[] = [
  {
    id: 'lin-feng',
    name: '林风',
    kind: '人物',
    category: 'character',
    summary: '外门剑修',
    detail: '左臂寒毒未清',
    origin: '第一章',
    aliases: ['林师兄'],
  },
  {
    id: 'su-qing',
    name: '苏晴',
    kind: '人物',
    category: 'character',
    summary: '内门执事',
    detail: '戒律堂执事',
    origin: '第一章',
  },
  {
    id: 'yujian',
    name: '残缺玉简',
    kind: '伏笔',
    category: 'foreshadowing',
    summary: '待回收',
    detail: '断桥遗物',
    origin: '第一章',
  },
  {
    id: 'rule-3zhang',
    name: '灵力不得离体三丈',
    kind: '门规',
    category: 'rule',
    summary: '青云宗戒律',
    detail: '不得在凡人居所外放灵力',
    origin: '戒律',
  },
  {
    id: 'xrd-alpha',
    name: 'XRD主峰',
    kind: '实验数据',
    category: 'data',
    explicit: true,
    summary: '模拟结果',
    detail: '14.12°',
    origin: 'results/xrd.csv',
    dataBindings: [
      { id: 'xrd-alpha', file: 'results/xrd.csv', key: 'alpha', label: '主峰角', unit: '°', liveValue: 14.12 },
    ],
  },
]

describe('0.5.2 原稿保护：三方合并、崩溃恢复与工单归档', () => {
  test('互不重叠的并发修改自动合并，未改动的 YAML、空行与 CRLF/LF 保持逐字节原样', () => {
    const nl = '\r\n'
    const header = ['\uFEFF---', 'id: ch-001', 'title: "断桥听雪"  # 保留注释', 'status: drafting', '---', ''].join(nl)
    const rawBase =
      header + ['第一段原稿。', '', '', '第二段保持不动。  ', '', '第三段原稿。', ''].join(nl)
    const baseCh = chapterFromText(rawBase, 'ch-001')

    const localLines = ['第一段本地润色。', '第二段保持不动。  ', '第三段原稿。']
    const externalRaw = rawBase.replace('第三段原稿。', '第三段外部补充。')
    const externalCh = chapterFromText(externalRaw, 'ch-001')

    const merged = mergeThreeWayParagraphs(baseCh.paragraphs, localLines, externalCh.paragraphs)
    expect(merged.conflicts).toHaveLength(0)
    expect(merged.mergedParagraphs).toEqual([
      '第一段本地润色。',
      '第二段保持不动。  ',
      '第三段外部补充。',
    ])

    const saved = withParagraphs(externalCh, merged.mergedParagraphs)
    expect(saved).toBe(
      header + ['第一段本地润色。', '', '', '第二段保持不动。  ', '', '第三段外部补充。', ''].join(nl),
    )
  })

  test('同段并发改写、删改冲突与双边同位新增均进入逐处选择，并支持本地/外部/保留两段/手动融合', () => {
    const base = ['第一段原句。', '第二段原句。', '第三段原句。']
    const local = ['第一段本地版。', '第三段原句。', '文末本地新增。']
    const external = ['第一段外部版。', '第二段外部修订。', '第三段原句。', '文末外部新增。']

    const res = mergeThreeWayParagraphs(base, local, external)
    expect(res.conflicts).toHaveLength(3)
    expect(res.conflicts.map((c) => c.reason)).toEqual(['same-paragraph', 'delete-vs-edit', 'dual-insert'])

    const resolved = applyMergeChoices(res, {
      [res.conflicts[0].id]: { kind: 'manual', text: '第一段手动融合版。' },
      [res.conflicts[1].id]: { kind: 'external' },
      [res.conflicts[2].id]: { kind: 'both' },
    })
    expect(resolved).toEqual([
      '第一段手动融合版。',
      '第二段外部修订。',
      '第三段原句。',
      '文末本地新增。',
      '文末外部新增。',
    ])

    const meta = mergeThreeWayMeta(
      { title: '旧题', beat: '旧提要' },
      { title: '本地新题', beat: '旧提要' },
      { title: '旧题', beat: '外部新提要' },
    )
    expect(meta).toEqual({
      title: '本地新题',
      beat: '外部新提要',
      titleConflict: false,
      beatConflict: false,
    })
  })

  test('崩溃恢复草稿在中文与空格路径下原子落盘，读取核对不覆盖磁盘，清除后干净移除', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), '墨枢 恢复测试 '))
    try {
      const diskText = '---\r\nid: ch-001\r\ntitle: "雪夜"\r\n---\r\n旧正文。\r\n'
      const draftText = '---\r\nid: ch-001\r\ntitle: "雪夜"\r\n---\r\n未保存的新增段落。\r\n'
      const rel = writeRecoveryDraft(dir, {
        chapterId: 'ch-001 断桥',
        sourcePath: 'chapters/ch-001 断桥.md',
        savedAt: '2026-12-20T06:00:00.000Z',
        baseText: diskText,
        draftText,
        paragraphs: ['未保存的新增段落。'],
        title: '雪夜',
        beat: '',
        eol: '\r\n',
      })
      expect(rel).toContain('.novel/cache/recovery/')
      const loaded = readRecoveryDraft(dir, 'ch-001 断桥')
      expect(loaded).not.toBeNull()
      expect(loaded?.draftText).toBe(draftText)
      expect(hasRecoveryDifference(loaded!, diskText)).toBe(true)
      expect(hasRecoveryDifference(loaded!, draftText)).toBe(false)

      clearRecoveryDraft(dir, 'ch-001 断桥')
      expect(readRecoveryDraft(dir, 'ch-001 断桥')).toBeNull()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('工单覆盖保护：生成第二份和第三份工单时逐字节归档旧稿，取消不写则原稿不变', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), '墨枢 工单测试 '))
    try {
      expect(inspectActiveTask(dir).exists).toBe(false)

      const firstContent = '# 改稿工单 · 第一章\n\n第一份任务正文。\n'
      const r1 = writeActiveTaskWithBackup(dir, firstContent)
      expect(r1.path).toBe('.novel/tasks/active-task.md')
      expect(r1.archivedPath).toBeUndefined()

      const info = inspectActiveTask(dir)
      expect(info.exists).toBe(true)
      expect(info.heading).toBe('改稿工单 · 第一章')

      // 模拟取消操作：不调用写入，原文件保持逐字节一致
      const taskAbs = path.join(dir, '.novel', 'tasks', 'active-task.md')
      expect(fs.readFileSync(taskAbs, 'utf8')).toBe(firstContent)

      const secondContent = '# 改稿工单 · 第二章\n\n第二份任务正文。\n'
      const r2 = writeActiveTaskWithBackup(dir, secondContent)
      expect(r2.archivedPath).toBeDefined()
      expect(r2.archivedPath).toStartWith('.novel/tasks/archive/task-')
      const archivedAbs1 = path.join(dir, ...r2.archivedPath!.split('/'))
      expect(fs.readFileSync(archivedAbs1, 'utf8')).toBe(firstContent)
      expect(fs.readFileSync(taskAbs, 'utf8')).toBe(secondContent)

      const thirdContent = '# 改稿工单 · 第三章\n\n第三份任务正文。\n'
      const r3 = writeActiveTaskWithBackup(dir, thirdContent)
      expect(r3.archivedPath).toBeDefined()
      expect(r3.archivedPath).not.toBe(r2.archivedPath)
      const archivedAbs2 = path.join(dir, ...r3.archivedPath!.split('/'))
      expect(fs.readFileSync(archivedAbs2, 'utf8')).toBe(secondContent)
      expect(fs.readFileSync(taskAbs, 'utf8')).toBe(thirdContent)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('0.5.2 连续写作：按光标查词条、恢复工作现场与增量扫描', () => {
  test('按光标查词条：林风先出现时，光标落在苏晴上必须打开苏晴；无命中返回 null', () => {
    const paragraphs = [
      '朔风卷着碎雪。林风凝神压住经脉，袖中的残缺玉简微弱发烫。',
      '桥头灯笼晃了一晃，无人应答。',
      '来人正是内门执事苏晴，肩头落了薄薄一层霜白。',
    ]
    const suStart = paragraphs[2].indexOf('苏晴')
    // Caret strictly inside, at start, and at end of「苏晴」
    for (const offset of [suStart, suStart + 1, suStart + 2]) {
      const hit = resolveCaretEntity(paragraphs, undefined, SAMPLE_ENTRIES, {
        line: 2,
        fromOffset: offset,
        toOffset: offset,
      })
      expect(hit?.entryIndex).toBe(1)
      expect(SAMPLE_ENTRIES[hit!.entryIndex].name).toBe('苏晴')
    }
    // Caret on plain text with no entity must return null (never jump to「林风」)
    const emptyHit = resolveCaretEntity(paragraphs, undefined, SAMPLE_ENTRIES, {
      line: 1,
      fromOffset: 3,
      toOffset: 3,
    })
    expect(emptyHit).toBeNull()

    // Explicit selection covering「残缺玉简」resolves「残缺玉简」
    const yjStart = paragraphs[0].indexOf('残缺玉简')
    const selHit = resolveCaretEntity(paragraphs, undefined, SAMPLE_ENTRIES, {
      line: 0,
      fromOffset: yjStart,
      toOffset: yjStart + 4,
      selectedText: '残缺玉简',
    })
    expect(selHit?.entryIndex).toBe(2)
  })

  test('恢复工作现场：段落前移/后移时按指纹追踪，段落被删时回到最近有效段', () => {
    const original = ['第一段开篇。', '第二段林风登桥听雪。', '第三段苏晴现身。']
    const saved = {
      line: 1,
      offset: 5,
      paragraphFingerprint: paragraphFingerprint(original[1]),
    }

    // Inserted 2 paragraphs before original[1]
    const shifted = ['新增引子甲。', '新增引子乙。', ...original]
    const relocated = resolveRestoredCaret(shifted, saved)
    expect(relocated).toEqual({ line: 3, offset: 5, relocated: true })

    // Original paragraph deleted and chapter shortened to 1 paragraph
    const shortened = ['只剩这一句。']
    const fallback = resolveRestoredCaret(shortened, { line: 4, offset: 99, paragraphFingerprint: '已删段落' })
    expect(fallback).toEqual({ line: 0, offset: shortened[0].length, relocated: true })
  })

  test('增量质检与增量引文扫描：改 1 段仅重扫 1 段，改动参考定义仅重扫依赖段，结果与全量完全一致', () => {
    const paragraphs = Array.from({ length: 120 }, (_, i) =>
      i === 10
        ? 'XRD 主衍射峰位于 [14.25 °][xrd-ref]，表明晶格收缩。'
        : i === 50
          ? '林风收起残缺玉简，回望断桥风雪。'
          : i === 119
            ? '[xrd-ref]: results/xrd.csv#xrd-alpha'
            : `第${i + 1}段日常叙事，风雪漫过山道青石，钟声远远传来。`,
    )
    const ch1 = chapterFromText(paragraphs.join('\n\n'), 'ch-perf')

    const incLinter = new IncrementalChapterLinter()
    const d1 = incLinter.lint(ch1, SAMPLE_ENTRIES)
    expect(incLinter.lastScannedParagraphs).toBe(120)
    expect(d1).toEqual(lintChapter(ch1, SAMPLE_ENTRIES))

    // Edit only paragraph 60
    const nextParas = [...paragraphs]
    nextParas[60] = '第61段改写：空气仿佛在这一刻凝固，苏晴驻足回望。'
    const ch2 = chapterFromText(nextParas.join('\n\n'), 'ch-perf')
    const d2 = incLinter.lint(ch2, SAMPLE_ENTRIES)
    expect(incLinter.lastScannedParagraphs).toBe(1)
    expect(d2).toEqual(lintChapter(ch2, SAMPLE_ENTRIES))

    // Edit refLink definition at paragraph 119 -> rescans paragraph 119 + dependent paragraph 10 (total 2)
    const nextParas3 = [...nextParas]
    nextParas3[119] = '[xrd-ref]: results/missing.csv#none'
    const ch3 = chapterFromText(nextParas3.join('\n\n'), 'ch-perf')
    const d3 = incLinter.lint(ch3, SAMPLE_ENTRIES)
    expect(incLinter.lastScannedParagraphs).toBe(2)
    expect(d3).toEqual(lintChapter(ch3, SAMPLE_ENTRIES))

    // Incremental citation scanner: single paragraph edit scans 1 paragraph; sign shift marks owner dirty
    const scanner = new IncrementalCitationScanner()
    const s1 = scanner.update(ch1.paragraphs, SAMPLE_ENTRIES, ch1.refLinks)
    expect(s1.scannedParagraphs).toBe(120)
    expect(s1.signsByLine[50].get(2)).toBe('伏1')

    const s2 = scanner.update(ch2.paragraphs, SAMPLE_ENTRIES, ch2.refLinks)
    expect(s2.scannedParagraphs).toBe(1)
    expect(s2.dirtyLines.has(60)).toBe(true)
    expect(s2.dirtyLines.size).toBe(1)

    // Add an earlier mention of「残缺玉简」in paragraph 2 -> sign 伏1 moves from 50 to 2, marking both dirty
    const parasSignShift = [...ch2.paragraphs]
    parasSignShift[2] = '袖口里的残缺玉简微微发烫。'
    const s3 = scanner.update(parasSignShift, SAMPLE_ENTRIES, ch2.refLinks)
    expect(s3.scannedParagraphs).toBe(1)
    expect(s3.signsByLine[2].get(2)).toBe('伏1')
    expect(s3.signsByLine[50].has(2)).toBe(false)
    expect(s3.dirtyLines.has(2)).toBe(true)
    expect(s3.dirtyLines.has(50)).toBe(true)
  })
})

test('A5 第七章未保存续写保留，同段变动重核', () => {
  const base = ['灯灭了。','天黑了。']
  const candidate = ['风起了。',base[1]]
  expect(mergeThreeWayParagraphs(base,[base[0],'未保存续写'],candidate).mergedParagraphs).toEqual(['风起了。','未保存续写'])
  expect(mergeThreeWayParagraphs(base,['灯又灭了。',base[1]],candidate).conflicts.length).toBeGreaterThan(0)
})
