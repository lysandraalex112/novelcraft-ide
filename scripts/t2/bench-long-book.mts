import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import {
  BookIndex,
  assembleContextPack,
  beginReading,
  buildDataWorkbenchModel,
  computeWordStats,
  loadWorkspaceChapters,
  loadWorkspaceEntries,
  parseForeshadowingLedger,
  planBoundDataUpdates,
} from '../../packages/core/src/index.ts'

const ROOT = path.resolve(import.meta.dir, '../..')
const OUT_DIR = path.join(ROOT, 'output', 'playwright', 'preview-22')
const OUT_FILE = path.join(OUT_DIR, 'bench-long-book.json')

const VOLUMES = 5
const CHAPTERS_PER_VOL = 40
const TOTAL_CHAPTERS = VOLUMES * CHAPTERS_PER_VOL
const CHAR_COUNT = 30
const PLACE_COUNT = 30
const DATA_COUNT = 20
const FORESHADOW_COUNT = 50

const BASE_SENTENCES = [
  '暮色压低青石长巷，风自北桥穿过旧柳枝，把檐下灯火吹得微微倾斜。',
  '廊柱上的水痕尚未干透，远处渡口传来一声低沉的木桨拍水声，随即沉入潮声里。',
  '案头摊开的账册泛着微黄潮气，墨迹在折角处显得略深，旁注记着几行细小日期。',
  '石阶两侧的青苔吸饱了雨露，踩上去有些发软，院墙外却隐约响起车轮碾过砂石的脆响。',
  '窗纸被夜风推得轻轻一鼓，桌面铜尺边缘映出一线冷白月色，安静得能听见更鼓余音。',
  '茶盏里的残汤早已凉透，壶嘴挂着一点将坠未坠的水珠，映着门外晃动的竹影。',
]

function makeChapterBody(globalIdx: number, charNames: string[], placeNames: string[]): string {
  const paragraphs: string[] = []
  const c1 = charNames[globalIdx % charNames.length]
  const c2 = charNames[(globalIdx + 7) % charNames.length]
  const p1 = placeNames[globalIdx % placeNames.length]
  const p2 = placeNames[(globalIdx + 3) % placeNames.length]
  const dataId = `metric-${String((globalIdx % DATA_COUNT) + 1).padStart(2, '0')}`

  // 16 段 × 约 135 汉字 ≈ 2160 汉字/章
  for (let p = 0; p < 16; p++) {
    const sA = BASE_SENTENCES[(globalIdx + p) % BASE_SENTENCES.length]
    const sB = BASE_SENTENCES[(globalIdx + p + 2) % BASE_SENTENCES.length]
    const sC = BASE_SENTENCES[(globalIdx + p + 4) % BASE_SENTENCES.length]
    if (p === 2) {
      paragraphs.push(
        `${c1}在${p1}停下脚步，抬眼望向${p2}方向。${sA}${sB}${c2}低声说起旧印与渡口水势，语气平静而克制。`,
      )
    } else if (p === 6) {
      paragraphs.push(
        `${sA}风声掠过屋脊。灯影晃动。私印终于落在众人眼前。${sB}${c1}没有立刻伸手去取，只把袖口轻轻收拢。`,
      )
    } else if (p === 10 && globalIdx % 5 === 0) {
      // 每 5 章嵌入一条漂移数值与绑定引文，供工作台与派生公式压测
      paragraphs.push(
        `${sC}按旧表折算横渡时长约为 180 秒 [@${dataId}:${dataId}-derived]，另记实测流速 1.0 m/s [@${dataId}:${dataId}-raw]。${sA}`,
      )
    } else if (p === 13 && globalIdx % 10 === 0) {
      // 每 10 章嵌入一条台词内数值（应被自动排除）
      paragraphs.push(
        `${c2}摇头说：“照这水头，怕是要 180 秒才靠岸。” [@${dataId}:${dataId}-derived]${sB}${sC}`,
      )
    } else {
      paragraphs.push(`${sA}${sB}${sC}${sA}`)
    }
  }
  return paragraphs.join('\n\n') + '\n'
}

function measure<T>(fn: () => T): { result: T; ms: number } {
  const t0 = performance.now()
  const result = fn()
  const ms = Number((performance.now() - t0).toFixed(2))
  return { result, ms }
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-bench-long-'))

try {
  fs.mkdirSync(path.join(tmpRoot, 'entities', 'characters'), { recursive: true })
  fs.mkdirSync(path.join(tmpRoot, 'entities', 'places'), { recursive: true })
  fs.mkdirSync(path.join(tmpRoot, 'entities', 'data'), { recursive: true })
  fs.mkdirSync(path.join(tmpRoot, 'plots'), { recursive: true })
  fs.mkdirSync(path.join(tmpRoot, 'results'), { recursive: true })
  fs.writeFileSync(path.join(tmpRoot, 'book.yaml'), 'title: 合成超长压测书\nkind: novel\n', 'utf8')

  const charNames = Array.from({ length: CHAR_COUNT }, (_, i) => `人物${String(i + 1).padStart(2, '0')}甲`)
  const placeNames = Array.from({ length: PLACE_COUNT }, (_, i) => `渡口${String(i + 1).padStart(2, '0')}镇`)

  // 30 个人物 + 30 个地点
  for (let i = 0; i < CHAR_COUNT; i++) {
    const id = `char-${String(i + 1).padStart(2, '0')}`
    const avail = `ch-${String(Math.max(1, (i % 20) + 1)).padStart(3, '0')}`
    fs.writeFileSync(
      path.join(tmpRoot, 'entities', 'characters', `${id}.md`),
      [
        '---',
        `id: ${id}`,
        `name: ${charNames[i]}`,
        'type: character',
        `availableFromChapter: ${avail}`,
        `summary: 合成人物 ${i + 1} 号，用于多卷长稿扫描与防剧透压测。`,
        '---',
        `常在${placeNames[i % PLACE_COUNT]}活动。`,
      ].join('\n'),
      'utf8',
    )
  }
  for (let i = 0; i < PLACE_COUNT; i++) {
    const id = `place-${String(i + 1).padStart(2, '0')}`
    fs.writeFileSync(
      path.join(tmpRoot, 'entities', 'places', `${id}.md`),
      [
        '---',
        `id: ${id}`,
        `name: ${placeNames[i]}`,
        'type: place',
        `summary: 合成地点 ${i + 1} 号。`,
        '---',
        '青石古巷与木桥交错。',
      ].join('\n'),
      'utf8',
    )
  }

  // 20 个数据词条（各含 1 项原始测量值 + 1 项派生公式）
  for (let i = 0; i < DATA_COUNT; i++) {
    const num = String(i + 1).padStart(2, '0')
    const id = `metric-${num}`
    const jsonRel = `results/${id}.json`
    const speed = Number((0.8 + (i % 5) * 0.2).toFixed(2))
    fs.writeFileSync(path.join(tmpRoot, jsonRel), JSON.stringify({ speed, distance: 360 }), 'utf8')
    fs.writeFileSync(
      path.join(tmpRoot, 'entities', 'data', `${id}.md`),
      [
        '---',
        `id: ${id}`,
        `name: 测量指标${num}`,
        'type: data',
        'dataBindings:',
        `  - id: ${id}-raw`,
        `    file: ${jsonRel}`,
        '    key: speed',
        '    unit: m/s',
        `  - id: ${id}-derived`,
        `    file: ${jsonRel}`,
        '    key: crossing_s',
        '    unit: 秒',
        '    formula: distance / speed',
        '    inputs:',
        `      distance: 360`,
        '      speed:',
        `        file: ${jsonRel}`,
        '        key: speed',
        '---',
        `合成渡口流速与派生时长指标 ${num}。`,
      ].join('\n'),
      'utf8',
    )
  }

  // 50 条伏笔台账
  const ledgerLines = ['items:']
  for (let i = 0; i < FORESHADOW_COUNT; i++) {
    const id = `fs-${String(i + 1).padStart(2, '0')}`
    const chPlant = `ch-${String((i % 100) + 1).padStart(3, '0')}`
    const chPayoff = `ch-${String(Math.min(TOTAL_CHAPTERS, (i % 100) + 60)).padStart(3, '0')}`
    ledgerLines.push(
      `  - id: ${id}`,
      `    title: 合成伏笔${i + 1}号`,
      '    status: open',
      `    plantedChapter: ${chPlant}`,
      `    targetPayoffChapter: ${chPayoff}`,
      `    summary: 关于${charNames[i % CHAR_COUNT]}在${placeNames[i % PLACE_COUNT]}留下的私印线索。`,
    )
  }
  const ledgerText = ledgerLines.join('\n') + '\n'
  fs.writeFileSync(path.join(tmpRoot, 'plots', 'foreshadowing.yaml'), ledgerText, 'utf8')

  // 5 卷 × 40 章 = 200 章
  for (let v = 1; v <= VOLUMES; v++) {
    const volDir = path.join(tmpRoot, 'chapters', `vol-${String(v).padStart(2, '0')}-第${v}卷`)
    fs.mkdirSync(volDir, { recursive: true })
    for (let c = 1; c <= CHAPTERS_PER_VOL; c++) {
      const globalIdx = (v - 1) * CHAPTERS_PER_VOL + c
      const id = `ch-${String(globalIdx).padStart(3, '0')}`
      const header = [
        '---',
        `id: ${id}`,
        `title: 第${globalIdx}章 旧巷夜雨`,
        `order: ${globalIdx}`,
        `storyTime: ${globalIdx}`,
        `summary: ${charNames[globalIdx % CHAR_COUNT]}在${placeNames[globalIdx % PLACE_COUNT]}查验水势与账册。`,
        '---',
        '',
      ].join('\n')
      const body = makeChapterBody(globalIdx, charNames, placeNames)
      fs.writeFileSync(path.join(volDir, `${id}.md`), header + body, 'utf8')
    }
  }

  // 1. 冷加载
  const loadChaptersRes = measure(() => loadWorkspaceChapters(tmpRoot))
  const loadEntriesRes = measure(() => loadWorkspaceEntries(tmpRoot))
  const chapters = loadChaptersRes.result
  const entries = loadEntriesRes.result
  const foreshadowingItems = parseForeshadowingLedger(ledgerText).items
  const totalHanChars = chapters.reduce((sum, ch) => sum + computeWordStats(ch.paragraphs).hanChars, 0)

  // 2. BookIndex 全书首次索引构建
  const bookIndex = new BookIndex()
  const fullIndexRes = measure(() => {
    bookIndex.setEntries(entries)
    for (const ch of chapters) {
      bookIndex.upsertChapter(ch.sourcePath ?? ch.id, ch)
    }
    const indexed = bookIndex.ensureAllIndexed()
    const outline = bookIndex.buildBookOutline(foreshadowingItems)
    const charIdx = Math.max(0, entries.findIndex((e) => e.id === 'char-01'))
    const report = bookIndex.findReferences(charIdx)
    return { indexed, outlineCount: outline.length, refHits: report.totalHits, charIdx }
  })

  // 3. BookIndex 单章增量编辑重扫
  const targetCh = chapters[100]
  const editedParagraphs = [...targetCh.paragraphs]
  editedParagraphs[0] = editedParagraphs[0] + '窗外微雨未歇，她又多看了一眼铜尺。'
  const editedCh = { ...targetCh, paragraphs: editedParagraphs }
  const incrementalRes = measure(() => {
    const stats = bookIndex.upsertChapter(editedCh.sourcePath ?? editedCh.id, editedCh)
    const report = bookIndex.findReferences(fullIndexRes.result.charIdx)
    return { stats, refHits: report.totalHits }
  })

  // 4. beginReading 跨章跨句检索 + 分页
  const searchRes = measure(() =>
    beginReading(
      { chapters, tasks: [], branch: 'main' },
      { action: 'find', query: '灯影晃动。私印', offset: 0, limit: 50 },
      'bench-session',
    ),
  )
  const searchTotal = searchRes.result.result.status === 'ready' ? (searchRes.result.result.total ?? 0) : 0

  // 5. 学术数据工作台与派生公式重算
  const dataBenchRes = measure(() => {
    const model = buildDataWorkbenchModel({
      bookTitle: '合成超长压测书',
      entries,
      chapters,
    })
    const plan = planBoundDataUpdates(chapters, entries)
    return {
      metrics: model.metrics.length,
      totalDrifts: model.totalDrifts,
      updates: plan.updates.length,
      excluded: plan.excluded.length,
    }
  })

  // 6. assembleContextPack（第 150 章防剧透上下文组装）
  const ch150 = chapters[149]
  const contextRes = measure(() =>
    assembleContextPack({
      chapter: ch150,
      allChapters: chapters,
      entries,
      foreshadowingItems,
      currentBranch: 'main',
      selectionText: ch150.paragraphs[2],
      budgetTokens: 6000,
    }),
  )

  const summary = {
    generatedAt: new Date().toISOString(),
    syntheticScale: {
      volumes: VOLUMES,
      chaptersPerVolume: CHAPTERS_PER_VOL,
      chapters: chapters.length,
      totalHanChars,
      entries: entries.length,
      foreshadowingItems: foreshadowingItems.length,
      dataMetrics: DATA_COUNT,
    },
    timingsMs: {
      loadWorkspaceChapters: loadChaptersRes.ms,
      loadWorkspaceEntries: loadEntriesRes.ms,
      bookIndexInitialBuildAndQuery: fullIndexRes.ms,
      bookIndexSingleChapterIncremental: incrementalRes.ms,
      beginReadingCrossSentenceFind: searchRes.ms,
      dataWorkbenchAndDerivedPlan: dataBenchRes.ms,
      assembleContextPackCh150: contextRes.ms,
    },
    checks: {
      outlineRows: fullIndexRes.result.outlineCount,
      entryRefHitsInitial: fullIndexRes.result.refHits,
      incrementalStats: incrementalRes.result.stats,
      crossSentenceSearchTotal: searchTotal,
      dataMetrics: dataBenchRes.result.metrics,
      dataDrifts: dataBenchRes.result.totalDrifts,
      dataUpdatesPlanned: dataBenchRes.result.updates,
      dataExcludedUsages: dataBenchRes.result.excluded,
      contextTotalTokens: contextRes.result.totalTokens,
      contextSections: contextRes.result.sections.length,
    },
  }

  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(OUT_FILE, JSON.stringify(summary, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify(summary, null, 2))
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true })
}
