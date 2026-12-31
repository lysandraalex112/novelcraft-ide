import { expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  BookIndexRegistry,
  buildDataWorkbenchModel,
  chapterFromText,
  entryFromText,
  evaluateDerivedFormula,
  hydrateDataBindings,
  lintChapter,
  loadWorkspaceChapters,
  loadWorkspaceEntries,
  planBoundDataUpdates, planDataUsageEdit,
} from '../src'

test('§03 渡口派生公式重算：360 / 1.2 = 300 秒，改为 0.8 后重算为 450 秒；缺依赖/除零拒绝猜算', () => {
  expect(evaluateDerivedFormula('distance / speed', { distance: 360, speed: 1.2 })).toEqual({
    ok: true,
    value: 300,
  })
  expect(evaluateDerivedFormula('distance / speed', { distance: 360, speed: 0.8 })).toEqual({
    ok: true,
    value: 450,
  })
  expect(evaluateDerivedFormula('round(sqrt(a^2 + b^2), 2)', { a: 3, b: 4 })).toEqual({
    ok: true,
    value: 5,
  })
  expect(evaluateDerivedFormula('distance / speed', { distance: 360, speed: 0 }).ok).toBe(false)
  const missing = evaluateDerivedFormula('distance / speed', { distance: 360 })
  expect(missing.ok).toBe(false)
  if (!missing.ok) expect(missing.missing).toEqual(['speed'])
})

test('仅明确绑定引文进入更新预览，人物台词与近似描述排除，缺依赖仅报告源值', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-derived-'))
  try {
    fs.mkdirSync(path.join(dir, 'results'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'entities'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'results', 'ferry.json'), JSON.stringify({ speed: 0.8 }), 'utf8')
    const entityRaw = [
      '---',
      'id: ferry',
      'name: 渡口横渡',
      'type: data',
      'dataBindings:',
      '  - id: ferry-time',
      '    file: results/ferry.json',
      '    key: crossing_s',
      '    unit: 秒',
      '    formula: distance / speed',
      '    inputs:',
      '      distance:',
      '        value: 360',
      '      speed:',
      '        file: results/ferry.json',
      '        key: speed',
      '  - id: ferry-missing',
      '    file: results/ferry.json',
      '    key: unknown_s',
      '    unit: 秒',
      '    formula: distance / missing_speed',
      '    inputs:',
      '      distance:',
      '        value: 360',
      '      missing_speed:',
      '        file: results/ferry.json',
      '        key: nonexistent',
      '---',
      '宽 360 米渡口横渡时间。',
    ].join('\n')
    fs.writeFileSync(path.join(dir, 'entities', 'ferry.md'), entityRaw, 'utf8')

    const entries = loadWorkspaceEntries(dir)
    const ferry = entries.find((e) => e.id === 'ferry')!
    expect(ferry.dataBindings?.[0].liveValue).toBe(450)
    expect(ferry.dataBindings?.[1].liveValue).toBeUndefined()
    expect(ferry.dataBindings?.[1].missingInputs).toEqual(['missing_speed'])

    const ch = chapterFromText(
      [
        '按新流速计算横渡用时 300 秒 [@ferry:ferry-time]。',
        '船夫叹道：“这一趟怕是要 300 秒才到。” [@ferry:ferry-time]',
        '大约需要 300 秒左右才能靠岸 [@ferry:ferry-time]。',
      ].join('\n\n'),
      'ch-ferry',
      '\n',
      'chapters/ferry.md',
    )

    const plan = planBoundDataUpdates([ch], entries)
    expect(plan.updates).toHaveLength(1)
    expect(plan.updates[0].replacement).toBe('450 秒')
    expect(plan.excluded.map((e) => e.reason).sort()).toEqual(['approx', 'dialogue'])
    expect(plan.missingDependencies).toHaveLength(1)
    expect(plan.missingDependencies[0].missingInputs).toEqual(['missing_speed'])

    const model = buildDataWorkbenchModel({ bookTitle: '渡口', entries, chapters: [ch], previewBranch: 'main' })
    const row = model.metrics.find((m) => m.key === 'crossing_s')!
    const preview = row.usages.find(u => u.drifted)?.preview
    expect(preview?.replacement).toBe('450 秒')
    expect(row.formula).toBe('distance / speed')
    expect(row.driftCount).toBe(1)
    expect(row.excludedUsages?.length).toBeGreaterThanOrEqual(2)

    // 直接通过 hydrateDataBindings 验证缺失时不会虚构结果
    const parsedOnly = entryFromText(entityRaw, 'ferry', 'entities/ferry.md')
    const hydrated = hydrateDataBindings(dir, [parsedOnly])[0]
    expect(hydrated.dataBindings?.[0].liveValue).toBe(450)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('扁平目录书稿读取与索引：跳过 README 与隐藏文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-flat-'))
  try {
    fs.writeFileSync(path.join(dir, 'book.yaml'), 'title: 扁平书\nkind: novel\n', 'utf8')
    fs.writeFileSync(path.join(dir, '01-开篇.md'), '# 第一章\n风雪。', 'utf8')
    fs.writeFileSync(path.join(dir, '02-续篇.md'), '# 第二章\n灯灭。', 'utf8')
    fs.writeFileSync(path.join(dir, 'README.md'), '# 项目说明', 'utf8')
    fs.writeFileSync(path.join(dir, '.hidden.md'), '# 隐藏', 'utf8')

    const chapters = loadWorkspaceChapters(dir)
    expect(chapters.map((c) => c.sourcePath)).toEqual(['01-开篇.md', '02-续篇.md'])

    const idx = new BookIndexRegistry().get(dir)
    idx.syncFromDisk(true)
    expect(idx.getChapterCatalog().map((c) => c.sourcePath)).toEqual(['01-开篇.md', '02-续篇.md'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('数值预览锁定明确的来源、段落及剧情线，保留未选段与页首字节', () => {
  const raw = '---\r\n# 署名\r\ntitle: 渡口\r\n---\r\n\r\n用时 300 秒 [@ferry]。\r\n\r\n保留。'
  const parse = (text:string) => chapterFromText(text, '40', '\r\n', '40.md')
  const ch = parse(raw)
  const entry = entryFromText('---\nid: ferry\nname: 渡口\ntype: data\n---\n', 'ferry', 'entities/ferry.md')
  const binding = { file: 'results/ferry.json', key: 'time', unit: '秒', liveValue: 450 }
  const entries = [{ ...entry, dataBindings: [binding] }]
  const view = (chapter = ch) => buildDataWorkbenchModel({bookTitle:'渡口', chapters:[chapter], entries, previewBranch:'main'})
  const request = view().metrics[0].usages[0].preview!
  expect(request).toBeDefined()
  expect(planDataUsageEdit(ch, entries, 'main', request)?.after).toBe(raw.replace('300 秒', '450 秒'))
  expect(planDataUsageEdit(ch, entries, 'side', request)).toBeUndefined()
  expect(planDataUsageEdit(parse(raw.replace('用时', '耗时')), entries, 'main', request)).toBeUndefined()
  expect(planDataUsageEdit(parse(raw.replace('保留。', '续写。')), entries, 'main', request)?.after)
    .toBe(raw.replace('保留。', '续写。').replace('300 秒', '450 秒'))
  for (const changed of [{liveValue:460}, {liveValue:undefined}, {file:'results/other.json'}, {missingInputs:['speed']}]) {
    expect(planDataUsageEdit(ch,[{...entry,dataBindings:[{...binding,...changed}]}],'main',request)).toBeUndefined()
  }
  expect(view(parse(raw.replace('用时 300 秒 [@ferry]', '渡口用时 300 秒'))).metrics[0].usages.some(u=>u.preview)).toBe(false)
})

test('预览 21 跨多句长台词排除、注释内数值屏蔽与同句重复引用去重', () => {
  const entry = entryFromText('---\nid: ferry\nname: 渡口\ntype: data\n---\n', 'ferry', 'entities/ferry.md')
  const binding = { id: 'ferry-time', file: 'results/ferry.json', key: 'crossing_s', unit: '秒', liveValue: 450 }
  const entries = [{ ...entry, dataBindings: [binding] }]

  // 1. 跨两句长台词的第 2 句应识别为 dialogue 并排除
  const multiQuote = chapterFromText(
    '船夫说：“水势太急。怕是要 300 秒才到。” [@ferry:ferry-time]',
    'mq',
    '\n',
    'chapters/mq.md',
  )
  const mqPlan = planBoundDataUpdates([multiQuote], entries)
  expect(mqPlan.updates).toEqual([])
  expect(mqPlan.excluded.some((e) => e.reason === 'dialogue')).toBe(true)
  expect(lintChapter(multiQuote, entries).filter((d) => d.kind === 'drift')).toEqual([])

  // 2. HTML 注释 / 作者批注内的旧数值不得误匹配为漂移
  const noteNum = chapterFromText(
    '此处记实测结果 450 秒 [@ferry:ferry-time]。<!-- @note: 之前写过 300 秒 -->',
    'nn',
    '\n',
    'chapters/nn.md',
  )
  expect(planBoundDataUpdates([noteNum], entries).updates).toEqual([])
  expect(planBoundDataUpdates([noteNum], entries).excluded).toEqual([])
  expect(lintChapter(noteNum, entries).filter((d) => d.kind === 'drift')).toEqual([])

  // 3. 同句重复引用同一绑定去重，工作台仍正常给出 preview 而非误判多源冲突
  const dupCite = chapterFromText(
    '按新表计算渡口用时 300 秒 [@ferry:ferry-time]（见 [@ferry]）。',
    'dc',
    '\n',
    'chapters/dc.md',
  )
  const dcPlan = planBoundDataUpdates([dupCite], entries)
  expect(dcPlan.updates).toHaveLength(1)
  expect(lintChapter(dupCite, entries).filter((d) => d.kind === 'drift')).toHaveLength(1)
  const wb = buildDataWorkbenchModel({
    bookTitle: '渡口',
    chapters: [dupCite],
    entries,
    previewBranch: 'main',
  })
  expect(wb.metrics[0].usages.filter((u) => u.preview)).toHaveLength(1)
})
