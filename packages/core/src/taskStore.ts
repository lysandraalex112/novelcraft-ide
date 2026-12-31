import { preservesAuthorNotes, selectionTouchesNote } from './authorPrivacy'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { chapterFromText, withParagraphs } from './codec'
import { chapterScope, storyBranch, toPosixRelativePath } from './git'
import { applyRenameToParagraphsWithSpans, planSafeRenameRollbackForFile } from './rename'
import { updateFrontmatterScalar } from './yaml'
import {
  isRecord,
  type ProposalNote,
  type RenamePlan,
  type RenameUndoConflict,
  type RenameUndoRecord,
  type RevisionTaskRecord,
  type RevisionTaskStatus,
} from './types'
import { createRevisionTask, readPublishedTicket, revisionTicketDigest } from './workspace'

const VALID_STATUSES = new Set<RevisionTaskStatus>([
  'draft',
  'generated',
  'submitted',
  'pending_review',
  'withdrawn',
  'completed',
  'failed',
])

function atomicWrite(filePath: string, text: string) {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `${path.basename(filePath)}.${randomUUID()}.tmp`)
  fs.writeFileSync(tmp, text, { encoding: 'utf8', flag: 'wx' })
  fs.renameSync(tmp, filePath)
}

function isProposal(p: unknown): p is ProposalNote {
  return isRecord(p) && typeof p.from === 'string' && typeof p.why === 'string' &&
    (p.to === undefined || typeof p.to === 'string')
}

function sameParagraphs(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((s, i) => s === b[i])
}

// A book may be supplied by someone else. Never follow a junction from
// .novel/tasks into unrelated files, even for an existing record.
export function taskStorageSafe(root: string, id?: string): boolean {
  if (id !== undefined && !/^[A-Za-z0-9_-]{4,64}$/.test(id)) return false
  try {
    let dir = root
    for (const name of ['.novel', 'tasks', 'records', ...(id ? [id] : [])]) {
      dir = path.join(dir, name)
      const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
      if (!stat) return true
      if (!stat.isDirectory() || stat.isSymbolicLink()) return false
    }
    if (id) {
      for (const name of ['task.md', 'original.md', 'result.md', 'meta.json', 'withdrawn']) {
        const file = fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false })
        if (file && (!file.isFile() || file.isSymbolicLink())) return false
      }
    }
    return true
  } catch { return false }
}

// Older books may predate the starter .gitignore. Keep this private exclusion
// local to the generated directory and never replace an author's rules.
export function prepareBackgroundStorage(root: string): boolean {
  if (!taskStorageSafe(root)) return false
  const dir = path.join(root, '.novel', 'tasks')
  const ignore = path.join(dir, '.gitignore')
  try {
    fs.mkdirSync(dir, { recursive: true })
    if (!fs.lstatSync(ignore, { throwIfNoEntry: false })) {
      fs.writeFileSync(ignore, '*\n', { flag: 'wx', mode: 0o600 })
    }
    return fs.lstatSync(ignore).isFile() && fs.readFileSync(ignore, 'utf8').trim() === '*'
  } catch { return false }
}

function taskRecordDir(rootDir: string, taskId: string): string {
  return path.join(rootDir, '.novel', 'tasks', 'records', taskId)
}

function taskMetaPath(rootDir: string, taskId: string): string {
  return path.join(taskRecordDir(rootDir, taskId), 'meta.json')
}

export function createManagedRevisionTask(
  rootDir: string,
  options: {
    sourcePath: string
    chapterId: string
    chapterTitle: string
    materials?:RevisionTaskRecord['materials']
    isolated?: boolean
    background?: RevisionTaskRecord['background']
    originalRaw: string
    baseParagraphs: string[]
    line: number
    fromOffset: number
    toOffset: number
    selectionText: string
    instruction: string
    markdown: string
    title?: string
    contextSummary?: { totalTokens: number; budgetTokens: number; includedCount: number }
  },
): { record: RevisionTaskRecord; archivedPath?: string; ticket: string } {
  if (!taskStorageSafe(rootDir)) throw new Error('工单目录不可用，请检查本书的本地存储。')
  const scope = chapterScope(rootDir, options.sourcePath)
  const created = createRevisionTask(rootDir, scope, options.originalRaw, options.markdown, !!options.background || options.isolated)
  const now = new Date().toISOString()
  const record: RevisionTaskRecord = {
    id: created.id,
    ticketDigest: revisionTicketDigest(created.content),
    materials:options.materials,
    channel: options.background ? 'background' : options.isolated ? 'custom' : 'host',
    ...(options.background ? { background: options.background } : {}),
    title: options.title?.trim() || `${options.chapterTitle} · 第 ${options.line + 1} 段`,
    branch: scope.branch,
    chapterId: options.chapterId,
    chapterTitle: options.chapterTitle,
    sourcePath: scope.sourcePath,
    line: options.line,
    fromOffset: options.fromOffset,
    toOffset: options.toOffset,
    selectionText: options.selectionText,
    instruction: options.instruction,
    status: 'generated',
    createdAt: now,
    updatedAt: now,
    taskPath: created.taskPath,
    command: created.command,
    baseParagraphs: [...options.baseParagraphs],
    contextSummary: options.contextSummary,
  }
  atomicWrite(taskMetaPath(rootDir, record.id), JSON.stringify(record, null, 2))
  return { record, archivedPath: created.archivedPath, ticket: created.content }
}

export function readRevisionTaskRecord(rootDir: string, taskId: string): RevisionTaskRecord | null {
  if (!taskStorageSafe(rootDir, taskId)) return null
  const metaFile = taskMetaPath(rootDir, taskId)
  if (!fs.existsSync(metaFile)) return null
  try {
    const raw = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as unknown
    if (
      !isRecord(raw) ||
      raw.id !== taskId ||
      typeof raw.sourcePath !== 'string' ||
      typeof raw.chapterId !== 'string' ||
      typeof raw.status !== 'string' ||
      ![raw.title,raw.chapterTitle,raw.createdAt,raw.updatedAt,raw.instruction,raw.command,raw.taskPath]
        .every(v => typeof v === 'string') ||
      ![raw.ticketDigest,raw.receiptVersion,raw.receiptVerifiedAt,raw.errorMessage,raw.resultNote,raw.resultRaw,raw.baseRaw]
        .every(v => v === undefined || typeof v === 'string') ||
      (raw.channel !== undefined && raw.channel !== 'custom' && raw.channel !== 'host' && raw.channel !== 'background') ||
      (raw.channel === 'background' ? !['custom', 'local', 'subscription'].some(kind => kind === raw.background) : raw.background !== undefined) ||
      (raw.proposals !== undefined && (!Array.isArray(raw.proposals) || !raw.proposals.every(isProposal))) ||
      !VALID_STATUSES.has(raw.status as RevisionTaskStatus) ||
      !Array.isArray(raw.baseParagraphs) || !raw.baseParagraphs.every(v => typeof v === 'string') ||
      typeof raw.selectionText !== 'string' || typeof raw.branch !== 'string' ||
      ![raw.line,raw.fromOffset,raw.toOffset].every(v => Number.isSafeInteger(v) && Number(v) >= 0) ||
      (raw.resultParagraphs !== undefined && (!Array.isArray(raw.resultParagraphs) ||
        !raw.resultParagraphs.every(v => typeof v === 'string')))
    ) {
      return null
    }
    delete raw.inProcess
    const rec = raw as RevisionTaskRecord
    // Withdrawal is monotonic even if another process was already replacing meta.json.
    if (rec.status === 'withdrawn' || fs.existsSync(path.join(taskRecordDir(rootDir,taskId),'withdrawn'))) {
      return { ...rec, status:'withdrawn', command:'', resultNote:undefined, resultParagraphs:undefined,
        proposals:undefined, resultRaw:undefined, receiptVersion:undefined, receiptVerifiedAt:undefined }
    }
    const origPath = path.join(taskRecordDir(rootDir, taskId), 'original.md')
    const resPath = path.join(taskRecordDir(rootDir, taskId), 'result.md')
    return {
      ...rec,
      baseRaw: fs.existsSync(origPath) ? fs.readFileSync(origPath, 'utf8') : rec.baseRaw,
      resultRaw: fs.existsSync(resPath) ? fs.readFileSync(resPath, 'utf8') : rec.resultRaw,
    }
  } catch {
    return null
  }
}

export function listRevisionTaskRecords(rootDir: string): RevisionTaskRecord[] {
  const baseDir = path.join(rootDir, '.novel', 'tasks', 'records')
  if (!taskStorageSafe(rootDir) || !fs.existsSync(baseDir)) return []
  const records: RevisionTaskRecord[] = []
  for (const dirent of fs.readdirSync(baseDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue
    const rec = readRevisionTaskRecord(rootDir, dirent.name)
    if (rec) records.push(rec)
  }
  records.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return records
}

export function updateRevisionTaskStatus(
  rootDir: string,
  taskId: string,
  status: RevisionTaskStatus,
  patchFields?: Partial<Pick<RevisionTaskRecord, 'errorMessage' | 'resultNote'>>,
  expectedReceiptVersion?: string,
): RevisionTaskRecord | null {
  const existing = readRevisionTaskRecord(rootDir, taskId)
  if (!existing || existing.status === 'withdrawn' || status === 'withdrawn') return null
  if (expectedReceiptVersion !== undefined && (
    !expectedReceiptVersion || existing.status !== 'pending_review' ||
    (existing.receiptVersion ?? existing.receiptVerifiedAt) !== expectedReceiptVersion
  )) return null
  const updated: RevisionTaskRecord = {
    ...existing,
    ...patchFields,
    status,
    updatedAt: new Date().toISOString(),
  }
  const { baseRaw: _b, resultRaw: _r, ...metaOnly } = updated
  atomicWrite(taskMetaPath(rootDir, taskId), JSON.stringify(metaOnly, null, 2))
  return updated
}

/** Withdraw an open ticket without altering any other channel. Already delivered material cannot be recalled. */
export function withdrawRevisionTask(rootDir: string, id: string, expectedReceipt: string): boolean {
  const task = readRevisionTaskRecord(rootDir, id)
  if (!task || task.channel === 'custom' || task.branch !== storyBranch(rootDir) ||
      !['generated','submitted','pending_review'].includes(task.status) ||
      (task.receiptVersion ?? task.receiptVerifiedAt ?? '') !== expectedReceipt) return false
  const dir = taskRecordDir(rootDir, id)
  const original = task.background ? undefined : readPublishedTicket(rootDir, id, task.ticketDigest)
  const now = new Date().toISOString()
  atomicWrite(path.join(dir, 'withdrawn'), now)
  const notice = '作者已撤回这份工单。请停止处理，不再读取或提交。\n'
  if (original) {
    for (const file of [path.join(dir, 'task.md'),path.join(rootDir,'.novel','tasks','active-task.md')]) {
      if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === original) atomicWrite(file, notice)
    }
  }
  const { baseRaw: _b, resultRaw: _r, ...meta } = task
  atomicWrite(taskMetaPath(rootDir,id), JSON.stringify({ ...meta, status:'withdrawn', command:'', updatedAt:now }, null, 2))
  return true
}

/**
 * Records a verified task receipt (from MCP `novel_submit_revision_result` or manual author import)
 * into `.novel/tasks/records/<id>/result.md` + `meta.json` WITHOUT silently overwriting the chapter on disk:
 * - Identical re-submission is an idempotent no-op (safe retry without altering completed/pending status).
 * - A different late result for an ALREADY `completed` task is rejected (archived to `late-results/`,
 *   preserving both `result.md` and `status: 'completed'`).
 * - A different result replacing a prior pending receipt archives the prior `result.md` to `result-history/`.
 */
export function recordRevisionTaskResult(
  rootDir: string,
  options: {
    taskId: string
    chapterPath?: string
    resultParagraphs?: string[]
    resultRaw?: string
    proposals?: ProposalNote[]
    resultNote?: string
    receiptSource: NonNullable<RevisionTaskRecord['receiptSource']>
  },
): {
  ok: boolean
  record?: RevisionTaskRecord
  staleAgainstDisk?: boolean
  idempotent?: boolean
  rejectedCompleted?: boolean
  archivedPreviousPath?: string
  archivedLateResultPath?: string
  message: string
} {
  const existing = readRevisionTaskRecord(rootDir, options.taskId)
  if (!existing) {
    return { ok: false, message: `未找到编号为 ${options.taskId} 的独立改稿工单。` }
  }
  if (existing.status === 'withdrawn') return { ok:false, message:'作者已撤回此工单，不再接收候选。' }
  if ((options.resultNote !== undefined && typeof options.resultNote !== 'string') ||
      (options.proposals !== undefined && (!Array.isArray(options.proposals) || !options.proposals.every(isProposal)))) {
    return { ok:false, message:'请核对改稿理由的格式。' }
  }
  if (existing.channel === 'background' || options.receiptSource === 'background') {
    if (existing.channel !== 'background' || options.receiptSource !== 'background' || existing.status !== 'submitted' ||
        !existing.ticketDigest || !readPublishedTicket(rootDir, existing.id, existing.ticketDigest)) {
      return { ok: false, message: '后台工单只能接收本次执行的候选，不能导入或替换。' }
    }
  }
  if (existing.channel === 'custom' && options.receiptSource !== 'custom') {
    return { ok:false, message:'此候选来自自配接口，不能由订阅助手替换。' }
  }
  if (options.receiptSource === 'mcp' && existing.ticketDigest &&
      !readPublishedTicket(rootDir,existing.id,existing.ticketDigest)) {
    return { ok:false, message:'工单内容已变化，请与作者重新核对。' }
  }
  if (existing.branch !== storyBranch(rootDir)) {
    return { ok: false, message: '当前剧情线与工单不一致，请切回原剧情线后重新提交回执。' }
  }
  if (options.chapterPath) {
    const norm = path.posix.normalize(options.chapterPath.replaceAll('\\', '/'))
    if (norm !== existing.sourcePath) {
      return {
        ok: false,
        message: `工单目标章节为 ${existing.sourcePath}，与提交的 ${norm} 不一致，已拒绝记录。`,
      }
    }
  }

  let resultParagraphs = options.resultParagraphs
  let resultRaw = options.resultRaw
  if (!resultParagraphs && resultRaw) {
    resultParagraphs = chapterFromText(resultRaw, existing.chapterId, '\n', existing.sourcePath).paragraphs
  }
  if (!resultParagraphs || resultParagraphs.length === 0) {
    return { ok: false, message: '提交的改稿结果为空，未更新工单状态。' }
  }

  const invalid = { ok: false, message: '回执与原稿、选区或段落不一致，请按发单时的范围重新提交。' }
  if (existing.baseRaw === undefined) return invalid
  const base = chapterFromText(existing.baseRaw, existing.chapterId, '\n', existing.sourcePath)
  const { line, fromOffset: start, toOffset: end, selectionText } = existing
  const before = base.paragraphs[line]
  const after = resultParagraphs[line]
  if (!sameParagraphs(base.paragraphs, existing.baseParagraphs) ||
      resultParagraphs.length !== base.paragraphs.length ||
      !resultParagraphs.every((value,i) => typeof value === 'string' && (i === line || value === base.paragraphs[i])) ||
      before === undefined || after === undefined || !Number.isInteger(line)) return invalid
  if (!selectionText && (start !== 0 || (end !== 0 && end !== before.length))) return invalid
  if (selectionText) {
    const suffix = before.slice(end)
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > before.length ||
        before.slice(start,end) !== selectionText || after.length < start + suffix.length ||
        !after.startsWith(before.slice(0,start)) || !after.endsWith(suffix)) return invalid
  }
  if (selectionTouchesNote(base.paragraphs, line, start, selectionText ? end : before.length) ||
      !preservesAuthorNotes(base.paragraphs, resultParagraphs)) {
    return { ok: false, message: '候选涉及作者批注，请只提交选中的正文。' }
  }
  const expected = withParagraphs(base, resultParagraphs)
  if ((resultRaw !== undefined && resultRaw !== expected) ||
      !sameParagraphs(chapterFromText(expected, existing.chapterId).paragraphs, resultParagraphs)) return invalid
  resultRaw = expected

  // Check whether current disk file moved ahead of this task's baseline
  let staleAgainstDisk = false
  try {
    const absTarget = path.join(rootDir, ...existing.sourcePath.split('/'))
    if (fs.existsSync(absTarget) && existing.baseRaw !== undefined) {
      const diskRaw = fs.readFileSync(absTarget, 'utf8').replace(/^\uFEFF/, '')
      staleAgainstDisk = diskRaw !== existing.baseRaw.replace(/^\uFEFF/, '')
    }
  } catch {
    staleAgainstDisk = true
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 6)
  const recordDir = taskRecordDir(rootDir, existing.id)
  if (fs.existsSync(path.join(recordDir,'withdrawn'))) return { ok:false, message:'作者已撤回此工单。' }
  const resultFile = path.join(recordDir, 'result.md')

  // 1. Idempotent retry: identical paragraphs -> succeed safely without reopening completed tasks or clobbering history
  if (existing.resultParagraphs && sameParagraphs(existing.resultParagraphs, resultParagraphs)) {
    return {
      ok: true,
      idempotent: true,
      record: existing,
      staleAgainstDisk,
      message: `工单 ${existing.id.slice(0, 8)} 收到重复的相同回执，已保留原有处理结果。`,
    }
  }

  // 2. Reject silently reopening an already-completed task with a different late receipt; archive late payload
  if (existing.status === 'completed') {
    const lateFileName = `${stamp}.md`
    const lateAbs = path.join(recordDir, 'late-results', lateFileName)
    const lateContent = resultRaw ?? resultParagraphs.join('\n\n')
    atomicWrite(lateAbs, lateContent)
    const archivedLateResultPath = toPosixRelativePath(rootDir, lateAbs)
    return {
      ok: false,
      rejectedCompleted: true,
      record: existing,
      staleAgainstDisk,
      archivedLateResultPath,
      message: `工单 ${existing.id.slice(0, 8)} 已完成，拒绝被迟到的不同回执重开；原回执未改动，迟到内容已归档至 ${archivedLateResultPath}。`,
    }
  }

  // 3. Preserve previous pending receipt version before updating `result.md`
  let archivedPreviousPath: string | undefined
  if (existing.resultParagraphs && fs.existsSync(resultFile)) {
    const prevAbs = path.join(recordDir, 'result-history', `${stamp}.md`)
    atomicWrite(prevAbs, fs.readFileSync(resultFile, 'utf8'))
    archivedPreviousPath = toPosixRelativePath(rootDir, prevAbs)
  }

  if (resultRaw) {
    atomicWrite(resultFile, resultRaw)
  }

  const now = new Date().toISOString()
  const updated: RevisionTaskRecord = {
    ...existing,
    status: 'pending_review',
    resultParagraphs: [...resultParagraphs],
    resultNote: options.resultNote,
    proposals: options.proposals,
    receiptSource: options.receiptSource,
    receiptVersion: randomUUID(),
    receiptVerifiedAt: now,
    updatedAt: now,
    errorMessage: undefined,
  }
  const { baseRaw: _b, resultRaw: _r, ...metaOnly } = updated
  atomicWrite(taskMetaPath(rootDir, existing.id), JSON.stringify(metaOnly, null, 2))
  return {
    ok: true,
    record: { ...updated, resultRaw },
    staleAgainstDisk,
    archivedPreviousPath,
    message: staleAgainstDisk
      ? `已登记工单 ${existing.id.slice(0, 8)} 回执（磁盘原稿已有新改动，未静默覆盖${archivedPreviousPath ? '，旧回执已归档' : ''}，请在墨枢中三方合并审阅）。`
      : `已登记工单 ${existing.id.slice(0, 8)} 回执${archivedPreviousPath ? '（旧回执已归档）' : ''}，可在本章任务中核对候选稿。`,
  }
}

/**
 * Executes checked rename occurrences losslessly across disk files, recording exact post-rename
 * applied spans for surgical non-clobbering rollback and reporting any per-file write failures.
 */
export function executeRenamePlanOnDisk(
  rootDir: string,
  plan: RenamePlan,
  selectedIds: Set<string>,
): { ok: boolean; undo?: RenameUndoRecord; failedFiles?: string[]; message: string } {
  const branch = storyBranch(rootDir)
  if (!branch) return { ok: false, message: '无法确认当前剧情线，已停止改名。' }
  const checked = plan.occurrences.filter((o) => selectedIds.has(o.id))
  if (checked.length === 0) {
    return { ok: true, message: '未勾选任何改名项，文件保持原样未改动。' }
  }

  const plannedWrites: Array<{
    abs: string
    snap: RenameUndoRecord['files'][number]
    count: number
  }> = []

  const byFile = new Map<string, typeof checked>()
  for (const occ of checked) {
    const key = `${occ.fileKind}:${occ.sourcePath}`
    const list = byFile.get(key)
    if (list) list.push(occ)
    else byFile.set(key, [occ])
  }

  for (const list of byFile.values()) {
    const sample = list[0]
    const abs = path.resolve(rootDir, ...sample.sourcePath.split('/'))
    const rel = path.relative(rootDir, abs)
    if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(abs)) continue
    const beforeText = fs.readFileSync(abs, 'utf8')
    const eol: '\n' | '\r\n' = beforeText.includes('\r\n') ? '\r\n' : '\n'
    let afterText = beforeText
    let fileCount = 0
    let beforeHeader: string | undefined
    let afterHeader: string | undefined
    let appliedSpans: RenameUndoRecord['files'][number]['appliedSpans']

    if (sample.fileKind === 'entity') {
      const headerMatch = beforeText.match(
        /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/,
      )
      beforeHeader = headerMatch?.[0] ?? ''
      afterHeader = updateFrontmatterScalar(beforeHeader, 'name', plan.newName, eol)
      afterText = afterHeader + beforeText.slice(beforeHeader.length)
      if (afterText !== beforeText) fileCount = 1
    } else {
      const ch = chapterFromText(beforeText, path.basename(abs, '.md'), eol, toPosixRelativePath(rootDir, abs))
      const res = applyRenameToParagraphsWithSpans(ch.paragraphs, list)
      if (res.appliedCount > 0) {
        afterText = withParagraphs(ch, res.paragraphs)
        fileCount = res.appliedCount
        appliedSpans = res.appliedSpans
      }
    }

    if (afterText !== beforeText) {
      plannedWrites.push({
        abs,
        count: fileCount,
        snap: {
          sourcePath: sample.sourcePath,
          fileKind: sample.fileKind,
          beforeText,
          afterText,
          beforeHeader,
          afterHeader,
          appliedSpans,
        },
      })
    }
  }

  const succeededSnapshots: RenameUndoRecord['files'] = []
  const failedFiles: string[] = []
  let appliedCount = 0

  for (const item of plannedWrites) {
    try {
      if (storyBranch(rootDir) !== branch || fs.readFileSync(item.abs, 'utf8') !== item.snap.beforeText) {
        failedFiles.push(item.snap.sourcePath)
        continue
      }
      atomicWrite(item.abs, item.snap.afterText)
      succeededSnapshots.push(item.snap)
      appliedCount += item.count
    } catch {
      failedFiles.push(item.snap.sourcePath)
    }
  }

  const undo: RenameUndoRecord | undefined =
    succeededSnapshots.length > 0
      ? {
          branch,
          oldName: plan.oldName,
          newName: plan.newName,
          appliedCount,
          files: succeededSnapshots,
          createdAt: Date.now(),
        }
      : undefined

  if (failedFiles.length > 0) {
    return {
      ok: false,
      undo,
      failedFiles,
      message: `部分文件改名写入失败（失败：${failedFiles.join('、')}；已写入 ${succeededSnapshots.length} 个文件，已保留撤销记录）。`,
    }
  }

  return {
    ok: true,
    undo,
    message: `已完成全书改名：「${plan.oldName}」→「${plan.newName}」（共更新 ${succeededSnapshots.length} 个文件、${appliedCount} 处，可一键撤销）`,
  }
}

/**
 * Surgically rolls back ONLY the renamed occurrences across disk files:
 * - Pre-validates EVERY file first; if any file has a conflict with post-rename edits, aborts BEFORE writing any file.
 * - Preserves post-rename additions/edits in all files when they do not overlap the renamed occurrences.
 * - Retains remaining undo snapshots if any file write fails.
 */
export function rollbackRenameOnDisk(
  rootDir: string,
  undo: RenameUndoRecord,
): {
  ok: boolean
  restoredFiles: number
  conflicts?: RenameUndoConflict[]
  failedFiles?: string[]
  remainingUndo?: RenameUndoRecord
  message: string
} {
  if (!undo.branch || storyBranch(rootDir) !== undo.branch) {
    return { ok: false, restoredFiles: 0, message: '剧情线与改名记录不一致，已停止撤销。' }
  }
  const conflicts: RenameUndoConflict[] = []
  const planned: Array<{ abs: string; currentText: string; snap: RenameUndoRecord['files'][number]; nextText: string }> = []

  // Phase 1: All-or-nothing pre-flight safety check
  for (const snap of undo.files) {
    const abs = path.resolve(rootDir, ...snap.sourcePath.split('/'))
    const rel = path.relative(rootDir, abs)
    if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(abs)) {
      conflicts.push({
        sourcePath: snap.sourcePath,
        fileKind: snap.fileKind,
        reason: `目标文件 ${snap.sourcePath} 已不存在或已移出工作区，无法安全撤销。`,
      })
      continue
    }
    let currentText: string
    try {
      currentText = fs.readFileSync(abs, 'utf8')
    } catch {
      conflicts.push({
        sourcePath: snap.sourcePath,
        fileKind: snap.fileKind,
        reason: `无法读取 ${snap.sourcePath}，已暂停撤销。`,
      })
      continue
    }
    const res = planSafeRenameRollbackForFile(snap, currentText, undo.oldName, undo.newName)
    if (!res.ok) {
      conflicts.push(res.conflict)
    } else {
      planned.push({ abs, currentText, snap, nextText: res.nextText })
    }
  }

  if (conflicts.length > 0) {
    return {
      ok: false,
      restoredFiles: 0,
      conflicts,
      remainingUndo: undo,
      message: `撤销前检测到 ${conflicts.length} 处冲突，已停止写入以防覆盖后续改动：${conflicts[0].reason}`,
    }
  }

  // Phase 2: Write each file & track any failure while keeping recovery record intact
  let restoredFiles = 0
  const failedFiles: string[] = []
  const remainingSnapshots: RenameUndoRecord['files'] = []

  for (const item of planned) {
    try {
      if (storyBranch(rootDir) !== undo.branch || fs.readFileSync(item.abs, 'utf8') !== item.currentText) {
        failedFiles.push(item.snap.sourcePath)
        remainingSnapshots.push(item.snap)
        continue
      }
      atomicWrite(item.abs, item.nextText)
      restoredFiles++
    } catch {
      failedFiles.push(item.snap.sourcePath)
      remainingSnapshots.push(item.snap)
    }
  }

  if (failedFiles.length > 0) {
    return {
      ok: false,
      restoredFiles,
      failedFiles,
      remainingUndo: { ...undo, files: remainingSnapshots },
      message: `部分文件撤销写入失败（失败：${failedFiles.join('、')}；已还原 ${restoredFiles} 个文件，已保留未完成文件的撤销记录）。`,
    }
  }

  return {
    ok: true,
    restoredFiles,
    message: `已撤销全书改名：「${undo.newName}」→「${undo.oldName}」（共还原 ${restoredFiles} 个文件，后续新增内容已保留）`,
  }
}
