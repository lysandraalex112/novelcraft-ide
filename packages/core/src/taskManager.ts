import { normalizeBookPath } from './bookIndex'
import { createLiveReviewSession } from './liveReview'
import { mergeThreeWayParagraphs, type ThreeWayMergeResult } from './merge'
import type { LiveReviewSession, RevisionTaskRecord, RevisionTaskStatus, TaskScope } from './types'

export const TASK_STATUS_LABELS: Record<RevisionTaskStatus, string> = {
  draft: '草稿',
  generated: '已生成',
  submitted: '已提交',
  pending_review: '待审阅',
  withdrawn: '已撤回',
  completed: '已完成',
  failed: '失败',
}

export const BACKGROUND_LABELS = { local: '本机校对', custom: '自配接口', subscription: '订阅助手' }
export function taskStatusLabel(task: RevisionTaskRecord): string {
  if (task.background && (task.status === 'generated' || task.status === 'submitted')) {
    if (!task.inProcess) return '待核实'
    return task.status === 'generated' ? '排队中' : '处理中'
  }
  return TASK_STATUS_LABELS[task.status]
}

export type TaskReviewPlan = {
  taskId: string
  canAutoApply: boolean
  staleAgainstCurrent: boolean
  scopeMismatch?: boolean
  scopeMismatchReason?: string
  merge: ThreeWayMergeResult
  /** Clean merged paragraphs when `canAutoApply` is true (ready for editable live review!). */
  mergedParagraphs?: string[]
  /** Ready-to-use LiveReviewSession comparing current chapter -> merged result (never clobbering local edits!). */
  liveSession?: LiveReviewSession
}

function sameParagraphs(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((s, i) => s === b[i])
}

// UI labels are ambiguous. Only compare the original branch identifiers.
export function canonicalTaskBranch(raw?: string): string {
  return raw ?? ''
}

/**
 * Strictly checks whether a revision task belongs to the current document's normalized path AND raw branch.
 * - Never matches two different files that happen to share the same `chapterId`.
 * - Never matches tasks created on a different Git branch / storyline.
 */
export function isTaskMatchingScope(
  task: Pick<RevisionTaskRecord, 'sourcePath' | 'chapterId' | 'branch'>,
  scope: TaskScope,
): boolean {
  const taskBranch = canonicalTaskBranch(task.branch)
  const scopeBranch = canonicalTaskBranch(scope.branch)
  if (!taskBranch || !scopeBranch || taskBranch !== scopeBranch) {
    return false
  }
  const taskPath = task.sourcePath ? normalizeBookPath(task.sourcePath) : ''
  const scopePath = scope.sourcePath ? normalizeBookPath(scope.sourcePath) : ''
  if (taskPath || scopePath) {
    return Boolean(taskPath && scopePath && taskPath === scopePath)
  }
  return Boolean(task.chapterId && scope.chapterId && task.chapterId === scope.chapterId)
}

/**
 * Prepares a safe per-task review plan when a task receipt returns (even out of order!):
 * - First verifies branch + normalized relative path scope when `currentScope` is supplied.
 * - Compares `(base = task.baseParagraphs, local = currentParagraphs, external = task.resultParagraphs)`.
 * - If the author edited OTHER paragraphs while waiting, 3-way merge preserves all author edits
 *   and produces a clean `LiveReviewSession` diffing only the task's changes on top of `local`!
 * - If the author edited the SAME paragraph as the task, `canAutoApply` is `false` and `merge.conflicts`
 *   captures every conflict hunk so the UI NEVER silently overwrites the author's newer draft!
 */
export function prepareTaskReview(
  task: RevisionTaskRecord,
  currentParagraphs: string[],
  currentScope?: TaskScope,
): TaskReviewPlan {
  if (currentScope && !isTaskMatchingScope(task, currentScope)) {
    const emptyMerge = mergeThreeWayParagraphs(currentParagraphs, currentParagraphs, currentParagraphs)
    return {
      taskId: task.id,
      canAutoApply: false,
      staleAgainstCurrent: false,
      scopeMismatch: true,
      scopeMismatchReason: `工单目标为「${task.sourcePath}」（剧情线：${task.branch}），与当前章「${currentScope.sourcePath ?? currentScope.chapterId ?? '未知'}」（剧情线：${canonicalTaskBranch(currentScope.branch) || '未知'}）不匹配，已拒绝载入。`,
      merge: emptyMerge,
    }
  }

  const external = task.resultParagraphs ?? task.baseParagraphs
  const staleAgainstCurrent = !sameParagraphs(task.baseParagraphs, currentParagraphs)
  const merge = mergeThreeWayParagraphs(task.baseParagraphs, currentParagraphs, external)

  if (merge.conflicts.length > 0) {
    return {
      taskId: task.id,
      canAutoApply: false,
      staleAgainstCurrent,
      merge,
    }
  }

  const liveSession = createLiveReviewSession(
    task.chapterId,
    `工单 ${task.id.slice(0, 8)} 审阅`,
    currentParagraphs,
    merge.mergedParagraphs,
    task.proposals ?? [],
  )

  return {
    taskId: task.id,
    canAutoApply: true,
    staleAgainstCurrent,
    merge,
    mergedParagraphs: merge.mergedParagraphs,
    liveSession,
  }
}

/**
 * Strictly applies manually imported revised text onto the task's recorded baseline using exact
 * `(line, fromOffset, toOffset, selectionText)` verification so repeated phrases NEVER hit the wrong occurrence.
 */
export function applyImportedTaskResult(
  baseParagraphs: string[],
  task: Pick<RevisionTaskRecord, 'line' | 'fromOffset' | 'toOffset' | 'selectionText'>,
  importedText: string,
): { ok: true; paragraphs: string[] } | { ok: false; message: string } {
  const normalized = importedText.replace(/\r\n?/g, '\n').trim()
  if (!normalized) {
    return { ok: false, message: '导入内容为空，未更新工单回执。' }
  }

  if (/^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.test(normalized)) {
    return { ok: false, message: '请只粘贴工单指定范围内的改稿，去掉整章文件头。' }
  }
  const importedBlocks = normalized.split(/\n{2,}/)

  if (
    !Number.isSafeInteger(task.line) ||
    task.line < 0 ||
    task.line >= baseParagraphs.length
  ) {
    return { ok: false, message: '工单记录的段落位置已失效，无法安全导入回执。' }
  }

  const origPara = baseParagraphs[task.line]
  const next = [...baseParagraphs]

  if (task.selectionText) {
    const validRange =
      Number.isSafeInteger(task.fromOffset) &&
      Number.isSafeInteger(task.toOffset) &&
      task.fromOffset >= 0 &&
      task.toOffset >= task.fromOffset &&
      task.toOffset <= origPara.length &&
      origPara.slice(task.fromOffset, task.toOffset) === task.selectionText

    if (!validRange) {
      return {
        ok: false,
        message: `工单选区偏移（第 ${task.line + 1} 段 ${task.fromOffset}–${task.toOffset}）与基线原文不匹配，已停止导入以防改错位置。`,
      }
    }

    const prefix = origPara.slice(0, task.fromOffset)
    const suffix = origPara.slice(task.toOffset)
    if (importedBlocks.length === 1) {
      next[task.line] = prefix + importedBlocks[0] + suffix
    } else {
      const spliced = [
        prefix + importedBlocks[0],
        ...importedBlocks.slice(1, -1),
        importedBlocks[importedBlocks.length - 1] + suffix,
      ]
      next.splice(task.line, 1, ...spliced)
    }
    return { ok: true, paragraphs: next }
  }

  // Whole-paragraph import when selectionText is empty
  if (
    task.fromOffset !== 0 ||
    (task.toOffset !== 0 && task.toOffset !== origPara.length)
  ) {
    return {
      ok: false,
      message: '工单选区偏移信息不一致，已停止导入以防改错位置。',
    }
  }
  next.splice(task.line, 1, ...importedBlocks)
  return { ok: true, paragraphs: next }
}

/**
 * Convenience wrapper around `applyImportedTaskResult` that throws on invalid/stale selection offsets.
 */
export function buildResultParagraphsFromImport(
  baseParagraphs: string[],
  task: Pick<RevisionTaskRecord, 'line' | 'fromOffset' | 'toOffset' | 'selectionText'>,
  importedText: string,
): string[] {
  const res = applyImportedTaskResult(baseParagraphs, task, importedText)
  if (!res.ok) throw new Error(res.message)
  return res.paragraphs
}
