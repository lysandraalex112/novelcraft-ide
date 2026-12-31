import {
  type FontKind,
  type MeasureKind,
  type PaperTheme,
  type ParagraphGapKind,
  type QuoteStyleKind,
} from '../../../shared/authorPresets'
import { type ChapterDefaults, type SetupState, type SetupRequest } from '../../../shared/authorProfile'
import type { TraceHint } from '../../../shared/evidenceProtocol'
import {
  EvidenceDesk, readLearning, styleRequest, learnSavedChanges,
  type EvidenceAction, type EvidenceResult, type StyleAction, type StyleResult,
  assembleContextPack, beginReading, planSafeReadingUndo, readingUndoRecord, type ReadingRequest, type ReadingResult, type ReadingUndoRecord,
  appendForeshadowingItem,
  applyImportedTaskResult, BACKGROUND_LABELS, selectionTouchesNote,
  applyRenameToParagraphsWithSpans,
  BookIndex,
  buildDataWorkbenchModel, planDataUsageEdit, type DataUsageSyncPayload,
  chapterFromText,
  defaultBookAccent,
  entryFromText,
  entryUniqueKey,
  IncrementalChapterLinter,
  isTaskMatchingScope,
  lintChapterTimeline,
  nextBookAccent,
  parseEntityDocument,
  parseForeshadowingLedger,
  patchChapterMeta,
  patchEntityDocument,
  patchForeshadowingLedger,
  planEntityRename,
  planSafeRenameRollbackForFile,
  resolveChapterTimeline,
  updateFrontmatterScalar,
  withParagraphs,
  type ActiveTaskInfo,
  type AgentActivityState,
  type BookAccent,
  type BookshelfActionKind,
  type BookshelfState,
  type ChapterCatalogItem,
  type ChapterWorkspaceSnapshot,
  type DataWorkbenchModel,
  type Diagnostic,
  type EntityDocument,
  type EntityDraft,
  type EntryReferenceReport,
  type ForeshadowingItem,
  type ForeshadowingLedgerDocument,
  type MarkPreset,
  type OutlineChapterRow,
  type ParallelSource,
  type RecoveryDraft,
  type RenameFileSnapshot,
  type RenamePlan,
  type RenameUndoConflict,
  type ResolvedChapterTime,
  type ReturnOrigin,
  type ReviewBaseline,
  type RevisionTaskRecord,
  type ThreeWayMergeResult,
} from '../../../core/src/browser'
import type {
  ChapterCommand,
  ChapterSummary,
  DocumentState,
  HandoffResult,
  NavigationOriginPayload,
} from '../../../shared/protocol'
import {
  book,
  branches,
  buildBranchParagraphs,
  entitySeedMarkdown,
  lore,
  markdown,
  scholarlyBook,
  scholarlyLore,
  scholarlySuggestions,
  suggestions,
  type Change,
  type Chapter,
  type Entry,
} from '../book'

export const themes: Record<PaperTheme, string> = {
  host: '宿主', ink: '墨玉', xuan: '宣纸', ivory: '霜白', parchment: '羊皮',
  antigravity: '反重力', tokyo: '东京夜', solarized: '深青', daylight: '清亮', sakura: '樱雾',
}
export const fonts: Record<FontKind, string> = { song: '宋体', kai: '楷体', sans: '黑体', mono: '等宽' }
export const markModes: Record<MarkPreset, { label: string; desc: string }> = {
  immerse: { label: '沉浸', desc: '正文保持素净，异常只在段号区提示' },
  write: { label: '写作', desc: '人物淡色点线、设定引用和伏笔上标，悬停可查详情' },
  research: { label: '考据', desc: '展开引用关系、数据校验、批注和待核对的矛盾' },
}
export type DemoPreset = 'novel' | 'scholarly'

export type Preferences = {
  authorRevision?: string
  trayDock?: 'right' | 'bottom'
  trayWidth?: number
  trayHeight?: number
  theme: PaperTheme
  font: FontKind
  size: number
  line: number
  indent: boolean
  notes: boolean
  marks: boolean
  markMode: MarkPreset
  numbers: boolean
  measure?: MeasureKind
  paragraphGap?: ParagraphGapKind
  quoteStyle?: QuoteStyleKind
}

export const defaults: Preferences = {
  theme: 'host',
  font: 'song',
  size: 18,
  line: 2,
  indent: true,
  notes: true,
  marks: true,
  markMode: 'write',
  numbers: true,
}

export function chapterPreferences(author?: ChapterDefaults, saved?: Partial<Preferences>): Preferences {
  if (saved && saved.authorRevision === author?.revision) {
    const markMode = normalizeMarkMode(saved.markMode, saved.marks)
    return { ...defaults, ...saved, markMode, marks: markMode !== 'immerse' }
  }
  if (!author) return defaults
  const markMode = author.paper.markMode ?? (author.layout === 'research' ? 'research' : author.layout === 'focus' ? 'immerse' : 'write')
  return {
    ...defaults,
    ...author.paper,
    authorRevision: author.revision,
    markMode,
    marks: markMode !== 'immerse',
  }
}
export type SetupBridge = {
  native: boolean
  state: SetupState
  send(request: SetupRequest): void
}

export type ConflictState = {
  base: { lines: string[]; title: string; beat: string }
  local: { lines: string[]; title: string; beat: string }
  external: DocumentState
  merge: ThreeWayMergeResult
  metaMerge: { title: string; beat: string; titleConflict: boolean; beatConflict: boolean }
}

export type TaskSubmitOutcome = {
  taskPath?: string
  copyFailed?: boolean
  saved: boolean
  archivedPath?: string
}

export type JumpRequest = {
  id: string
  reviseQuote?:string
  sourcePath?: string
  line: number
  fromOffset?: number
  toOffset?: number
}

export type HandoffRequest = {
  background?: 'subscription' | 'custom'
  custom?: boolean
  materials?:RevisionTaskRecord['materials']
  markdown: string
  selectionText: string
  line: number
  fromOffset: number
  toOffset: number
  openSidebar: boolean
  copy: boolean
  chapterId?: string
  chapterTitle?: string
  sourcePath?: string
  baseParagraphs?: string[]
  instruction?: string
  title?: string
  contextSummary?: { totalTokens: number; budgetTokens: number; includedCount: number }
}

export type RenameExecuteOutcome = {
  ok: boolean
  message: string
  canUndo: boolean
}

export type { DataUsageSyncPayload }

export type RegisterForeshadowingPayload = {
  title: string
  keyword: string
  description: string
  plantedChapter: string
  expectedResolveChapter: string
}

export type EntityBridge = {
  native: boolean
  document: EntityDocument
  entries: Entry[]
  report: EntryReferenceReport
  canUndoRename?: boolean
  returnOrigin?: ReturnOrigin
  conflict?: string
  saveDraft(draft: EntityDraft): boolean
  saveFile?(): void
  reload?(): void
  refreshReferences?(): void
  openSource?(): void
  openFile?(path: string): void
  openDefinition?(index: number): void
  jump?(target: JumpRequest): void
  navigateBack?(): void
  history?(op: 'undo' | 'redo'): void
  planRename?(entryIndex: number, newName: string): Promise<RenamePlan>
  executeRename?(entryIndex: number, newName: string, selectedIds: string[]): Promise<RenameExecuteOutcome>
  undoRename?(): Promise<RenameExecuteOutcome> | RenameExecuteOutcome
  copy(text: string): Promise<void>
  onCommand?(handler: (command: ChapterCommand) => void): () => void
  rawSource?(): string
}

export type LedgerBridge = {
  native: boolean
  document: ForeshadowingLedgerDocument
  chapters: ChapterCatalogItem[]
  conflict?: string
  saveItems(items: ForeshadowingItem[]): boolean
  saveFile?(): void
  reload?(): void
  openSource?(): void
  openOutline?(): void
  jump?(target: JumpRequest): void
  onCommand?(handler: (command: ChapterCommand) => void): () => void
  rawSource?(): string
}

export type OutlineBridge = {
  native: boolean
  bookTitle: string
  rows: OutlineChapterRow[]
  entriesCount: number
  reload?(): void
  openLedger?(): void
  jump(target: JumpRequest): void
  updateChapter(patchMeta: {
    sourcePath: string
    title?: string
    beat?: string
    pov?: string
    status?: string
    storyTime?: number | null
    storyTimeLabel?: string
  }): boolean
}

export type DataBridge = {
  native: boolean
  model: DataWorkbenchModel
  filterFile?: string
  reload?(): void
  openSource?(): void
  openAllData?(): void
  openOutline?(): void
  openLedger?(): void
  openFile?(path: string): void
  jump(target: JumpRequest): void
  syncUsage(usage: DataUsageSyncPayload): { ok: boolean; message: string }
}

export type BookshelfBridge = {
  openSetup?(): void
  native: boolean
  state: BookshelfState
  reload?(): void
  perform(action: BookshelfActionKind, target?: { bookKey?: string; rootPath?: string }): void
}

export interface HostBridge {
  author?: ChapterDefaults
  subscriptionAvailable?: boolean
  openSetup?(): void
  openTickets?(): void
  createCard?(): void
  restoreViews?(): void
  native: boolean
  example: boolean
  preset?: DemoPreset
  bookTitle?: string
  currentBranch?: string
  agentAvailable?: boolean
  modelAvailable?: boolean
  rawBranch?: string
  availableBranches?: Array<{ name: string; label: string }>
  switchBranch?(branchName: string): void
  styleGuide?: string
  entries: Entry[]
  foreshadowingItems?: ForeshadowingItem[]
  chapterTimes?: ResolvedChapterTime[]
  activeTask?: ActiveTaskInfo
  tasks?: RevisionTaskRecord[]
  canUndoRename?: boolean
  canUndo?: boolean
  canRedo?: boolean
  agentActivity?: AgentActivityState
  recovery?: RecoveryDraft
  returnOrigin?: ReturnOrigin
  conflictState?: ConflictState
  retryWrite?(): void
  resolveConflict?(lines: string[], title?: string, beat?: string): void
  clearRecovery?(): void
  loadSession?(chapterId: string, branch?: string): ChapterWorkspaceSnapshot | undefined
  saveSession?(chapterId: string, snapshot: ChapterWorkspaceSnapshot, branch?: string): void
  diagnostics?(chapter: Chapter): Diagnostic[]
  baseline?(chapter: Chapter): ReviewBaseline | undefined
  sampleSuggestions?(): Change[]
  parallelSources?(chapter: Chapter): ParallelSource[]
  reading?(request: ReadingRequest): Promise<ReadingResult>
  evidence?(request: EvidenceAction): Promise<EvidenceResult>
  style?(request: StyleAction): Promise<StyleResult | undefined>
  onTraceHint?(handler: (hint?: TraceHint) => void): () => void
  allChapters?(): ChapterSummary[]
  queryReferences?(entryIndex: number): Promise<EntryReferenceReport>
  loadEntityDocument?(entryIndex: number): { document: EntityDocument; report: EntryReferenceReport; raw: string } | undefined
  saveEntityDraft?(
    entryIndex: number,
    draft: EntityDraft,
  ): { ok: true; document: EntityDocument; report: EntryReferenceReport; raw: string } | { ok: false; error: string }
  loadLedgerDocument?(): { document: ForeshadowingLedgerDocument; chapters: ChapterCatalogItem[]; raw: string }
  saveLedgerItems?(
    items: ForeshadowingItem[],
  ): { ok: true; document: ForeshadowingLedgerDocument; raw: string } | { ok: false; error: string }
  registerForeshadowing?(payload: RegisterForeshadowingPayload): { ok: boolean; message: string }
  buildOutline?(): { bookTitle: string; rows: OutlineChapterRow[]; entriesCount: number }
  updateOutlineChapter?(patchMeta: {
    sourcePath: string
    title?: string
    beat?: string
    pov?: string
    status?: string
    storyTime?: number | null
    storyTimeLabel?: string
  }): { ok: boolean; message: string }
  openLedger?(): void
  openOutline?(): void
  openDataWorkbench?(): void
  openBookshelf?(): void
  buildBookshelfState?(): BookshelfState
  performBookshelfAction?(
    action: BookshelfActionKind,
    target?: { bookKey?: string; rootPath?: string },
  ): { ok: boolean; message?: string }
  buildDataWorkbench?(filterFile?: string): DataWorkbenchModel
  syncDataUsage?(usage: DataUsageSyncPayload): { ok: boolean; message: string }
  planRename?(entryIndex: number, newName: string): Promise<RenamePlan>
  executeRename?(entryIndex: number, newName: string, selectedIds: string[]): Promise<RenameExecuteOutcome>
  undoRename?(): Promise<RenameExecuteOutcome> | RenameExecuteOutcome
  importTaskResult?(taskId: string, importedText: string, note?: string): { ok: boolean; message: string }
  completeTask?(taskId: string, receiptVersion: string): void
  withdrawTask?(taskId: string, receiptVersion: string): void
  failTask?(taskId: string, errorMessage?: string): void
  switchPreset?(preset: DemoPreset): void
  loadingBook?: boolean
  loadBook?(): void
  jump?(target: JumpRequest, origin?: NavigationOriginPayload): void
  navigateBack?(): void
  onTaskData?(handler: () => void): () => void
  onChapterCommand?(handler: (command: ChapterCommand, taskId?: string) => void): () => void
  openSource?(): void
  openDefinition?(index: number, origin?: NavigationOriginPayload): void
  openFile?(path: string): void
  takeSnapshot?(): void
  clearBaseline?(): void
  submitTask?(markdownText: string, copy: boolean): Promise<TaskSubmitOutcome>
  revealAgent?(): boolean
  handoffAssistant?(req: HandoffRequest): Promise<HandoffResult>
  history?(op: 'undo' | 'redo'): void
  reload?(): void
  chapters(): Chapter[]
  save(chapter: Chapter, origin?:'review'|'manual'): boolean
  preferences(): Preferences
  configure(prefs: Preferences): boolean
  download(name: string, text: string): void
  copy(text: string): Promise<void>
}

const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object'
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string')
const root = 'novelcraft:preview:6:'

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(root + key) ?? 'null')
  } catch {
    return null
  }
}

function store(key: string, data: unknown) {
  try {
    localStorage.setItem(root + key, JSON.stringify(data))
    return true
  } catch {
    return false
  }
}

function removeKey(key: string) {
  try {
    localStorage.removeItem(root + key)
  } catch {}
}

export function normalizeMarkMode(raw: unknown, marks?: unknown): MarkPreset {
  if (raw === 'immerse' || raw === 'write' || raw === 'research') return raw
  return marks === false ? 'immerse' : 'write'
}

export function restore(value: unknown, id: string): Chapter | undefined {
  if (
    !object(value) ||
    typeof value.text !== 'string' ||
    typeof value.title !== 'string' ||
    typeof value.beat !== 'string' ||
    !strings(value.dismissed)
  )
    return
  const header = value.text.match(/^---\n[\s\S]*?\n---\n/)?.[0]
  if (!header || !header.includes('\nid: ' + id + '\n')) return
  return {
    id,
    header,
    title: value.title,
    beat: value.beat,
    dismissed: value.dismissed,
    paragraphs: value.text.slice(header.length).split('\n\n'),
    ...(typeof value.pov === 'string' ? { pov: value.pov } : {}),
    ...(typeof value.status === 'string' ? { status: value.status } : {}),
    ...(typeof value.storyTime === 'number' && Number.isFinite(value.storyTime) ? { storyTime: value.storyTime } : {}),
    ...(typeof value.storyTimeLabel === 'string' ? { storyTimeLabel: value.storyTimeLabel } : {}),
  }
}

const NOVEL_LEDGER_SEED = [
  '# 伏笔台账 · 保存时保留本注释与未知字段',
  'items:',
  '  - id: fs-001',
  '    title: 残缺玉简里的剑诀残篇',
  '    keyword: 残缺玉简',
  '    description: 玄黑玉简上刻着非青云宗制式的古篆，缺口处留有半道剑痕，遇寒反热。',
  '    status: open # 尚未回收',
  '    plantedChapter: ch-001',
  '    expectedResolveChapter: ch-003',
  '    priority: high # 自定义未知字段',
  '  - id: fs-002',
  '    title: 桥下冰层三声叩击',
  '    keyword: 冰河',
  '    description: 桥下冰层深处叩击三下，袖中玉简随之共鸣，暗示水下另有被困之人。',
  '    status: open',
  '    plantedChapter: ch-001',
  '    expectedResolveChapter: ch-002',
  '',
].join('\n')

const SCHOLARLY_LEDGER_SEED = [
  '# 待验证研究假设台账',
  'items:',
  '  - id: hyp-001',
  '    title: 康德 A/B 版先验演绎重心位移假说',
  '    keyword: 先验统觉',
  '    description: 核对 A107 与 B131 中直观三重综合向“我思”最高原理的论证演进。',
  '    status: open',
  '    plantedChapter: ch-001',
  '    expectedResolveChapter: ch-002',
  '    track: philosophy # 自定义字段',
  '',
].join('\n')

export function createBrowserBridge(
  preset: DemoPreset = 'novel',
  onSwitch?: (next: DemoPreset) => void,
): HostBridge {
  const isScholar = preset === 'scholarly'
  const seedBook = isScholar ? scholarlyBook : book
  const seedLore = isScholar ? scholarlyLore : lore
  const ns = preset + ':'
  const linter = new IncrementalChapterLinter()
  const bookIndex = new BookIndex()

  const folderFor = (e: Entry) =>
    e.category === 'source' ? 'sources' : e.category === 'character' ? 'entities/characters' : 'entities'

  const entityRawByKey = new Map<string, string>()
  const activeEntries: Entry[] = seedLore.map((seed, idx) => {
    const sourcePath = seed.sourcePath ?? `${folderFor(seed)}/${seed.id ?? seed.name}.md`
    const seededEntry: Entry = { ...seed, sourcePath }
    const storageKey = `entity:${ns}${entryUniqueKey(seededEntry, idx)}`
    const savedRaw = read(storageKey)
    const raw = typeof savedRaw === 'string' && savedRaw.trim() ? savedRaw : entitySeedMarkdown(seededEntry)
    entityRawByKey.set(entryUniqueKey(seededEntry, idx), raw)
    if (typeof savedRaw === 'string' && savedRaw.trim()) {
      const parsed = entryFromText(savedRaw, seededEntry.name, sourcePath)
      return {
        ...parsed,
        dataBindings: seededEntry.dataBindings ?? parsed.dataBindings,
      }
    }
    return seededEntry
  })

  const ledgerStorageKey = `ledger:${ns}`
  let ledgerRaw = (() => {
    const saved = read(ledgerStorageKey)
    return typeof saved === 'string' && saved.trim()
      ? saved
      : isScholar
        ? SCHOLARLY_LEDGER_SEED
        : NOVEL_LEDGER_SEED
  })()

  const chapterPathById = new Map<string, string>()
  const chapterIndexPath = (ch: Chapter) => {
    if (ch.sourcePath) {
      chapterPathById.set(ch.id, ch.sourcePath)
      return ch.sourcePath
    }
    const existing = chapterPathById.get(ch.id)
    if (existing) return existing
    const safeTitle = ch.title.replace(/[\\/]/g, '·')
    const built = isScholar
      ? `chapters/研究专题手稿/${ch.id} ${safeTitle}.md`
      : `chapters/vol-01-青云初起/${ch.id} ${safeTitle}.md`
    chapterPathById.set(ch.id, built)
    return built
  }

  const memoryChapters = new Map<string, Chapter>()
  const loadChapters = (): Chapter[] => {
    const list = seedBook.map((ch) => {
      const mem = memoryChapters.get(ch.id)
      const resolved = mem ?? restore(read(ns + ch.id), ch.id) ?? ch
      return { ...resolved, sourcePath: chapterIndexPath(resolved) }
    })
    for (let n = list.length + 1; ; n++) {
      const id = 'ch-' + String(n).padStart(3, '0')
      const resolved = memoryChapters.get(id) ?? restore(read(ns + id), id)
      if (!resolved) break
      list.push({ ...resolved, sourcePath: chapterIndexPath(resolved) })
    }
    return list
  }

  bookIndex.setEntries(activeEntries)
  for (const ch of loadChapters()) {
    bookIndex.upsertChapter(chapterIndexPath(ch), ch)
  }

  let previewTaskSeq = 0
  let previewBranch = 'main'
  const tasksStorageKey = `tasks:${ns}`
  let previewTasks: RevisionTaskRecord[] = (() => {
    const saved = read(tasksStorageKey)
    return Array.isArray(saved) ? (saved as RevisionTaskRecord[]).map(t => ({ ...t, inProcess: false })) : []
  })()
  let onTaskData: (() => void) | undefined
  const persistTasks = () => {
    bridge.tasks = [...previewTasks]
    store(tasksStorageKey, previewTasks.map(({ inProcess, ...task }) => task))
  }

  type PreviewUndoState = {
    oldName: string
    newName: string
    appliedCount: number
    files: Array<{
      snap: RenameFileSnapshot
      entryIndex?: number
      entryKey?: string
      chapterId?: string
    }>
  }
  const undoByBranch = new Map<string, PreviewUndoState>()
  let renamePreview: string | undefined
  let previewUndo: PreviewUndoState | undefined

  const branchLabelOf = (b: string) =>
    isScholar ? '定稿分支 · main' : b === 'story/heihua' ? '支线 · 林风黑化线 (story/heihua)' : '主线'

  let reading: ReturnType<typeof beginReading> | undefined
  const writingScope=()=>({bookKey:ns,branch:previewBranch})
  const styleKey=()=>ns+'writing:'+previewBranch
  const traceKey=()=>ns+'trace:'+previewBranch
  // Browser preview has no remote route. Avoid storing prose in dismissal keys.
  const desk:EvidenceDesk=new EvidenceDesk({
    snapshot:()=>({book:{chapters:loadChapters(),entries:bridge.entries,branch:previewBranch},scope:ns}),
    hash(text) {
      let h=2166136261
      for (let i=0;i<text.length;i++) h=Math.imul(h^text.charCodeAt(i),16777619)
      return text.length+'-'+(h>>>0)
    },
    nonce:()=>crypto.randomUUID(),read:()=>read(traceKey()),
    async write(value) { if(!store(traceKey(),value)) throw Error() },
    routes:()=>[],budget:()=>bridge.author?.tokenBudget??4800,
  })
  const readingUndoMap = new Map<string, { id: string; record: ReadingUndoRecord; after: string }>()
  const bridge: HostBridge = {
    evidence:request=>desk.handle(request),
    async style(request) {
      const chapter=loadChapters().find(ch=>ch.sourcePath===request.location.source)
      if (!chapter?.sourcePath) return
      const state=readLearning(read(styleKey()),writingScope())
      const next=styleRequest(state,writingScope(),chapter.sourcePath,chapter.paragraphs,isScholar?'academic':'novel',request)
      if (state!==next.state && !store(styleKey(),next.state)) return
      return next.result
    },
    onTaskData(handler) {
      onTaskData = handler
      return () => { if (onTaskData === handler) onTaskData = undefined }
    },
    async reading(request) {
      const chapters = loadChapters()
      const book = { chapters, branch:previewBranch, tasks:previewTasks,
        valid(task:RevisionTaskRecord) {
          if (!task.materials) return true
          const chapter = chapters.find(ch => ch.sourcePath === task.sourcePath)
          return !!chapter && assembleContextPack({chapter, allChapters:chapters, entries:bridge.entries,
            foreshadowingItems:bridge.foreshadowingItems,currentBranch:previewBranch,styleGuide:bridge.styleGuide,
            selectionText:task.selectionText,budgetTokens:bridge.author?.tokenBudget ?? 4800,selection:task.materials.selection,
          }).markdown === task.materials.markdown
        },
      }
      if (request.action === 'find') {
        reading = beginReading(book, request, crypto.randomUUID())
        return structuredClone(reading.result)
      }
      if (request.action === 'check') {
        const undoable = chapters.flatMap(ch => {
          const operation = ch.sourcePath && readingUndoMap.get(previewBranch + '\0' + ch.sourcePath)?.id
          return operation && ch.sourcePath ? [{source:ch.sourcePath,title:ch.title,operation}] : []
        })
        return { status:'checked', report:undoable.length ? '仅核对当前样书中的改动。' : '没有可核对的操作。', undoable }
      }
      if (request.action === 'undo' || request.action === 'inspectUndo') {
        const undoKey = previewBranch + '\0' + request.source
        const saved = readingUndoMap.get(undoKey)
        if (!saved || saved.id !== request.operation) return { status: 'stale' }
        const op = saved.record
        const target = chapters.find((ch) => ch.sourcePath === op.source)
        if (!target) return { status: 'stale' }
        const plan = planSafeReadingUndo(target, op, withParagraphs(target, target.paragraphs) === saved.after)
        if (!plan.ok) {
          return {
            status: 'undo_conflict',
            compare: {
              source: op.source,
              title: target.title,
              original: op.original,
              applied: op.applied,
              current: plan.current,
            },
          }
        }
        if (request.action === 'inspectUndo') {
          return {status:'undo_preview', source:op.source, operation:saved.id,
            title:target.title, original:op.original, applied:op.applied}
        }
        if (!bridge.save(plan.edit.chapter,'review')) return { status: 'unknown' }
        readingUndoMap.delete(undoKey)
        return { status: 'undone' }
      }
      if (request.action === 'role') return reading?.role(book,request,bridge.entries) ?? {status:'stale'}
      const storage = ns+'reading:'+previewBranch
      if (request.action === 'clear') return {status:store(storage,null) ? 'cleared':'offline'}
      if (request.action === 'restore') {
        const item = read(storage)
        if (object(item) && typeof item.source === 'string' && typeof item.draft === 'string' && typeof item.text === 'string')
          return { status:'restored',source:item.source,draft:item.draft,text:item.text }
        return { status:'empty' }
      }
      if (request.action === 'stash') {
        const page = reading?.result
        const item = page?.status === 'ready' && page.session === request.session && page.passages[request.index]
        if (!item) return {status:'stale'}
        return { status:store(storage,{source:item.source,text:item.text,draft:request.draft}) ? 'stashed':'offline' }
      }
      if (request.action !== 'apply') return {status:'offline'}
      const activeResult = reading?.result
      const hit = activeResult?.status === 'ready' ? activeResult.passages[request.index] : undefined
      const change = reading?.prepare(book, request)
      if (!change) return { status:'stale' }
      if (!bridge.save(change.chapter,'review')) return { status:'unknown' }
      const actual = loadChapters().find(ch => ch.sourcePath === change.source)
      if (!actual || withParagraphs(actual,actual.paragraphs) !== change.after) return { status:'unknown' }
      if (hit) {
        readingUndoMap.set(previewBranch + '\0' + hit.source, {
          id: request.session, record: readingUndoRecord(change, hit), after: change.after,
        })
      }
      if (change.task) bridge.completeTask?.(change.task.id,change.task.receiptVersion ?? change.task.receiptVerifiedAt ?? '')
      return { status:'applied' }
    },
    native: false,
    example: true,
    preset,
    bookTitle: isScholar ? '墨枢 · 先验与物化考据' : '墨枢 · 青云问道',
    currentBranch: branchLabelOf(previewBranch),
    rawBranch: previewBranch,
    tasks: previewTasks,
    canUndoRename: false,
    availableBranches: isScholar
      ? [{ name: 'main', label: '定稿分支 · main' }]
      : [
          { name: 'main', label: '主线 (main)' },
          { name: 'story/heihua', label: '支线 · 林风黑化线 (story/heihua)' },
        ],
    switchBranch(nextBranch) {
      if (previewUndo) undoByBranch.set(previewBranch, previewUndo)
      reading = undefined
      previewBranch = nextBranch
      previewUndo = undoByBranch.get(previewBranch)
      bridge.canUndoRename = !!previewUndo
      renamePreview = undefined
      bridge.rawBranch = previewBranch
      bridge.currentBranch = branchLabelOf(previewBranch)
    },
    styleGuide: isScholar
      ? '引用康德统一标注 A/B 版页码；物理量数值与单位之间保留半角空格，严格对齐 results/ 最新实盘值。'
      : '保持冷峻克制的东方剑修叙事，少用形容词堆砌与抽象心理套话，用器物、风雪与动作细节推进张力。',
    entries: activeEntries,
    foreshadowingItems: parseForeshadowingLedger(ledgerRaw, 'plots/foreshadowing.yaml').items,
    chapterTimes: resolveChapterTimeline(loadChapters()).list,
    agentActivity: { status: 'idle', updatedAt: 0 },
    switchPreset: onSwitch,
    sampleSuggestions: () => (isScholar ? scholarlySuggestions : suggestions),
    async queryReferences(entryIndex) {
      return bookIndex.findReferences(entryIndex)
    },
    loadEntityDocument(entryIndex) {
      const entry = activeEntries[entryIndex]
      if (!entry) return undefined
      const key = entryUniqueKey(entry, entryIndex)
      const raw = entityRawByKey.get(key) ?? entitySeedMarkdown(entry)
      entityRawByKey.set(key, raw)
      const document = parseEntityDocument(raw, entry.name, entry.sourcePath)
      if (entry.dataBindings?.length && !document.entry.dataBindings?.length) {
        document.entry.dataBindings = entry.dataBindings
      }
      const report = bookIndex.findReferences(entryIndex)
      return { document, report, raw }
    },
    saveEntityDraft(entryIndex, draft) {
      const prevEntry = activeEntries[entryIndex]
      if (!prevEntry) return { ok: false, error: '未找到目标词条' }
      const key = entryUniqueKey(prevEntry, entryIndex)
      const raw = entityRawByKey.get(key) ?? entitySeedMarkdown(prevEntry)
      let nextRaw: string
      try {
        nextRaw = patchEntityDocument(raw, draft, prevEntry.name, prevEntry.sourcePath)
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : '当前页首格式复杂，请切换到源码修改。',
        }
      }
      entityRawByKey.set(key, nextRaw)
      store(`entity:${ns}${key}`, nextRaw)
      const document = parseEntityDocument(nextRaw, prevEntry.name, prevEntry.sourcePath)
      if (prevEntry.dataBindings?.length && !document.entry.dataBindings?.length) {
        document.entry.dataBindings = prevEntry.dataBindings
      }
      activeEntries[entryIndex] = document.entry
      bridge.entries = [...activeEntries]
      bookIndex.setEntries(bridge.entries)
      const report = bookIndex.findReferences(entryIndex)
      return { ok: true, document, report, raw: nextRaw }
    },
    loadLedgerDocument() {
      const document = parseForeshadowingLedger(ledgerRaw, 'plots/foreshadowing.yaml')
      return {
        document,
        chapters: bookIndex.listChapterCatalog(),
        raw: ledgerRaw,
      }
    },
    saveLedgerItems(items) {
      let nextRaw: string
      try {
        nextRaw = patchForeshadowingLedger(ledgerRaw, items, 'plots/foreshadowing.yaml')
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : '当前伏笔台账格式复杂，请切换到源码修改。',
        }
      }
      ledgerRaw = nextRaw
      store(ledgerStorageKey, nextRaw)
      const document = parseForeshadowingLedger(nextRaw, 'plots/foreshadowing.yaml')
      bridge.foreshadowingItems = document.items
      return { ok: true, document, raw: nextRaw }
    },
    registerForeshadowing(payload) {
      try {
        const res = appendForeshadowingItem(
          ledgerRaw,
          {
            title: payload.title,
            keyword: payload.keyword,
            description: payload.description,
            status: 'open',
            plantedChapter: payload.plantedChapter,
            expectedResolveChapter: payload.expectedResolveChapter,
          },
          'plots/foreshadowing.yaml',
        )
        ledgerRaw = res.text
        store(ledgerStorageKey, ledgerRaw)
        bridge.foreshadowingItems = parseForeshadowingLedger(ledgerRaw, 'plots/foreshadowing.yaml').items
        return { ok: true, message: `已登记新伏笔「${res.item.title}」并写入伏笔台账` }
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : '伏笔台账格式复杂，请切换到源码添加。',
        }
      }
    },
    buildOutline() {
      const ledger = parseForeshadowingLedger(ledgerRaw, 'plots/foreshadowing.yaml')
      return {
        bookTitle: bridge.bookTitle ?? '墨枢 · 青云问道',
        rows: bookIndex.buildBookOutline(ledger.items),
        entriesCount: bridge.entries.length,
      }
    },
    updateOutlineChapter(patchMeta) {
      const list = loadChapters()
      const target = list.find((c) => chapterIndexPath(c) === patchMeta.sourcePath || c.id === patchMeta.sourcePath)
      if (!target) return { ok: false, message: '未找到目标章节' }
      try {
        const updated = patchChapterMeta(target, {
          title: patchMeta.title,
          beat: patchMeta.beat,
          pov: patchMeta.pov,
          status: patchMeta.status,
          storyTime: patchMeta.storyTime,
          storyTimeLabel: patchMeta.storyTimeLabel,
        })
        bridge.save(updated)
        return { ok: true, message: `已无损更新「${updated.title}」大纲信息` }
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : '当前章页首格式复杂，请切换到源码修改。',
        }
      }
    },
    buildDataWorkbench(filterFile) {
      return buildDataWorkbenchModel({
        bookTitle: bridge.bookTitle ?? '墨枢 · 青云问道',
        entries: bridge.entries,
        chapters: loadChapters(),
        previewBranch,
        filterFile,
      })
    },
    buildBookshelfState() {
      const savedPrefs = read('bookshelf:prefs')
      const prefsRec = object(savedPrefs) ? savedPrefs : {}
      const pinnedMap = object(prefsRec.pinned) ? prefsRec.pinned : {}
      const accentMap = object(prefsRec.accents) ? prefsRec.accents : {}
      const activeKey = isScholar ? 'preview:scholarly' : 'preview:novel'
      const novelChapters = isScholar ? [] : loadChapters()
      const makeAccent = (key: string, kind: 'novel' | 'academic'): BookAccent => {
        const stored = accentMap[key]
        if (
          stored === 'cobalt' ||
          stored === 'celadon' ||
          stored === 'amber' ||
          stored === 'plum' ||
          stored === 'slate' ||
          stored === 'terracotta'
        ) {
          return stored
        }
        return defaultBookAccent(key, kind)
      }
      const books: BookshelfState['books'] = [
        {
          bookKey: 'preview:novel',
          rootPath: '浏览器示例 / 青云问道',
          title: '青云问道',
          subtitle: '仙侠长篇示例（可试写）',
          kind: 'novel',
          monogram: '青',
          accent: makeAccent('preview:novel', 'novel'),
          pinned: pinnedMap['preview:novel'] !== false,
          isActive: activeKey === 'preview:novel',
          isMounted: true,
          canDetach: false,
          exists: true,
          isExample: true,
          branch: 'main',
          chapterCount: novelChapters.length || 3,
          wordCount: novelChapters.length
            ? novelChapters.reduce((sum, ch) => sum + ch.paragraphs.join('').length, 0)
            : 589,
          lastChapterTitle: novelChapters[0]?.title ?? '断桥听雪',
          lastOpenedAt: isScholar ? 1000 : 2000,
        },
        {
          bookKey: 'preview:scholarly',
          rootPath: '浏览器示例 / 先验与物化考据',
          title: '先验与物化考据',
          subtitle: '康德多版本原典 + 钙钛矿模拟数值校验',
          kind: 'academic',
          monogram: '先',
          accent: makeAccent('preview:scholarly', 'academic'),
          pinned: Boolean(pinnedMap['preview:scholarly']),
          isActive: activeKey === 'preview:scholarly',
          isMounted: true,
          canDetach: false,
          exists: true,
          isExample: true,
          branch: 'main',
          chapterCount: isScholar ? loadChapters().length : 2,
          wordCount: isScholar
            ? loadChapters().reduce((sum, ch) => sum + ch.paragraphs.join('').length, 0)
            : 940,
          lastChapterTitle: isScholar ? loadChapters()[0]?.title : '导论与实验基准',
          lastOpenedAt: isScholar ? 2000 : 1000,
        },
      ]
      books.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        return b.lastOpenedAt - a.lastOpenedAt
      })
      return {
        books,
        bookshelfRoot: '浏览器本地预览（仅内存模拟）',
        mountedCount: books.length,
        missingCount: 0,
      }
    },
    performBookshelfAction(action, target) {
      const savedPrefs = read('bookshelf:prefs')
      const prefsRec = object(savedPrefs) ? savedPrefs : {}
      const pinnedMap = object(prefsRec.pinned) ? { ...prefsRec.pinned } : {}
      const accentMap = object(prefsRec.accents) ? { ...prefsRec.accents } : {}
      const key = target?.bookKey ?? ''
      if (action === 'togglePin' && key) {
        const cur = key === 'preview:novel' ? pinnedMap[key] !== false : Boolean(pinnedMap[key])
        pinnedMap[key] = !cur
        store('bookshelf:prefs', { pinned: pinnedMap, accents: accentMap })
        return { ok: true, message: cur ? '已取消置顶' : '已置顶作品' }
      }
      if (action === 'cycleAccent' && key) {
        const kind = key === 'preview:scholarly' ? 'academic' : 'novel'
        const stored = accentMap[key]
        const cur: BookAccent =
          stored === 'cobalt' ||
          stored === 'celadon' ||
          stored === 'amber' ||
          stored === 'plum' ||
          stored === 'slate' ||
          stored === 'terracotta'
            ? stored
            : defaultBookAccent(key, kind)
        accentMap[key] = nextBookAccent(cur)
        store('bookshelf:prefs', { pinned: pinnedMap, accents: accentMap })
        return { ok: true, message: '已切换书标颜色' }
      }
      if (action === 'focus' || action === 'openCurrent') {
        if (key === 'preview:scholarly') {
          onSwitch?.('scholarly')
          return { ok: true }
        }
        if (key === 'preview:novel') {
          onSwitch?.('novel')
          return { ok: true }
        }
      }
      if (action === 'initNovel' || action === 'cloneExample') {
        onSwitch?.('novel')
        return { ok: true, message: '浏览器预览已切至《青云问道》示例（新建本地工程请在 IDE 内操作）' }
      }
      if (action === 'initAcademic') {
        onSwitch?.('scholarly')
        return { ok: true, message: '浏览器预览已切至学术考据示例（新建本地工程请在 IDE 内操作）' }
      }
      if (action === 'importManuscript') {
        return { ok: false, message: '导入旧稿为新书副本仅在 VS Code 或 Antigravity IDE 本地工作区可用' }
      }
      return { ok: false, message: '该操作仅在 Antigravity IDE 本地工作区可用' }
    },
    syncDataUsage(usage) {
      const list = loadChapters()
      const target = list.find((c) => chapterIndexPath(c) === usage.sourcePath || c.id === usage.sourcePath)
      if (!target) return { ok: false, message: '未找到目标章节' }
      const edit = planDataUsageEdit(target, bridge.entries, previewBranch, usage)
      if (!edit) return { ok: false, message: '原文或数据来源已变化，请刷新后再预览。' }
      if (!bridge.save(edit.chapter)) return {ok: false, message: '本次修改未能保存，请重新核对。'}
      return { ok: true, message: '已更新这一处数值。' }
    },
    async planRename(entryIndex, newName) {
      const plan = planEntityRename({
        entryIndex,
        entries: bridge.entries,
        chapters: loadChapters(),
        newName,
      })
      renamePreview = JSON.stringify([previewBranch, entryIndex, plan])
      return plan
    },
    async executeRename(entryIndex, newName, selectedIds) {
      const chaptersList = loadChapters()
      const plan = planEntityRename({
        entryIndex,
        entries: bridge.entries,
        chapters: chaptersList,
        newName,
      })
      const selected = new Set(selectedIds)
      const checked = plan.occurrences.filter((o) => selected.has(o.id))
      if (renamePreview !== JSON.stringify([previewBranch, entryIndex, plan]) || checked.length !== selected.size) {
        return { ok: false, message: '改名预览已失效，请重新预览。', canUndo: !!previewUndo }
      }
      if (checked.length === 0) {
        return { ok: true, message: '未勾选任何改名项，文件保持原样未改动。', canUndo: Boolean(previewUndo) }
      }
      const undoFiles: PreviewUndoState['files'] = []
      let appliedCount = 0

      // 1. Update entity card if checked
      const defOcc = checked.find((o) => o.fileKind === 'entity')
      if (defOcc && activeEntries[entryIndex]) {
        const prevEntry = activeEntries[entryIndex]
        const key = entryUniqueKey(prevEntry, entryIndex)
        const beforeRaw = entityRawByKey.get(key) ?? entitySeedMarkdown(prevEntry)
        const headerMatch = beforeRaw.match(
          /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/,
        )
        const beforeHeader = headerMatch?.[0] ?? ''
        const afterHeader = updateFrontmatterScalar(beforeHeader, 'name', plan.newName, '\n')
        const afterRaw = afterHeader + beforeRaw.slice(beforeHeader.length)
        if (afterRaw !== beforeRaw) {
          undoFiles.push({
            entryIndex,
            entryKey: key,
            snap: {
              sourcePath: defOcc.sourcePath,
              fileKind: 'entity',
              beforeText: beforeRaw,
              afterText: afterRaw,
              beforeHeader,
              afterHeader,
            },
          })
          entityRawByKey.set(key, afterRaw)
          store(`entity:${ns}${key}`, afterRaw)
          const parsed = entryFromText(afterRaw, plan.newName, prevEntry.sourcePath)
          activeEntries[entryIndex] = {
            ...parsed,
            dataBindings: prevEntry.dataBindings ?? parsed.dataBindings,
            timeline: prevEntry.timeline ?? parsed.timeline,
          }
          bridge.entries = [...activeEntries]
          bookIndex.setEntries(bridge.entries)
          appliedCount++
        }
      }

      // 2. Update checked chapter occurrences recording exact applied spans
      const byPath = new Map<string, typeof checked>()
      for (const occ of checked) {
        if (occ.fileKind !== 'chapter') continue
        const arr = byPath.get(occ.sourcePath)
        if (arr) arr.push(occ)
        else byPath.set(occ.sourcePath, [occ])
      }
      for (const [srcPath, list] of byPath) {
        const ch = chaptersList.find((c) => chapterIndexPath(c) === srcPath || c.id === srcPath)
        if (!ch) continue
        const beforeText = markdown(ch)
        const res = applyRenameToParagraphsWithSpans(ch.paragraphs, list)
        if (res.appliedCount > 0) {
          const nextCh: Chapter = { ...ch, paragraphs: res.paragraphs }
          const afterText = withParagraphs(ch, res.paragraphs)
          undoFiles.push({
            chapterId: ch.id,
            snap: {
              sourcePath: srcPath,
              fileKind: 'chapter',
              beforeText,
              afterText,
              appliedSpans: res.appliedSpans,
            },
          })
          bridge.save(nextCh)
          appliedCount += res.appliedCount
        }
      }

      if (undoFiles.length > 0) {
        previewUndo = {
          oldName: plan.oldName,
          newName: plan.newName,
          appliedCount,
          files: undoFiles,
        }
        bridge.canUndoRename = true
      }
      return {
        ok: true,
        message: `已完成全书改名：「${plan.oldName}」→「${plan.newName}」（更新 ${undoFiles.length} 个文件、${appliedCount} 处，可一键撤销）`,
        canUndo: Boolean(previewUndo),
      }
    },
    undoRename() {
      if (!previewUndo) {
        return { ok: false, message: '当前暂无可撤销的改名记录。', canUndo: false }
      }
      const undo = previewUndo
      const chaptersList = loadChapters()
      const conflicts: RenameUndoConflict[] = []
      const planned: Array<{ item: PreviewUndoState['files'][number]; nextText: string }> = []

      // Phase 1: All-or-nothing pre-flight surgical rollback check
      for (const item of undo.files) {
        let currentText: string | undefined
        if (item.snap.fileKind === 'entity' && item.entryKey !== undefined) {
          currentText = entityRawByKey.get(item.entryKey)
        } else if (item.snap.fileKind === 'chapter' && item.chapterId) {
          const ch = chaptersList.find((c) => c.id === item.chapterId)
          if (ch) currentText = markdown(ch)
        }
        if (currentText === undefined) {
          conflicts.push({
            sourcePath: item.snap.sourcePath,
            fileKind: item.snap.fileKind,
            reason: `目标文件 ${item.snap.sourcePath} 不存在，无法安全撤销。`,
          })
          continue
        }
        const checked = planSafeRenameRollbackForFile(item.snap, currentText, undo.oldName, undo.newName)
        if (!checked.ok) {
          conflicts.push(checked.conflict)
        } else {
          planned.push({ item, nextText: checked.nextText })
        }
      }

      if (conflicts.length > 0) {
        return {
          ok: false,
          message: `撤销改名前检测到 ${conflicts.length} 处冲突，已停止写入以防覆盖后续改动：${conflicts[0].reason}`,
          canUndo: true,
        }
      }

      // Phase 2: Apply surgical rollback preserving all post-rename additions
      for (const { item, nextText } of planned) {
        if (item.snap.fileKind === 'entity' && item.entryIndex !== undefined && item.entryKey !== undefined) {
          const prevEntry = activeEntries[item.entryIndex]
          entityRawByKey.set(item.entryKey, nextText)
          store(`entity:${ns}${item.entryKey}`, nextText)
          const parsed = entryFromText(nextText, undo.oldName, prevEntry?.sourcePath)
          activeEntries[item.entryIndex] = {
            ...parsed,
            dataBindings: prevEntry?.dataBindings ?? parsed.dataBindings,
            timeline: prevEntry?.timeline ?? parsed.timeline,
          }
          bridge.entries = [...activeEntries]
          bookIndex.setEntries(bridge.entries)
        } else if (item.snap.fileKind === 'chapter' && item.chapterId) {
          const curCh = chaptersList.find((c) => c.id === item.chapterId)
          if (curCh) {
            const parsedCh = chapterFromText(nextText, curCh.id, '\n', curCh.sourcePath)
            bridge.save({
              ...curCh,
              header: parsedCh.header,
              paragraphs: parsedCh.paragraphs,
            })
          }
        }
      }

      undoByBranch.delete(previewBranch)
      previewUndo = undefined
      bridge.canUndoRename = false
      return {
        ok: true,
        message: `已撤销全书改名：「${undo.newName}」→「${undo.oldName}」（共还原 ${planned.length} 个文件，后续新增内容已保留）`,
        canUndo: false,
      }
    },
    importTaskResult(taskId, importedText, note) {
      const idx = previewTasks.findIndex((t) => t.id === taskId)
      if (idx < 0) return { ok: false, message: '未找到指定工单记录' }
      const target = previewTasks[idx]
      if (target.status === 'withdrawn' || target.background || target.channel === 'custom') return {ok:false,message:'此工单不再接收回执。'}
      if (!isTaskMatchingScope(target, { sourcePath: target.sourcePath, branch: previewBranch })) {
        return {
          ok: false,
          message: `工单属于剧情线「${target.branch}」，与当前剧情线「${previewBranch}」不匹配，已拒绝导入。`,
        }
      }
      const applied = applyImportedTaskResult(target.baseParagraphs, target, importedText)
      if (!applied.ok) {
        return { ok: false, message: applied.message }
      }
      const resultParagraphs = applied.paragraphs
      const sameAsPrev =
        target.resultParagraphs !== undefined &&
        target.resultParagraphs.length === resultParagraphs.length &&
        target.resultParagraphs.every((p, i) => p === resultParagraphs[i])
      if (sameAsPrev) {
        return { ok: true, message: `工单 ${taskId} 收到相同回执，已按幂等重试保留当前状态。` }
      }
      if (target.status === 'completed') {
        return {
          ok: false,
          message: `工单 ${taskId} 已完成，拒绝被迟到的不同回执重开。`,
        }
      }
      const now = new Date().toISOString()
      previewTasks = previewTasks.map((t, i) =>
        i === idx
          ? {
              ...t,
              status: 'pending_review',
              resultParagraphs,
              resultNote: note || '手动导入回执',
              receiptSource: note?.includes('模拟') ? 'simulated' : 'manual-import',
              receiptVersion: crypto.randomUUID(),
              receiptVerifiedAt: now,
              updatedAt: now,
              proposals: [
                {
                  from: target.selectionText,
                  to: resultParagraphs[target.line] ?? importedText.trim(),
                  why: note || '工单回执改写',
                },
              ],
            }
          : t,
      )
      persistTasks()
      return { ok: true, message: `工单 ${taskId} 回执已登记为「待审阅」，可进入逐任务合并审阅。` }
    },
    completeTask(taskId, receiptVersion) {
      const now = new Date().toISOString()
      previewTasks = previewTasks.map((t) =>
        t.id === taskId && t.branch === previewBranch && t.status === 'pending_review' &&
          (t.receiptVersion ?? t.receiptVerifiedAt) === receiptVersion ? { ...t, status: 'completed', updatedAt: now } : t,
      )
      persistTasks()
    },
    withdrawTask(taskId, receiptVersion) {
      previewTasks = previewTasks.map(t =>
        t.id === taskId && t.channel !== 'custom' && t.branch === previewBranch &&
        ['generated','submitted','pending_review'].includes(t.status) &&
        (t.receiptVersion ?? t.receiptVerifiedAt ?? '') === receiptVersion
          ? { ...t, status:'withdrawn', command:'', resultParagraphs:undefined,
              receiptVersion:undefined, receiptVerifiedAt:undefined, resultNote:undefined,
              proposals:undefined, updatedAt:new Date().toISOString() }
          : t,
      )
      persistTasks()
    },
    failTask(taskId, errorMessage) {
      const now = new Date().toISOString()
      previewTasks = previewTasks.map((t) =>
        t.id === taskId && t.branch === previewBranch && t.status !== 'withdrawn'
          ? { ...t, status: 'failed', errorMessage, updatedAt: now }
          : t,
      )
      persistTasks()
    },
    loadSession(chapterId, branch) {
      const saved = read(`session:${ns}${branch ?? 'main'}:${chapterId}`)
      if (
        !object(saved) ||
        typeof saved.line !== 'number' ||
        typeof saved.offset !== 'number' ||
        typeof saved.scrollTop !== 'number' ||
        typeof saved.updatedAt !== 'number'
      ) {
        return undefined
      }
      return saved as ChapterWorkspaceSnapshot
    },
    saveSession(chapterId, snapshot, branch) {
      store(`session:${ns}${branch ?? 'main'}:${chapterId}`, snapshot)
    },
    clearRecovery() {
      removeKey(`recovery:${ns}`)
    },
    diagnostics(ch) {
      const base = [...linter.lint(ch, bridge.entries)]
      const allChs = loadChapters()
      const ledgerItems = parseForeshadowingLedger(ledgerRaw, 'plots/foreshadowing.yaml').items
      const timelineDiags = lintChapterTimeline(ch, {
        allChapters: allChs,
        entries: bridge.entries,
        foreshadowingItems: ledgerItems,
        currentBranch: previewBranch,
      })
      if (!isScholar && ch.paragraphs.some((p) => p.includes('林风双手平举青钢剑迎向阶前'))) {
        const phrase = '林风双手平举青钢剑迎向阶前'
        const line = ch.paragraphs.findIndex((p) => p.includes(phrase))
        const start = ch.paragraphs[line].indexOf(phrase)
        base.unshift({
          id: 'canon-linfeng-arm',
          kind: 'conflict',
          severity: 'warning',
          line,
          start,
          end: start + phrase.length,
          excerpt: phrase,
          title: '林风 · 左臂寒毒未清',
          message: '此处双手举剑，与设定「左臂寒毒未清、运剑指节冻僵」可能冲突。',
          replacement: '林风右手提剑，横在阶前',
          entryIndex: 0,
        })
      }
      return [...base, ...timelineDiags]
    },
    parallelSources(ch) {
      const list: ParallelSource[] = []
      if (!isScholar) {
        list.push({
          id: 'branch:heihua',
          kind: 'branch',
          label: '支线 · 林风黑化线',
          detail: 'story/heihua',
          paragraphs: buildBranchParagraphs(ch, branches),
        })
      }
      for (const e of bridge.entries) {
        if (e.variants && e.variants.length >= 2) {
          list.push({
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
      return list
    },
    chapters: loadChapters,
    allChapters() {
      return loadChapters()
    },
    save(ch,origin) {
      const withPath: Chapter = { ...ch, sourcePath: chapterIndexPath(ch) }
      const learning=readLearning(read(styleKey()),writingScope())
      const prior=origin==='manual' && !isScholar && learning.enabled ?
        loadChapters().find(c=>c.sourcePath===withPath.sourcePath) : undefined
      memoryChapters.set(withPath.id, withPath)
      bookIndex.upsertChapter(withPath.sourcePath!, withPath)
      bridge.chapterTimes = resolveChapterTimeline(loadChapters()).list
      const saved=store(ns + withPath.id, {
        title: withPath.title,
        beat: withPath.beat,
        pov: withPath.pov,
        status: withPath.status,
        storyTime: withPath.storyTime,
        storyTimeLabel: withPath.storyTimeLabel,
        text: markdown(withPath),
        dismissed: withPath.dismissed,
      })
      if (saved && prior) {
        const next=learnSavedChanges(learning,writingScope(),withPath.sourcePath!,prior.paragraphs,withPath.paragraphs)
        if (next!==learning) store(styleKey(),next)
      }
      return saved
    },
    preferences() {
      const p = read('appearance')
      if (!object(p)) {
        return isScholar ? { ...defaults, indent: false } : defaults
      }
      const { theme, font, size, line, notes } = p
      if (
        (typeof theme === 'string' && Object.hasOwn(themes, theme)) &&
        (font === 'song' || font === 'kai' || font === 'sans' || font === 'mono') &&
        typeof size === 'number' &&
        size >= 14 &&
        size <= 26 &&
        typeof line === 'number' &&
        line >= 1.5 &&
        line <= 2.6 &&
        typeof notes === 'boolean'
      ) {
        const markMode = normalizeMarkMode(p.markMode, p.marks)
        return {
          theme: theme as PaperTheme,
          font,
          size,
          line,
          indent: typeof p.indent === 'boolean' ? p.indent : !isScholar,
          notes,
          marks: markMode !== 'immerse',
          markMode,
          numbers: p.numbers !== false,
          trayDock: p.trayDock === 'right' ? 'right' : 'bottom',
          trayWidth: typeof p.trayWidth === 'number' ? p.trayWidth : undefined,
          trayHeight: typeof p.trayHeight === 'number' ? p.trayHeight : undefined,
          measure: p.measure === 'narrow' || p.measure === 'standard' || p.measure === 'wide' || p.measure === 'fluid' ? p.measure : undefined,
          paragraphGap: p.paragraphGap === 'compact' || p.paragraphGap === 'normal' || p.paragraphGap === 'airy' ? p.paragraphGap : undefined,
          quoteStyle: p.quoteStyle === 'curly' || p.quoteStyle === 'corner' ? p.quoteStyle : undefined,
        }
      }
      return isScholar ? { ...defaults, indent: false } : defaults
    },
    configure(p) {
      return store('appearance', p)
    },
    async submitTask(markdownText) {
      await navigator.clipboard.writeText(markdownText)
      return { saved: false }
    },
    revealAgent: () => false,
    async handoffAssistant(req) {
      if (req.custom) return { ok:false, saved:false, sidebarOpened:false, notice:'本机预览不连接外部模型。' }
      const taskId = `task-${String(++previewTaskSeq).padStart(2, '0')}-${Date.now().toString(36).slice(-4)}`
      const taskPath = `.novel/tasks/records/${taskId}/task.md`
      const command = `请仅按 ${taskPath} 执行本次改稿（工单编号 ${taskId}），先核对剧情线和原稿，优先用 novel_submit_revision_result 回传结果。`
      let copyFailed = false
      if (req.copy && !req.background) {
        try {
          await navigator.clipboard.writeText(command)
        } catch {
          copyFailed = true
        }
      }
      const now = new Date().toISOString()
      const allChs = loadChapters()
      const ch = allChs.find((c) => c.id === req.chapterId) ?? allChs[0]
      const record: RevisionTaskRecord = {
        id: taskId,
        channel: req.background ? 'background' : 'host', background: req.background,
        title: req.background ? '模拟' + BACKGROUND_LABELS[req.background] + ' · ' + ch.title : req.title?.trim() || `${req.chapterTitle ?? ch.title} · 第 ${req.line + 1} 段`,
        branch: previewBranch,
        chapterId: req.chapterId ?? ch.id,
        chapterTitle: req.chapterTitle ?? ch.title,
        sourcePath: req.sourcePath ?? chapterIndexPath(ch),
        line: req.line,
        fromOffset: req.fromOffset,
        toOffset: req.toOffset,
        selectionText: req.selectionText,
        instruction: req.instruction ?? '',
        status: 'generated',
        createdAt: now,
        updatedAt: now,
        taskPath,
        command,
        materials:req.materials,
        baseParagraphs: req.baseParagraphs ? [...req.baseParagraphs] : [...ch.paragraphs],
        contextSummary: req.contextSummary,
      }
      if (req.background) {
        const { line, fromOffset, toOffset, selectionText } = req
        if (!selectionText.trim() || selectionTouchesNote(record.baseParagraphs, line, fromOffset, toOffset) ||
            record.baseParagraphs[line]?.slice(fromOffset, toOffset) !== selectionText) {
          return { ok: false, saved: false, sidebarOpened: false, notice: '请重新选择正文。' }
        }
        record.command = ''
        record.inProcess = true
        record.status = 'submitted'
        previewTasks = [record, ...previewTasks]
        persistTasks()
        setTimeout(() => {
          const current = previewTasks.find(t => t.id === taskId)
          if (!current || current.status !== 'submitted') return
          const text = selectionText.replace(/[。！？]?$/, '，夜色渐深。')
          const applied = applyImportedTaskResult(current.baseParagraphs, current, text)
          const now = new Date().toISOString()
          if (current.branch === previewBranch && applied.ok) {
            current.resultParagraphs = applied.paragraphs
            current.status = 'pending_review'
            current.resultNote = '模拟后台回执，未调用外部助手。'
            current.receiptSource = 'simulated'
            current.receiptVerifiedAt = now
            current.receiptVersion = 'mock-' + taskId
          } else current.status = 'failed'
          current.inProcess = false
          current.updatedAt = now
          persistTasks()
          onTaskData?.()
        }, 1200)
        return { ok: true, saved: true, taskId, sidebarOpened: false, notice: '已模拟入队，没有外发。' }
      }
      previewTasks = [record, ...previewTasks]
      persistTasks()
      return {
        ok: true,
        saved: true,
        taskId,
        ticket: req.markdown,
        taskPath,
        command,
        sidebarOpened: false,
        copyFailed,
        task: record,
      }
    },
    download(name, text) {
      const link = document.createElement('a')
      link.download = name.replace(/[\\/:*?"<>|]/g, '_')
      link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    },
    copy: (text) => navigator.clipboard.writeText(text),
  }

  return bridge
}

export const browserBridge: HostBridge = createBrowserBridge('novel')
