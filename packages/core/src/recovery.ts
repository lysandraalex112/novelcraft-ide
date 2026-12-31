import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { documentCacheKey, toPosixRelativePath, type DocumentScope } from './git'
import { isRecord, type RecoveryDraft } from './types'

function safeRecoveryName(chapterId: string): string {
  return chapterId.replace(/[^A-Za-z0-9._-\u4e00-\u9fa5]/g, '_') || 'chapter'
}

export type RecoveryScope = DocumentScope

export function recoveryDraftPath(rootDir: string, chapterId: string, scope?: RecoveryScope): string {
  if (scope) {
    const key = documentCacheKey(scope)
    return path.join(rootDir, '.novel', 'cache', 'recovery', key + '.json')
  }
  return path.join(rootDir, '.novel', 'cache', 'recovery', `${safeRecoveryName(chapterId)}.json`)
}

export function isRecoveryDraft(value: unknown): value is RecoveryDraft {
  if (!isRecord(value)) return false
  return (
    typeof value.chapterId === 'string' &&
    typeof value.savedAt === 'string' &&
    typeof value.baseText === 'string' &&
    typeof value.draftText === 'string' &&
    Array.isArray(value.paragraphs) &&
    value.paragraphs.every((p) => typeof p === 'string') &&
    typeof value.title === 'string' &&
    typeof value.beat === 'string' &&
    (value.eol === '\n' || value.eol === '\r\n')
  )
}

/**
 * Atomically writes an unsaved recovery snapshot to `.novel/cache/recovery/<id>.json`
 * so an abrupt process crash never corrupts an earlier recovery draft.
 */
export function writeRecoveryDraft(rootDir: string, draft: RecoveryDraft, scope?: RecoveryScope): string {
  const target = recoveryDraftPath(rootDir, draft.chapterId, scope)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const payload = JSON.stringify(draft, null, 2)
  const tmp = target + '.' + randomUUID() + '.tmp'
  // Never truncate the last good draft if the atomic replacement fails.
  fs.writeFileSync(tmp, payload, { flag: 'wx' })
  fs.renameSync(tmp, target)
  return toPosixRelativePath(rootDir, target)
}

export function readRecoveryDraft(rootDir: string, chapterId: string, scope?: RecoveryScope): RecoveryDraft | null {
  const target = recoveryDraftPath(rootDir, chapterId, scope)
  if (!fs.existsSync(target)) return null
  try {
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8')) as unknown
    if (!isRecoveryDraft(parsed) || parsed.chapterId !== chapterId) return null
    if (scope && parsed.sourcePath !== scope.sourcePath) return null
    return parsed
  } catch {
    return null
  }
}

// Only the mainline legacy format has an unambiguous migration path.
// Keep the original until the editor saves or the author explicitly discards it.
export function migrateLegacyDraft(root: string, chapterId: string, scope: RecoveryScope) {
  if (scope.branch !== 'main') return null
  const previous = readRecoveryDraft(root, chapterId)
  if (!previous || previous.sourcePath !== scope.sourcePath) return null
  const target = recoveryDraftPath(root, chapterId, scope)
  try {
    fs.copyFileSync(recoveryDraftPath(root, chapterId), target, fs.constants.COPYFILE_EXCL)
  } catch {
    if (fs.existsSync(target)) return null
    return previous
  }
  return readRecoveryDraft(root, chapterId, scope)
}

export function clearRecoveryDraft(rootDir: string, chapterId: string, scope?: RecoveryScope): void {
  const target = recoveryDraftPath(rootDir, chapterId, scope)
  try {
    if (fs.existsSync(target)) fs.unlinkSync(target)
  } catch {}
}

export function hasRecoveryDifference(draft: RecoveryDraft, diskText: string): boolean {
  return draft.draftText !== diskText
}
