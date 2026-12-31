import fs from 'node:fs'
import path from 'node:path'
import { BookIndex, normalizeBookPath } from './bookIndex'
import { chapterFromText, entryFromText, foreshadowingFromText } from './codec'
import { toPosixRelativePath } from './git'
import type { Chapter, ChapterCatalogItem, Entry, EntryReferenceReport } from './types'
import { hydrateDataBindings, listWorkspaceChapterFiles, loadWorkspaceEntries } from './workspace'

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'out', '.novel'])

type FileStamp = { mtimeMs: number; size: number }

function walkExtFiles(dir: string, exts: string[]): string[] {
  if (!fs.existsSync(dir)) return []
  const out: string[] = []
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(item.name)) continue
    const full = path.join(dir, item.name)
    if (item.isDirectory()) {
      out.push(...walkExtFiles(full, exts))
    } else if (item.isFile() && exts.some((ext) => item.name.toLowerCase().endsWith(ext))) {
      out.push(full)
    }
  }
  out.sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
  return out
}

function readStamp(filePath: string): FileStamp | null {
  try {
    const stat = fs.statSync(filePath)
    return { mtimeMs: stat.mtimeMs, size: stat.size }
  } catch {
    return null
  }
}

function sameStamp(a: FileStamp | undefined, b: FileStamp | null): boolean {
  return Boolean(a && b && a.mtimeMs === b.mtimeMs && a.size === b.size)
}

/**
 * Per-book incremental workspace index (pure Node.js):
 * - Isolates each book root (`rootDir`) cleanly so multiple books in one workspace never leak entries/chapters.
 * - Tracks file mtime/size stamps so unchanged chapters/entities are skipped without disk reads or rescans.
 * - Supports live in-memory buffer overlays from open editors (unsaved edits appear immediately in reference queries).
 */
export class WorkspaceBookIndex {
  public readonly rootDir: string
  public readonly book = new BookIndex()
  private initialized = false
  private chapterStamps = new Map<string, FileStamp>()
  private entityEntriesByFile = new Map<string, Entry[]>()
  private entityStamps = new Map<string, FileStamp>()
  private openChapterBuffers = new Map<string, string>()
  private openEntityBuffers = new Map<string, string>()

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir)
  }

  public syncFromDisk(force = false): {
    chaptersLoaded: number
    chaptersRemoved: number
    entriesChanged: boolean
  } {
    let chaptersLoaded = 0
    let chaptersRemoved = 0
    let entriesChanged = false

    const chapterFiles = listWorkspaceChapterFiles(this.rootDir)
    const currentChapters = new Set<string>()
    for (const abs of chapterFiles) {
      const rel = toPosixRelativePath(this.rootDir, abs)
      currentChapters.add(rel)
      if (this.openChapterBuffers.has(rel)) continue
      const stamp = readStamp(abs)
      if (!force && sameStamp(this.chapterStamps.get(rel), stamp)) continue
      try {
        const raw = fs.readFileSync(abs, 'utf8')
        const stem = path.basename(abs, path.extname(abs))
        const ch = chapterFromText(raw, stem, '\n', rel)
        this.book.upsertChapter(rel, ch)
        if (stamp) this.chapterStamps.set(rel, stamp)
        chaptersLoaded++
      } catch {
        // Ignore unreadable transient files
      }
    }

    for (const known of [...this.chapterStamps.keys()]) {
      if (!currentChapters.has(known) && !this.openChapterBuffers.has(known)) {
        this.chapterStamps.delete(known)
        this.book.removeChapter(known)
        chaptersRemoved++
      }
    }

    entriesChanged = this.syncEntitiesFromDisk(force)
    this.initialized = true
    return { chaptersLoaded, chaptersRemoved, entriesChanged }
  }

  public ensureInitialized() {
    if (!this.initialized) {
      this.syncFromDisk(false)
    }
  }

  public syncChapterBuffer(relPath: string, text: string): Chapter {
    const rel = normalizeBookPath(relPath)
    this.openChapterBuffers.set(rel, text)
    const stem = path.posix.basename(rel, path.posix.extname(rel))
    const ch = chapterFromText(text, stem, '\n', rel)
    this.book.upsertChapter(rel, ch)
    return ch
  }

  public releaseChapterBuffer(relPath: string) {
    const rel = normalizeBookPath(relPath)
    if (!this.openChapterBuffers.delete(rel)) return
    this.syncChapterFile(rel)
  }

  public syncChapterFile(relPath: string): boolean {
    const rel = normalizeBookPath(relPath)
    if (this.openChapterBuffers.has(rel)) return false
    const abs = path.join(this.rootDir, ...rel.split('/'))
    if (!fs.existsSync(abs)) {
      this.chapterStamps.delete(rel)
      return this.book.removeChapter(rel)
    }
    const stamp = readStamp(abs)
    const raw = fs.readFileSync(abs, 'utf8')
    const stem = path.posix.basename(rel, path.posix.extname(rel))
    const ch = chapterFromText(raw, stem, '\n', rel)
    this.book.upsertChapter(rel, ch)
    if (stamp) this.chapterStamps.set(rel, stamp)
    return true
  }

  public syncEntityBuffer(relPath: string, text: string): boolean {
    const rel = normalizeBookPath(relPath)
    this.openEntityBuffers.set(rel, text)
    this.updateSingleEntityFile(rel, text)
    return this.rebuildEntriesList()
  }

  public releaseEntityBuffer(relPath: string) {
    const rel = normalizeBookPath(relPath)
    if (!this.openEntityBuffers.delete(rel)) return
    this.syncEntityFile(rel)
  }

  public syncEntityFile(relPath: string): boolean {
    const rel = normalizeBookPath(relPath)
    if (this.openEntityBuffers.has(rel)) return false
    const abs = path.join(this.rootDir, ...rel.split('/'))
    if (!fs.existsSync(abs)) {
      this.entityStamps.delete(rel)
      const deleted = this.entityEntriesByFile.delete(rel)
      return deleted ? this.rebuildEntriesList() : false
    }
    const stamp = readStamp(abs)
    if (rel.startsWith('results/')) {
      return this.syncEntitiesFromDisk(true)
    }
    try {
      const raw = fs.readFileSync(abs, 'utf8')
      this.updateSingleEntityFile(rel, raw)
      if (stamp) this.entityStamps.set(rel, stamp)
      return this.rebuildEntriesList()
    } catch {
      return false
    }
  }

  public removeFile(relPath: string) {
    const rel = normalizeBookPath(relPath)
    if (rel.startsWith('chapters/') || this.chapterStamps.has(rel) || this.openChapterBuffers.has(rel)) {
      this.openChapterBuffers.delete(rel)
      this.chapterStamps.delete(rel)
      this.book.removeChapter(rel)
      return
    }
    if (rel.startsWith('entities/') || rel.startsWith('world/') || rel.startsWith('sources/') || rel === 'plots/foreshadowing.yaml' || rel.startsWith('results/')) {
      this.openEntityBuffers.delete(rel)
      this.entityStamps.delete(rel)
      this.entityEntriesByFile.delete(rel)
      if (rel.startsWith('results/')) {
        this.syncEntitiesFromDisk(true)
      } else {
        this.rebuildEntriesList()
      }
    }
  }

  public getEntries(): Entry[] {
    this.ensureInitialized()
    return this.book.getEntries()
  }

  public getChapterCatalog(): ChapterCatalogItem[] {
    this.ensureInitialized()
    return this.book.listChapterCatalog()
  }

  public findReferences(entryIndex: number): EntryReferenceReport {
    this.ensureInitialized()
    return this.book.findReferences(entryIndex)
  }

  public findReferencesByKey(entryKey: string, fallbackIndex?: number): EntryReferenceReport {
    this.ensureInitialized()
    const idx = this.book.resolveEntryIndex(entryKey, fallbackIndex)
    return this.book.findReferences(idx)
  }

  private updateSingleEntityFile(rel: string, raw: string) {
    if (rel === 'plots/foreshadowing.yaml') {
      this.entityEntriesByFile.set(rel, foreshadowingFromText(raw, rel))
      return
    }
    if (rel.startsWith('entities/') || rel.startsWith('world/') || rel.startsWith('sources/')) {
      const stem = path.posix.basename(rel, '.md')
      const entry = entryFromText(raw, stem, rel)
      this.entityEntriesByFile.set(rel, hydrateDataBindings(this.rootDir, [entry]))
    }
  }

  // Material checks need fresh entries, but read chapter text separately
  // with the author's unsaved buffers. Avoid rebuilding the chapter index twice.
  public syncEntitiesFromDisk(force: boolean): boolean {
    const entityFiles: string[] = []
    const ledgerPath = path.join(this.rootDir, 'plots', 'foreshadowing.yaml')
    if (fs.existsSync(ledgerPath)) entityFiles.push(ledgerPath)
    for (const folder of ['entities', 'world', 'sources']) {
      entityFiles.push(...walkExtFiles(path.join(this.rootDir, folder), ['.md']))
    }
    const resultFiles = walkExtFiles(path.join(this.rootDir, 'results'), ['.json', '.yaml', '.yml', '.csv'])

    let dirty = force || !this.initialized
    const seen = new Set<string>()
    for (const abs of entityFiles) {
      const rel = toPosixRelativePath(this.rootDir, abs)
      seen.add(rel)
      if (this.openEntityBuffers.has(rel)) continue
      const stamp = readStamp(abs)
      if (!force && sameStamp(this.entityStamps.get(rel), stamp)) continue
      try {
        this.updateSingleEntityFile(rel, fs.readFileSync(abs, 'utf8'))
        if (stamp) this.entityStamps.set(rel, stamp)
        dirty = true
      } catch {
        // Ignore transient file read errors
      }
    }

    for (const abs of resultFiles) {
      const rel = toPosixRelativePath(this.rootDir, abs)
      seen.add(rel)
      const stamp = readStamp(abs)
      if (!force && sameStamp(this.entityStamps.get(rel), stamp)) continue
      if (stamp) this.entityStamps.set(rel, stamp)
      dirty = true
    }

    for (const oldRel of [...this.entityStamps.keys()]) {
      if (!seen.has(oldRel) && !this.openEntityBuffers.has(oldRel)) {
        this.entityStamps.delete(oldRel)
        this.entityEntriesByFile.delete(oldRel)
        dirty = true
      }
    }

    if (!dirty) return false
    return this.rebuildEntriesList(true)
  }

  private rebuildEntriesList(includeDiskResults = false): boolean {
    if (includeDiskResults) {
      // Combine incrementally parsed markdown/ledger entries with standalone results/ entries
      const combined: Entry[] = []
      const ledger = this.entityEntriesByFile.get('plots/foreshadowing.yaml')
      if (ledger) combined.push(...ledger)

      const mdKeys = [...this.entityEntriesByFile.keys()]
        .filter((k) => k.startsWith('entities/') || k.startsWith('world/') || k.startsWith('sources/'))
        .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
      for (const k of mdKeys) {
        const list = this.entityEntriesByFile.get(k)
        if (list) combined.push(...list)
      }

      const hydrated = hydrateDataBindings(this.rootDir, combined)
      // Append any unbound standalone results/ entries via loadWorkspaceEntries
      const resultsDir = path.join(this.rootDir, 'results')
      if (fs.existsSync(resultsDir)) {
        const existingPaths = new Set(
          hydrated.flatMap((e) => [
            ...(e.sourcePath ? [normalizeBookPath(e.sourcePath)] : []),
            ...(e.dataBindings?.map((b) => normalizeBookPath(b.file)) ?? []),
          ]),
        )
        const standalone = loadWorkspaceEntries(this.rootDir).filter(
          (e) => e.category === 'data' && e.sourcePath && !existingPaths.has(normalizeBookPath(e.sourcePath)),
        )
        hydrated.push(...standalone)
      }
      return this.book.setEntries(hydrated)
    }

    // Fast path: only entity markdown/ledger buffers changed; preserve existing standalone data entries
    const prevDataEntries = this.book
      .getEntries()
      .filter((e) => e.category === 'data' && e.sourcePath?.startsWith('results/'))
    const combined: Entry[] = []
    const ledger = this.entityEntriesByFile.get('plots/foreshadowing.yaml')
    if (ledger) combined.push(...ledger)
    const mdKeys = [...this.entityEntriesByFile.keys()]
      .filter((k) => k.startsWith('entities/') || k.startsWith('world/') || k.startsWith('sources/'))
      .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
    for (const k of mdKeys) {
      const list = this.entityEntriesByFile.get(k)
      if (list) combined.push(...list)
    }
    const hydrated = hydrateDataBindings(this.rootDir, combined)
    const boundResultFiles = new Set(
      hydrated.flatMap((e) => e.dataBindings?.map((b) => normalizeBookPath(b.file)) ?? []),
    )
    for (const dataEntry of prevDataEntries) {
      if (dataEntry.sourcePath && !boundResultFiles.has(normalizeBookPath(dataEntry.sourcePath))) {
        hydrated.push(dataEntry)
      }
    }
    return this.book.setEntries(hydrated)
  }
}

/**
 * Registry isolating incremental book indices by canonical book root directory.
 */
export class BookIndexRegistry {
  private books = new Map<string, WorkspaceBookIndex>()

  private keyFor(rootDir: string): string {
    const resolved = path.resolve(rootDir)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }

  public get(rootDir: string): WorkspaceBookIndex {
    const key = this.keyFor(rootDir)
    let idx = this.books.get(key)
    if (!idx) {
      idx = new WorkspaceBookIndex(rootDir)
      this.books.set(key, idx)
    }
    return idx
  }

  public delete(rootDir: string): boolean {
    return this.books.delete(this.keyFor(rootDir))
  }

  public clear() {
    this.books.clear()
  }
}
