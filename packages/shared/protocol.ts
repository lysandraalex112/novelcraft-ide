import { isSetupRequest, type ChapterDefaults, type SetupRequest, type SetupState } from './authorProfile'
import {
  BOOK_ACCENTS,
  defaultBookAccent,
  isRecord as record,
  nextBookAccent,
  type ActiveTaskInfo,
  type AgentActivityState,
  type BookAccent,
  type BookshelfActionKind,
  type BookshelfCardItem,
  type BookshelfState,
  type BranchInfo,
  type Chapter,
  type ChapterCatalogItem,
  type ChapterWorkspaceSnapshot,
  type DataWorkbenchModel,
  type DataUsageSyncPayload,
  type Diagnostic,
  type EntityDocument,
  type EntityDraft,
  type EntityTimelineEvent,
  type Entry,
  type EntryReferenceReport,
  type ForeshadowingItem,
  type ForeshadowingLedgerDocument,
  type MarkPreset,
  type OutlineChapterRow,
  type ParallelSource,
  type ProposalNote,
  type RecoveryDraft,
  type RenamePlan,
  type ResolvedChapterTime,
  type ReturnOrigin,
  type ReviewBaseline,
  type RevisionTaskRecord,
  type SnapshotInfo,
} from '../core/src/types'

export {
  BOOK_ACCENTS,
  defaultBookAccent,
  nextBookAccent,
  record,
  type ActiveTaskInfo,
  type AgentActivityState,
  type BookAccent,
  type BookshelfActionKind,
  type BookshelfCardItem,
  type BookshelfState,
  type BranchInfo,
  type Chapter,
  type ChapterCatalogItem,
  type ChapterWorkspaceSnapshot,
  type DataWorkbenchModel,
  type DataUsageSyncPayload,
  type Diagnostic,
  type EntityDocument,
  type EntityDraft,
  type EntityTimelineEvent,
  type Entry,
  type EntryReferenceReport,
  type ForeshadowingItem,
  type ForeshadowingLedgerDocument,
  type MarkPreset,
  type OutlineChapterRow,
  type ParallelSource,
  type ProposalNote,
  type RecoveryDraft,
  type RenamePlan,
  type ResolvedChapterTime,
  type ReturnOrigin,
  type ReviewBaseline,
  type RevisionTaskRecord,
  type SnapshotInfo,
}

export type SurfaceKind = 'setup' | 'chapter' | 'entity' | 'ledger' | 'outline' | 'data' | 'bookshelf'

export type ChapterSummary = Pick<
  Chapter,
  'id' | 'order' | 'title' | 'beat' | 'summary' | 'paragraphs' | 'refLinks' | 'sourcePath' | 'storyTime' | 'storyTimeLabel' | 'pov'
>

export type DocumentState = {
  author?: ChapterDefaults
  subscriptionAvailable?: boolean
  agentAvailable?: boolean
  modelAvailable?: boolean
  chapter: Chapter
  allChapters?: ChapterSummary[]
  chapterTimes?: ResolvedChapterTime[]
  foreshadowingItems?: ForeshadowingItem[]
  version: number
  entries: Entry[]
  diagnostics?: Diagnostic[]
  baseline?: ReviewBaseline
  parallelSources?: ParallelSource[]
  currentBranch?: string
  rawBranch?: string
  styleGuide?: string
  example: boolean
  recovery?: RecoveryDraft
  session?: ChapterWorkspaceSnapshot
  activeTask?: ActiveTaskInfo
  tasks?: RevisionTaskRecord[]
  canUndoRename?: boolean
  returnOrigin?: ReturnOrigin
  agentActivity?: AgentActivityState
  canUndo?: boolean
  canRedo?: boolean
}

export type EntityDocumentState = {
  document: EntityDocument
  version: number
  entries: Entry[]
  report: EntryReferenceReport
  canUndoRename?: boolean
  returnOrigin?: ReturnOrigin
}

export type LedgerDocumentState = {
  document: ForeshadowingLedgerDocument
  version: number
  chapters: ChapterCatalogItem[]
}

export type OutlineState = {
  bookTitle: string
  rows: OutlineChapterRow[]
  entriesCount: number
}

export type DataWorkbenchState = {
  model: DataWorkbenchModel
  filterFile?: string
}

export type HandoffResult = {
  notice?: string
  ok: boolean
  saved: boolean
  taskId?: string
  ticket?: string
  taskPath?: string
  command?: string
  sidebarOpened: boolean
  sidebarCommand?: string
  copyFailed?: boolean
  archivedPath?: string
  activeTask?: ActiveTaskInfo
  task?: RevisionTaskRecord
}

export type ChapterCommand =
  | 'chapterTasks'
  | 'source'
  | 'parallel'
  | 'export'
  | 'snapshot'
  | 'find'
  | 'replace'
  | 'gotoDefinition'
  | 'peekDefinition'
  | 'findReferences'
  | 'navigateBack'
  | 'addNote'
  | 'readBook'
  | 'traceEvidence'
  | 'handoffAssistant'
  | 'renameEntity'

export type NavigationOriginPayload = {
  line: number
  fromOffset: number
  toOffset: number
  scrollTop?: number
}

import type { ReadingRequest, ReadingResult } from '../core/src/reading'
import type { EvidenceAction, EvidenceResult } from '../core/src/evidenceDesk'
import type { StyleAction, StyleResult } from '../core/src/authorLearning'
import { isEvidenceAction, isStyleAction, type TraceHint } from './evidenceProtocol'
import { isLocation } from '../core/src/evidenceReview'

function isReadingUndoTarget(value: Record<string, unknown>) {
  return isCleanString(value.source) && !!value.source.trim() &&
    isCleanString(value.operation) && !!value.operation.trim() && value.operation.length <= 128
}

export function isReadingResult(value: unknown): value is ReadingResult {
  if (!record(value)) return false
  if (value.status === 'role') return isCleanString(value.title) && isCleanString(value.name) &&
    [value.state, value.items, value.knowledge].every(items => Array.isArray(items) && items.every(isCleanString))
  if (value.status === 'checked') return typeof value.report === 'string' && Array.isArray(value.undoable) &&
    value.undoable.every(item => record(item) && isCleanString(item.title) && isReadingUndoTarget(item))
  if (value.status === 'undo_preview') return isReadingUndoTarget(value) && isCleanString(value.title) &&
    typeof value.original === 'string' && typeof value.applied === 'string'
  if (value.status === 'restored') return typeof value.draft === 'string' && typeof value.text === 'string' && typeof value.source === 'string'
  if (value.status === 'undo_conflict') {
    const c = value.compare
    return record(c) && typeof c.source === 'string' && typeof c.title === 'string' &&
      typeof c.original === 'string' && typeof c.applied === 'string' && typeof c.current === 'string'
  }
  if (value.status !== 'ready') return ['empty','cleared','stashed','undone','applied','stale','readonly','line_endings','unknown','same','offline'].some(s => value.status === s)
  return typeof value.session === 'string' && typeof value.truncated === 'boolean' &&
    (value.total === undefined || isSafeNonNegInt(value.total)) &&
    (value.offset === undefined || isSafeNonNegInt(value.offset)) &&
    Array.isArray(value.passages) && value.passages.every(p => record(p) && typeof p.source === 'string' &&
      typeof p.title === 'string' && isSafeNonNegInt(p.line) && isSafeNonNegInt(p.start) &&
      typeof p.text === 'string' && (p.candidate === undefined || typeof p.candidate === 'string'))
}

export type HostEvent =
  | { type: 'setupState'; state: SetupState; notice?: string }
  | { type: 'authorDefaults'; author: ChapterDefaults }
  | { type: 'readingResult'; requestId: number; result: ReadingResult }
  | { type: 'evidenceResult'; requestId: number; result: EvidenceResult }
  | { type: 'styleResult'; requestId: number; result?: StyleResult }
  | { type: 'traceHint'; hint?: TraceHint }
  | { type: 'chapterCommand'; command: ChapterCommand; taskId?: string }
  | { type: 'book'; chapters: ChapterSummary[] }
  | { type: 'references'; requestId: number; report: EntryReferenceReport }
  | { type: 'jump'; line: number; fromOffset?: number; toOffset?: number; returnOrigin?: ReturnOrigin; reviseQuote?:string }
  | { type: 'returnOrigin'; origin?: ReturnOrigin }
  | { type: 'agentActivity'; activity: AgentActivityState }
  | { type: 'tasks'; tasks: RevisionTaskRecord[] }
  | { type: 'renamePlan'; requestId: number; plan: RenamePlan }
  | { type: 'renameResult'; requestId: number; ok: boolean; message: string; canUndo: boolean }
  | { type: 'undoRenameResult'; ok: boolean; message: string; canUndo: boolean }
  | { type: 'taskResult'; requestId: number; taskPath?: string; copyFailed?: boolean; ok: boolean; saved: boolean; archivedPath?: string; activeTask?: ActiveTaskInfo; task?: RevisionTaskRecord }
  | ({ type: 'handoffResult'; requestId: number } & HandoffResult)
  | { type: 'entries'; entries: Entry[]; diagnostics?: Diagnostic[] }
  | { type: 'document'; state: DocumentState; notice?: string }
  | { type: 'ack'; version: number; diagnostics?: Diagnostic[]; canUndo?: boolean; canRedo?: boolean }
  | { type: 'historyState'; canUndo: boolean; canRedo: boolean }
  | { type: 'conflict'; state?: DocumentState }
  | { type: 'entityDocument'; state: EntityDocumentState; notice?: string }
  | { type: 'entityAck'; version: number; document: EntityDocument; report: EntryReferenceReport }
  | { type: 'entityConflict'; state?: EntityDocumentState; notice?: string }
  | { type: 'ledgerDocument'; state: LedgerDocumentState; notice?: string }
  | { type: 'ledgerAck'; version: number; document: ForeshadowingLedgerDocument }
  | { type: 'ledgerConflict'; state?: LedgerDocumentState; notice?: string }
  | { type: 'outlineState'; state: OutlineState; notice?: string }
  | { type: 'dataWorkbenchState'; state: DataWorkbenchState; notice?: string }
  | { type: 'bookshelfState'; state: BookshelfState; notice?: string }
  | { type: 'notice'; text: string }

export type ViewEvent =
  | SetupRequest
  | { type: 'composition'; active: boolean }
  | { type: 'openSetup' | 'openTickets' | 'createCard' | 'restoreViews' }
  | { type: 'reading'; requestId: number; request: ReadingRequest }
  | { type: 'evidence'; requestId: number; version: number; request: EvidenceAction }
  | { type: 'style'; requestId: number; version: number; request: StyleAction }
  | { type: 'revealAgent' }
  | { type: 'book' }
  | { type: 'queryReferences'; requestId: number; entryIndex: number; entryKey?: string }
  | {
      type: 'jump'
      id: string
      sourcePath?: string
      line: number
      fromOffset?: number
      toOffset?: number
      origin?: NavigationOriginPayload
      reviseQuote?:string
    }
  | { type: 'navigateBack' }
  | {
      type:
        | 'ready'
        | 'source'
        | 'save'
        | 'reload'
        | 'undo'
        | 'redo'
        | 'snapshot'
        | 'clearBaseline'
        | 'clearRecovery'
        | 'entityRefreshReferences'
        | 'openLedger'
        | 'openOutline'
        | 'openDataWorkbench'
        | 'openBookshelf'
        | 'undoRename'
    }
  | { type: 'bookshelfAction'; action: BookshelfActionKind; bookKey?: string; rootPath?: string }
  | { type: 'update'; version: number; lines: string[]; title?: string; beat?: string; sourcePath?: string; branch?: string; manual?:boolean }
  | { type: 'entityUpdate'; version: number; draft: EntityDraft }
  | { type: 'ledgerUpdate'; version: number; items: ForeshadowingItem[] }
  | { type: 'planRename'; requestId: number; entryIndex: number; newName: string }
  | { type: 'executeRename'; requestId: number; entryIndex: number; newName: string; selectedIds: string[] }
  | {
      type: 'importTaskResult'
      taskId: string
      importedText: string
      note?: string
      expectedSourcePath?: string
      expectedBranch?: string
    }
  | { type: 'withdrawTask'; taskId: string; receiptVersion: string; expectedSourcePath: string; expectedBranch: string }
  | { type: 'completeTask'; taskId: string; receiptVersion?: string; expectedSourcePath?: string; expectedBranch?: string }
  | { type: 'failTask'; taskId: string; errorMessage?: string; expectedSourcePath?: string; expectedBranch?: string }
  | ({ type: 'syncDataUsage' } & DataUsageSyncPayload)
  | {
      type: 'registerForeshadowing'
      title: string
      keyword: string
      description: string
      plantedChapter: string
      expectedResolveChapter: string
    }
  | {
      type: 'outlineUpdateChapter'
      sourcePath: string
      title?: string
      beat?: string
      pov?: string
      status?: string
      storyTime?: number | null
      storyTimeLabel?: string
    }
  | {
      type: 'handoffAssistant'
      custom?: boolean
      background?: 'subscription' | 'custom'
      materials?:RevisionTaskRecord['materials']
      requestId: number
      version: number
      markdown: string
      selectionText: string
      line: number
      fromOffset: number
      toOffset: number
      openSidebar: boolean
      copy: boolean
      instruction?: string
      title?: string
      contextSummary?: { totalTokens: number; budgetTokens: number; includedCount: number }
    }
  | { type: 'saveRecovery'; lines: string[]; title?: string; beat?: string }
  | { type: 'session'; session: ChapterWorkspaceSnapshot }
  | {
      type: 'definition'
      index: number
      name: string
      sourcePath?: string
      origin?: NavigationOriginPayload
    }
  | { type: 'openFile'; path: string }
  | {
      type: 'task'
      requestId: number
      version: number
      markdown: string
      copy: boolean
      selectionText?: string
      instruction?: string
      line?: number
      fromOffset?: number
      toOffset?: number
      title?: string
      contextSummary?: { totalTokens: number; budgetTokens: number; includedCount: number }
    }
  | { type: 'download'; name: string; text: string }
  | { type: 'copy'; text: string }

const VALID_RELATION_KINDS = new Set([
  'dependsOn',
  'supports',
  'contradicts',
  'refines',
  'cites',
  'resolves',
])

const VALID_LEDGER_STATUSES = new Set(['open', 'resolved', 'dropped'])
const VALID_TIMELINE_KINDS = new Set(['state', 'knowledge', 'item', 'relation', 'event'])
const VALID_BOOKSHELF_ACTIONS = new Set<BookshelfActionKind>([
  'focus',
  'openCurrent',
  'openNew',
  'attach',
  'detach',
  'togglePin',
  'remove',
  'relocate',
  'cycleAccent',
  'initNovel',
  'initAcademic',
  'cloneExample',
  'importManuscript',
  'openFolder',
  'setShelfRoot',
  'pruneMissing',
])

function isSafeNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
}

function isNavigationOrigin(v: unknown): v is NavigationOriginPayload {
  if (!record(v)) return false
  if (!isSafeNonNegInt(v.line) || !isSafeNonNegInt(v.fromOffset) || !isSafeNonNegInt(v.toOffset)) {
    return false
  }
  if (v.toOffset < v.fromOffset) return false
  if (v.scrollTop !== undefined && (typeof v.scrollTop !== 'number' || !Number.isFinite(v.scrollTop) || v.scrollTop < 0)) {
    return false
  }
  if (v.timeline !== undefined && (!Array.isArray(v.timeline) || !v.timeline.every(isTimelineEvent))) {
    return false
  }
  return true
}

function isCleanString(v: unknown): v is string {
  return typeof v === 'string' && !v.includes('\0')
}

function isNoCrString(v: unknown): v is string {
  return isCleanString(v) && !v.includes('\r')
}

function isForeshadowingItem(v: unknown): v is ForeshadowingItem {
  if (!record(v)) return false
  return (
    isNoCrString(v.id) &&
    isNoCrString(v.title) &&
    isNoCrString(v.keyword) &&
    isNoCrString(v.description) &&
    typeof v.status === 'string' &&
    VALID_LEDGER_STATUSES.has(v.status) &&
    isNoCrString(v.plantedChapter) &&
    (v.progressChapters === undefined ||
      (Array.isArray(v.progressChapters) && v.progressChapters.every(isNoCrString))) &&
    isNoCrString(v.expectedResolveChapter) &&
    (v.resolvedChapter === undefined || isNoCrString(v.resolvedChapter)) &&
    (v.branch === undefined || isNoCrString(v.branch))
  )
}

function isTimelineEvent(v: unknown): v is EntityTimelineEvent {
  if (!record(v)) return false
  if (!isNoCrString(v.id) || typeof v.kind !== 'string' || !VALID_TIMELINE_KINDS.has(v.kind)) return false
  if (!isNoCrString(v.summary)) return false
  if (v.chapter !== undefined && !isNoCrString(v.chapter)) return false
  if (v.scene !== undefined && !isNoCrString(v.scene)) return false
  if (v.storyTime !== undefined && (typeof v.storyTime !== 'number' || !Number.isFinite(v.storyTime))) return false
  if (v.storyTimeLabel !== undefined && !isNoCrString(v.storyTimeLabel)) return false
  if (v.branch !== undefined && !isNoCrString(v.branch)) return false
  if (v.keyword !== undefined && !isNoCrString(v.keyword)) return false
  if (v.sourceLine !== undefined && !isSafeNonNegInt(v.sourceLine)) return false
  if (v.verified !== undefined && typeof v.verified !== 'boolean') return false
  if (v.knownBy !== undefined && (!Array.isArray(v.knownBy) || !v.knownBy.every(isNoCrString))) return false
  if (v.fields !== undefined) {
    if (!record(v.fields)) return false
    for (const [fk, fv] of Object.entries(v.fields)) {
      if (!isNoCrString(fk) || !isNoCrString(fv)) return false
    }
  }
  return true
}

function isEntityDraft(v: unknown): v is EntityDraft {
  if (!record(v)) return false
  const scalarKeys = [
    'id',
    'name',
    'type',
    'kind',
    'originalTerm',
    'summary',
    'status',
    'availableFromChapter',
    'body',
    'variantIntro',
  ] as const
  for (const k of scalarKeys) {
    if (!isNoCrString(v[k])) return false
  }
  if (typeof v.explicit !== 'boolean' || typeof v.useHeadingVariants !== 'boolean') return false
  if (!Array.isArray(v.aliases) || !v.aliases.every(isNoCrString)) return false
  if (!Array.isArray(v.excludePatterns) || !v.excludePatterns.every(isNoCrString)) return false
  if (
    !Array.isArray(v.currentState) ||
    !v.currentState.every((row) => record(row) && isNoCrString(row.key) && isNoCrString(row.value))
  ) {
    return false
  }
  if (
    !Array.isArray(v.relations) ||
    !v.relations.every(
      (rel) =>
        record(rel) &&
        typeof rel.kind === 'string' &&
        VALID_RELATION_KINDS.has(rel.kind) &&
        isNoCrString(rel.target) &&
        (rel.label === undefined || isNoCrString(rel.label)),
    )
  ) {
    return false
  }
  if (
    !Array.isArray(v.variants) ||
    !v.variants.every(
      (item) =>
        record(item) &&
        isNoCrString(item.id) &&
        isNoCrString(item.label) &&
        isNoCrString(item.text) &&
        (item.locus === undefined || isNoCrString(item.locus)) &&
        (item.note === undefined || isNoCrString(item.note)),
    )
  ) {
    return false
  }
  if (v.timeline !== undefined && (!Array.isArray(v.timeline) || !v.timeline.every(isTimelineEvent))) {
    return false
  }
  return true
}

function isSessionSnapshot(v: unknown): v is ChapterWorkspaceSnapshot {
  if (!record(v)) return false
  if (
    !isSafeNonNegInt(v.line) ||
    !isSafeNonNegInt(v.offset) ||
    typeof v.scrollTop !== 'number' ||
    !Number.isFinite(v.scrollTop) ||
    v.scrollTop < 0 ||
    typeof v.updatedAt !== 'number'
  ) {
    return false
  }
  if (v.paragraphFingerprint !== undefined && typeof v.paragraphFingerprint !== 'string') return false
  if (v.reviewItemId !== undefined && typeof v.reviewItemId !== 'string') return false
  if (v.reviewing !== undefined && typeof v.reviewing !== 'boolean') return false
  if (v.tray !== undefined) {
    if (!record(v.tray)) return false
    if (
      typeof v.tray.entryKey !== 'string' ||
      (v.tray.tab !== 'versions' &&
        v.tray.tab !== 'references' &&
        v.tray.tab !== 'logic' &&
        v.tray.tab !== 'data' &&
        v.tray.tab !== 'timeline') ||
      (v.tray.variantId !== undefined && typeof v.tray.variantId !== 'string')
    ) {
      return false
    }
  }
  return true
}

function isContextSummary(
  v: unknown,
): v is { totalTokens: number; budgetTokens: number; includedCount: number } {
  return (
    record(v) &&
    isSafeNonNegInt(v.totalTokens) &&
    isSafeNonNegInt(v.budgetTokens) &&
    isSafeNonNegInt(v.includedCount)
  )
}

function isMaterials(value:unknown) {
  if (!record(value) || !isCleanString(value.markdown) || !record(value.selection) ||
      Object.keys(value).some(k => k !== 'markdown' && k !== 'selection')) return false
  const s = value.selection
  const fields = ['includeStyleGuide','includePrevTail','includeRecentSummaries','selectedEntryKeys','selectedForeshadowingIds','evidence','trace']
  if (Object.keys(s).some(k => !fields.includes(k))) return false
  const point=(p:unknown)=>isLocation(p)&&Object.keys(p).length===4&&isCleanString(p.source)&&p.end-p.start<=2400
  if(s.trace!==undefined && (!record(s.trace)||Object.keys(s.trace).length!==2||!point(s.trace.target)||
    !Array.isArray(s.trace.passages)||s.trace.passages.length<1||s.trace.passages.length>6||!s.trace.passages.every(point))) return false
  return [s.includeStyleGuide,s.includePrevTail,s.includeRecentSummaries].every(v => typeof v === 'boolean') &&
    [s.selectedEntryKeys,s.selectedForeshadowingIds].every(v => Array.isArray(v) && v.every(isCleanString)) &&
    (s.evidence === undefined || (record(s.evidence) && Object.keys(s.evidence).length === 2 &&
      isCleanString(s.evidence.source) && isSafeNonNegInt(s.evidence.line)))
}

export function isViewEvent(m: unknown): m is ViewEvent {
  if (!record(m)) return false
  if (isSetupRequest(m)) return true
  switch (m.type) {
    case 'evidence': return isSafeNonNegInt(m.requestId) && isSafeNonNegInt(m.version) && isEvidenceAction(m.request)
    case 'style': return isSafeNonNegInt(m.requestId) && isSafeNonNegInt(m.version) && isStyleAction(m.request)
    case 'reading': {
      const r = m.request
      if (!isSafeNonNegInt(m.requestId) || !record(r)) return false
      if (r.action === 'restore' || r.action === 'clear' || r.action === 'check') return true
      if (r.action === 'undo' || r.action === 'inspectUndo') return isReadingUndoTarget(r)
      if (r.action === 'role') return isCleanString(r.session) && isSafeNonNegInt(r.index) &&
        isCleanString(r.entryKey) && !!r.entryKey.trim()
      if (r.action === 'stash') return isCleanString(r.session) && isSafeNonNegInt(r.index) && isCleanString(r.draft) && r.draft.length <= 20000
      if (r.action === 'find') return typeof r.query === 'string' && r.query.length <= 200 &&
        (r.taskId === undefined || (isCleanString(r.taskId) && isCleanString(r.receipt))) &&
        (r.offset === undefined || isSafeNonNegInt(r.offset)) &&
        (r.limit === undefined || (isSafeNonNegInt(r.limit) && r.limit >= 1 && r.limit <= 100))
      return r.action === 'apply' && isCleanString(r.session) && isSafeNonNegInt(r.index) &&
        typeof r.replacement === 'string' && r.replacement.length <= 20000
    }
    case 'queryReferences':
      return (
        Number.isSafeInteger(m.requestId) &&
        isSafeNonNegInt(m.entryIndex) &&
        (m.entryKey === undefined || isCleanString(m.entryKey))
      )
    case 'jump':
      return (
        typeof m.id === 'string' &&
        (m.sourcePath === undefined || (isCleanString(m.sourcePath) && m.sourcePath.trim().length > 0)) &&
        isSafeNonNegInt(m.line) &&
        (m.fromOffset === undefined || isSafeNonNegInt(m.fromOffset)) &&
        (m.toOffset === undefined || isSafeNonNegInt(m.toOffset)) &&
        (m.fromOffset === undefined || m.toOffset === undefined || m.toOffset >= m.fromOffset) &&
        (m.reviseQuote===undefined || (isCleanString(m.reviseQuote) && m.reviseQuote.length>0 &&
          m.reviseQuote.length<=2400 && typeof m.toOffset==='number' && typeof m.fromOffset==='number' &&
          m.toOffset-m.fromOffset===m.reviseQuote.length)) &&
        (m.origin === undefined || isNavigationOrigin(m.origin))
      )
    case 'composition': return typeof m.active === 'boolean' && Object.keys(m).length === 2
    case 'openSetup':
    case 'openTickets':
    case 'createCard':
    case 'restoreViews':
    case 'revealAgent':
      return Object.keys(m).length === 1
    case 'navigateBack':
    case 'book':
    case 'ready':
    case 'reload':
    case 'source':
    case 'save':
    case 'undo':
    case 'redo':
    case 'snapshot':
    case 'clearBaseline':
    case 'clearRecovery':
    case 'entityRefreshReferences':
    case 'openLedger':
    case 'openOutline':
    case 'openDataWorkbench':
    case 'openBookshelf':
    case 'undoRename':
      return true
    case 'bookshelfAction':
      return (
        typeof m.action === 'string' &&
        VALID_BOOKSHELF_ACTIONS.has(m.action as BookshelfActionKind) &&
        (m.bookKey === undefined || isNoCrString(m.bookKey)) &&
        (m.rootPath === undefined || isNoCrString(m.rootPath))
      )
    case 'planRename':
      return (
        Number.isSafeInteger(m.requestId) &&
        isSafeNonNegInt(m.entryIndex) &&
        isNoCrString(m.newName)
      )
    case 'executeRename':
      return (
        Number.isSafeInteger(m.requestId) &&
        isSafeNonNegInt(m.entryIndex) &&
        isNoCrString(m.newName) &&
        Array.isArray(m.selectedIds) &&
        m.selectedIds.every(isNoCrString)
      )
    case 'importTaskResult':
      return (
        isNoCrString(m.taskId) &&
        m.taskId.trim().length > 0 &&
        typeof m.importedText === 'string' &&
        (m.note === undefined || isNoCrString(m.note)) &&
        (m.expectedSourcePath === undefined || isNoCrString(m.expectedSourcePath)) &&
        (m.expectedBranch === undefined || isNoCrString(m.expectedBranch))
      )
    case 'withdrawTask':
      return isNoCrString(m.taskId) && !!m.taskId.trim() && isNoCrString(m.receiptVersion) &&
        isNoCrString(m.expectedSourcePath) && !!m.expectedSourcePath.trim() &&
        isNoCrString(m.expectedBranch) && !!m.expectedBranch.trim()
    case 'completeTask':
      return (
        (m.receiptVersion === undefined || isNoCrString(m.receiptVersion)) &&
        isNoCrString(m.taskId) &&
        m.taskId.trim().length > 0 &&
        (m.expectedSourcePath === undefined || isNoCrString(m.expectedSourcePath)) &&
        (m.expectedBranch === undefined || isNoCrString(m.expectedBranch))
      )
    case 'failTask':
      return (
        isNoCrString(m.taskId) &&
        m.taskId.trim().length > 0 &&
        (m.errorMessage === undefined || isNoCrString(m.errorMessage)) &&
        (m.expectedSourcePath === undefined || isNoCrString(m.expectedSourcePath)) &&
        (m.expectedBranch === undefined || isNoCrString(m.expectedBranch))
      )
    case 'syncDataUsage':
      return (
        isNoCrString(m.sourcePath) &&
        m.sourcePath.trim().length > 0 &&
        isSafeNonNegInt(m.line) &&
        isSafeNonNegInt(m.start) &&
        isSafeNonNegInt(m.end) &&
        m.end > m.start &&
        typeof m.paragraph === 'string' &&
        typeof m.basis === 'string' && m.basis.length > 0 &&
        typeof m.expectedText === 'string' && m.end <= m.paragraph.length &&
        m.paragraph.slice(m.start, m.end) === m.expectedText &&
        typeof m.replacement === 'string' && m.replacement.length > 0 &&
        !/[\r\n]/.test(m.replacement)
      )
    case 'copy':
      return typeof m.text === 'string'
    case 'openFile':
      return typeof m.path === 'string' && m.path.trim().length > 0 && !m.path.includes('\0')
    case 'task':
      return (
        Number.isSafeInteger(m.requestId) &&
        Number.isSafeInteger(m.version) &&
        typeof m.markdown === 'string' &&
        typeof m.copy === 'boolean' &&
        (m.selectionText === undefined || typeof m.selectionText === 'string') &&
        (m.instruction === undefined || typeof m.instruction === 'string') &&
        (m.line === undefined || isSafeNonNegInt(m.line)) &&
        (m.fromOffset === undefined || isSafeNonNegInt(m.fromOffset)) &&
        (m.toOffset === undefined || isSafeNonNegInt(m.toOffset)) &&
        (m.title === undefined || isNoCrString(m.title)) &&
        (m.contextSummary === undefined || isContextSummary(m.contextSummary))
      )
    case 'handoffAssistant':
      return (
        (m.custom === undefined || typeof m.custom === 'boolean') &&
        (m.background === undefined || ((m.background === 'subscription' || m.background === 'custom') &&
          !m.custom && m.openSidebar === false && m.copy === false && isMaterials(m.materials) &&
          typeof m.instruction === 'string' && m.instruction.trim().length > 0 && m.instruction.length <= 4000 &&
          typeof m.selectionText === 'string' && !/[\r\n]/.test(m.selectionText) && m.selectionText.length <= 20000 &&
          typeof m.markdown === 'string' && m.markdown.length <= 64000)) &&
        (m.materials === undefined || isMaterials(m.materials)) &&
        Number.isSafeInteger(m.requestId) &&
        Number.isSafeInteger(m.version) &&
        typeof m.markdown === 'string' &&
        typeof m.selectionText === 'string' &&
        isSafeNonNegInt(m.line) &&
        isSafeNonNegInt(m.fromOffset) &&
        isSafeNonNegInt(m.toOffset) &&
        m.toOffset >= m.fromOffset &&
        typeof m.openSidebar === 'boolean' &&
        typeof m.copy === 'boolean' &&
        (m.instruction === undefined || typeof m.instruction === 'string') &&
        (m.title === undefined || isNoCrString(m.title)) &&
        (m.contextSummary === undefined || isContextSummary(m.contextSummary))
      )
    case 'registerForeshadowing':
      return (
        isNoCrString(m.title) &&
        m.title.trim().length > 0 &&
        isNoCrString(m.keyword) &&
        isNoCrString(m.description) &&
        isNoCrString(m.plantedChapter) &&
        isNoCrString(m.expectedResolveChapter)
      )
    case 'ledgerUpdate':
      return (
        Number.isSafeInteger(m.version) &&
        Array.isArray(m.items) &&
        m.items.every(isForeshadowingItem)
      )
    case 'outlineUpdateChapter':
      return (
        isNoCrString(m.sourcePath) &&
        m.sourcePath.trim().length > 0 &&
        (m.title === undefined || isNoCrString(m.title)) &&
        (m.beat === undefined || isNoCrString(m.beat)) &&
        (m.pov === undefined || isNoCrString(m.pov)) &&
        (m.status === undefined || isNoCrString(m.status)) &&
        (m.storyTime === undefined ||
          m.storyTime === null ||
          (typeof m.storyTime === 'number' && Number.isFinite(m.storyTime))) &&
        (m.storyTimeLabel === undefined || isNoCrString(m.storyTimeLabel))
      )
    case 'definition':
      return (
        isSafeNonNegInt(m.index) &&
        typeof m.name === 'string' &&
        (m.sourcePath === undefined || (isCleanString(m.sourcePath) && m.sourcePath.trim().length > 0)) &&
        (m.origin === undefined || isNavigationOrigin(m.origin))
      )
    case 'download':
      return typeof m.text === 'string' && typeof m.name === 'string'
    case 'session':
      return isSessionSnapshot(m.session)
    case 'saveRecovery':
      return (
        Array.isArray(m.lines) &&
        m.lines.length > 0 &&
        m.lines.every((line) => typeof line === 'string' && !line.includes('\r')) &&
        (m.title === undefined || typeof m.title === 'string') &&
        (m.beat === undefined || typeof m.beat === 'string')
      )
    case 'update':
      return (
        Number.isSafeInteger(m.version) &&
        (m.manual===undefined||typeof m.manual==='boolean') &&
        Array.isArray(m.lines) &&
        m.lines.length > 0 &&
        m.lines.every((line) => typeof line === 'string' && !line.includes('\r')) &&
        (m.title === undefined || typeof m.title === 'string') &&
        (m.beat === undefined || typeof m.beat === 'string') &&
        (m.sourcePath === undefined || isNoCrString(m.sourcePath)) &&
        (m.branch === undefined || isNoCrString(m.branch))
      )
    case 'entityUpdate':
      return Number.isSafeInteger(m.version) && isEntityDraft(m.draft)
    default:
      return false
  }
}

export type {
  ImportInspectRequest, ImportInspectResult, ImportConfirmRequest, StoragePresetOption, BrowsePathRequest, BrowseTarget,
} from './importProtocol'
export { isImportChoices, isImportInspectResult } from './importProtocol'
