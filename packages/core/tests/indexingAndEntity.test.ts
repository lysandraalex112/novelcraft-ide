import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  assembleContextPack, foreshadowingFromText, entryUniqueKey, listContextCandidates,
  BookIndex,
  BookIndexRegistry,
  buildLogicChain,
  chapterFromText,
  createEntryMatcher,
  entryFromText,
  parseEntityDocument,
  patchEntityDocument,
  resolveCaretEntity,
  volumeLabelFromPath,
  type Entry,
} from '../src'

describe('0.6.0 同名歧义识别与唯一编号明确引用', () => {
  const outerLin: Entry = entryFromText(
    [
      '---',
      'id: char-linfeng-outer',
      'name: 林风',
      'type: character',
      'aliases: [师兄]',
      'summary: 青云宗外门剑修',
      '---',
      '左臂寒毒未清。',
    ].join('\n'),
    '林风-外门',
    'entities/characters/林风-外门.md',
  )

  const demonLin: Entry = entryFromText(
    [
      '---',
      'id: char-linfeng-demon',
      'name: 林风',
      'type: character',
      'aliases: [血剑林风]',
      'summary: 幽冥魔修同名人物',
      '---',
      '手持赤煞剑。',
    ].join('\n'),
    '林风-魔修',
    'entities/characters/林风-魔修.md',
  )

  const seniorZhao: Entry = entryFromText(
    [
      '---',
      'id: char-zhao',
      'name: 赵明',
      'type: character',
      'aliases: [师兄]',
      'summary: 内门大师兄',
      '---',
      '负责带队巡山。',
    ].join('\n'),
    '赵明',
    'entities/characters/赵明.md',
  )

  const entries = [outerLin, demonLin, seniorZhao]

  test('同名人物与共享别名在正文与模糊引用中返回全部候选供先选择', () => {
    const matcher = createEntryMatcher(entries)
    const para = '断桥雪夜，林风望向师兄，又想起 [[林风]] 的旧事。'
    const hits = matcher.scanLine(para)

    expect(hits).toHaveLength(3)
    expect(hits[0].raw).toBe('林风')
    expect(hits[0].candidateIndices).toEqual([0, 1])
    expect(hits[1].raw).toBe('师兄')
    expect(hits[1].candidateIndices).toEqual([0, 2])
    expect(hits[2].raw).toBe('[[林风]]')
    expect(hits[2].candidateIndices).toEqual([0, 1])

    // 光标落在「林风」上返回双候选
    const col = para.indexOf('林风')
    const caret = resolveCaretEntity([para], undefined, entries, {
      line: 0,
      fromOffset: col + 1,
      toOffset: col + 1,
    })
    expect(caret?.candidateIndices).toEqual([0, 1])

    // 即使有条目未手写 id（回退为文件名 林风），裸词林风仍须判定为同名歧义
    const noIdLin = entryFromText('---\nname: 林风\ntype: character\n---\n甲。', '林风', 'entities/a/林风.md')
    const pair = [noIdLin, demonLin]
    const pairMatcher = createEntryMatcher(pair)
    expect(pairMatcher.resolveAllKeys('林风')).toEqual([0, 1])
    expect(pairMatcher.resolveAllKeys('char-linfeng-demon')).toEqual([1])
  })

  test('明确引用按唯一编号精确指向单个词条，无歧义候选', () => {
    const matcher = createEntryMatcher(entries)
    const para = '此人实为 [@char-linfeng-demon]，而非 [[char-linfeng-outer|林风]]。'
    const hits = matcher.scanLine(para)

    expect(hits).toHaveLength(2)
    expect(hits[0].index).toBe(1)
    expect(hits[0].candidateIndices).toBeUndefined()
    expect(hits[1].index).toBe(0)
    expect(hits[1].candidateIndices).toBeUndefined()

    const pos = para.indexOf('[@char-linfeng-demon]')
    const match = resolveCaretEntity([para], undefined, entries, {
      line: 0,
      fromOffset: pos + 3,
      toOffset: pos + 3,
    })
    expect(match?.entryIndex).toBe(1)
    expect(match?.candidateIndices).toBeUndefined()
  })
})

describe('0.6.0 按书稿增量建立章节与实体索引', () => {
  test('分卷归组、同名章节按路径隔离、单段修改仅重扫受影响段落、共现与明确关系分离', () => {
    const lin = entryFromText(
      '---\nid: char-lin\nname: 林风\ntype: character\nsummary: 剑修\n---\n外门弟子。',
      '林风',
      'entities/characters/林风.md',
    )
    const su = entryFromText(
      '---\nid: char-su\nname: 苏晴\ntype: character\nsummary: 执事\n---\n内门执事。',
      '苏晴',
      'entities/characters/苏晴.md',
    )

    const idx = new BookIndex()
    idx.setEntries([lin, su])

    const paras50 = Array.from({ length: 50 }, (_, i) =>
      i === 10 ? '林风与苏晴在断桥相遇。' : `第 ${i + 1} 段普通场景描写，风雪渐歇。`,
    )
    const chVol1 = chapterFromText(
      `---\nid: ch-001\ntitle: 断桥听雪\norder: 1\n---\n${paras50.join('\n\n')}`,
      'ch-001',
      '\n',
      'chapters/vol-01-青云初起/ch-001.md',
    )
    // 同编号 ch-001 位于第二卷，不能互相覆盖
    const chVol2 = chapterFromText(
      '---\nid: ch-001\ntitle: 剑阁重逢\norder: 1\n---\n林风独登剑阁 [@char-lin]。',
      'ch-001',
      '\n',
      'chapters/vol-02-剑阁风波/ch-001.md',
    )

    idx.upsertChapter(chVol1.sourcePath!, chVol1)
    idx.upsertChapter(chVol2.sourcePath!, chVol2)
    expect(idx.getChapterCount()).toBe(2)

    const initialReport = idx.findReferences(0)
    expect(initialReport.chapterCount).toBe(2)
    expect(initialReport.totalHits).toBe(3)
    expect(initialReport.groups.map((g) => g.volume)).toEqual(['第1卷 青云初起', '第2卷 剑阁风波'])
    expect(volumeLabelFromPath('chapters/ch-001.md')).toBe('未分卷')

    // 小说中两人仅同段出现时，不得出现在 downstream 明确推论中，而单列在 cooccurrences
    expect(initialReport.logicChain.downstream).toHaveLength(0)
    expect(initialReport.logicChain.cooccurrences?.some((c) => c.entryIndex === 1)).toBe(true)

    // 修改第一卷第 20 段，仅重扫 1 段
    const editedParas = [...paras50]
    editedParas[20] = '林风回头望了一眼桥下。'
    idx.upsertChapter(chVol1.sourcePath!, { ...chVol1, paragraphs: editedParas })
    expect(idx.lastScanStats.scannedChapters).toBe(1)
    expect(idx.lastScanStats.scannedParagraphs).toBe(1)

    const afterEdit = idx.findReferences(0)
    expect(idx.lastScanStats.scannedChapters).toBe(0)
    expect(afterEdit.totalHits).toBe(4)

    // 仅改动词条 summary 不触发章节缓存失效
    const linSummaryEdited = { ...lin, summary: '更新后的提要' }
    const keysChanged = idx.setEntries([linSummaryEdited, su])
    expect(keysChanged).toBe(false)
    idx.findReferences(0)
    expect(idx.lastScanStats.scannedChapters).toBe(0)

    // 新增别名触发增量重扫并立即命中
    const linWithAlias = { ...linSummaryEdited, aliases: ['断桥剑客'] }
    expect(idx.setEntries([linWithAlias, su])).toBe(true)
    idx.upsertChapter(chVol2.sourcePath!, {
      ...chVol2,
      paragraphs: ['人称断桥剑客的少年立在阶前。'],
    })
    const aliasReport = idx.findReferences(0)
    expect(aliasReport.groups.some((g) => g.chapters.some((c) => c.hits.some((h) => h.excerpt.includes('断桥剑客'))))).toBe(true)
  })

  test('多书稿 WorkspaceBookIndex 按根目录完全隔离并支持未保存缓冲实时叠加', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'novelcraft-060-'))
    try {
      const bookA = path.join(tmpRoot, '书稿 甲')
      const bookB = path.join(tmpRoot, '书稿 乙')
      fs.mkdirSync(path.join(bookA, 'chapters', 'vol-01-开篇'), { recursive: true })
      fs.mkdirSync(path.join(bookA, 'entities', 'characters'), { recursive: true })
      fs.mkdirSync(path.join(bookB, 'chapters'), { recursive: true })
      fs.mkdirSync(path.join(bookB, 'entities'), { recursive: true })

      fs.writeFileSync(
        path.join(bookA, 'entities', 'characters', '林风.md'),
        '---\nid: a-lin\nname: 林风\ntype: character\n---\n甲书主角。\n',
        'utf8',
      )
      fs.writeFileSync(
        path.join(bookA, 'chapters', 'vol-01-开篇', 'ch-001.md'),
        '---\nid: ch-001\ntitle: 初雪\n---\n林风踏雪上桥。\n',
        'utf8',
      )
      fs.writeFileSync(
        path.join(bookB, 'entities', '林风.md'),
        '---\nid: b-lin\nname: 林风\ntype: character\n---\n乙书同名人物。\n',
        'utf8',
      )
      fs.writeFileSync(
        path.join(bookB, 'chapters', 'ch-001.md'),
        '---\nid: ch-001\ntitle: 远航\n---\n乙书的林风登上甲板。\n',
        'utf8',
      )

      const registry = new BookIndexRegistry()
      const idxA = registry.get(bookA)
      const idxB = registry.get(bookB)

      expect(idxA.getEntries().map((e) => e.id)).toEqual(['a-lin'])
      expect(idxB.getEntries().map((e) => e.id)).toEqual(['b-lin'])
      expect(idxA.findReferences(0).groups[0].chapters[0].chapterTitle).toBe('初雪')
      expect(idxB.findReferences(0).groups[0].chapters[0].chapterTitle).toBe('远航')

      // 未变动时再次 syncFromDisk 跳过磁盘重读
      expect(idxA.syncFromDisk().chaptersLoaded).toBe(0)

      // 未保存编辑器缓冲立即体现在引用反查中，释放后恢复磁盘稿
      idxA.syncChapterBuffer(
        'chapters/vol-01-开篇/ch-001.md',
        '---\nid: ch-001\ntitle: 初雪\n---\n林风踏雪上桥。\n\n林风又抽出短剑。\n',
      )
      expect(idxA.findReferences(0).totalHits).toBe(2)

      idxA.releaseChapterBuffer('chapters/vol-01-开篇/ch-001.md')
      expect(idxA.findReferences(0).totalHits).toBe(1)
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true })
    }
  })
})

describe('0.6.0 设定卡无损解析与局部回写', () => {
  test('未改动时逐字节一致，局部编辑保留 YAML 注释、键顺序、未知字段、BOM 与 CRLF/LF', () => {
    for (const eol of ['\n', '\r\n'] as const) {
      const raw = [
        '\uFEFF---',
        '# 顶部手写注释，绝不可丢失',
        'id: char-linfeng  # 唯一编号注释',
        'name: 林风 # 名字行内注释',
        'type: character',
        'aliases: [林师兄] # 别名注释',
        'role: 外门剑修 # 未知字段 1',
        'birthYear: 1024',
        'customMeta:',
        '  faction: 青云宗',
        '  tier: 3',
        '# 状态区前注释',
        'currentState:',
        '  realm: 筑基初期 # 境界注释',
        '  health: 左臂寒毒未清',
        '---',
        '寒毒自左腕顺经脉上行三寸。',
        '',
      ].join(eol)

      const parsed = parseEntityDocument(raw, '林风', 'entities/characters/林风.md')
      expect(parsed.hasComments).toBe(true)
      expect(parsed.hasComplexHeader).toBe(false)
      expect(parsed.unknownKeys).toEqual(['role', 'birthYear', 'customMeta'])

      // 1. 零改动往返：逐字节一致
      expect(patchEntityDocument(raw, parsed.draft, '林风', 'entities/characters/林风.md')).toBe(raw)

      // 2. 修改提要、别名、状态属性、新增关系与正文
      const edited = patchEntityDocument(
        raw,
        {
          ...parsed.draft,
          summary: '左臂寒毒剑修',
          aliases: ['林师兄', '断桥客'],
          explicit: true,
          currentState: [
            { key: 'realm', value: '筑基中期' },
            { key: 'location', value: '断桥' },
          ],
          relations: [{ kind: 'dependsOn', target: 'rule-3zhang', label: '恪守门规' }],
          body: '寒毒自左腕顺经脉上行三寸，雪夜尤甚。',
        },
        '林风',
        'entities/characters/林风.md',
      )

      // 保留 BOM、CRLF/LF、顶部/行内/分隔注释、所有未知字段与键顺序
      expect(edited.startsWith('\uFEFF---' + eol)).toBe(true)
      expect(edited).toContain('# 顶部手写注释，绝不可丢失')
      expect(edited).toContain('id: char-linfeng  # 唯一编号注释')
      expect(edited).toContain('name: 林风 # 名字行内注释')
      expect(edited).toContain('aliases: [林师兄, 断桥客] # 别名注释')
      expect(edited).toContain('role: 外门剑修 # 未知字段 1')
      expect(edited).toContain('birthYear: 1024')
      expect(edited).toContain(`customMeta:${eol}  faction: 青云宗${eol}  tier: 3`)
      expect(edited).toContain('# 状态区前注释')
      expect(edited).toContain('realm: 筑基中期 # 境界注释')
      expect(edited).toContain('location: 断桥')
      expect(edited).not.toContain('health:')
      expect(edited).toContain('explicit: true')
      expect(edited).toContain('summary: "左臂寒毒剑修"')
      expect(edited).toContain('寒毒自左腕顺经脉上行三寸，雪夜尤甚。')

      // 再次解析应完全对齐
      const reparsed = parseEntityDocument(edited, '林风', 'entities/characters/林风.md')
      expect(reparsed.entry.aliases).toEqual(['林师兄', '断桥客'])
      expect(reparsed.entry.explicit).toBe(true)
      expect(reparsed.entry.relations).toEqual([{ kind: 'dependsOn', target: 'rule-3zhang', label: '恪守门规' }])
      expect(reparsed.unknownKeys).toEqual(['role', 'birthYear', 'customMeta'])
      if (eol === '\r\n') {
        expect(edited.replace(/\r\n/g, '')).not.toContain('\n')
      }
    }
  })

  test('多版本 ## 原典正文往返保留页首未知字段与注释', () => {
    const raw = [
      '---',
      'id: krv-apperception',
      'name: 先验统觉',
      'type: source',
      'editionNote: 科学院版 # 未知字段注释',
      '---',
      '导言概述。',
      '',
      '## A版 (1781) · A107',
      '原始统觉之统一。',
      '',
      '## B版 (1787) · B131',
      '我思必须能够伴随我的一切表象。',
      '',
    ].join('\n')

    const doc = parseEntityDocument(raw, '先验统觉', 'sources/先验统觉.md')
    expect(doc.draft.useHeadingVariants).toBe(true)
    expect(doc.draft.variants).toHaveLength(2)
    expect(patchEntityDocument(raw, doc.draft, '先验统觉', 'sources/先验统觉.md')).toBe(raw)

    const next = patchEntityDocument(
      raw,
      {
        ...doc.draft,
        variants: [
          doc.draft.variants[0],
          { ...doc.draft.variants[1], text: '我思必须能够伴随我的一切表象（B131 修订）。' },
        ],
      },
      '先验统觉',
      'sources/先验统觉.md',
    )
    expect(next).toContain('editionNote: 科学院版 # 未知字段注释')
    expect(next).toContain('## B版 (1787) · B131\n我思必须能够伴随我的一切表象（B131 修订）。')
  })

  test('遇到锚点、别名引用、流式根对象或重复键时拒绝静默覆盖并提示切源码', () => {
    const unsafeSamples = [
      '---\nname: &n 林风\nsummary: *n\n---\n正文\n',
      '---\n{ name: 林风, type: character }\n---\n正文\n',
      '---\nname: 林风\nname: 林风2\n---\n正文\n',
    ]
    for (const raw of unsafeSamples) {
      const doc = parseEntityDocument(raw, '林风')
      expect(doc.hasComplexHeader).toBe(true)
      expect(() =>
        patchEntityDocument(raw, { ...doc.draft, summary: '新提要' }, '林风'),
      ).toThrow('源码')
    }
  })
})

test('A1 同名人物按剧情线隔离', () => {
  const chapter = chapterFromText('苏晴', 'ch3')
  const entries = ['main', 'side'].map((branch, i) =>
    entryFromText('---\nname: 苏晴\nbranch: '+branch+'\navailableFromChapter: ch3\n---\n右手'+(i ? '受伤':'无伤'), branch))
  for (const currentBranch of ['main','side']) {
    const { markdown } = assembleContextPack({ chapter, entries, currentBranch })
    expect(markdown).toContain(currentBranch === 'main' ? '无伤':'受伤')
    expect(markdown).not.toContain(currentBranch === 'main' ? '受伤':'无伤')
  }
})
test('A2 同台账重排只交付所选条目', () => {
  const chapter = chapterFromText('私印', 'ch3')
  const entries = foreshadowingFromText('items:\n  - {id: a, title: 私印甲, plantedChapter: ch3, description: 甲证}\n  - {id: b, title: 私印乙, plantedChapter: ch3, description: 乙证}', '线索.yaml')
  const selection = { selectedEntryKeys: [], selectedForeshadowingIds: [entryUniqueKey(entries[1])] }
  for (const order of [entries, [...entries].reverse()]) {
    const { markdown } = assembleContextPack({ chapter, entries: order, selection })
    expect(markdown).toContain('乙证')
    expect(markdown).not.toContain('甲证')
  }
})

test('同线同名列出待选，重名且编号相同不猜选', () => {
  const chapter = chapterFromText('苏晴来了。','ch3')
  const entries = ['甲','乙'].map(id => entryFromText('---\nname: 苏晴\navailableFromChapter: ch3\n---\n'+id+'证',id))
  const choices = listContextCandidates({chapter,entries}).items
  expect(choices.map(c => c.defaultIncluded)).toEqual([false,false])
  expect(assembleContextPack({chapter,entries}).markdown).not.toMatch(/甲证|乙证/)
  const selection = {selectedEntryKeys:[choices[1].id]}
  expect(assembleContextPack({chapter,entries,selection}).markdown).toContain('乙证')
  const dupPack = assembleContextPack({chapter,entries:entries.map(e => ({...e,id:'乙'})),selection})
  expect(dupPack.markdown).not.toMatch(/甲证|乙证/)
  expect(dupPack.warning).toContain('同名同编号')
  expect(dupPack.warning).toContain('苏晴')
})

test('M1a 剩余边界：重复编号伏笔提示重选、歧义卡片关系不猜选、外部等长改值立即刷新', () => {
  const chapter = chapterFromText('私印现世。', 'ch3')
  const ledgerDup = assembleContextPack({
    chapter,
    entries: [],
    foreshadowingItems: [
      {
        id: 'dup-1',
        title: '私印甲',
        keyword: '私印',
        description: '甲证',
        status: 'open',
        plantedChapter: 'ch3',
        expectedResolveChapter: 'ch12',
      },
      {
        id: 'dup-1',
        title: '私印乙',
        keyword: '私印',
        description: '乙证',
        status: 'open',
        plantedChapter: 'ch3',
        expectedResolveChapter: 'ch12',
      },
    ],
  })
  expect(ledgerDup.markdown).not.toMatch(/甲证|乙证/)
  expect(ledgerDup.warning).toContain('同名同编号')
  expect(ledgerDup.warning).toContain('私印甲')

  // 卡片 relations 指向同名/共享别名人物时，buildLogicChain 与 assembleContextPack 均不静默猜选首个
  const holder = entryFromText(
    '---\nid: seal\nname: 私印\navailableFromChapter: ch3\nrelations:\n  - kind: dependsOn\n    target: 苏师姐\n    label: 关联持有人\n---\n私印证据。\n',
    'seal',
  )
  const suA = entryFromText(
    '---\nid: su-a\nname: 苏晴甲\naliases: [苏师姐]\navailableFromChapter: ch3\n---\n甲版秘闻。\n',
    'su-a',
  )
  const suB = entryFromText(
    '---\nid: su-b\nname: 苏晴乙\naliases: [苏师姐]\navailableFromChapter: ch3\n---\n乙版秘闻。\n',
    'su-b',
  )
  const relEntries = [holder, suA, suB]
  const chain = buildLogicChain(0, relEntries, [])
  expect(chain.upstream).toHaveLength(1)
  expect(chain.upstream[0].entryIndex).toBeNull()
  expect(chain.upstream[0].detail).toContain('同名歧义')

  const relPack = assembleContextPack({ chapter, entries: relEntries })
  expect(relPack.markdown).not.toContain('甲版秘闻')
  expect(relPack.markdown).not.toContain('乙版秘闻')
  const relCandidates = listContextCandidates({ chapter, entries: relEntries }).items
  const suCandidates = relCandidates.filter((c) => c.label.includes('苏晴'))
  expect(suCandidates.map((c) => c.defaultIncluded)).toEqual([false, false])

  // 外部直接改写磁盘实体卡与 results/*.json（包括等长改值 1.2 -> 0.8）立即刷新
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-refresh-'))
  try {
    fs.mkdirSync(path.join(tmp, 'results'), { recursive: true })
    fs.mkdirSync(path.join(tmp, 'entities'), { recursive: true })
    const dataFile = path.join(tmp, 'results', 'ferry.json')
    const entityFile = path.join(tmp, 'entities', '渡口.md')
    fs.writeFileSync(dataFile, JSON.stringify({ speed: 1.2 }), 'utf8')
    fs.writeFileSync(
      entityFile,
      '---\nid: ferry\nname: 渡口\ntype: data\ndataBindings:\n  - file: results/ferry.json\n    key: speed\n    unit: m/s\n---\n旧说明\n',
      'utf8',
    )
    const idx = new BookIndexRegistry().get(tmp)
    idx.syncFromDisk(false)
    expect(idx.getEntries().find((e) => e.id === 'ferry')?.dataBindings?.[0].liveValue).toBe(1.2)
    fs.writeFileSync(dataFile, JSON.stringify({ speed: 0.8 }), 'utf8')
    fs.writeFileSync(
      entityFile,
      '---\nid: ferry\nname: 渡口\ntype: data\ndataBindings:\n  - file: results/ferry.json\n    key: speed\n    unit: m/s\n---\n新说明\n',
      'utf8',
    )
    idx.syncFromDisk(true)
    const refreshed = idx.getEntries().find((e) => e.id === 'ferry')!
    expect(refreshed.dataBindings?.[0].liveValue).toBe(0.8)
    expect(refreshed.detail).toContain('新说明')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
