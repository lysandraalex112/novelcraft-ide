import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { isRecord, type ActiveBookPointer, type ActiveWritingContext, type AgentActivityState } from './types'

const ACTIVE_CONTEXT_REL = ['.novel', 'cache', 'active-context.json']
const AGENT_ACTIVITY_REL = ['.novel', 'cache', 'agent-activity.json']
const ACTIVE_BOOK_REL = ['.novel', 'cache', 'active-book.json']
const ACTIVITY_TTL_MS = 90_000

function atomicWriteJson(filePath: string, data: unknown) {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `${path.basename(filePath)}.${randomUUID()}.tmp`)
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', flag: 'wx' })
  fs.renameSync(tmp, filePath)
}

export function activeWritingContextPath(rootDir: string): string {
  return path.join(rootDir, ...ACTIVE_CONTEXT_REL)
}

export function agentActivityPath(rootDir: string): string {
  return path.join(rootDir, ...AGENT_ACTIVITY_REL)
}

export function activeBookPointerPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, ...ACTIVE_BOOK_REL)
}

function sameCanonicalDir(a: string, b: string): boolean {
  const pa = path.resolve(a)
  const pb = path.resolve(b)
  if (pa === pb) return true
  if (process.platform !== 'win32' || pa.toLowerCase() !== pb.toLowerCase()) return false
  // VS Code's fsPath lowercases the drive letter. Keep case-sensitive directories distinct.
  if (pa.slice(1) === pb.slice(1) && /^[A-Za-z]:/.test(pa)) return true
  try {
    const left = fs.statSync(pa, { bigint: true })
    const right = fs.statSync(pb, { bigint: true })
    return left.ino !== 0n && left.ino === right.ino && left.dev === right.dev
  } catch {
    return false
  }
}

function isSubPath(parentDir: string, childDir: string): boolean {
  const rel = path.relative(path.resolve(parentDir), path.resolve(childDir))
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/**
 * Only writes `<workspaceRoot>/.novel/cache/active-book.json` when the focused book
 * lives inside a subdirectory of `workspaceRoot` (keeps single-book workspaces spotless).
 */
export function writeActiveBookPointer(
  workspaceRoot: string,
  activeBookRoot: string,
  updatedAt = Date.now(),
): ActiveBookPointer | null {
  const ws = path.resolve(workspaceRoot)
  const book = path.resolve(activeBookRoot)
  if (sameCanonicalDir(ws, book) || !isSubPath(ws, book)) {
    return null
  }
  const payload: ActiveBookPointer = { activeBookRoot: book, updatedAt }
  try {
    atomicWriteJson(activeBookPointerPath(ws), payload)
  } catch {
    return null
  }
  return payload
}

export function readActiveBookPointer(workspaceRoot: string): ActiveBookPointer | null {
  const file = activeBookPointerPath(workspaceRoot)
  if (!fs.existsSync(file)) return null
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    if (
      !isRecord(raw) ||
      typeof raw.activeBookRoot !== 'string' ||
      !raw.activeBookRoot.trim() ||
      typeof raw.updatedAt !== 'number'
    ) {
      return null
    }
    return {
      activeBookRoot: path.resolve(raw.activeBookRoot),
      updatedAt: raw.updatedAt,
    }
  } catch {
    return null
  }
}

export function writeActiveWritingContext(
  rootDir: string,
  context: Omit<ActiveWritingContext, 'bookRoot' | 'updatedAt'> & { updatedAt?: number },
): ActiveWritingContext {
  const payload: ActiveWritingContext = {
    ...context,
    bookRoot: path.resolve(rootDir),
    updatedAt: context.updatedAt ?? Date.now(),
  }
  atomicWriteJson(activeWritingContextPath(rootDir), payload)
  return payload
}

export function readActiveWritingContext(rootDir: string): ActiveWritingContext | null {
  const file = activeWritingContextPath(rootDir)
  if (!fs.existsSync(file)) return null
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    if (
      !isRecord(raw) ||
      typeof raw.bookRoot !== 'string' ||
      !path.isAbsolute(raw.bookRoot) || !sameCanonicalDir(raw.bookRoot, rootDir) ||
      typeof raw.branch !== 'string' ||
      typeof raw.chapterPath !== 'string' ||
      typeof raw.chapterId !== 'string' ||
      typeof raw.chapterTitle !== 'string' ||
      typeof raw.line !== 'number' ||
      typeof raw.fromOffset !== 'number' ||
      typeof raw.toOffset !== 'number' ||
      ![raw.line, raw.fromOffset, raw.toOffset].every(n => Number.isSafeInteger(n) && n >= 0) ||
      raw.fromOffset > raw.toOffset ||
      typeof raw.selectionText !== 'string' || raw.selectionText.length !== raw.toOffset - raw.fromOffset ||
      typeof raw.updatedAt !== 'number'
    ) {
      return null
    }
    return {
      bookRoot: raw.bookRoot,
      branch: raw.branch,
      chapterPath: raw.chapterPath,
      chapterId: raw.chapterId,
      chapterTitle: raw.chapterTitle,
      line: raw.line,
      fromOffset: raw.fromOffset,
      toOffset: raw.toOffset,
      selectionText: raw.selectionText,
      taskId: typeof raw.taskId === 'string' ? raw.taskId : undefined,
      taskPath: typeof raw.taskPath === 'string' ? raw.taskPath : undefined,
      command: typeof raw.command === 'string' ? raw.command : undefined,
      updatedAt: raw.updatedAt,
    }
  } catch {
    return null
  }
}

export function writeAgentActivity(
  rootDir: string,
  activity: Omit<AgentActivityState, 'updatedAt'> & { updatedAt?: number },
): AgentActivityState {
  const payload: AgentActivityState = {
    ...activity,
    updatedAt: activity.updatedAt ?? Date.now(),
  }
  try {
    atomicWriteJson(agentActivityPath(rootDir), payload)
  } catch {
    // Heartbeat is best-effort and must never fail a tool call or hook
  }
  return payload
}

export function readAgentActivity(rootDir: string, now = Date.now()): AgentActivityState {
  const file = agentActivityPath(rootDir)
  if (!fs.existsSync(file)) return { status: 'idle', updatedAt: 0 }
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    if (
      !isRecord(raw) ||
      (raw.status !== 'idle' && raw.status !== 'thinking' && raw.status !== 'editing') ||
      typeof raw.updatedAt !== 'number'
    ) {
      return { status: 'idle', updatedAt: 0 }
    }
    if (raw.status !== 'idle' && now - raw.updatedAt > ACTIVITY_TTL_MS) {
      return { status: 'idle', updatedAt: raw.updatedAt }
    }
    return {
      status: raw.status,
      tool: typeof raw.tool === 'string' ? raw.tool : undefined,
      chapterPath: typeof raw.chapterPath === 'string' ? raw.chapterPath : undefined,
      taskId: typeof raw.taskId === 'string' ? raw.taskId : undefined,
      message: typeof raw.message === 'string' ? raw.message : undefined,
      updatedAt: raw.updatedAt,
    }
  } catch {
    return { status: 'idle', updatedAt: 0 }
  }
}
