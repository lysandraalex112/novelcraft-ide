import { describe, expect, test } from 'bun:test'
import {
  assembleContextPack,
  buildRevisionTaskMarkdown,
  chapterFromText,
  entryFromText,
  lintChapterTimeline,
  listContextCandidates,
  parseEntityDocument,
  parseForeshadowingLedger,
  patchChapterMeta,
  patchEntityDocument,
  patchForeshadowingLedger,
  resolveChapterTimeline,
  resolveEntityAtPoint,
  withParagraphs,
  type ForeshadowingItem,
} from '../src/index'

function makeAcceptanceBook() {
  const ch3 = chapterFromText(
    '---\nid: ch-003\ntitle: 寒夜受伤\nstoryTime: 3\nstoryTimeLabel: 第一年冬·初雪\npov: 林风\n---\n林风在断桥遇袭，左臂受伤流血。\n',
    'ch-003',
    '\n',
    'chapters/vol-01/ch-003.md',
  )
  const ch10 = chapterFromText(
    '---\nid: ch-010\ntitle: 密室秘辛\nstoryTime: 10\nstoryTimeLabel: 第一年腊月\npov: 林风\n---\n林风翻开旧卷宗，终于得知禁地秘辛。\n',
    'ch-010',
    '\n',
    'chapters/vol-01/ch-010.md',
  )
  const ch100 = chapterFromText(
    '---\nid: ch-100\ntitle: 剑冢得宝\nstoryTime: 100\nstoryTimeLabel: 第三年秋\npov: 林风\n---\n林风在剑冢深处拔出太虚青莲剑。\n',
    'ch-100',
    '\n',
    'chapters/vol-03/ch-100.md',
  )
  const chFlashback = chapterFromText(
    '---\nid: ch-012\ntitle: 三年前旧忆\nstoryTime: -365\nstoryTimeLabel: 三年前·试剑崖（倒叙）\npov: 林风\n---\n三年前的林风尚未下山，正于试剑崖练木剑。\n',
    'ch-012',
    '\n',
    'chapters/vol-01/ch-012.md',
  )

  const lin = entryFromText(
    [
      '---',
      'id: char-lin',
      'name: 林风',
      'type: character',
      'timeline:',
      '  - id: ev-before',
      '    kind: state',
      '    chapter: ch-012',
      '    storyTime: -365',
      '    summary: 三年前在试剑崖初学剑法',
      '    fields:',
      '      境界: 炼气期',
      '      位置: 试剑崖',
      '  - id: ev-injury',
      '    kind: state',
      '    chapter: ch-003',
      '    summary: 断桥遇袭左臂重伤',
      '    fields:',
      '      境界: 筑基初期',
      '      伤势: 左臂寒毒重伤',
      '      位置: 断桥',
      '    sourceLine: 0',
      '  - id: ev-secret',
      '    kind: knowledge',
      '    chapter: ch-010',
      '    summary: 得知青云宗禁地秘辛',
      '    keyword: 禁地秘辛',
      '    sourceLine: 0',
      '  - id: ev-artifact-main',
      '    kind: item',
      '    chapter: ch-100',
      '    branch: main',
      '    summary: 在剑冢获得法宝太虚青莲剑',
      '    keyword: 太虚青莲剑',
      '    sourceLine: 0',
      '  - id: ev-artifact-heihua',
      '    kind: item',
      '    chapter: ch-100',
      '    branch: story/heihua',
      '    summary: 黑化支线炼成赤煞魔刀',
      '    keyword: 赤煞魔刀',
      '    sourceLine: 0',
      '  - id: ev-unverified',
      '    kind: knowledge',
      '    summary: 缺少章节与时点的待核实传闻',
      '---',
      '林风最终登顶剑道（静态摘要，不应在早期无时点泄露）。',
    ].join('\n'),
    '林风',
    'entities/characters/林风.md',
  )

  const threads: ForeshadowingItem[] = [
    {
      id: 'fs-001',
      title: '断桥玉简残痕',
      keyword: '玉简',
      description: '林风在断桥拾得的残痕玉简',
      status: 'open',
      plantedChapter: 'ch-003',
      progressChapters: ['ch-010'],
      expectedResolveChapter: 'ch-010',
      branch: 'main',
    },
    {
      id: 'fs-002',
      title: '黑化线血契',
      keyword: '血契',
      description: '林风在黑化支线立下的血契',
      status: 'open',
      plantedChapter: 'ch-003',
      expectedResolveChapter: 'ch-100',
      branch: 'story/heihua',
    },
  ]

  return { ch3, ch10, ch100, chFlashback, allChapters: [ch3, ch10, chFlashback, ch100], lin, threads }
}

describe('0.7.0 故事时间、角色知情范围与剧情线隔离', () => {
  test('中文支线上的人物物品不串线，旧版主线显示名仍可用', () => {
    const { ch100, allChapters, lin } = makeAcceptanceBook()
    const entry = {
      ...lin,
      timeline: lin.timeline?.map(event =>
        event.branch === 'story/heihua' ? { ...event, branch: 'story/alt一' } : event,
      ),
    }
    const items = (currentBranch: string) =>
      resolveEntityAtPoint({ entry, chapter: ch100, allChapters, currentBranch }).items.map(item => item.id)
    expect(items('支线 · 黑化 (story/alt一)')).toEqual(['ev-artifact-heihua'])
    expect(items('story/alt二')).toEqual([])
    expect(items('定稿分支 · main')).toEqual(['ev-artifact-main'])
    expect(items('主线 (master)')).toEqual(['ev-artifact-main'])
  })

  test('同名前缀、中文及多层剧情线在资料候选和实际工单内保持隔离', () => {
    const { ch3, allChapters, threads } = makeAcceptanceBook()
    const branches = [
      'story/过桥', 'story/alt一', 'story/alt二', 'story/alt/南', 'story/alt/北',
      'story/mainland', 'story/ALT一', '支线-过桥', '过桥', 'main',
    ]
    const foreshadowingItems = branches.map((branch, i) => ({
      ...threads[0], branch, id: 'fs-' + i, title: '本线伏笔' + i,
    }))
    for (const item of foreshadowingItems) {
      for (const currentBranch of [item.branch, '支线 · 试写 (' + item.branch + ')']) {
        const options = { chapter: ch3, entries: [], allChapters, foreshadowingItems, currentBranch }
        const candidates = listContextCandidates(options).items.filter(it => it.category === 'thread')
        expect(candidates.map(it => it.id)).toEqual([item.id])
        const text = buildRevisionTaskMarkdown({
          ...options, heading: ch3.title, sourceText: ch3.paragraphs[0], instruction: '核对伏笔',
        })
        expect(text.match(/本线伏笔\d+/g)).toEqual([item.title])
      }
    }
  })

  test('核心验收场景：第三章受伤、第十章得知秘密、第一百章得法宝——回到第三章绝不出现后两项', () => {
    const { ch3, allChapters, lin, threads } = makeAcceptanceBook()

    const snap = resolveEntityAtPoint({
      entry: lin,
      chapter: ch3,
      allChapters,
      currentBranch: 'main',
      foreshadowingItems: threads,
      allEntries: [lin],
    })
    expect(snap.storyTime).toBe(3)
    expect(snap.currentState['伤势']).toBe('左臂寒毒重伤')
    expect(snap.currentState['境界']).toBe('筑基初期')
    expect(snap.knowledge).toHaveLength(0)
    expect(snap.items).toHaveLength(0)
    expect(snap.hiddenFutureCount).toBe(2) // ch-010 secret + ch-100 main artifact
    expect(snap.hiddenBranchCount).toBe(1) // story/heihua artifact
    expect(snap.unverifiedEvents).toHaveLength(1)
    expect(snap.openForeshadowing.map((f) => f.id)).toEqual(['fs-001'])

    const pack = assembleContextPack({
      chapter: ch3,
      allChapters,
      entries: [lin],
      foreshadowingItems: threads,
      currentBranch: 'main',
    })
    expect(pack.markdown).toContain('左臂寒毒重伤')
    expect(pack.markdown).not.toContain('禁地秘辛')
    expect(pack.markdown).not.toContain('太虚青莲剑')
    expect(pack.markdown).not.toContain('赤煞魔刀')
    expect(pack.markdown).not.toContain('待核实传闻')
    expect(pack.markdown).not.toContain('登顶剑道')
  })

  test('切换支线后主线法宝绝不串入支线，支线状态独立隔离', () => {
    const { ch100, allChapters, lin, threads } = makeAcceptanceBook()

    const mainSnap = resolveEntityAtPoint({
      entry: lin,
      chapter: ch100,
      allChapters,
      currentBranch: 'main',
      foreshadowingItems: threads,
    })
    expect(mainSnap.items.map((i) => i.keyword)).toEqual(['太虚青莲剑'])
    expect(mainSnap.knowledge.map((k) => k.keyword)).toEqual(['禁地秘辛'])
    expect(mainSnap.hiddenBranchCount).toBe(1)

    const heihuaSnap = resolveEntityAtPoint({
      entry: lin,
      chapter: ch100,
      allChapters,
      currentBranch: 'story/heihua',
      foreshadowingItems: threads,
    })
    expect(heihuaSnap.items.map((i) => i.keyword)).toEqual(['赤煞魔刀'])
    expect(heihuaSnap.items.some((i) => i.keyword === '太虚青莲剑')).toBe(false)
    expect(heihuaSnap.openForeshadowing.map((f) => f.id)).toEqual(['fs-002'])

    const heihuaPack = assembleContextPack({
      chapter: ch100,
      allChapters,
      entries: [lin],
      foreshadowingItems: threads,
      currentBranch: 'story/heihua',
    })
    expect(heihuaPack.markdown).toContain('赤煞魔刀')
    expect(heihuaPack.markdown).not.toContain('太虚青莲剑')
    expect(heihuaPack.markdown).not.toContain('断桥玉简残痕')
  })

  test('区分叙事顺序与故事时间：倒叙章（叙述在第3位，故事时间 -365）不泄露后续第3章状态，其事件却对第3章生效', () => {
    const { ch3, chFlashback, allChapters, lin } = makeAcceptanceBook()
    const timeline = resolveChapterTimeline(allChapters)
    const fbPoint = timeline.byId.get('ch-012')!
    expect(fbPoint.narrativeIndex).toBe(2)
    expect(fbPoint.storyTime).toBe(-365)
    expect(fbPoint.isFlashback).toBe(true)

    // 倒叙章中只能看到 -365 时的状态（炼气期/试剑崖），看不到第3章的伤势与第10/100章内容
    const fbSnap = resolveEntityAtPoint({
      entry: lin,
      chapter: chFlashback,
      allChapters,
      currentBranch: 'main',
    })
    expect(fbSnap.isFlashback).toBe(true)
    expect(fbSnap.currentState['境界']).toBe('炼气期')
    expect(fbSnap.currentState['位置']).toBe('试剑崖')
    expect(fbSnap.currentState['伤势']).toBeUndefined()
    expect(fbSnap.hiddenFutureCount).toBe(3)

    // 倒叙章的上下文不附带叙事上排在前面但故事时间更晚的 ch-010 尾段
    const fbPack = assembleContextPack({
      chapter: chFlashback,
      allChapters,
      entries: [lin],
      currentBranch: 'main',
    })
    expect(fbPack.markdown).toContain('倒叙/插叙')
    expect(fbPack.markdown).toContain('试剑崖')
    expect(fbPack.markdown).not.toContain('左臂寒毒重伤')
    expect(fbPack.markdown).not.toContain('翻开旧卷宗')

    // 反之第3章（storyTime: 3）能看到倒叙章（storyTime: -365）曾发生过的履历
    const ch3Snap = resolveEntityAtPoint({
      entry: lin,
      chapter: ch3,
      allChapters,
      currentBranch: 'main',
    })
    expect(ch3Snap.recentEvents.some((ev) => ev.id === 'ev-before')).toBe(true)
  })

  test('时间线、提前知情、跨支线物品串入与逾期伏笔检测，且调整事件位置后提示即时更新', () => {
    const { ch3, ch100, allChapters, lin, threads } = makeAcceptanceBook()

    // 在第3章提前写出「禁地秘辛」与「太虚青莲剑」
    const badCh3 = {
      ...ch3,
      paragraphs: ['林风在断桥暗想禁地秘辛，手握太虚青莲剑迎敌。'],
    }
    const diags = lintChapterTimeline(badCh3, {
      allChapters,
      entries: [lin],
      foreshadowingItems: threads,
      currentBranch: 'main',
    })
    expect(diags.some((d) => d.title.includes('角色提前知情') && d.originChapterId === 'ch-010')).toBe(true)
    expect(diags.some((d) => d.title.includes('物品提前出现') && d.originChapterId === 'ch-100')).toBe(true)

    // 在作者批注 <!-- @note: 太虚青莲剑 --> 中提及不误报
    const noteOnlyCh3 = {
      ...ch3,
      paragraphs: ['林风在断桥迎敌。<!-- @note: 以后第一百章才拿太虚青莲剑 -->'],
    }
    expect(
      lintChapterTimeline(noteOnlyCh3, {
        allChapters,
        entries: [lin],
        foreshadowingItems: threads,
        currentBranch: 'main',
      }).some((d) => d.excerpt === '太虚青莲剑'),
    ).toBe(false)

    // 调整事件位置：把「禁地秘辛」移到第3章之前（storyTime: 2），提前知情告警应自动消除
    const movedLin = {
      ...lin,
      timeline: lin.timeline!.map((ev) =>
        ev.id === 'ev-secret' ? { ...ev, chapter: 'ch-003', storyTime: 2 } : ev,
      ),
    }
    const afterMove = lintChapterTimeline(badCh3, {
      allChapters,
      entries: [movedLin],
      foreshadowingItems: threads,
      currentBranch: 'main',
    })
    expect(afterMove.some((d) => d.title.includes('角色提前知情'))).toBe(false)
    expect(afterMove.some((d) => d.title.includes('物品提前出现'))).toBe(true)

    // 支线 ch-100 误写主线法宝「太虚青莲剑」触发跨支线物品串入
    const heihuaDiags = lintChapterTimeline(ch100, {
      allChapters,
      entries: [lin],
      foreshadowingItems: threads,
      currentBranch: 'story/heihua',
    })
    expect(heihuaDiags.some((d) => d.title.includes('跨支线物品串入') && d.excerpt === '太虚青莲剑')).toBe(true)

    // 主线 ch-100 中 fs-001（计划 ch-010 回收但仍 open）触发逾期伏笔提示并附埋设章出处
    const main100Diags = lintChapterTimeline(ch100, {
      allChapters,
      entries: [lin],
      foreshadowingItems: threads,
      currentBranch: 'main',
    })
    expect(main100Diags.some((d) => d.title.includes('伏笔逾期未回收') && d.originChapterId === 'ch-003')).toBe(true)
  })
})

describe('0.7.0 无损 YAML 往返（timeline、storyTime 与伏笔推进/支线）', () => {
  test('设定卡 timeline 与章节 storyTime、伏笔 progressChapters/branch 均保持注释、未知字段、BOM 与 CRLF 无损', () => {
    // 1. Entity timeline lossless roundtrip
    const rawEntity =
      '\uFEFF---\r\nid: char-lin # 保留注释\r\nname: 林风\r\ntype: character\r\ncustomRole: 保留字段\r\n---\r\n正文。\r\n'
    const doc = parseEntityDocument(rawEntity, '林风', 'entities/lin.md')
    expect(patchEntityDocument(rawEntity, doc.draft, '林风', 'entities/lin.md')).toBe(rawEntity)

    const patchedEntity = patchEntityDocument(
      rawEntity,
      {
        ...doc.draft,
        timeline: [
          {
            id: 'ev-1',
            kind: 'item',
            chapter: 'ch-100',
            storyTime: 100,
            branch: 'main',
            summary: '获得太虚青莲剑',
            keyword: '太虚青莲剑',
            fields: { 武器: '太虚青莲剑' },
          },
        ],
      },
      '林风',
      'entities/lin.md',
    )
    expect(patchedEntity.startsWith('\uFEFF---\r\nid: char-lin # 保留注释\r\n')).toBe(true)
    expect(patchedEntity).toContain('customRole: 保留字段\r\n')
    const reparsedEntity = parseEntityDocument(patchedEntity, '林风', 'entities/lin.md')
    expect(reparsedEntity.entry.timeline).toHaveLength(1)
    expect(reparsedEntity.entry.timeline![0].keyword).toBe('太虚青莲剑')
    expect(reparsedEntity.entry.timeline![0].fields?.['武器']).toBe('太虚青莲剑')

    // 2. Chapter storyTime lossless patch
    const rawCh = '---\nid: ch-012\ntitle: "旧忆" # 保留\ncustomFlag: yes\n---\n内容。\n'
    const ch = chapterFromText(rawCh, 'ch-012')
    const updatedCh = patchChapterMeta(ch, { storyTime: -365, storyTimeLabel: '三年前' })
    const chText = withParagraphs(updatedCh, updatedCh.paragraphs)
    expect(chText).toContain('title: "旧忆" # 保留')
    expect(chText).toContain('customFlag: yes')
    expect(chText).toContain('storyTime: -365')
    expect(chapterFromText(chText, 'ch-012').storyTime).toBe(-365)
    expect(chapterFromText(chText, 'ch-012').storyTimeLabel).toBe('三年前')

    // 3. Foreshadowing ledger progressChapters & branch lossless patch
    const rawLedger =
      '# 台账顶注\nitems:\n  - id: fs-001\n    title: 残缺玉简\n    status: open # 注释\n    plantedChapter: ch-001\n    expectedResolveChapter: ch-010\n    priority: high\n'
    const ledgerDoc = parseForeshadowingLedger(rawLedger)
    const patchedLedger = patchForeshadowingLedger(rawLedger, [
      { ...ledgerDoc.items[0], progressChapters: ['ch-002', 'ch-005'], branch: 'main' },
    ])
    expect(patchedLedger).toContain('# 台账顶注')
    expect(patchedLedger).toContain('priority: high')
    expect(patchedLedger).toContain('status: open # 注释')
    const reparsedLedger = parseForeshadowingLedger(patchedLedger)
    expect(reparsedLedger.items[0].progressChapters).toEqual(['ch-002', 'ch-005'])
    expect(reparsedLedger.items[0].branch).toBe('main')
  })
})

test('A3 后文回查早章不夹带终态', () => {
  const allChapters = [chapterFromText('苏晴','ch3'),chapterFromText('苏晴','ch12')]
  const entries = [entryFromText('---\nname: 苏晴\ntype: character\navailableFromChapter: ch3\nsummary: 已知印主\ntimeline:\n  - {chapter: ch3, kind: event, summary: 仅见印痕}\n  - {chapter: ch12, kind: knowledge, summary: 知道印主}\n---\n印主是掌门','su')]
  const pack = (i:number) => assembleContextPack({ chapter: allChapters[i], allChapters, entries }).markdown
  expect(pack(1)).toContain('知道印主')
  expect(pack(0)).toContain('仅见印痕')
  expect(pack(0)).not.toContain('印主')
  const later = {...allChapters[1],sourcePath:'chapters/12.md',paragraphs:['知道印主。','另一段机密']}
  const selected = assembleContextPack({chapter:allChapters[0],entries, allChapters:[allChapters[0],later],
    selection:{evidence:{source:'chapters/12.md',line:0}}})
  expect(selected.markdown).toContain('只读 · ch12 第 1 段')
  expect(selected.markdown).toContain('知道印主。')
  expect(selected.markdown).not.toContain('另一段机密')
})
