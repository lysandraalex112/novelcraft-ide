import { computeProseDiff, diffWordTokens } from './diff'
import { chapterFromText } from './codec'
import type { Chapter, DiffToken, RecoveryDraft } from './types'

export type MergeConflictChoice =
  | { kind: 'local' }
  | { kind: 'external' }
  | { kind: 'both' }
  | { kind: 'manual'; text: string }

export type MergeConflictHunk = {
  id: string
  blockIndex: number
  baseIndex: number | null
  baseText: string
  localText: string
  externalText: string
  localTokens: DiffToken[]
  externalTokens: DiffToken[]
  reason: 'same-paragraph' | 'delete-vs-edit' | 'dual-insert'
}

export type MergeBlock =
  | { kind: 'resolved'; text: string; source: 'equal' | 'local' | 'external' | 'both-same' }
  | { kind: 'conflict'; conflict: MergeConflictHunk }

export type ThreeWayMergeResult = {
  blocks: MergeBlock[]
  conflicts: MergeConflictHunk[]
  mergedParagraphs: string[]
  stats: {
    unchanged: number
    fromLocal: number
    fromExternal: number
    conflicts: number
  }
}

type BaseSlotOp =
  | { kind: 'equal'; text: string }
  | { kind: 'modified'; text: string }
  | { kind: 'delete' }

function alignAgainstBase(base: string[], target: string[]) {
  const n = base.length
  const slotOps: BaseSlotOp[] = new Array(n)
  const gapInserts: string[][] = Array.from({ length: n + 1 }, () => [])

  if (base.length === target.length && base.every((p, i) => p === target[i])) {
    for (let i = 0; i < n; i++) slotOps[i] = { kind: 'equal', text: base[i] }
    return { slotOps, gapInserts }
  }

  const diff = computeProseDiff('merge', base, target)
  let nextBase = 0
  let i = 0
  while (i < diff.blocks.length) {
    const block = diff.blocks[i]
    if (block.kind === 'equal' && block.baseIndex !== null) {
      slotOps[block.baseIndex] = { kind: 'equal', text: block.baseText }
      nextBase = block.baseIndex + 1
      i++
      continue
    }
    if (block.kind === 'modified' && block.baseIndex !== null) {
      slotOps[block.baseIndex] = { kind: 'modified', text: block.targetText }
      nextBase = block.baseIndex + 1
      i++
      continue
    }

    // Collect contiguous unanchored run of delete/insert blocks between matched anchors
    const runDeletes: number[] = []
    const runInserts: string[] = []
    const runGapStart = Math.min(nextBase, n)
    while (i < diff.blocks.length && (diff.blocks[i].kind === 'delete' || diff.blocks[i].kind === 'insert')) {
      const b = diff.blocks[i]
      if (b.kind === 'delete' && b.baseIndex !== null) {
        runDeletes.push(b.baseIndex)
        nextBase = b.baseIndex + 1
      } else if (b.kind === 'insert') {
        runInserts.push(b.targetText)
      }
      i++
    }

    // Pair rewritten short/dissimilar paragraphs 1-to-1 before recording pure deletes/inserts
    const paired = Math.min(runDeletes.length, runInserts.length)
    for (let p = 0; p < paired; p++) {
      slotOps[runDeletes[p]] = { kind: 'modified', text: runInserts[p] }
    }
    for (let p = paired; p < runDeletes.length; p++) {
      slotOps[runDeletes[p]] = { kind: 'delete' }
    }
    for (let p = paired; p < runInserts.length; p++) {
      const targetGap = runDeletes.length > 0 ? Math.min(nextBase, n) : runGapStart
      gapInserts[targetGap].push(runInserts[p])
    }
  }
  for (let idx = 0; idx < n; idx++) {
    if (!slotOps[idx]) slotOps[idx] = { kind: 'equal', text: base[idx] }
  }
  return { slotOps, gapInserts }
}

function sameStringList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/**
 * Deterministic 3-way paragraph merge:
 * - Non-overlapping edits on different paragraphs or gaps auto-merge cleanly.
 * - Identical concurrent edits converge cleanly without conflict.
 * - Same-paragraph concurrent edits, delete-vs-edit, or differing inserts at the
 *   same gap emit explicit conflict hunks for per-hunk author resolution.
 */
export function mergeThreeWayParagraphs(
  base: string[],
  local: string[],
  external: string[],
): ThreeWayMergeResult {
  const localAligned = alignAgainstBase(base, local)
  const extAligned = alignAgainstBase(base, external)

  const blocks: MergeBlock[] = []
  const conflicts: MergeConflictHunk[] = []
  let unchanged = 0
  let fromLocal = 0
  let fromExternal = 0
  let conflictSeq = 0

  const emitGap = (gapIndex: number) => {
    const lo = localAligned.gapInserts[gapIndex]
    const ex = extAligned.gapInserts[gapIndex]
    if (lo.length === 0 && ex.length === 0) return
    if (lo.length > 0 && ex.length === 0) {
      for (const text of lo) {
        blocks.push({ kind: 'resolved', text, source: 'local' })
        fromLocal++
      }
      return
    }
    if (ex.length > 0 && lo.length === 0) {
      for (const text of ex) {
        blocks.push({ kind: 'resolved', text, source: 'external' })
        fromExternal++
      }
      return
    }
    if (sameStringList(lo, ex)) {
      for (const text of ex) {
        blocks.push({ kind: 'resolved', text, source: 'both-same' })
        unchanged++
      }
      return
    }
    const localText = lo.join('\n\n')
    const externalText = ex.join('\n\n')
    const hunk: MergeConflictHunk = {
      id: `merge-gap-${gapIndex}-${conflictSeq++}`,
      blockIndex: blocks.length,
      baseIndex: null,
      baseText: '',
      localText,
      externalText,
      localTokens: [{ kind: 'insert', text: localText }],
      externalTokens: [{ kind: 'insert', text: externalText }],
      reason: 'dual-insert',
    }
    conflicts.push(hunk)
    blocks.push({ kind: 'conflict', conflict: hunk })
  }

  for (let i = 0; i < base.length; i++) {
    emitGap(i)
    const lo = localAligned.slotOps[i]
    const ex = extAligned.slotOps[i]

    if (lo.kind === 'equal' && ex.kind === 'equal') {
      blocks.push({ kind: 'resolved', text: base[i], source: 'equal' })
      unchanged++
      continue
    }
    if (lo.kind === 'equal') {
      if (ex.kind === 'modified') {
        blocks.push({ kind: 'resolved', text: ex.text, source: 'external' })
        fromExternal++
      } else {
        fromExternal++
      }
      continue
    }
    if (ex.kind === 'equal') {
      if (lo.kind === 'modified') {
        blocks.push({ kind: 'resolved', text: lo.text, source: 'local' })
        fromLocal++
      } else {
        fromLocal++
      }
      continue
    }

    // Both sides changed base[i]
    if (lo.kind === 'delete' && ex.kind === 'delete') {
      continue
    }
    if (lo.kind === 'modified' && ex.kind === 'modified' && lo.text === ex.text) {
      blocks.push({ kind: 'resolved', text: ex.text, source: 'both-same' })
      unchanged++
      continue
    }

    const localText = lo.kind === 'delete' ? '' : lo.text
    const externalText = ex.kind === 'delete' ? '' : ex.text
    const reason = lo.kind === 'delete' || ex.kind === 'delete' ? 'delete-vs-edit' : 'same-paragraph'
    const hunk: MergeConflictHunk = {
      id: `merge-p${i}-${conflictSeq++}`,
      blockIndex: blocks.length,
      baseIndex: i,
      baseText: base[i],
      localText,
      externalText,
      localTokens: diffWordTokens(base[i], localText),
      externalTokens: diffWordTokens(base[i], externalText),
      reason,
    }
    conflicts.push(hunk)
    blocks.push({ kind: 'conflict', conflict: hunk })
  }

  emitGap(base.length)

  const mergedParagraphs = applyMergeChoices(
    {
      blocks,
      conflicts,
      mergedParagraphs: [],
      stats: { unchanged, fromLocal, fromExternal, conflicts: conflicts.length },
    },
    {},
    'local',
  )

  return {
    blocks,
    conflicts,
    mergedParagraphs,
    stats: {
      unchanged,
      fromLocal,
      fromExternal,
      conflicts: conflicts.length,
    },
  }
}

function pushTextParagraphs(out: string[], text: string, splitDual: boolean) {
  if (!text) return
  if (splitDual && text.includes('\n\n')) {
    out.push(...text.split('\n\n'))
  } else {
    out.push(text)
  }
}

export function applyMergeChoices(
  merge: ThreeWayMergeResult,
  choices: Record<string, MergeConflictChoice>,
  defaultSide: 'local' | 'external' = 'local',
): string[] {
  const out: string[] = []
  for (const block of merge.blocks) {
    if (block.kind === 'resolved') {
      out.push(block.text)
      continue
    }
    const c = block.conflict
    const choice = choices[c.id] ?? { kind: defaultSide }
    const isDualInsert = c.reason === 'dual-insert'
    if (choice.kind === 'local') {
      pushTextParagraphs(out, c.localText, isDualInsert)
    } else if (choice.kind === 'external') {
      pushTextParagraphs(out, c.externalText, isDualInsert)
    } else if (choice.kind === 'both') {
      pushTextParagraphs(out, c.localText, isDualInsert)
      pushTextParagraphs(out, c.externalText, isDualInsert)
    } else {
      const normalized = choice.text.replace(/\r\n?/g, '\n')
      if (normalized.length > 0) {
        if (normalized.includes('\n\n')) out.push(...normalized.split('\n\n'))
        else out.push(normalized)
      }
    }
  }
  return out.length > 0 ? out : ['']
}

export function mergeThreeWayMeta(
  base: { title: string; beat: string },
  local: { title: string; beat: string },
  external: { title: string; beat: string },
): { title: string; beat: string; titleConflict: boolean; beatConflict: boolean } {
  const pick = (b: string, l: string, e: string) => {
    if (l === e) return { value: e, conflict: false }
    if (l === b) return { value: e, conflict: false }
    if (e === b) return { value: l, conflict: false }
    return { value: l, conflict: true }
  }
  const t = pick(base.title, local.title, external.title)
  const b = pick(base.beat, local.beat, external.beat)
  return {
    title: t.value,
    beat: b.value,
    titleConflict: t.conflict,
    beatConflict: b.conflict,
  }
}

/** Preview only. Unresolved choices must go through the same resolver as concurrent edits. */
export function planRecovery(draft: RecoveryDraft, current: Chapter, fallbackTitle = current.id) {
  const base = chapterFromText(draft.baseText, fallbackTitle, draft.eol)
  const merge = mergeThreeWayParagraphs(base.paragraphs, draft.paragraphs, current.paragraphs)
  const metaMerge = mergeThreeWayMeta(base, draft, current)
  return {
    base: { lines: base.paragraphs, title: base.title, beat: base.beat },
    local: { lines: draft.paragraphs, title: draft.title, beat: draft.beat },
    merge,
    metaMerge,
    needsChoice: merge.conflicts.length > 0 || metaMerge.titleConflict || metaMerge.beatConflict,
  }
}
