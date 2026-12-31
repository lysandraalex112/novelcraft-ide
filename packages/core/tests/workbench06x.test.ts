import { afterEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  appendForeshadowingItem,
  applyLiveReviewDecision,
  BookIndex,
  chapterFromText,
  createLiveReviewSession,
  displayEquationRange,
  entryFromText,
  extractAuthorNotes,
  insertAuthorNote,
  parseForeshadowingLedger,
  patchChapterMeta,
  patchForeshadowingLedger,
  pendingLiveHunks,
  readActiveWritingContext,
  readAgentActivity,
  readingMarks,
  reconcileLiveReview,
  rejectRemainingPendingHunks,
  removeAuthorNote,
  stripCleanProse,
  updateAuthorNote,
  withParagraphs,
  writeActiveWritingContext,
  writeAgentActivity,
} from '../src/index'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novelcraft-06x-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
    } catch {}
  }
})

describe('0.6.x 页边批注无损读写', () => {
  test('插入、修改、删除批注，转义注释闭合符，且净稿导出自动剥离', () => {
    const start = ['朔风掠过断桥。', '林风按住剑柄。']
    const inserted = insertAuthorNote(start, 0, 7, '这里补一句 --> 压迫感\n换行为空格')
    expect(inserted.note).toBeDefined()
    expect(inserted.paragraphs[0]).toBe('朔风掠过断桥。<!-- @note: 这里补一句 -- > 压迫感 换行为空格 -->')
    expect(inserted.paragraphs[1]).toBe(start[1])

    // 在已有批注内部偏移再次插入时应顺移到注释外部，不破坏原有注释
    const second = insertAuthorNote(inserted.paragraphs, 0, 12, '第二条批注')
    const notes = extractAuthorNotes(second.paragraphs)
    expect(notes).toHaveLength(2)
    expect(notes[0].text).toContain('压迫感')
    expect(notes[1].text).toBe('第二条批注')

    // 导出净稿应彻底剥离全部批注
    const ch = chapterFromText('---\nid: ch-01\ntitle: 断桥\n---\n' + second.paragraphs.join('\n\n'), 'ch-01')
    const clean = stripCleanProse('第一章 断桥', ch)
    expect(clean).not.toContain('@note')
    expect(clean).toContain('朔风掠过断桥。')

    // 修改与移除批注
    const updated = updateAuthorNote(second.paragraphs, notes[1], '改写后的批注')
    expect(updated.changed).toBe(true)
    expect(extractAuthorNotes(updated.paragraphs)[1].text).toBe('改写后的批注')

    const removed = removeAuthorNote(updated.paragraphs, extractAuthorNotes(updated.paragraphs)[0])
    expect(removed.changed).toBe(true)
    expect(extractAuthorNotes(removed.paragraphs)).toHaveLength(1)
  })
})

describe('批注定位与原文边界', () => {
  test('改删只认原位置，重名批注不能代替丢失的目标', () => {
    const tag = '<!-- @note: 待考 -->'
    const lines = ['旧历' + tag + '，新历' + tag + '。']
    const [, second] = extractAuthorNotes(lines)
    expect(updateAuthorNote(lines, second, '查新历').paragraphs).toEqual(['旧历' + tag + '，新历<!-- @note: 查新历 -->。'])
    const after = ['旧历' + tag + '，新历。']
    expect(removeAuthorNote(after, second)).toEqual({ paragraphs: after, changed: false })
    expect(updateAuthorNote(after, second, '不应错改').changed).toBe(false)
    expect(removeAuthorNote(after, {line:0, start:0, end:2, raw:'旧历'}).changed).toBe(false)
  })

  test('跨段或未闭合的私注内部不能插入结束符，非法坐标不追加', () => {
    const lines = ['岸边<!-- @note: 异说', '留在私注里的结论', '仍属私注 -->天明。', '灯灭。<!-- @note: 未完']
    for (const [line, offset] of [[0,8],[0,lines[0].length],[1,0],[1,2],[2,4],[3,lines[3].length],[2,500],[2,-1],[2,NaN]]) {
      const next = insertAuthorNote(lines, line, offset, '误插')
      expect(next.note).toBeUndefined()
      expect(next.paragraphs).toBe(lines)
    }
    const next = insertAuthorNote(lines,2,lines[2].length,'只注天明')
    expect(next.note?.text).toBe('只注天明')
    expect(next.paragraphs[2]).toBe(lines[2] + '<!-- @note: 只注天明 -->')
  })

  test('带批注的独立公式重开后仍是一段，公式和批注可分别定位', () => {
    const header = '\uFEFF---\r\ntitle: 河图 # 原题\r\n---\r\n'
    const tag = '<!-- @note: 校测 $t=1$ -->'
    for (const token of ['$$ x = 1 $$', '$$\nx=1\n\ny=2\n$$', '\\[x=1\\]', '\\begin{equation}x=1\\end{equation}']) {
      const input = ['  ' + token + '  ', '下一段不并入公式。', '末段。']
      const start = chapterFromText(header + input.join('\n\n').replaceAll('\n','\r\n'), '01')
      const inserted = insertAuthorNote(start.paragraphs, 0, 5, '校测 $t=1$')
      const raw = withParagraphs(start, inserted.paragraphs)
      const reloaded = chapterFromText(raw, '01')
      expect(reloaded.paragraphs).toEqual(['  ' + token + tag + '  ', ...input.slice(1)])
      const first = reloaded.paragraphs[0]
      expect(displayEquationRange(first)).toMatchObject({ start: 2, end: token.length + 2, raw: token })
      expect(readingMarks(first).map(m => [m.kind, m.start, m.text])).toEqual([['formula', 2, token]])
      const next = insertAuthorNote(reloaded.paragraphs, 0, 4, '再核对')
      expect(next.paragraphs[0]).toBe('  ' + token + '<!-- @note: 再核对 -->' + tag + '  ')
      expect(removeAuthorNote(reloaded.paragraphs, extractAuthorNotes(reloaded.paragraphs)[0]).paragraphs).toEqual(input)
      expect(withParagraphs(reloaded, reloaded.paragraphs)).toBe(raw)
    }
    expect(displayEquationRange(tag + ' $$v$$ ' + tag)?.start).toBe(tag.length + 1)
    expect(displayEquationRange('$$x' + tag + '=1$$')).toBeUndefined()
  })

  test('半选公式或引文时，批注跟在完整标记之后，原标记逐字保留', () => {
    for (const token of ['[@survey#A:run_17]', '$v = 3.2\\,\\mathrm{m/s}$', '\\(a+b\\)']) {
      const input = ['测得' + token + '。']
      const next = insertAuthorNote(input, 0, 5, '核对单位')
      expect(next.paragraphs).toEqual(['测得' + token + '<!-- @note: 核对单位 -->。'])
      expect(removeAuthorNote(next.paragraphs, next.note!).paragraphs).toEqual(input)
    }
  })
})

describe('0.6.x 可编辑审稿（人工改动永不被审稿覆盖）', () => {
  test('在别段和同段前后手动修改后，逐条恢复/采纳其他片段绝不覆盖人工改动', () => {
    const base = [
      '第一段：林风推开木门，看见旧灯。',
      '第二段：赵长老低声道，规矩不可破。',
      '第三段：风雪压低屋檐。',
    ]
    const external = [
      '第一段：林风缓缓推开木门，看见青灯。',
      '第二段：赵长老冷声道，门规不可破。',
      '第三段：风雪压低屋檐。',
    ]

    let session = createLiveReviewSession('ch-001', '改前快照', base, external)
    const initialPending = pendingLiveHunks(session)
    expect(initialPending.length).toBeGreaterThanOrEqual(2)

    // 1. 作者在第三段（无 hunk 段）手动加字
    const afterManual1 = [...session.lines]
    afterManual1[2] = '第三段：风雪压低屋檐，灯芯爆响。'
    let rec = reconcileLiveReview(session, afterManual1)
    session = rec.session
    expect(rec.newlyTakenOver).toBe(0)
    expect(session.manualEditCount).toBe(1)

    // 2. 作者在第一段开头（同段 hunk 之前）手动加字，第一段 hunk 偏移必须同步右移
    const afterManual2 = [...session.lines]
    afterManual2[0] = '【夜】' + afterManual2[0]
    rec = reconcileLiveReview(session, afterManual2)
    session = rec.session
    expect(rec.newlyTakenOver).toBe(0)

    // 3. 逐条恢复第二段的外部改动，第一段与第三段的人工改动必须完好保留
    const line1Hunk = pendingLiveHunks(session).find((h) => h.line === 1)!
    const rej = applyLiveReviewDecision(session, line1Hunk.id, { status: 'rejected' })
    session = rej.session
    expect(rej.changed).toBe(true)
    expect(rej.lines[0]).toBe('【夜】第一段：林风缓缓推开木门，看见青灯。')
    expect(rej.lines[1]).toBe('第二段：赵长老低声道，规矩不可破。')
    expect(rej.lines[2]).toBe('第三段：风雪压低屋檐，灯芯爆响。')
  })

  test('人工编辑命中待审片段时自动转为已人工接管，还原剩余未处理片段仍保留人工改动', () => {
    const base = [
      '林风双手平举青钢剑迎向阶前。',
      '苏晴站在廊下，抬手掸去肩上落雪。',
    ]
    const external = [
      '林风右手提剑，横在阶前。',
      '苏晴站在石阶下，轻拂肩上积雪。',
    ]

    let session = createLiveReviewSession('ch-001', '改前快照', base, external)
    const initialLine0 = pendingLiveHunks(session).filter((h) => h.line === 0)
    const initialLine1 = pendingLiveHunks(session).filter((h) => h.line === 1)
    expect(initialLine0.length).toBeGreaterThanOrEqual(1)
    expect(initialLine1.length).toBeGreaterThanOrEqual(1)

    // 作者直接手改第一段（与第一段待审片段重叠）
    const manualLines = ['林风反手按住青钢剑柄，目光沉静。', external[1]]
    const rec = reconcileLiveReview(session, manualLines)
    session = rec.session
    expect(rec.newlyTakenOver).toBe(initialLine0.length)
    expect(session.hunks.some((h) => h.line === 0 && h.status === 'manual')).toBe(true)
    expect(pendingLiveHunks(session).every((h) => h.line === 1)).toBe(true)

    // 点击「还原基线」→ 仅还原剩余未处理片段（第二段），第一段人工改写完整保留
    const reverted = rejectRemainingPendingHunks(session)
    expect(reverted.revertedCount).toBe(initialLine1.length)
    expect(reverted.lines[0]).toBe('林风反手按住青钢剑柄，目光沉静。')
    expect(reverted.lines[1]).toBe(base[1])
  })

  test('审稿中按回车拆段时，后方待审片段行号准确重映射', () => {
    const base = ['开篇。', '林风挥剑。']
    const external = ['开篇。', '林风拔剑。']
    let session = createLiveReviewSession('ch-001', '改前', base, external)
    expect(pendingLiveHunks(session)[0].line).toBe(1)

    const splitLines = ['开篇。', '新增过渡段。', '林风拔剑。']
    const rec = reconcileLiveReview(session, splitLines)
    session = rec.session
    expect(rec.newlyTakenOver).toBe(0)
    expect(pendingLiveHunks(session)[0].line).toBe(2)

    const rej = applyLiveReviewDecision(session, pendingLiveHunks(session)[0].id, { status: 'rejected' })
    expect(rej.lines).toEqual(['开篇。', '新增过渡段。', '林风挥剑。'])
  })
})

describe('0.6.x 无损伏笔台账与全书大纲编排', () => {
  test('伏笔台账零改动字节级往返，修改/追加保留注释、未知字段、BOM 与 CRLF', () => {
    for (const eol of ['\n', '\r\n'] as const) {
      const raw =
        '\uFEFF' +
        [
          '# 顶部注释',
          'items:',
          '  - id: fs-001',
          '    title: 残缺玉简',
          '    keyword: 玉简',
          '    description: 遇寒反热',
          '    status: open # 待回收注释',
          '    plantedChapter: ch-001',
          '    expectedResolveChapter: ch-005',
          '    priority: high # 未知自定义字段',
          '',
        ].join(eol)

      const doc = parseForeshadowingLedger(raw, 'plots/foreshadowing.yaml')
      expect(doc.hasComplexYaml).toBe(false)
      expect(doc.hasComments).toBe(true)
      expect(doc.unknownItemKeys).toContain('priority')
      expect(doc.items).toHaveLength(1)

      // 零改动严格字节等价
      const noop = patchForeshadowingLedger(raw, doc.items)
      expect(noop).toBe(raw)

      // 修改状态后仍保留注释、未知字段、BOM 与换行符
      const patched = patchForeshadowingLedger(raw, [{ ...doc.items[0], status: 'resolved' }])
      expect(patched.startsWith('\uFEFF# 顶部注释' + eol)).toBe(true)
      expect(patched).toContain('status: resolved # 待回收注释')
      expect(patched).toContain('priority: high # 未知自定义字段')

      // 追加新伏笔不破坏旧条目格式
      const appended = appendForeshadowingItem(patched, {
        title: '冰河三叩',
        keyword: '冰河',
        description: '水下有回响',
        status: 'open',
        plantedChapter: 'ch-002',
        expectedResolveChapter: 'ch-009',
      })
      expect(appended.item.id).toBe('fs-002')
      expect(appended.text).toContain('priority: high # 未知自定义字段')
      expect(appended.text).toContain('title: 冰河三叩')
    }
  })

  test('复杂 YAML 伏笔台账拒绝有损覆盖并引导切源码', () => {
    const complex = 'defaults: &def\n  status: open\nitems:\n  - <<: *def\n    id: fs-1\n    title: 锚点伏笔\n'
    const doc = parseForeshadowingLedger(complex)
    expect(doc.hasComplexYaml).toBe(true)
    // 尝试修改条目时必须拒绝覆盖并引导切换到源码
    expect(() =>
      patchForeshadowingLedger(complex, [{ ...doc.items[0], status: 'resolved' }]),
    ).toThrow('当前伏笔台账格式复杂')
  })

  test('patchChapterMeta 无损更新章名/提要/POV/状态，BookIndex.buildBookOutline 聚合全书大纲', () => {
    const ch1Raw = [
      '---',
      'id: ch-001',
      'title: "断桥听雪" # 保留注释',
      'pov: 林风',
      'status: drafting',
      'customNote: 保留扩展',
      '---',
      '林风握紧残缺玉简走向断桥。',
    ].join('\n')
    const ch1 = chapterFromText(ch1Raw, 'ch-001', '\n', 'chapters/vol-01-青云初起/ch-001.md')
    const updatedCh1 = patchChapterMeta(ch1, {
      title: '断桥听雪（修订）',
      beat: '雪夜初见玉简异动',
      pov: '苏晴',
      status: 'revising',
    })
    const serialized = withParagraphs(updatedCh1, updatedCh1.paragraphs)
    expect(serialized).toContain('title: "断桥听雪（修订）" # 保留注释')
    expect(serialized).toContain('pov: "苏晴"')
    expect(serialized).toContain('status: "revising"')
    expect(serialized).toContain('goal: "雪夜初见玉简异动"')
    expect(serialized).toContain('customNote: 保留扩展')

    const ch2 = chapterFromText(
      '---\nid: ch-002\ntitle: 山门暗流\nstatus: drafting\n---\n苏晴暗中探查山门旧档。',
      'ch-002',
      '\n',
      'chapters/vol-01-青云初起/ch-002.md',
    )
    const entries = [
      entryFromText('---\nid: char-lin\nname: 林风\ntype: character\n---\n主角', '林风', 'entities/lin.md'),
      entryFromText('---\nid: char-su\nname: 苏晴\ntype: character\n---\n师姐', '苏晴', 'entities/su.md'),
    ]
    const index = new BookIndex()
    index.setEntries(entries)
    index.upsertChapter(updatedCh1.sourcePath!, updatedCh1)
    index.upsertChapter(ch2.sourcePath!, ch2)
    const rows = index.buildBookOutline([
      {
        id: 'fs-001',
        title: '残缺玉简',
        keyword: '玉简',
        description: '',
        status: 'open',
        plantedChapter: 'ch-001',
        expectedResolveChapter: 'ch-002',
      },
    ])
    expect(rows).toHaveLength(2)
    expect(rows[0].volume).toBe('第1卷 青云初起')
    expect(rows[0].characters).toContain('林风')
    expect(rows[0].plantedThreads).toContain('残缺玉简')
    expect(rows[1].expectedThreads).toContain('残缺玉简')
    expect(rows[1].overdueThreads).toContain('残缺玉简')
  })
})

describe('0.6.x 原生助手桥接文件与心跳 TTL', () => {
  test('active-context 读写与 agent-activity 过期自动回落 idle', () => {
    const root = makeTempDir()
    writeActiveWritingContext(root, {
      branch: 'main',
      chapterId: 'ch-001',
      chapterTitle: '断桥听雪',
      chapterPath: 'chapters/ch-001.md',
      line: 2,
      fromOffset: 4,
      toOffset: 12,
      selectionText: '残缺玉简微微发烫',
      taskId: 'task-01',
      taskPath: '.novel/tasks/records/task-01/task.md',
      updatedAt: Date.now(),
    })
    const ctx = readActiveWritingContext(root)
    expect(ctx?.selectionText).toBe('残缺玉简微微发烫')

    writeAgentActivity(root, { status: 'thinking', message: '检索设定', updatedAt: Date.now() })
    expect(readAgentActivity(root).status).toBe('thinking')

    // 写入超时时间戳应自动回落为 idle
    writeAgentActivity(root, { status: 'editing', message: '旧心跳', updatedAt: Date.now() - 120_000 })
    expect(readAgentActivity(root).status).toBe('idle')
  })
})
