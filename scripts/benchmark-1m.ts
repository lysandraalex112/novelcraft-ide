import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  chapterFromText,
  computeWordStats,
  createEntryMatcher,
  IncrementalChapterLinter,
  IncrementalCitationScanner,
  lintChapter,
  loadWorkspaceChapters,
  loadWorkspaceEntries,
  type Entry,
} from '../packages/core/src/index'

function percentile(values: number[], p: number): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

function fmt(n: number): string {
  return n.toFixed(3)
}

function mb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(2)
}

function makeParagraph(chIdx: number, paraIdx: number): string {
  const base =
    '朔风卷着碎雪扑在青石桥栏上，发出细密而干涩的沙沙声。远山钟声被风撕成零星余韵，桥下冰河呜咽不息，灯光在霜气里微微晃动，石阶上的脚印半掩在薄雪之中，寒意顺着袖口悄然渗入经脉，长夜静默无声，剑锋映着冷月孤影，青衫覆雪未动。'
  if (paraIdx % 25 === 0) {
    return `林风驻足桥心，${base}宗门铁律「灵力不得离体三丈」记在心头，残缺玉简微微发烫。`
  }
  if (paraIdx % 25 === 12) {
    return `苏晴提灯缓步而来，${base}她留意到第${chIdx + 1}章第${paraIdx + 1}段留下的雪痕。`
  }
  return `第${chIdx + 1}章第${paraIdx + 1}段：${base}`
}

function seedMillionCharWorkspace(rootDir: string) {
  fs.mkdirSync(path.join(rootDir, 'chapters', 'vol-01'), { recursive: true })
  fs.mkdirSync(path.join(rootDir, 'entities', 'characters'), { recursive: true })
  fs.mkdirSync(path.join(rootDir, 'plots'), { recursive: true })

  fs.writeFileSync(
    path.join(rootDir, 'entities', 'characters', '林风.md'),
    '---\nid: lin-feng\nname: 林风\ntype: character\naliases: [林师兄]\n---\n外门剑修，左臂寒毒未清。\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(rootDir, 'entities', 'characters', '苏晴.md'),
    '---\nid: su-qing\nname: 苏晴\ntype: character\n---\n内门执事，执掌戒律巡查。\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(rootDir, 'entities', '青云宗戒律.md'),
    '---\nid: rule-3zhang\nname: 灵力不得离体三丈\ntype: rule\n---\n巡山弟子不得在凡人居所外放灵力。\n',
    'utf8',
  )
  for (let e = 0; e < 17; e++) {
    fs.writeFileSync(
      path.join(rootDir, 'entities', `entry-${e}.md`),
      `---\nid: entry-${e}\nname: 宗门典籍${e}\ntype: concept\n---\n示例设定词条 ${e}。\n`,
      'utf8',
    )
  }
  fs.writeFileSync(
    path.join(rootDir, 'plots', 'foreshadowing.yaml'),
    'items:\n  - id: f1\n    title: 残缺玉简\n    keyword: 玉简\n    status: open\n    description: 断桥遗物，遇寒反热。\n',
    'utf8',
  )

  let totalHan = 0
  for (let c = 0; c < 100; c++) {
    const id = `ch-${String(c + 1).padStart(3, '0')}`
    const paras = Array.from({ length: 100 }, (_, p) => makeParagraph(c, p))
    totalHan += computeWordStats(paras).hanChars
    const text = `---\nid: ${id}\ntitle: "第${c + 1}章 风雪行"\nstatus: drafting\n---\n\n${paras.join('\n\n')}\n`
    fs.writeFileSync(path.join(rootDir, 'chapters', 'vol-01', `${id}.md`), text, 'utf8')
  }
  return totalHan
}

function benchCase(label: string, paragraphs: string[], entries: Entry[], editCount: number) {
  const targetLine = Math.floor(paragraphs.length / 2)
  const fullMatcher = createEntryMatcher(entries)

  // Baseline (Full-scan per keystroke: full lintChapter + full doc scanLine)
  const beforeLatencies: number[] = []
  let beforeScanned = 0
  for (let i = 0; i < editCount; i++) {
    const next = [...paragraphs]
    next[targetLine] = paragraphs[targetLine] + `字${i}`
    const ch = { id: 'bench', title: 'bench', beat: '', header: '', paragraphs: next, dismissed: [] }
    const t0 = performance.now()
    lintChapter(ch, entries)
    for (const p of next) fullMatcher.scanLine(p)
    beforeLatencies.push(performance.now() - t0)
    beforeScanned = next.length
  }

  // Optimized (IncrementalChapterLinter + IncrementalCitationScanner)
  const incLinter = new IncrementalChapterLinter()
  const incScanner = new IncrementalCitationScanner()
  const initCh = { id: 'bench', title: 'bench', beat: '', header: '', paragraphs, dismissed: [] }
  const openStart = performance.now()
  incLinter.lint(initCh, entries)
  incScanner.update(paragraphs, entries)
  const openMs = performance.now() - openStart

  const afterLatencies: number[] = []
  let afterScannedLint = 0
  let afterScannedRefs = 0
  for (let i = 0; i < editCount; i++) {
    const next = [...paragraphs]
    next[targetLine] = paragraphs[targetLine] + `字${i}`
    const ch = { id: 'bench', title: 'bench', beat: '', header: '', paragraphs: next, dismissed: [] }
    const t0 = performance.now()
    incLinter.lint(ch, entries)
    const scanRes = incScanner.update(next, entries)
    afterLatencies.push(performance.now() - t0)
    afterScannedLint = incLinter.lastScannedParagraphs
    afterScannedRefs = scanRes.scannedParagraphs
  }

  // Caret move (unchanged paragraphs)
  const caretLatencies: number[] = []
  let caretScanned = 0
  const stableCh = { id: 'bench', title: 'bench', beat: '', header: '', paragraphs, dismissed: [] }
  incLinter.lint(stableCh, entries)
  incScanner.update(paragraphs, entries)
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now()
    incLinter.lint(stableCh, entries)
    const scanRes = incScanner.update(paragraphs, entries)
    caretLatencies.push(performance.now() - t0)
    caretScanned = Math.max(incLinter.lastScannedParagraphs, scanRes.scannedParagraphs)
  }

  return {
    label,
    paragraphs: paragraphs.length,
    openMs,
    beforeP50: percentile(beforeLatencies, 50),
    beforeP95: percentile(beforeLatencies, 95),
    beforeScanned,
    afterP50: percentile(afterLatencies, 50),
    afterP95: percentile(afterLatencies, 95),
    afterScannedLint,
    afterScannedRefs,
    caretP50: percentile(caretLatencies, 50),
    caretScanned,
  }
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'novelcraft-1m-bench-'))
try {
  const totalHan = seedMillionCharWorkspace(tempRoot)

  const tLoadStart = performance.now()
  const entries = loadWorkspaceEntries(tempRoot)
  const chFile = path.join(tempRoot, 'chapters', 'vol-01', 'ch-050.md')
  const tOpenCh0 = performance.now()
  const ch50 = chapterFromText(fs.readFileSync(chFile, 'utf8'), 'ch-050')
  const openChapterParseMs = performance.now() - tOpenCh0

  const tBook0 = performance.now()
  const allChapters = loadWorkspaceChapters(tempRoot)
  const fullBookLoadMs = performance.now() - tBook0
  const totalSetupMs = performance.now() - tLoadStart

  const standardCase = benchCase('标准万字章 (100 段)', ch50.paragraphs, entries, 120)
  const longParas = Array.from({ length: 500 }, (_, i) => makeParagraph(50, i))
  const longCase = benchCase('超长五万字章 (500 段)', longParas, entries, 80)

  // Sustained continuous editing memory stability (30,000 edits ≈ 4.1 hours at 120 chars/min)
  const memLinter = new IncrementalChapterLinter()
  const memScanner = new IncrementalCitationScanner()
  const workingParas = [...ch50.paragraphs]
  memLinter.lint(ch50, entries)
  memScanner.update(workingParas, entries)
  if (typeof Bun !== 'undefined' && typeof Bun.gc === 'function') Bun.gc(true)

  const checkpoints = [0, 7200, 14400, 28800, 43200]
  const memoryLog: Array<{ edits: number; hoursEquiv: string; heapMB: string; rssMB: string }> = []
  const recordMem = (edits: number) => {
    if (typeof Bun !== 'undefined' && typeof Bun.gc === 'function') Bun.gc(true)
    const m = process.memoryUsage()
    memoryLog.push({
      edits,
      hoursEquiv: `${(edits / 7200).toFixed(1)}h`,
      heapMB: mb(m.heapUsed),
      rssMB: mb(m.rss),
    })
  }

  recordMem(0)
  for (let step = 1; step <= 43200; step++) {
    const idx = step % workingParas.length
    workingParas[idx] = makeParagraph(50, idx) + `修${step}`
    const ch = { id: 'ch-050', title: ch50.title, beat: '', header: '', paragraphs: workingParas, dismissed: [] }
    memLinter.lint(ch, entries)
    memScanner.update(workingParas, entries)
    if (checkpoints.includes(step)) recordMem(step)
  }

  const report = {
    bookScale: {
      chapters: allChapters.length,
      totalHanChars: totalHan,
      entries: entries.length,
      singleChapterReadParseMs: Number(fmt(openChapterParseMs)),
      fullBookLoadMs: Number(fmt(fullBookLoadMs)),
      totalSetupMs: Number(fmt(totalSetupMs)),
    },
    cases: [standardCase, longCase].map((c) => ({
      ...c,
      openMs: Number(fmt(c.openMs)),
      beforeP50: Number(fmt(c.beforeP50)),
      beforeP95: Number(fmt(c.beforeP95)),
      afterP50: Number(fmt(c.afterP50)),
      afterP95: Number(fmt(c.afterP95)),
      caretP50: Number(fmt(c.caretP50)),
      speedupP50: Number((c.beforeP50 / Math.max(0.001, c.afterP50)).toFixed(1)),
    })),
    sustainedEditingMemory: memoryLog,
  }

  console.log(JSON.stringify(report, null, 2))
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true })
}
