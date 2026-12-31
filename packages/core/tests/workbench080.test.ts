import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  applyImportedTaskResult,
  assembleContextPack,
  buildDataWorkbenchModel,
  buildResultParagraphsFromImport,
  chapterFromText,
  createManagedRevisionTask,
  entryFromText,
  executeRenamePlanOnDisk,
  isExperimentDataFile,
  isTaskMatchingScope,
  listContextCandidates,
  listRevisionTaskRecords,
  planEntityRename,
  planSafeRenameRollbackForFile,
  prepareTaskReview,
  readRevisionTaskRecord,
  recordRevisionTaskResult,
  rollbackRenameOnDisk,
  updateRevisionTaskStatus,
  type Chapter,
  type Entry,
} from '../src/index'

const tempDirs: string[] = []
function makeTempBook(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novelcraft-080-'))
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

describe('0.8.0 多任务审阅队列、乱序回执保护与可控上下文', () => {
  test('核心验收：连续创建 2 个工单，编辑第 1 段后工单 2 先回传无冲突合并、工单 1 后回传弹出冲突不静默覆盖，刷新后状态完整保留', () => {
    const root = makeTempBook()
    fs.mkdirSync(path.join(root, 'chapters', 'vol-01'), { recursive: true })
    const chRel = 'chapters/vol-01/ch-001.md'
    const chAbs = path.join(root, 'chapters', 'vol-01', 'ch-001.md')
    const baseRaw = [
      '---',
      'id: ch-001',
      'title: 断桥听雪',
      '---',
      '第一段原稿：林风立在断桥石栏旁听雪。',
      '',
      '第二段原稿：苏晴踏雪而来，目光落在玉简上。',
      '',
      '第三段原稿：寒风掠过冰河，桥下传来三声叩击。',
      '',
    ].join('\n')
    fs.writeFileSync(chAbs, baseRaw, 'utf8')
    const baseChapter = chapterFromText(baseRaw, 'ch-001', '\n', chRel)

    // 1. 连续创建工单 1（针对第 1 段）和工单 2（针对第 3 段）
    const t1 = createManagedRevisionTask(root, {
      sourcePath: chRel,
      chapterId: 'ch-001',
      chapterTitle: '断桥听雪',
      originalRaw: baseRaw,
      baseParagraphs: baseChapter.paragraphs,
      line: 0,
      fromOffset: 0,
      toOffset: baseChapter.paragraphs[0].length,
      selectionText: baseChapter.paragraphs[0],
      instruction: '润色第一段风雪质感',
      markdown: '# 工单 1\n润色第一段',
      title: '断桥听雪 · 第 1 段',
    }).record

    const t2 = createManagedRevisionTask(root, {
      sourcePath: chRel,
      chapterId: 'ch-001',
      chapterTitle: '断桥听雪',
      originalRaw: baseRaw,
      baseParagraphs: baseChapter.paragraphs,
      line: 2,
      fromOffset: 0,
      toOffset: baseChapter.paragraphs[2].length,
      selectionText: baseChapter.paragraphs[2],
      instruction: '强化第三段冰河叩击悬念',
      markdown: '# 工单 2\n强化第三段',
      title: '断桥听雪 · 第 3 段',
    }).record

    expect(t1.id).not.toBe(t2.id)
    expect(t1.status).toBe('generated')
    expect(t2.status).toBe('generated')

    // 2. 等待期间作者手动编辑了第 1 段并保存磁盘
    const authorEditedParas = [...baseChapter.paragraphs]
    authorEditedParas[0] = '第一段作者新版：林风按剑俯身，袖口霜雪未融。'
    const authorEditedRaw = baseRaw.replace(baseChapter.paragraphs[0], authorEditedParas[0])
    fs.writeFileSync(chAbs, authorEditedRaw, 'utf8')

    // 3. 乱序回传：工单 2 先返回（只改了第 3 段）
    const t2ResultParas = [...baseChapter.paragraphs]
    t2ResultParas[2] = '第三段改稿：朔风贴着冰面掠过，桥底冰层闷响三声。'
    const rec2 = recordRevisionTaskResult(root, {
      taskId: t2.id,
      chapterPath: chRel,
      resultParagraphs: t2ResultParas,
      proposals: [{ from: baseChapter.paragraphs[2], to: t2ResultParas[2], why: '强化听觉细节' }],
      resultNote: '工单 2 优先返回',
      receiptSource: 'mcp',
    })
    expect(rec2.ok).toBe(true)
    expect(rec2.staleAgainstDisk).toBe(true) // 磁盘已因第 1 段而前进，但绝不静默覆盖磁盘！
    expect(fs.readFileSync(chAbs, 'utf8')).toBe(authorEditedRaw)

    // 4. 对工单 2 准备审阅：三方合并应无冲突通过，且完整保留作者第 1 段改动！
    const plan2 = prepareTaskReview(rec2.record!, authorEditedParas)
    expect(plan2.canAutoApply).toBe(true)
    expect(plan2.staleAgainstCurrent).toBe(true)
    expect(plan2.mergedParagraphs![0]).toBe(authorEditedParas[0])
    expect(plan2.mergedParagraphs![2]).toBe(t2ResultParas[2])
    expect(plan2.liveSession?.hunks.length).toBeGreaterThan(0)

    // 应用工单 2 合并结果并标记完成
    const afterTask2Paras = plan2.mergedParagraphs!
    updateRevisionTaskStatus(root, t2.id, 'completed')

    // 5. 工单 1 后返回（也改了第 1 段！）
    const t1ResultParas = buildResultParagraphsFromImport(
      baseChapter.paragraphs,
      t1,
      '第一段助手版：林风独倚石桥栏杆，静听漫天碎雪。',
    )
    const rec1 = recordRevisionTaskResult(root, {
      taskId: t1.id,
      chapterPath: chRel,
      resultParagraphs: t1ResultParas,
      resultNote: '工单 1 滞后返回',
      receiptSource: 'manual-import',
    })
    expect(rec1.ok).toBe(true)
    expect(rec1.staleAgainstDisk).toBe(true)

    // 对工单 1 准备审阅：因为与作者较新编辑命中同一段，必须触发三方冲突，绝不静默覆盖！
    const plan1 = prepareTaskReview(rec1.record!, afterTask2Paras)
    expect(plan1.canAutoApply).toBe(false)
    expect(plan1.merge.conflicts.length).toBe(1)
    expect(plan1.merge.conflicts[0].localText).toBe(authorEditedParas[0])
    expect(plan1.merge.conflicts[0].externalText).toBe(t1ResultParas[0])

    // 6. 重新加载全部持久化任务记录：两份工单各自保留独立状态、原稿快照与回执
    const reloaded = listRevisionTaskRecords(root)
    expect(reloaded.length).toBe(2)
    const r1 = reloaded.find((r) => r.id === t1.id)!
    const r2 = reloaded.find((r) => r.id === t2.id)!
    expect(r2.status).toBe('completed')
    expect(r2.resultParagraphs![2]).toBe(t2ResultParas[2])
    expect(r1.status).toBe('pending_review')
    expect(r1.resultParagraphs![0]).toBe(t1ResultParas[0])
    expect(r1.baseRaw).toBe(baseRaw)
  })

  test('可控上下文：列出候选项来源与词元估算，取消勾选文风/设定卡/伏笔后准确移出上下文包', () => {
    const ch: Chapter = {
      id: 'ch-001',
      title: '断桥听雪',
      beat: '断桥交锋',
      header: '---\nid: ch-001\ntitle: 断桥听雪\n---\n',
      paragraphs: ['林风手按残缺玉简，望向桥头苏晴。'],
      dismissed: [],
      sourcePath: 'chapters/vol-01/ch-001.md',
    }
    const entries: Entry[] = [
      {
        id: 'lin-feng',
        name: '林风',
        kind: '人物',
        category: 'character',
        summary: '外门弟子',
        detail: '左臂寒毒未清。',
        origin: 'ch-001',
        availableFromChapter: 'ch-001',
        sourcePath: 'entities/characters/lin-feng.md',
      },
      {
        id: 'su-qing',
        name: '苏晴',
        kind: '人物',
        category: 'character',
        summary: '内门执事',
        detail: '执掌戒律堂。',
        origin: 'ch-001',
        availableFromChapter: 'ch-001',
        sourcePath: 'entities/characters/su-qing.md',
      },
    ]
    const threads = [
      {
        id: 'fs-001',
        title: '残缺玉简剑诀',
        keyword: '残缺玉简',
        description: '玉简暗藏古篆剑诀',
        status: 'open' as const,
        plantedChapter: 'ch-001',
        expectedResolveChapter: 'ch-005',
      },
    ]

    const report = listContextCandidates({
      chapter: ch,
      allChapters: [ch],
      entries,
      foreshadowingItems: threads,
      styleGuide: '冷峻克制的东方剑修叙事，少用抽象套话。',
    })
    expect(report.items.some((i) => i.id === 'style' && i.tokens > 0)).toBe(true)
    expect(report.items.some((i) => i.category === 'entity' && i.label.includes('林风'))).toBe(true)
    expect(report.items.some((i) => i.category === 'entity' && i.label.includes('苏晴'))).toBe(true)
    expect(report.items.some((i) => i.id === 'fs-001' && i.category === 'thread')).toBe(true)

    const linKey = report.items.find((i) => i.label.includes('林风'))!.id
    const trimmedPack = assembleContextPack({
      chapter: ch,
      allChapters: [ch],
      entries,
      foreshadowingItems: threads,
      styleGuide: '冷峻克制的东方剑修叙事，少用抽象套话。',
      selection: {
        includeStyleGuide: false,
        selectedEntryKeys: [linKey],
        selectedForeshadowingIds: [],
      },
    })
    expect(trimmedPack.markdown).toContain('林风')
    expect(trimmedPack.markdown).not.toContain('苏晴')
    expect(trimmedPack.markdown).not.toContain('冷峻克制')
    expect(trimmedPack.markdown).not.toContain('残缺玉简剑诀')
  })
})

describe('0.8.0 跨文件安全改名预览、歧义排除与逐字节撤销', () => {
  test('区分设定卡/本名/别名/同名歧义，跳过注释与唯一编号 [@id]，取消不落盘，执行后可逐字节撤销', () => {
    const root = makeTempBook()
    fs.mkdirSync(path.join(root, 'entities', 'characters'), { recursive: true })
    fs.mkdirSync(path.join(root, 'chapters', 'vol-01'), { recursive: true })

    const ent1Rel = 'entities/characters/lin-outer.md'
    const ent2Rel = 'entities/characters/lin-demon.md'
    const ch1Rel = 'chapters/vol-01/ch-001.md'

    const ent1Raw =
      '\uFEFF---\r\nid: char-lin-1\r\nname: 林风 # 外门主角\r\ntype: character\r\naliases: [林师兄]\r\nunknownField: keep-me\r\n---\r\n左臂寒毒未清。\r\n'
    const ent2Raw = '---\nid: char-lin-2\nname: 林风\ntype: character\n---\n北境魔修。\n'
    const ch1Raw = [
      '\uFEFF---',
      'id: ch-001',
      'title: 断桥听雪',
      '---',
      '林风与林师兄一同走上断桥，引用标记 [@char-lin-1] 与 [[char-lin-1|林风]] 并存。<!-- @note: 林风私人批注不动 -->',
      '',
      '```txt',
      '林风 in code fence must stay untouched',
      '```',
      '',
    ].join('\r\n')

    fs.writeFileSync(path.join(root, ent1Rel), ent1Raw, 'utf8')
    fs.writeFileSync(path.join(root, ent2Rel), ent2Raw, 'utf8')
    fs.writeFileSync(path.join(root, ch1Rel), ch1Raw, 'utf8')

    const entries = [
      entryFromText(ent1Raw, 'lin-outer', ent1Rel),
      entryFromText(ent2Raw, 'lin-demon', ent2Rel),
    ]
    const ch1 = chapterFromText(ch1Raw, 'ch-001', '\r\n', ch1Rel)

    const plan = planEntityRename({
      entryIndex: 0,
      entries,
      chapters: [ch1],
      newName: '林云',
    })

    // 设定卡定义(defaultSelected=true)、[[char-lin-1|林风]] 显式指向 char-lin-1 本名(defaultSelected=true)、
    // 别名「林师兄」(defaultSelected=false)、正文裸「林风」与魔修同名 -> ambiguous(defaultSelected=false)！
    // 注释内「林风」、代码块内「林风」、[@char-lin-1] 唯一编号均被跳过！
    expect(plan.definitionCount).toBe(1)
    expect(plan.primaryCount).toBe(1)
    expect(plan.aliasCount).toBe(1)
    expect(plan.ambiguousCount).toBe(1)

    const defOcc = plan.occurrences.find((o) => o.kind === 'definition')!
    const primOcc = plan.occurrences.find((o) => o.kind === 'primary')!
    const aliasOcc = plan.occurrences.find((o) => o.kind === 'alias')!
    const ambigOcc = plan.occurrences.find((o) => o.kind === 'ambiguous')!
    expect(defOcc.defaultSelected).toBe(true)
    expect(primOcc.defaultSelected).toBe(true)
    expect(aliasOcc.defaultSelected).toBe(false)
    expect(ambigOcc.defaultSelected).toBe(false)
    expect(ambigOcc.candidateNames?.length).toBe(2)

    // 1. 取消 / 空勾选 -> 零修改
    const noop = executeRenamePlanOnDisk(root, plan, new Set())
    expect(noop.ok).toBe(true)
    expect(fs.readFileSync(path.join(root, ent1Rel), 'utf8')).toBe(ent1Raw)
    expect(fs.readFileSync(path.join(root, ch1Rel), 'utf8')).toBe(ch1Raw)

    // 2. 仅执行默认勾选项（definition + primary），排除 alias 与 ambiguous
    const defaultIds = new Set(plan.occurrences.filter((o) => o.defaultSelected).map((o) => o.id))
    const applied = executeRenamePlanOnDisk(root, plan, defaultIds)
    expect(applied.ok).toBe(true)
    expect(applied.undo?.appliedCount).toBe(2)

    const ent1After = fs.readFileSync(path.join(root, ent1Rel), 'utf8')
    const ch1After = fs.readFileSync(path.join(root, ch1Rel), 'utf8')
    expect(ent1After).toMatch(/name:\s*"?林云"?\s+# 外门主角/)
    expect(entryFromText(ent1After, 'lin-outer', ent1Rel).name).toBe('林云')
    expect(ent1After).toContain('unknownField: keep-me')
    expect(ent1After.startsWith('\uFEFF')).toBe(true)
    expect(ent1After).toContain('\r\n')
    // 仅显式 [[char-lin-1|林风]] -> [[char-lin-1|林云]]；未勾选的同名「林风」、别名「林师兄」、唯一编号 [@char-lin-1]、批注与代码块均未动！
    expect(ch1After).toContain('[[char-lin-1|林云]]')
    expect(ch1After).toContain('[@char-lin-1]')
    expect(ch1After).toContain('林风与林师兄一同走上断桥')
    expect(ch1After).toContain('<!-- @note: 林风私人批注不动 -->')
    expect(ch1After).toContain('林风 in code fence must stay untouched')

    // 3. 逐字节撤销：全部改动文件恢复至改动前原样（含 BOM、CRLF、注释、未知字段）
    expect(rollbackRenameOnDisk(root, { ...applied.undo!, branch: 'story/支线(main)' }).ok).toBe(false)
    const rolled = rollbackRenameOnDisk(root, applied.undo!)
    expect(rolled.ok).toBe(true)
    expect(rolled.restoredFiles).toBe(2)
    expect(fs.readFileSync(path.join(root, ent1Rel), 'utf8')).toBe(ent1Raw)
    expect(fs.readFileSync(path.join(root, ch1Rel), 'utf8')).toBe(ch1Raw)
  })

  test('验收回归 #1：改名后追加/前置新正文，撤销改名仅还原词条名并完整保留新增内容；改名处被继续修改时冲突拦截零写入', () => {
    const root = makeTempBook()
    fs.mkdirSync(path.join(root, 'entities', 'characters'), { recursive: true })
    fs.mkdirSync(path.join(root, 'chapters', 'vol-01'), { recursive: true })

    const entRel = 'entities/characters/lin.md'
    const chRel = 'chapters/vol-01/ch-001.md'
    const entRaw = '---\nid: char-lin\nname: 林风\ntype: character\n---\n原设定正文。\n'
    const chRaw = '---\nid: ch-001\ntitle: 断桥听雪\n---\n林风站在桥头。\n\n林风拔出长剑。\n'

    fs.writeFileSync(path.join(root, entRel), entRaw, 'utf8')
    fs.writeFileSync(path.join(root, chRel), chRaw, 'utf8')

    const entries = [entryFromText(entRaw, 'lin', entRel)]
    const ch = chapterFromText(chRaw, 'ch-001', '\n', chRel)
    const plan = planEntityRename({ entryIndex: 0, entries, chapters: [ch], newName: '林云' })
    const allIds = new Set(plan.occurrences.map((o) => o.id))
    const execRes = executeRenamePlanOnDisk(root, plan, allIds)
    expect(execRes.ok).toBe(true)

    // 改名后作者前置首句、末尾新增段落，并在设定卡正文末尾追加内容
    const chEdited =
      '---\nid: ch-001\ntitle: 断桥听雪\n---\n作者新增首句。林云站在桥头。\n\n林云拔出长剑。\n\n作者新增尾声。\n'
    const entEdited = fs.readFileSync(path.join(root, entRel), 'utf8') + '\n后续补充履历。\n'
    fs.writeFileSync(path.join(root, chRel), chEdited, 'utf8')
    fs.writeFileSync(path.join(root, entRel), entEdited, 'utf8')

    const undoRes = rollbackRenameOnDisk(root, execRes.undo!)
    expect(undoRes.ok).toBe(true)
    expect(undoRes.restoredFiles).toBe(2)

    const chAfterUndo = fs.readFileSync(path.join(root, chRel), 'utf8')
    const entAfterUndo = fs.readFileSync(path.join(root, entRel), 'utf8')
    expect(chAfterUndo).toContain('作者新增首句。林风站在桥头。')
    expect(chAfterUndo).toContain('林风拔出长剑。')
    expect(chAfterUndo).toContain('作者新增尾声。')
    expect(chAfterUndo).not.toContain('林云')
    expect(entryFromText(entAfterUndo, 'lin', entRel).name).toBe('林风')
    expect(entAfterUndo).toContain('后续补充履历。')

    // 若改名后作者修改了改名后的词条本身（「林云」→「林云飞」），撤销前必须检测冲突并拒绝写入任何文件
    const entries2 = [entryFromText(entAfterUndo, 'lin', entRel)]
    const ch2 = chapterFromText(chAfterUndo, 'ch-001', '\n', chRel)
    const plan2 = planEntityRename({ entryIndex: 0, entries: entries2, chapters: [ch2], newName: '林云' })
    const exec2 = executeRenamePlanOnDisk(root, plan2, new Set(plan2.occurrences.map((o) => o.id)))
    expect(exec2.ok).toBe(true)

    const entBeforeConflict = fs.readFileSync(path.join(root, entRel), 'utf8')
    const chConflicted = fs.readFileSync(path.join(root, chRel), 'utf8').replace('林云站在桥头', '林云飞站在桥头')
    fs.writeFileSync(path.join(root, chRel), chConflicted, 'utf8')

    const aborted = rollbackRenameOnDisk(root, exec2.undo!)
    expect(aborted.ok).toBe(false)
    expect(aborted.restoredFiles).toBe(0)
    expect(aborted.conflicts?.length).toBe(1)
    expect(aborted.remainingUndo).toBeDefined()
    // 设定卡与章节文件均未被部分写入！
    expect(fs.readFileSync(path.join(root, entRel), 'utf8')).toBe(entBeforeConflict)
    expect(fs.readFileSync(path.join(root, chRel), 'utf8')).toBe(chConflicted)
  })

  test('验收回归 #2/#3/#4：同号章节与跨分支隔离、已完成工单防迟到重开与旧回执归档、手工导入严格按偏移命中第二处', () => {
    const root = makeTempBook()
    fs.mkdirSync(path.join(root, 'chapters'), { recursive: true })
    execFileSync('git', ['init', '-b', 'main'], { cwd: root, windowsHide: true })
    const ch1Rel = 'chapters/00验收.md'
    const ch1Abs = path.join(root, ch1Rel)
    const baseRaw = '---\nid: ch-000\ntitle: 验收章\n---\n林风在桥上。林风在桥下。\n'
    fs.writeFileSync(ch1Abs, baseRaw, 'utf8')

    const task = createManagedRevisionTask(root, {
      sourcePath: ch1Rel,
      chapterId: 'ch-000',
      chapterTitle: '验收章',
      originalRaw: baseRaw,
      baseParagraphs: ['林风在桥上。林风在桥下。'],
      line: 0,
      fromOffset: 6,
      toOffset: 8,
      selectionText: '林风',
      instruction: '仅改第二处林风',
      markdown: '# 工单',
    }).record

    // #2 同编号不同路径 & 同路径不同分支均严格隔离
    expect(isTaskMatchingScope(task, { sourcePath: 'chapters/00验收.md', chapterId: 'ch-000', branch: 'main' })).toBe(true)
    expect(isTaskMatchingScope(task, { sourcePath: 'chapters/另卷同号.md', chapterId: 'ch-000', branch: 'main' })).toBe(false)
    expect(isTaskMatchingScope(task, { sourcePath: 'chapters/00验收.md', chapterId: 'ch-000', branch: 'side' })).toBe(false)
    expect(isTaskMatchingScope(task, { sourcePath: 'chapters/00验收.md', chapterId: 'ch-000', branch: 'side (side)' })).toBe(false)

    const wrongPathPlan = prepareTaskReview(
      { ...task, resultParagraphs: ['另一章回执。'] },
      ['当前章原稿。'],
      { sourcePath: 'chapters/另卷同号.md', chapterId: 'ch-000', branch: 'main' },
    )
    expect(wrongPathPlan.canAutoApply).toBe(false)
    expect(wrongPathPlan.scopeMismatch).toBe(true)

    const wrongBranchPlan = prepareTaskReview(
      { ...task, resultParagraphs: ['主线专用改稿。'] },
      ['支线原稿。'],
      { sourcePath: 'chapters/00验收.md', chapterId: 'ch-000', branch: 'side' },
    )
    expect(wrongBranchPlan.canAutoApply).toBe(false)
    expect(wrongBranchPlan.scopeMismatch).toBe(true)

    // #4 手工导入严格按偏移 6..8 仅改第二处「林风」，偏移失效时停止报错
    const imported = applyImportedTaskResult(task.baseParagraphs, task, '林云')
    expect(imported.ok).toBe(true)
    if (imported.ok) {
      expect(imported.paragraphs).toEqual(['林风在桥上。林云在桥下。'])
    }
    const badOffset = applyImportedTaskResult(
      task.baseParagraphs,
      { ...task, fromOffset: 5, toOffset: 7 },
      '林云',
    )
    expect(badOffset.ok).toBe(false)
    for (const branch of ['主线', 'story/支线(main)', 'story/另一线(main)']) {
      expect(isTaskMatchingScope(task, { sourcePath: task.sourcePath, branch })).toBe(false)
    }
    const short = [...task.baseParagraphs, '尾段。']
    expect(applyImportedTaskResult(short, task, '甲\n\n乙')).toEqual({
      ok: true, paragraphs: ['林风在桥上。甲', '乙在桥下。', '尾段。'],
    })
    expect(applyImportedTaskResult(short, { ...task, fromOffset: 5 }, '甲\n\n乙').ok).toBe(false)
    expect(applyImportedTaskResult(short, task, '---\nid: x\n---\n甲').ok).toBe(false)

    // #3 幂等重试、保留前版 pending 回执、拒绝迟到不同回执重开已完成工单
    const r1 = recordRevisionTaskResult(root, {
      taskId: task.id,
      chapterPath: ch1Rel,
      resultParagraphs: ['林风在桥上。林云在桥下。'],
      receiptSource: 'mcp',
    })
    expect(r1.ok).toBe(true)

    const retrySame = recordRevisionTaskResult(root, {
      taskId: task.id,
      chapterPath: ch1Rel,
      resultParagraphs: ['林风在桥上。林云在桥下。'],
      receiptSource: 'mcp',
    })
    expect(retrySame.ok).toBe(true)
    expect(retrySame.idempotent).toBe(true)

    const r2 = recordRevisionTaskResult(root, {
      taskId: task.id,
      chapterPath: ch1Rel,
      resultParagraphs: ['林风在桥上。林霜在桥下。'],
      receiptSource: 'mcp',
    })
    expect(r2.ok).toBe(true)
    expect(r2.archivedPreviousPath).toBeDefined()
    expect(fs.existsSync(path.join(root, ...r2.archivedPreviousPath!.split('/')))).toBe(true)

    // 标记完成后：相同提交可幂等重试且保持 completed；不同迟到提交必须拒绝并归档！
    expect(r1.record?.receiptVersion).toBeTruthy()
    expect(retrySame.record?.receiptVersion).toBe(r1.record?.receiptVersion)
    expect(r2.record?.receiptVersion).not.toBe(r1.record?.receiptVersion)
    expect(updateRevisionTaskStatus(root, task.id, 'completed', undefined, r1.record?.receiptVersion)).toBeNull()
    expect(readRevisionTaskRecord(root, task.id)?.status).toBe('pending_review')
    expect(updateRevisionTaskStatus(root, task.id, 'completed', undefined, r2.record?.receiptVersion)?.status).toBe('completed')
    const retryCompletedSame = recordRevisionTaskResult(root, {
      taskId: task.id,
      chapterPath: ch1Rel,
      resultParagraphs: ['林风在桥上。林霜在桥下。'],
      receiptSource: 'mcp',
    })
    expect(retryCompletedSame.ok).toBe(true)
    expect(retryCompletedSame.idempotent).toBe(true)
    expect(readRevisionTaskRecord(root, task.id)?.status).toBe('completed')

    const lateDifferent = recordRevisionTaskResult(root, {
      taskId: task.id,
      chapterPath: ch1Rel,
      resultParagraphs: ['林风在桥上。林雪在桥下。'],
      receiptSource: 'mcp',
    })
    expect(lateDifferent.ok).toBe(false)
    expect(lateDifferent.rejectedCompleted).toBe(true)
    expect(lateDifferent.archivedLateResultPath).toBeDefined()
    expect(fs.existsSync(path.join(root, ...lateDifferent.archivedLateResultPath!.split('/')))).toBe(true)
    const afterLate = readRevisionTaskRecord(root, task.id)!
    expect(afterLate.status).toBe('completed')
    expect(afterLate.resultParagraphs).toEqual(['林风在桥上。林霜在桥下。'])
  })

  test('验收回归 #5：全书改名严格保护 \\[...\\] 公式、跨空行 HTML 批注、链接文件路径与 URL，仅命中正文与可见标签', () => {
    const entries: Entry[] = [
      {
        id: 'lin-feng',
        name: '林风',
        kind: '人物',
        category: 'character',
        summary: '外门弟子',
        detail: '',
        origin: 'ch-001',
        sourcePath: 'entities/characters/林风.md',
      },
    ]
    const ch: Chapter = {
      id: 'ch-001',
      title: '保护测试',
      beat: '',
      header: '---\nid: ch-001\n---\n',
      paragraphs: [
        '林风在桥上。林风在桥下。',
        '行内公式 $林风$ 与 `林风` 不动。',
        '公式 \\[林风\\] 不动。',
        '<!-- 跨空行批注开始',
        '林风 -->',
        '链接 [林风](images/林风.png) 与 https://example.com/林风 不改路径。',
        '<!-- 另一批注',
        '林风 --> 批注后正文林风可改。',
      ],
      dismissed: [],
      sourcePath: 'chapters/00验收.md',
    }

    const plan = planEntityRename({ entryIndex: 0, entries, chapters: [ch], newName: '林云' })
    const chapterHits = plan.occurrences
      .filter((o) => o.fileKind === 'chapter')
      .map((o) => ({ line: o.line, start: o.start, end: o.end, matched: o.matchedText }))

    expect(chapterHits).toEqual([
      { line: 0, start: 0, end: 2, matched: '林风' },
      { line: 0, start: 6, end: 8, matched: '林风' },
      { line: 5, start: 4, end: 6, matched: '林风' }, // 仅可见标签 [林风]，不改 (images/林风.png) 与 URL
      { line: 7, start: 12, end: 14, matched: '林风' }, // 仅批注闭合后的正文林风，不改林风 --> 内
    ])
  })
})

describe('0.8.0 实验数据工作台边界防护与实盘聚合', () => {
  test('严格拒绝普通代码与配置文件，仅接管 results/ 下实验数据及显式绑定数据', () => {
    // 合法实验数据文件
    expect(isExperimentDataFile('results/dos_hse06.json')).toBe(true)
    expect(isExperimentDataFile('results/sub/xrd_peaks.csv')).toBe(true)
    expect(isExperimentDataFile('book-a/results/bandgap.yaml')).toBe(true)
    expect(isExperimentDataFile('data/custom_run.json', ['data/custom_run.json'])).toBe(true)

    // 绝对不可接管的普通代码与项目配置文件
    expect(isExperimentDataFile('package.json')).toBe(false)
    expect(isExperimentDataFile('tsconfig.json')).toBe(false)
    expect(isExperimentDataFile('tsconfig.build.json')).toBe(false)
    expect(isExperimentDataFile('src/index.ts')).toBe(false)
    expect(isExperimentDataFile('simulations/calc_dos.py')).toBe(false)
    expect(isExperimentDataFile('results/plot.py')).toBe(false)
    expect(isExperimentDataFile('results/helper.ts')).toBe(false)
    expect(isExperimentDataFile('.vscode/settings.json')).toBe(false)
    expect(isExperimentDataFile('.novel/tasks/records/t1/meta.json')).toBe(false)
    expect(isExperimentDataFile('node_modules/pkg/results/a.json')).toBe(false)
    expect(isExperimentDataFile('chapters/ch-001.md')).toBe(false)
    expect(isExperimentDataFile('config/app.json')).toBe(false)
  })

  test('聚合绑定指标、漂移值与已对齐正文引用，并携带生成脚本路径', () => {
    const entries: Entry[] = [
      {
        id: 'eg-300k',
        name: 'CsPbI3 带隙',
        kind: '数据',
        category: 'data',
        summary: 'HSE06',
        detail: '',
        origin: 'results/perovskite_300k.json',
        dataBindings: [
          {
            id: 'bandgap_ev',
            file: 'results/perovskite_300k.json',
            key: 'bandgap_ev',
            label: 'HSE06+SOC 带隙 E_g',
            unit: 'eV',
            value: 1.42,
            liveValue: 1.38,
            generatedBy: 'simulations/calc_dos.py',
          },
        ],
      },
      {
        id: 'xrd-alpha',
        name: 'α-CsPbI3 衍射峰',
        kind: '数据',
        category: 'data',
        summary: 'XRD',
        detail: '',
        origin: 'results/xrd_peaks.csv',
        dataBindings: [
          {
            id: 'angle_deg',
            file: 'results/xrd_peaks.csv',
            key: 'alpha.angle_deg',
            label: '(110) 衍射角 2θ',
            unit: '°',
            liveValue: 14.12,
            generatedBy: 'simulations/sim_xrd.py',
          },
        ],
      },
    ]
    const ch: Chapter = {
      id: 'ch-002',
      title: '钙钛矿相变',
      beat: '',
      header: '---\nid: ch-002\n---\n',
      paragraphs: [
        '杂化泛函计算表明体系带隙展宽至 1.42 eV [@eg-300k]。',
        '同步粉末衍射模拟显示主衍射峰位于 [14.12 °][xrd-alpha]。',
        '[xrd-alpha]: results/xrd_peaks.csv#xrd-alpha',
      ],
      refLinks: { 'xrd-alpha': 'results/xrd_peaks.csv#xrd-alpha' },
      dismissed: [],
      sourcePath: 'chapters/ch-002.md',
    }

    const model = buildDataWorkbenchModel({
      bookTitle: '学术考据',
      entries,
      chapters: [ch],
    })
    expect(model.files.length).toBe(2)
    expect(model.metrics.length).toBe(2)
    expect(model.totalDrifts).toBe(1)

    const egRow = model.metrics.find((m) => m.key === 'bandgap_ev')!
    expect(egRow.driftCount).toBe(1)
    expect(egRow.generatedBy).toBe('simulations/calc_dos.py')
    expect(egRow.usages[0].drifted).toBe(true)
    expect(egRow.usages[0].replacement).toBe('1.38 eV')

    const xrdRow = model.metrics.find((m) => m.key === 'alpha.angle_deg')!
    expect(xrdRow.driftCount).toBe(0)
    expect(xrdRow.usages.length).toBe(1)
    expect(xrdRow.usages[0].drifted).toBe(false)
  })
})

test('撤销遇到重复段落、重复片段或姓名继续扩写时拒绝猜测', () => {
  const rollback = (afterText: string, currentText: string) => planSafeRenameRollbackForFile({
    fileKind: 'chapter', sourcePath: 'chapters/试写.md',
    beforeText: afterText.replace('林云', '林风'), afterText,
    appliedSpans: [{ line: 0, afterStart: 0, afterEnd: 2, originalText: '林风', replacementText: '林云' }],
  }, currentText, '林风', '林云')
  const p = '林云进门。'
  expect(rollback(p + '\n\n' + p, p).ok).toBe(false)
  expect(rollback(p, p + '\n\n' + p).ok).toBe(false)
  expect(rollback(p, p + p).ok).toBe(false)
  expect(rollback(p, '甲。' + p + '\n\n乙。' + p).ok).toBe(false)
  expect(rollback('林云', '林云飞').ok).toBe(false)
  expect(rollback(p, '天亮了。' + p)).toMatchObject({ ok: true, nextText: '天亮了。林风进门。' })
})
