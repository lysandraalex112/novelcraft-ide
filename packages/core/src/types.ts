export type EntryCategory =
  | 'character'
  | 'faction'
  | 'location'
  | 'item'
  | 'rule'
  | 'foreshadowing'
  | 'concept'
  | 'source'
  | 'proposition'
  | 'data'
  | 'reference'
  | 'other'

export type RelationKind =
  | 'dependsOn'
  | 'supports'
  | 'contradicts'
  | 'refines'
  | 'cites'
  | 'resolves'

export type EntryVariant = {
  id: string
  label: string
  locus?: string
  text: string
  note?: string
}

export type EntryRelation = {
  kind: RelationKind
  target: string
  label?: string
}

export type DataBindingInput = {
  file?: string
  key?: string
  value?: number
}

export type DataBinding = {
  id?: string
  file: string
  key: string
  label?: string
  unit?: string
  value?: string | number
  liveValue?: string | number
  tolerance?: number
  generatedBy?: string
  formula?: string
  inputs?: Record<string, DataBindingInput>
  resolvedInputs?: Record<string, number>
  missingInputs?: string[]
}

export type DataMetricExcludedUsage = {
  file: string
  bindingKey: string
  chapterTitle: string
  sourcePath: string
  line: number
  excerpt: string
  reason: 'dialogue' | 'approx' | 'unbound'
}

export type EntityTimelineKind = 'state' | 'knowledge' | 'item' | 'relation' | 'event'

export type EntityTimelineEvent = {
  id: string
  kind: EntityTimelineKind
  chapter?: string
  scene?: string
  storyTime?: number
  storyTimeLabel?: string
  branch?: string
  summary: string
  keyword?: string
  fields?: Record<string, string>
  knownBy?: string[]
  sourceLine?: number
  verified?: boolean
}

export type ResolvedChapterTime = {
  sourcePath: string
  chapterId: string
  chapterTitle: string
  narrativeIndex: number
  storyTime: number
  storyTimeLabel?: string
  explicitStoryTime: boolean
  isFlashback: boolean
}

export type EntityTemporalSnapshot = {
  entryId?: string
  entryName: string
  chapterId: string
  chapterTitle: string
  narrativeOrder: number
  storyTime: number
  storyTimeLabel?: string
  isFlashback: boolean
  branch: string
  currentState: Record<string, string>
  items: EntityTimelineEvent[]
  knowledge: EntityTimelineEvent[]
  relations: Array<{ target: string; label: string; chapter?: string; storyTime?: number; sourceLine?: number }>
  recentEvents: EntityTimelineEvent[]
  openForeshadowing: ForeshadowingItem[]
  unverifiedEvents: EntityTimelineEvent[]
  hiddenFutureCount: number
  hiddenBranchCount: number
}

export type Entry = {
  branch?: string
  availableFromChapter?: string
  id?: string
  name: string
  kind: string
  category?: EntryCategory
  originalTerm?: string
  summary: string
  detail: string
  origin: string
  aliases?: string[]
  explicit?: boolean
  excludePatterns?: string[]
  variants?: EntryVariant[]
  relations?: EntryRelation[]
  dataBindings?: DataBinding[]
  timeline?: EntityTimelineEvent[]
  status?: string
  sourcePath?: string
  generatedBy?: string
}

export type Chapter = {
  id: string
  title: string
  beat: string
  header: string
  paragraphs: string[]
  gaps?: string[]
  rawEmptyBody?: string
  /** Original source blocks, including mixed line endings, for lossless edits. */
  sourceBlocks?: string[]
  dismissed: string[]
  order?: number
  storyTime?: number
  storyTimeLabel?: string
  eol?: '\n' | '\r\n'
  pov?: string
  status?: string
  summary?: string
  sourcePath?: string
  refLinks?: Record<string, string>
}

export type AuthorNote = {
  id: string
  line: number
  start: number
  end: number
  raw: string
  text: string
}

export type DiagnosticKind =
  | 'conflict'
  | 'timeline'
  | 'drift'
  | 'cliche'
  | 'banned'
  | 'broken-ref'
  | 'repetition'
  | 'note'

export type Diagnostic = {
  id: string
  kind: DiagnosticKind
  severity: 'error' | 'warning' | 'info'
  line: number
  start: number
  end: number
  excerpt: string
  title: string
  message: string
  replacement?: string
  entryIndex?: number
  sourceFile?: string
  originChapterId?: string
  originSourcePath?: string
  originLine?: number
}

export type ProposalNote = {
  from: string
  to?: string
  why: string
}

export type DiffToken = {
  kind: 'equal' | 'insert' | 'delete'
  text: string
}

export type WordDiff = {
  prefix: string
  suffix: string
  before: string
  after: string
  tokens: DiffToken[]
}

export type ReviewItem = {
  id: string
  source: 'diff' | 'diagnostic' | 'proposal'
  line: number
  start: number
  end: number
  from: string
  to: string
  why: string
  tokens: DiffToken[]
}

export type SentenceHunk = {
  id: string
  paragraphIndex: number
  baseParagraphIndex: number | null
  kind: 'equal' | 'replace' | 'insert' | 'delete'
  baseText: string
  targetText: string
  tokens: DiffToken[]
  reason?: string
  startInParagraph: number
  endInParagraph: number
}

export type ProseDiffBlock = {
  baseIndex: number | null
  targetIndex: number | null
  kind: 'equal' | 'modified' | 'insert' | 'delete'
  baseText: string
  targetText: string
  hunks: SentenceHunk[]
}

export type ProseDiffResult = {
  chapterId: string
  baseLabel: string
  targetLabel: string
  stats: {
    totalHunks: number
    addedChars: number
    removedChars: number
    unchangedParagraphs: number
  }
  blocks: ProseDiffBlock[]
}

export type HunkDecision =
  | { status: 'accepted' }
  | { status: 'rejected' }
  | { status: 'edited'; text: string }

export type CitationHit = {
  start: number
  length: number
  index: number
  candidateIndices?: number[]
  explicit: boolean
  syntax: 'implicit' | 'pandoc' | 'wikilink' | 'reflink'
  raw: string
  variantId?: string
  locator?: string
  broken?: boolean
  targetKey?: string
  suggestion?: string
}

export type ChapterMention = {
  sourcePath?: string
  volume?: string
  chapterId: string
  chapterTitle: string
  line: number
  start?: number
  length?: number
  excerpt: string
  explicit: boolean
  ambiguous?: boolean
  variantId?: string
  locator?: string
}

export type LogicNodeLink = {
  kind: RelationKind | 'backlink' | 'cooccur'
  entryIndex: number | null
  label: string
  detail?: string
  sourcePath?: string
  chapterId?: string
  line?: number
}

export type LogicChainView = {
  entryIndex: number
  upstream: LogicNodeLink[]
  downstream: LogicNodeLink[]
  conflicts: LogicNodeLink[]
  cooccurrences?: LogicNodeLink[]
  mentions: ChapterMention[]
  hasCycle: boolean
}

export type ReferenceHit = {
  sourcePath: string
  chapterId: string
  chapterTitle: string
  volume: string
  line: number
  start: number
  length: number
  excerpt: string
  explicit: boolean
  ambiguous?: boolean
  variantId?: string
  locator?: string
}

export type ChapterReferenceGroup = {
  sourcePath: string
  chapterId: string
  chapterTitle: string
  volume: string
  hits: ReferenceHit[]
}

export type VolumeReferenceGroup = {
  volume: string
  chapters: ChapterReferenceGroup[]
  hitCount: number
}

export type EntryReferenceReport = {
  entryIndex: number
  entryKey: string
  entryName: string
  totalHits: number
  chapterCount: number
  groups: VolumeReferenceGroup[]
  logicChain: LogicChainView
}

export type ChapterCatalogItem = {
  sourcePath: string
  volume: string
  id: string
  title: string
  beat: string
  status?: string
  order?: number
  wordCount: number
}

export type ReturnOrigin = {
  sourcePath?: string
  chapterId: string
  chapterTitle: string
  line: number
  fromOffset: number
  toOffset: number
  scrollTop?: number
}

export type EntityStateRow = {
  key: string
  value: string
}

export type EntityDraft = {
  id: string
  name: string
  type: string
  kind: string
  originalTerm: string
  summary: string
  status: string
  availableFromChapter: string
  aliases: string[]
  explicit: boolean
  excludePatterns: string[]
  currentState: EntityStateRow[]
  relations: EntryRelation[]
  timeline?: EntityTimelineEvent[]
  body: string
  variantIntro: string
  variants: EntryVariant[]
  useHeadingVariants: boolean
}

export type EntityDocument = {
  entry: Entry
  draft: EntityDraft
  sourcePath?: string
  eol: '\n' | '\r\n'
  unknownKeys: string[]
  hasComments: boolean
  hasComplexHeader: boolean
  variantsInFrontmatter: boolean
}

export type ForeshadowingStatus = 'open' | 'resolved' | 'dropped'

export type ForeshadowingItem = {
  id: string
  title: string
  keyword: string
  description: string
  status: ForeshadowingStatus
  plantedChapter: string
  progressChapters?: string[]
  expectedResolveChapter: string
  resolvedChapter?: string
  branch?: string
}

export type ForeshadowingLedgerDocument = {
  items: ForeshadowingItem[]
  sourcePath?: string
  eol: '\n' | '\r\n'
  hasComments: boolean
  hasComplexYaml: boolean
  unknownItemKeys: string[]
}

export type OutlineChapterRow = {
  sourcePath: string
  volume: string
  id: string
  title: string
  beat: string
  pov: string
  status: string
  order?: number
  storyTime?: number
  storyTimeLabel?: string
  isFlashback?: boolean
  wordCount: number
  characters: string[]
  plantedThreads: string[]
  expectedThreads: string[]
  overdueThreads: string[]
}

export type LiveReviewStatus = 'pending' | 'accepted' | 'rejected' | 'edited' | 'manual'

export type LiveReviewHunk = {
  id: string
  kind: 'replace' | 'insert' | 'delete' | 'insert-block' | 'delete-block'
  line: number
  start: number
  end: number
  baseText: string
  targetText: string
  why: string
  tokens: DiffToken[]
  status: LiveReviewStatus
}

export type LiveReviewSession = {
  chapterId: string
  baselineLabel: string
  lines: string[]
  hunks: LiveReviewHunk[]
  manualEditCount: number
}

export type AgentActivityState = {
  status: 'idle' | 'thinking' | 'editing'
  tool?: string
  chapterPath?: string
  taskId?: string
  message?: string
  updatedAt: number
}

export type ActiveWritingContext = {
  bookRoot: string
  branch: string
  chapterPath: string
  chapterId: string
  chapterTitle: string
  line: number
  fromOffset: number
  toOffset: number
  selectionText: string
  taskId?: string
  taskPath?: string
  command?: string
  updatedAt: number
}

export type WordStats = {
  hanChars: number
  platformChars: number
  totalChars: number
  paragraphs: number
  dialogueRatio: number
  readingMinutes: number
}

export type BranchInfo = {
  name: string
  displayName: string
  description?: string
  current: boolean
  isMain: boolean
}

export type SnapshotInfo = {
  id: string
  ref: string
  chapterId: string
  kind: 'pre-ai' | 'manual'
  timestamp: string
  label: string
}

export type ParallelSource = {
  id: string
  kind: 'branch' | 'snapshot' | 'variant'
  label: string
  leftLabel?: string
  detail?: string
  paragraphs: string[]
  leftParagraphs?: string[]
  readOnly?: boolean
}

export type ContextSelectionOptions = {
  evidence?: { source:string; line:number }
  trace?: { target:import('./evidenceSearch').EvidenceLocation; passages:import('./evidenceSearch').EvidenceLocation[] }
  includeStyleGuide?: boolean
  includePrevTail?: boolean
  includeRecentSummaries?: boolean
  selectedEntryKeys?: string[]
  selectedForeshadowingIds?: string[]
}

export type Materials = { selection:ContextSelectionOptions; markdown:string }

export type ContextSection = {
  id: string
  title: string
  required: boolean
  tokens: number
  content: string
}

export type ContextPack = {
  warning?: string
  chapterId: string
  budgetTokens: number
  totalTokens: number
  sections: ContextSection[]
  markdown: string
}

export type ReviewBaseline = {
  id: string
  label: string
  timestamp: string
  paragraphs: string[]
  proposals: ProposalNote[]
}

export type MarkPreset = 'immerse' | 'write' | 'research'

export type RecoveryDraft = {
  fallbackTitle?: string
  chapterId: string
  sourcePath?: string
  savedAt: string
  baseText: string
  draftText: string
  paragraphs: string[]
  title: string
  beat: string
  eol: '\n' | '\r\n'
}

export type ActiveTaskInfo = {
  exists: boolean
  path: string
  updatedAt?: string
  heading?: string
}

export type RevisionTaskStatus =
  | 'draft'
  | 'generated'
  | 'submitted'
  | 'pending_review'
  | 'withdrawn'
  | 'completed'
  | 'failed'

export type BackgroundRoute = 'subscription' | 'custom' | 'local'
export type RevisionTaskRecord = {
  materials?:Materials
  channel?: 'custom' | 'host' | 'background'
  background?: BackgroundRoute
  /** Runtime annotation only. A persisted flag must never confer execution rights. */
  inProcess?: boolean
  ticketDigest?: string
  id: string
  title: string
  branch: string
  chapterId: string
  chapterTitle: string
  sourcePath: string
  line: number
  fromOffset: number
  toOffset: number
  selectionText: string
  instruction: string
  status: RevisionTaskStatus
  createdAt: string
  updatedAt: string
  taskPath: string
  command: string
  baseParagraphs: string[]
  baseRaw?: string
  contextSummary?: {
    totalTokens: number
    budgetTokens: number
    includedCount: number
  }
  resultParagraphs?: string[]
  resultRaw?: string
  resultNote?: string
  proposals?: ProposalNote[]
  receiptSource?: 'mcp' | 'manual-import' | 'simulated' | 'custom' | 'background'
  receiptVersion?: string
  receiptVerifiedAt?: string
  errorMessage?: string
}

export type RenameOccurrenceKind = 'definition' | 'primary' | 'alias' | 'ambiguous'

export type RenameOccurrence = {
  id: string
  kind: RenameOccurrenceKind
  fileKind: 'chapter' | 'entity'
  sourcePath: string
  chapterId?: string
  chapterTitle?: string
  line: number
  start: number
  end: number
  matchedText: string
  replacementText: string
  excerptBefore: string
  excerptAfter: string
  defaultSelected: boolean
  candidateNames?: string[]
}

export type RenameFileGroup = {
  sourcePath: string
  fileKind: 'chapter' | 'entity'
  label: string
  occurrences: RenameOccurrence[]
}

export type RenamePlan = {
  entryIndex: number
  entryKey: string
  oldName: string
  newName: string
  totalCount: number
  definitionCount: number
  primaryCount: number
  aliasCount: number
  ambiguousCount: number
  files: RenameFileGroup[]
  occurrences: RenameOccurrence[]
}

export type RenameAppliedSpan = {
  line: number
  afterStart: number
  afterEnd: number
  originalText: string
  replacementText: string
}

export type RenameFileSnapshot = {
  sourcePath: string
  fileKind: 'chapter' | 'entity'
  beforeText: string
  afterText: string
  beforeHeader?: string
  afterHeader?: string
  appliedSpans?: RenameAppliedSpan[]
}

export type RenameUndoConflict = {
  sourcePath: string
  fileKind: 'chapter' | 'entity'
  reason: string
  line?: number
}

export type RenameUndoRecord = {
  branch?: string
  oldName: string
  newName: string
  appliedCount: number
  files: RenameFileSnapshot[]
  createdAt: number
}

export type TaskScope = {
  sourcePath?: string
  chapterId?: string
  branch?: string
}

export type DataUsageSyncPayload = {
  sourcePath: string
  line: number
  start: number
  end: number
  expectedText: string
  replacement: string
  paragraph: string
  basis: string
}

export type DataMetricUsage = {
  preview?: DataUsageSyncPayload
  sourcePath: string
  chapterId: string
  chapterTitle: string
  line: number
  start: number
  end: number
  excerpt: string
  foundText: string
  drifted: boolean
  replacement?: string
}

export type DataMetricRow = {
  id: string
  file: string
  key: string
  label: string
  entryIndex: number
  entryName: string
  liveValue?: string | number
  expectedValue?: string | number
  unit?: string
  tolerance?: number
  generatedBy?: string
  formula?: string
  resolvedInputs?: Record<string, number>
  missingInputs?: string[]
  usages: DataMetricUsage[]
  excludedUsages?: DataMetricExcludedUsage[]
  driftCount: number
}

export type DataWorkbenchModel = {
  bookTitle: string
  files: Array<{ path: string; metricCount: number; driftCount: number; generatedBy?: string }>
  metrics: DataMetricRow[]
  totalDrifts: number
}

export type ChapterWorkspaceSnapshot = {
  line: number
  offset: number
  paragraphFingerprint?: string
  scrollTop: number
  reviewItemId?: string
  reviewing?: boolean
  tray?: {
    entryKey: string
    tab: 'versions' | 'references' | 'logic' | 'data' | 'timeline'
    variantId?: string
  }
  updatedAt: number
}

export type BookKind = 'novel' | 'academic'

export type BookTemplateKind = 'novel' | 'academic' | 'example'

export type BookAccent = 'cobalt' | 'celadon' | 'amber' | 'plum' | 'slate' | 'terracotta'

export const BOOK_ACCENTS: readonly BookAccent[] = [
  'cobalt',
  'celadon',
  'amber',
  'plum',
  'slate',
  'terracotta',
]

export function defaultBookAccent(bookKey: string, kind: BookKind): BookAccent {
  if (!bookKey) return kind === 'academic' ? 'celadon' : 'cobalt'
  let hash = 0
  for (let i = 0; i < bookKey.length; i++) {
    hash = (hash * 31 + bookKey.charCodeAt(i)) >>> 0
  }
  return BOOK_ACCENTS[hash % BOOK_ACCENTS.length]
}

export function nextBookAccent(current: BookAccent): BookAccent {
  const idx = BOOK_ACCENTS.indexOf(current)
  return BOOK_ACCENTS[(idx + 1) % BOOK_ACCENTS.length]
}

export type BookshelfActionKind =
  | 'focus'
  | 'openCurrent'
  | 'openNew'
  | 'attach'
  | 'detach'
  | 'togglePin'
  | 'remove'
  | 'relocate'
  | 'cycleAccent'
  | 'initNovel'
  | 'initAcademic'
  | 'cloneExample'
  | 'importManuscript'
  | 'openFolder'
  | 'setShelfRoot'
  | 'pruneMissing'

export type BookshelfCardItem = {
  bookKey: string
  rootPath: string
  title: string
  subtitle?: string
  kind: BookKind
  monogram: string
  accent: BookAccent
  pinned: boolean
  isActive: boolean
  isMounted: boolean
  canDetach: boolean
  exists: boolean
  isExample?: boolean
  sharedParentGit?: boolean
  branch?: string
  chapterCount?: number
  wordCount?: number
  lastChapterTitle?: string
  lastChapterPath?: string
  lastOpenedAt: number
}

export type BookshelfState = {
  books: BookshelfCardItem[]
  bookshelfRoot?: string
  mountedCount: number
  missingCount: number
}

export type BookMetadata = {
  bookKey: string
  rootPath: string
  title: string
  subtitle?: string
  kind: BookKind
  monogram: string
  isExample: boolean
  hasOwnGit: boolean
  sharedParentGit: boolean
  branch: string
  chapterCount: number
  wordCount: number
}

export type BookRegistryRecord = {
  bookKey: string
  rootPath: string
  title: string
  subtitle?: string
  kind: BookKind
  accent?: BookAccent
  pinned: boolean
  isExample?: boolean
  lastOpenedAt: number
  lastChapterPath?: string
  lastChapterTitle?: string
  cachedWordCount?: number
  cachedChapterCount?: number
  cachedBranch?: string
}

export type ActiveBookPointer = {
  activeBookRoot: string
  updatedAt: number
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
