import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import * as vscode from 'vscode'
import {
  assembleContextPack, type Materials, type RevisionTaskRecord,
  beginReading, planSafeReadingUndo, readingUndoRecord, type ReadingRequest, type ReadingResult, type ReadingUndoRecord,
  appendForeshadowingItem,
  applyImportedTaskResult,
  applyRenameToParagraphsWithSpans,
  BookIndexRegistry,
  buildDataWorkbenchModel, planDataUsageEdit, type DataUsageSyncPayload,
  canonicalBookKey,
  chapterFromText,
  chapterScope,
  clearRecoveryDraft,
  cloneBookDirectory,
  computeProseDiff,
  computeWordStats,
  createManagedRevisionTask, withdrawRevisionTask, buildRevisionTaskMarkdown,
  cycleBookAccentRegistryRecord,
  defaultBookAccent,
  discoverBooksInDirectory,
  documentCacheKey,
  entryFromText,
  entryUniqueKey,
  findBookRootFromFile,
  foreshadowingFromText,
  hasRecoveryDifference,
  IncrementalChapterLinter,
  initNovelProject,
  bookDestination, prepareBookBrief, createBookCard, validBookName, cardKinds, importExperimentResult,
  describeManuscriptPart, isValidImportTitle, previewManuscript, previewManuscriptBatch, importManuscript, listWorkspaceChapterFiles, isWorkspaceChapter,
  manualModel, deepSeekFlash, requestCandidateWithStatus, usageNote, buildModelPreview, selectionTouchesNote,
  inspectActiveTask,
  inspectBookMetadata,
  isBookRootDir,
  isExperimentDataFile,
  isTaskMatchingScope,
  linkedTask,
  lintChapterTimeline,
  listBranches,
  listChapterSnapshots,
  listRevisionTaskRecords,
  loadChapterProposals,
  loadLexiconConfig,
  loadStyleGuide,
  loadWorkspaceChapters,
  migrateLegacyDraft,
  normalizeBookPath,
  normalizeBookRegistry,
  parseEntityDocument,
  parseForeshadowingLedger,
  patch,
  patchChapterMeta,
  patchEntityDocument,
  patchForeshadowingLedger,
  planEntityRename,
  planSafeRenameRollbackForFile,
  pruneMissingBookRegistryRecords,
  readAgentActivity,
  readCachedBaseline,
  readFileAtBranch,
  readRecoveryDraft,
  readRevisionTaskRecord,
  readSnapshotContent,
  recordRevisionTaskResult,
  relocateBookRegistryRecord,
  removeBookRegistryRecord,
  renameChapterHeader,
  resolveChapterTimeline,
  saveChapterSnapshot,
  storyBranch,
  togglePinBookRegistryRecord,
  toPosixRelativePath,
  updateBookLastChapter,
  updateFrontmatterScalar,
  updateRevisionTaskStatus,
  upsertBookRegistryRecord,
  withParagraphs,
  writeActiveBookPointer,
  writeActiveWritingContext,
  writeRecoveryDraft,
  type BookMetadata,
  type BookRegistryRecord,
  type BookshelfCardItem,
  type BookshelfState,
  type BookTemplateKind,
  type RenameUndoConflict,
  type RenameUndoRecord,
} from '../../core/src/index'
import { chapterDefaults, type AuthorDefaults } from '../../shared/authorProfile'
import { readAuthorProfile, saveAuthorProfile, localProfileDirectory, storagePresets } from './authorStorage'
import { subscriptionClient, requestSubscriptionCandidate } from './subscription'
import { modelConnection } from './modelConnection'
import { runLocalInspection } from './localInspection'
import { BackgroundQueue } from './backgroundQueue'
import { createEvidenceHost } from './evidenceHost'
import { backgroundBook, proofSetting } from './backgroundBook'
import { importWorkbench } from './importWorkbench'
import { issueBootstrap, takeBootstrap, type ApprovedBootstrap } from './importBootstrap'
import { bookTools } from './bookTools'
import { setupEntry, firstRunChoice } from './authorSetup'
import { createLayoutDirector } from './hostThemes'
import { TicketConsent } from './ticketConsent'
import { readIdeSettings, syncProfileToIdeConfig } from './configSync'
import { extractUriLike } from './document'
import {
  applyDocHistoryChange,
  ClosedChapterHistory,
  createDocHistoryState,
  docHistoryFlags,
  reconcileDocHistoryNoOp,
  type DocHistoryState,
} from './docHistory'
import {
  isViewEvent,
  type Chapter,
  type ChapterSummary,
  type ChapterWorkspaceSnapshot,
  type DataWorkbenchState,
  type DocumentState,
  type EntityDocumentState,
  type Entry,
  type HostEvent,
  type LedgerDocumentState,
  type OutlineState,
  type ParallelSource,
  type RecoveryDraft,
  type ReturnOrigin,
  type ReviewBaseline,
  type SurfaceKind,
} from '../../shared/protocol'

const { workspace, window, Uri, commands } = vscode
const chapterViewType = 'novelcraft.chapterEditor'
const entityViewType = 'novelcraft.entityEditor'
const ledgerViewType = 'novelcraft.ledgerEditor'
const dataViewType = 'novelcraft.dataEditor'
const AGENT_PANEL_FOCUS_COMMAND = 'antigravity.panel.focus'
const AGENT_CHAT_FOCUS_COMMAND = 'antigravity.toggleChatFocus'

type JumpTarget = {
  line: number
  reviseQuote?:string
  branch?:string
  fromOffset?: number
  toOffset?: number
}

type StoredReturnOrigin = ReturnOrigin & {
  uri: vscode.Uri
  bookKey: string
}

const loadUri = async (uri: vscode.Uri) => Buffer.from(await workspace.fs.readFile(uri)).toString('utf8')
const stem = (uri: vscode.Uri) => path.posix.basename(uri.path, path.posix.extname(uri.path))
const find = (pattern: string | vscode.RelativePattern) =>
  workspace.findFiles(pattern, '**/{.git,node_modules,dist,out,.novel}/**')

// TextDocument normalizes mixed line endings before the extension sees them.
// Check disk separately so a one-span edit cannot silently convert unrelated lines.
function unsafeLineEndings(file: string): boolean {
  const raw = fs.readFileSync(file, 'utf8')
  return /\r(?!\n)/.test(raw) || (raw.includes('\r\n') && /(?<!\r)\n/.test(raw))
}

const chapterFilesFor = async (root: vscode.Uri) => root.scheme === 'file'
  ? listWorkspaceChapterFiles(root.fsPath).map(file => Uri.file(file))
  : find(new vscode.RelativePattern(root, 'chapters/**/*.{md,markdown}'))

const BOOK_MARKERS = ['/chapters/', '/entities/', '/world/', '/sources/', '/plots/', '/results/']

export function unwrapCommandUri(arg: unknown): vscode.Uri | undefined {
  return extractUriLike<vscode.Uri>(arg, (v): v is vscode.Uri => v instanceof vscode.Uri)
}

function rootFor(uri: vscode.Uri): vscode.Uri | undefined {
  const folder = workspace.getWorkspaceFolder(uri)?.uri
  if (!folder) return
  if (uri.scheme === 'file' && folder.scheme === 'file') {
    const resolved = findBookRootFromFile(uri.fsPath, [folder.fsPath])
    return resolved ? Uri.file(resolved) : folder
  }
  let best = -1
  for (const marker of BOOK_MARKERS) {
    const idx = uri.path.lastIndexOf(marker)
    if (idx >= folder.path.length && idx > best) {
      best = idx
    }
  }
  return best >= folder.path.length ? uri.with({ path: uri.path.slice(0, best) }) : folder
}

function isEntityPath(uriPath: string): boolean {
  return /(?:^|\/)(?:entities|world|sources)\/.+\.md$/i.test(uriPath)
}

function bookKeyFor(root?: vscode.Uri): string {
  if (!root) return ''
  if (root.scheme === 'file') return canonicalBookKey(root.fsPath)
  return root.toString()
}

async function readVirtualEntries(root?: vscode.Uri): Promise<{ entry: Entry; uri: vscode.Uri }[]> {
  if (!root) return []
  const files = [
    ...(await find(new vscode.RelativePattern(root, 'entities/**/*.md'))),
    ...(await find(new vscode.RelativePattern(root, 'world/**/*.md'))),
    ...(await find(new vscode.RelativePattern(root, 'sources/**/*.md'))),
  ]
  files.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN', { numeric: true }))
  const entries = await Promise.all(
    files.map(async (uri) => {
      const rel = uri.path.startsWith(root.path + '/') ? uri.path.slice(root.path.length + 1) : stem(uri) + '.md'
      return { uri, entry: entryFromText(await loadUri(uri), stem(uri), rel) }
    }),
  )
  const ledger = Uri.joinPath(root, 'plots', 'foreshadowing.yaml')
  try {
    entries.unshift(
      ...foreshadowingFromText(await loadUri(ledger), 'plots/foreshadowing.yaml').map((entry) => ({
        entry,
        uri: ledger,
      })),
    )
  } catch (error) {
    if (!(error instanceof vscode.FileSystemError && error.code === 'FileNotFound')) throw error
  }
  return entries
}

const STATUS_LABELS: Record<string, string> = {
  drafting: '草稿',
  draft: '草稿',
  revising: '修订中',
  revised: '已修订',
  polished: '已润色',
  final: '定稿',
  done: '完成',
}

type BookScopeGetter = () => { active?: vscode.Uri; all: vscode.Uri[] }

class Shelf implements vscode.TreeDataProvider<vscode.TreeItem> {
  private readonly changed = new vscode.EventEmitter<void>()
  onDidChangeTreeData = this.changed.event
  private groups = new Map<vscode.TreeItem, vscode.TreeItem[]>()
  constructor(
    private kind: 'chapters' | 'entities',
    private indices: BookIndexRegistry,
    private getScope: BookScopeGetter,
  ) {}
  refresh() {
    this.changed.fire()
  }
  dispose() {
    this.changed.dispose()
  }
  getTreeItem(item: vscode.TreeItem) {
    return item
  }
  async getChildren(parent?: vscode.TreeItem) {
    if (parent) return this.groups.get(parent) ?? []
    const { active, all } = this.getScope()
    if (!active) return []
    const files =
      this.kind === 'chapters'
        ? await chapterFilesFor(active)
        : [
            ...(await find(new vscode.RelativePattern(active, 'entities/**/*.md'))),
            ...(await find(new vscode.RelativePattern(active, 'world/**/*.md'))),
            ...(await find(new vscode.RelativePattern(active, 'sources/**/*.md'))),
          ]
    files.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN', { numeric: true }))
    const volumes = new Map<string, vscode.TreeItem>()
    this.groups.clear()
    const novel = this.kind === 'chapters'
    const result: vscode.TreeItem[] = []
    if (novel && all.length > 1 && active.scheme === 'file') {
      const meta = inspectBookMetadata(active.fsPath)
      const switcherItem = new vscode.TreeItem(`当前书稿：${meta.title}`, vscode.TreeItemCollapsibleState.None)
      switcherItem.description = `同窗 ${all.length} 部 · 点击切换`
      switcherItem.tooltip = `当前焦点书稿：${meta.rootPath}\n点击打开墨枢书目切换器`
      switcherItem.iconPath = new vscode.ThemeIcon('library')
      switcherItem.command = { command: 'novelcraft.switchBook', title: '切换或管理书稿' }
      result.push(switcherItem)
    }
    const groupLabels: Record<string, string> = {
      chapters: '未分卷',
      characters: '人物',
      items: '道具',
      factions: '势力',
      locations: '地点',
      concepts: '概念',
      sources: '原典',
      data: '实验数据',
      entities: '设定与词条',
    }

    const catalogByBook = new Map<string, Map<string, { title: string; wordCount: number; status?: string }>>()
    const entityByBook = new Map<string, Map<string, Entry>>()

    const getCatalog = (root: vscode.Uri) => {
      const k = bookKeyFor(root)
      let map = catalogByBook.get(k)
      if (!map) {
        map = new Map()
        const idx = this.indices.get(root.fsPath)
        for (const ch of idx.getChapterCatalog()) {
          map.set(normalizeBookPath(ch.sourcePath), {
            title: ch.title,
            wordCount: ch.wordCount,
            status: ch.status,
          })
        }
        catalogByBook.set(k, map)
      }
      return map
    }

    const getEntityMap = (root: vscode.Uri) => {
      const k = bookKeyFor(root)
      let map = entityByBook.get(k)
      if (!map) {
        map = new Map()
        const idx = this.indices.get(root.fsPath)
        for (const e of idx.getEntries()) {
          if (e.sourcePath) map.set(normalizeBookPath(e.sourcePath), e)
        }
        entityByBook.set(k, map)
      }
      return map
    }

    for (const uri of files) {
      const dir = path.posix.dirname(uri.path)
      let folder = volumes.get(dir)
      if (!folder) {
        const name = path.posix.basename(dir)
        const label = Object.hasOwn(groupLabels, name)
          ? groupLabels[name]
          : name.replace(/^vol-0*(\d+)-?/, '第$1卷  ')
        folder = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.Expanded)
        folder.iconPath = new vscode.ThemeIcon(novel ? 'library' : 'folder')
        this.groups.set(folder, [])
        volumes.set(dir, folder)
      }

      const root = rootFor(uri)
      const rel = root?.scheme === 'file' && uri.scheme === 'file' ? toPosixRelativePath(root.fsPath, uri.fsPath) : undefined
      let label = stem(uri)
      let description: string | undefined
      let tooltip = rel ?? uri.fsPath

      if (novel && root?.scheme === 'file' && rel) {
        const meta = getCatalog(root).get(normalizeBookPath(rel))
        if (meta) {
          label = meta.title || label
          const statusText = meta.status ? STATUS_LABELS[meta.status.toLowerCase()] ?? meta.status : ''
          const parts = [`${meta.wordCount.toLocaleString('zh-CN')} 字`]
          if (statusText) parts.push(statusText)
          description = parts.join(' · ')
          tooltip = `${label}\n文件：${rel}`
        }
      } else if (!novel && root?.scheme === 'file' && rel) {
        const ent = getEntityMap(root).get(normalizeBookPath(rel))
        if (ent) {
          label = ent.name || label
          const parts = [ent.kind]
          if (ent.id && ent.id !== ent.name) parts.push(`#${ent.id}`)
          description = parts.join(' · ')
          tooltip = `${ent.name}${ent.id ? ` (${ent.id})` : ''}\n${ent.summary}\n文件：${rel}`
        }
      }

      const item = new vscode.TreeItem(label)
      item.resourceUri = uri
      item.description = description
      item.tooltip = tooltip
      item.iconPath = new vscode.ThemeIcon(novel ? 'file-text' : 'symbol-reference')
      item.command = {
        command: novel ? 'novelcraft.open' : 'novelcraft.openEntity',
        title: '打开',
        arguments: [uri],
      }
      this.groups.get(folder)!.push(item)
    }
    return [...result, ...volumes.values()]
  }
}

class ThreadShelf implements vscode.TreeDataProvider<vscode.TreeItem> {
  private readonly changed = new vscode.EventEmitter<void>()
  onDidChangeTreeData = this.changed.event
  constructor(
    private indices: BookIndexRegistry,
    private getScope: BookScopeGetter,
  ) {}
  refresh() {
    this.changed.fire()
  }
  dispose() {
    this.changed.dispose()
  }
  getTreeItem(item: vscode.TreeItem) {
    return item
  }
  async getChildren(): Promise<vscode.TreeItem[]> {
    const { active } = this.getScope()
    const items: vscode.TreeItem[] = []
    if (!active || active.scheme !== 'file') return items
    const entries = this.indices.get(active.fsPath).getEntries()
    for (const e of entries) {
      if (e.category === 'foreshadowing' || e.kind === '伏笔') {
        const ti = new vscode.TreeItem(e.name, vscode.TreeItemCollapsibleState.None)
        ti.description = e.summary
        ti.tooltip = `${e.detail}\n${e.origin}`
        ti.iconPath = new vscode.ThemeIcon(e.status === 'resolved' ? 'pass' : 'bookmark')
        if (e.sourcePath) {
          const uri = Uri.joinPath(active, ...e.sourcePath.split('/'))
          ti.command = { command: 'novelcraft.openLedger', title: '打开伏笔台账', arguments: [uri] }
        }
        items.push(ti)
      } else if (e.dataBindings?.length) {
        for (const b of e.dataBindings) {
          const val = b.liveValue ?? b.value ?? '待读取'
          const ti = new vscode.TreeItem(
            `${e.name} · ${b.label ?? b.key}`,
            vscode.TreeItemCollapsibleState.None,
          )
          ti.description = `${val}${b.unit ? ' ' + b.unit : ''}`
          ti.tooltip = `${b.file}#${b.key}`
          ti.iconPath = new vscode.ThemeIcon('pulse')
          const uri = Uri.joinPath(active, ...b.file.split('/'))
          ti.command = { command: 'vscode.open', title: '打开数据文件', arguments: [uri] }
          items.push(ti)
        }
      }
    }
    return items
  }
}

function html(template: string, surface: SurfaceKind = 'chapter') {
  const nonce = randomBytes(20).toString('hex')
  const csp =
    "default-src 'none'; worker-src blob:; style-src 'unsafe-inline'; script-src 'nonce-" + nonce + "'; img-src data:;"
  return template
    .replace(
      '<head>',
      '<head><meta http-equiv="Content-Security-Policy" content="' +
        csp +
        '"><meta name="novelcraft-surface" content="' +
        surface +
        '">',
    )
    .replace('<div id="root">', '<div id="root" data-surface="' + surface + '">')
    .replace('<script type="module"', '<script nonce="' + nonce + '" type="module"')
}

export function activate(context: vscode.ExtensionContext) {
  const SESSION_STORE_KEY = 'novelcraft.chapterSessions.v1'
  const BOOK_REGISTRY_KEY = 'novelcraft.bookRegistry.v1'
  const SETUP_SEEN_KEY = 'novelcraft.authorSetup.seen.v1'
  const authorStorage = localProfileDirectory(context.globalStorageUri, vscode.env?.remoteName)
  const BOOKSHELF_ROOT_KEY = 'novelcraft.bookshelfRoot.v1'
  const ACTIVE_BOOK_WORKSPACE_KEY = 'novelcraft.activeBookKey.v1'
  const PENDING_RESUME_BOOK_KEY = 'novelcraft.pendingResumeBook.v1'
  const PENDING_RESUME_TTL_MS = 120_000

  const consent = new TicketConsent()
  let bookEpoch = 0
  let modelRevocationEpoch = 0
  let cachedModelAvailable = false
  const activeModelRequests = new Set<AbortController>()
  const modelErrorCounts = new Map<string, number>()

  const abortAllModelRequests = () => {
    modelRevocationEpoch++
    for (const ctrl of activeModelRequests) ctrl.abort()
    activeModelRequests.clear()
  }

  const recordModelError = (category: string) => {
    modelErrorCounts.set(category, (modelErrorCounts.get(category) ?? 0) + 1)
  }

  const models = modelConnection(context, () => {
    cachedModelAvailable = false
    consent.invalidate('custom')
    background.revoke('custom')
    abortAllModelRequests()
  }, enabled => {
    cachedModelAvailable = enabled
    for (const cp of chapterPanels.values()) cp.pushModelAvailability()
  })
  const resolveManualModelConfig = models.resolve
  const selectModelSource = async (choice: Parameters<typeof models.set>[0]) => {
    if (await models.set(choice)) return true
    void window.showWarningMessage(choice === 'disabled'
      ? '本窗口已停用自配接口，未能确认本机密钥已清除。请检查宿主安全存储后重试。'
      : '未能核对本机接口配置，自配接口未启用。请检查宿主安全存储后重试。')
    return false
  }
  void models.refresh()

  type FirstChapter = { revision: string; approval?: ApprovedBootstrap }
  const readPendingResumeBook = (): { bookKey: string; at: number; revision?: string; receipt?: string } | undefined => {
    const raw = context.globalState.get<unknown>(PENDING_RESUME_BOOK_KEY)
    if (typeof raw === 'string' && raw.trim()) {
      return { bookKey: raw, at: Date.now() }
    }
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const obj = raw as { bookKey?: unknown; at?: unknown; revision?: unknown; receipt?: unknown }
      if (typeof obj.bookKey === 'string' && obj.bookKey.trim() && typeof obj.at === 'number' && Number.isFinite(obj.at)) {
        return { bookKey: obj.bookKey, at: obj.at, revision: typeof obj.revision === 'string' ? obj.revision : undefined,
          receipt: typeof obj.receipt === 'string' ? obj.receipt : undefined }
      }
    }
    return undefined
  }
  const markPendingResumeBook = async (bookKey: string, root: string, first?: FirstChapter) => {
    const branch = storyBranch(root)
    let receipt: string | undefined
    if (first?.approval && authorStorage && branch) {
      try { receipt = issueBootstrap(authorStorage, bookKey, branch, first.revision, first.approval) }
      catch { void window.showWarningMessage('已迁入书稿。未能交接助手任务，可从「核对与补提设定」重新发起。') }
    }
    await context.globalState.update(PENDING_RESUME_BOOK_KEY, { bookKey, at: Date.now(), revision: first?.revision, receipt })
  }

  const readSessionMap = () =>
    context.workspaceState.get<Record<string, ChapterWorkspaceSnapshot>>(SESSION_STORE_KEY) ?? {}
  const saveSessionEntry = async (sessionKey: string, snapshot: ChapterWorkspaceSnapshot) => {
    const map = { ...readSessionMap(), [sessionKey]: snapshot }
    const entries = Object.entries(map)
    if (entries.length > 120) {
      entries.sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0))
      const trimmed = Object.fromEntries(entries.slice(0, 120))
      await context.workspaceState.update(SESSION_STORE_KEY, trimmed)
      return
    }
    await context.workspaceState.update(SESSION_STORE_KEY, map)
  }

  const readBookRegistry = (): BookRegistryRecord[] =>
    normalizeBookRegistry(context.globalState.get<unknown>(BOOK_REGISTRY_KEY))
  const saveBookRegistry = async (records: BookRegistryRecord[]) => {
    await context.globalState.update(BOOK_REGISTRY_KEY, records)
  }
  const hasSubscription = !!authorStorage && !!subscriptionClient()
  const storedAuthor = readAuthorProfile(authorStorage)
  const configured = readIdeSettings(storedAuthor.profile)
  let authorProfile = !storedAuthor.readOnly && (storedAuthor.saved || configured !== storedAuthor.profile) ? configured : undefined
  // The live profile may also contain user overrides read at startup. Its
  // revision can advance in memory even when the profile file is locked.
  let sourceRevision = storedAuthor.profile.revision
  let updatingIde = false
  const layoutDirector = createLayoutDirector(authorProfile?.defaults.layout === 'focus' && !!authorProfile.defaults.foldPanels)
  // Existing shelf selections predate author profiles. Honor the explicit
  // user setting on launch, including an intentional reset to an empty path.
  const configuredShelf = workspace.getConfiguration?.('novelcraft')?.inspect?.('defaultBookshelfPath')?.globalValue
  let selectedShelf = typeof configuredShelf === 'string' && configured.paths.shelf === configuredShelf
    ? configuredShelf : context.globalState.get<string>(BOOKSHELF_ROOT_KEY) ?? authorProfile?.paths.shelf
  const readBookshelfRoot = () => selectedShelf?.trim() || undefined
  const saveBookshelfRoot = async (dir: string | undefined, fromPicker = false) => {
    selectedShelf = dir
    await context.globalState.update(BOOKSHELF_ROOT_KEY, dir)
    if (!fromPicker || !authorStorage) return
    try {
      await workspace.getConfiguration?.('novelcraft')?.update('defaultBookshelfPath', dir, vscode.ConfigurationTarget?.Global ?? 1)
    } catch {
      void window.showWarningMessage('已在本窗口选择书柜，未能同步到宿主设置。')
    }
  }

  const bookIndices = new BookIndexRegistry()
  const jumps = new Map<string, JumpTarget>()
  const returnStack: StoredReturnOrigin[] = []
  const chapterPanels = new Map<
    vscode.WebviewPanel,
    {
      key: string
      bookKey: string
      reveal: () => void
      pushOrigin: () => void
      pushActivity: () => void
      pushTasks: (records?: RevisionTaskRecord[]) => void
      pushHistory: () => void
      cancelProof: () => void
      inspect: () => Promise<void>
      pushModelAvailability: () => void
      hasActiveReview: () => boolean
    }
  >()
  const closedHistory = new ClosedChapterHistory()
  const docHistoryMap = new WeakMap<vscode.TextDocument, { key: string; state: DocHistoryState }>()
  context.subscriptions.push(workspace.onDidCloseTextDocument(doc => {
    const entry = docHistoryMap.get(doc)
    if (entry && !doc.isDirty) closedHistory.remember(entry.key, doc.getText(), entry.state)
    docHistoryMap.delete(doc)
  }))
  const getDocHistory = (targetDoc: vscode.TextDocument, branch?: string) => {
    const key = JSON.stringify([targetDoc.uri.toString(), branch])
    const existing = docHistoryMap.get(targetDoc)
    if (existing?.key === key) return existing.state
    const { isDirty, version } = targetDoc
    const text = targetDoc.getText()
    const previous = closedHistory.take(key, text, version)
    const state = (!isDirty && previous) || createDocHistoryState({ text, isDirty, version })
    docHistoryMap.set(targetDoc, { key, state })
    return state
  }
  const entityPanels = new Map<
    vscode.WebviewPanel,
    { key: string; bookKey: string; refreshReferences: () => void; pushOrigin: () => void }
  >()
  const ledgerPanels = new Map<vscode.WebviewPanel, { bookKey: string; refreshCatalog: () => void }>()
  const outlinePanels = new Map<string, { panel: vscode.WebviewPanel; refresh: () => void }>()
  const dataPanels = new Map<string, { panel: vscode.WebviewPanel; refresh: (notice?: string) => void }>()
  const dataEditorPanels = new Map<vscode.WebviewPanel, { bookKey: string; refresh: (notice?: string) => void }>()
  let bookshelfPanel: { panel: vscode.WebviewPanel; refresh: (notice?: string) => void } | undefined
  const lastRenameUndo = new Map<string, RenameUndoRecord>()
  const internalRenameUris = new Set<string>()
  // A second editor must not overwrite a pending undo record for the same file.
  const readingWrites = new Set<string>()

  const discoverWorkspaceBooks = (): vscode.Uri[] => {
    const seen = new Set<string>()
    const out: vscode.Uri[] = []
    for (const folder of workspace.workspaceFolders ?? []) {
      if (folder.uri.scheme !== 'file') continue
      for (const rootPath of discoverBooksInDirectory(folder.uri.fsPath, 2)) {
        const key = canonicalBookKey(rootPath)
        // Activation at startup must not turn a code project's sources/ or entities/ into a book.
        if (!['book.yaml', 'chapters', 'book/style_guide.md', 'plots/foreshadowing.yaml'].some(marker =>
          fs.existsSync(path.join(rootPath, marker))) && !readBookRegistry().some(b => b.bookKey === key)) continue
        if (!seen.has(key)) {
          seen.add(key)
          out.push(Uri.file(rootPath))
        }
      }
    }
    return out
  }

  let activeBookRoot: vscode.Uri | undefined
  const getBookScope = () => {
    const all = discoverWorkspaceBooks()
    if (activeBookRoot && all.some((u) => bookKeyFor(u) === bookKeyFor(activeBookRoot))) {
      return { active: activeBookRoot, all }
    }
    const savedKey = context.workspaceState.get<string>(ACTIVE_BOOK_WORKSPACE_KEY)
    const pending = readPendingResumeBook()
    const pendingKey = pending && Date.now() - pending.at <= PENDING_RESUME_TTL_MS ? pending.bookKey : undefined
    const matched =
      (pendingKey ? all.find((u) => bookKeyFor(u) === pendingKey) : undefined) ??
      (savedKey ? all.find((u) => bookKeyFor(u) === savedKey) : undefined) ??
      all[0]
    activeBookRoot = matched
    return { active: matched, all }
  }

  const chapters = new Shelf('chapters', bookIndices, getBookScope)
  const entities = new Shelf('entities', bookIndices, getBookScope)
  const threads = new ThreadShelf(bookIndices, getBookScope)
  const chaptersView = window.createTreeView('novelcraft.chapters', { treeDataProvider: chapters })
  const entitiesView = window.createTreeView('novelcraft.entities', { treeDataProvider: entities })
  const threadsView = window.createTreeView('novelcraft.threads', { treeDataProvider: threads })
  const refresh = new vscode.EventEmitter<string | undefined>()
  const status = window.createStatusBarItem(vscode.StatusBarAlignment.Right, 95)
  const bookStatus = window.createStatusBarItem(vscode.StatusBarAlignment.Left, 98)
  bookStatus.name = '墨枢 · 当前书稿'
  bookStatus.command = 'novelcraft.switchBook'
  const watch = workspace.createFileSystemWatcher(
    '**/{entities,world,sources,chapters,plots,results,.novel}/**/*.{md,markdown,yaml,yml,json,csv,txt}',
  )

  const flatWatch = workspace.createFileSystemWatcher('**/*.{md,markdown}')
  const syncFlat = (uri: vscode.Uri, kind: 'create' | 'change' | 'delete') => {
    const root = rootFor(uri)
    if (root?.scheme === 'file' && path.dirname(uri.fsPath) === root.fsPath &&
        fs.existsSync(path.join(root.fsPath, 'book.yaml'))) syncWatchedFile(uri, kind)
  }

  const syncBookMetadataForRoot = (rootUri: vscode.Uri): BookMetadata | undefined => {
    if (rootUri.scheme !== 'file' || !fs.existsSync(rootUri.fsPath)) return undefined
    const idx = bookIndices.get(rootUri.fsPath)
    const catalog = idx.getChapterCatalog()
    return inspectBookMetadata(rootUri.fsPath, { catalog })
  }

  const renderBookChrome = (overrideMeta?: BookMetadata) => {
    if (authorProfile?.defaults.showStatusEntry === false) { bookStatus.hide(); return }
    const { active, all } = getBookScope()
    if (!active || active.scheme !== 'file') {
      bookStatus.text = '$(book) 墨枢书架 ▾'
      bookStatus.tooltip = '当前窗口尚未打开书稿\n点击切换、新建或并排挂载书稿'
      bookStatus.show()
      chaptersView.description = undefined
      return
    }
    const meta = overrideMeta ?? syncBookMetadataForRoot(active)
    if (!meta) return
    const suffix = meta.isExample ? ' · 示例' : meta.sharedParentGit ? ' · 共享仓' : ''
    bookStatus.text = `$(book) ${meta.title}${suffix} ▾`
    bookStatus.tooltip = [
      `${meta.title}（${meta.kind === 'academic' ? '学术考据' : '长篇小说'}）`,
      `进度：${meta.chapterCount} 章 · ${meta.wordCount.toLocaleString('zh-CN')} 字`,
      `剧情线：${meta.branch}${meta.sharedParentGit ? '（与上级目录共享 Git 仓库）' : meta.hasOwnGit ? '' : '（未初始化 Git）'}`,
      `路径：${meta.rootPath}`,
      all.length > 1 ? `当前窗口共挂载 ${all.length} 部书稿` : '',
      '点击切换、新建或并排挂载其他书稿',
    ]
      .filter(Boolean)
      .join('\n')
    bookStatus.show()
    const indexLabel =
      all.length > 1
        ? ` (${Math.max(1, all.findIndex((u) => bookKeyFor(u) === meta.bookKey) + 1)}/${all.length})`
        : ''
    chaptersView.description = `${meta.title}${indexLabel} · ${meta.wordCount.toLocaleString('zh-CN')} 字`
  }

  const syncBookToRegistry = async (rootUri: vscode.Uri, metaOverride?: BookMetadata) => {
    if (rootUri.scheme !== 'file') return
    const meta = metaOverride ?? syncBookMetadataForRoot(rootUri)
    if (!meta) return
    const next = upsertBookRegistryRecord(readBookRegistry(), {
      rootPath: meta.rootPath,
      title: meta.title,
      subtitle: meta.subtitle,
      kind: meta.kind,
      isExample: meta.isExample,
      cachedWordCount: meta.wordCount,
      cachedChapterCount: meta.chapterCount,
      cachedBranch: meta.branch,
      lastOpenedAt: Date.now(),
    })
    await saveBookRegistry(next)
  }

  const persistLastChapter = (rootUri: vscode.Uri, relPath: string, title: string) => {
    if (rootUri.scheme !== 'file' || !relPath) return
    const next = updateBookLastChapter(readBookRegistry(), rootUri.fsPath, relPath, title)
    void saveBookRegistry(next)
  }

  const updateActiveBookPointerForWorkspace = (bookUri: vscode.Uri) => {
    if (bookUri.scheme !== 'file') return
    const folder = workspace.getWorkspaceFolder(bookUri)
    if (folder?.uri.scheme === 'file') {
      writeActiveBookPointer(folder.uri.fsPath, bookUri.fsPath)
    }
  }

  const setActiveBook = (nextRoot: vscode.Uri | undefined, options?: { syncRegistry?: boolean; refreshTree?: boolean }) => {
    const prevKey = bookKeyFor(activeBookRoot)
    const nextKey = bookKeyFor(nextRoot)
    if (prevKey && prevKey !== nextKey) {
      bookEpoch++
      consent.invalidate()
      abortAllModelRequests()
      cancelProofs()
      background.revoke()
    }
    activeBookRoot = nextRoot
    imports.refresh()
    void context.workspaceState.update(ACTIVE_BOOK_WORKSPACE_KEY, nextRoot ? bookKeyFor(nextRoot) : '')
    if (nextRoot) {
      updateActiveBookPointerForWorkspace(nextRoot)
      const meta = syncBookMetadataForRoot(nextRoot)
      renderBookChrome(meta)
      if (options?.syncRegistry !== false && meta) {
        void syncBookToRegistry(nextRoot, meta)
      }
    } else {
      renderBookChrome()
    }
    if (options?.refreshTree !== false) {
      chapters.refresh()
      entities.refresh()
      threads.refresh()
    }
    bookshelfPanel?.refresh()
  }

  const topReturnOrigin = (bookKey?: string): ReturnOrigin | undefined => {
    for (let i = returnStack.length - 1; i >= 0; i--) {
      if (!bookKey || returnStack[i].bookKey === bookKey) {
        const { uri: _uri, bookKey: _bk, ...origin } = returnStack[i]
        return origin
      }
    }
    return undefined
  }

  const broadcastReturnOrigin = () => {
    for (const item of chapterPanels.values()) item.pushOrigin()
    for (const item of entityPanels.values()) item.pushOrigin()
  }

  const pushReturnOrigin = (origin: StoredReturnOrigin) => {
    const prev = returnStack[returnStack.length - 1]
    if (
      prev &&
      prev.uri.toString() === origin.uri.toString() &&
      prev.line === origin.line &&
      prev.fromOffset === origin.fromOffset &&
      prev.toOffset === origin.toOffset
    ) {
      return
    }
    returnStack.push(origin)
    if (returnStack.length > 24) returnStack.shift()
    broadcastReturnOrigin()
  }

  const updateTree = (bookKey?: string) => {
    chapters.refresh()
    entities.refresh()
    threads.refresh()
    refresh.fire(bookKey)
    for (const ep of entityPanels.values()) {
      if (!bookKey || ep.bookKey === bookKey) ep.refreshReferences()
    }
    for (const lp of ledgerPanels.values()) {
      if (!bookKey || lp.bookKey === bookKey) lp.refreshCatalog()
    }
    for (const [bk, op] of outlinePanels) {
      if (!bookKey || bk === bookKey) op.refresh()
    }
    for (const [bk, dp] of dataPanels) {
      if (!bookKey || bk === bookKey) dp.refresh()
    }
    for (const dp of dataEditorPanels.values()) {
      if (!bookKey || dp.bookKey === bookKey) dp.refresh()
    }
    bookshelfPanel?.refresh()
  }

  const loadBookChaptersForTools = (rootPath: string, editorText = false): Chapter[] => {
    const diskChapters = loadWorkspaceChapters(rootPath,{editorText})
    const keyFor = (s: string) => process.platform === 'win32' ? normalizeBookPath(s).toLowerCase() : normalizeBookPath(s)
    const openByRel = new Map<string, vscode.TextDocument>()
    for (const td of workspace.textDocuments) {
      if (td.uri.scheme !== 'file' || td.isClosed) continue
      const rel = toPosixRelativePath(rootPath, td.uri.fsPath)
      if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
        openByRel.set(keyFor(rel), td)
      }
    }
    return diskChapters.map((ch) => {
      const key = normalizeBookPath(ch.sourcePath ?? '')
      const openDoc = openByRel.get(keyFor(key))
      if (!openDoc) return ch
      return chapterFromText(
        openDoc.getText(),
        ch.id,
        openDoc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n',
        ch.sourcePath,
      )
    })
  }

  const resyncOpenBuffers = (rootPath: string, entriesOnly = false) => {
    const chapters = entriesOnly ? undefined :
      new Set(listWorkspaceChapterFiles(rootPath).map(file => toPosixRelativePath(rootPath, file)))
    const idx = bookIndices.get(rootPath)
    for (const td of workspace.textDocuments) {
      if (td.uri.scheme !== 'file') continue
      const rel = toPosixRelativePath(rootPath, td.uri.fsPath)
      if (rel.startsWith('..') || path.isAbsolute(rel)) continue
      const norm = normalizeBookPath(rel)
      if (chapters?.has(norm)) {
        idx.syncChapterBuffer(norm, td.getText())
      } else if (
        (norm.startsWith('entities/') || norm.startsWith('world/') || norm.startsWith('sources/')) &&
        norm.endsWith('.md')
      ) {
        idx.syncEntityBuffer(norm, td.getText())
      }
    }
  }

  /**
   * Applies targetText safely to a file in the workspace:
   * - For open TextDocuments: preserves dirty (unsaved) state! Only calls `save()` when the document
   *   was clean beforehand, and ALWAYS checks the boolean return value of both `applyEdit()` and `save()`.
   * - For closed disk files: writes atomically via temp file + rename and reports failures cleanly.
   */
  const renameKey = (book: string, branch: string) => JSON.stringify([book, branch])
  const renaming = new Set<string>()
  type RenameBaseline = {
    branch: string
    doc?: vscode.TextDocument
    version?: number
    disk: string
    text: string
  }
  const applyFileSnapshot = async (
    rootPath: string,
    sourcePath: string,
    targetText: string,
    expected: RenameBaseline,
  ): Promise<{ ok: boolean; reason?: string }> => {
    const abs = path.resolve(rootPath, ...normalizeBookPath(sourcePath).split('/'))
    const rel = path.relative(rootPath, abs)
    if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(abs)) {
      return { ok: false, reason: '文件不存在或超出当前书稿根目录' }
    }
    const uri = Uri.file(abs)
    const openDoc = workspace.textDocuments.find((d) => d.uri.toString() === uri.toString())
    const changed = { ok: false, reason: '剧情线或文件在预检后发生变化，已停止写入' }
    const unchanged = () => storyBranch(rootPath) === expected.branch &&
      fs.readFileSync(abs, 'utf8') === expected.disk
    try {
      if (openDoc !== expected.doc || openDoc?.version !== expected.version ||
          (openDoc && openDoc.getText() !== expected.text) || !unchanged()) return changed
    } catch {
      return changed
    }
    if (openDoc) {
      const before = expected.text
      const delta = patch(before, targetText)
      if (!delta) return { ok: true }
      const wasDirty = openDoc.isDirty
      const edit = new vscode.WorkspaceEdit()
      edit.replace(
        uri,
        new vscode.Range(openDoc.positionAt(delta.start), openDoc.positionAt(delta.end)),
        delta.text,
      )
      internalRenameUris.add(uri.toString())
      try {
        if (!(await workspace.applyEdit(edit)) || openDoc.getText() !== targetText) {
          return { ok: false, reason: '编辑器缓冲区写入未生效' }
        }
        if (!unchanged() || openDoc.isClosed) return changed
        if (!wasDirty) {
          const saved = await openDoc.save()
          if (!saved || openDoc.isDirty || openDoc.getText() !== targetText || storyBranch(rootPath) !== expected.branch) {
            return { ok: false, reason: '保存未完成或内容发生变化，请核对文件' }
          }
        }
        return { ok: true }
      } catch {
        return { ok: false, reason: '编辑器写入或保存异常' }
      } finally {
        internalRenameUris.delete(uri.toString())
      }
    }
    try {
      const tmp = `${abs}.${randomBytes(6).toString('hex')}.tmp`
      fs.writeFileSync(tmp, targetText, { encoding: 'utf8', flag: 'wx' })
      try {
        if (!unchanged()) return changed
        fs.renameSync(tmp, abs)
      } finally {
        fs.rmSync(tmp, { force: true })
      }
      return { ok: true }
    } catch {
      return { ok: false, reason: '磁盘写入失败' }
    }
  }

  type RenameResult = { ok: boolean; message: string; canUndo: boolean }
  async function runRename(root: string, branch: string | undefined, action: (branch: string) => Promise<RenameResult>): Promise<RenameResult> {
    if (!branch || branch !== storyBranch(root)) {
      return { ok: false, message: '剧情线已切换，请重新打开编辑器。', canUndo: false }
    }
    if (renaming.has(root)) return { ok: false, message: '正在处理全书改名，请稍后再试。', canUndo: false }
    renaming.add(root)
    try {
      return await action(branch)
    } catch {
      return { ok: false, message: '读取书稿失败，请检查文件后重试。', canUndo: false }
    } finally {
      renaming.delete(root)
    }
  }

  const executeRenameInWorkspace = async (
    rootPath: string,
    bk: string,
    entryIndex: number,
    newName: string,
    selectedIds: string[],
    preview: string | undefined,
    branch: string,
  ): Promise<{ ok: boolean; message: string; canUndo: boolean }> => {
    const undoKey = renameKey(bk, branch)
    const idx = bookIndices.get(rootPath)
    idx.syncFromDisk(false)
    resyncOpenBuffers(rootPath)
    const entries = idx.getEntries()
    const chaptersList = loadBookChaptersForTools(rootPath)
    const plan = planEntityRename({ entryIndex, entries, chapters: chaptersList, newName })
    const selectedSet = new Set(selectedIds)
    const checked = plan.occurrences.filter((o) => selectedSet.has(o.id))
    const stale = { ok: false, message: '改名预览已失效，请重新预览后再执行。', canUndo: lastRenameUndo.has(undoKey) }
    if (preview !== JSON.stringify([branch, entryIndex, plan]) || checked.length !== selectedSet.size) return stale
    if (checked.length === 0) {
      return { ok: true, message: '未勾选任何改名项，文件保持原样未改动。', canUndo: lastRenameUndo.has(undoKey) }
    }
    const byFile = new Map<string, typeof checked>()
    for (const occ of checked) {
      const k = `${occ.fileKind}:${occ.sourcePath}`
      const arr = byFile.get(k)
      if (arr) arr.push(occ)
      else byFile.set(k, [occ])
    }
    const planned: Array<{ snap: RenameUndoRecord['files'][number]; count: number; baseline: RenameBaseline }> = []
    for (const list of byFile.values()) {
      const sample = list[0]
      const abs = path.resolve(rootPath, ...normalizeBookPath(sample.sourcePath).split('/'))
      const rel = path.relative(rootPath, abs)
      if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(abs)) continue
      const uri = Uri.file(abs)
      const openDoc = workspace.textDocuments.find((d) => d.uri.toString() === uri.toString())
      const disk = fs.readFileSync(abs, 'utf8')
      const beforeText = openDoc ? openDoc.getText() : disk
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
        const ch = chapterFromText(beforeText, path.basename(abs, '.md'), eol, normalizeBookPath(sample.sourcePath))
        const res = applyRenameToParagraphsWithSpans(ch.paragraphs, list)
        if (res.appliedCount > 0) {
          afterText = withParagraphs(ch, res.paragraphs)
          fileCount = res.appliedCount
          appliedSpans = res.appliedSpans
        }
      }
      if (afterText !== beforeText) {
        planned.push({
          baseline: { branch, doc: openDoc, version: openDoc?.version, disk, text: beforeText },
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

    if (planned.reduce((sum, item) => sum + item.count, 0) !== checked.length) return stale
    const succeededSnapshots: RenameUndoRecord['files'] = []
    const failedFiles: string[] = []
    let appliedCount = 0
    for (const item of planned) {
      const writeRes = await applyFileSnapshot(rootPath, item.snap.sourcePath, item.snap.afterText, item.baseline)
      if (writeRes.ok) {
        succeededSnapshots.push(item.snap)
        appliedCount += item.count
      } else {
        failedFiles.push(`${item.snap.sourcePath}（${writeRes.reason ?? '写入失败'}）`)
      }
    }

    if (succeededSnapshots.length > 0) {
      lastRenameUndo.set(undoKey, {
        branch,
        oldName: plan.oldName,
        newName: plan.newName,
        appliedCount,
        files: succeededSnapshots,
        createdAt: Date.now(),
      })
      idx.syncFromDisk(true)
      resyncOpenBuffers(rootPath)
      updateTree(bk)
    }

    if (failedFiles.length > 0) {
      return {
        ok: false,
        message: [
          '改名未全部完成。' + failedFiles.join('、'),
          succeededSnapshots.length ? '已更新并可撤销：' + succeededSnapshots.map(s => s.sourcePath).join('、') : '',
        ].join(' '),
        canUndo: lastRenameUndo.has(undoKey),
      }
    }

    return {
      ok: true,
      message: `已完成全书改名：「${plan.oldName}」→「${plan.newName}」（共更新 ${succeededSnapshots.length} 个文件、${appliedCount} 处，可一键撤销）`,
      canUndo: lastRenameUndo.has(undoKey),
    }
  }

  const undoRenameInWorkspace = async (
    rootPath: string,
    bk: string,
    branch: string,
  ): Promise<{ ok: boolean; message: string; canUndo: boolean }> => {
    const undoKey = renameKey(bk, branch)
    const undo = lastRenameUndo.get(undoKey)
    if (!undo) {
      return { ok: false, message: '当前暂无可撤销的全书改名记录。', canUndo: false }
    }

    // Phase 1: All-or-nothing pre-flight conflict check BEFORE writing any file
    const conflicts: RenameUndoConflict[] = []
    const planned: Array<{ snap: RenameUndoRecord['files'][number]; nextText: string; baseline: RenameBaseline }> = []
    for (const snap of undo.files) {
      const abs = path.resolve(rootPath, ...normalizeBookPath(snap.sourcePath).split('/'))
      const rel = path.relative(rootPath, abs)
      if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(abs)) {
        conflicts.push({
          sourcePath: snap.sourcePath,
          fileKind: snap.fileKind,
          reason: `目标文件 ${snap.sourcePath} 已不存在或已移出工作区，无法安全撤销。`,
        })
        continue
      }
      const uri = Uri.file(abs)
      const openDoc = workspace.textDocuments.find((d) => d.uri.toString() === uri.toString())
      let currentText: string
      let disk: string
      try {
        disk = fs.readFileSync(abs, 'utf8')
        currentText = openDoc ? openDoc.getText() : disk
      } catch {
        conflicts.push({
          sourcePath: snap.sourcePath,
          fileKind: snap.fileKind,
          reason: `无法读取 ${snap.sourcePath}，已暂停撤销。`,
        })
        continue
      }
      const checked = planSafeRenameRollbackForFile(snap, currentText, undo.oldName, undo.newName)
      if (!checked.ok) {
        conflicts.push(checked.conflict)
      } else {
        planned.push({ snap, nextText: checked.nextText, baseline: { branch, doc: openDoc, version: openDoc?.version, disk, text: currentText } })
      }
    }

    if (conflicts.length > 0) {
      return {
        ok: false,
        message: `撤销改名前检测到 ${conflicts.length} 处冲突，已停止写入以防覆盖后续改动：${conflicts[0].reason}`,
        canUndo: true,
      }
    }

    // Phase 2: Per-file verified write; retain recovery record for any file that fails
    let restored = 0
    const failedFiles: string[] = []
    const remainingSnapshots: RenameUndoRecord['files'] = []
    for (const item of planned) {
      const writeRes = await applyFileSnapshot(rootPath, item.snap.sourcePath, item.nextText, item.baseline)
      if (writeRes.ok) {
        restored++
      } else {
        failedFiles.push(`${item.snap.sourcePath}（${writeRes.reason ?? '写入失败'}）`)
        remainingSnapshots.push(item.snap)
      }
    }

    bookIndices.get(rootPath).syncFromDisk(true)
    resyncOpenBuffers(rootPath)
    updateTree(bk)

    if (failedFiles.length > 0) {
      lastRenameUndo.set(undoKey, { ...undo, files: remainingSnapshots })
      return {
        ok: false,
        message: `部分文件撤销写入失败（失败：${failedFiles.join('、')}；已还原 ${restored} 个文件，已保留未完成文件的撤销记录）。`,
        canUndo: true,
      }
    }

    lastRenameUndo.delete(undoKey)
    return {
      ok: true,
      message: `已撤销全书改名：「${undo.newName}」→「${undo.oldName}」（共还原 ${restored} 个文件，后续新增内容与未保存状态已保留）`,
      canUndo: false,
    }
  }

  const syncDataUsageInWorkspace = async (
    rootPath: string,
    bk: string,
    raw: DataUsageSyncPayload,
  ): Promise<{ ok: boolean; message: string }> => {
    const relNorm = normalizeBookPath(raw.sourcePath)
    const abs = path.resolve(rootPath, ...relNorm.split('/'))
    const rel = path.relative(rootPath, abs)
    if (rel.startsWith('..') || path.isAbsolute(rel) || !isWorkspaceChapter(rootPath, relNorm)) {
      return { ok: false, message: '未找到目标章节文件，无法同步数值。' }
    }
    const targetUri = Uri.file(abs)
    const targetDoc = await workspace.openTextDocument(targetUri)
    if (unsafeLineEndings(abs)) {
      return { ok:false, message:'原文件的换行格式无法原样保存，未修改数值。请先备份并核对换行格式。' }
    }
    const before = targetDoc.getText()
    const ch = chapterFromText(
      before,
      stem(targetUri),
      targetDoc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n',
      relNorm,
    )
    const index = bookIndices.get(rootPath)
    index.syncFromDisk(true)
    const branch = storyBranch(rootPath) ?? ''
    const plan = planDataUsageEdit(ch, index.getEntries(), branch, raw)
    if (!plan || plan.before !== before || targetDoc.isClosed || targetDoc.getText() !== before) {
      return { ok: false, message: '原文、数据来源或剧情线已变化，请刷新后再预览。' }
    }
    const dirtySource = workspace.textDocuments.some(doc => doc.isDirty && doc.uri.scheme === 'file' &&
      plan.sources.some(file => !path.relative(doc.uri.fsPath, path.resolve(rootPath, ...file.split(/[\\/]/)))))
    if (dirtySource) return { ok: false, message: '数据来源仍有未保存的修改。请先核对来源，再刷新预览。' }
    const edit = new vscode.WorkspaceEdit()
    edit.replace(targetUri, new vscode.Range(
      targetDoc.positionAt(plan.offset), targetDoc.positionAt(plan.offset + raw.expectedText.length),
    ), raw.replacement)
    const key = targetUri.toString()
    internalRenameUris.add(key)
    try {
      if (!(await workspace.applyEdit(edit))) {
        return { ok: false, message: '正文数值写入失败，请检查文件状态。' }
      }
      if (targetDoc.isClosed || targetDoc.getText() !== plan.after || (storyBranch(rootPath) ?? '') !== branch) {
        return {ok: false, message: '未能确认更新结果，请到目标章核对原文。'}
      }
      // Leave saving to the author, including when other paragraphs are dirty.
      updateTree(bk)
      return { ok: true, message: '已更新第 ' + (raw.line + 1) + ' 段。请到目标章核对并保存。' }
    } finally {
      internalRenameUris.delete(key)
    }
  }

  const pickBookRoot = async (arg?: unknown): Promise<vscode.Uri | undefined> => {
    const uri = unwrapCommandUri(arg)
    if (uri) return rootFor(uri)
    if (activePanel?.bookKey) {
      const scopeBooks = discoverWorkspaceBooks()
      const matchedActive = scopeBooks.find((u) => bookKeyFor(u) === activePanel!.bookKey)
      if (matchedActive) return matchedActive
      const folder = workspace.workspaceFolders?.find((f) => bookKeyFor(f.uri) === activePanel!.bookKey)
      if (folder) return folder.uri
      if (fs.existsSync(activePanel.bookKey)) return Uri.file(activePanel.bookKey)
    }
    const { active, all } = getBookScope()
    if (active) return active
    if (all.length === 1) return all[0]
    if (workspace.workspaceFolders?.length === 1) return workspace.workspaceFolders[0].uri
    const picked = await window.showWorkspaceFolderPick()
    return picked?.uri
  }

  const openLedger = async (arg?: unknown) => {
    const uri = unwrapCommandUri(arg)
    const target = uri && uri.path.toLowerCase().endsWith('.yaml')
      ? uri
      : undefined
    if (target) {
      return commands.executeCommand('vscode.openWith', target, ledgerViewType)
    }
    const root = await pickBookRoot(uri)
    if (!root) {
      void window.showInformationMessage('请先打开书稿工作区文件夹。')
      return
    }
    const ledgerUri = Uri.joinPath(root, 'plots', 'foreshadowing.yaml')
    if (root.scheme === 'file' && !fs.existsSync(ledgerUri.fsPath)) {
      fs.mkdirSync(path.dirname(ledgerUri.fsPath), { recursive: true })
      fs.writeFileSync(ledgerUri.fsPath, 'items: []\n', 'utf8')
    }
    return commands.executeCommand('vscode.openWith', ledgerUri, ledgerViewType)
  }

  const readLedgerItemsForRoot = (rootPath: string) => {
    const openLedgerDoc = workspace.textDocuments.find(
      (d) => d.uri.scheme === 'file' && toPosixRelativePath(rootPath, d.uri.fsPath) === 'plots/foreshadowing.yaml',
    )
    if (openLedgerDoc) {
      return parseForeshadowingLedger(openLedgerDoc.getText(), 'plots/foreshadowing.yaml').items
    }
    const ledgerFile = path.join(rootPath, 'plots', 'foreshadowing.yaml')
    if (!fs.existsSync(ledgerFile)) return []
    try {
      return parseForeshadowingLedger(fs.readFileSync(ledgerFile, 'utf8'), 'plots/foreshadowing.yaml').items
    } catch {
      return []
    }
  }

  const openOutline = async (arg?: unknown) => {
    const root = await pickBookRoot(arg)
    if (!root || root.scheme !== 'file') {
      void window.showInformationMessage('请先打开本地书稿工作区文件夹。')
      return
    }
    const bk = bookKeyFor(root)
    const existing = outlinePanels.get(bk)
    if (existing) {
      existing.panel.reveal()
      existing.refresh()
      return
    }
    const rootPath = root.fsPath
    const bookIdx = bookIndices.get(rootPath)
    bookIdx.ensureInitialized()

    const panel = window.createWebviewPanel(
      'novelcraft.outline',
      `全书大纲 · ${path.basename(rootPath)}`,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] },
    )
    const web = panel.webview
    let disposed = false

    const buildOutlineState = (): OutlineState => ({
      bookTitle: path.basename(rootPath),
      rows: bookIdx.book.buildBookOutline(readLedgerItemsForRoot(rootPath)),
      entriesCount: bookIdx.getEntries().length,
    })

    const sendOutline = (notice?: string) => {
      if (disposed) return
      const event: HostEvent = { type: 'outlineState', state: buildOutlineState(), notice }
      void web.postMessage(event)
    }

    outlinePanels.set(bk, { panel, refresh: () => sendOutline() })

    const sub = web.onDidReceiveMessage(async (raw: unknown) => {
      if (!isViewEvent(raw) || disposed) return
      try {
        switch (raw.type) {
          case 'ready':
          case 'reload':
            bookIdx.syncFromDisk(false)
            sendOutline()
            break
          case 'openLedger':
            await openLedger(root)
            break
          case 'jump': {
            if (!raw.sourcePath) return
            const resolved = path.resolve(rootPath, ...normalizeBookPath(raw.sourcePath).split('/'))
            const rel = path.relative(rootPath, resolved)
            if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(resolved)) {
              sendOutline('未找到目标章节文件')
              return
            }
            const targetUri = Uri.file(resolved)
            const targetKey = targetUri.toString()
            jumps.set(targetKey, { line: raw.line, fromOffset: raw.fromOffset, toOffset: raw.toOffset })
            await openChapter(targetUri)
            for (const editor of chapterPanels.values()) if (editor.key === targetKey) editor.reveal()
            break
          }
          case 'outlineUpdateChapter': {
            const resolved = path.resolve(rootPath, ...normalizeBookPath(raw.sourcePath).split('/'))
            const rel = path.relative(rootPath, resolved)
            if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(resolved)) {
              sendOutline('未找到目标章节文件')
              return
            }
            const targetUri = Uri.file(resolved)
            const targetDoc = await workspace.openTextDocument(targetUri)
            const before = targetDoc.getText()
            const parsed = chapterFromText(
              before,
              stem(targetUri),
              targetDoc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n',
              normalizeBookPath(raw.sourcePath),
            )
            let updated: Chapter
            try {
              updated = patchChapterMeta(parsed, {
                title: raw.title,
                beat: raw.beat,
                pov: raw.pov,
                status: raw.status,
                storyTime: raw.storyTime,
                storyTimeLabel: raw.storyTimeLabel,
              })
            } catch (err) {
              sendOutline(err instanceof Error ? err.message : '当前章页首格式复杂，请切换到源码修改。')
              return
            }
            const after = withParagraphs(updated, parsed.paragraphs)
            const delta = patch(before, after)
            if (delta) {
              const edit = new vscode.WorkspaceEdit()
              edit.replace(
                targetUri,
                new vscode.Range(targetDoc.positionAt(delta.start), targetDoc.positionAt(delta.end)),
                delta.text,
              )
              if (!(await workspace.applyEdit(edit))) {
                sendOutline('章节元数据写入失败，请检查文件状态。')
                return
              }
              await targetDoc.save()
              bookIdx.syncChapterFile(normalizeBookPath(raw.sourcePath))
              chapters.refresh()
            }
            sendOutline('已无损更新章节大纲信息')
            break
          }
        }
      } catch {
        sendOutline('大纲操作未完成，请检查文件权限。')
      }
    })

    panel.onDidDispose(() => {
      disposed = true
      sub.dispose()
      outlinePanels.delete(bk)
    })

    web.html = html(await editorTemplate(), 'outline')
  }

  const openDataWorkbench = async (arg?: unknown, filterFile?: string) => {
    const root = await pickBookRoot(arg)
    if (!root || root.scheme !== 'file') {
      void window.showInformationMessage('请先打开本地书稿或研究工作区文件夹。')
      return
    }
    const bk = bookKeyFor(root)
    const existing = dataPanels.get(bk)
    if (existing && !filterFile) {
      existing.panel.reveal()
      existing.refresh()
      return
    }
    const rootPath = root.fsPath
    const bookIdx = bookIndices.get(rootPath)
    bookIdx.ensureInitialized()

    const panel = window.createWebviewPanel(
      'novelcraft.dataWorkbench',
      `实验数据工作台 · ${path.basename(rootPath)}`,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] },
    )
    const web = panel.webview
    let disposed = false

    const buildDataState = (): DataWorkbenchState => ({
      model: buildDataWorkbenchModel({
        bookTitle: path.basename(rootPath),
        entries: bookIdx.getEntries(),
        previewBranch: storyBranch(rootPath) ?? '',
        chapters: loadBookChaptersForTools(rootPath),
        filterFile,
      }),
      filterFile,
    })

    const sendData = (notice?: string) => {
      if (disposed) return
      const event: HostEvent = { type: 'dataWorkbenchState', state: buildDataState(), notice }
      void web.postMessage(event)
    }

    if (!filterFile) dataPanels.set(bk, { panel, refresh: sendData })

    const sub = web.onDidReceiveMessage(async (raw: unknown) => {
      if (!isViewEvent(raw) || disposed) return
      try {
        switch (raw.type) {
          case 'ready':
          case 'reload':
            bookIdx.syncFromDisk(false)
            sendData()
            break
          case 'openOutline':
            await openOutline(root)
            break
          case 'openLedger':
            await openLedger(root)
            break
          case 'openFile': {
            const resolved = path.resolve(rootPath, ...raw.path.split(/[\\/]/))
            const rel = path.relative(rootPath, resolved)
            if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(resolved)) {
              sendData('未找到目标文件或路径超出当前工作区。')
              return
            }
            const targetDoc = await workspace.openTextDocument(Uri.file(resolved))
            await window.showTextDocument(targetDoc, { viewColumn: vscode.ViewColumn.Beside, preview: true })
            break
          }
          case 'jump': {
            if (!raw.sourcePath) return
            const resolved = path.resolve(rootPath, ...normalizeBookPath(raw.sourcePath).split('/'))
            const rel = path.relative(rootPath, resolved)
            if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(resolved)) {
              sendData('未找到目标章节文件')
              return
            }
            const targetUri = Uri.file(resolved)
            const targetKey = targetUri.toString()
            jumps.set(targetKey, { line: raw.line, fromOffset: raw.fromOffset, toOffset: raw.toOffset })
            await openChapter(targetUri)
            for (const editor of chapterPanels.values()) if (editor.key === targetKey) editor.reveal()
            break
          }
          case 'syncDataUsage': {
            const res = await syncDataUsageInWorkspace(rootPath, bk, raw)
            sendData(res.message)
            break
          }
        }
      } catch {
        sendData('实验数据操作未完成，请检查文件权限。')
      }
    })

    panel.onDidDispose(() => {
      disposed = true
      sub.dispose()
      if (!filterFile && dataPanels.get(bk)?.panel === panel) dataPanels.delete(bk)
    })

    web.html = html(await editorTemplate(), 'data')
  }

  const tryOpenNativeSidebar = async (): Promise<{ opened: boolean; command?: string }> => {
    try {
      const available = await commands.getCommands(true)
      const hasPanel = available.includes(AGENT_PANEL_FOCUS_COMMAND)
      const hasChatFocus = available.includes(AGENT_CHAT_FOCUS_COMMAND)
      if (!hasPanel && !hasChatFocus) return { opened: false }
      let openedCommand: string | undefined
      if (hasPanel) {
        try {
          await commands.executeCommand(AGENT_PANEL_FOCUS_COMMAND)
          openedCommand = AGENT_PANEL_FOCUS_COMMAND
        } catch {
          // Fall through to chat focus command when available.
        }
      }
      if (hasChatFocus) {
        try {
          await commands.executeCommand(AGENT_CHAT_FOCUS_COMMAND)
          openedCommand = AGENT_CHAT_FOCUS_COMMAND
        } catch {
          // Keep panel focus result if already opened.
        }
      }
      return openedCommand ? { opened: true, command: openedCommand } : { opened: false }
    } catch {
      return { opened: false }
    }
  }

  const openChapter = async (arg?: unknown) => {
    const file = unwrapCommandUri(arg) ?? window.activeTextEditor?.document.uri
    if (file && /\.(md|markdown)$/i.test(file.path)) {
      const targetView = isEntityPath(file.path) ? entityViewType : chapterViewType
      return commands.executeCommand('vscode.openWith', file, targetView)
    }
    return commands.executeCommand('workbench.view.extension.novelcraft')
  }

  const openEntity = async (arg?: unknown) => {
    const file = unwrapCommandUri(arg) ?? window.activeTextEditor?.document.uri
    if (file?.path.toLowerCase().endsWith('.md')) {
      return commands.executeCommand('vscode.openWith', file, entityViewType)
    }
    return commands.executeCommand('workbench.view.extension.novelcraft')
  }

  const navigateBack = async (bookKey?: string): Promise<boolean> => {
    let idx = returnStack.length - 1
    if (bookKey) {
      while (idx >= 0 && returnStack[idx].bookKey !== bookKey) idx--
    }
    if (idx < 0) return false
    const [origin] = returnStack.splice(idx, 1)
    const key = origin.uri.toString()
    jumps.set(key, {
      line: origin.line,
      fromOffset: origin.fromOffset,
      toOffset: origin.toOffset,
    })
    await openChapter(origin.uri)
    for (const editor of chapterPanels.values()) {
      if (editor.key === key) editor.reveal()
    }
    broadcastReturnOrigin()
    return true
  }

  async function openResumeChapterForBook(rootUri: vscode.Uri) {
    if (rootUri.scheme !== 'file' || !fs.existsSync(rootUri.fsPath)) return
    const key = bookKeyFor(rootUri)
    const rec = readBookRegistry().find((r) => r.bookKey === key)
    if (rec?.lastChapterPath) {
      const candidate = path.resolve(rootUri.fsPath, ...normalizeBookPath(rec.lastChapterPath).split('/'))
      const rel = path.relative(rootUri.fsPath, candidate)
      if (!rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(candidate)) {
        await openChapter(Uri.file(candidate))
        return
      }
    }
    const catalog = bookIndices.get(rootUri.fsPath).getChapterCatalog()
    if (catalog.length > 0) {
      const firstPath = path.resolve(rootUri.fsPath, ...normalizeBookPath(catalog[0].sourcePath).split('/'))
      if (fs.existsSync(firstPath)) {
        await openChapter(Uri.file(firstPath))
      }
    }
  }

  const hasUnsavedOrActiveReview = (): boolean => {
    if (workspace.textDocuments.some((d) => d.isDirty)) return true
    for (const cp of chapterPanels.values()) {
      if (cp.hasActiveReview()) return true
    }
    return false
  }

  const resolveExampleBookSource = (): string | undefined => {
    const candidates = [
      path.resolve(context.extensionPath, '..', '..', '..', 'examples', '青云问道'),
      ...(workspace.workspaceFolders ?? []).map((f) => path.join(f.uri.fsPath, 'examples', '青云问道')),
    ]
    for (const dir of candidates) {
      if (isBookRootDir(dir)) return dir
    }
    return undefined
  }

  function configureFirstChapter(root: string, first?: FirstChapter) {
    if (!first || !authorProfile || authorProfile.revision !== first.revision) return
    const branch = storyBranch(root)
    if (branch && authorProfile.defaults.enableBookChecks)
      void context.globalState.update(proofSetting(root, branch), true)
    return authorProfile
  }
  function showFirstTip(profile?: typeof authorProfile) {
    if (profile?.defaults.showFirstChapterTips)
      window.setStatusBarMessage?.('墨枢 · 按 Esc 找回顶栏，选中文字可对读，F12 查看词条。', 12000)
  }

  const openBookWithMode = async (
    targetPath: string,
    mode: 'current' | 'new' | 'attach',
    first?: FirstChapter,
  ): Promise<void> => {
    const resolved = path.resolve(targetPath)
    if (!fs.existsSync(resolved)) return
    const targetUri = Uri.file(resolved)
    const meta = inspectBookMetadata(resolved)
    await saveBookRegistry(
      upsertBookRegistryRecord(readBookRegistry(), {
        rootPath: meta.rootPath,
        title: meta.title,
        subtitle: meta.subtitle,
        kind: meta.kind,
        isExample: meta.isExample,
        cachedBranch: meta.branch,
        lastOpenedAt: Date.now(),
      }),
    )

    if (mode === 'attach') {
      const folders = workspace.workspaceFolders ?? []
      const existing = folders.find((f) => bookKeyFor(f.uri) === meta.bookKey)
      if (!existing) {
        const added = workspace.updateWorkspaceFolders(folders.length, 0, {
          uri: targetUri,
          name: meta.title,
        })
        if (!added) {
          void window.showWarningMessage('未能将书稿并排挂载到当前窗口，请尝试在新窗口打开。')
          return
        }
      }
      setActiveBook(targetUri)
      void commands.executeCommand('workbench.view.extension.novelcraft')
      const firstProfile = configureFirstChapter(resolved, first)
      void openResumeChapterForBook(targetUri).then(() => {
        if (bookKeyFor(activeBookRoot) === meta.bookKey) showFirstTip(firstProfile)
      })
      void window.showInformationMessage(`已并排挂载并切换至「${meta.title}」`)
      return
    }

    if (mode === 'current' && hasUnsavedOrActiveReview()) {
      const choice = await window.showWarningMessage(
        `当前窗口有未保存文稿或尚未结束的审稿对比，直接切换到「${meta.title}」会中断当前现场。`,
        { modal: true },
        '在新窗口打开目标书稿（推荐）',
        '保存并在此窗口切换',
      )
      if (!choice) return
      if (choice.startsWith('在新窗口')) {
        await markPendingResumeBook(meta.bookKey, resolved, first)
        await commands.executeCommand('vscode.openFolder', targetUri, true)
        return
      }
      let saved = false
      try {
        saved = await workspace.saveAll(false)
      } catch {
        // Treat a rejected save exactly like a cancelled one.
      }
      if (!saved || workspace.textDocuments.some(doc => doc.isDirty)) {
        void window.showWarningMessage('仍有文稿未能保存，已留在当前窗口。请核对并保存后再切换。')
        return
      }
    }

    await markPendingResumeBook(meta.bookKey, resolved, first)
    await commands.executeCommand('vscode.openFolder', targetUri, mode === 'new')
  }

  const promptMissingBook = async (record: BookRegistryRecord): Promise<void> => {
    const choice = await window.showWarningMessage(
      `未找到书稿目录「${record.title}」：${record.rootPath}`,
      { modal: true },
      '重新定位目录…',
      '从列表移除',
    )
    if (choice === '从列表移除') {
      await saveBookRegistry(removeBookRegistryRecord(readBookRegistry(), record.bookKey))
      return
    }
    if (choice === '重新定位目录…') {
      const picked = await window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        openLabel: '选定新的书稿目录',
      })
      if (!picked?.[0] || picked[0].scheme !== 'file') return
      const newDir = picked[0].fsPath
      const meta = inspectBookMetadata(newDir)
      await saveBookRegistry(relocateBookRegistryRecord(readBookRegistry(), record.bookKey, newDir, meta))
      await openBookWithMode(newDir, 'current')
    }
  }

  function bookStarter(d: AuthorDefaults, template: BookTemplateKind, includeBrief: boolean) {
    return {
      persona: d.template === template ? d.persona : undefined, lightCardMode: d.lightCardMode, citationMode: d.citationMode,
      creativeMode: d.template === template ? d.creativeMode : template === 'academic' ? 'academic' as const : 'novel' as const,
      genres: d.genres, pov: d.pov, proseStyles: d.proseStyles, antiAi: d.antiAi, quoteStyle: d.paper.quoteStyle,
      tavern: d.tavern, disciplines: d.disciplines, academicStrictness: d.academicStrictness,
      brief: includeBrief ? d.brief : undefined,
    }
  }

  const initBookWizard = async (presetTemplate?: BookTemplateKind) => {
    const profile = authorProfile
    const defaults = profile?.defaults
    let template = presetTemplate
    if (!template) {
      const pickedTpl = await window.showQuickPick(
        [
          {
            label: '$(book) 长篇小说（空白工程）',
            description: '卷章、设定与伏笔台账' + (defaults?.autoGitCommitOnSnapshot === false ? ' · 本机快照' : ' · 独立 Git 主线'),
            template: 'novel' as BookTemplateKind,
          },
          {
            label: '$(mortar-board) 学术原典与实验考据（空白工程）',
            description: '多版本原典与实验指标' + (defaults?.autoGitCommitOnSnapshot === false ? ' · 本机快照' : ' · 独立 Git 主线'),
            template: 'academic' as BookTemplateKind,
          },
          {
            label: '$(repo-forked) 《青云问道》示例副本',
            description: '可自由试写的完整中文示例书（含独立 Git 主线）',
            template: 'example' as BookTemplateKind,
          },
        ].sort((a, b) => Number(b.template === defaults?.template) - Number(a.template === defaults?.template)),
        {
          placeHolder: '选择新建作品类型',
          title: '墨枢 · 新建书稿或学术考据项目',
        },
      )
      if (!pickedTpl) return
      template = pickedTpl.template
    }

    const defaultTitle = template === 'example' ? '青云问道-试写' : template === 'academic' ? '我的考据论文' : ''
    const title = await window.showInputBox({
      title: '墨枢 · 填写作品标题',
      prompt: '作品名称（同时用作新建子文件夹名）',
      value: defaultTitle,
      placeHolder: template === 'academic' ? '例如：先验统觉与物化考据' : '例如：沧海遗珠',
      validateInput: (s) => validBookName(s.trim()) ? undefined : '请输入可以用作文件夹名的标题，最多 100 个字符',
    })
    if (!title) return
    const cleanTitle = title.trim()
    if (!validBookName(cleanTitle)) return
    const preferred = readBookshelfRoot()
    const defaultParent = preferred ?? (activeBookRoot?.scheme === 'file' ? path.dirname(activeBookRoot.fsPath) : undefined)
    let parent: string | undefined
    if (preferred && (fs.existsSync(preferred) || storagePresets().some(p => path.relative(preferred, p.path) === ''))) {
      const result = await window.showQuickPick([
        { label: '$(new-folder) 在书柜中新建', description: path.join(preferred, cleanTitle), shelf: true },
        { label: '$(folder-opened) 另选位置…', shelf: false },
      ], { title: '墨枢 · 存放新书', placeHolder: '新书将有自己的文件夹和主线' })
      if (!result) return
      if (result.shelf) parent = preferred
    }
    const useChild = Boolean(parent)
    if (!parent) {
      const pickedDirs = await window.showOpenDialog({
        canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
        defaultUri: defaultParent && fs.existsSync(defaultParent) ? Uri.file(defaultParent) : undefined,
        openLabel: '选择存放位置（书柜目录或空文件夹）',
      })
      if (pickedDirs?.[0]?.scheme !== 'file') return
      parent = pickedDirs[0].fsPath
    }
    let targetDir: string
    try {
      targetDir = bookDestination(parent, cleanTitle, useChild)
    } catch (err) {
      void window.showErrorMessage(err instanceof Error && !('code' in err) ? err.message : '书柜位置不可用，请重新选择。')
      return
    }
    const brief = defaults?.brief
    const parts = prepareBookBrief(template, brief, defaults?.creativeMode === 'hybrid' && template === 'novel')
    let include = false
    if (parts.length) {
      const detail = parts.map(p => `${p.title} · ${p.file}\n${p.body}`).join('\n\n')
      const choice = await window.showInformationMessage(`为《${cleanTitle}》写入这些偏好？`,
        { modal: true, detail: detail + (defaults?.autoGitCommitOnSnapshot === false ? '\n\n这些文字会保存在新书中。' : '\n\n这些文字会进入新书的版本历史。') }, '写入新书', '本书不用')
      if (!choice) return
      include = choice === '写入新书'
    }
    try {
      if (targetDir !== bookDestination(parent, cleanTitle, useChild)) throw new Error()
      if (useChild && !fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true })
      if (useChild || path.relative(fs.realpathSync(parent), targetDir)) fs.mkdirSync(targetDir)
      const exampleSource = template === 'example' ? resolveExampleBookSource() : undefined
      const created = template === 'example' && exampleSource
        ? cloneBookDirectory(exampleSource, targetDir, cleanTitle)
        : initNovelProject(targetDir, cleanTitle, {
            template, initializeHistory: template === 'example' || defaults?.autoGitCommitOnSnapshot !== false,
            starter: defaults ? bookStarter(defaults, template, include) : undefined,
          })
      if (!created.history && (template === 'example' || defaults?.autoGitCommitOnSnapshot !== false)) {
        const choice = await window.showWarningMessage(created.message, {
          modal: true, detail: '书稿已保存到 ' + targetDir + '。独立主线尚未就绪，请检查本机 Git 与文件权限。可以先写作，稍后再通过书架打开。',
        }, '继续打开')
        if (choice !== '继续打开') return
      }
    } catch {
      void window.showErrorMessage('未能初始化书稿。请检查是否重名、位置可写并位于独立目录。')
      return
    }

    const meta = inspectBookMetadata(targetDir)
    await saveBookRegistry(
      upsertBookRegistryRecord(readBookRegistry(), {
        rootPath: meta.rootPath,
        title: meta.title,
        subtitle: meta.subtitle,
        kind: meta.kind,
        isExample: meta.isExample,
        cachedBranch: meta.branch,
        lastOpenedAt: Date.now(),
      }),
    )

    const first = profile && template !== 'example' ? { revision: profile.revision } : undefined
    const currentBooks = discoverWorkspaceBooks()
    if (currentBooks.length === 0 && !workspace.workspaceFolders?.length) {
      await openBookWithMode(targetDir, 'current', first)
      return
    }
    const modePick = await window.showQuickPick(
      [
        { label: '$(window) 在当前窗口打开', description: '切换工作区至新书（Git 与助手完全独立）', mode: 'current' as const },
        { label: '$(empty-window) 在新窗口打开', description: '保留当前书稿窗口，双书并行', mode: 'new' as const },
        { label: '$(add) 并排挂载到当前窗口（Attach）', description: '多根工作区同窗切换焦点，各自独立 Git', mode: 'attach' as const },
      ],
      {
        placeHolder: `已创建「${cleanTitle}」，选择打开方式`,
        title: '墨枢 · 打开新书稿',
      },
    )
    if (!modePick) return
    await openBookWithMode(targetDir, modePick.mode, first)
  }

  const cloneExampleBookWizard = async () => initBookWizard('example')

  const buildBookshelfState = (): BookshelfState => {
    const { active, all } = getBookScope()
    const activeKey = bookKeyFor(active)
    const mountedKeys = new Set(all.map((u) => bookKeyFor(u)))
    const wsFolders = workspace.workspaceFolders ?? []
    const wsFolderKeys = new Set(wsFolders.map((f) => bookKeyFor(f.uri)))
    const registry = readBookRegistry()
    const byKey = new Map(registry.map((r) => [r.bookKey, r]))
    const bookshelfRoot = readBookshelfRoot()
    const discoveredDirs =
      bookshelfRoot && fs.existsSync(bookshelfRoot) ? discoverBooksInDirectory(bookshelfRoot, 2) : []

    const cards: BookshelfCardItem[] = []
    const seen = new Set<string>()
    let missingCount = 0

    for (const uri of all) {
      if (uri.scheme !== 'file') continue
      const meta = syncBookMetadataForRoot(uri)
      if (!meta) continue
      seen.add(meta.bookKey)
      const saved = byKey.get(meta.bookKey)
      cards.push({
        bookKey: meta.bookKey,
        rootPath: meta.rootPath,
        title: meta.title,
        subtitle: meta.subtitle,
        kind: meta.kind,
        monogram: meta.monogram,
        accent: saved?.accent ?? defaultBookAccent(meta.bookKey, meta.kind),
        pinned: saved?.pinned ?? false,
        isActive: meta.bookKey === activeKey,
        isMounted: true,
        canDetach: wsFolderKeys.has(meta.bookKey) && wsFolders.length > 1,
        exists: true,
        isExample: meta.isExample,
        sharedParentGit: meta.sharedParentGit,
        branch: meta.branch,
        chapterCount: meta.chapterCount,
        wordCount: meta.wordCount,
        lastChapterTitle: saved?.lastChapterTitle,
        lastChapterPath: saved?.lastChapterPath,
        lastOpenedAt: saved?.lastOpenedAt ?? Date.now(),
      })
    }

    for (const r of registry) {
      if (seen.has(r.bookKey)) continue
      seen.add(r.bookKey)
      const exists = fs.existsSync(r.rootPath)
      if (!exists) missingCount++
      const monogram = (r.title.trim().match(/[\p{Script=Han}A-Za-z0-9]/u)?.[0] ?? '书').toUpperCase()
      cards.push({
        bookKey: r.bookKey,
        rootPath: r.rootPath,
        title: r.title,
        subtitle: r.subtitle,
        kind: r.kind,
        monogram,
        accent: r.accent ?? defaultBookAccent(r.bookKey, r.kind),
        pinned: r.pinned,
        isActive: false,
        isMounted: mountedKeys.has(r.bookKey),
        canDetach: false,
        exists,
        isExample: r.isExample,
        branch: r.cachedBranch,
        chapterCount: r.cachedChapterCount,
        wordCount: r.cachedWordCount,
        lastChapterTitle: r.lastChapterTitle,
        lastChapterPath: r.lastChapterPath,
        lastOpenedAt: r.lastOpenedAt,
      })
    }

    for (const dir of discoveredDirs) {
      const key = canonicalBookKey(dir)
      if (seen.has(key)) continue
      seen.add(key)
      const meta = inspectBookMetadata(dir)
      cards.push({
        bookKey: key,
        rootPath: meta.rootPath,
        title: meta.title,
        subtitle: meta.subtitle,
        kind: meta.kind,
        monogram: meta.monogram,
        accent: defaultBookAccent(key, meta.kind),
        pinned: false,
        isActive: false,
        isMounted: false,
        canDetach: false,
        exists: true,
        isExample: meta.isExample,
        sharedParentGit: meta.sharedParentGit,
        branch: meta.branch,
        lastOpenedAt: 0,
      })
    }

    cards.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      if (a.isMounted !== b.isMounted) return a.isMounted ? -1 : 1
      return b.lastOpenedAt - a.lastOpenedAt
    })

    return {
      books: cards,
      bookshelfRoot,
      mountedCount: all.length,
      missingCount,
    }
  }

  const openBookshelf = async () => {
    if (bookshelfPanel) {
      bookshelfPanel.panel.reveal()
      bookshelfPanel.refresh()
      return
    }
    const panel = window.createWebviewPanel(
      'novelcraft.bookshelf',
      '墨枢书架',
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] },
    )
    const web = panel.webview
    let disposed = false
    const sendBookshelf = (notice?: string) => {
      if (disposed) return
      const event: HostEvent = { type: 'bookshelfState', state: buildBookshelfState(), notice }
      void web.postMessage(event)
    }
    bookshelfPanel = { panel, refresh: sendBookshelf }

    const sub = web.onDidReceiveMessage(async (raw: unknown) => {
      if (!isViewEvent(raw) || disposed) return
      try {
        switch (raw.type) {
          case 'ready':
          case 'reload':
            sendBookshelf()
            break
          case 'openSetup': await openSetup(); break
          case 'bookshelfAction': {
            const targetKey = raw.bookKey ?? (raw.rootPath ? canonicalBookKey(raw.rootPath) : undefined)
            const targetPath =
              raw.rootPath ??
              (targetKey ? readBookRegistry().find((r) => r.bookKey === targetKey)?.rootPath : undefined)
            switch (raw.action) {
              case 'focus':
                if (targetPath && fs.existsSync(targetPath)) {
                  const uri = Uri.file(targetPath)
                  setActiveBook(uri)
                  await openResumeChapterForBook(uri)
                }
                break
              case 'openCurrent':
                if (targetPath) {
                  if (!fs.existsSync(targetPath)) {
                    const rec = readBookRegistry().find((r) => r.bookKey === canonicalBookKey(targetPath))
                    if (rec) await promptMissingBook(rec)
                    sendBookshelf()
                  } else {
                    await openBookWithMode(targetPath, 'current')
                  }
                }
                break
              case 'openNew':
                if (targetPath && fs.existsSync(targetPath)) {
                  await openBookWithMode(targetPath, 'new')
                }
                break
              case 'attach':
                if (targetPath && fs.existsSync(targetPath)) {
                  await openBookWithMode(targetPath, 'attach')
                  sendBookshelf('已并排挂载并切换焦点书稿')
                }
                break
              case 'detach':
                if (targetKey) {
                  const folders = workspace.workspaceFolders ?? []
                  const idx = folders.findIndex((f) => bookKeyFor(f.uri) === targetKey)
                  if (idx >= 0 && folders.length > 1) {
                    workspace.updateWorkspaceFolders(idx, 1)
                    setActiveBook(discoverWorkspaceBooks()[0])
                    sendBookshelf('已从当前窗口卸载挂载')
                  }
                }
                break
              case 'togglePin':
                if (targetPath) {
                  const key = canonicalBookKey(targetPath)
                  let records = readBookRegistry()
                  if (!records.some((r) => r.bookKey === key) && fs.existsSync(targetPath)) {
                    const meta = inspectBookMetadata(targetPath)
                    records = upsertBookRegistryRecord(records, {
                      rootPath: meta.rootPath,
                      title: meta.title,
                      subtitle: meta.subtitle,
                      kind: meta.kind,
                      isExample: meta.isExample,
                      pinned: true,
                      lastOpenedAt: Date.now(),
                    })
                  } else {
                    records = togglePinBookRegistryRecord(records, key)
                  }
                  await saveBookRegistry(records)
                  sendBookshelf('已更新置顶状态')
                }
                break
              case 'cycleAccent':
                if (targetPath) {
                  const key = canonicalBookKey(targetPath)
                  let records = readBookRegistry()
                  if (!records.some((r) => r.bookKey === key) && fs.existsSync(targetPath)) {
                    const meta = inspectBookMetadata(targetPath)
                    records = upsertBookRegistryRecord(records, {
                      rootPath: meta.rootPath,
                      title: meta.title,
                      subtitle: meta.subtitle,
                      kind: meta.kind,
                      isExample: meta.isExample,
                      lastOpenedAt: Date.now(),
                    })
                  }
                  records = cycleBookAccentRegistryRecord(records, key)
                  await saveBookRegistry(records)
                  sendBookshelf()
                }
                break
              case 'remove':
                if (targetKey) {
                  await saveBookRegistry(removeBookRegistryRecord(readBookRegistry(), targetKey))
                  sendBookshelf('已从书架列表移除（未删除磁盘文件）')
                }
                break
              case 'relocate': {
                const rec = targetKey ? readBookRegistry().find((r) => r.bookKey === targetKey) : undefined
                if (rec) await promptMissingBook(rec)
                sendBookshelf()
                break
              }
              case 'pruneMissing': {
                const pruned = pruneMissingBookRegistryRecords(readBookRegistry())
                await saveBookRegistry(pruned.records)
                sendBookshelf(
                  pruned.removedCount > 0 ? `已清理 ${pruned.removedCount} 条失效记录` : '没有需要清理的失效记录',
                )
                break
              }
              case 'initNovel':
                await initBookWizard('novel')
                sendBookshelf()
                break
              case 'initAcademic':
                await initBookWizard('academic')
                sendBookshelf()
                break
              case 'cloneExample':
                await cloneExampleBookWizard()
                sendBookshelf()
                break
              case 'importManuscript':
                await openSetup(false, true)
                sendBookshelf()
                break
              case 'openFolder': {
                const picked = await window.showOpenDialog({
                  canSelectFiles: false,
                  canSelectFolders: true,
                  canSelectMany: false,
                  defaultUri: readBookshelfRoot() && fs.existsSync(readBookshelfRoot()!) ? Uri.file(readBookshelfRoot()!) : undefined,
                  openLabel: '打开书稿文件夹',
                })
                if (picked?.[0]?.scheme === 'file') {
                  const dir = picked[0].fsPath
                  const modePick = await window.showQuickPick(
                    [
                      { label: '$(window) 在当前窗口打开', mode: 'current' as const },
                      { label: '$(empty-window) 在新窗口打开', mode: 'new' as const },
                      { label: '$(add) 并排挂载到当前窗口（Attach）', mode: 'attach' as const },
                    ],
                    { placeHolder: `选择如何打开「${path.basename(dir)}」` },
                  )
                  if (modePick) await openBookWithMode(dir, modePick.mode)
                  sendBookshelf()
                }
                break
              }
              case 'setShelfRoot': {
                const picked = await window.showOpenDialog({
                  canSelectFiles: false,
                  canSelectFolders: true,
                  canSelectMany: false,
                  defaultUri: readBookshelfRoot() && fs.existsSync(readBookshelfRoot()!) ? Uri.file(readBookshelfRoot()!) : undefined,
                  openLabel: '设为默认书柜目录',
                })
                if (picked?.[0]?.scheme === 'file') {
                  await saveBookshelfRoot(picked[0].fsPath, true)
                  sendBookshelf(`已设为默认书柜目录：${picked[0].fsPath}`)
                }
                break
              }
            }
            break
          }
        }
      } catch {
        sendBookshelf('书架操作未完成，请检查目录权限。')
      }
    })

    panel.onDidDispose(() => {
      disposed = true
      sub.dispose()
      if (bookshelfPanel?.panel === panel) bookshelfPanel = undefined
    })

    web.html = html(await editorTemplate(), 'bookshelf')
  }

  const openBookSwitcher = async (fromSetup = false) => {
    const qp = window.createQuickPick<
      vscode.QuickPickItem & {
        action?: 'setup' | 'tickets' | 'focus' | 'open' | 'init' | 'cloneExample' | 'importManuscript' | 'openFolder' | 'setShelf' | 'openBookshelf'
        rootPath?: string
        record?: BookRegistryRecord
        isMounted?: boolean
      }
    >()
    qp.title = '墨枢 · 切换或管理书稿'
    qp.placeholder = '搜索书名、类型或路径；回车切换，右侧按钮可新窗口打开 / 并排挂载 / 置顶'
    qp.matchOnDescription = true
    qp.matchOnDetail = true

    const btnNewWin: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('empty-window'), tooltip: '在新窗口打开' }
    const btnAttach: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('add'), tooltip: '并排挂载到当前窗口（Attach）' }
    const btnDetach: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('remove'), tooltip: '从当前窗口卸载挂载' }
    const btnPin: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('pin'), tooltip: '置顶书稿' }
    const btnUnpin: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('pinned'), tooltip: '取消置顶' }
    const btnRemove: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('close'), tooltip: '从最近列表移除' }

    const buildItems = () => {
      const { active, all } = getBookScope()
      const activeKey = bookKeyFor(active)
      const mountedKeys = new Set(all.map((u) => bookKeyFor(u)))
      const wsFolderCount = workspace.workspaceFolders?.length ?? 0

      const registry = readBookRegistry()
      const shelfRoot = readBookshelfRoot()
      const shelfDiscovered: string[] =
        shelfRoot && fs.existsSync(shelfRoot) ? discoverBooksInDirectory(shelfRoot, 2) : []

      const byKey = new Map(registry.map((r) => [r.bookKey, r]))
      const mountedItems: (typeof qp.items)[number][] = []
      for (const uri of all) {
        if (uri.scheme !== 'file') continue
        const meta = syncBookMetadataForRoot(uri)
        if (!meta) continue
        const saved = byKey.get(meta.bookKey)
        const isCurrent = meta.bookKey === activeKey
        const isDirectWsFolder = (workspace.workspaceFolders ?? []).some((f) => bookKeyFor(f.uri) === meta.bookKey)
        const buttons: vscode.QuickInputButton[] = [btnNewWin]
        if (isDirectWsFolder && wsFolderCount > 1) buttons.push(btnDetach)
        buttons.push(saved?.pinned ? btnUnpin : btnPin)
        const kindLabel = meta.kind === 'academic' ? '考据' : '小说'
        const branchTag = meta.sharedParentGit ? `${meta.branch} · 共享仓` : meta.branch
        mountedItems.push({
          label: `${isCurrent ? '$(check) ' : '$(book) '}${meta.title}`,
          description: `${kindLabel} · ${meta.wordCount.toLocaleString('zh-CN')} 字 · ${meta.chapterCount} 章 · ${branchTag}`,
          detail: meta.rootPath,
          action: 'focus',
          rootPath: meta.rootPath,
          record: saved,
          isMounted: true,
          buttons,
        })
      }

      const shelfExtras: BookRegistryRecord[] = []
      for (const dir of shelfDiscovered) {
        const key = canonicalBookKey(dir)
        if (mountedKeys.has(key) || byKey.has(key)) continue
        const meta = inspectBookMetadata(dir)
        shelfExtras.push({
          bookKey: key,
          rootPath: meta.rootPath,
          title: meta.title,
          subtitle: meta.subtitle,
          kind: meta.kind,
          pinned: false,
          isExample: meta.isExample,
          lastOpenedAt: 0,
          cachedBranch: meta.branch,
        })
      }

      const makeRecordItem = (r: BookRegistryRecord): (typeof qp.items)[number] => {
        const exists = fs.existsSync(r.rootPath)
        const kindLabel = r.kind === 'academic' ? '考据' : '小说'
        const statsParts = [kindLabel]
        if (typeof r.cachedWordCount === 'number' && r.cachedWordCount > 0) {
          statsParts.push(`${r.cachedWordCount.toLocaleString('zh-CN')} 字`)
        }
        if (r.lastChapterTitle) {
          statsParts.push(`上次：${r.lastChapterTitle}`)
        }
        if (!exists) statsParts.push('路径已变动')
        return {
          label: `${r.pinned ? '$(pinned) ' : exists ? '$(book) ' : '$(warning) '}${r.title}`,
          description: statsParts.join(' · '),
          detail: r.rootPath,
          action: 'open',
          rootPath: r.rootPath,
          record: r,
          isMounted: false,
          buttons: exists
            ? [btnNewWin, btnAttach, r.pinned ? btnUnpin : btnPin, btnRemove]
            : [btnRemove],
        }
      }

      const pinned = registry.filter((r) => r.pinned && !mountedKeys.has(r.bookKey))
      const recent = registry.filter((r) => !r.pinned && !mountedKeys.has(r.bookKey))

      const items: Array<(typeof qp.items)[number]> = []
      if (mountedItems.length > 0) {
        items.push({ label: '当前窗口已挂载', kind: vscode.QuickPickItemKind.Separator })
        items.push(...mountedItems)
      }
      if (pinned.length > 0) {
        items.push({ label: '置顶书稿', kind: vscode.QuickPickItemKind.Separator })
        items.push(...pinned.map(makeRecordItem))
      }
      if (recent.length > 0) {
        items.push({ label: '最近打开', kind: vscode.QuickPickItemKind.Separator })
        items.push(...recent.map(makeRecordItem))
      }
      if (shelfExtras.length > 0) {
        items.push({ label: `书柜发现（${path.basename(shelfRoot!)}）`, kind: vscode.QuickPickItemKind.Separator })
        items.push(...shelfExtras.map(makeRecordItem))
      }

      items.push({ label: '新建与管理', kind: vscode.QuickPickItemKind.Separator })
      items.push({
        label: '$(library) 打开墨枢书架管理台…',
        description: '卡片视图管理全部作品、色标、置顶与失效记录',
        action: 'openBookshelf',
      })
      items.push({
        label: '$(new-folder) 新建书稿或学术考据项目…',
        description: shelfRoot ? `默认位置：${shelfRoot}` : '选择空文件夹或书柜目录',
        action: 'init',
      })
      items.push({
        label: '$(repo-forked) 复制《青云问道》示例为独立书稿…',
        description: '剥离示例标记并建立独立 Git 主线',
        action: 'cloneExample',
      })
      items.push({
        label: '$(file-add) 导入旧稿为新书副本…',
        description: '预览编码与分章，生成标准目录，原件保持不变',
        action: 'importManuscript',
      })
      items.push({
        label: '$(folder-opened) 打开已有书稿文件夹…',
        description: '可选择当前窗口、新窗口或并排挂载',
        action: 'openFolder',
      })
      items.push({
        label: '$(library) 设置默认书柜目录…',
        description: shelfRoot ? `当前：${shelfRoot}` : '设置后自动发现其中的书稿',
        action: 'setShelf',
      })
      items.push({ label: '$(settings-gear) 写作设置与引导…', description: '纸面、书柜、写作偏好与助手', action: 'setup' })
      if (active) items.push({ label: '$(checklist) 本书后台工单…', description: '本机校对、收件与撤回', action: 'tickets' })
      if (fromSetup) {
        const index = items.findIndex(i => i.action === 'init')
        if (index >= 0) items.unshift(...items.splice(index, 1))
      }
      qp.items = items
    }

    buildItems()

    qp.onDidTriggerItemButton(async (e) => {
      const item = e.item
      const targetPath = item.rootPath
      if (!targetPath) return
      const key = canonicalBookKey(targetPath)

      if (e.button === btnPin || e.button === btnUnpin) {
        let records = readBookRegistry()
        if (!records.some((r) => r.bookKey === key)) {
          const meta = inspectBookMetadata(targetPath)
          records = upsertBookRegistryRecord(records, {
            rootPath: meta.rootPath,
            title: meta.title,
            subtitle: meta.subtitle,
            kind: meta.kind,
            isExample: meta.isExample,
            pinned: true,
            lastOpenedAt: Date.now(),
          })
        } else {
          records = togglePinBookRegistryRecord(records, key)
        }
        await saveBookRegistry(records)
        buildItems()
        return
      }
      if (e.button === btnRemove) {
        await saveBookRegistry(removeBookRegistryRecord(readBookRegistry(), key))
        buildItems()
        return
      }
      if (e.button === btnDetach) {
        const folders = workspace.workspaceFolders ?? []
        const idx = folders.findIndex((f) => bookKeyFor(f.uri) === key)
        if (idx >= 0 && folders.length > 1) {
          workspace.updateWorkspaceFolders(idx, 1)
          const remaining = discoverWorkspaceBooks()
          setActiveBook(remaining[0])
          buildItems()
        }
        return
      }
      if (e.button === btnNewWin) {
        qp.hide()
        await openBookWithMode(targetPath, 'new')
        return
      }
      if (e.button === btnAttach) {
        qp.hide()
        await openBookWithMode(targetPath, 'attach')
      }
    })

    qp.onDidAccept(async () => {
      const selected = qp.selectedItems[0]
      if (!selected) return
      qp.hide()
      switch (selected.action) {
        case 'setup': await openSetup(); break
        case 'tickets': await commands.executeCommand('novelcraft.backgroundTasks'); break
        case 'focus': {
          if (!selected.rootPath) return
          const targetUri = Uri.file(selected.rootPath)
          setActiveBook(targetUri)
          void openResumeChapterForBook(targetUri)
          break
        }
        case 'open': {
          if (!selected.rootPath) return
          if (!fs.existsSync(selected.rootPath)) {
            if (selected.record) await promptMissingBook(selected.record)
            return
          }
          await openBookWithMode(selected.rootPath, 'current')
          break
        }
        case 'init':
          await initBookWizard()
          break
        case 'openBookshelf':
          await openBookshelf()
          break
        case 'cloneExample':
          await cloneExampleBookWizard()
          break
        case 'importManuscript':
          await openSetup(false, true)
          break
        case 'openFolder': {
          const picked = await window.showOpenDialog({
            canSelectFiles: false,
            canSelectFolders: true,
            canSelectMany: false,
            defaultUri: readBookshelfRoot() && fs.existsSync(readBookshelfRoot()!) ? Uri.file(readBookshelfRoot()!) : undefined,
            openLabel: '打开书稿文件夹',
          })
          if (!picked?.[0] || picked[0].scheme !== 'file') return
          const dir = picked[0].fsPath
          if (!isBookRootDir(dir)) {
            const subBooks = discoverBooksInDirectory(dir, 2)
            if (subBooks.length === 0) {
              const confirm = await window.showInformationMessage(
                '所选目录暂未包含书稿结构，仍要作为工作区打开吗？',
                '仍要打开',
                '取消',
              )
              if (confirm !== '仍要打开') return
            }
          }
          const modePick = await window.showQuickPick(
            [
              { label: '$(window) 在当前窗口打开', mode: 'current' as const },
              { label: '$(empty-window) 在新窗口打开', mode: 'new' as const },
              { label: '$(add) 并排挂载到当前窗口（Attach）', mode: 'attach' as const },
            ],
            { placeHolder: `选择如何打开「${path.basename(dir)}」` },
          )
          if (!modePick) return
          await openBookWithMode(dir, modePick.mode)
          break
        }
        case 'setShelf': {
          const picked = await window.showOpenDialog({
            canSelectFiles: false,
            canSelectFolders: true,
            canSelectMany: false,
            defaultUri: readBookshelfRoot() && fs.existsSync(readBookshelfRoot()!) ? Uri.file(readBookshelfRoot()!) : undefined,
            openLabel: '设为默认书柜目录',
          })
          if (!picked?.[0] || picked[0].scheme !== 'file') return
          await saveBookshelfRoot(picked[0].fsPath, true)
          void window.showInformationMessage(`已将「${picked[0].fsPath}」设为默认书柜目录`)
          break
        }
      }
    })

    qp.onDidHide(() => qp.dispose())
    qp.show()
  }

  async function create() {
    const root = await pickBookRoot()
    if (!root) {
      void window.showInformationMessage('请先打开书稿或研究工作区文件夹。')
      return
    }
    const name = await window.showInputBox({
      prompt: '章节或文稿标题',
      validateInput: (s) =>
        !s.trim() || /[\\/:*?"<>|\u0000-\u001f]/.test(s) ? '请输入合法的标题' : undefined,
    })
    if (!name) return
    const base = Uri.joinPath(root, 'chapters')
    const uri = Uri.joinPath(base, name.trim() + '.md')
    const changes = new vscode.WorkspaceEdit()
    changes.createFile(uri, {
      overwrite: false,
      contents: Buffer.from('---\ntitle: ' + JSON.stringify(name.trim()) + '\nstatus: drafting\n---\n'),
    })
    try {
      await workspace.fs.createDirectory(base)
      if (await workspace.applyEdit(changes)) return openChapter(uri)
    } catch {}
    void window.showWarningMessage('未能新建章节，请检查是否重名或目录不可写。')
  }

  let template: Promise<string> | undefined
  const editorTemplate = () => template ??= loadUri(Uri.joinPath(context.extensionUri, 'dist', 'editor.html'))
  const pendingTasks = new Map<string, { id: string; branch: string; expires: number }>()
  const ticketStatus = window.createStatusBarItem(vscode.StatusBarAlignment.Left, 96)
  ticketStatus.command = 'novelcraft.backgroundTasks'
  const updateTicketStatus = (dir?: string, records?: RevisionTaskRecord[]) => {
    if (authorProfile?.defaults.notifyBadge === false) { ticketStatus.hide(); return }
    const rootDir = dir ?? (activeBookRoot?.scheme === 'file' ? activeBookRoot.fsPath : undefined)
    if (!rootDir || !isBookRootDir(rootDir)) { ticketStatus.hide(); return }
    const branch = storyBranch(rootDir)
    if (!branch) { ticketStatus.hide(); return }
    let list: RevisionTaskRecord[]
    try { list = records ?? listRevisionTaskRecords(rootDir) } catch { return }
    const pending = list.filter(t => t.background && t.branch === branch && t.status === 'pending_review').length
    const running = background.count(rootDir, branch)
    if (!running && !pending) { ticketStatus.hide(); return }
    const parts: string[] = []
    if (running > 0) parts.push(`$(sync~spin) 后台 ${running}`)
    if (pending > 0) parts.push(`$(bell-dot) 待审 ${pending}`)
    ticketStatus.text = parts.join(' · ')
    ticketStatus.tooltip = [
      running ? `后台队列执行/等待中：${running} 单` : '',
      pending ? `本书当前剧情线有 ${pending} 张待审阅候选` : '',
      '点击打开「本书后台工单」核对',
    ].filter(Boolean).join('\n')
    ticketStatus.show()
  }
  const cancelProofs = () => { for (const panel of chapterPanels.values()) panel.cancelProof() }
  // A receipt changes several files and also notifies us in-process. Read the
  // book's records once per burst, then give each webview only its own scope.
  const taskUpdates = new Map<string, ReturnType<typeof setTimeout>>()
  const refreshBookTasks = (dir: string) => {
    const key = canonicalBookKey(dir)
    if (taskUpdates.has(key)) return
    taskUpdates.set(key, setTimeout(() => {
      taskUpdates.delete(key)
      let records: RevisionTaskRecord[]
      try { records = listRevisionTaskRecords(dir) } catch { return } // Book may have been moved after the file event.
      if (key === bookKeyFor(activeBookRoot)) updateTicketStatus(dir, records)
      const editors = [...chapterPanels.values()].filter(editor => editor.bookKey === key)
      for (const editor of editors) editor.pushTasks(records)
    }, 40))
  }
  const background = new BackgroundQueue({
    allowed(dir, branch, route, manual) {
      if (!workspace.isTrusted || !authorStorage || bookKeyFor(activeBookRoot) !== canonicalBookKey(dir)) return false
      if (route === 'local') return manual === true || workOrders.enabled(dir, branch)
      if (authorProfile?.defaults.channel === 'offline' || authorProfile?.defaults.ticketPolicy === 'localOnly') return false
      if (route === 'subscription') return hasSubscription
      return cachedModelAvailable
    },
    changed: refreshBookTasks,
  })
  const imports = importWorkbench({
    active: () => activeBookRoot?.scheme === 'file' ? activeBookRoot.fsPath : undefined,
    profile: () => authorProfile, custom: resolveManualModelConfig, subscription: hasSubscription, queue: background,
    epoch: () => modelRevocationEpoch,
    changed: root => { bookIndices.get(root).syncFromDisk(true); entities.refresh() },
  })
  context.subscriptions.push(imports)
  const revokeSession = () => {
    imports.stop()
    consent.invalidate()
    background.revoke('custom')
    background.revoke('subscription')
    updateTicketStatus()
    void window.showInformationMessage('已撤销本窗口的后台授权并停止外发队列。已发送的材料无法收回。')
  }
  const inspectActiveChapter = async () => {
    for (const [panel, editor] of chapterPanels) {
      if (panel.active && editor.bookKey === bookKeyFor(activeBookRoot)) return editor.inspect()
    }
    void window.showInformationMessage('请先在墨枢中打开本书要巡检的章节。')
  }
  const workOrders = backgroundBook({
    inspect: inspectActiveChapter,
    revokeSession,
    sessionActive: () => consent.active || imports.running(),
    settings: context.globalState, queue: background, cancelProofs,
    active: () => activeBookRoot?.scheme === 'file' ? activeBookRoot.fsPath : undefined,
    async reveal(dir, task) {
      const uri = Uri.file(path.join(dir, ...task.sourcePath.split('/')))
      const key = uri.toString()
      pendingTasks.set(key, { id: task.id, branch: task.branch, expires: Date.now() + 30000 })
      try {
        await commands.executeCommand('vscode.openWith', uri, chapterViewType, { preview: false })
        for (const editor of chapterPanels.values()) if (editor.key === key) editor.reveal()
      } catch {
        pendingTasks.delete(key)
        void window.showInformationMessage('未能打开原章，请在书稿树中选择章节。')
      }
    },
  })
  context.subscriptions.push(background)
  context.subscriptions.push({ dispose() {
    for (const update of taskUpdates.values()) clearTimeout(update)
    taskUpdates.clear()
  } })
  if (context.secrets?.onDidChange) context.subscriptions.push(context.secrets.onDidChange(event => models.changed(event.key)))
  let activePanel: { panel: vscode.WebviewPanel; kind: SurfaceKind; bookKey: string } | undefined

  const readBookEntriesWithUris = async (
    root?: vscode.Uri,
  ): Promise<{ entry: Entry; uri: vscode.Uri }[]> => {
    if (!root) return []
    if (root.scheme === 'file') {
      const idx = bookIndices.get(root.fsPath)
      return idx.getEntries().map((entry) => ({
        entry,
        uri: entry.sourcePath ? Uri.joinPath(root, ...entry.sourcePath.split('/')) : root,
      }))
    }
    return readVirtualEntries(root)
  }

  const chapterProvider: vscode.CustomTextEditorProvider = {
    async resolveCustomTextEditor(doc, panel) {
      const web = panel.webview
      web.options = { enableScripts: true, localResourceRoots: [] }
      const root = rootFor(doc.uri)
      const isLocal = root?.scheme === 'file' && doc.uri.scheme === 'file'
      const rootPath = isLocal ? root.fsPath : undefined
      let modelRequest: AbortController | undefined
      let confirmingBackground = false
      const agentAvailable = await commands.getCommands(true).then(ids =>
        ids.includes(AGENT_PANEL_FOCUS_COMMAND) || ids.includes(AGENT_CHAT_FOCUS_COMMAND), () => false)
      const currentBookKey = bookKeyFor(root)
      let renamePreview: string | undefined
      const bookIdx = rootPath ? bookIndices.get(rootPath) : undefined
      const docRelPath = rootPath ? toPosixRelativePath(rootPath, doc.uri.fsPath) : undefined
      const post = (event: HostEvent) => web.postMessage(event)

      if (bookIdx && docRelPath) {
        bookIdx.ensureInitialized()
        bookIdx.syncChapterBuffer(docRelPath, doc.getText())
      }

      let expected: string | undefined
      let manualUpdate=false
      let manualSinceSave=true
      let savedVersion:number|undefined
      let disposed = false
      let serial = 0
      let lastSyncedText = doc.getText()
      let diskCleanText = (() => {
        if (isLocal && fs.existsSync(doc.uri.fsPath)) {
          try {
            return fs.readFileSync(doc.uri.fsPath, 'utf8')
          } catch {}
        }
        return lastSyncedText
      })()
      let activeBaseline: ReviewBaseline | undefined
      let activeRecovery: RecoveryDraft | undefined
      let recoveryTimer: ReturnType<typeof setTimeout> | undefined
      const chapterLinter = new IncrementalChapterLinter()

      const parseDoc = (rawText = doc.getText()): Chapter =>
        chapterFromText(
          rawText,
          stem(doc.uri),
          doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n',
          docRelPath,
        )

      let layout = parseDoc()
      let recoveryScope = rootPath && layout.sourcePath ? chapterScope(rootPath, layout.sourcePath) : undefined
      let legacyRecovery = false
      let branchPaused = false
      function sameBranch() {
        if (!rootPath || !recoveryScope) return true
        if (!branchPaused && storyBranch(rootPath) === recoveryScope.branch) return true
        if (!branchPaused) {
          branchPaused = true
          if (currentBookKey === bookKeyFor(activeBookRoot)) consent.invalidate()
          if (recoveryTimer) clearTimeout(recoveryTimer)
          void post({ type: 'conflict' })
          void post({ type: 'notice', text: '剧情线已变化，已暂停同步。请先导出未保存内容，再重新载入。' })
        }
        return false
      }

      function currentProposals() {
        if (!rootPath || !recoveryScope) return []
        const taskId = linkedTask(rootPath, recoveryScope)
        if (taskId) return loadChapterProposals(rootPath, taskId)
        return []
      }

      function readLocalState() {
        if (!rootPath) return
        const currentCh = parseDoc()
        const cached = readCachedBaseline(rootPath, currentCh.id, recoveryScope)
        if (cached && cached !== lastSyncedText) {
          const baseCh = parseDoc(cached)
          const diffCheck = computeProseDiff(currentCh.id, baseCh.paragraphs, currentCh.paragraphs)
          if (diffCheck.stats.totalHunks > 0) {
            activeBaseline = {
              id: 'cached-pre-ai',
              label: '改前基线',
              timestamp: new Date().toISOString(),
              paragraphs: baseCh.paragraphs,
              proposals: currentProposals(),
            }
          }
        }
        let existingRecovery = readRecoveryDraft(rootPath, currentCh.id, recoveryScope)
        if (recoveryScope?.branch === 'main') {
          existingRecovery ??= migrateLegacyDraft(rootPath, currentCh.id, recoveryScope)
          legacyRecovery = readRecoveryDraft(rootPath, currentCh.id)?.sourcePath === recoveryScope.sourcePath
        }
        if (existingRecovery && hasRecoveryDifference(existingRecovery, lastSyncedText)) {
          activeRecovery = { ...existingRecovery, fallbackTitle: stem(doc.uri) }
        }
      }

      readLocalState()

      function updateStatusBar() {
        if (!panel.active || disposed) return
        activePanel = { panel, kind: 'chapter', bookKey: currentBookKey }
        const cur = parseDoc()
        if (root && currentBookKey !== bookKeyFor(activeBookRoot)) {
          setActiveBook(root)
        }
        if (root && docRelPath) {
          persistLastChapter(root, docRelPath, cur.title)
        }
        const stats = computeWordStats(cur.paragraphs)
        status.text = `$(book) 本章 ${stats.hanChars.toLocaleString('zh-CN')} 字`
        status.tooltip = [
          `纯汉字：${stats.hanChars.toLocaleString('zh-CN')} 字`,
          `含标点与外文词：${stats.platformChars.toLocaleString('zh-CN')}`,
          `对话占比：${Math.round(stats.dialogueRatio * 100)}%`,
          `预计阅读：约 ${stats.readingMinutes} 分钟`,
        ].join('\n')
        status.show()
      }

      const loadEntriesSafe = async () => {
        try {
          return await readBookEntriesWithUris(root)
        } catch {
          void post({ type: 'notice', text: '部分设定或数据文件未能读取，请检查目录格式。' })
          return []
        }
      }

      let definitions = await loadEntriesSafe()
      let index = definitions.map((d) => d.entry)

      const loadLedgerItemsSafe = () => {
        if (!rootPath) return []
        const file = path.join(rootPath, 'plots', 'foreshadowing.yaml')
        if (!fs.existsSync(file)) return []
        try {
          const open = workspace.textDocuments.find(d => d.uri.toString() === Uri.file(file).toString())
          return parseForeshadowingLedger(open?.getText() ?? fs.readFileSync(file, 'utf8'), 'plots/foreshadowing.yaml').items
        } catch {
          return []
        }
      }

      const chapterTimelineInputs = (ch: Chapter) => {
        if (!rootPath) return [ch]
        try {
          const idxStore = bookIndices.get(rootPath)
          idxStore.syncFromDisk(false)
          const rows = idxStore.book.buildBookOutline([])
          if (rows.length === 0) return [ch]
          return rows.map((r) =>
            r.sourcePath === ch.sourcePath
              ? ch
              : {
                  id: r.id,
                  title: r.title,
                  storyTime: r.storyTime,
                  storyTimeLabel: r.storyTimeLabel,
                  sourcePath: r.sourcePath,
                  pov: r.pov || undefined,
                },
          )
        } catch {
          return [ch]
        }
      }

      function computeDiagnostics(ch: Chapter) {
        const lexicon = rootPath ? loadLexiconConfig(rootPath) : {}
        const baseDiags = chapterLinter.lint(ch, index, lexicon)
        const timelineDiags = lintChapterTimeline(ch, {
          allChapters: chapterTimelineInputs(ch),
          entries: index,
          foreshadowingItems: loadLedgerItemsSafe(),
          currentBranch: rootPath ? storyBranch(rootPath) : 'main',
        })
        return [...baseDiags, ...timelineDiags]
      }

      function buildParallelSources(ch: Chapter): ParallelSource[] {
        const sources: ParallelSource[] = []
        if (activeBaseline) {
          sources.push({
            id: `baseline:${activeBaseline.id}`,
            kind: 'snapshot',
            label: activeBaseline.label,
            detail: '当前未定稿基线对照',
            paragraphs: activeBaseline.paragraphs,
          })
        }
        if (rootPath) {
          for (const b of listBranches(rootPath)) {
            if (b.current) continue
            const raw = readFileAtBranch(rootPath, b.name, doc.uri.fsPath)
            if (raw !== null) {
              const otherCh = parseDoc(raw)
              sources.push({
                id: `branch:${b.name}`,
                kind: 'branch',
                label: b.displayName,
                detail: b.description ?? b.name,
                paragraphs: otherCh.paragraphs,
              })
            }
          }
          for (const snap of listChapterSnapshots(rootPath, ch.id, recoveryScope).slice(0, 5)) {
            const raw = readSnapshotContent(rootPath, snap.ref)
            if (raw !== null) {
              const snapCh = parseDoc(raw)
              sources.push({
                id: `snap:${snap.id}`,
                kind: 'snapshot',
                label: snap.label,
                detail: snap.timestamp,
                paragraphs: snapCh.paragraphs,
              })
            }
          }
        }
        for (const e of index) {
          if (e.variants && e.variants.length >= 2) {
            sources.push({
              id: `variant:${e.id ?? e.name}`,
              kind: 'variant',
              leftLabel: `${e.name} · ${e.variants[0].label}`,
              label: `${e.name}（${e.variants[0].label} ⇄ ${e.variants[1].label}）`,
              detail: e.originalTerm ?? e.summary,
              leftParagraphs: e.variants[0].text.split(/\n{2,}|\n/),
              paragraphs: e.variants[1].text.split(/\n{2,}|\n/),
              readOnly: true,
            })
          }
        }
        return sources
      }

      const uriKey = doc.uri.toString()
      const reveal = () => {
        const order = pendingTasks.get(uriKey)
        if (order && panel.active) {
          pendingTasks.delete(uriKey)
          if (order.branch === recoveryScope?.branch && order.expires > Date.now()) {
            pushTasks()
            void post({ type: 'chapterCommand', command: 'chapterTasks', taskId: order.id })
            return
          }
        }
        const target = jumps.get(uriKey)
        if (!target || !panel.active) return
        jumps.delete(uriKey)
        void post({
          type: 'jump',
          line: target.line,
          fromOffset: target.fromOffset,
          toOffset: target.toOffset,
          reviseQuote:target.branch===recoveryScope?.branch?target.reviseQuote:undefined,
          returnOrigin: topReturnOrigin(currentBookKey),
        })
      }
      const pushOrigin = () => {
        if (!disposed) void post({ type: 'returnOrigin', origin: topReturnOrigin(currentBookKey) })
      }
      const pushActivity = () => {
        if (!disposed && rootPath) {
          void post({ type: 'agentActivity', activity: readAgentActivity(rootPath) })
        }
      }
      const scopedTasks = (records?: RevisionTaskRecord[]) => {
        if (!rootPath || !recoveryScope) return []
        return (records ?? listRevisionTaskRecords(rootPath)).filter((t) =>
          isTaskMatchingScope(t, { sourcePath: recoveryScope!.sourcePath, branch: recoveryScope!.branch }),
        ).map(t => background.describe(t))
      }
      function verifiedPack(materials:Materials | undefined,selectionText:string,chapters?:Chapter[], frozen?: Chapter) {
        if (!materials || !rootPath || !recoveryScope || !sameBranch()) return
        let liveEntries = index
        if (bookIdx) {
          bookIdx.syncEntitiesFromDisk(true)
          resyncOpenBuffers(rootPath, true)
          liveEntries = bookIdx.getEntries()
        }
        const pack = assembleContextPack({
          chapter:frozen ?? parseDoc(), allChapters:chapters ?? loadBookChaptersForTools(rootPath,true),
          entries:liveEntries, foreshadowingItems:loadLedgerItemsSafe(),currentBranch:recoveryScope.branch,
          styleGuide:loadStyleGuide(rootPath),selectionText,budgetTokens:authorProfile?.defaults.tokenBudget ?? 4800,selection:materials.selection,
        })
        if (materials.selection.trace && pack.sections.filter(s=>s.id.startsWith('trace-')).length!==
          materials.selection.trace.passages.length) return
        return pack.markdown === materials.markdown ? pack : undefined
      }
      function validMaterials(materials:Materials | undefined,selectionText:string,chapters?:Chapter[]) {
        return !materials || !!verifiedPack(materials,selectionText,chapters)
      }
      let reading: ReturnType<typeof beginReading> | undefined
      // Applying consumes the write permission, even when a target becomes
      // read-only. Keep only the visible page so a manual draft can still be stashed.
      let draftPage: Extract<ReadingResult, {status:'ready'}> | undefined
      async function handleReading(request: ReadingRequest): Promise<ReadingResult> {
        if (request.action !== 'apply' && request.action !== 'undo') return runReading(request)
        const active = reading?.result
        const src = request.action === 'undo' ? request.source
          : active?.status === 'ready' && active.session === request.session
            ? active.passages[request.index]?.source : undefined
        if (!rootPath || !src) return { status:'stale' }
        const file = path.resolve(rootPath, ...normalizeBookPath(src).split('/'))
        const lockKey = process.platform === 'win32' ? file.toLowerCase() : file
        if (readingWrites.has(lockKey)) return { status:'stale' }
        readingWrites.add(lockKey)
        try {
          return await runReading(request)
        } finally {
          readingWrites.delete(lockKey)
        }
      }
      async function runReading(request: ReadingRequest): Promise<ReadingResult> {
        if (!rootPath || !recoveryScope) return { status:'readonly' }
        if (!sameBranch() || expected !== undefined) return { status:'stale' }
        const root = rootPath
        const isWin = process.platform === 'win32'
        const book = () => {
          const chapters = loadBookChaptersForTools(root,true)
          return {
            chapters, branch:storyBranch(root) ?? '', tasks:scopedTasks(),
            valid:(task:RevisionTaskRecord) => validMaterials(task.materials,task.selectionText,chapters),
            version:(source:string) => {
              const want = isWin ? normalizeBookPath(source).toLowerCase() : normalizeBookPath(source)
              return workspace.textDocuments.find((d) => {
                if (d.uri.scheme !== 'file') return false
                const rel = normalizeBookPath(toPosixRelativePath(root, d.uri.fsPath))
                return (isWin ? rel.toLowerCase() : rel) === want
              })?.version
            },
          }
        }
        const digest = (s:string) => createHash('sha256').update(s).digest('hex')
        const checkSingleOp = (ch: Chapter, branchName: string,
          undoable: Extract<ReadingResult, {status:'checked'}>['undoable']): string | undefined => {
          if (!ch.sourcePath) return undefined
          const key = 'reading-op:'+JSON.stringify([currentBookKey,branchName,ch.sourcePath])
          const op = context.workspaceState.get<{id?:string;before:string;after:string;verified?:boolean;undone?:boolean;undo?:ReadingUndoRecord}>(key)
          if (!op) return undefined
          if (op.verified && !op.undone && op.undo?.source === ch.sourcePath && op.id) {
            undoable.push({source:ch.sourcePath, title:ch.title, operation:op.id})
          }
          const result = digest(withParagraphs(ch,ch.paragraphs))
          if (result === op.after) {
            if (!op.verified) return ch.title+' · 内容已一致，来源未确认'
            const want = isWin ? normalizeBookPath(ch.sourcePath).toLowerCase() : normalizeBookPath(ch.sourcePath)
            const openDoc = workspace.textDocuments.find((d) => {
              if (d.uri.scheme !== 'file') return false
              const rel = normalizeBookPath(toPosixRelativePath(root, d.uri.fsPath))
              return (isWin ? rel.toLowerCase() : rel) === want
            })
            let diskMatches = false
            try {
              const abs = path.resolve(root, ...normalizeBookPath(ch.sourcePath).split('/'))
              const diskRaw = fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '')
              diskMatches = digest(diskRaw) === op.after
            } catch {
              diskMatches = false
            }
            const message = op.undone
              ? !openDoc?.isDirty && diskMatches
                ? '已撤销并保存，磁盘与编辑器一致'
                : '已撤销到编辑器，尚未保存'
              : !openDoc?.isDirty && diskMatches
                ? '已保存，磁盘与编辑器一致'
                : '已应用到编辑器，尚未保存'
            return ch.title+' · '+message
          }
          const message = result === op.before ? '现稿与操作前相同' : '现稿另有变化，请对照原文'
          return ch.title+' · '+message
        }
        if (request.action === 'find') {
          reading = undefined
          draftPage = undefined
          reading = beginReading(book(),request,randomBytes(16).toString('hex'))
          if (reading.result.status === 'ready') draftPage = reading.result
          return reading.result
        }
        if (request.action === 'check') {
          const current = book()
          const reports:string[] = []
          const undoable: Extract<ReadingResult,{status:'checked'}>['undoable'] = []
          for (const ch of current.chapters) {
            const line = checkSingleOp(ch, current.branch, undoable)
            if (line) reports.push(line)
          }
          return {status:'checked',undoable,report:reports.join('\n') || '没有可核对的操作。'}
        }
        const stashKey = 'reading:'+JSON.stringify([currentBookKey,recoveryScope.branch])
        if (request.action === 'clear') {
          await context.workspaceState.update(stashKey,undefined)
          return {status:'cleared'}
        }
        if (request.action === 'restore') {
          const stored = context.workspaceState.get<{source:string;text:string;draft:string}>(stashKey)
          return stored ? {status:'restored',...stored} : {status:'empty'}
        }
        if (request.action === 'undo' || request.action === 'inspectUndo') {
          const opKey = 'reading-op:'+JSON.stringify([currentBookKey,recoveryScope.branch,request.source])
          const op = context.workspaceState.get<{id?:string;before:string;after:string;verified?:boolean;undo?:ReadingUndoRecord}>(opKey)
          if (!op?.verified || !op.undo || op.undo.source !== request.source ||
              !op.id || op.id !== request.operation) return { status:'stale' }
          const file = path.resolve(root, ...normalizeBookPath(op.undo.source).split('/'))
          let target: vscode.TextDocument
          try {
            if (
              !isWorkspaceChapter(root, op.undo.source) ||
              !(fs.statSync(file).mode & 0o200)
            ) return { status:'readonly' }
          } catch (err) {
            const code = (err as NodeJS.ErrnoException | undefined)?.code
            if (code === 'ENOENT' || code === 'ENOTDIR') return { status:'stale' }
            return { status:'readonly' }
          }
          try {
            target = await workspace.openTextDocument(vscode.Uri.file(file))
          } catch {
            return { status:'stale' }
          }
          if (disposed || !sameBranch() || target.isClosed || expected !== undefined) return { status:'stale' }
          if (unsafeLineEndings(file)) return { status:'line_endings' }
          const curChapter = chapterFromText(
            target.getText(),
            path.posix.basename(op.undo.source, '.md'),
            target.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n',
            op.undo.source,
          )
          const currentOp = context.workspaceState.get<{id?:string;verified?:boolean;undo?:ReadingUndoRecord}>(opKey)
          if (currentOp?.id !== op.id || !currentOp.verified || !currentOp.undo) return { status:'stale' }
          const plan = planSafeReadingUndo(curChapter, op.undo, digest(target.getText()) === op.after)
          if (!plan.ok) {
            return {
              status:'undo_conflict',
              compare:{
                source:op.undo.source,
                title:curChapter.title,
                original:op.undo.original,
                applied:op.undo.applied,
                current:plan.current,
              },
            }
          }
          if (request.action === 'inspectUndo') {
            return {status:'undo_preview',source:op.undo.source,operation:op.id,
              title:curChapter.title,original:op.undo.original,applied:op.undo.applied}
          }
          const change = new vscode.WorkspaceEdit()
          change.replace(target.uri,new vscode.Range(target.positionAt(plan.edit.start),target.positionAt(plan.edit.end)),plan.edit.insert)
          const key = target.uri.toString()
          internalRenameUris.add(key)
          try {
            let applied: boolean
            try {
              applied = await workspace.applyEdit(change)
            } catch {
              return { status:'unknown' }
            }
            if (!applied) {
              if (!target.isClosed && target.getText() === plan.edit.before) return { status:'readonly' }
              return { status:'unknown' }
            }
            if (target.isClosed || target.getText() !== plan.edit.after || !sameBranch()) return { status:'unknown' }
            await context.workspaceState.update(opKey, {
              id: op.id,
              before: op.after,
              after: digest(plan.edit.after),
              verified: true,
              undone: true,
            })
            return { status:'undone' }
          } finally {
            internalRenameUris.delete(key)
          }
        }
        if (request.action === 'role') {
          if (!reading || !bookIdx) return {status:'stale'}
          bookIdx.syncFromDisk(true)
          resyncOpenBuffers(root)
          return reading.role(book(),request,bookIdx.getEntries())
        }
        if (request.action === 'stash') {
          const hit = draftPage?.session === request.session && draftPage.passages[request.index]
          if (!hit) return {status:'stale'}
          await context.workspaceState.update(stashKey,{source:hit.source,text:hit.text,draft:request.draft})
          return {status:'stashed'}
        }
        if (request.action !== 'apply') return {status:'offline'}
        const active = reading
        if (!active || active.result.status !== 'ready' || active.result.session !== request.session) return { status:'stale' }
        const hit = active.result.passages[request.index]
        if (!hit) return { status:'stale' }
        reading = undefined
        const file = path.resolve(root, ...normalizeBookPath(hit.source).split('/'))
        let target: vscode.TextDocument
        try {
          if (
            !isWorkspaceChapter(root, hit.source) ||
            !(fs.statSync(file).mode & 0o200)
          ) return { status:'readonly' }
        } catch (err) {
          const code = (err as NodeJS.ErrnoException | undefined)?.code
          if (code === 'ENOENT' || code === 'ENOTDIR') return { status:'stale' }
          return { status:'readonly' }
        }
        try {
          target = await workspace.openTextDocument(vscode.Uri.file(file))
        } catch {
          return { status:'stale' }
        }
        if (disposed || !sameBranch() || target.isClosed || expected !== undefined || reading) return { status:'stale' }
        if (unsafeLineEndings(file)) return { status:'line_endings' }
        const edit = active.prepare(book(),request)
        if (!edit || target.getText() !== edit.before) return { status:'stale' }
        const opKey = 'reading-op:'+JSON.stringify([currentBookKey,recoveryScope.branch,hit.source])
        const prevOp = context.workspaceState.get<{id?:string;before:string;after:string;verified?:boolean}>(opKey)
        const op = {id:request.session,before:digest(edit.before),after:digest(edit.after)}
        await context.workspaceState.update(opKey,op)
        if (disposed || !sameBranch() || target.isClosed || target.getText() !== edit.before ||
            reading || !active.unchanged(book()) || unsafeLineEndings(file)) {
          await context.workspaceState.update(opKey,prevOp)
          return {status:'stale'}
        }
        const change = new vscode.WorkspaceEdit()
        change.replace(target.uri,new vscode.Range(target.positionAt(edit.start),target.positionAt(edit.end)),edit.insert)
        // Keep the document open and submit synchronously after revalidation. Never save the author's other edits.
        const key = target.uri.toString()
        internalRenameUris.add(key)
        try {
          let applied: boolean
          try {
            applied = await workspace.applyEdit(change)
          } catch {
            return { status:'unknown' }
          }
          if (!applied) {
            if (!target.isClosed && target.getText() === edit.before) {
              await context.workspaceState.update(opKey,prevOp)
              return { status:'readonly' }
            }
            return { status:'unknown' }
          }
          if (target.isClosed || target.getText() !== edit.after || !sameBranch()) return { status:'unknown' }
          if (edit.task) {
            updateRevisionTaskStatus(root,edit.task.id,'completed',undefined,edit.task.receiptVersion ?? edit.task.receiptVerifiedAt ?? '')
            if (edit.task.resultParagraphs && hit.candidate!==request.replacement) {
              evidence?.learn(edit.task.resultParagraphs,edit.chapter.paragraphs,hit.source,'edited')
            }
            pushTasks()
          }
          const undoRecord = readingUndoRecord(edit, hit)
          await context.workspaceState.update(opKey,{...op,verified:true,undo:undoRecord})
          return { status:'applied' }
        } finally {
          internalRenameUris.delete(key)
        }
      }
      const pushTasks = (records?: RevisionTaskRecord[]) => {
        if (!disposed && rootPath && sameBranch()) {
          void post({ type: 'tasks', tasks: scopedTasks(records) })
        }
      }
      const docHistory = getDocHistory(doc, recoveryScope?.branch)
      const pushHistory = () => {
        if (!disposed) {
          void post({ type: 'historyState', ...docHistoryFlags(docHistory) })
        }
      }
      const paths = new Map<string, vscode.Uri>()
      let loadId = 0
      async function sendBook() {
        if (!root || !rootPath) {
          void post({ type: 'book', chapters: [parseDoc()] })
          return
        }
        const request = ++loadId
        const files = await chapterFilesFor(root)
        files.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN', { numeric: true }))
        const locations = new Map<string, vscode.Uri>()
        const duplicate = new Set<string>()
        const list: ChapterSummary[] = []
        const openDocs = new Map(workspace.textDocuments.map((d) => [d.uri.toString(), d]))
        for (let i = 0; i < files.length; i += 12) {
          if (disposed || request !== loadId) return
          const batch = await Promise.all(
            files.slice(i, i + 12).map(async (file) => {
              const text = openDocs.get(file.toString())?.getText() ?? (await loadUri(file))
              const rel = toPosixRelativePath(rootPath, file.fsPath)
              const { id, order, title, beat, summary, paragraphs, refLinks, sourcePath, storyTime, storyTimeLabel, pov } =
                chapterFromText(text, stem(file), '\n', rel)
              if (locations.has(id)) duplicate.add(id)
              locations.set(id, file)
              return { id, order, title, beat, summary, paragraphs, refLinks, sourcePath, storyTime, storyTimeLabel, pov }
            }),
          )
          list.push(...batch)
        }
        if (disposed || request !== loadId) return
        paths.clear()
        for (const [id, uri] of locations) if (!duplicate.has(id)) paths.set(id, uri)
        void post({ type: 'book', chapters: list })
      }

      let cachedSources: { id: string; sources: ParallelSource[]; branch: string } | undefined
      const sessionKeyFor = (ch: Chapter, branch: string) =>
        JSON.stringify([uriKey, recoveryScope?.branch ?? branch, ch.id])

      function buildState(ch: Chapter, reuse = false): DocumentState {
        if (!reuse || cachedSources?.id !== ch.id) {
          const branches = rootPath ? listBranches(rootPath) : []
          const curBranchInfo = branches.find((b) => b.current)
          const branchLabel = curBranchInfo
            ? curBranchInfo.isMain
              ? curBranchInfo.displayName
              : `${curBranchInfo.displayName} (${curBranchInfo.name})`
            : '主线'
          cachedSources = {
            id: ch.id,
            branch: branchLabel,
            sources: buildParallelSources(ch),
          }
        }
        const savedSession = readSessionMap()[sessionKeyFor(ch, cachedSources.branch)]
        const timelineInputs = chapterTimelineInputs(ch)
        return {
          chapter: ch,
          chapterTimes: resolveChapterTimeline(timelineInputs).list,
          foreshadowingItems: loadLedgerItemsSafe(),
          version: doc.version,
          entries: index,
          diagnostics: computeDiagnostics(ch),
          baseline: activeBaseline,
          parallelSources: cachedSources.sources,
          currentBranch: cachedSources.branch,
          agentAvailable,
          modelAvailable: !!rootPath && cachedModelAvailable,
          subscriptionAvailable: !!rootPath && hasSubscription,
          author: authorProfile ? chapterDefaults(authorProfile) : undefined,
          rawBranch: recoveryScope?.branch ?? (rootPath ? storyBranch(rootPath) : 'main'),
          styleGuide: rootPath ? loadStyleGuide(rootPath) : undefined,
          example: /^novelcraftExample: true\r?$/m.test(ch.header),
          recovery: activeRecovery,
          session: savedSession,
          activeTask: rootPath ? inspectActiveTask(rootPath) : undefined,
          tasks: scopedTasks(),
          canUndoRename: !!rootPath && lastRenameUndo.has(renameKey(currentBookKey, storyBranch(rootPath) ?? '')),
          returnOrigin: topReturnOrigin(currentBookKey),
          agentActivity: rootPath ? readAgentActivity(rootPath) : undefined,
          ...docHistoryFlags(docHistory),
        }
      }

      function removeRecovery(chapterId: string) {
        if (!rootPath) return
        clearRecoveryDraft(rootPath, chapterId, recoveryScope)
        if (legacyRecovery && readRecoveryDraft(rootPath, chapterId)?.sourcePath === recoveryScope?.sourcePath) {
          clearRecoveryDraft(rootPath, chapterId)
          legacyRecovery = false
        }
      }

      function writeDraft(lines: string[], title?: string, beat?: string) {
        if (!rootPath || !sameBranch()) return
        const cur = parseDoc()
        const headerBase =
          (title !== undefined && title !== cur.title) || (beat !== undefined && beat !== cur.beat)
            ? renameChapterHeader(cur, title ?? cur.title, beat)
            : cur
        const draftText = withParagraphs({ ...layout, header: headerBase.header }, lines)
        if (draftText === diskCleanText) {
          removeRecovery(cur.id)
          return
        }
        writeRecoveryDraft(
          rootPath,
          {
            chapterId: cur.id,
            sourcePath: cur.sourcePath,
            savedAt: new Date().toISOString(),
            baseText: diskCleanText,
            draftText,
            paragraphs: lines,
            title: title ?? cur.title,
            beat: beat ?? cur.beat,
            eol: cur.eol ?? '\n',
          },
          recoveryScope,
        )
      }

      function persistRecoverySnapshot(lines: string[], title?: string, beat?: string) {
        try {
          writeDraft(lines, title, beat)
        } catch {
          void post({ type: 'notice', text: '未能保存恢复稿，请及时保存正文或导出备份。' })
        }
      }

      async function saveDocument() {
        if (!sameBranch() || disposed) return
        try {
          if (await doc.save()) return
        } catch {
          /* Preserve the buffer and offer an explicit retry. */
        }
        const cur = parseDoc()
        persistRecoverySnapshot(cur.paragraphs, cur.title, cur.beat)
        const choice = await window.showWarningMessage('本章未保存，请检查文件权限或磁盘空间。', '重试保存')
        if (choice && !disposed && doc.isDirty && panel.active) void saveDocument()
      }

      function scheduleRecoveryPersist() {
        if (!rootPath) return
        if (recoveryTimer) clearTimeout(recoveryTimer)
        recoveryTimer = setTimeout(() => {
          if (disposed) return
          const cur = parseDoc()
          persistRecoverySnapshot(cur.paragraphs, cur.title, cur.beat)
        }, 350)
      }

      function publish(notice?: string, reuse = false) {
        if (disposed) return
        const ch = parseDoc()
        layout = ch
        void post({
          type: 'document',
          notice,
          state: buildState(ch, reuse),
        })
        updateStatusBar()
      }

      function takeManualSnapshot() {
        if (!sameBranch()) return
        if (!rootPath) {
          void post({ type: 'notice', text: '仅本地文件夹工作区支持保存历史快照。' })
          return
        }
        const ch = parseDoc()
        const snap = saveChapterSnapshot(rootPath, ch.id, doc.getText(), 'manual', undefined, recoveryScope, authorProfile?.defaults.autoGitCommitOnSnapshot !== false)
        publish(`已保存${snap.label}`)
      }

      function clearBaselineCache(chapterId: string) {
        activeBaseline = undefined
        if (!rootPath) return
        const safe = recoveryScope ? documentCacheKey(recoveryScope) : chapterId.replace(/[^A-Za-z0-9._-\u4e00-\u9fa5]/g, '_')
        const f = path.join(rootPath, '.novel', 'cache', 'last-baseline', `${safe}.md`)
        try {
          if (fs.existsSync(f)) fs.unlinkSync(f)
        } catch {}
      }

      let composing = false
      const evidenceBook=()=>{
        if (!rootPath || !recoveryScope || !bookIdx) throw Error()
        bookIdx.syncEntitiesFromDisk(true)
        resyncOpenBuffers(rootPath,true)
        return {chapters:loadBookChaptersForTools(rootPath,true),entries:bookIdx.getEntries(),branch:recoveryScope.branch}
      }
      const evidence=rootPath && docRelPath && recoveryScope?createEvidenceHost({
        root:rootPath,bookKey:currentBookKey,source:docRelPath,state:context.workspaceState,
        branch:()=>recoveryScope?.branch??'',book:evidenceBook,
        version:()=>doc.version,
        revision:()=>JSON.stringify([bookEpoch,modelRevocationEpoch,doc.version,recoveryScope?.branch,
          authorProfile?.defaults.channel,authorProfile?.defaults.ticketPolicy,authorProfile?.defaults.tokenBudget]),
        ready:()=>!disposed && !doc.isClosed && !composing && expected===undefined && !!authorStorage &&
          workspace.isTrusted && currentBookKey===bookKeyFor(activeBookRoot) && panel.active && sameBranch(),
        defaults:()=>authorProfile?.defaults,custom:resolveManualModelConfig,
        customAvailable:()=>cachedModelAvailable,subscription:hasSubscription,consent,queue:background,
      }):undefined
      let authoredVersion: number | undefined
      let proofDelay: ReturnType<typeof setTimeout> | undefined
      const cancelProof = () => {
        if (proofDelay) clearTimeout(proofDelay)
        proofDelay = undefined
        authoredVersion = undefined
        if (!disposed) void post({type:'traceHint'})
      }
      const inspect = async (before?: string) => {
        if (disposed || composing || !rootPath || !recoveryScope || !workspace.isTrusted || !panel.active ||
            !sameBranch() || !authorStorage || bookKeyFor(activeBookRoot) !== currentBookKey) {
          if (before === undefined) void window.showInformationMessage('请在受信任的本机书稿中完成当前输入再巡检。')
          return
        }
        const { branch, sourcePath } = recoveryScope
        const version = doc.version
        const epoch = bookEpoch
        const profile = authorProfile
        const raw = doc.getText()
        const ready = () => !disposed && !composing && epoch === bookEpoch && panel.active && !doc.isClosed &&
          authorProfile === profile && doc.version === version && doc.getText() === raw && !!workspace.isTrusted &&
          storyBranch(rootPath) === branch && (before === undefined || workOrders.enabled(rootPath, branch))
        const chapter=parseDoc(raw)
        if (before!==undefined && evidence && ready() && profile?.defaults.notifyBadge &&
          profile.defaults.silentChecks.some(kind=>kind==='timeline' || kind==='foreshadow')) {
          try {
            const hint=evidence.hint(parseDoc(before).paragraphs,chapter.paragraphs,evidenceBook())
            if (hint && ready()) void post({type:'traceHint',hint})
          } catch { /* A missing source must never block the existing local checks. */ }
        }
        await runLocalInspection({
          before: before === undefined ? undefined : parseDoc(before).paragraphs,
          chapter, raw, defaults: profile?.defaults, root: rootPath, branch, sourcePath,
          research:()=>({entries:index,allChapters:chapterTimelineInputs(chapter)}),
          ready, diagnostics: computeDiagnostics, background,
          jump: ({ line, fromOffset, toOffset }) => {
            void post({ type: 'jump', line, fromOffset, toOffset, returnOrigin: topReturnOrigin(currentBookKey) })
          },
        })
      }
      const scheduleProof = (before: string, after: string, mode: 'pause' | 'save') => {
        const trigger = authorProfile?.defaults.silentTrigger ?? 'save'
        if (trigger !== mode) return
        const authored = authoredVersion === doc.version
        cancelProof()
        if (!authored || composing || !rootPath || !recoveryScope || !workspace.isTrusted || before === after ||
            !panel.active || !workOrders.enabled(rootPath, recoveryScope.branch)) return
        const version = doc.version
        const epoch = bookEpoch
        proofDelay = setTimeout(() => {
          proofDelay = undefined
          if (epoch === bookEpoch && !disposed && !doc.isClosed && doc.version === version && doc.getText() === after) {
            void inspect(before).catch(() => { /* An unavailable chapter must never interrupt writing. */ })
          }
        }, mode === 'pause' ? 3000 : 3500)
      }

      const subscriptions = [
        panel.onDidChangeViewState(() => {
          if (!panel.active) cancelProof()
          if (panel.active) {
            if (!sameBranch()) return
            updateStatusBar()
            chapterPanels.get(panel)?.reveal()
          } else if (activePanel?.panel === panel) {
            status.hide()
            activePanel = undefined
          }
        }),
        workspace.onDidSaveTextDocument((savedDoc) => {
          if (savedDoc !== doc || !sameBranch()) return
          if(manualSinceSave && savedVersion===doc.version && !composing && panel.active && diskCleanText!==doc.getText()) {
            evidence?.learn(parseDoc(diskCleanText).paragraphs,parseDoc().paragraphs)
          }
          manualSinceSave=true
          savedVersion=undefined
          scheduleProof(diskCleanText, doc.getText(), 'save')
          diskCleanText = doc.getText()
          activeRecovery = undefined
          if (recoveryTimer) {
            clearTimeout(recoveryTimer)
            recoveryTimer = undefined
          }
          removeRecovery(parseDoc().id)
          if (bookIdx && docRelPath) {
            bookIdx.syncChapterBuffer(docRelPath, diskCleanText)
            chapters.refresh()
            for (const ep of entityPanels.values()) {
              if (ep.bookKey === currentBookKey) ep.refreshReferences()
            }
          }
        }),
        workspace.onDidChangeTextDocument((event) => {
          if (event.document !== doc || !event.contentChanges.length) return
          cancelProof()
          const currentText = doc.getText()
          const isHistoryUndoRedo =
            event.reason === vscode.TextDocumentChangeReason.Undo ||
            event.reason === vscode.TextDocumentChangeReason.Redo
          if (expected===currentText && !isHistoryUndoRedo && panel.active && manualUpdate) savedVersion=doc.version
          else manualSinceSave=false
          const historyChanged = applyDocHistoryChange(docHistory, {
            version: doc.version,
            text: currentText,
            reason:
              event.reason === vscode.TextDocumentChangeReason.Undo
                ? 'undo'
                : event.reason === vscode.TextDocumentChangeReason.Redo
                  ? 'redo'
                  : 'edit',
          })
          if (bookIdx && docRelPath) {
            bookIdx.syncChapterBuffer(docRelPath, currentText)
          }
          if (expected === currentText) {
            if (!isHistoryUndoRedo && panel.active && expected !== undefined) authoredVersion = doc.version
            lastSyncedText = currentText
            scheduleRecoveryPersist()
            updateStatusBar()
            if (!isHistoryUndoRedo && panel.active) scheduleProof(diskCleanText, currentText, 'pause')
            if (historyChanged) {
              for (const editor of chapterPanels.values()) {
                if (editor.key === uriKey) editor.pushHistory()
              }
            }
            return
          }
          if (internalRenameUris.has(uriKey)) {
            lastSyncedText = currentText
            publish(undefined, true)
            return
          }
          if (!sameBranch()) return
          if (recoveryTimer) clearTimeout(recoveryTimer)

          if (isHistoryUndoRedo) scheduleRecoveryPersist()
          if (!isHistoryUndoRedo && lastSyncedText !== currentText) {
            const prevCh = parseDoc(lastSyncedText)
            const nextCh = parseDoc(currentText)
            const baseParas = activeBaseline ? activeBaseline.paragraphs : prevCh.paragraphs
            const diff = computeProseDiff(nextCh.id, baseParas, nextCh.paragraphs)
            if (diff.stats.totalHunks > 0) {
              if (!activeBaseline && rootPath) {
                saveChapterSnapshot(rootPath, nextCh.id, lastSyncedText, 'pre-ai', undefined, recoveryScope)
              }
              const now = new Date()
              const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
              activeBaseline = {
                id: activeBaseline?.id ?? `ext-${Date.now()}`,
                label: activeBaseline?.label ?? `改前基线 (${hm})`,
                timestamp: now.toISOString(),
                paragraphs: baseParas,
                proposals: currentProposals(),
              }
              lastSyncedText = currentText
              publish(`检测到外部改稿（${diff.stats.totalHunks} 处变动），可点击「审稿」逐句核对`)
              return
            }
          }

          lastSyncedText = currentText
          publish(undefined, isHistoryUndoRedo)
        }),
        refresh.event(async (changedBookKey) => {
          if (changedBookKey && changedBookKey !== currentBookKey) return
          if (!sameBranch()) return
          const id = ++serial
          const updated = await loadEntriesSafe()
          if (id !== serial || disposed) return
          definitions = updated
          index = updated.map((d) => d.entry)
          const ch = parseDoc()
          void post({
            type: 'entries',
            entries: index,
            diagnostics: computeDiagnostics(ch),
          })
        }),
        web.onDidReceiveMessage(async (raw: unknown) => {
          if (!isViewEvent(raw) || disposed) return
          try {
            if (raw.type==='evidence') {
              const result=await evidence?.handle(raw.request,raw.version)
              void post({type:'evidenceResult',requestId:raw.requestId,result:result??
                {status:'unavailable',message:'请先打开本机书稿的章节。'}})
              return
            }
            if (raw.type==='style') {
              const result=await evidence?.style(raw.request,parseDoc().paragraphs,raw.version).catch(()=>undefined)
              void post({type:'styleResult',requestId:raw.requestId,result})
              return
            }
            if (raw.type === 'revealAgent') {
              if (!(await tryOpenNativeSidebar()).opened) {
                void post({ type: 'notice', text: '未能唤回 Gemini，请用 IDE 右上角的 Agent 按钮。' })
              }
              return
            }
            if (raw.type === 'reload' && rootPath && recoveryScope && !sameBranch()) {
              const disk = fs.readFileSync(doc.uri.fsPath, 'utf8')
              if (doc.isDirty || disk.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n') !== doc.getText().replace(/\r\n/g, '\n')) {
                void post({ type: 'conflict' })
                void post({ type: 'notice', text: '磁盘和编辑器内容不同，请导出备份后关闭并重开章节。' })
                return
              }
              recoveryScope = chapterScope(rootPath, recoveryScope.sourcePath)
              branchPaused = false
              activeBaseline = undefined
              activeRecovery = undefined
              legacyRecovery = false
              lastSyncedText = diskCleanText = doc.getText()
              bookIdx?.syncFromDisk(true)
              if (bookIdx && docRelPath) bookIdx.syncChapterBuffer(docRelPath, lastSyncedText)
              definitions = await loadEntriesSafe()
              index = definitions.map((d) => d.entry)
              paths.clear()
              loadId++
              readLocalState()
            }
            if (!['download', 'copy', 'navigateBack'].includes(raw.type) && !sameBranch()) {
              if (raw.type === 'reading') void post({ type:'readingResult', requestId:raw.requestId, result:{ status:'stale' } })
              if (raw.type === 'task') void post({ type: 'taskResult', requestId: raw.requestId, ok: false, saved: false })
              if (raw.type === 'handoffAssistant') {
                void post({ type: 'handoffResult', requestId: raw.requestId, ok: false, saved: false, sidebarOpened: false })
              }
              return
            }
            switch (raw.type) {
              case 'composition':
                composing = raw.active
                if (composing) cancelProof()
                break
              case 'reading': {
                const result = await handleReading(raw.request).catch((): ReadingResult =>
                  ({ status:raw.request.action === 'apply' || raw.request.action === 'undo' ? 'unknown' : 'offline' }))
                void post({ type:'readingResult', requestId:raw.requestId, result })
                break
              }
              case 'book':
                await sendBook()
                break
              case 'queryReferences': {
                if (bookIdx) {
                  const report = raw.entryKey
                    ? bookIdx.findReferencesByKey(raw.entryKey, raw.entryIndex)
                    : bookIdx.findReferences(raw.entryIndex)
                  void post({ type: 'references', requestId: raw.requestId, report })
                } else {
                  // Virtual workspace fallback: query current chapter only
                  const { BookIndex } = await import('../../core/src/browser')
                  const temp = new BookIndex()
                  temp.setEntries(index)
                  const ch = parseDoc()
                  temp.upsertChapter(ch.sourcePath ?? ch.id, ch)
                  void post({
                    type: 'references',
                    requestId: raw.requestId,
                    report: temp.findReferences(raw.entryIndex),
                  })
                }
                break
              }
              case 'jump': {
                let targetUri: vscode.Uri | undefined
                if (raw.sourcePath && root && rootPath) {
                  const resolved = path.resolve(rootPath, ...normalizeBookPath(raw.sourcePath).split('/'))
                  const rel = path.relative(rootPath, resolved)
                  if (!rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(resolved)) {
                    targetUri = Uri.file(resolved)
                  }
                }
                if (!targetUri) {
                  targetUri = paths.get(raw.id)
                }
                if (!targetUri && bookIdx) {
                  const matches = bookIdx.getChapterCatalog().filter((c) => c.id === raw.id)
                  if (matches.length === 1 && rootPath) {
                    targetUri = Uri.file(path.resolve(rootPath, ...normalizeBookPath(matches[0].sourcePath).split('/')))
                  }
                }
                if (!targetUri) {
                  void post({ type: 'notice', text: '没有找到唯一章节，请检查章节编号或文件路径。' })
                  break
                }
                const targetKey = targetUri.toString()
                if (raw.origin && targetKey !== uriKey) {
                  const cur = parseDoc()
                  pushReturnOrigin({
                    uri: doc.uri,
                    bookKey: currentBookKey,
                    sourcePath: cur.sourcePath,
                    chapterId: cur.id,
                    chapterTitle: cur.title,
                    line: raw.origin.line,
                    fromOffset: raw.origin.fromOffset,
                    toOffset: raw.origin.toOffset,
                    scrollTop: raw.origin.scrollTop,
                  })
                }
                jumps.set(targetKey, {
                  line: raw.line,
                  reviseQuote:raw.reviseQuote,
                  branch:recoveryScope?.branch,
                  fromOffset: raw.fromOffset,
                  toOffset: raw.toOffset,
                })
                await openChapter(targetUri)
                for (const editor of chapterPanels.values()) if (editor.key === targetKey) editor.reveal()
                break
              }
              case 'navigateBack': {
                const ok = await navigateBack(currentBookKey)
                if (!ok) void post({ type: 'notice', text: '暂无可返回的原选区' })
                break
              }
              case 'ready':
              case 'reload':
                lastSyncedText = doc.getText()
                publish()
                chapterPanels.set(panel, {
                  key: uriKey,
                  bookKey: currentBookKey,
                  reveal,
                  pushOrigin,
                  pushActivity,
                  pushTasks,
                  pushHistory,
                  cancelProof,
                  inspect: () => inspect(),
                  pushModelAvailability: () => {
                    if (!disposed) publish(undefined, true)
                  },
                  hasActiveReview: () => Boolean(activeBaseline),
                })
                reveal()
                if (raw.type === 'ready' && panel.active) void layoutDirector.onChapterReady()
                break
              case 'openSetup': await openSetup(); break
              case 'openTickets': await commands.executeCommand('novelcraft.backgroundTasks'); break
              case 'createCard': await tools.card(); break
              case 'restoreViews': await restoreViews(); break
              case 'openLedger':
                await openLedger(root)
                break
              case 'openOutline':
                await openOutline(root)
                break
              case 'openDataWorkbench':
                await openDataWorkbench(root)
                break
              case 'openBookshelf':
                await openBookshelf()
                break
              case 'planRename': {
                if (!rootPath) {
                  const plan = planEntityRename({
                    entryIndex: raw.entryIndex,
                    entries: index,
                    chapters: [parseDoc()],
                    newName: raw.newName,
                  })
                  void post({ type: 'renamePlan', requestId: raw.requestId, plan })
                  break
                }
                const plan = planEntityRename({
                  entryIndex: raw.entryIndex,
                  entries: bookIndices.get(rootPath).getEntries(),
                  chapters: loadBookChaptersForTools(rootPath),
                  newName: raw.newName,
                })
                renamePreview = JSON.stringify([storyBranch(rootPath), raw.entryIndex, plan])
                void post({ type: 'renamePlan', requestId: raw.requestId, plan })
                break
              }
              case 'executeRename': {
                if (!rootPath) {
                  void post({
                    type: 'renameResult',
                    requestId: raw.requestId,
                    ok: false,
                    message: '仅本地文件夹工作区支持全书改名写入。',
                    canUndo: false,
                  })
                  break
                }
                const res = await runRename(rootPath, recoveryScope?.branch, (branch) =>
                  executeRenameInWorkspace(rootPath, currentBookKey, raw.entryIndex, raw.newName, raw.selectedIds, renamePreview, branch)
                )
                void post({ type: 'renameResult', requestId: raw.requestId, ...res })
                publish(res.message)
                break
              }
              case 'undoRename': {
                if (!rootPath) break
                const res = await runRename(rootPath, recoveryScope?.branch, (branch) =>
                  undoRenameInWorkspace(rootPath, currentBookKey, branch)
                )
                void post({ type: 'undoRenameResult', ...res })
                publish(res.message)
                break
              }
              case 'importTaskResult': {
                if (!rootPath || !recoveryScope || !sameBranch()) break
                if (
                  (raw.expectedSourcePath &&
                    normalizeBookPath(raw.expectedSourcePath) !== normalizeBookPath(recoveryScope.sourcePath)) ||
                  (raw.expectedBranch && raw.expectedBranch !== recoveryScope.branch)
                ) {
                  void post({ type: 'notice', text: '章节或剧情线已切换，已拒绝过期工单导入请求。' })
                  break
                }
                const existing = readRevisionTaskRecord(rootPath, raw.taskId)
                if (!existing) {
                  void post({ type: 'notice', text: '未找到指定改稿工单记录。' })
                  break
                }
                if (
                  !isTaskMatchingScope(existing, {
                    sourcePath: recoveryScope.sourcePath,
                    branch: recoveryScope.branch,
                  })
                ) {
                  void post({
                    type: 'notice',
                    text: `工单目标为「${existing.sourcePath}」（剧情线：${existing.branch}），与当前章或剧情线不匹配，已拒绝导入。`,
                  })
                  break
                }
                const appliedImport = applyImportedTaskResult(
                  existing.baseParagraphs,
                  existing,
                  raw.importedText,
                )
                if (!appliedImport.ok) {
                  void post({ type: 'notice', text: appliedImport.message })
                  break
                }
                const recorded = recordRevisionTaskResult(rootPath, {
                  taskId: raw.taskId,
                  chapterPath: existing.sourcePath,
                  resultParagraphs: appliedImport.paragraphs,
                  resultNote: raw.note || '作者手动导入回执',
                  receiptSource: 'manual-import',
                })
                void post({ type: 'tasks', tasks: scopedTasks() })
                void post({ type: 'notice', text: recorded.message })
                break
              }
              case 'completeTask': {
                if (!rootPath || !recoveryScope || !sameBranch()) break
                if (
                  (raw.expectedSourcePath &&
                    normalizeBookPath(raw.expectedSourcePath) !== normalizeBookPath(recoveryScope.sourcePath)) ||
                  (raw.expectedBranch && raw.expectedBranch !== recoveryScope.branch)
                ) {
                  break
                }
                const existing = readRevisionTaskRecord(rootPath, raw.taskId)
                if (
                  !existing ||
                  !isTaskMatchingScope(existing, {
                    sourcePath: recoveryScope.sourcePath,
                    branch: recoveryScope.branch,
                  })
                ) {
                  break
                }
                if (!updateRevisionTaskStatus(rootPath, raw.taskId, 'completed', undefined, raw.receiptVersion ?? '')) {
                  void post({ type: 'notice', text: '回执已更新或状态已变化，请重新打开工单核对最新版本。' })
                }
                void post({ type: 'tasks', tasks: scopedTasks() })
                break
              }
              case 'withdrawTask': {
                if (!rootPath || !recoveryScope || !sameBranch() ||
                    raw.expectedSourcePath !== recoveryScope.sourcePath || raw.expectedBranch !== recoveryScope.branch) break
                const task = readRevisionTaskRecord(rootPath, raw.taskId)
                const ok = task?.sourcePath === recoveryScope.sourcePath && task.branch === recoveryScope.branch &&
                  (task.background ? background.withdraw(rootPath, raw.taskId, raw.receiptVersion)
                    : withdrawRevisionTask(rootPath, raw.taskId, raw.receiptVersion))
                pushTasks()
                void post({ type:'notice', text:ok ? '本次任务已撤回，不再接收候选。' : '工单状态已变化，请核对最新回执。' })
                break
              }
              case 'failTask': {
                if (!rootPath || !recoveryScope || !sameBranch()) break
                if (
                  (raw.expectedSourcePath &&
                    normalizeBookPath(raw.expectedSourcePath) !== normalizeBookPath(recoveryScope.sourcePath)) ||
                  (raw.expectedBranch && raw.expectedBranch !== recoveryScope.branch)
                ) {
                  break
                }
                const existing = readRevisionTaskRecord(rootPath, raw.taskId)
                if (
                  !existing ||
                  !isTaskMatchingScope(existing, {
                    sourcePath: recoveryScope.sourcePath,
                    branch: recoveryScope.branch,
                  })
                ) {
                  break
                }
                if (!existing.background) updateRevisionTaskStatus(rootPath, raw.taskId, 'failed', { errorMessage: raw.errorMessage })
                void post({ type: 'tasks', tasks: scopedTasks() })
                break
              }
              case 'registerForeshadowing': {
                if (!rootPath || !root) {
                  void post({ type: 'notice', text: '仅本地文件夹工作区支持写入伏笔台账。' })
                  break
                }
                const ledgerFile = path.join(rootPath, 'plots', 'foreshadowing.yaml')
                const ledgerUri = Uri.file(ledgerFile)
                const openLedgerDoc = workspace.textDocuments.find((d) => d.uri.toString() === ledgerUri.toString())
                const before = openLedgerDoc
                  ? openLedgerDoc.getText()
                  : fs.existsSync(ledgerFile)
                    ? fs.readFileSync(ledgerFile, 'utf8')
                    : 'items: []\n'
                let nextText: string
                let createdTitle = raw.title.trim()
                try {
                  const appended = appendForeshadowingItem(
                    before,
                    {
                      title: raw.title,
                      keyword: raw.keyword,
                      description: raw.description,
                      status: 'open',
                      plantedChapter: raw.plantedChapter,
                      expectedResolveChapter: raw.expectedResolveChapter,
                    },
                    'plots/foreshadowing.yaml',
                  )
                  nextText = appended.text
                  createdTitle = appended.item.title
                } catch (err) {
                  void post({
                    type: 'notice',
                    text: err instanceof Error ? err.message : '伏笔台账格式复杂，请切换到源码添加。',
                  })
                  break
                }
                if (openLedgerDoc) {
                  const delta = patch(before, nextText)
                  if (delta) {
                    const edit = new vscode.WorkspaceEdit()
                    edit.replace(
                      ledgerUri,
                      new vscode.Range(openLedgerDoc.positionAt(delta.start), openLedgerDoc.positionAt(delta.end)),
                      delta.text,
                    )
                    await workspace.applyEdit(edit)
                    await openLedgerDoc.save()
                  }
                } else {
                  fs.mkdirSync(path.dirname(ledgerFile), { recursive: true })
                  fs.writeFileSync(ledgerFile, nextText, 'utf8')
                }
                bookIdx?.syncEntityFile('plots/foreshadowing.yaml')
                updateTree(currentBookKey)
                void post({ type: 'notice', text: `已登记新伏笔「${createdTitle}」并写入伏笔台账` })
                break
              }
              case 'handoffAssistant': {
                const ch = parseDoc()
                if (raw.version !== doc.version || expected !== undefined || !raw.selectionText.trim() ||
                    ch.paragraphs[raw.line]?.slice(raw.fromOffset,raw.toOffset) !== raw.selectionText ||
                    raw.toOffset > ch.paragraphs[raw.line].length) {
                  void post({
                    type: 'handoffResult',
                    requestId: raw.requestId,
                    ok: false,
                    saved: false,
                    sidebarOpened: false,
                  })
                  break
                }
                if (selectionTouchesNote(ch.paragraphs, raw.line, raw.fromOffset, raw.toOffset)) {
                  void post({ type:'handoffResult', requestId:raw.requestId, ok:false, saved:false,
                    sidebarOpened:false, notice:'所选文字含作者批注，请只选正文后再创建改稿任务。' })
                  break
                }
                if (authorProfile?.defaults.channel === 'offline' && (raw.background || raw.custom || raw.openSidebar)) {
                  void post({type:'handoffResult',requestId:raw.requestId,ok:false,saved:false,sidebarOpened:false,
                    notice:'当前为纯本地离线模式。可创建本地任务，或在写作设置第 4 步更换通道。'})
                  break
                }
                const pack = verifiedPack(raw.materials, raw.selectionText)
                const traced=raw.materials?.selection.trace?.target
                if (!pack || (traced && (traced.source!==docRelPath || traced.line!==raw.line ||
                    traced.start!==raw.fromOffset || traced.end!==raw.toOffset))) {
                  void post({type:'handoffResult',requestId:raw.requestId,ok:false,saved:false,sidebarOpened:false,
                    notice:'随附资料已变化，尚未交接。请重新核对选段和资料。'})
                  break
                }
                if (raw.background) {
                  const reply = (notice: string, taskId?: string) => post({
                    type: 'handoffResult', requestId: raw.requestId, saved: !!taskId, ok: !!taskId,
                    sidebarOpened: false, taskId, notice,
                  })
                  if (confirmingBackground || !rootPath || !recoveryScope || !raw.materials || !workspace.isTrusted ||
                      !authorStorage || !panel.active || composing || currentBookKey !== bookKeyFor(activeBookRoot)) {
                    void reply('请回到当前书稿，完成输入后再提交。')
                    break
                  }
                  const policy = authorProfile?.defaults.ticketPolicy ?? 'askEveryTime'
                  if (policy === 'localOnly') {
                    void reply('当前设置为「仅本机巡检不外发」。可在写作设置第 4 步调整后台工单策略。')
                    break
                  }
                  const route = raw.background
                  const materials = structuredClone(raw.materials)
                  const instruction = raw.instruction?.trim() ?? ''
                  const preview = buildModelPreview(instruction, raw.selectionText, materials.markdown)
                  const originalRaw = doc.getText()
                  const scope = recoveryScope
                  const epoch = bookEpoch
                  const revision = modelRevocationEpoch
                  confirmingBackground = true
                  try {
                    const config = route === 'custom' ? await resolveManualModelConfig() : undefined
                    if (route === 'custom' ? !config || revision !== modelRevocationEpoch : !hasSubscription) {
                      void reply('所选通道不可用，未发送。请在写作设置中核对助手。')
                      break
                    }
                    if (!instruction || preview !== raw.markdown || (config &&
                        (preview.includes(config.key) || originalRaw.includes(config.key) || JSON.stringify(materials).includes(config.key)))) {
                      void reply('预览与本次材料不一致或含有密钥，请重新核对。')
                      break
                    }
                    const permission = consent.request({
                      book: currentBookKey, branch: scope.branch, route, url: config?.url, model: config?.model,
                    }, policy)
                    let checkedThisTurn = false
                    const ready = () => {
                      if (!permission.valid() || bookEpoch !== epoch || (route === 'custom' && revision !== modelRevocationEpoch) ||
                          !workspace.isTrusted || bookKeyFor(activeBookRoot) !== currentBookKey || storyBranch(rootPath) !== scope.branch) return false
                      const open = workspace.textDocuments.find(td => !td.isClosed && td.uri.toString() === uriKey)
                      const text = open?.getText() ?? fs.readFileSync(doc.uri.fsPath, 'utf8').replace(/^\uFEFF/, '')
                      // An unrelated paragraph can change while a queued request waits.
                      // Never look elsewhere for a similar sentence or reuse changed materials.
                      const live = text === originalRaw ? ch : parseDoc(text)
                      if (live.header !== ch.header || live.paragraphs[raw.line] !== ch.paragraphs[raw.line] ||
                          selectionTouchesNote(live.paragraphs, raw.line, raw.fromOffset, raw.toOffset)) return false
                      // Coalesce synchronous checks only. The next queue turn
                      // and the CLI handshake each rebuild the exact preview.
                      if (!checkedThisTurn) {
                        if (!verifiedPack(materials, raw.selectionText, undefined, live)) return false
                        checkedThisTurn = true
                        queueMicrotask(() => { checkedThisTurn = false })
                      }
                      return true
                    }
                    const destination = config ? new URL(config.url).host : 'Antigravity 订阅助手'
                    const terms = config
                      ? config.model + ' · 最多生成 2048 个词元，可能产生费用。'
                      : '本机客户端可能加载全局规则和插件、留下会话记录并占用订阅额度。实际用量可能超过材料估算。'
                    const session = policy === 'sessionQuiet'
                    const grant = '开启本会话静默入队'
                    const once = '发送一次'
                    const answer = permission.approved ? undefined : await window.showWarningMessage(
                      '将本次选段交给「' + destination + '」后台处理？', {
                        modal: true,
                        detail: terms + '\n' + (session
                          ? '授权后，本窗口本书当前剧情线内，再次点击此通道的后台处理将直接发送选段、要求和所选材料。可在「本书后台工单」撤销，重启失效。'
                          : '仅限本次。') + '\n工单与整章底稿保存在本书的 .novel/tasks 目录。\n\n' + preview,
                      }, ...(session ? [grant, once] : [once]))
                    if ((!permission.approved && answer !== once && !(session && answer === grant)) ||
                        !permission.valid() || disposed || !panel.active || composing ||
                        doc.version !== raw.version || expected !== undefined || !ready()) {
                      void reply('未发送。请核对本次选段和资料。')
                      break
                    }
                    const submitted = background.submit({
                      root: rootPath, branch: scope.branch, route, ready,
                      draft: {
                        materials, originalRaw, sourcePath: scope.sourcePath, chapterId: ch.id, chapterTitle: ch.title,
                        baseParagraphs: ch.paragraphs, line: raw.line, fromOffset: raw.fromOffset, toOffset: raw.toOffset,
                        selectionText: raw.selectionText, instruction, markdown: preview,
                        contextSummary: { totalTokens: pack.totalTokens, budgetTokens: pack.budgetTokens, includedCount: pack.sections.length },
                      },
                      execute: (signal, allowed) => config
                        ? requestCandidateWithStatus(config, preview, allowed(), signal)
                        : requestSubscriptionCandidate(preview, signal, allowed),
                    })
                    if (submitted.ok) {
                      updateTicketStatus(rootPath)
                      if (answer === grant) permission.remember()
                      void reply(session && (permission.approved || answer === grant)
                        ? '已静默入队。可在「本书后台工单」撤销会话授权。'
                        : '已排入后台。可继续写作，候选将放在本章任务。', submitted.task.id)
                    } else void reply(submitted.message)
                  } finally {
                    confirmingBackground = false
                  }
                  break
                }
                if (raw.custom) {
                  const reply = (notice:string,ok=false,taskId?:string) => post({type:'handoffResult', requestId:raw.requestId,taskId,
                    ok,saved:ok,sidebarOpened:false,notice})
                  const startEpoch = modelRevocationEpoch
                  const config = await resolveManualModelConfig()
                  if (startEpoch !== modelRevocationEpoch || !config || !raw.materials || !rootPath || !recoveryScope || modelRequest || !workspace.isTrusted) {
                    void reply('自配接口当前不可用，未发送。')
                    break
                  }
                  const preview = buildModelPreview(raw.instruction ?? '', raw.selectionText, raw.materials.markdown)
                  if (!raw.instruction?.trim() || preview !== raw.markdown || preview.includes(config.key)) {
                    void reply('发送预览与当前材料不一致或含有密钥，未发出请求。')
                    break
                  }
                  const branch = recoveryScope.branch
                  const valid = () =>
                    !disposed &&
                    panel.visible &&
                    workspace.isTrusted &&
                    sameBranch() &&
                    recoveryScope?.branch === branch &&
                    modelRevocationEpoch === startEpoch &&
                    (!activeBookRoot || bookKeyFor(activeBookRoot) === currentBookKey) &&
                    raw.version === doc.version &&
                    expected === undefined &&
                    validMaterials(raw.materials,raw.selectionText)
                  const approved = await window.showWarningMessage('向 '+new URL(config.url).host+' 发送本次材料？',
                    {modal:true, detail:config.model+' · 仅此次，最多生成 2048 个词元，可能产生费用。\n'+raw.markdown},'发送一次')
                  if (approved !== '发送一次' || modelRequest || !valid()) {
                    void reply('未发送。请确认当前文稿和所选材料。')
                    break
                  }
                  const controller = new AbortController()
                  modelRequest = controller
                  activeModelRequests.add(controller)
                  const started = Date.now()
                  let timedOut = false
                  const timer = setTimeout(() => { timedOut = true; controller.abort() },45000)
                  const modelOutcome = await Promise.resolve(window.withProgress({location:vscode.ProgressLocation.Notification,
                    title:'正在请求候选稿',cancellable:true}, async (_,token) => {
                    const listener = token.onCancellationRequested(() => controller.abort())
                    try { return await requestCandidateWithStatus(config,preview,true,controller.signal) }
                    finally { listener.dispose() }
                  })).finally(() => {
                    clearTimeout(timer)
                    activeModelRequests.delete(controller)
                    modelRequest = undefined
                  })
                  if (modelOutcome.errorCategory) recordModelError(modelOutcome.errorCategory)
                  const text = modelOutcome.text
                  const usage = usageNote(modelOutcome.usage, Date.now() - started)
                  if (!text || controller.signal.aborted || !valid()) {
                    const reason = timedOut ? '等待超时' : controller.signal.aborted ? '请求已取消'
                      : modelOutcome.errorCategory === 'truncated' ? '返回内容不完整，已丢弃'
                      : modelOutcome.errorCategory === 'network_error' ? '暂时无法连接模型'
                      : modelOutcome.errorCategory === 'http_error' ? '接口未接受请求，请核对配置与额度'
                      : !text ? '未收到可用的单段候选' : '文稿或依据已变化，请重新核对'
                    void reply(reason + '。原文未改。' + (modelOutcome.usage ? ' ' + usage : ''))
                    break
                  }
                  if (text === raw.selectionText) {
                    void reply('返回内容与选区相同，未创建候选。' + usage)
                    break
                  }
                  const candidate = applyImportedTaskResult(ch.paragraphs,raw,text)
                  if (!candidate.ok) { void reply(candidate.message); break }
                  const {record} = createManagedRevisionTask(rootPath,{
                    isolated:true,materials:raw.materials,sourcePath:recoveryScope.sourcePath,chapterId:ch.id,chapterTitle:ch.title,
                    originalRaw:doc.getText(),baseParagraphs:ch.paragraphs,line:raw.line,fromOffset:raw.fromOffset,
                    toOffset:raw.toOffset,selectionText:raw.selectionText,instruction:raw.instruction ?? '',
                    markdown:raw.markdown,title:'自配接口 · '+ch.title+' 第 '+(raw.line+1)+' 段',
                  })
                  const outcome = recordRevisionTaskResult(rootPath,{taskId:record.id,
                    receiptSource:'custom', resultParagraphs:candidate.paragraphs, resultNote:usage})
                  pushTasks()
                  void reply(outcome.ok ? '候选稿已放入本章任务，正文未变。' : outcome.message,outcome.ok,outcome.ok ? record.id : undefined)
                  break
                }
                const ticket = buildRevisionTaskMarkdown({
                  heading:ch.title, chapter:ch, entries:[], context:pack, sourceText:raw.selectionText,
                  instruction:raw.instruction ?? '',
                })
                if (!raw.instruction?.trim() || ticket !== raw.markdown) {
                  void post({type:'handoffResult',requestId:raw.requestId,ok:false,saved:false,sidebarOpened:false,
                    notice:'工单预览与当前选段或随附资料不一致，请核对后重试。'})
                  break
                }
                if (rootPath && recoveryScope) {
                  if (raw.openSidebar && doc.isDirty) {
                    void post({type:'handoffResult', requestId:raw.requestId, ok:false, saved:false, sidebarOpened:false,
                      notice:'本章还有未保存的文字。请先保存再交给订阅助手，或仅创建本地任务。'})
                    break
                  }
                  const original = doc.getText()
                  saveChapterSnapshot(rootPath, ch.id, original, 'pre-ai', undefined, recoveryScope)
                  const managed = createManagedRevisionTask(rootPath, {
                    materials:raw.materials,
                    sourcePath: recoveryScope.sourcePath,
                    chapterId: ch.id,
                    chapterTitle: ch.title,
                    originalRaw: original,
                    baseParagraphs: ch.paragraphs,
                    line: raw.line,
                    fromOffset: raw.fromOffset,
                    toOffset: raw.toOffset,
                    selectionText: raw.selectionText,
                    instruction: raw.instruction ?? '',
                    markdown: raw.markdown,
                    title: raw.title,
                    contextSummary: raw.contextSummary,
                  })
                  const written = managed.record
                  writeActiveWritingContext(rootPath, {
                    branch: recoveryScope.branch,
                    chapterPath: recoveryScope.sourcePath,
                    chapterId: ch.id,
                    chapterTitle: ch.title,
                    line: raw.line,
                    fromOffset: raw.fromOffset,
                    toOffset: raw.toOffset,
                    selectionText: raw.selectionText,
                    taskId: written.id,
                    taskPath: written.taskPath,
                    command: written.command,
                  })
                  const now = new Date()
                  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
                  activeBaseline = {
                    id: written.id,
                    label: `改前基线 (${hm})`,
                    timestamp: now.toISOString(),
                    paragraphs: ch.paragraphs,
                    proposals: [],
                  }
                  let copyFailed = false
                  if (raw.copy) {
                    try {
                      await vscode.env.clipboard.writeText(written.command)
                    } catch {
                      copyFailed = true
                    }
                  }
                  const sidebar = raw.openSidebar ? await tryOpenNativeSidebar() : { opened: false }
                  void post({ type: 'tasks', tasks: scopedTasks() })
                  void post({
                    type: 'handoffResult',
                    requestId: raw.requestId,
                    ok: true,
                    saved: true,
                    taskId: written.id,
                    ticket: managed.ticket,
                    taskPath: written.taskPath,
                    command: written.command,
                    sidebarOpened: sidebar.opened,
                    sidebarCommand: sidebar.command,
                    copyFailed,
                    archivedPath: managed.archivedPath,
                    activeTask: inspectActiveTask(rootPath),
                    task: written,
                  })
                } else {
                  let copyFailed = false
                  if (raw.copy) {
                    try {
                      await vscode.env.clipboard.writeText(raw.markdown)
                    } catch {
                      copyFailed = true
                    }
                  }
                  const sidebar = raw.openSidebar ? await tryOpenNativeSidebar() : { opened: false }
                  void post({
                    type: 'handoffResult',
                    requestId: raw.requestId,
                    ok: true,
                    saved: false,
                    command: raw.markdown,
                    sidebarOpened: sidebar.opened,
                    sidebarCommand: sidebar.command,
                    copyFailed,
                  })
                }
                break
              }
              case 'snapshot':
                takeManualSnapshot()
                break
              case 'clearBaseline': {
                const ch = parseDoc()
                clearBaselineCache(ch.id)
                publish('已完成审稿并更新基线')
                break
              }
              case 'clearRecovery': {
                activeRecovery = undefined
                removeRecovery(parseDoc().id)
                break
              }
              case 'saveRecovery': {
                persistRecoverySnapshot(raw.lines, raw.title, raw.beat)
                break
              }
              case 'session': {
                const ch = parseDoc()
                const branch = cachedSources?.branch ?? '主线'
                void saveSessionEntry(sessionKeyFor(ch, branch), raw.session)
                break
              }
              case 'source':
                await commands.executeCommand('vscode.openWith', doc.uri, 'default')
                break
              case 'definition': {
                let target =
                  raw.sourcePath
                    ? definitions.find(
                        (d) =>
                          d.entry.sourcePath &&
                          normalizeBookPath(d.entry.sourcePath) === normalizeBookPath(raw.sourcePath!),
                      )
                    : undefined
                if (!target) {
                  const candidate = definitions[raw.index]
                  if (candidate && candidate.entry.name === raw.name) {
                    target = candidate
                  }
                }
                if (!target) {
                  void post({ type: 'notice', text: '词条有变动，已自动刷新后再试。' })
                  refresh.fire(currentBookKey)
                  return
                }
                if (raw.origin) {
                  const cur = parseDoc()
                  pushReturnOrigin({
                    uri: doc.uri,
                    bookKey: currentBookKey,
                    sourcePath: cur.sourcePath,
                    chapterId: cur.id,
                    chapterTitle: cur.title,
                    line: raw.origin.line,
                    fromOffset: raw.origin.fromOffset,
                    toOffset: raw.origin.toOffset,
                    scrollTop: raw.origin.scrollTop,
                  })
                }
                if (isEntityPath(target.uri.path)) {
                  await commands.executeCommand('vscode.openWith', target.uri, entityViewType)
                } else {
                  const source = await workspace.openTextDocument(target.uri)
                  const at = source.getText().indexOf(raw.name)
                  await window.showTextDocument(source, {
                    viewColumn: vscode.ViewColumn.Beside,
                    preview: true,
                    selection:
                      at < 0
                        ? undefined
                        : new vscode.Range(source.positionAt(at), source.positionAt(at + raw.name.length)),
                  })
                }
                break
              }
              case 'openFile': {
                if (!rootPath || !root) return
                const resolved = path.resolve(rootPath, ...raw.path.split(/[\\/]/))
                const rel = path.relative(rootPath, resolved)
                if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(resolved)) {
                  void post({ type: 'notice', text: '未找到目标文件或路径超出当前工作区。' })
                  return
                }
                const targetDoc = await workspace.openTextDocument(Uri.file(resolved))
                await window.showTextDocument(targetDoc, {
                  viewColumn: vscode.ViewColumn.Beside,
                  preview: true,
                })
                break
              }
              case 'task': {
                // Older views cannot bind a request to a selection or a reviewed material list.
                void post({ type:'taskResult', requestId:raw.requestId, ok:false, saved:false })
                void post({ type:'notice', text:'请在「新建改稿任务」中重新核对选段和随附资料。' })
                break
              }
              case 'undo':
              case 'redo':
                if (panel.active) {
                  const prevVersion = doc.version
                  await commands.executeCommand(raw.type)
                  if (doc.version === prevVersion) {
                    reconcileDocHistoryNoOp(docHistory, raw.type)
                    for (const editor of chapterPanels.values()) {
                      if (editor.key === uriKey) editor.pushHistory()
                    }
                  }
                }
                break
              case 'save':
                await saveDocument()
                break
              case 'copy':
                await vscode.env.clipboard.writeText(raw.text)
                break
              case 'download': {
                const file = path.basename(raw.name).replace(/[\\/:*?"<>|]/g, '_')
                const dst = await window.showSaveDialog({
                  defaultUri: Uri.joinPath(Uri.joinPath(doc.uri, '..'), file),
                  saveLabel: '导出',
                })
                if (dst?.toString() === doc.uri.toString()) {
                  void post({ type: 'notice', text: '请导出到另一份文件，避免覆盖当前原稿。' })
                } else if (dst) {
                  await workspace.fs.writeFile(dst, Buffer.from(raw.text))
                }
                break
              }
              case 'update': {
                if (
                  recoveryScope &&
                  ((raw.sourcePath &&
                    normalizeBookPath(raw.sourcePath) !== normalizeBookPath(recoveryScope.sourcePath)) ||
                    (raw.branch && raw.branch !== recoveryScope.branch))
                ) {
                  void post({ type: 'conflict' })
                  void post({ type: 'notice', text: '检测到跨章节或跨剧情线的过期写入请求，已拦截保护当前原稿。' })
                  return
                }
                if (expected !== undefined || raw.version !== doc.version) {
                  const latestCh = parseDoc()
                  layout = latestCh
                  void post({ type: 'conflict', state: buildState(latestCh, false) })
                  return
                }
                const before = doc.getText()
                let baseCh = parseDoc(before)
                if (
                  (raw.title !== undefined && raw.title !== baseCh.title) ||
                  (raw.beat !== undefined && raw.beat !== baseCh.beat)
                ) {
                  baseCh = renameChapterHeader(baseCh, raw.title ?? baseCh.title, raw.beat)
                }
                const after = withParagraphs({ ...layout, header: baseCh.header }, raw.lines)
                const delta = patch(before, after)
                if (delta) {
                  const edit = new vscode.WorkspaceEdit()
                  edit.replace(
                    doc.uri,
                    new vscode.Range(doc.positionAt(delta.start), doc.positionAt(delta.end)),
                    delta.text,
                  )
                  expected = after
                  manualUpdate=raw.manual===true
                  try {
                    if (!(await workspace.applyEdit(edit)) || doc.getText() !== after) {
                      const latestCh = parseDoc()
                      layout = latestCh
                      void post({ type: 'conflict', state: buildState(latestCh, false) })
                      return
                    }
                    lastSyncedText = after
                  } finally {
                    expected = undefined
                    manualUpdate=false
                  }
                }
                const updatedCh = parseDoc()
                void post({
                  type: 'ack',
                  version: doc.version,
                  diagnostics: computeDiagnostics(updatedCh),
                  ...docHistoryFlags(docHistory),
                })
                break
              }
            }
          } catch {
            if (raw.type === 'book') void post({ type: 'book', chapters: [parseDoc()] })
            if (raw.type === 'task') {
              void post({ type: 'taskResult', requestId: raw.requestId, ok: false, saved: false })
              return
            }
            if (raw.type === 'handoffAssistant') {
              void post({ type: 'handoffResult', requestId: raw.requestId, ok: false, saved: false, sidebarOpened: false })
              return
            }
            void post(
              raw.type === 'update'
                ? { type: 'conflict', state: buildState(parseDoc(), false) }
                : { type: 'notice', text: '操作未完成，请检查文件和工作区权限。' },
            )
          }
        }),
      ]

      panel.onDidDispose(() => {
        modelRequest?.abort()
        evidence?.close()
        cancelProof()
        if (recoveryTimer) clearTimeout(recoveryTimer)
        if (rootPath && doc.isDirty) {
          const cur = parseDoc()
          persistRecoverySnapshot(cur.paragraphs, cur.title, cur.beat)
        }
        if (bookIdx && docRelPath) {
          bookIdx.releaseChapterBuffer(docRelPath)
        }
        chapterPanels.delete(panel)
        disposed = true
        if (activePanel?.panel === panel) {
          status.hide()
          activePanel = undefined
        }
        subscriptions.forEach((d) => d.dispose())
      })

      web.html = html(await editorTemplate(), 'chapter')
    },
  }

  const entityProvider: vscode.CustomTextEditorProvider = {
    async resolveCustomTextEditor(doc, panel) {
      const web = panel.webview
      web.options = { enableScripts: true, localResourceRoots: [] }
      const root = rootFor(doc.uri)
      const isLocal = root?.scheme === 'file' && doc.uri.scheme === 'file'
      const rootPath = isLocal ? root.fsPath : undefined
      const currentBookKey = bookKeyFor(root)
      let renamePreview: string | undefined
      const entityBranch = rootPath ? storyBranch(rootPath) : undefined
      const bookIdx = rootPath ? bookIndices.get(rootPath) : undefined
      const docRelPath = rootPath ? toPosixRelativePath(rootPath, doc.uri.fsPath) : undefined
      const fallbackName = stem(doc.uri)
      const post = (event: HostEvent) => web.postMessage(event)

      if (bookIdx && docRelPath) {
        bookIdx.ensureInitialized()
        bookIdx.syncEntityBuffer(docRelPath, doc.getText())
      }

      let expected: string | undefined
      let disposed = false

      const buildEntityState = (): EntityDocumentState => {
        const parsed = parseEntityDocument(doc.getText(), fallbackName, docRelPath)
        const allEntries = bookIdx ? bookIdx.getEntries() : [parsed.entry]
        const key = entryUniqueKey(parsed.entry)
        const report = bookIdx
          ? bookIdx.findReferencesByKey(key)
          : {
              entryIndex: 0,
              entryKey: key,
              entryName: parsed.entry.name,
              totalHits: 0,
              chapterCount: 0,
              groups: [],
              logicChain: {
                entryIndex: 0,
                upstream: [],
                downstream: [],
                conflicts: [],
                cooccurrences: [],
                mentions: [],
                hasCycle: false,
              },
            }
        return {
          document: parsed,
          version: doc.version,
          entries: allEntries,
          report,
          canUndoRename: !!rootPath && lastRenameUndo.has(renameKey(currentBookKey, storyBranch(rootPath) ?? '')),
          returnOrigin: topReturnOrigin(currentBookKey),
        }
      }

      const publish = (notice?: string) => {
        if (disposed) return
        void post({ type: 'entityDocument', state: buildEntityState(), notice })
      }

      const refreshReferences = () => {
        if (disposed) return
        const state = buildEntityState()
        void post({
          type: 'entityAck',
          version: doc.version,
          document: state.document,
          report: state.report,
        })
      }

      const pushOrigin = () => {
        if (!disposed) void post({ type: 'returnOrigin', origin: topReturnOrigin(currentBookKey) })
      }
      const pushActivity = () => {
        if (!disposed && rootPath) {
          void post({ type: 'agentActivity', activity: readAgentActivity(rootPath) })
        }
      }

      const uriKey = doc.uri.toString()

      const subscriptions = [
        panel.onDidChangeViewState(() => {
          if (panel.active) {
            activePanel = { panel, kind: 'entity', bookKey: currentBookKey }
            if (root && currentBookKey !== bookKeyFor(activeBookRoot)) setActiveBook(root)
            status.hide()
            pushOrigin()
          } else if (activePanel?.panel === panel) {
            activePanel = undefined
          }
        }),
        workspace.onDidSaveTextDocument((savedDoc) => {
          if (savedDoc !== doc) return
          if (bookIdx && docRelPath) {
            bookIdx.syncEntityBuffer(docRelPath, doc.getText())
            entities.refresh()
            refresh.fire(currentBookKey)
          }
        }),
        workspace.onDidChangeTextDocument((event) => {
          if (event.document !== doc || !event.contentChanges.length) return
          const currentText = doc.getText()
          if (bookIdx && docRelPath) {
            const changedKeys = bookIdx.syncEntityBuffer(docRelPath, currentText)
            if (changedKeys) refresh.fire(currentBookKey)
          }
          if (expected === currentText) return
          publish()
        }),
        web.onDidReceiveMessage(async (raw: unknown) => {
          if (!isViewEvent(raw) || disposed) return
          try {
            switch (raw.type) {
              case 'ready':
              case 'reload':
                if (panel.active) activePanel = { panel, kind: 'entity', bookKey: currentBookKey }
                entityPanels.set(panel, { key: uriKey, bookKey: currentBookKey, refreshReferences, pushOrigin })
                publish()
                break
              case 'entityRefreshReferences':
                bookIdx?.syncFromDisk(false)
                refreshReferences()
                break
              case 'source':
                await commands.executeCommand('vscode.openWith', doc.uri, 'default')
                break
              case 'save':
                await doc.save()
                break
              case 'undo':
              case 'redo':
                if (panel.active) await commands.executeCommand(raw.type)
                break
              case 'copy':
                await vscode.env.clipboard.writeText(raw.text)
                break
              case 'navigateBack': {
                const ok = await navigateBack(currentBookKey)
                if (!ok) void post({ type: 'notice', text: '暂无可返回的原选区' })
                break
              }
              case 'planRename': {
                if (!rootPath) break
                const plan = planEntityRename({
                  entryIndex: raw.entryIndex,
                  entries: bookIndices.get(rootPath).getEntries(),
                  chapters: loadBookChaptersForTools(rootPath),
                  newName: raw.newName,
                })
                renamePreview = JSON.stringify([storyBranch(rootPath), raw.entryIndex, plan])
                void post({ type: 'renamePlan', requestId: raw.requestId, plan })
                break
              }
              case 'executeRename': {
                if (!rootPath) {
                  void post({
                    type: 'renameResult',
                    requestId: raw.requestId,
                    ok: false,
                    message: '仅本地文件夹工作区支持全书改名写入。',
                    canUndo: false,
                  })
                  break
                }
                const res = await runRename(rootPath, entityBranch, (branch) =>
                  executeRenameInWorkspace(rootPath, currentBookKey, raw.entryIndex, raw.newName, raw.selectedIds, renamePreview, branch)
                )
                void post({ type: 'renameResult', requestId: raw.requestId, ...res })
                publish(res.message)
                break
              }
              case 'undoRename': {
                if (!rootPath) break
                const res = await runRename(rootPath, entityBranch, (branch) =>
                  undoRenameInWorkspace(rootPath, currentBookKey, branch)
                )
                void post({ type: 'undoRenameResult', ...res })
                publish(res.message)
                break
              }
              case 'openDataWorkbench':
                await openDataWorkbench(root)
                break
              case 'openBookshelf':
                await openBookshelf()
                break
              case 'openFile': {
                if (!rootPath) return
                const resolved = path.resolve(rootPath, ...raw.path.split(/[\\/]/))
                const rel = path.relative(rootPath, resolved)
                if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(resolved)) {
                  void post({ type: 'notice', text: '未找到目标文件或路径超出当前工作区。' })
                  return
                }
                const targetDoc = await workspace.openTextDocument(Uri.file(resolved))
                await window.showTextDocument(targetDoc, { viewColumn: vscode.ViewColumn.Beside, preview: true })
                break
              }
              case 'definition': {
                const allDefs = await readBookEntriesWithUris(root)
                const target =
                  (raw.sourcePath
                    ? allDefs.find(
                        (d) =>
                          d.entry.sourcePath &&
                          normalizeBookPath(d.entry.sourcePath) === normalizeBookPath(raw.sourcePath!),
                      )
                    : undefined) ??
                  (allDefs[raw.index]?.entry.name === raw.name ? allDefs[raw.index] : undefined)
                if (!target) {
                  void post({ type: 'notice', text: '未找到目标词条文件' })
                  return
                }
                if (isEntityPath(target.uri.path)) {
                  await commands.executeCommand('vscode.openWith', target.uri, entityViewType)
                } else {
                  const source = await workspace.openTextDocument(target.uri)
                  await window.showTextDocument(source, { viewColumn: vscode.ViewColumn.Beside, preview: true })
                }
                break
              }
              case 'jump': {
                if (!rootPath) return
                let targetUri: vscode.Uri | undefined
                if (raw.sourcePath) {
                  const resolved = path.resolve(rootPath, ...normalizeBookPath(raw.sourcePath).split('/'))
                  const rel = path.relative(rootPath, resolved)
                  if (!rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(resolved)) {
                    targetUri = Uri.file(resolved)
                  }
                }
                if (!targetUri && bookIdx) {
                  const matches = bookIdx.getChapterCatalog().filter((c) => c.id === raw.id)
                  if (matches.length === 1) {
                    targetUri = Uri.file(path.resolve(rootPath, ...normalizeBookPath(matches[0].sourcePath).split('/')))
                  }
                }
                if (!targetUri) {
                  void post({ type: 'notice', text: '未找到目标章节文件' })
                  return
                }
                const targetKey = targetUri.toString()
                jumps.set(targetKey, {
                  line: raw.line,
                  fromOffset: raw.fromOffset,
                  toOffset: raw.toOffset,
                })
                await openChapter(targetUri)
                for (const editor of chapterPanels.values()) if (editor.key === targetKey) editor.reveal()
                break
              }
              case 'entityUpdate': {
                if (expected !== undefined || raw.version !== doc.version) {
                  void post({ type: 'entityConflict', state: buildEntityState(), notice: '文件已在外部更新，请核对后重试。' })
                  return
                }
                const before = doc.getText()
                let after: string
                try {
                  after = patchEntityDocument(before, raw.draft, fallbackName, docRelPath)
                } catch (err) {
                  const msg = err instanceof Error ? err.message : '当前页首格式复杂，请切换到源码修改。'
                  void post({ type: 'entityConflict', notice: msg })
                  return
                }
                const delta = patch(before, after)
                if (delta) {
                  const edit = new vscode.WorkspaceEdit()
                  edit.replace(
                    doc.uri,
                    new vscode.Range(doc.positionAt(delta.start), doc.positionAt(delta.end)),
                    delta.text,
                  )
                  expected = after
                  try {
                    if (!(await workspace.applyEdit(edit)) || doc.getText() !== after) {
                      void post({ type: 'entityConflict', state: buildEntityState(), notice: '写入未生效，已重新同步内容。' })
                      return
                    }
                  } finally {
                    expected = undefined
                  }
                }
                if (bookIdx && docRelPath) {
                  bookIdx.syncEntityBuffer(docRelPath, doc.getText())
                  entities.refresh()
                  refresh.fire(currentBookKey)
                }
                const nextState = buildEntityState()
                void post({
                  type: 'entityAck',
                  version: doc.version,
                  document: nextState.document,
                  report: nextState.report,
                })
                break
              }
            }
          } catch {
            void post({ type: 'notice', text: '设定卡操作未完成，请检查文件权限或切换到源码查看。' })
          }
        }),
      ]

      panel.onDidDispose(() => {
        if (bookIdx && docRelPath) {
          bookIdx.releaseEntityBuffer(docRelPath)
        }
        entityPanels.delete(panel)
        disposed = true
        if (activePanel?.panel === panel) activePanel = undefined
        subscriptions.forEach((d) => d.dispose())
      })

      web.html = html(await editorTemplate(), 'entity')
    },
  }

  const ledgerProvider: vscode.CustomTextEditorProvider = {
    async resolveCustomTextEditor(doc, panel) {
      const web = panel.webview
      web.options = { enableScripts: true, localResourceRoots: [] }
      const root = rootFor(doc.uri)
      const isLocal = root?.scheme === 'file' && doc.uri.scheme === 'file'
      const rootPath = isLocal ? root.fsPath : undefined
      const currentBookKey = bookKeyFor(root)
      const bookIdx = rootPath ? bookIndices.get(rootPath) : undefined
      const docRelPath = rootPath ? toPosixRelativePath(rootPath, doc.uri.fsPath) : 'plots/foreshadowing.yaml'
      const post = (event: HostEvent) => web.postMessage(event)

      if (bookIdx) {
        bookIdx.ensureInitialized()
        bookIdx.syncEntityBuffer(docRelPath, doc.getText())
      }

      let expected: string | undefined
      let disposed = false

      const buildLedgerState = (): LedgerDocumentState => ({
        document: parseForeshadowingLedger(doc.getText(), docRelPath),
        version: doc.version,
        chapters: bookIdx ? bookIdx.getChapterCatalog() : [],
      })

      const publish = (notice?: string) => {
        if (!disposed) void post({ type: 'ledgerDocument', state: buildLedgerState(), notice })
      }

      const subscriptions = [
        panel.onDidChangeViewState(() => {
          if (panel.active) {
            activePanel = { panel, kind: 'ledger', bookKey: currentBookKey }
            if (root && currentBookKey !== bookKeyFor(activeBookRoot)) setActiveBook(root)
            status.hide()
          } else if (activePanel?.panel === panel) {
            activePanel = undefined
          }
        }),
        workspace.onDidSaveTextDocument((savedDoc) => {
          if (savedDoc !== doc) return
          if (bookIdx) {
            bookIdx.syncEntityBuffer(docRelPath, doc.getText())
            updateTree(currentBookKey)
          }
        }),
        workspace.onDidChangeTextDocument((event) => {
          if (event.document !== doc || !event.contentChanges.length) return
          const currentText = doc.getText()
          if (bookIdx) {
            bookIdx.syncEntityBuffer(docRelPath, currentText)
          }
          if (expected === currentText) return
          publish()
        }),
        web.onDidReceiveMessage(async (raw: unknown) => {
          if (!isViewEvent(raw) || disposed) return
          try {
            switch (raw.type) {
              case 'ready':
              case 'reload':
                if (panel.active) activePanel = { panel, kind: 'ledger', bookKey: currentBookKey }
                ledgerPanels.set(panel, { bookKey: currentBookKey, refreshCatalog: () => publish() })
                publish()
                break
              case 'source':
                await commands.executeCommand('vscode.openWith', doc.uri, 'default')
                break
              case 'save':
                await doc.save()
                break
              case 'undo':
              case 'redo':
                if (panel.active) await commands.executeCommand(raw.type)
                break
              case 'openOutline':
                await openOutline(root)
                break
              case 'jump': {
                if (!rootPath) return
                let targetUri: vscode.Uri | undefined
                if (raw.sourcePath) {
                  const resolved = path.resolve(rootPath, ...normalizeBookPath(raw.sourcePath).split('/'))
                  const rel = path.relative(rootPath, resolved)
                  if (!rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(resolved)) {
                    targetUri = Uri.file(resolved)
                  }
                }
                if (!targetUri && bookIdx) {
                  const found = bookIdx.getChapterCatalog().find((c) => c.id === raw.id)
                  if (found) {
                    targetUri = Uri.file(path.resolve(rootPath, ...normalizeBookPath(found.sourcePath).split('/')))
                  }
                }
                if (!targetUri) {
                  void post({ type: 'notice', text: '未找到目标章节文件' })
                  return
                }
                const targetKey = targetUri.toString()
                jumps.set(targetKey, { line: raw.line, fromOffset: raw.fromOffset, toOffset: raw.toOffset })
                await openChapter(targetUri)
                for (const editor of chapterPanels.values()) if (editor.key === targetKey) editor.reveal()
                break
              }
              case 'ledgerUpdate': {
                if (expected !== undefined || raw.version !== doc.version) {
                  void post({ type: 'ledgerConflict', state: buildLedgerState(), notice: '台账已在外部更新，请核对后重试。' })
                  return
                }
                const before = doc.getText()
                let after: string
                try {
                  after = patchForeshadowingLedger(before, raw.items, docRelPath)
                } catch (err) {
                  const msg = err instanceof Error ? err.message : '当前伏笔台账格式复杂，请切换到源码修改。'
                  void post({ type: 'ledgerConflict', notice: msg })
                  return
                }
                const delta = patch(before, after)
                if (delta) {
                  const edit = new vscode.WorkspaceEdit()
                  edit.replace(
                    doc.uri,
                    new vscode.Range(doc.positionAt(delta.start), doc.positionAt(delta.end)),
                    delta.text,
                  )
                  expected = after
                  try {
                    if (!(await workspace.applyEdit(edit)) || doc.getText() !== after) {
                      void post({ type: 'ledgerConflict', state: buildLedgerState(), notice: '写入未生效，已重新同步台账。' })
                      return
                    }
                  } finally {
                    expected = undefined
                  }
                }
                if (bookIdx) {
                  bookIdx.syncEntityBuffer(docRelPath, doc.getText())
                  updateTree(currentBookKey)
                }
                void post({
                  type: 'ledgerAck',
                  version: doc.version,
                  document: parseForeshadowingLedger(doc.getText(), docRelPath),
                })
                break
              }
            }
          } catch {
            void post({ type: 'notice', text: '伏笔台账操作未完成，请检查文件权限或切换到源码查看。' })
          }
        }),
      ]

      panel.onDidDispose(() => {
        if (bookIdx) bookIdx.releaseEntityBuffer(docRelPath)
        ledgerPanels.delete(panel)
        disposed = true
        if (activePanel?.panel === panel) activePanel = undefined
        subscriptions.forEach((d) => d.dispose())
      })

      web.html = html(await editorTemplate(), 'ledger')
    },
  }

  const dataProvider: vscode.CustomTextEditorProvider = {
    async resolveCustomTextEditor(doc, panel) {
      const root = rootFor(doc.uri)
      const isLocal = root?.scheme === 'file' && doc.uri.scheme === 'file'
      const rootPath = isLocal ? root.fsPath : undefined
      const currentBookKey = bookKeyFor(root)
      const docRelPath = rootPath ? toPosixRelativePath(rootPath, doc.uri.fsPath) : path.posix.basename(doc.uri.path)
      const bookIdx = rootPath ? bookIndices.get(rootPath) : undefined
      if (bookIdx) bookIdx.ensureInitialized()
      const boundPaths = bookIdx
        ? bookIdx
            .getEntries()
            .flatMap((e) => (e.dataBindings ?? []).map((b) => b.file))
        : []

      // Strict non-hijacking guard: never take over normal code or config files
      if (!isExperimentDataFile(docRelPath, boundPaths)) {
        void commands.executeCommand('vscode.openWith', doc.uri, 'default')
        panel.dispose()
        return
      }

      const web = panel.webview
      web.options = { enableScripts: true, localResourceRoots: [] }
      let disposed = false

      const buildDataState = (): DataWorkbenchState => ({
        model: buildDataWorkbenchModel({
          bookTitle: rootPath ? path.basename(rootPath) : '实验数据',
          entries: bookIdx ? bookIdx.getEntries() : [],
          previewBranch: rootPath ? storyBranch(rootPath) ?? '' : '',
          chapters: rootPath ? loadBookChaptersForTools(rootPath) : [],
          filterFile: docRelPath,
        }),
        filterFile: docRelPath,
      })

      const sendData = (notice?: string) => {
        if (!disposed) void web.postMessage({ type: 'dataWorkbenchState', state: buildDataState(), notice } satisfies HostEvent)
      }

      const subscriptions = [
        panel.onDidChangeViewState(() => {
          if (panel.active) {
            activePanel = { panel, kind: 'data', bookKey: currentBookKey }
            if (root && currentBookKey !== bookKeyFor(activeBookRoot)) setActiveBook(root)
            status.hide()
          } else if (activePanel?.panel === panel) {
            activePanel = undefined
          }
        }),
        workspace.onDidChangeTextDocument((event) => {
          if (event.document !== doc) return
          if (bookIdx && rootPath) bookIdx.syncEntityFile(docRelPath)
          sendData()
        }),
        web.onDidReceiveMessage(async (raw: unknown) => {
          if (!isViewEvent(raw) || disposed) return
          try {
            switch (raw.type) {
              case 'ready':
              case 'reload':
                dataEditorPanels.set(panel, { bookKey: currentBookKey, refresh: sendData })
                bookIdx?.syncFromDisk(false)
                sendData()
                break
              case 'source':
                await commands.executeCommand('vscode.openWith', doc.uri, 'default')
                break
              case 'openOutline':
                await openOutline(root)
                break
              case 'openLedger':
                await openLedger(root)
                break
              case 'openDataWorkbench':
                await openDataWorkbench(root)
                break
              case 'openBookshelf':
                await openBookshelf()
                break
              case 'openFile': {
                if (!rootPath) return
                const resolved = path.resolve(rootPath, ...raw.path.split(/[\\/]/))
                const rel = path.relative(rootPath, resolved)
                if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(resolved)) {
                  sendData('未找到目标文件或路径超出当前工作区。')
                  return
                }
                const targetDoc = await workspace.openTextDocument(Uri.file(resolved))
                await window.showTextDocument(targetDoc, { viewColumn: vscode.ViewColumn.Beside, preview: true })
                break
              }
              case 'jump': {
                if (!rootPath || !raw.sourcePath) return
                const resolved = path.resolve(rootPath, ...normalizeBookPath(raw.sourcePath).split('/'))
                const rel = path.relative(rootPath, resolved)
                if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(resolved)) {
                  sendData('未找到目标章节文件')
                  return
                }
                const targetUri = Uri.file(resolved)
                const targetKey = targetUri.toString()
                jumps.set(targetKey, { line: raw.line, fromOffset: raw.fromOffset, toOffset: raw.toOffset })
                await openChapter(targetUri)
                for (const editor of chapterPanels.values()) if (editor.key === targetKey) editor.reveal()
                break
              }
              case 'syncDataUsage': {
                if (!rootPath) return
                const res = await syncDataUsageInWorkspace(rootPath, currentBookKey, raw)
                sendData(res.message)
                break
              }
            }
          } catch {
            sendData('实验数据操作未完成，请检查文件权限。')
          }
        }),
      ]

      panel.onDidDispose(() => {
        disposed = true
        dataEditorPanels.delete(panel)
        if (activePanel?.panel === panel) activePanel = undefined
        subscriptions.forEach((d) => d.dispose())
      })

      web.html = html(await editorTemplate(), 'data')
    },
  }

  const syncWatchedFile = (uri: vscode.Uri, kind: 'create' | 'change' | 'delete') => {
    const root = rootFor(uri)
    if (!root || root.scheme !== 'file' || uri.scheme !== 'file') {
      if (kind !== 'change' || !uri.path.includes('/chapters/')) updateTree()
      return
    }
    const rel = toPosixRelativePath(root.fsPath, uri.fsPath)
    const idx = bookIndices.get(root.fsPath)
    const bk = bookKeyFor(root)
    if (rel === '.novel/cache/agent-activity.json') {
      for (const cp of chapterPanels.values()) {
        if (cp.bookKey === bk) cp.pushActivity()
      }
      return
    }
    if (rel.startsWith('.novel/tasks/records/')) {
      refreshBookTasks(root.fsPath)
      return
    }
    if (kind === 'delete') {
      idx.removeFile(rel)
      updateTree(bk)
      return
    }
    if (rel.startsWith('chapters/') || (!rel.includes('/') && isWorkspaceChapter(root.fsPath, rel))) {
      idx.syncChapterFile(rel)
      if (kind === 'create') chapters.refresh()
      if (activeBookRoot && bookKeyFor(activeBookRoot) === bk) {
        renderBookChrome()
      }
      for (const ep of entityPanels.values()) {
        if (ep.bookKey === bk) ep.refreshReferences()
      }
      outlinePanels.get(bk)?.refresh()
      dataPanels.get(bk)?.refresh()
      for (const dp of dataEditorPanels.values()) {
        if (dp.bookKey === bk) dp.refresh()
      }
      return
    }
    if (
      rel.startsWith('entities/') || rel.startsWith('world/') ||
      rel.startsWith('sources/') ||
      rel === 'plots/foreshadowing.yaml' ||
      rel.startsWith('results/')
    ) {
      idx.syncEntityFile(rel)
      updateTree(bk)
    }
  }

  const importManuscriptWizard = async (arg?: unknown) => {
    const argUri = unwrapCommandUri(arg)
    let sources: vscode.Uri[] = []
    if (argUri && argUri.scheme === 'file') {
      sources = [argUri]
    } else {
      const picked = await window.showOpenDialog({
        canSelectMany: true,
        filters: { '书稿': ['txt', 'md', 'markdown'] },
        openLabel: '预览旧稿（支持多选）',
      })
      sources = (picked ?? []).filter((u) => u.scheme === 'file')
    }
    if (!sources.length) return

    let pick: { parts: string[]; label: string } | undefined
    let defaultTitle = '导入新书'

    if (sources.length === 1) {
      const source = sources[0]
      defaultTitle = path.parse(source.fsPath).name
      let previews: ReturnType<typeof previewManuscript>
      try {
        previews = previewManuscript(source.fsPath)
      } catch (err) {
        const message =
          err instanceof Error && err.message.trim()
            ? err.message
            : '未能读取所选文件。请选择正文文件，跳过项目说明和隐藏目录。'
        void window.showErrorMessage(`${message} 原件未改动。`)
        return
      }
      const options = previews.flatMap(({ encoding, text, chapters }) =>
        (chapters.length > 1 ? [chapters, [text]] : [[text]]).map((parts) => ({
          label: encoding.toUpperCase() + (parts.length === 1 ? ' · 整篇保留' : ' · 分为 ' + parts.length + ' 章'),
          description: path.basename(source.fsPath),
          detail: parts
            .slice(0, 4)
            .map(describeManuscriptPart)
            .join('　／　'),
          parts,
        })),
      )
      if (!options.length) {
        void window.showWarningMessage('未能按常见编码识别有效正文（支持 UTF-8、UTF-16 与 GB18030）。原件未改动。')
        return
      }
      pick = await window.showQuickPick(options, { title: '核对文字与分章 · 原件保持不变' })
    } else {
      defaultTitle = path.basename(path.dirname(sources[0].fsPath)) || '导入新书'
      let batch: ReturnType<typeof previewManuscriptBatch>
      try {
        batch = previewManuscriptBatch(sources.map((u) => u.fsPath))
      } catch (err) {
        const message = err instanceof Error && err.message.trim() ? err.message : '未能读取所选文件。'
        void window.showErrorMessage(`${message} 原件未改动。`)
        return
      }
      const option = {
        label: `批量导入 ${batch.chapters.length} 个文件为 ${batch.chapters.length} 章` +
          (batch.skipped.length ? `（已跳过 ${batch.skipped.length} 个说明或无效文件）` : ''),
        description: batch.files.map((f) => `${f.name}(${f.encoding.toUpperCase()})`).slice(0, 4).join('、'),
        detail: batch.chapters
          .slice(0, 4)
          .map(describeManuscriptPart)
          .join('　／　'),
        parts: batch.chapters,
      }
      pick = await window.showQuickPick([option], { title: '核对批量导入清单 · 原件保持不变' })
    }

    if (!pick) return
    const title = await window.showInputBox({
      title: '新书名称',
      value: defaultTitle,
      validateInput: name => isValidImportTitle(name) ? undefined : '请填写可用的书名，避开首尾空白、开头或结尾的点及文件名保留字符。',
    })
    if (!title) return
    const defaultShelf = readBookshelfRoot()
    const [parent] =
      (await window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        defaultUri: defaultShelf && fs.existsSync(defaultShelf) ? Uri.file(defaultShelf) : undefined,
        openLabel: '在此新建书稿副本',
      })) ?? []
    if (parent?.scheme !== 'file') return
    let root: string
    try {
      root = importManuscript(parent.fsPath, title, pick.parts)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code
      const detail =
        code === 'EEXIST' || (err instanceof Error && err.message.includes('已存在'))
          ? err instanceof Error
            ? err.message
            : `目标目录已存在同名文件夹「${title}」，请更换新书名或保存位置。原件未改动。`
          : code === 'EACCES' || code === 'EPERM'
            ? '目标目录没有写入权限，已取消导入。原件未改动。'
            : err instanceof Error && err.message.includes('新书名')
              ? `${err.message} 原件未改动。`
              : '写入新书副本时中断，已自动清理未完成的暂存目录。原件未改动。'
      void window.showErrorMessage(detail)
      return
    }
    await syncBookToRegistry(Uri.file(root))
    const openChoice = await window.showQuickPick(
      [
        { label: '$(empty-window) 在新窗口打开（推荐）', mode: 'new' as const },
        { label: '$(window) 在当前窗口打开', mode: 'current' as const },
        { label: '$(add) 并排挂载到当前窗口（Attach）', mode: 'attach' as const },
      ],
      { title: `已生成新书副本「${title}」 · 原件未改动`, placeHolder: '选择打开方式（按 Esc 可稍后在书架打开）' },
    )
    if (openChoice) await openBookWithMode(root, openChoice.mode)
  }

  const tools = bookTools({
    active: () => activeBookRoot,
    profile: () => authorProfile,
    sync(dir, rel) {
      const idx = bookIndices.get(dir)
      idx.ensureInitialized()
      idx.syncEntityFile(rel)
      entities.refresh()
      threads.refresh()
    },
    openCard: openEntity, openData: openDataWorkbench,
  })
  const restoreViews = () => layoutDirector.restoreViews()
  const seen = () => context.globalState.update(SETUP_SEEN_KEY, true)
  const currentProofKey = () => {
    const root = activeBookRoot?.scheme === 'file' ? activeBookRoot.fsPath : undefined
    const branch = root && storyBranch(root)
    return root && branch ? proofSetting(root, branch) : undefined
  }
  const openSetup = setupEntry({
    storage: authorStorage, shelf: readBookshelfRoot, seen, currentProofKey,
    bookTreeVisible: () => chaptersView.visible || entitiesView.visible || threadsView.visible,
    emptyWindow: () => !workspace.workspaceFolders?.length && !hasOpenAnyFileTab(),
    html: async () => html(await editorTemplate(), 'setup'),
    switchBook: () => openBookSwitcher(true),
    configureModel: cfg => selectModelSource(cfg),
    async testModel(signal) {
      const revision = modelRevocationEpoch
      const active = () => revision === modelRevocationEpoch && workspace.isTrusted && !signal.aborted
      const cfg = await resolveManualModelConfig()
      if (!active()) return { ok: false, message: '测试已取消。' }
      if (!cfg) return { ok: false, message: '自配接口尚未启用，请先选择服务商并输入密钥。' }
      const accepted = await window.showWarningMessage('向 ' + new URL(cfg.url).host + ' 测试连接？',
        { modal: true, detail: '只发送「请只回复：就绪」，可能产生费用。' }, '发送一次')
      if (accepted !== '发送一次' || !active()) return { ok: false, message: '测试已取消。' }
      const ctrl = new AbortController()
      activeModelRequests.add(ctrl)
      const cancel = () => ctrl.abort()
      signal.addEventListener('abort', cancel, { once: true })
      const timer = setTimeout(cancel, 12_000)
      const started = Date.now()
      try {
        const res = await requestCandidateWithStatus(cfg, '请只回复：就绪', true, ctrl.signal)
        const ms = Date.now() - started
        if (res.text) return { ok: true, message: `连接成功（${(ms / 1000).toFixed(1)} 秒）· 模型响应正常` }
        return { ok: false, message: '连接未通过：请检查密钥、额度或网络。' }
      } catch {
        return { ok: false, message: '连接超时或失败，请检查本机网络与端点。' }
      } finally {
        signal.removeEventListener('abort', cancel)
        activeModelRequests.delete(ctrl)
        clearTimeout(timer)
      }
    },
    openExisting: root => openBookWithMode(root, 'current'),
    approveImport: imports.approve,
    async openImported(root, profile, approval) {
      await openBookWithMode(root, 'current', { revision: profile.revision, approval })
    },
    async createBook(rawTitle, profile, includeBrief, tavernCards) {
      const title = rawTitle.trim()
      if (!validBookName(title)) return { ok: false, message: '请换一个可以用作文件夹名的书名。' }
      const shelf = profile.paths.shelf
      if (!shelf) return { ok: false, message: '请先选择默认书柜目录。' }
      let targetDir: string
      try {
        targetDir = bookDestination(shelf, title, true)
        if (!fs.existsSync(shelf)) fs.mkdirSync(shelf, { recursive: true })
        fs.mkdirSync(targetDir, { recursive: false })
      } catch (err) {
        return { ok: false, message: err instanceof Error && !('code' in err) ? err.message : '未能建立书稿目录，请检查是否重名。' }
      }
      const d = profile.defaults
      const created = initNovelProject(targetDir, title, {
        template: d.template,
        initializeHistory: d.autoGitCommitOnSnapshot,
        // Older webviews send no card selection and retain the legacy entities/ starter layout.
        starter: { ...bookStarter(d, d.template, includeBrief), persona: tavernCards ? d.persona : undefined },
        tavernCards,
      })
      if (!created.history && d.autoGitCommitOnSnapshot) {
        void window.showWarningMessage(created.message)
      }
      const rootUri = Uri.file(targetDir)
      await syncBookToRegistry(rootUri)
      await openBookWithMode(targetDir, 'current', { revision: profile.revision })
      return { ok: true }
    },
    status: () => {
      const activeDir = activeBookRoot?.scheme === 'file' ? activeBookRoot.fsPath : undefined
      const branch = activeDir ? storyBranch(activeDir) : undefined
      let pendingTicketCount = 0
      if (activeDir && branch && isBookRootDir(activeDir)) {
        try {
          pendingTicketCount = listRevisionTaskRecords(activeDir).filter(t => t.background && t.branch === branch && t.status === 'pending_review').length
        } catch { /* ignore */ }
      }
      return {
        hasBook: Boolean(activeBookRoot), subscription: hasSubscription, pendingTicketCount,
        localCheck: Boolean(activeDir && branch && workOrders.enabled(activeDir, branch)),
        modelStatus: !cachedModelAvailable ? '自配接口未启用' : models.saved
          ? '自配接口已保存至本机' : '正在使用本机环境变量',
      }
    },
    async apply(profile, options) {
      cancelProofs()
      const previous = authorProfile?.defaults
      if (previous?.ticketPolicy !== profile.defaults.ticketPolicy || previous?.channel !== profile.defaults.channel ||
          previous?.tokenBudget !== profile.defaults.tokenBudget) consent.invalidate()
      if (profile.defaults.channel === 'offline') abortAllModelRequests()
      if (profile.defaults.ticketPolicy === 'localOnly' || profile.defaults.channel === 'offline') {
        background.revoke('custom')
        background.revoke('subscription')
      }
      authorProfile = profile
      if (!options.openBook && options.proofKey && options.proofKey === currentProofKey()) {
        const enabled = profile.defaults.enableBookChecks
        if (enabled !== (context.globalState.get<boolean>(options.proofKey) === true)) {
          if (!enabled) background.revoke('local')
          await context.globalState.update(options.proofKey, enabled || undefined)
        }
      }
      sourceRevision = profile.revision
      renderBookChrome()
      await saveBookshelfRoot(profile.paths.shelf)
      updatingIde = true
      try {
        if (!await syncProfileToIdeConfig(profile)) {
          void window.showWarningMessage('设置已保存在本机，部分宿主设置未能同步。请检查用户设置文件。')
        }
      } finally { updatingIde = false }
      for (const panel of chapterPanels.keys()) {
        const event: HostEvent = { type: 'authorDefaults', author: chapterDefaults(profile) }
        void panel.webview.postMessage(event)
      }
      bookshelfPanel?.refresh()
      updateTicketStatus()
      if (!options.openBook && (activeBookRoot || !workspace.workspaceFolders?.length)) {
        await layoutDirector.applyLayout(profile.defaults.layout, profile.defaults.foldPanels)
      }
    },
  })
  updateTicketStatus()
  if (workspace.onDidChangeConfiguration) context.subscriptions.push(workspace.onDidChangeConfiguration(event => {
    if (updatingIde || !event.affectsConfiguration('novelcraft') || !authorStorage) return
    const stored = readAuthorProfile(authorStorage)
    const previous = authorProfile ?? stored.profile
    // ConfigurationChangeEvent is a delta. Rebase only when a different
    // window saved a new revision. A font edit must never reset localOnly.
    const external = stored.saved && stored.profile.revision !== sourceRevision
    const base = external ? stored.profile : previous
    const changed = readIdeSettings(base, event)
    const next = external ? readIdeSettings(changed) : changed
    if (JSON.stringify(previous) === JSON.stringify(next)) return
    const layoutChanged = previous.defaults.layout !== next.defaults.layout
    sourceRevision = stored.profile.revision
    // Other windows mirror their saves into IDE settings one field at a
    // time. Don't write intermediate settings back into their new profile.
    if (stored.saved && changed !== base) {
      const result = saveAuthorProfile(authorStorage, sourceRevision, next.defaults, next.paths)
      if (result.ok) {
        authorProfile = result.profile
        sourceRevision = result.profile.revision
      } else {
        // The IDE has already saved the change. Enforce it now, especially
        // a revocation, without overwriting another writer's file or lock.
        authorProfile = { ...next, revision: randomBytes(16).toString('hex') }
        void window.showWarningMessage('用户设置已在本窗口生效，未能同步到写作档案。' + result.message)
      }
    } else authorProfile = stored.saved ? next : { ...next, revision: randomBytes(16).toString('hex') }
    if (previous.defaults.ticketPolicy !== next.defaults.ticketPolicy ||
        previous.defaults.channel !== next.defaults.channel || previous.defaults.tokenBudget !== next.defaults.tokenBudget) {
      consent.invalidate()
      if (next.defaults.channel === 'offline') abortAllModelRequests()
      if (next.defaults.ticketPolicy === 'localOnly' || next.defaults.channel === 'offline') {
        background.revoke('subscription')
        background.revoke('custom')
      }
    }
    if (next.paths.shelf !== previous.paths.shelf) void saveBookshelfRoot(next.paths.shelf)
    cancelProofs()
    for (const panel of chapterPanels.keys()) {
      const author = chapterDefaults(authorProfile)
      void panel.webview.postMessage({ type: 'authorDefaults', author } satisfies HostEvent)
    }
    bookshelfPanel?.refresh()
    renderBookChrome()
    updateTicketStatus()
    if (layoutChanged && chapterPanels.size) void layoutDirector.applyLayout(next.defaults.layout, next.defaults.foldPanels)
  }))
  context.subscriptions.push(
    chapters,
    entities,
    threads,
    chaptersView,
    entitiesView,
    threadsView,
    watch,
    flatWatch,
    flatWatch.onDidCreate(uri => syncFlat(uri, 'create')),
    flatWatch.onDidDelete(uri => syncFlat(uri, 'delete')),
    flatWatch.onDidChange(uri => syncFlat(uri, 'change')),
    refresh,
    status,
    bookStatus,
    ticketStatus,
    commands.registerCommand('novelcraft.setup', () => openSetup()),
    commands.registerCommand('novelcraft.importExisting', () => openSetup(false, true)),
    commands.registerCommand('novelcraft.importDrafts', imports.show),
    commands.registerCommand('novelcraft.backgroundTasks', workOrders.show),
    commands.registerCommand('novelcraft.inspectChapter', inspectActiveChapter),
    commands.registerCommand('novelcraft.revokeSession', revokeSession),
    commands.registerCommand('novelcraft.restoreViews', restoreViews),
    commands.registerCommand('novelcraft.createCard', tools.card),
    commands.registerCommand('novelcraft.importTavernAsset', tools.tavern),
    commands.registerCommand('novelcraft.importExperimentResult', tools.result),
    commands.registerCommand('novelcraft.configureFlash', async () => {
      const key = (await window.showInputBox({
        title: '墨枢 · DeepSeek Flash', prompt: '密钥仅存于本机安全存储，后台授权可随时撤销。', password: true,
      }))?.trim()
      if (!key) return
      const validated = deepSeekFlash({ DEEPSEEK_API_KEY: key })
      if (!validated) return
      if (!await selectModelSource(validated)) return
      void window.showInformationMessage('已设置 DeepSeek Flash，授权方式可在写作设置中调整。')
    }),
    commands.registerCommand('novelcraft.switchBook', () => openBookSwitcher()),
    commands.registerCommand('novelcraft.openBookshelf', openBookshelf),
    commands.registerCommand('novelcraft.importManuscript', importManuscriptWizard),
    commands.registerCommand('novelcraft.useDeepSeekFlash', async () => {
      if (!deepSeekFlash(process.env)) {
        void window.showInformationMessage('未读取到 DEEPSEEK_API_KEY。请设置本机环境变量并重启宿主，或使用「配置自配兼容模型接口」。')
        return
      }
      if (!await selectModelSource('flash')) return
      void window.showInformationMessage('已选择 DeepSeek Flash。仅在逐次确认后向 api.deepseek.com 发送所选材料。')
    }),
    commands.registerCommand('novelcraft.useEnvironmentModel', async () => {
      if (!manualModel(process.env)) {
        void window.showInformationMessage('未找到完整的墨枢环境变量配置，保留原设置。')
        return
      }
      if (!await selectModelSource('environment')) return
      void window.showInformationMessage('已选择本机环境变量配置。授权方式可在写作设置中调整。')
    }),
    commands.registerCommand('novelcraft.configureManualModel', async () => {
      const prev = await models.address()
      const url = (await window.showInputBox({
        title: '配置自配兼容模型接口 (1/3)',
        prompt: '输入完整 HTTPS 聊天补全端点（例如 https://api.example.com/v1/chat/completions）',
        value: prev?.url ?? '',
      }))?.trim()
      if (!url) return
      const model = (await window.showInputBox({
        title: '配置自配兼容模型接口 (2/3)',
        prompt: '输入模型名称',
        value: prev?.model ?? '',
      }))?.trim()
      if (!model) return
      const key = (await window.showInputBox({
        title: '配置自配兼容模型接口 (3/3)',
        prompt: '输入 API 密钥（仅存入宿主本地安全存储 SecretStorage，不写入书稿或日志）',
        password: true,
      }))?.trim()
      if (!key) return
      const validated = manualModel({
        NOVELCRAFT_CHAT_URL: url,
        NOVELCRAFT_MODEL: model,
        NOVELCRAFT_API_KEY: key,
      })
      if (!validated) {
        void window.showErrorMessage('接口地址或模型名无效（仅支持无查询参数的 HTTPS 地址）。未保存。')
        return
      }
      if (!await selectModelSource(validated)) return
      void window.showInformationMessage('已配置自配兼容模型接口，密钥仅保存于本机安全存储。')
    }),
    commands.registerCommand('novelcraft.disableManualModel', async () => {
      if (!await selectModelSource('disabled')) return
      void window.showInformationMessage('已停用自配接口并清除宿主保存的密钥。系统环境变量保持原样。')
    }),
    commands.registerCommand('novelcraft.initBook', () => initBookWizard()),
    commands.registerCommand('novelcraft.cloneExampleBook', cloneExampleBookWizard),
    commands.registerCommand('novelcraft.open', openChapter),
    commands.registerCommand('novelcraft.openEntity', openEntity),
    commands.registerCommand('novelcraft.openLedger', openLedger),
    commands.registerCommand('novelcraft.openOutline', openOutline),
    commands.registerCommand('novelcraft.openDataWorkbench', openDataWorkbench),
    commands.registerCommand('novelcraft.new', create),
    ...(
      [
        'source',
        'parallel',
        'export',
        'snapshot',
        'find',
        'replace',
        'gotoDefinition',
        'peekDefinition',
        'findReferences',
        'navigateBack',
        'addNote',
        'readBook',
        'traceEvidence',
        'handoffAssistant',
        'renameEntity',
      ] as const
    ).map((command) =>
      commands.registerCommand('novelcraft.' + command, () => {
        if (!activePanel?.panel.active) return
        if (command === 'navigateBack' && activePanel.kind === 'entity') {
          return navigateBack(activePanel.bookKey)
        }
        const event: HostEvent = { type: 'chapterCommand', command }
        return activePanel.panel.webview.postMessage(event)
      }),
    ),
    commands.registerCommand('novelcraft.refresh', () => {
      for (const rootUri of discoverWorkspaceBooks()) {
        if (rootUri.scheme === 'file') {
          bookIndices.get(rootUri.fsPath).syncFromDisk(true)
        }
      }
      renderBookChrome()
      updateTree()
    }),
    workspace.onDidChangeWorkspaceFolders(() => {
      const { active } = getBookScope()
      setActiveBook(active)
    }),
    watch.onDidCreate((uri) => syncWatchedFile(uri, 'create')),
    watch.onDidDelete((uri) => syncWatchedFile(uri, 'delete')),
    watch.onDidChange((uri) => syncWatchedFile(uri, 'change')),
    window.registerCustomEditorProvider(chapterViewType, chapterProvider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    window.registerCustomEditorProvider(entityViewType, entityProvider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    window.registerCustomEditorProvider(ledgerViewType, ledgerProvider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    window.registerCustomEditorProvider(dataViewType, dataProvider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
  )

  // Initialize active book chrome & auto-land into NovelCraft sidebar + chapter editor
  const readTabInput = (tab: vscode.Tab): { viewType?: string; uri?: unknown; modified?: unknown; original?: unknown } | undefined => {
    const input = tab.input
    if (!input || typeof input !== 'object') return undefined
    return input as { viewType?: string; uri?: unknown; modified?: unknown; original?: unknown }
  }
  const hasOpenNovelEditorTab = (rootUri: vscode.Uri): boolean => {
    const targetKey = bookKeyFor(rootUri)
    for (const group of window.tabGroups.all) {
      for (const tab of group.tabs) {
        const inp = readTabInput(tab)
        if (!inp || inp.viewType !== chapterViewType) continue
        const uri = extractUriLike(inp.uri)
        if (!uri) continue
        const resolvedRoot = findBookRootFromFile(uri.fsPath, [rootUri.fsPath])
        if (resolvedRoot && canonicalBookKey(resolvedRoot) === targetKey) return true
      }
    }
    return false
  }
  const hasOpenAnyFileTab = (): boolean => {
    for (const group of window.tabGroups.all) {
      for (const tab of group.tabs) {
        const inp = readTabInput(tab)
        if (!inp) continue
        if (typeof inp.viewType === 'string' && inp.viewType.startsWith('novelcraft.')) return true
        if (extractUriLike(inp.uri) || extractUriLike(inp.modified) || extractUriLike(inp.original)) return true
      }
    }
    return false
  }
  const openBookLanding = async (rootUri: vscode.Uri, openChapterEvenIfTextTab: boolean) => {
    try {
      if (authorProfile?.defaults.layout === 'ide') {
        await commands.executeCommand('workbench.view.explorer')
      } else if (authorProfile?.defaults.layout !== 'focus' || !authorProfile.defaults.foldPanels) {
        await commands.executeCommand('workbench.view.extension.novelcraft')
      }
    } catch {
      // Keep chapter resume working even if sidebar focus is unavailable.
    }
    const shouldOpenChapter = openChapterEvenIfTextTab
      ? !hasOpenNovelEditorTab(rootUri)
      : !hasOpenAnyFileTab()
    if (shouldOpenChapter) {
      await openResumeChapterForBook(rootUri)
    }
  }

  const initialScope = getBookScope()
  const pendingResume = readPendingResumeBook()
  const pendingExpired = Boolean(pendingResume && Date.now() - pendingResume.at > PENDING_RESUME_TTL_MS)
  if (pendingExpired) {
    void context.globalState.update(PENDING_RESUME_BOOK_KEY, undefined)
  }
  const pendingMatched = Boolean(
    pendingResume &&
    !pendingExpired &&
    initialScope.active &&
    bookKeyFor(initialScope.active) === pendingResume.bookKey,
  )
  setActiveBook(initialScope.active, { refreshTree: false })
  if (pendingMatched && initialScope.active) {
    void context.globalState.update(PENDING_RESUME_BOOK_KEY, undefined)
    const root = initialScope.active.fsPath
    const branch = storyBranch(root)
    const first = configureFirstChapter(root, pendingResume?.revision ? { revision: pendingResume.revision } : undefined)
    void openBookLanding(initialScope.active, true).then(() => {
      if (!first || bookKeyFor(activeBookRoot) !== pendingResume?.bookKey) return
      showFirstTip(first)
      if (pendingResume?.receipt && authorStorage && branch && workspace.isTrusted) {
        const approved = takeBootstrap(authorStorage, pendingResume.receipt, pendingResume.bookKey, branch, first)
        if (approved) void imports.start(root, approved)
      }
    })
  } else if (
    initialScope.active &&
    (workspace.workspaceFolders?.length ?? 0) === 1 &&
    workspace.workspaceFolders![0].uri.scheme === 'file' &&
    bookKeyFor(workspace.workspaceFolders![0].uri) === bookKeyFor(initialScope.active) &&
    isBookRootDir(initialScope.active.fsPath) &&
    !hasOpenAnyFileTab()
  ) {
    void openBookLanding(initialScope.active, false)
  }
  const welcome = firstRunChoice({
    local: Boolean(authorStorage) && workspace.isTrusted !== false,
    seen: context.globalState.get<boolean>(SETUP_SEEN_KEY) === true,
    used: Boolean(storedAuthor.saved || storedAuthor.readOnly || readBookRegistry().length || readBookshelfRoot() || models.configured),
    book: !!initialScope.active, workspace: !!workspace.workspaceFolders?.length,
    openFile: hasOpenAnyFileTab(),
  })
  if (welcome === 'open') void openSetup(true)
  if (welcome === 'invite') {
    void seen()
    void window.showInformationMessage('墨枢可以帮你选纸面、设置书柜和新建作品。', '写作设置与引导')
      .then(action => { if (action) void openSetup() })
  }
}
