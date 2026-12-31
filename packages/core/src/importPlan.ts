/** Serializable descriptions only. Paths, bytes and file handles stay with the host. */
export const importKinds = ['chapters', 'world', 'outline', 'tavern', 'sources', 'results', 'skip'] as const
export type ImportKind = typeof importKinds[number]
export type ProseCounts = {
  chapters: number
  words: number
  corner: number
  curly: number
  indented: number
  paragraphs: number
}
export type ProseHabits = ProseCounts & {
  average: number
  quoteStyle?: 'corner' | 'curly'
  indent?: boolean
}
export type ImportFilePreview = {
  id: string
  name: string
  kind: ImportKind
  choices: ImportKind[]
  encoding: string
  counts: ProseCounts
  cards: number
  /** A card added separately from the original selection. */
  supplement: boolean
}
export type ImportPlanPreview = {
  id: string
  sourceId: string
  name: string
  title: string
  files: ImportFilePreview[]
  habits: ProseHabits
  skipped: number
}
export type ImportOverride = { id: string; kind: ImportKind }
export type ImportChoices = {
  onlyProse: boolean
  skeleton: boolean
  bgExtractWorld: boolean
  bgAuditLoreDrift: boolean
  followHabits: boolean
  overrides: ImportOverride[]
}

export function summarizeProse(parts: readonly ProseCounts[]): ProseHabits {
  const total: ProseCounts = { chapters: 0, words: 0, corner: 0, curly: 0, indented: 0, paragraphs: 0 }
  for (const p of parts) {
    for (const key of Object.keys(total) as (keyof ProseCounts)[]) total[key] += p[key]
  }
  return {
    ...total,
    average: total.chapters ? Math.round(total.words / total.chapters) : 0,
    ...(total.corner === total.curly ? {} : { quoteStyle: total.corner > total.curly ? 'corner' as const : 'curly' as const }),
    ...(total.paragraphs ? { indent: total.indented * 2 > total.paragraphs } : {}),
  }
}

/** Apply the same explicit choices to the preview and to the fresh scan on confirmation. */
export function resolveImportPlan(preview: ImportPlanPreview, overrides: readonly ImportOverride[]) {
  const byId = new Map(overrides.map(o => [o.id, o.kind]))
  if (byId.size !== overrides.length) throw new Error('同一个文件的归类重复，请重新核对。')
  const files = preview.files.map(file => {
    const kind = byId.get(file.id) ?? file.kind
    if (!file.choices.includes(kind)) throw new Error('文件类型与所选归类不符，请重新核对。')
    byId.delete(file.id)
    return { ...file, kind }
  })
  if (byId.size) throw new Error('所选文件已变化，请重新检查。')
  const chapters = files.filter(f => f.kind === 'chapters')
  const habits = summarizeProse(chapters.map(f => f.counts))
  const hasWorld = files.some(f => f.kind === 'world' || f.kind === 'tavern')
  const full = files.some(f => !f.supplement && f.kind !== 'chapters' && f.kind !== 'skip')
  const audit = files.some(f => !f.supplement && (f.kind === 'world' || f.kind === 'tavern' || f.kind === 'outline'))
  return { files, habits, full, hasWorld, audit }
}
