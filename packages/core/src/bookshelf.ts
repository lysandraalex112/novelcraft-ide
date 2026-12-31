import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { readActiveBookPointer } from './agentBridge'
import { gitProcessEnv, isGitRepo, storyBranch } from './git'
import { computeWordStats } from './lint'
import {
  BOOK_ACCENTS,
  defaultBookAccent,
  nextBookAccent,
  type BookAccent,
  type BookKind,
  type BookMetadata,
  type BookRegistryRecord,
  type ChapterCatalogItem,
} from './types'
import { loadWorkspaceChapters } from './workspace'
import { parseYamlMap } from './yaml'

export const BOOK_MARKER_DIRS = ['chapters', 'entities', 'world', 'sources', 'plots', 'results'] as const
const CORE_BOOK_DIRS = ['chapters', 'entities', 'sources', 'plots'] as const
const SCAN_SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'out', '.novel', '.vscode'])
const BOOK_MARKER_SET = new Set<string>(BOOK_MARKER_DIRS)

export function canonicalBookKey(rootDir: string): string {
  const resolved = path.resolve(rootDir)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function safeRealpath(target: string): string {
  try {
    return fs.realpathSync(target)
  } catch {
    return path.resolve(target)
  }
}

function isDir(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

function isFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

function isPathInside(rootDir: string, candidate: string): boolean {
  const rel = path.relative(rootDir, candidate)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

/**
 * Checks whether a directory represents a NovelCraft book/research root.
 * A lone `world/` or `results/` is too common in unrelated workspaces to be a book.
 */
export function isBookRootDir(dirPath: string): boolean {
  if (!dirPath || !isDir(dirPath)) return false
  if (isFile(path.join(dirPath, 'book.yaml'))) return true
  if (isFile(path.join(dirPath, 'book', 'style_guide.md'))) return true
  return CORE_BOOK_DIRS.some((name) => isDir(path.join(dirPath, name)))
}

/**
 * Resolves the canonical book root containing `targetFilePath`.
 * When `allowedWorkspaceRoots` is provided and non-empty, rejects files outside those roots.
 */
export function findBookRootFromFile(
  targetFilePath: string,
  allowedWorkspaceRoots?: string[],
): string | undefined {
  if (!targetFilePath.trim()) return undefined
  const normalizedTarget = safeRealpath(targetFilePath)
  let matchedWorkspace: string | undefined

  if (allowedWorkspaceRoots && allowedWorkspaceRoots.length > 0) {
    for (const ws of allowedWorkspaceRoots) {
      if (!ws || !fs.existsSync(ws)) continue
      const realWs = safeRealpath(ws)
      if (isPathInside(realWs, normalizedTarget)) {
        matchedWorkspace = realWs
        break
      }
    }
    if (!matchedWorkspace) return undefined
  }

  const parsed = path.parse(normalizedTarget)
  const relFromRoot = normalizedTarget.slice(parsed.root.length)
  const segments = relFromRoot.split(path.sep).filter(Boolean)
  // Exclude the leaf filename itself when searching for marker directories
  const dirSegments = isFile(normalizedTarget) ? segments.slice(0, -1) : segments

  let bestDepth = -1
  for (let i = 0; i < dirSegments.length; i++) {
    if (BOOK_MARKER_SET.has(dirSegments[i].toLowerCase())) {
      bestDepth = i
    }
  }

  if (bestDepth >= 0) {
    const candidate = path.join(parsed.root, ...dirSegments.slice(0, bestDepth))
    if (!matchedWorkspace || isPathInside(matchedWorkspace, candidate)) {
      return candidate
    }
    return matchedWorkspace
  }

  if (matchedWorkspace && isBookRootDir(matchedWorkspace)) {
    return matchedWorkspace
  }

  let cur = isFile(normalizedTarget) ? path.dirname(normalizedTarget) : normalizedTarget
  while (true) {
    if (matchedWorkspace && !isPathInside(matchedWorkspace, cur)) break
    if (isBookRootDir(cur)) return cur
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }

  return matchedWorkspace
}

/**
 * Discovers NovelCraft books at `rootDir` or nested within up to `maxDepth` directory levels.
 * Stops recursing inside any directory already recognized as a book root.
 */
export function discoverBooksInDirectory(rootDir: string, maxDepth = 2): string[] {
  if (!rootDir || !isDir(rootDir)) return []
  const resolvedRoot = path.resolve(rootDir)
  if (isBookRootDir(resolvedRoot)) {
    return [resolvedRoot]
  }

  const found: string[] = []
  const seenKeys = new Set<string>()

  const visit = (dir: string, depth: number) => {
    if (depth > maxDepth) return
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (SCAN_SKIP_DIRS.has(entry.name)) continue
      const sub = path.join(dir, entry.name)
      if (isBookRootDir(sub)) {
        const key = canonicalBookKey(sub)
        if (!seenKeys.has(key)) {
          seenKeys.add(key)
          found.push(path.resolve(sub))
        }
        continue
      }
      if (depth < maxDepth) {
        visit(sub, depth + 1)
      }
    }
  }

  visit(resolvedRoot, 1)
  found.sort((a, b) => path.basename(a).localeCompare(path.basename(b), 'zh-CN', { numeric: true }))
  return found
}

function readTitleFromStyleGuide(rootDir: string): string | undefined {
  const file = path.join(rootDir, 'book', 'style_guide.md')
  if (!isFile(file)) return undefined
  try {
    const content = fs.readFileSync(file, 'utf8')
    const match = content.match(/^\uFEFF?\s*#\s+(.+?)\s*$/m)
    const heading = match?.[1]?.trim()
    return heading || undefined
  } catch {
    return undefined
  }
}

function detectExampleChapter(rootDir: string): boolean {
  const chaptersDir = path.join(rootDir, 'chapters')
  if (!isDir(chaptersDir)) return false
  const queue: string[] = [chaptersDir]
  while (queue.length > 0) {
    const cur = queue.shift()!
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true })
    } catch {
      continue
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
    for (const entry of entries) {
      const full = path.join(cur, entry.name)
      if (entry.isDirectory()) {
        queue.push(full)
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        try {
          const head = fs.readFileSync(full, 'utf8').slice(0, 800)
          return /^novelcraftExample:\s*true\r?$/m.test(head)
        } catch {
          return false
        }
      }
    }
  }
  return false
}

function detectSharedParentGit(rootDir: string, hasOwnGit: boolean): boolean {
  if (hasOwnGit || !isDir(rootDir)) return false
  try {
    const out = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: rootDir,
      env: gitProcessEnv(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    return out.trim() === 'true'
  } catch {
    return false
  }
}

export function extractMonogram(title: string): string {
  const trimmed = title.trim()
  const match = trimmed.match(/[\p{Script=Han}A-Za-z0-9]/u)
  if (!match) return '书'
  return match[0].toUpperCase()
}

export function inspectBookMetadata(
  rootDir: string,
  options?: { catalog?: ChapterCatalogItem[]; includeDiskStats?: boolean },
): BookMetadata {
  const resolved = path.resolve(rootDir)
  let yamlTitle: string | undefined
  let yamlSubtitle: string | undefined
  let yamlKind: BookKind | undefined
  let yamlExample: boolean | undefined

  const bookYamlPath = path.join(resolved, 'book.yaml')
  if (isFile(bookYamlPath)) {
    try {
      const parsed = parseYamlMap(fs.readFileSync(bookYamlPath, 'utf8'))
      if (typeof parsed.title === 'string' && parsed.title.trim()) {
        yamlTitle = parsed.title.trim()
      }
      if (typeof parsed.subtitle === 'string' && parsed.subtitle.trim()) {
        yamlSubtitle = parsed.subtitle.trim()
      }
      if (parsed.kind === 'academic' || parsed.kind === 'novel') {
        yamlKind = parsed.kind
      }
      if (typeof parsed.example === 'boolean') {
        yamlExample = parsed.example
      }
    } catch {
      // Ignore malformed optional book.yaml
    }
  }

  const title = yamlTitle ?? readTitleFromStyleGuide(resolved) ?? (path.basename(resolved) || resolved)
  const inferredKind: BookKind =
    isDir(path.join(resolved, 'sources')) || isDir(path.join(resolved, 'results'))
      ? 'academic'
      : 'novel'
  const kind = yamlKind ?? inferredKind
  const isExample = yamlExample ?? detectExampleChapter(resolved)
  const hasOwnGit = isGitRepo(resolved)
  const sharedParentGit = detectSharedParentGit(resolved, hasOwnGit)
  const branch = storyBranch(resolved) ?? '剧情线暂不可用'

  let chapterCount = 0
  let wordCount = 0
  if (options?.catalog) {
    chapterCount = options.catalog.length
    for (const ch of options.catalog) wordCount += ch.wordCount
  } else if (options?.includeDiskStats) {
    const chapters = loadWorkspaceChapters(resolved)
    chapterCount = chapters.length
    for (const ch of chapters) wordCount += computeWordStats(ch.paragraphs).hanChars
  }

  return {
    bookKey: canonicalBookKey(resolved),
    rootPath: resolved,
    title,
    subtitle: yamlSubtitle,
    kind,
    monogram: extractMonogram(title),
    isExample,
    hasOwnGit,
    sharedParentGit,
    branch,
    chapterCount,
    wordCount,
  }
}

function isBookKind(val: unknown): val is BookKind {
  return val === 'novel' || val === 'academic'
}

function isBookAccent(val: unknown): val is BookAccent {
  return typeof val === 'string' && (BOOK_ACCENTS as readonly string[]).includes(val)
}

function sortRegistry(records: BookRegistryRecord[]): BookRegistryRecord[] {
  return [...records].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return b.lastOpenedAt - a.lastOpenedAt
  })
}

export function normalizeBookRegistry(raw: unknown): BookRegistryRecord[] {
  if (!Array.isArray(raw)) return []
  const byKey = new Map<string, BookRegistryRecord>()
  for (const item of raw) {
    if (
      typeof item !== 'object' ||
      item === null ||
      Array.isArray(item)
    ) {
      continue
    }
    const r = item as Record<string, unknown>
    if (typeof r.rootPath !== 'string' || !r.rootPath.trim()) continue
    const rootPath = path.resolve(r.rootPath)
    const bookKey = canonicalBookKey(rootPath)
    const title =
      typeof r.title === 'string' && r.title.trim()
        ? r.title.trim()
        : path.basename(rootPath) || rootPath
    const kind: BookKind = isBookKind(r.kind) ? r.kind : 'novel'
    const lastOpenedAt =
      typeof r.lastOpenedAt === 'number' && Number.isFinite(r.lastOpenedAt)
        ? r.lastOpenedAt
        : 0
    const next: BookRegistryRecord = {
      bookKey,
      rootPath,
      title,
      subtitle: typeof r.subtitle === 'string' && r.subtitle.trim() ? r.subtitle.trim() : undefined,
      kind,
      accent: isBookAccent(r.accent) ? r.accent : undefined,
      pinned: r.pinned === true,
      isExample: r.isExample === true ? true : undefined,
      lastOpenedAt,
      lastChapterPath: typeof r.lastChapterPath === 'string' ? r.lastChapterPath : undefined,
      lastChapterTitle: typeof r.lastChapterTitle === 'string' ? r.lastChapterTitle : undefined,
      cachedWordCount:
        typeof r.cachedWordCount === 'number' && Number.isFinite(r.cachedWordCount)
          ? r.cachedWordCount
          : undefined,
      cachedChapterCount:
        typeof r.cachedChapterCount === 'number' && Number.isFinite(r.cachedChapterCount)
          ? r.cachedChapterCount
          : undefined,
      cachedBranch: typeof r.cachedBranch === 'string' ? r.cachedBranch : undefined,
    }
    const prev = byKey.get(bookKey)
    if (!prev || next.lastOpenedAt >= prev.lastOpenedAt) {
      byKey.set(bookKey, prev ? { ...prev, ...next, pinned: prev.pinned || next.pinned } : next)
    } else if (next.pinned && !prev.pinned) {
      byKey.set(bookKey, { ...prev, pinned: true })
    }
  }
  return sortRegistry([...byKey.values()])
}

export function upsertBookRegistryRecord(
  records: BookRegistryRecord[],
  patch: Omit<BookRegistryRecord, 'bookKey' | 'pinned' | 'lastOpenedAt'> & {
    pinned?: boolean
    lastOpenedAt?: number
  },
  maxUnpinned = 30,
): BookRegistryRecord[] {
  const rootPath = path.resolve(patch.rootPath)
  const bookKey = canonicalBookKey(rootPath)
  const existing = records.find((r) => r.bookKey === bookKey)
  const merged: BookRegistryRecord = {
    bookKey,
    rootPath,
    title: patch.title.trim() || existing?.title || path.basename(rootPath) || rootPath,
    subtitle: patch.subtitle !== undefined ? patch.subtitle : existing?.subtitle,
    kind: patch.kind ?? existing?.kind ?? 'novel',
    accent: patch.accent !== undefined ? patch.accent : existing?.accent,
    pinned: patch.pinned !== undefined ? patch.pinned : (existing?.pinned ?? false),
    isExample: patch.isExample !== undefined ? patch.isExample : existing?.isExample,
    lastOpenedAt: patch.lastOpenedAt ?? existing?.lastOpenedAt ?? Date.now(),
    lastChapterPath: patch.lastChapterPath !== undefined ? patch.lastChapterPath : existing?.lastChapterPath,
    lastChapterTitle: patch.lastChapterTitle !== undefined ? patch.lastChapterTitle : existing?.lastChapterTitle,
    cachedWordCount: patch.cachedWordCount !== undefined ? patch.cachedWordCount : existing?.cachedWordCount,
    cachedChapterCount:
      patch.cachedChapterCount !== undefined ? patch.cachedChapterCount : existing?.cachedChapterCount,
    cachedBranch: patch.cachedBranch !== undefined ? patch.cachedBranch : existing?.cachedBranch,
  }
  const rest = records.filter((r) => r.bookKey !== bookKey)
  const sorted = sortRegistry([merged, ...rest])
  const pinned = sorted.filter((r) => r.pinned)
  const unpinned = sorted.filter((r) => !r.pinned).slice(0, Math.max(0, maxUnpinned))
  return sortRegistry([...pinned, ...unpinned])
}

export function togglePinBookRegistryRecord(
  records: BookRegistryRecord[],
  bookKeyOrPath: string,
): BookRegistryRecord[] {
  const key = canonicalBookKey(bookKeyOrPath)
  return sortRegistry(
    records.map((r) => (r.bookKey === key ? { ...r, pinned: !r.pinned } : r)),
  )
}

export function removeBookRegistryRecord(
  records: BookRegistryRecord[],
  bookKeyOrPath: string,
): BookRegistryRecord[] {
  const key = canonicalBookKey(bookKeyOrPath)
  return sortRegistry(records.filter((r) => r.bookKey !== key))
}

export function relocateBookRegistryRecord(
  records: BookRegistryRecord[],
  oldBookKeyOrPath: string,
  newRootPath: string,
  refreshedMeta?: Partial<BookMetadata>,
): BookRegistryRecord[] {
  const oldKey = canonicalBookKey(oldBookKeyOrPath)
  const resolvedNew = path.resolve(newRootPath)
  const newKey = canonicalBookKey(resolvedNew)
  const oldRec = records.find((r) => r.bookKey === oldKey)
  const newRec = records.find((r) => r.bookKey === newKey)
  if (!oldRec) {
    return refreshedMeta
      ? upsertBookRegistryRecord(records, {
          rootPath: resolvedNew,
          title: refreshedMeta.title ?? path.basename(resolvedNew),
          subtitle: refreshedMeta.subtitle,
          kind: refreshedMeta.kind ?? 'novel',
          isExample: refreshedMeta.isExample,
          cachedWordCount: refreshedMeta.wordCount,
          cachedChapterCount: refreshedMeta.chapterCount,
          cachedBranch: refreshedMeta.branch,
          lastOpenedAt: Date.now(),
        })
      : records
  }
  const combined: BookRegistryRecord = {
    bookKey: newKey,
    rootPath: resolvedNew,
    title: refreshedMeta?.title ?? newRec?.title ?? oldRec.title,
    subtitle: refreshedMeta?.subtitle ?? newRec?.subtitle ?? oldRec.subtitle,
    kind: refreshedMeta?.kind ?? newRec?.kind ?? oldRec.kind,
    accent: newRec?.accent ?? oldRec.accent,
    pinned: oldRec.pinned || (newRec?.pinned ?? false),
    isExample: refreshedMeta?.isExample ?? newRec?.isExample ?? oldRec.isExample,
    lastOpenedAt: Math.max(oldRec.lastOpenedAt, newRec?.lastOpenedAt ?? 0),
    lastChapterPath: newRec?.lastChapterPath ?? oldRec.lastChapterPath,
    lastChapterTitle: newRec?.lastChapterTitle ?? oldRec.lastChapterTitle,
    cachedWordCount: refreshedMeta?.wordCount ?? newRec?.cachedWordCount ?? oldRec.cachedWordCount,
    cachedChapterCount:
      refreshedMeta?.chapterCount ?? newRec?.cachedChapterCount ?? oldRec.cachedChapterCount,
    cachedBranch: refreshedMeta?.branch ?? newRec?.cachedBranch ?? oldRec.cachedBranch,
  }
  const remaining = records.filter((r) => r.bookKey !== oldKey && r.bookKey !== newKey)
  return sortRegistry([combined, ...remaining])
}

export function updateBookLastChapter(
  records: BookRegistryRecord[],
  rootPath: string,
  chapterPath: string,
  chapterTitle?: string,
  now = Date.now(),
): BookRegistryRecord[] {
  const key = canonicalBookKey(rootPath)
  const existing = records.find((r) => r.bookKey === key)
  if (!existing) return records
  const normalizedPath = chapterPath.replace(/\\/g, '/')
  return sortRegistry(
    records.map((r) =>
      r.bookKey === key
        ? {
            ...r,
            lastChapterPath: normalizedPath,
            lastChapterTitle: chapterTitle ?? r.lastChapterTitle,
            lastOpenedAt: now,
          }
        : r,
    ),
  )
}

export function cycleBookAccentRegistryRecord(
  records: BookRegistryRecord[],
  bookKeyOrPath: string,
  fallbackKind: BookKind = 'novel',
): BookRegistryRecord[] {
  const key = canonicalBookKey(bookKeyOrPath)
  return sortRegistry(
    records.map((r) => {
      if (r.bookKey !== key) return r
      const current = r.accent ?? defaultBookAccent(r.bookKey, r.kind ?? fallbackKind)
      return { ...r, accent: nextBookAccent(current) }
    }),
  )
}

export function pruneMissingBookRegistryRecords(
  records: BookRegistryRecord[],
  existsCheck: (rootPath: string) => boolean = (p) => fs.existsSync(p),
): { records: BookRegistryRecord[]; removedCount: number } {
  const kept = records.filter((r) => existsCheck(r.rootPath))
  return { records: sortRegistry(kept), removedCount: records.length - kept.length }
}

/**
 * Resolves the target book root for MCP tools when `workspaceRoot` may point either
 * directly to a book root or to a parent bookshelf directory containing multiple books.
 */
export function resolveMcpBookRoot(
  workspaceRoot: string,
  options?: { chapterPath?: string; taskId?: string; allowNonBook?: boolean },
): string {
  const resolved = path.resolve(workspaceRoot)
  if (options?.allowNonBook) return resolved

  const rawChapter = options?.chapterPath?.trim()
  if (rawChapter && path.isAbsolute(rawChapter)) {
    const fromAbs = findBookRootFromFile(rawChapter, [resolved])
    if (fromAbs) return fromAbs
  }

  if (isBookRootDir(resolved)) return resolved

  const subBooks = discoverBooksInDirectory(resolved, 2)
  if (subBooks.length === 0) return resolved

  const taskId = options?.taskId?.trim()
  if (taskId) {
    const taskHits = subBooks.filter((sub) =>
      isFile(path.join(sub, '.novel', 'tasks', 'records', taskId, 'meta.json')),
    )
    if (taskHits.length === 1) return taskHits[0]
  }

  if (rawChapter && !path.isAbsolute(rawChapter)) {
    const posixCh = rawChapter.replace(/\\/g, '/').replace(/^\.\//, '')
    const chHits = subBooks.filter((sub) => {
      const candidate = path.resolve(sub, ...posixCh.split('/'))
      if (isPathInside(sub, candidate) && isFile(candidate)) return true
      const subRel = path.relative(resolved, sub).split(path.sep).join('/')
      return Boolean(subRel) && (process.platform === 'win32'
        ? posixCh.toLowerCase().startsWith(subRel.toLowerCase() + '/')
        : posixCh.startsWith(subRel + '/'))
    })
    if (chHits.length === 1) return chHits[0]
  }

  const pointer = readActiveBookPointer(resolved)
  if (pointer && isPathInside(resolved, pointer.activeBookRoot) && isBookRootDir(pointer.activeBookRoot)) {
    return path.resolve(pointer.activeBookRoot)
  }

  if (subBooks.length === 1) return subBooks[0]

  const names = subBooks.map((b) => path.basename(b)).join('、')
  throw new Error(
    `当前工作区包含多部书稿（${names}），请先在墨枢切换目标书稿，或在 workspaceRoot 指定具体书稿目录。`,
  )
}
