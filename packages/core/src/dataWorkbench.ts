import { withParagraphs } from './codec'
import { computeOffsetInRaw } from './reading'
import { isBranchCompatible } from './timeline'
import { planBoundDataUpdates } from './derivedData'
import { normalizeBookPath } from './bookIndex'
import { lintChapter } from './lint'
import type {
  Chapter,
  DataBinding,
  DataMetricRow,
  DataMetricUsage,
  DataUsageSyncPayload,
  DataWorkbenchModel,
  Entry,
} from './types'

const CODE_OR_CONFIG_EXTS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.rs',
  '.go',
  '.java',
  '.c',
  '.cc',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.rb',
  '.php',
  '.sh',
  '.ps1',
  '.css',
  '.scss',
  '.less',
  '.html',
  '.htm',
  '.vue',
  '.svelte',
  '.md',
  '.sql',
  '.xml',
  '.toml',
  '.lock',
])

const FORBIDDEN_CONFIG_NAMES = new Set([
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'jsconfig.json',
  'bun.lockb',
  'plugin.json',
  'hooks.json',
  'mcp_config.json',
  'settings.json',
  'launch.json',
  'tasks.json',
  'extensions.json',
])

const ALLOWED_DATA_EXTS = ['.json', '.csv', '.yaml', '.yml']

/**
 * Strict guardrail ensuring the Experiment Data Workbench NEVER hijacks normal code or project config files:
 * - Rejects all source code extensions (`.ts`, `.js`, `.py`, etc.) and config manifests (`package.json`, `tsconfig.json`, etc.).
 * - Rejects files inside `.vscode/`, `.novel/`, `node_modules/`, `.git/`.
 * - Accepts ONLY data files under `results/` (`.json`, `.csv`, `.yaml`, `.yml`) OR explicitly declared `boundDataPaths`.
 */
export function isExperimentDataFile(
  rawPath: string,
  boundDataPaths?: Iterable<string>,
): boolean {
  const norm = normalizeBookPath(rawPath).trim()
  if (!norm) return false
  const lower = norm.toLowerCase()
  const parts = lower.split('/').filter(Boolean)
  const baseName = parts[parts.length - 1] ?? ''

  if (
    parts.some((seg) => seg === 'node_modules' || seg === '.git' || seg === '.vscode' || seg === '.novel')
  ) {
    return false
  }
  if (FORBIDDEN_CONFIG_NAMES.has(baseName) || /^tsconfig\..+\.json$/.test(baseName)) {
    return false
  }
  const dotIdx = baseName.lastIndexOf('.')
  const ext = dotIdx >= 0 ? baseName.slice(dotIdx) : ''
  if (CODE_OR_CONFIG_EXTS.has(ext) || !ALLOWED_DATA_EXTS.includes(ext)) {
    return false
  }

  // Must live inside `results/` OR be explicitly bound by an entry's dataBindings
  const inResultsDir = parts[0] === 'results' || parts.includes('results')
  if (inResultsDir) return true

  if (boundDataPaths) {
    for (const bound of boundDataPaths) {
      if (normalizeBookPath(bound).toLowerCase() === lower) return true
    }
  }
  return false
}

function previewBasis(branch: string, entry: Entry, binding: DataBinding) {
  return JSON.stringify([branch, entry.sourcePath, entry.id, entry.name, binding])
}

export function buildDataWorkbenchModel(options: {
  bookTitle: string
  entries: Entry[]
  chapters: Chapter[]
  filterFile?: string
  /** Only a local editor supplies this. Keep full paragraphs out of read-only tool results. */
  previewBranch?: string
}): DataWorkbenchModel {
  const { bookTitle, chapters, filterFile, previewBranch } = options
  const entries = previewBranch === undefined ? options.entries :
    options.entries.filter(entry => isBranchCompatible(entry.branch, previewBranch))
  const normFilter = filterFile ? normalizeBookPath(filterFile).toLowerCase() : undefined
  const metrics: DataMetricRow[] = []

  // Collect per-chapter drift diagnostics once
  const chapterDrifts = chapters.map((ch) => ({
    chapter: ch,
    diags: lintChapter(ch, entries).filter((d) => d.kind === 'drift'),
  }))
  const boundPlan = planBoundDataUpdates(chapters, entries)
  const position = (item: {sourcePath:string; line:number; start:number}) =>
    JSON.stringify([item.sourcePath, item.line, item.start])
  const updates = new Map<string, typeof boundPlan.updates[number] | null>()
  for (const item of boundPlan.updates) {
    const key = position(item)
    // Multiple sources claiming the same number require manual review.
    updates.set(key, updates.has(key) ? null : item)
  }

  entries.forEach((entry, entryIndex) => {
    const bindings = entry.dataBindings ?? []
    for (const binding of bindings) {
      const file = normalizeBookPath(binding.file)
      if (!isExperimentDataFile(file, [file])) continue
      if (normFilter && file.toLowerCase() !== normFilter) continue

      const sameFileBindings = bindings.filter((b) => normalizeBookPath(b.file) === file).length
      const expectedTitleToken = binding.label ?? binding.key

      const usages: DataMetricUsage[] = []
      for (const { chapter, diags } of chapterDrifts) {
        const chPath = normalizeBookPath(chapter.sourcePath ?? chapter.id)
        // 1. Add drifted diagnostics matching this binding
        for (const d of diags) {
          const matchesBinding =
            sameFileBindings === 1 || d.title.includes(expectedTitleToken) || d.title.includes(binding.key)
          if (d.entryIndex === entryIndex && normalizeBookPath(d.sourceFile ?? '') === file && matchesBinding) {
            const update = updates.get(position({sourcePath: chPath, line: d.line, start: d.start}))
            const canPreview = previewBranch !== undefined && update && binding.liveValue !== undefined && !binding.missingInputs?.length &&
              normalizeBookPath(update.file) === file && update.bindingKey === binding.key &&
              update.end === d.end && update.foundText === d.excerpt && update.replacement === d.replacement
            usages.push({
              preview: canPreview ? {
                sourcePath: chPath, line: d.line, start: d.start, end: d.end,
                expectedText: update.foundText, replacement: update.replacement,
                paragraph: chapter.paragraphs[d.line],
                basis: previewBasis(previewBranch, entry, binding),
              } : undefined,
              sourcePath: chPath,
              chapterId: chapter.id,
              chapterTitle: chapter.title,
              line: d.line,
              start: d.start,
              end: d.end,
              excerpt: (chapter.paragraphs[d.line] ?? '').slice(Math.max(0, d.start - 18), d.end + 18),
              foundText: d.excerpt,
              drifted: true,
              replacement: d.replacement,
            })
          }
        }
        // 2. Also detect aligned prose citations referencing this entry/binding key
        const tokens = [
          entry.id ? `@${entry.id}` : '',
          entry.id ? `[${entry.id}]` : '',
          entry.name,
          binding.id ? `#${binding.id}` : '',
          `#${binding.key}`,
          binding.id ? `[${binding.id}]` : '',
        ].filter(Boolean)
        chapter.paragraphs.forEach((para, line) => {
          if (usages.some((u) => u.sourcePath === chPath && u.line === line)) return
          if (!tokens.some((tok) => para.includes(tok))) return
          const liveStr = binding.liveValue !== undefined ? String(binding.liveValue) : undefined
          if (liveStr && para.includes(liveStr)) {
            const idx = para.indexOf(liveStr)
            usages.push({
              sourcePath: chPath,
              chapterId: chapter.id,
              chapterTitle: chapter.title,
              line,
              start: idx,
              end: idx + liveStr.length,
              excerpt: para.slice(Math.max(0, idx - 18), idx + liveStr.length + 18),
              foundText: `${liveStr}${binding.unit ? ' ' + binding.unit : ''}`,
              drifted: false,
            })
          }
        })
      }

      const driftCount = usages.filter((u) => u.drifted).length
      const excludedUsages = boundPlan.excluded.filter(ex =>
        normalizeBookPath(ex.file) === file && ex.bindingKey === binding.key,
      )
      metrics.push({
        id: `${file}#${binding.key}`,
        file,
        key: binding.key,
        label: binding.label ?? binding.key,
        entryIndex,
        entryName: entry.name,
        liveValue: binding.liveValue,
        expectedValue: binding.value,
        unit: binding.unit,
        tolerance: binding.tolerance,
        generatedBy: binding.generatedBy,
        formula: binding.formula,
        resolvedInputs: binding.resolvedInputs,
        missingInputs: binding.missingInputs,
        usages,
        ...(excludedUsages.length > 0 ? { excludedUsages } : {}),
        driftCount,
      })
    }
  })

  const fileMap = new Map<string, { path: string; metricCount: number; driftCount: number; generatedBy?: string }>()
  for (const m of metrics) {
    const prev = fileMap.get(m.file)
    if (prev) {
      prev.metricCount++
      prev.driftCount += m.driftCount
      if (!prev.generatedBy && m.generatedBy) prev.generatedBy = m.generatedBy
    } else {
      fileMap.set(m.file, {
        path: m.file,
        metricCount: 1,
        driftCount: m.driftCount,
        generatedBy: m.generatedBy,
      })
    }
  }

  return {
    bookTitle,
    files: [...fileMap.values()],
    metrics,
    totalDrifts: metrics.reduce((sum, m) => sum + m.driftCount, 0),
  }
}

/** Recompute from the current binding and text. Never trust the replacement supplied by a view. */
export function planDataUsageEdit(chapter: Chapter, entries: Entry[], branch: string, request: DataUsageSyncPayload) {
  if (chapter.sourcePath !== request.sourcePath || chapter.paragraphs[request.line] !== request.paragraph) return
  const model = buildDataWorkbenchModel({ bookTitle: '', entries, chapters: [chapter], previewBranch: branch })
  const matches = model.metrics.flatMap(metric => metric.usages).filter(({preview: p}) =>
    p && p.basis === request.basis && p.sourcePath === request.sourcePath &&
    p.line === request.line && p.start === request.start && p.end === request.end &&
    p.expectedText === request.expectedText && p.replacement === request.replacement)
  if (matches.length !== 1) return
  const p = matches[0].preview!
  if (p.paragraph.slice(p.start, p.end) !== p.expectedText) return
  const sources = entries.flatMap(entry => (entry.dataBindings ?? [])
    .filter(binding => previewBasis(branch, entry, binding) === p.basis)
    .flatMap(binding => [entry.sourcePath, binding.file, ...Object.values(binding.inputs ?? {}).map(input => input.file)]))
    .filter((file): file is string => !!file)
  const paragraphs = [...chapter.paragraphs]
  paragraphs[p.line] = p.paragraph.slice(0, p.start) + p.replacement + p.paragraph.slice(p.end)
  const after = withParagraphs(chapter, paragraphs)
  const before = withParagraphs(chapter, chapter.paragraphs)
  const offset = computeOffsetInRaw(before, chapter, request.sourcePath, p.line, p.start,
    p.end - p.start, p.expectedText, p.replacement, after)
  if (offset === undefined) return
  return { before, after, offset, sources, chapter: { ...chapter, paragraphs } }
}
