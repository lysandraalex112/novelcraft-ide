import type { Transaction } from '@tiptap/pm/state'
import type { EvidenceText, TraceMode } from '../../core/src/browser'
import type { TraceHint } from '../../shared/evidenceProtocol'
import { EditorContent } from '@tiptap/react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import {
  applyLiveReviewDecision,
  createLiveReviewSession,
  diffWordTokens,
  extractAuthorNotes,
  extractReferenceLinks,
  insertAuthorNote,
  isTaskMatchingScope,
  paragraphFingerprint,
  privateSpans,
  pendingLiveHunks,
  reconcileLiveReview,
  rejectRemainingPendingHunks,
  removeAuthorNote,
  renameChapterHeader,
  resolveCaretEntity,
  resolveChapterPoint,
  resolveChapterTimeline,
  resolveRestoredCaret,
  smartFormatChineseProse,
  stripMathDelimiters,
  updateAuthorNote,
  type AuthorNote,
  type ChapterWorkspaceSnapshot,
  type Diagnostic,
  type HunkDecision,
  type LiveReviewSession,
  type MarkPreset,
  type ReturnOrigin,
  type ReviewBaseline,
  type RevisionTaskRecord,
  type TimelineChapterInput,
} from '../../core/src/browser'
import type { NavigationOriginPayload } from '../../shared/protocol'
import {
  markModes,
  type BookshelfBridge,
  type DataBridge,
  type EntityBridge,
  type HostBridge,
  type JumpRequest,
  type LedgerBridge,
  type OutlineBridge,
  type Preferences,
} from './bridge/hostBridge'
import { connect, historyShortcut, type Session, type SessionJump } from './bridge/ide'
import { chapterNo, locate, makeChapter, markdown, wordCount, type Chapter } from './book'
import {
  applyFormulaEdit,
  blockText,
  deleteFormulaToken,
  getEditorSelectionPosition,
  markActiveEditToken,
  posForLineOffset,
  replaceRangeText,
  replaceParagraphs,
  restoreEditorAnchorHead,
  restoreEditorCaret,
  restoreEditorSelection,
  scrollToParagraph,
  useManuscript,
  useWritingLine,
  useMargin,
  type GutterIssue,
  type RangeAnchor,
  type TokenEditRequest,
} from './editor'
import { AssistantPanel, type TaskDraft } from './AssistantPanel'
import { AuthorSetup } from './AuthorSetup'
import { mockSetup } from './bridge/mockSetup'
import { chapterDefaults } from '../../shared/authorProfile'
import { chapterPreferences, type SetupBridge } from './bridge/hostBridge'
import { BookshelfWorkbench } from './BookshelfWorkbench'
import { CitationEditor, type CitationEditorTarget } from './CitationEditor'
import { DataWorkbench } from './DataWorkbench'
import { EntityEditor } from './EntityEditor'
import { FormulaEditor, type FormulaEditorTarget } from './FormulaEditor'
import { LedgerEditor } from './LedgerEditor'
import { MarginComments } from './MarginComments'
import { editingNote, mapNoteDraft, noteAtPosition, startNoteDraft, type NoteDraft } from './noteDraft'
import { OutlineWorkbench } from './OutlineWorkbench'
import { RenameModal } from './RenameModal'
import { applyReplacements } from './revisions'
import { Entries } from './entries'
import { InlineReferences, type TrayTab } from './InlineReferences'
import { Library, type Shelf } from './Library'
import {
  AmbiguousEntityPicker,
  Appearance,
  buildParallelRows,
  ChapterMetaEditor,
  ConfirmAcceptAll,
  ConflictResolver,
  Dialog,
  EditChange,
  EntityQuickPick,
  Export,
  NewChapter,
  Parallel,
  RecoveryPreview,
  DialogDrafts,
  RegisterForeshadowingForm,
  ResearchRail,
  Review,
  Task,
  type ActiveReview,
} from './Panels'
import { ReferenceTray } from './ReferenceTray'
import { SelectionActions } from './SelectionActions'
import {
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  Check,
  Checklist,
  ChevronDown,
  Data,
  Difference,
  Doc,
  Download,
  Ellipsis,
  Filter,
  Flag,
  Formula,
  GeminiSparkle,
  GitBranch,
  History,
  Issue,
  LineNum,
  ListTree,
  Maximize,
  Minimize,
  Outline,
  PanelLeft,
  PencilLine,
  PenLine,
  Redo2,
  ScanText,
  Search,
  Source,
  Sparkle,
  Undo2,
  X,
} from './symbols'
import {
  buildChapterCommandGroups,
  type ChapterCommandIcon,
  type ChapterCommandId,
} from './chapterCommands'
import './styles.css'
import { SplitPane } from './SplitPane'
import { ReadingSheet } from './ReadingSheet'
import { ChapterFind, type FindCommand } from './ChapterFind'
import './material.css'
import './desktop.css'
import './writingSheets.css'
import './authorSetup.css'
import './evidence.css'

type Overlay =
  | 'add'
  | 'export'
  | 'task'
  | 'edit'
  | 'meta'
  | 'more'
  | 'appearance'
  | 'sourcePick'
  | 'conflict'
  | 'recovery'
  | 'lookup'
  | 'ambiguous'
  | 'foreshadowing'
  | 'rename'
  | 'reading'
  | 'confirmAcceptAll'
type Mode = 'write' | 'review' | 'parallel' | 'source'
type TrayState = { index: number; tab: TrayTab; variantId?: string }
type NavIntent = 'definition' | 'peek' | 'references'
type AmbiguousPickState = {
  candidates: number[]
  matchedText: string
  intent: NavIntent
  variantId?: string
}

function EntityShell({
  entityBridge,
  epoch,
  notice: incomingNotice,
}: {
  entityBridge: EntityBridge
  epoch: number
  notice?: string
}) {
  const [notice, setNotice] = useState('')
  const timer = useRef(0)

  function notify(msg: string) {
    clearTimeout(timer.current)
    setNotice(msg)
    timer.current = window.setTimeout(() => setNotice(''), 2800)
  }

  useEffect(() => {
    if (incomingNotice) notify(incomingNotice)
  }, [incomingNotice])

  return (
    <Entries.Provider value={entityBridge.entries}>
      <div className="shell hosted entity-host" data-theme="host" data-font="sans">
        <EntityEditor bridge={entityBridge} epoch={epoch} notify={notify} />
        <div role="status" className="toast">
          {notice}
        </div>
      </div>
    </Entries.Provider>
  )
}

function LedgerShell({
  ledgerBridge,
  epoch,
  notice: incomingNotice,
}: {
  ledgerBridge: LedgerBridge
  epoch: number
  notice?: string
}) {
  const [notice, setNotice] = useState('')
  const timer = useRef(0)

  function notify(msg: string) {
    clearTimeout(timer.current)
    setNotice(msg)
    timer.current = window.setTimeout(() => setNotice(''), 2800)
  }

  useEffect(() => {
    if (incomingNotice) notify(incomingNotice)
  }, [incomingNotice])

  return (
    <div className="shell hosted entity-host" data-theme="host" data-font="sans">
      <LedgerEditor bridge={ledgerBridge} epoch={epoch} notify={notify} />
      <div role="status" className="toast">
        {notice}
      </div>
    </div>
  )
}

function OutlineShell({
  outlineBridge,
  epoch,
  notice: incomingNotice,
}: {
  outlineBridge: OutlineBridge
  epoch: number
  notice?: string
}) {
  const [notice, setNotice] = useState('')
  const timer = useRef(0)

  function notify(msg: string) {
    clearTimeout(timer.current)
    setNotice(msg)
    timer.current = window.setTimeout(() => setNotice(''), 2800)
  }

  useEffect(() => {
    if (incomingNotice) notify(incomingNotice)
  }, [incomingNotice])

  return (
    <div className="shell hosted entity-host" data-theme="host" data-font="sans">
      <OutlineWorkbench bridge={outlineBridge} epoch={epoch} notify={notify} />
      <div role="status" className="toast">
        {notice}
      </div>
    </div>
  )
}

function DataShell({
  dataBridge,
  epoch,
  notice: incomingNotice,
}: {
  dataBridge: DataBridge
  epoch: number
  notice?: string
}) {
  const [notice, setNotice] = useState('')
  const timer = useRef(0)

  function notify(msg: string) {
    clearTimeout(timer.current)
    setNotice(msg)
    timer.current = window.setTimeout(() => setNotice(''), 2800)
  }

  useEffect(() => {
    if (incomingNotice) notify(incomingNotice)
  }, [incomingNotice])

  return (
    <div className="shell hosted entity-host" data-theme="host" data-font="sans">
      <DataWorkbench bridge={dataBridge} epoch={epoch} notify={notify} />
      <div role="status" className="toast">
        {notice}
      </div>
    </div>
  )
}

function BookshelfShell({
  bookshelfBridge,
  notice: incomingNotice,
}: {
  bookshelfBridge: BookshelfBridge
  notice?: string
}) {
  const [notice, setNotice] = useState('')
  const timer = useRef(0)

  function notify(msg: string) {
    clearTimeout(timer.current)
    setNotice(msg)
    timer.current = window.setTimeout(() => setNotice(''), 2800)
  }

  useEffect(() => {
    if (incomingNotice) notify(incomingNotice)
  }, [incomingNotice])

  return (
    <div className="shell hosted entity-host" data-theme="host" data-font="sans">
      <BookshelfWorkbench bridge={bookshelfBridge} notify={notify} />
      <div role="status" className="toast">
        {notice}
      </div>
    </div>
  )
}

function App({ bridge, conflict, notice: incomingNotice, epoch, jump }: Session) {
  const native = bridge.native
  const [entityRev, setEntityRev] = useState(0)
  const lore = useMemo(() => bridge.entries, [bridge, bridge.entries, entityRev])
  const [chapters, setChapters] = useState(() => bridge.chapters())
  const [index, setIndex] = useState(0)
  const [prefs, setPrefs] = useState(() => bridge.preferences())
  const [shelf, setShelf] = useState<Shelf>('chapters')
  const [visible, show] = useState(() => window.innerWidth > 840)
  const [zen, setZen] = useState(() => bridge.author?.layout === 'focus')
  const [setup, setSetup] = useState<{ bridge: SetupBridge; notice?: string }>()
  const lastAuthor = useRef(bridge.author)
  useEffect(() => {
    const next = bridge.author
    const previous = lastAuthor.current
    if (!next || next.revision === previous?.revision) return
    lastAuthor.current = next
    // Updating a book destination or model must not move a writer out of
    // their temporary paper settings or hide the toolbar mid-edit.
    if (next.layout !== previous?.layout) setZen(next.layout === 'focus')
    if (next.layout !== previous?.layout || JSON.stringify(next.paper) !== JSON.stringify(previous?.paper)) {
      setPrefs(bridge.preferences())
    }
  }, [bridge.author?.revision])
  const showSetup = useMemo(() => mockSetup(
    (b, text) => setSetup(b ? { bridge: b, notice: text } : undefined),
    (profile, shelf) => {
      bridge.author = chapterDefaults(profile)
      lastAuthor.current = bridge.author
      configure(chapterPreferences(bridge.author))
      setZen(profile.defaults.layout === 'focus')
      if (shelf) openPreviewBookshelf()
    },
  ), [native])
  useEffect(() => {
    if (!native && new URLSearchParams(location.search).has('setup')) showSetup()
  }, [native, showSetup])
  const [overlay, overlayTo] = useState<Overlay>()
  const [tray, setTray] = useState<TrayState>()
  const [saved, setSaved] = useState<boolean>()
  const [notice, setNotice] = useState('')
  const [pendingJump, setPendingJump] = useState<SessionJump>()
  const [previewSurface, setPreviewSurface] = useState<
    'chapter' | 'entity' | 'ledger' | 'outline' | 'data' | 'bookshelf'
  >('chapter')
  const [editingEntityIdx, setEditingEntityIdx] = useState<number>()
  const [ledgerRev, setLedgerRev] = useState(0)
  const [outlineRev, setOutlineRev] = useState(0)
  const [dataRev, setDataRev] = useState(0)
  const [shelfRev, setShelfRev] = useState(0)
  const [taskRev, setTaskRev] = useState(0)
  useEffect(() => bridge.onTaskData?.(() => setTaskRev(n => n + 1)), [bridge])
  const [renameRev, setRenameRev] = useState(0)
  const [branchRev, setBranchRev] = useState(0)
  const [previewReturnStack, setPreviewReturnStack] = useState<ReturnOrigin[]>([])
  const [previewEntityError, setPreviewEntityError] = useState<string>()
  const [previewLedgerError, setPreviewLedgerError] = useState<string>()
  const timer = useRef(0)
  useEffect(() => {
    if (jump) setPendingJump(jump)
  }, [jump])

  const prevPresetRef = useRef(bridge.preset)
  useEffect(() => {
    if (prevPresetRef.current === bridge.preset) return
    prevPresetRef.current = bridge.preset
    setChapters(bridge.chapters())
    setPrefs(bridge.preferences())
    setIndex(0)
    setTray(undefined)
    setPreviewSurface('chapter')
    setEditingEntityIdx(undefined)
    setPreviewLedgerError(undefined)
    setPreviewReturnStack([])
    overlayTo(undefined)
  }, [bridge.preset])

  useEffect(() => {
    if (native) setChapters(bridge.chapters())
  }, [native, epoch])

  useEffect(() => {
    if (!native && bridge.bookTitle) document.title = bridge.bookTitle
  }, [native, bridge.bookTitle])

  useEffect(() => {
    if (incomingNotice) notify(incomingNotice)
  }, [incomingNotice])

  const chapter = native ? bridge.chapters()[0] : (chapters[index] ?? chapters[0])

  function notify(msg: string) {
    clearTimeout(timer.current)
    setNotice(msg)
    timer.current = window.setTimeout(() => setNotice(''), 2800)
  }

  function configure(next: Preferences) {
    setPrefs(next)
    if (!bridge.configure(next)) notify('当前浏览器无法保存排版偏好')
  }

  function select(i: number) {
    if (window.innerWidth <= 840) show(false)
    overlayTo(undefined)
    setPreviewSurface('chapter')
    setEditingEntityIdx(undefined)
    if (i !== index) {
      setIndex(i)
      setSaved(undefined)
    }
  }

  function update(ch: Chapter,manual=false) {
    setChapters((list) => list.map((c) => (c.id === ch.id ? ch : c)))
    setSaved(bridge.save(ch,manual?'manual':'review'))
  }

  function openTray(entryIdx: number, tab: TrayTab = 'versions', variantId?: string) {
    if (!lore[entryIdx]) return
    setPreviewSurface('chapter')
    setEditingEntityIdx(undefined)
    setTray({ index: entryIdx, tab, variantId })
    if (window.innerWidth <= 840) show(false)
  }

  function openDefinitionCard(entryIdx: number, origin?: NavigationOriginPayload) {
    if (!lore[entryIdx]) return
    if (native) {
      bridge.openDefinition?.(entryIdx, origin)
      return
    }
    if (origin) {
      setPreviewReturnStack((prev) => [
        ...prev.slice(-19),
        {
          sourcePath: chapter.sourcePath,
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          ...origin,
        },
      ])
    }
    setPreviewEntityError(undefined)
    setEditingEntityIdx(entryIdx)
    setPreviewSurface('entity')
    if (window.innerWidth <= 840) show(false)
  }

  function openPreviewOutline() {
    if (native) {
      bridge.openOutline?.()
      return
    }
    setPreviewSurface('outline')
    setEditingEntityIdx(undefined)
    if (window.innerWidth <= 840) show(false)
  }

  function openPreviewLedger() {
    if (native) {
      bridge.openLedger?.()
      return
    }
    setPreviewLedgerError(undefined)
    setPreviewSurface('ledger')
    setEditingEntityIdx(undefined)
    if (window.innerWidth <= 840) show(false)
  }

  function openPreviewDataWorkbench() {
    if (native) {
      bridge.openDataWorkbench?.()
      return
    }
    setPreviewSurface('data')
    setEditingEntityIdx(undefined)
    setDataRev((n) => n + 1)
    if (window.innerWidth <= 840) show(false)
  }

  function openPreviewBookshelf() {
    if (native) {
      bridge.openBookshelf?.()
      return
    }
    setPreviewSurface('bookshelf')
    setEditingEntityIdx(undefined)
    setShelfRev((n) => n + 1)
    if (window.innerWidth <= 840) show(false)
  }

  function refreshAfterRename() {
    if (!native) {
      setChapters(bridge.chapters())
      setEntityRev((n) => n + 1)
      setOutlineRev((n) => n + 1)
      setDataRev((n) => n + 1)
    }
    setRenameRev((n) => n + 1)
  }

  function jumpToTarget(target: JumpRequest, origin?: NavigationOriginPayload) {
    if (native) {
      if (target.id !== chapter.id || (target.sourcePath && chapter.sourcePath && target.sourcePath !== chapter.sourcePath)) {
        bridge.jump?.(target, origin)
        return
      }
      setPendingJump({
        chapterId: chapter.id,
        line: target.line,
        fromOffset: target.fromOffset,
        toOffset: target.toOffset,
      })
      return
    }
    const targetIdx = chapters.findIndex(
      (c) => (target.sourcePath && c.sourcePath === target.sourcePath) || c.id === target.id,
    )
    if (origin && targetIdx >= 0 && targetIdx !== index) {
      setPreviewReturnStack((prev) => [
        ...prev.slice(-19),
        {
          sourcePath: chapter.sourcePath,
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          ...origin,
        },
      ])
    }
    setPreviewSurface('chapter')
    setEditingEntityIdx(undefined)
    if (targetIdx >= 0 && targetIdx !== index) {
      setIndex(targetIdx)
      setPendingJump({
        chapterId: chapters[targetIdx].id,
        reviseQuote:target.reviseQuote,
        line: target.line,
        fromOffset: target.fromOffset,
        toOffset: target.toOffset,
      })
      return
    }
    setPendingJump({
      chapterId: chapter.id,
      line: target.line,
      fromOffset: target.fromOffset,
      toOffset: target.toOffset,
    })
  }

  function handleNavigateBack() {
    if (native) {
      bridge.navigateBack?.()
      return
    }
    if (previewReturnStack.length === 0) {
      if (previewSurface !== 'chapter') {
        setPreviewSurface('chapter')
        setEditingEntityIdx(undefined)
      } else notify('暂无可返回的原选区')
      return
    }
    const origin = previewReturnStack[previewReturnStack.length - 1]
    setPreviewReturnStack((prev) => prev.slice(0, -1))
    setPreviewSurface('chapter')
    setEditingEntityIdx(undefined)
    const targetIdx = chapters.findIndex((c) => c.id === origin.chapterId)
    if (targetIdx >= 0 && targetIdx !== index) setIndex(targetIdx)
    setPendingJump({
      chapterId: origin.chapterId,
      line: origin.line,
      fromOffset: origin.fromOffset,
      toOffset: origin.toOffset,
    })
    notify(`已返回「${origin.chapterTitle}」原选区`)
  }

  const previewEntityBridge: EntityBridge | undefined = useMemo(() => {
    if (native || previewSurface !== 'entity' || editingEntityIdx === undefined || !bridge.loadEntityDocument)
      return undefined
    const loaded = bridge.loadEntityDocument(editingEntityIdx)
    if (!loaded) return undefined
    return {
      native: false,
      document: loaded.document,
      entries: lore,
      report: loaded.report,
      canUndoRename: bridge.canUndoRename,
      returnOrigin: previewReturnStack[previewReturnStack.length - 1],
      conflict: previewEntityError,
      saveDraft(nextDraft) {
        if (!bridge.saveEntityDraft) return false
        const res = bridge.saveEntityDraft(editingEntityIdx, nextDraft)
        if (!res.ok) {
          setPreviewEntityError(res.error)
          return false
        }
        setPreviewEntityError(undefined)
        setEntityRev((n) => n + 1)
        return true
      },
      planRename: bridge.planRename,
      executeRename: bridge.executeRename
        ? async (idx, nextName, selectedIds) => {
            const res = await bridge.executeRename!(idx, nextName, selectedIds)
            refreshAfterRename()
            return res
          }
        : undefined,
      undoRename: bridge.undoRename
        ? async () => {
            const res = await bridge.undoRename!()
            refreshAfterRename()
            return res
          }
        : undefined,
      openDefinition(nextIdx) {
        if (lore[nextIdx]) {
          setPreviewEntityError(undefined)
          setEditingEntityIdx(nextIdx)
        }
      },
      jump(target) {
        jumpToTarget(target)
      },
      navigateBack: handleNavigateBack,
      copy: (text) => bridge.copy(text),
      rawSource: () => bridge.loadEntityDocument?.(editingEntityIdx)?.raw ?? loaded.raw,
    }
  }, [native, previewSurface, editingEntityIdx, bridge, lore, entityRev, renameRev, previewReturnStack, previewEntityError])

  const previewLedgerBridge: LedgerBridge | undefined = useMemo(() => {
    if (native || previewSurface !== 'ledger' || !bridge.loadLedgerDocument) return undefined
    const loaded = bridge.loadLedgerDocument()
    return {
      native: false,
      document: loaded.document,
      chapters: loaded.chapters,
      conflict: previewLedgerError,
      saveItems(nextItems) {
        if (!bridge.saveLedgerItems) return false
        const res = bridge.saveLedgerItems(nextItems)
        if (!res.ok) {
          setPreviewLedgerError(res.error)
          return false
        }
        setPreviewLedgerError(undefined)
        setLedgerRev((n) => n + 1)
        return true
      },
      openOutline: openPreviewOutline,
      jump(target) {
        jumpToTarget(target)
      },
      rawSource: () => bridge.loadLedgerDocument?.().raw ?? loaded.raw,
    }
  }, [native, previewSurface, bridge, ledgerRev, previewLedgerError, chapters])

  const previewOutlineBridge: OutlineBridge | undefined = useMemo(() => {
    if (native || previewSurface !== 'outline' || !bridge.buildOutline) return undefined
    const built = bridge.buildOutline()
    return {
      native: false,
      bookTitle: built.bookTitle,
      rows: built.rows,
      entriesCount: built.entriesCount,
      openLedger: openPreviewLedger,
      jump(target) {
        jumpToTarget(target)
      },
      updateChapter(patchMeta) {
        if (!bridge.updateOutlineChapter) return false
        const res = bridge.updateOutlineChapter(patchMeta)
        notify(res.message)
        if (res.ok) {
          setChapters(bridge.chapters())
          setOutlineRev((n) => n + 1)
        }
        return res.ok
      },
    }
  }, [native, previewSurface, bridge, outlineRev, ledgerRev, chapters])

  const previewDataBridge: DataBridge | undefined = useMemo(() => {
    if (native || previewSurface !== 'data' || !bridge.buildDataWorkbench) return undefined
    const model = bridge.buildDataWorkbench()
    return {
      native: false,
      model,
      reload() {
        setDataRev((n) => n + 1)
      },
      openOutline: openPreviewOutline,
      openLedger: openPreviewLedger,
      jump(target) {
        jumpToTarget(target)
      },
      syncUsage(usage) {
        if (!bridge.syncDataUsage) return { ok: false, message: '当前环境不支持数值同步' }
        const res = bridge.syncDataUsage(usage)
        if (res.ok) {
          setChapters(bridge.chapters())
          setDataRev((n) => n + 1)
        }
        return res
      },
    }
  }, [native, previewSurface, bridge, dataRev, chapters, entityRev])

  const previewBookshelfBridge: BookshelfBridge | undefined = useMemo(() => {
    if (native || previewSurface !== 'bookshelf' || !bridge.buildBookshelfState) return undefined
    const state = bridge.buildBookshelfState()
    return {
      native: false,
      state,
      openSetup: showSetup,
      reload() {
        setShelfRev((n) => n + 1)
      },
      perform(action, target) {
        const res = bridge.performBookshelfAction?.(action, target)
        if (res?.message) notify(res.message)
        if (action === 'focus' || action === 'openCurrent') {
          setPreviewSurface('chapter')
          return
        }
        setShelfRev((n) => n + 1)
      },
    }
  }, [native, previewSurface, bridge, shelfRev, chapters])

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 840px)')
    const handler = () => show(!mq.matches)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])

  const close = () => overlayTo(undefined)

  return (
    <Entries.Provider value={lore}>
      <div
        inert={!!setup}
        className={'shell' + (native ? ' hosted' : ' preview') + (zen ? ' zen' : '')}
        data-numbers={prefs.numbers && !zen}
        data-mark-mode={zen ? 'immerse' : prefs.markMode}
        data-measure={prefs.measure ?? 'standard'}
        data-gap={prefs.paragraphGap ?? 'normal'}
        data-indent={prefs.indent}
        data-theme={prefs.theme}
        data-font={prefs.font}
        style={{ '--size': prefs.size + 'px', '--leading': prefs.line } as CSSProperties}
      >
        {!native && !zen && (
          <Library
            bookTitle={bridge.bookTitle ?? '墨枢 · 青云问道'}
            preset={bridge.preset}
            activeSurface={previewSurface}
            onSwitchPreset={bridge.switchPreset}
            chapters={chapters}
            shelf={shelf}
            current={index}
            open={visible}
            dark={prefs.theme === 'ink' || prefs.theme === 'host'}
            onTheme={() =>
              configure({
                ...prefs,
                theme: prefs.theme === 'ink' || prefs.theme === 'host' ? 'xuan' : 'host',
              })
            }
            onShelf={(s) => {
              setShelf(s)
              show(true)
            }}
            onSelect={select}
            onClose={() => show(false)}
            onAdd={() => overlayTo('add')}
            onLore={(i) => openTray(i, 'versions')}
            onEditLore={(i) => openDefinitionCard(i)}
            onOpenOutline={openPreviewOutline}
            onOpenLedger={openPreviewLedger}
            onOpenDataWorkbench={openPreviewDataWorkbench}
            onOpenBookshelf={openPreviewBookshelf}
          />
        )}

        {previewEntityBridge ? (
          <EntityEditor
            bridge={previewEntityBridge}
            epoch={epoch + entityRev + renameRev + (editingEntityIdx ?? 0) * 1000}
            notify={notify}
          />
        ) : previewLedgerBridge ? (
          <LedgerEditor bridge={previewLedgerBridge} epoch={epoch + ledgerRev} notify={notify} />
        ) : previewOutlineBridge ? (
          <OutlineWorkbench bridge={previewOutlineBridge} epoch={epoch + outlineRev} notify={notify} />
        ) : previewDataBridge ? (
          <DataWorkbench bridge={previewDataBridge} epoch={epoch + dataRev} notify={notify} />
        ) : previewBookshelfBridge ? (
          <BookshelfWorkbench bridge={previewBookshelfBridge} notify={notify} />
        ) : (
          <Workspace
            epoch={epoch + renameRev}
            conflict={conflict}
            key={`${bridge.preset ?? 'host'}:${chapter.id}`}
            chapter={chapter}
            allChapters={chapters}
            index={index}
            prefs={prefs}
            configure={configure}
            zen={zen}
            setZen={setZen}
            notify={notify}
            overlay={overlay}
            overlayTo={overlayTo}
            tray={tray}
            setTray={setTray}
            openTray={openTray}
            openDefinition={openDefinitionCard}
            openOutline={openPreviewOutline}
            openLedger={openPreviewLedger}
            openDataWorkbench={openPreviewDataWorkbench}
            openBookshelf={openPreviewBookshelf}
            openSetup={native ? bridge.openSetup : showSetup}
            onLedgerChanged={() => setLedgerRev((n) => n + 1)}
            taskRev={taskRev}
            onTasksChanged={() => setTaskRev((n) => n + 1)}
            onRenameApplied={refreshAfterRename}
            currentBranch={bridge.currentBranch}
            branchRev={branchRev}
            returnOrigin={native ? bridge.returnOrigin : previewReturnStack[previewReturnStack.length - 1]}
            onNavigateBack={handleNavigateBack}
            update={update}
            bridge={bridge}
            pendingJump={pendingJump}
            clearJump={() => setPendingJump(undefined)}
            jumpChapterParagraph={jumpToTarget}
            toggle={() => show(!visible)}
            closeShelf={() => {
              if (window.innerWidth <= 840) show(false)
            }}
          />
        )}

        {!native && !zen && (
          <footer>
            {bridge.availableBranches && bridge.availableBranches.length > 1 && bridge.switchBranch ? (
              <button
                type="button"
                className="branch-switch-btn"
                title="点击切换剧情线（验证跨支线人物状态与物品隔离）"
                onClick={() => {
                  const list = bridge.availableBranches!
                  const curIdx = list.findIndex(
                    (b) =>
                      bridge.currentBranch?.includes(b.name) ||
                      (b.name === 'main' && bridge.currentBranch === '主线'),
                  )
                  const next = list[(curIdx + 1) % list.length]
                  bridge.switchBranch?.(next.name)
                  setBranchRev((n) => n + 1)
                  notify(`已切换剧情线：${next.label}（跨线状态与物品已隔离）`)
                }}
              >
                <GitBranch />
                {bridge.currentBranch ?? '主线'}
              </button>
            ) : (
              <span>
                <GitBranch />
                {bridge.currentBranch ?? '主线'}
              </span>
            )}
            <span className={saved === false ? 'save-failed' : ''}>
              {saved === false ? (
                '本机存储不可用，请导出备份'
              ) : saved === true ? (
                <>
                  <Check />
                  已存于本机
                </>
              ) : (
                '本机预览'
              )}
            </span>
            <span className="count">本章 {wordCount(chapter).toLocaleString('zh-CN')} 字</span>
            <span className="wide">
              全稿 {chapters.reduce((n, c) => n + wordCount(c), 0).toLocaleString('zh-CN')} 字
            </span>
          </footer>
        )}

        {overlay === 'add' && (
          <Dialog title="新建章节" close={close}>
            <NewChapter
              add={(name) => {
                const ch = makeChapter(chapters.length + 1, name)
                setChapters([...chapters, ch])
                setShelf('chapters')
                select(chapters.length)
                setSaved(bridge.save(ch))
              }}
            />
          </Dialog>
        )}

        <div role="status" className="toast">
          {notice}
        </div>
      </div>
      {setup && <AuthorSetup {...setup} />}
    </Entries.Provider>
  )
}

type WorkspaceProps = {
  epoch: number
  conflict: boolean
  bridge: HostBridge
  chapter: Chapter
  allChapters: Chapter[]
  index: number
  prefs: Preferences
  zen: boolean
  overlay?: Overlay
  tray?: TrayState
  pendingJump?: SessionJump
  returnOrigin?: ReturnOrigin
  onNavigateBack(): void
  clearJump(): void
  jumpChapterParagraph(target: JumpRequest, origin?: NavigationOriginPayload): void
  setTray(next?: TrayState): void
  openTray(index: number, tab?: TrayTab, variantId?: string): void
  openDefinition(index: number, origin?: NavigationOriginPayload): void
  openOutline?(): void
  openLedger?(): void
  openDataWorkbench?(): void
  openBookshelf?(): void
  openSetup?(): void
  onLedgerChanged?(): void
  taskRev?: number
  onTasksChanged?(): void
  onRenameApplied?(): void
  currentBranch?: string
  branchRev?: number
  configure(prefs: Preferences): void
  overlayTo(menu?: Overlay): void
  setZen(on: boolean): void
  toggle(): void
  closeShelf(): void
  notify(message: string): void
  update(chapter: Chapter, manual?:boolean): void
}

function Workspace(props: WorkspaceProps) {
  const {
    chapter,
    index,
    zen,
    setZen,
    prefs,
    configure,
    update,
    overlay,
    overlayTo,
    tray,
    setTray,
    openTray: showTray,
    bridge,
    notify,
  } = props

  const [mode, setMode] = useState<Mode>('write')
  const [step, setStep] = useState(0)
  const [pin, setPin] = useState(false)
  const [confirmReload, setConfirmReload] = useState(false)
  const [task] = useState('')
  const [find, setFind] = useState<FindCommand>()
  const [focusBeat, setFocusBeat] = useState(false)
  const [narrow, setNarrow] = useState(false)
  const [activeLine, setActiveLine] = useState(0)
  const [formulaTarget, setFormulaTarget] = useState<FormulaEditorTarget | null>(null)
  const [citeTarget, setCiteTarget] = useState<CitationEditorTarget | null>(null)
  const [parallelIdx, setParallelIdx] = useState(0)
  const referencesBook = useMemo(
    () => (!props.tray ? [] : bridge.native ? (bridge.allChapters?.() ?? [chapter]) : props.allChapters),
    [bridge, chapter, props.allChapters, props.tray],
  )
  const [onlyDiff, setOnlyDiff] = useState(false)
  const [diffCursor, setDiffCursor] = useState(0)
  const scope = JSON.stringify([chapter.sourcePath,chapter.id,bridge.rawBranch ?? props.currentBranch ?? bridge.currentBranch])
  const dialogDrafts = useMemo(() => new Map<string, unknown>(), [scope])
  const [recoveryResult,setRecoveryResult] = useState<'restored'|'discarded'>()
  const [collapsedRecovery,setCollapsedRecovery] = useState(false)
  const [dismissedRecovery, setDismissedRecovery] = useState(false)
  const [ambiguousPick, setAmbiguousPick] = useState<AmbiguousPickState>()
  const [localReturnOrigin, setLocalReturnOrigin] = useState<NavigationOriginPayload>()
  const [noteDraft, setNoteDraft] = useState<NoteDraft>()
  const writingNote = !!noteDraft
  useLayoutEffect(() => setNoteDraft(undefined), [scope])
  const [revealTask, setRevealTask] = useState<{ id: string }>()
  const [taskTab, setTaskTab] = useState<'compose' | 'queue' | 'evidence'>('compose')
  const [initialTrace,setInitialTrace]=useState<TraceMode>('before')
  const [traceHint,setTraceHint]=useState<TraceHint>()
  useEffect(()=>bridge.onTraceHint?.(setTraceHint),[bridge])
  useEffect(()=>setTraceHint(undefined),[scope,chapter.paragraphs])
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [showResearch, setShowResearch] = useState(false)
  const drafts = useRef(new Map<string, TaskDraft>())
  const openTray: WorkspaceProps['openTray'] = (...args) => {
    setShowResearch(true)
    showTray(...args)
  }
  const [assistantTarget, setAssistantTarget] = useState<{
    precise?:boolean
    text: string
    line: number
    fromOffset: number
    toOffset: number
  }>()
  const draftKey = JSON.stringify([bridge.rawBranch ?? bridge.currentBranch, chapter.sourcePath, chapter.id, assistantTarget])
  useEffect(() => {
    setAssistantOpen(false)
    setAssistantTarget(undefined)
  }, [bridge.rawBranch, bridge.currentBranch, chapter.sourcePath, chapter.id])
  const researchActive = Boolean(tray && showResearch)
  const assistantActive = assistantOpen && !researchActive
  useEffect(() => {
    if (!assistantActive || zen) return
    const id = requestAnimationFrame(() => {
      const pane = canvas.current?.querySelector('.assistant-pane')
      const field = pane?.querySelector('textarea') ?? pane?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      field?.focus()
    })
    if (taskTab === 'queue' || !assistantTarget) return () => cancelAnimationFrame(id)
    const scroller = scrollerRef.current
    const observer = new ResizeObserver(() => {
      if (!scroller || !canvas.current?.querySelector('.assistant-pane')?.contains(document.activeElement)) return
      const target = scroller.querySelector('.tiptap')?.children[assistantTarget.line]
      if (!target) return
      const rect = target.getBoundingClientRect()
      const box = scroller.getBoundingClientRect()
      if (rect.top < box.top || rect.bottom > box.bottom) {
        scroller.scrollTop += rect.top - box.top - Math.max(0, (box.height - rect.height) / 2)
      }
    })
    if (scroller) {
      observer.observe(scroller)
      const paper = scroller.querySelector('.tiptap')
      if (paper) observer.observe(paper)
    }
    return () => { cancelAnimationFrame(id); observer.disconnect() }
  }, [assistantActive, draftKey, zen, taskTab])
  const [readingStart,setReadingStart] = useState<{query:string;task?:RevisionTaskRecord}>()
  const readingReturnRef = useRef<{ anchor: number; head: number; scrollTop: number } | undefined>(undefined)
  const [renameEntryIdx, setRenameEntryIdx] = useState(0)
  const [foreshadowingSeed, setForeshadowingSeed] = useState<{ text: string; line: number }>()
  const lookupIntentRef = useRef<NavIntent>('peek')
  const savedOriginRef = useRef<NavigationOriginPayload | undefined>(undefined)
  const trayOriginRef = useRef<NavigationOriginPayload | undefined>(undefined)
  const lastNavCommandRef = useRef<{ name: string; at: number }>({ name: '', at: 0 })

  const page = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const note = useRef<HTMLDivElement>(null)
  const restoredSessionKeyRef = useRef<string>('')
  const sessionReadyRef = useRef(false)
  const pendingRestoreReviewRef = useRef<{ reviewItemId?: string; reviewing?: boolean } | null>(null)

  const [localHistory, setLocalHistory] = useState({ canUndo: false, canRedo: false })
  const moreButtonRef = useRef<HTMLButtonElement>(null)
  const focusFirstMenuItemRef = useRef(false)
  const editor = useManuscript(
    chapter,
    (paragraphs, dismissed = chapter.dismissed, manual) =>
      update({ ...chapter, paragraphs, dismissed, refLinks: extractReferenceLinks(paragraphs) },manual),
    props.epoch,
    setActiveLine,
    zen ? 'immerse' : prefs.markMode,
  )
  useWritingLine(editor, scrollerRef)

  useLayoutEffect(() => {
    if (!editor || !writingNote) return
    const mapDraft = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.docChanged) setNoteDraft(prev => prev && mapNoteDraft(prev, transaction))
    }
    editor.on('transaction', mapDraft)
    return () => { editor.off('transaction', mapDraft) }
  }, [editor, writingNote])

  const native = bridge.native
  useEffect(() => {
    if (!editor || editor.isDestroyed || native) {
      setLocalHistory({ canUndo: false, canRedo: false })
      return
    }
    const syncHistory = () => {
      if (editor.isDestroyed) return
      const nextUndo = editor.can().undo()
      const nextRedo = editor.can().redo()
      setLocalHistory((prev) =>
        prev.canUndo === nextUndo && prev.canRedo === nextRedo
          ? prev
          : { canUndo: nextUndo, canRedo: nextRedo },
      )
    }
    syncHistory()
    editor.on('transaction', syncHistory)
    return () => {
      editor.off('transaction', syncHistory)
    }
  }, [editor, native, chapter.id, props.epoch])

  const canUndo = Boolean(!props.conflict && editor && (native ? bridge.canUndo : localHistory.canUndo))
  const canRedo = Boolean(!props.conflict && editor && (native ? bridge.canRedo : localHistory.canRedo))
  const source = mode === 'source'
  const parallel = mode === 'parallel'

  const diagnostics: Diagnostic[] = useMemo(
    () => (bridge.diagnostics ? bridge.diagnostics(chapter) : []),
    [bridge, chapter, props.branchRev, props.currentBranch],
  )
  const timelineChapters = useMemo<TimelineChapterInput[]>(() => {
    if (bridge.chapterTimes?.length) {
      return bridge.chapterTimes.map((ct) => ({
        id: ct.chapterId,
        title: ct.chapterTitle,
        sourcePath: ct.sourcePath,
        storyTime: ct.explicitStoryTime ? ct.storyTime : undefined,
        storyTimeLabel: ct.storyTimeLabel,
      }))
    }
    return props.allChapters
  }, [bridge.chapterTimes, props.allChapters])
  const currentChapterTime = useMemo(
    () => resolveChapterPoint(resolveChapterTimeline(timelineChapters), chapter),
    [timelineChapters, chapter],
  )
  const authorNotes: AuthorNote[] = useMemo(
    () => extractAuthorNotes(chapter.paragraphs),
    [chapter.paragraphs],
  )
  const baseline = bridge.baseline?.(chapter)
  const parallelSources = useMemo(
    () => (bridge.parallelSources ? bridge.parallelSources(chapter) : []),
    [bridge, chapter],
  )

  const [liveState, setLiveState] = useState<{
    baseline: ReviewBaseline
    session: LiveReviewSession
  }>()

  const activeLiveSession = useMemo<LiveReviewSession | undefined>(() => {
    if (!baseline) return undefined
    if (liveState && liveState.baseline === baseline) {
      if (
        liveState.session.lines.length === chapter.paragraphs.length &&
        liveState.session.lines.every((p, i) => p === chapter.paragraphs[i])
      ) {
        return liveState.session
      }
      return reconcileLiveReview(liveState.session, chapter.paragraphs).session
    }
    return createLiveReviewSession(
      chapter.id,
      baseline.label,
      baseline.paragraphs,
      chapter.paragraphs,
      baseline.proposals,
    )
  }, [baseline, chapter.id, chapter.paragraphs, liveState])

  useEffect(() => {
    if (!baseline) {
      if (liveState) setLiveState(undefined)
      return
    }
    if (!liveState || liveState.baseline !== baseline) {
      setLiveState({
        baseline,
        session: createLiveReviewSession(
          chapter.id,
          baseline.label,
          baseline.paragraphs,
          chapter.paragraphs,
          baseline.proposals,
        ),
      })
      return
    }
    if (
      liveState.session.lines.length !== chapter.paragraphs.length ||
      liveState.session.lines.some((p, i) => p !== chapter.paragraphs[i])
    ) {
      const { session, newlyTakenOver } = reconcileLiveReview(
        liveState.session,
        chapter.paragraphs,
      )
      setLiveState({ baseline, session })
      if (newlyTakenOver > 0) {
        notify(`已人工接管 ${newlyTakenOver} 处修改，审稿操作不会覆盖你的改动`)
      }
    }
  }, [baseline, chapter.id, chapter.paragraphs, liveState])

  const takenOverCount = useMemo(
    () => (activeLiveSession ? activeLiveSession.hunks.filter((h) => h.status === 'manual').length : 0),
    [activeLiveSession],
  )

  // Build unified review items from either active external baseline diff OR local diagnostics + sample suggestions
  const reviewList: ActiveReview[] = useMemo(() => {
    if (!editor || editor.isDestroyed) return []
    const doc = editor.state.doc

    if (activeLiveSession) {
      return pendingLiveHunks(activeLiveSession).map((it) => ({
        id: it.id,
        line: it.line,
        start: it.start,
        pos: posForLineOffset(doc, it.line, it.start),
        end: posForLineOffset(doc, it.line, it.end),
        from: it.baseText,
        to: it.targetText,
        why: it.why,
        tokens: it.tokens,
        baselineMode: true,
      }))
    }

    const items: ActiveReview[] = []
    // 1. Actionable diagnostics with concrete 1-click replacement (e.g. live simulation numeric drift)
    for (const d of diagnostics) {
      if (!d.replacement || chapter.dismissed.includes(d.id)) continue
      items.push({
        id: d.id,
        line: d.line,
        start: d.start,
        pos: posForLineOffset(doc, d.line, d.start),
        end: posForLineOffset(doc, d.line, d.end),
        from: d.excerpt,
        to: d.replacement,
        why: d.message,
        tokens: diffWordTokens(d.excerpt, d.replacement),
        baselineMode: false,
      })
    }
    // 2. Sample suggestions in preview / example chapters
    for (const s of bridge.sampleSuggestions?.() ?? []) {
      if (chapter.dismissed.includes(s.from)) continue
      const hit = locate(chapter, s)
      if (!hit) continue
      if (items.some((existing) => existing.line === hit.line && existing.from === s.from)) continue
      items.push({
        id: s.from,
        line: hit.line,
        start: hit.start,
        pos: posForLineOffset(doc, hit.line, hit.start),
        end: posForLineOffset(doc, hit.line, hit.start + s.from.length),
        from: s.from,
        to: s.to,
        why: s.why,
        tokens: diffWordTokens(s.from, s.to),
        baselineMode: false,
      })
    }
  return items
  }, [editor, activeLiveSession, chapter, diagnostics, bridge])

  const hasMarginComments =
    !zen &&
    !parallel &&
    !source &&
    !props.conflict &&
    (writingNote || (authorNotes.length > 0 && prefs.markMode !== 'immerse'))

  const reviewing = mode === 'review' && reviewList.length > 0
  const cursor = Math.max(0, Math.min(step, reviewList.length - 1))
  const currentReview = reviewing ? reviewList[cursor] : undefined

  const visibleDiagnostics = useMemo(
    // Wide margins already list author notes. Keep narrow quick access in the gutter.
    () => diagnostics.filter((d) => (d.kind !== 'note' || narrow) && !chapter.dismissed.includes(d.id)),
    [diagnostics, chapter.dismissed, narrow],
  )

  const gutterIssues: GutterIssue[] = useMemo(() => {
    const issues: GutterIssue[] = visibleDiagnostics.map((d) => ({
      line: d.line,
      severity: d.severity,
    }))
    for (const r of reviewList) {
      issues.push({ line: r.line, severity: 'warning' })
    }
    return issues
  }, [visibleDiagnostics, reviewList])

  // Choose calm single-focus margin diagnostic in write mode; research mode uses ResearchRail; immerse stays clean in gutter only
  const focusedDiagnostic: Diagnostic | undefined = useMemo(() => {
    if (reviewing || prefs.markMode === 'immerse' || !prefs.notes || zen || visibleDiagnostics.length === 0) {
      return undefined
    }
    return visibleDiagnostics.find((d) => d.line === activeLine) ?? visibleDiagnostics[0]
  }, [reviewing, prefs.markMode, prefs.notes, zen, visibleDiagnostics, activeLine])

  const showResearchRail =
    prefs.markMode === 'research' && !reviewing && !zen && !parallel && !source && visibleDiagnostics.length > 0

  const marginAnchor: RangeAnchor | undefined = useMemo(() => {
    if (currentReview) return { pos: currentReview.pos, end: currentReview.end }
    if (focusedDiagnostic && editor && !editor.isDestroyed) {
      const doc = editor.state.doc
      return {
        pos: posForLineOffset(doc, focusedDiagnostic.line, focusedDiagnostic.start),
        end: posForLineOffset(doc, focusedDiagnostic.line, focusedDiagnostic.end),
      }
    }
    return undefined
  }, [currentReview, focusedDiagnostic, editor])

  const pendingRanges: RangeAnchor[] = useMemo(
    () => reviewList.map((r) => ({ pos: r.pos, end: r.end })),
    [reviewList],
  )

  const { top, bottom } = useMargin(
    editor,
    page,
    marginAnchor,
    reviewing,
    parallel || source,
    props.epoch,
    zen ? 'immerse' : prefs.markMode,
    gutterIssues,
  )

  const close = () => overlayTo(undefined)
  const isScholar = bridge.preset === 'scholarly'
  const number = native
    ? chapter.order
      ? chapterNo(chapter.order)
      : ''
    : isScholar
      ? ''
      : chapterNo(index + 1)
  const heading = (number + ' ' + chapter.title).trim()
  const floating = overlay === 'more' || overlay === 'appearance' || overlay === 'sourcePick'
  const canOpenFind = mode === 'write' && !props.conflict && !formulaTarget && !citeTarget
  const canFind = canOpenFind && !overlay
  useEffect(() => { if (!canFind) setFind(undefined) }, [canFind])
  function openFind(replace: boolean) {
    if (!canOpenFind || (overlay && overlay !== 'more') || !editor || editor.view.composing) return
    if (overlay === 'more') close()
    const selected = getEditorSelectionPosition(editor).selectedText
    setFind({ replace, selection: !find && selected.length <= 512 && !selected.includes('\n') ? selected : undefined })
  }
  function closeFind() {
    setFind(undefined)
    editor?.view.focus()
  }
  function openHeader(beat = false) {
    if (reviewing || props.conflict || editor?.view.composing) return
    if (mode !== 'write') go('write')
    setFocusBeat(beat)
    overlayTo('meta')
    scrollerRef.current?.scrollTo(0, 0)
  }
  const bottomReview = narrow && reviewing && !assistantOpen && !tray
  const expanded = !bottomReview && (reviewing || !narrow || pin)

  const activeParallelSource =
    parallelSources[Math.min(parallelIdx, Math.max(0, parallelSources.length - 1))]
  const parallelDiffLines = useMemo(() => {
    if (!activeParallelSource) return []
    const left = activeParallelSource.leftParagraphs ?? chapter.paragraphs
    return buildParallelRows(left, activeParallelSource.paragraphs, bridge.entries)
      .filter((r) => r.changed)
      .map((r) => r.index)
  }, [activeParallelSource, chapter.paragraphs, bridge.entries])

  useEffect(() => {
    if (!props.pendingJump || props.pendingJump.chapterId !== chapter.id || !editor) return
    if (props.pendingJump.fromOffset !== undefined) {
      restoreEditorSelection(
        editor,
        props.pendingJump.line,
        props.pendingJump.fromOffset,
        props.pendingJump.toOffset ?? props.pendingJump.fromOffset,
        true,
        true,
      )
    } else {
      scrollToParagraph(editor, props.pendingJump.line)
    }
    const {reviseQuote,line,fromOffset,toOffset}=props.pendingJump
    if (reviseQuote && fromOffset!==undefined && toOffset!==undefined) {
      presentRevision(line,fromOffset,toOffset,reviseQuote)
    }
    props.clearJump()
  }, [props.pendingJump, chapter.id, editor])

  // Restore saved workspace session (caret, scrollTop, active review item, open ReferenceTray)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const sessionKey = `${bridge.preset ?? 'host'}::${bridge.currentBranch ?? 'main'}::${chapter.id}`
    if (restoredSessionKeyRef.current === sessionKey) return
    restoredSessionKeyRef.current = sessionKey
    sessionReadyRef.current = false
    if (props.pendingJump) {
      sessionReadyRef.current = true
      return
    }
    const saved = bridge.loadSession?.(chapter.id, bridge.currentBranch)
    if (!saved) {
      sessionReadyRef.current = true
      return
    }

    const target = resolveRestoredCaret(chapter.paragraphs, saved)
    restoreEditorCaret(editor, target.line, target.offset, false)
    setActiveLine(target.line)

    requestAnimationFrame(() => {
      if (editor.isDestroyed) return
      if (target.relocated) {
        const pos = posForLineOffset(editor.state.doc, target.line, 0)
        const dom = editor.view.nodeDOM(pos - 1)
        if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'center' })
      } else if (scrollerRef.current && saved.scrollTop > 0) {
        scrollerRef.current.scrollTop = saved.scrollTop
      }
      sessionReadyRef.current = true
    })

    if (saved.tray) {
      const entryIdx = bridge.entries.findIndex((e) => (e.id ?? e.name) === saved.tray!.entryKey)
      if (entryIdx >= 0) {
        setTray({ index: entryIdx, tab: saved.tray.tab, variantId: saved.tray.variantId })
      }
    }

    if (saved.reviewing || saved.reviewItemId) {
      pendingRestoreReviewRef.current = {
        reviewItemId: saved.reviewItemId,
        reviewing: saved.reviewing,
      }
    }
  }, [editor, bridge, chapter.id, props.pendingJump])

  // Apply deferred review-item restoration once reviewList is computed
  useEffect(() => {
    const wanted = pendingRestoreReviewRef.current
    if (!wanted) return
    if (reviewList.length === 0) return
    pendingRestoreReviewRef.current = null
    const idx = wanted.reviewItemId ? reviewList.findIndex((r) => r.id === wanted.reviewItemId) : 0
    if (idx >= 0) setStep(idx)
    if (wanted.reviewing) setMode('review')
  }, [reviewList])

  // Persist workspace session on caret move, scroll, review navigation, or tray change
  const persistSessionRef = useRef<() => void>(() => {})
  persistSessionRef.current = () => {
    if (!editor || editor.isDestroyed || !bridge.saveSession || !sessionReadyRef.current) return
    if (editor.view.composing) return
    const sel = getEditorSelectionPosition(editor)
    const currentEntry = tray ? bridge.entries[tray.index] : undefined
    const snapshot: ChapterWorkspaceSnapshot = {
      line: sel.line,
      offset: sel.fromOffset,
      paragraphFingerprint: paragraphFingerprint(chapter.paragraphs[sel.line] ?? ''),
      scrollTop: Math.max(0, Math.round(scrollerRef.current?.scrollTop ?? 0)),
      reviewItemId: currentReview?.id,
      reviewing,
      tray:
        tray && currentEntry
          ? {
              entryKey: currentEntry.id ?? currentEntry.name,
              tab: tray.tab,
              variantId: tray.variantId,
            }
          : undefined,
      updatedAt: Date.now(),
    }
    bridge.saveSession(chapter.id, snapshot, bridge.currentBranch)
  }

  useEffect(() => {
    if (!editor || editor.isDestroyed || !bridge.saveSession) return
    const scroller = scrollerRef.current
    let scrollTimer = 0
    const onSelect = () => persistSessionRef.current()
    const onScroll = () => {
      clearTimeout(scrollTimer)
      scrollTimer = window.setTimeout(() => persistSessionRef.current(), 220)
    }
    const onHide = () => persistSessionRef.current()
    editor.on('selectionUpdate', onSelect)
    scroller?.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pagehide', onHide)
    return () => {
      clearTimeout(scrollTimer)
      editor.off('selectionUpdate', onSelect)
      scroller?.removeEventListener('scroll', onScroll)
      window.removeEventListener('pagehide', onHide)
    }
  }, [editor, bridge, chapter.id])

  // Persist whenever tray or review state changes AFTER initial restore settles
  useEffect(() => {
    if (!sessionReadyRef.current) return
    persistSessionRef.current()
  }, [tray?.index, tray?.tab, tray?.variantId, currentReview?.id, reviewing])

  useEffect(() => {
    if (!props.conflict) return
    setConfirmReload(false)
    setMode('write')
    if (overlay && overlay !== 'conflict' && overlay !== 'export') overlayTo(undefined)
  }, [props.conflict])

  useLayoutEffect(() => {
    const el = scrollerRef.current!
    const paper = page.current!
    // 只使用正文外侧的留白。字号、宿主分栏或侧笺改变后重新量，不按待审数量改版心。
    const fit = () => {
      if (!el.clientWidth) return
      const style = getComputedStyle(paper)
      const rail = parseFloat(style.getPropertyValue('--rail-size')) + parseFloat(style.columnGap)
      setNarrow((el.clientWidth - paper.offsetWidth) / 2 < rail + 12)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    ro.observe(paper)
    return () => ro.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!editor) return
    editor.setEditable(!props.conflict, false)
    if (mode === 'review' && !reviewList.length) {
      setMode('write')
      setStep(0)
      if (baseline) {
        bridge.clearBaseline?.()
      }
      notify(
        takenOverCount > 0
          ? `本章审阅项已处理完毕（已保留 ${takenOverCount} 处人工接管修改）`
          : '本章审阅项已处理完毕',
      )
    }
  }, [mode, reviewing, reviewList.length, editor, props.conflict, takenOverCount])

  useEffect(() => {
    if (bottomReview && currentReview && editor) {
      const id = requestAnimationFrame(() => scrollToParagraph(editor, currentReview.line))
      return () => cancelAnimationFrame(id)
    }
    if ((reviewing || pin) && note.current && !parallel) {
      const id = requestAnimationFrame(() => note.current?.scrollIntoView({ block: 'nearest' }))
      return () => cancelAnimationFrame(id)
    }
  }, [reviewing, pin, top, bottom, parallel, narrow, marginAnchor?.pos, bottomReview, currentReview?.id])

  useEffect(() => {
    if (!floating && !pin) return
    function onPointerDown(e: PointerEvent) {
      if (!(e.target instanceof Element)) return
      if (!e.target.closest('.dropdown,.tool-toggle') && floating) close()
      if (!e.target.closest('.margin-note,.note-pin')) setPin(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [floating, pin])

  // Listen for visual click-to-edit events on rendered formulas and citations
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const dom = editor.view.dom
    const onEditToken = (ev: Event) => {
      const detail = (ev as CustomEvent<TokenEditRequest>).detail
      if (!detail || mode !== 'write' || props.conflict) return
      if (detail.kind === 'math') {
        setCiteTarget(null)
        setFormulaTarget({
          from: detail.from,
          to: detail.to,
          tex: stripMathDelimiters(detail.raw),
          display: Boolean(detail.display),
          doc: editor.state.doc,
          bounds: detail.bounds,
        })
      } else if (detail.kind === 'cite') {
        setFormulaTarget(null)
        setCiteTarget({
          from: detail.from,
          to: detail.to,
          raw: detail.raw,
          entryIndex: detail.entryIndex ?? -1,
          variantId: detail.variantId,
          locator: detail.locator,
          doc: editor.state.doc,
          bounds: detail.bounds,
        })
      } else if (detail.kind === 'note') {
        setFormulaTarget(null)
        setCiteTarget(null)
        const matched = noteAtPosition(editor.state.doc, authorNotes, detail.from, detail.to, detail.raw)
        if (matched) openNote(matched)
      }
    }
    dom.addEventListener('novelcraft:edit-token', onEditToken)
    return () => dom.removeEventListener('novelcraft:edit-token', onEditToken)
  }, [editor, mode, props.conflict, authorNotes, noteDraft])

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const active = formulaTarget && !formulaTarget.isNew
      ? { from: formulaTarget.from, to: formulaTarget.to }
      : citeTarget
        ? { from: citeTarget.from, to: citeTarget.to }
        : null
    markActiveEditToken(editor.view, active)
    return () => {
      if (!editor.isDestroyed) markActiveEditToken(editor.view, null)
    }
  }, [editor, formulaTarget, citeTarget])

  function tokenStillHere(target: FormulaEditorTarget | CitationEditorTarget) {
    if (!editor || editor.isDestroyed || props.conflict || editor.view.composing) return false
    if (editor.state.doc === target.doc) return true
    notify('原文已变化，请先复制手改内容，重新选定原文后再改')
    return false
  }

  function commitCitation(next: string) {
    if (!editor || !citeTarget || !tokenStillHere(citeTarget)) return
    const { from, to } = citeTarget
    editor.view.dispatch(editor.state.tr.insertText(next, from, to))
    setCiteTarget(null)
    editor.view.focus()
  }

  function openNewFormula() {
    if (!editor || editor.isDestroyed || mode !== 'write' || props.conflict) return
    close()
    setCiteTarget(null)
    const { selection, doc } = editor.state
    const first = selection.$from.index(0)
    const last = selection.$to.index(0)
    for (const [line, spans] of privateSpans(chapter.paragraphs)) {
      if (line < first || line > last) continue
      const from = line === first ? selection.$from.parentOffset : 0
      const to = line === last ? selection.$to.parentOffset : chapter.paragraphs[line].length
      if (spans.some(s => s.start < to && s.end > from)) {
        return notify('选区包含页边批注，请只选要排成公式的文字')
      }
    }
    const selectedText = selection.empty
      ? ''
      : doc.textBetween(selection.from, selection.to, ' ', (l) => (l.type.name === 'softBreak' ? ' ' : ''))
    let rect = { left: window.innerWidth / 2 - 40, right: window.innerWidth / 2 + 40, top: 180, bottom: 204 }
    const bounds = () => {
      if (!editor.isDestroyed && editor.state.doc === doc) {
        try {
          const c = editor.view.coordsAtPos(selection.from)
          rect = { left: c.left, right: Math.max(c.right, c.left + 12), top: c.top, bottom: c.bottom }
        } catch {
          // Keep the last known position if the view is being replaced.
        }
      }
      return rect
    }
    setFormulaTarget({
      from: selection.from,
      to: selection.to,
      tex: stripMathDelimiters(selectedText),
      display: false,
      isNew: true,
      doc,
      bounds,
    })
  }

  function go(next: Mode) {
    close()
    setPin(false)
    setFormulaTarget(null)
    setCiteTarget(null)
    if (next === 'parallel' && parallelSources.length > 0) {
      const textBlob = chapter.paragraphs.join('\n')
      const branchOrSnap = parallelSources.findIndex((s) => s.kind !== 'variant')
      if (branchOrSnap >= 0) {
        setParallelIdx(branchOrSnap)
      } else {
        const citedVariant = parallelSources.findIndex((s) => {
          const key = s.id.replace(/^variant:/, '')
          const entry = bridge.entries.find((e) => (e.id ?? e.name) === key)
          return entry
            ? [entry.name, entry.id, ...(entry.aliases ?? [])]
                .filter((x): x is string => Boolean(x))
                .some((token) => textBlob.includes(token))
            : false
        })
        setParallelIdx(citedVariant >= 0 ? citedVariant : 0)
      }
    }
    if (next !== 'write') setAssistantOpen(false)
    if (next === 'review') setTray(undefined)
    setMode(next)
    setStep(0)
    setDiffCursor(0)
  }

  function focusMode() {
    go('write')
    setZen(!zen)
    setAssistantOpen(false)
    setFind(undefined)
    requestAnimationFrame(() => { if (editor && !editor.isDestroyed) editor.view.focus() })
    props.closeShelf()
  }

  function commitBlocks(next: string[] | undefined, dismissed?: string[]) {
    if (!next || !editor || editor.isDestroyed || props.conflict || editor.view.composing) {
      notify('正文正在变化，请稍后重新核对')
      return false
    }
    const current: string[] = []
    editor.state.doc.forEach((p) => current.push(blockText(p)))
    if (
      current.length !== chapter.paragraphs.length ||
      current.some((text, i) => text !== chapter.paragraphs[i])
    ) {
      notify('原文位置已变化，请重新核对')
      return false
    }
    replaceParagraphs(editor, next, 'edit', dismissed)
    return true
  }
  function reviseExternal(item: ActiveReview, decision: HunkDecision) {
    if (!baseline || !activeLiveSession || !reviewList.includes(item) || props.conflict) return false
    const res = applyLiveReviewDecision(activeLiveSession, item.id, decision)
    if (res.changed && !commitBlocks(res.lines)) return false
    setLiveState({ baseline, session: res.session })
    return true
  }
  function dismissReview(item: ActiveReview) {
    setPin(false)
    if (item.baselineMode) {
      if (reviseExternal(item, { status: 'rejected' })) notify('已恢复改前内容')
      return
    }
    update({ ...chapter, dismissed: [...chapter.dismissed, item.id] })
    if (!reviewing) notify('已搁置该条提示，可在更多菜单中恢复')
  }

  function acceptReview(item: ActiveReview, customText?: string) {
    close()
    setPin(false)
    const targetText = customText ?? item.to
    if (item.baselineMode) {
      reviseExternal(
        item,
        targetText === item.to ? { status: 'accepted' } : { status: 'edited', text: targetText },
      )
      return
    }
    if (targetText === item.from) {
      dismissReview(item)
      return
    }
    if (!editor || !replaceRangeText(editor, item.pos, item.end, item.from, targetText)) {
      notify('原文位置已变化，请重新核对')
      return
    }
  }

  function acceptAllReviews() {
    if (baseline) {
      bridge.clearBaseline?.()
      go('write')
      notify('已全部采纳本轮改稿')
      return
    }
    if (!commitBlocks(applyReplacements(chapter.paragraphs, reviewList))) return
    go('write')
    notify('已全部采纳当前建议')
  }

  function restoreBaselineAll() {
    if (!baseline) return
    const hasManualOrDecided =
      Boolean(activeLiveSession) &&
      (activeLiveSession!.manualEditCount > 0 ||
        activeLiveSession!.hunks.some(
          (h) => h.status === 'manual' || h.status === 'accepted' || h.status === 'edited',
        ))
    if (hasManualOrDecided && activeLiveSession) {
      const res = rejectRemainingPendingHunks(activeLiveSession)
      if (res.revertedCount > 0 && !commitBlocks(res.lines)) return
      bridge.clearBaseline?.()
      go('write')
      notify(`已保留你的手动修改，仅还原未处理的 ${res.revertedCount} 处外部改动`)
      return
    }
    if (!commitBlocks(baseline.paragraphs, [])) return
    bridge.clearBaseline?.()
    go('write')
    notify('已还原至改前基线版本')
  }

  function moveReview(delta: number) {
    if (reviewList.length) {
      const next = (cursor + delta + reviewList.length) % reviewList.length
      setStep(next)
      scrollToParagraph(editor, reviewList[next].line)
    }
  }

  function openNote(original?: AuthorNote) {
    if (!editor || editor.isDestroyed || props.conflict || editor.view.composing) return
    close()
    if (parallel || source) go('write')
    if (noteDraft && noteDraft.text !== (noteDraft.original?.text ?? '')) {
      canvas.current?.querySelector<HTMLTextAreaElement>('.is-composer textarea')?.focus({ preventScroll: true })
      notify('请先保存或取消正在写的批注')
      return
    }
    const { doc, selection } = editor.state
    const from = original ? posForLineOffset(doc, original.line, original.start) : Math.max(1, selection.from)
    const to = original ? from + original.raw.length : Math.min(doc.content.size - 1, selection.to)
    setNoteDraft(startNoteDraft(doc, from, to, original))
  }

  function openNewNote() {
    openNote()
  }

  function closeNote() {
    setNoteDraft(undefined)
    if (editor && !editor.isDestroyed) editor.view.focus()
  }

  function saveNote() {
    const draft = noteDraft
    if (!draft || draft.stale || !draft.text.trim()) return
    if (draft.original) {
      const target = editingNote(authorNotes, draft)
      if (!target) return
      if (draft.text === target.text) return closeNote()
      const res = updateAuthorNote(chapter.paragraphs, target, draft.text)
      if (!res.changed) return notify('批注未更新，请核对原文位置与内容')
      if (!commitBlocks(res.paragraphs)) return
      notify('已更新页边批注')
    } else {
      const res = insertAuthorNote(chapter.paragraphs, draft.line, draft.offset, draft.text)
      if (!res.note) return notify('此处无法插入批注，请复制内容后在正文中重新定位')
      if (!commitBlocks(res.paragraphs)) return
      notify('已添加页边批注（导出净稿时自动剥离）')
    }
    closeNote()
  }

  function openRegisterForeshadowing() {
    if (!editor || editor.isDestroyed || editor.view.composing || props.conflict) return
    close()
    const sel = getEditorSelectionPosition(editor)
    const paraText = chapter.paragraphs[sel.line] ?? ''
    const excerpt = sel.selectedText.trim() || paraText.trim()
    if (!excerpt) {
      notify('请先选中要登记为伏笔的句子，或将光标移至有内容的段落')
      return
    }
    setForeshadowingSeed({ text: excerpt, line: sel.line })
    overlayTo('foreshadowing')
  }

  function revealAgent() {
    close()
    if (!bridge.revealAgent?.()) {
      notify(native ? '请用 IDE 右上角的 Agent 按钮打开 Gemini' : '请在 Antigravity IDE 中继续 Gemini 对话')
      return
    }
    setAssistantOpen(false)
  }

  const pendingTasks = bridge.tasks?.filter(task =>
    task.status === 'pending_review' && isTaskMatchingScope(task, {
      sourcePath: chapter.sourcePath,
      chapterId: chapter.id,
      branch: bridge.rawBranch ?? bridge.currentBranch,
    }),
  ).length ?? 0

  function openChapterTasks(taskId?: string) {
    if (zen) setZen(false)
    setRevealTask(typeof taskId === 'string' ? { id: taskId } : undefined)
    close()
    setShowResearch(false)
    setTaskTab('queue')
    setAssistantOpen(true)
  }

  function openAssistant() {
    openSelection('compose')
  }
  function presentRevision(line:number,fromOffset:number,toOffset:number,text:string) {
    if (!editor || editor.isDestroyed || editor.view.composing || props.conflict ||
        chapter.paragraphs[line]?.slice(fromOffset,toOffset)!==text) {
      notify('原句已有变化，请在正文中重新选取。')
      return
    }
    setZen(false)
    close()
    setShowResearch(false)
    bridge.loadBook?.()
    setAssistantTarget({line,fromOffset,toOffset,text,precise:true})
    setTaskTab('compose')
    setAssistantOpen(true)
  }
  function visitEvidence(p:EvidenceText,revise=false) {
    if (p.entryIndex!==undefined) {
      const i=bridge.entries.findIndex(e=>e.sourcePath===p.source)
      if (i<0) return notify('资料位置有变，请重新查找。')
      openTray(i)
      return
    }
    const same=p.source===chapter.sourcePath
    const ch=same?chapter:(bridge.allChapters?.()??props.allChapters).find(c=>c.sourcePath===p.source)
    if (same && chapter.paragraphs[p.line]?.slice(p.start,p.end)!==p.text) return notify('原句有变，请重新查找。')
    handleJumpReference({sourcePath:p.source,id:ch?.id??p.source,line:p.line,fromOffset:p.start,toOffset:p.end,
      reviseQuote:revise?p.text:undefined})
    if (same && revise) presentRevision(p.line,p.start,p.end,p.text)
  }
  function traceFromHint(hint:TraceHint) {
    const {source,line,start,end,mode}=hint.request
    if (!editor || editor.view.composing || chapter.sourcePath!==source || props.conflict) return
    const text=chapter.paragraphs[line]?.slice(start,end)
    if (!text?.trim()) return
    setTraceHint(undefined)
    close()
    setShowResearch(false)
    bridge.loadBook?.()
    setAssistantTarget({text,line,fromOffset:start,toOffset:end})
    setInitialTrace(mode)
    setTaskTab('evidence')
    setAssistantOpen(true)
  }
  function openSelection(tab:'compose'|'evidence') {
    if (!editor || editor.isDestroyed || editor.view.composing || props.conflict || source || parallel) return
    if (zen) setZen(false)
    close()
    const sel = getEditorSelectionPosition(editor)
    const { doc, selection } = editor.state
    if (selection.$from.index(0) !== selection.$to.index(0)) {
      notify('请先选中同一段内的文字')
      return
    }
    setFind(undefined)
    setShowResearch(false)
    const sourceText = selection.empty
      ? blockText(selection.$from.parent)
      : doc.textBetween(selection.from, selection.to, '\n\n', (leaf) =>
          leaf.type.name === 'softBreak' ? '\n' : '',
        )
    if (!sourceText.trim()) {
      notify('请先选中文字，或把光标放到要处理的段落')
      return
    }
    bridge.loadBook?.()
    setInitialTrace('before')
    setTaskTab(tab)
    setAssistantTarget({
      text: sourceText,
      line: sel.line,
      fromOffset: selection.empty ? 0 : sel.fromOffset,
      toOffset: selection.empty ? sourceText.length : sel.toOffset,
    })
    setAssistantOpen(true)
    if (tab==='compose') requestAnimationFrame(() => canvas.current?.querySelector<HTMLTextAreaElement>('.assistant-pane textarea')?.focus())
  }

  function editHistory(action: 'undo' | 'redo') {
    if (!editor || editor.isDestroyed || editor.view.composing || props.conflict) return
    if (bridge.history) bridge.history(action)
    else if (!editor.commands[action]()) notify(action === 'undo' ? '暂无可撤销的改动' : '暂无可重做的改动')
    close()
  }

  function captureOrigin(): NavigationOriginPayload | undefined {
    if (!editor || editor.isDestroyed) return undefined
    const sel = getEditorSelectionPosition(editor)
    return {
      line: sel.line,
      fromOffset: sel.fromOffset,
      toOffset: sel.toOffset,
      scrollTop: Math.max(0, Math.round(scrollerRef.current?.scrollTop ?? 0)),
    }
  }

  function restoreOrigin(origin?: NavigationOriginPayload) {
    if (!editor || editor.isDestroyed) return
    if (!origin) {
      editor.view.focus()
      return
    }
    restoreEditorSelection(editor, origin.line, origin.fromOffset, origin.toOffset, true, false)
    requestAnimationFrame(() => {
      if (origin.scrollTop !== undefined && scrollerRef.current) {
        scrollerRef.current.scrollTop = origin.scrollTop
      }
    })
  }

  function executeEntityIntent(
    entryIndex: number,
    intent: NavIntent,
    variantId?: string,
    origin?: NavigationOriginPayload,
  ) {
    const entry = bridge.entries[entryIndex]
    if (!entry) return
    if (intent === 'definition') {
      props.openDefinition(entryIndex, origin ?? captureOrigin())
      return
    }
    trayOriginRef.current = origin ?? captureOrigin()
    const tab: TrayTab =
      intent === 'references' ? 'references' : entry.dataBindings?.length ? 'data' : 'versions'
    openTray(entryIndex, tab, variantId)
  }

  function resolveAndNavigate(intent: NavIntent) {
    if (!editor || editor.isDestroyed || editor.view.composing || props.conflict) return
    const now = Date.now()
    if (lastNavCommandRef.current.name === intent && now - lastNavCommandRef.current.at < 120) return
    lastNavCommandRef.current = { name: intent, at: now }

    const origin = captureOrigin()
    const sel = getEditorSelectionPosition(editor)
    const match = resolveCaretEntity(chapter.paragraphs, chapter.refLinks, bridge.entries, sel)
    if (match) {
      if (match.candidateIndices && match.candidateIndices.length > 1) {
        savedOriginRef.current = origin
        setAmbiguousPick({
          candidates: match.candidateIndices,
          matchedText: match.hit?.raw ?? (sel.selectedText || bridge.entries[match.entryIndex]?.name || ''),
          intent,
          variantId: match.variantId,
        })
        overlayTo('ambiguous')
        return
      }
      executeEntityIntent(match.entryIndex, intent, match.variantId, origin)
      return
    }
    if (bridge.entries.length > 0) {
      savedOriginRef.current = origin
      lookupIntentRef.current = intent
      overlayTo('lookup')
    } else {
      notify('当前位置未命中词条，工作区暂无设定词条')
    }
  }

  function handleNavigateBack() {
    const now = Date.now()
    if (lastNavCommandRef.current.name === 'back' && now - lastNavCommandRef.current.at < 120) return
    lastNavCommandRef.current = { name: 'back', at: now }
    if (localReturnOrigin) {
      const origin = localReturnOrigin
      setLocalReturnOrigin(undefined)
      restoreOrigin(origin)
      notify('已返回原选区')
      return
    }
    if (props.returnOrigin) {
      props.onNavigateBack()
      return
    }
    notify('暂无可返回的原选区')
  }

  function closeTrayAndRestore() {
    const origin = trayOriginRef.current
    trayOriginRef.current = undefined
    setTray(undefined)
    restoreOrigin(origin)
  }

  function handleJumpReference(target: JumpRequest) {
    const origin = trayOriginRef.current ?? captureOrigin()
    const sameChapter =
      (target.sourcePath && chapter.sourcePath && target.sourcePath === chapter.sourcePath) ||
      (!target.sourcePath && target.id === chapter.id)
    if (mode !== 'write') go('write')
    if (sameChapter) {
      if (origin) setLocalReturnOrigin(origin)
      restoreEditorSelection(
        editor,
        target.line,
        target.fromOffset ?? 0,
        target.toOffset ?? target.fromOffset ?? 0,
        true,
        true,
      )
      return
    }
    props.jumpChapterParagraph(target, origin)
  }

  function openRenameDialog() {
    if (!bridge.planRename || !bridge.executeRename || props.conflict) return
    close()
    let idx = -1
    if (editor && !editor.isDestroyed) {
      const sel = getEditorSelectionPosition(editor)
      const match = resolveCaretEntity(chapter.paragraphs, chapter.refLinks, bridge.entries, sel)
      if (match && match.entryIndex >= 0) idx = match.entryIndex
    }
    setRenameEntryIdx(idx)
    overlayTo('rename')
  }

  function openReading(task?:RevisionTaskRecord) {
    if (!editor || editor.view.composing || props.conflict || !bridge.reading) return
    const domSel = typeof window !== 'undefined' ? window.getSelection() : null
    if (domSel && domSel.anchorNode && domSel.focusNode && editor.view.dom.contains(domSel.anchorNode)) {
      try {
        const domAnchor = editor.view.posAtDOM(domSel.anchorNode, domSel.anchorOffset)
        const domHead = editor.view.posAtDOM(domSel.focusNode, domSel.focusOffset)
        readingReturnRef.current = {
          anchor: domAnchor,
          head: domHead,
          scrollTop: scrollerRef.current?.scrollTop ?? 0,
        }
      } catch {
        readingReturnRef.current = {
          anchor: editor.state.selection.anchor,
          head: editor.state.selection.head,
          scrollTop: scrollerRef.current?.scrollTop ?? 0,
        }
      }
    } else {
      readingReturnRef.current = {
        anchor: editor.state.selection.anchor,
        head: editor.state.selection.head,
        scrollTop: scrollerRef.current?.scrollTop ?? 0,
      }
    }
    const query = task ? '' : getEditorSelectionPosition(editor).selectedText.trim().slice(0,200)
    setReadingStart({query,task})
    overlayTo('reading')
  }

  useEffect(() => bridge.onChapterCommand?.((command, taskId) => {
    if (command === 'navigateBack') {
      handleNavigateBack()
      return
    }
    if (props.conflict || overlay || formulaTarget || citeTarget || editor?.view.composing) return
    switch (command) {
      case 'find': case 'replace': openFind(command === 'replace'); break
      case 'source': bridge.openSource?.(); break
      case 'snapshot': bridge.takeSnapshot?.(); break
      case 'export': overlayTo('export'); break
      case 'gotoDefinition': resolveAndNavigate('definition'); break
      case 'peekDefinition': resolveAndNavigate('peek'); break
      case 'findReferences': resolveAndNavigate('references'); break
      case 'renameEntity': openRenameDialog(); break
      case 'addNote': openNewNote(); break
      case 'readBook': openReading(); break
      case 'traceEvidence': openSelection('evidence'); break
      case 'handoffAssistant': openAssistant(); break
      case 'chapterTasks': openChapterTasks(taskId); break
      case 'parallel':
        if (parallel) go('write')
        else if (parallelSources.length) { setZen(false); go('parallel') }
        else notify('本章暂无可对照的版本，请先保存快照')
        break
    }
  }))

  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (e.isComposing || e.keyCode === 229 || editor?.view.composing) return
      if (overlay && !floating) return
      const target = e.target instanceof Element ? e.target : null
      const inFind = target?.closest('.chapter-find')
      if (canFind && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey &&
          ['f', 'h'].includes(e.key.toLowerCase()) &&
          (inFind || !target?.closest('input,textarea,select,[contenteditable]:not(.ProseMirror)'))) {
        e.preventDefault()
        openFind(e.key.toLowerCase() === 'h')
        return
      }
      if (find && e.key === 'Escape' && canFind) {
        e.preventDefault()
        closeFind()
        return
      }
      if (inFind || (e.key !== 'Escape' && target?.closest('input,textarea,select,[contenteditable]:not(.ProseMirror)'))) return
      if (e.key === 'Escape') {
        if (formulaTarget || citeTarget) {
          setFormulaTarget(null)
          setCiteTarget(null)
          editor?.view.focus()
        } else if (writingNote) {
          closeNote()
        } else if (overlay) {
          close()
        } else if (zen) {
          focusMode()
        } else if (parallel || source) {
          go('write')
        } else if (assistantActive) {
          setAssistantOpen(false)
          editor?.view.focus()
        } else if (tray) {
          closeTrayAndRestore()
        } else if (pin) setPin(false)
        else if (mode !== 'write') go('write')
        else props.closeShelf()
        return
      }
      if (overlay) return
      if (formulaTarget || citeTarget) return
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 'm' && !props.conflict && !parallel && !source) {
        e.preventDefault()
        openNewNote()
        return
      }
      if (!native && (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k' && (mode === 'write' || mode === 'review')) {
        e.preventDefault()
        openAssistant()
        return
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'm' && mode === 'write' && !props.conflict) {
        e.preventDefault()
        openNewFormula()
        return
      }
      if (e.key === 'F2' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && mode === 'write' && !props.conflict && bridge.planRename && bridge.executeRename) {
        e.preventDefault()
        openRenameDialog()
        return
      }
      if (e.key === 'F12' && editor && mode === 'write' && !props.conflict) {
        e.preventDefault()
        if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
          resolveAndNavigate('references')
        } else if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
          resolveAndNavigate('peek')
        } else if (!e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
          resolveAndNavigate('definition')
        }
        return
      }
      if (e.altKey && e.key === 'Enter' && reviewList.length > 0 && !parallel && !zen) {
        e.preventDefault()
        setMode('review')
        return
      }
      if (reviewing && currentReview && !props.conflict && e.altKey && !e.ctrlKey && !e.metaKey) {
        const hotkey = e.key.toLowerCase()
        if (hotkey === 'j') moveReview(1)
        else if (hotkey === 'k') moveReview(-1)
        else if (hotkey === 'a') acceptReview(currentReview)
        else if (hotkey === 'r') dismissReview(currentReview)
        else if (hotkey === 'e') overlayTo('edit')
        else return
        e.preventDefault()
        return
      }
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        target?.closest('.ProseMirror') ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      )
        return
      if (!reviewing || !currentReview || props.conflict) return
      const hotkey = e.key.toLowerCase()
      if (hotkey === 'j') moveReview(1)
      else if (hotkey === 'k') moveReview(-1)
      else if (hotkey === 'a') acceptReview(currentReview)
      else if (hotkey === 'r') dismissReview(currentReview)
      else if (hotkey === 'e') overlayTo('edit')
      else return
      e.preventDefault()
    }
    function manuscriptHistory(e: KeyboardEvent) {
      const action = historyShortcut(e)
      if (!action || !editor || editor.isDestroyed || !(e.target instanceof Node) ||
          !editor.view.dom.contains(e.target)) return
      // Claim the key before the webview forwards it. The bridge waits for pending
      // text updates before invoking exactly one undo or redo on the host.
      e.stopPropagation()
      e.preventDefault()
      if (e.isComposing || e.keyCode === 229 || editor.view.composing || props.conflict ||
          e.repeat || (overlay && !floating)) return
      editHistory(action)
    }
    if (native) window.addEventListener('keydown', manuscriptHistory, true)
    window.addEventListener('keydown', keydown)
    return () => {
      window.removeEventListener('keydown', manuscriptHistory, true)
      window.removeEventListener('keydown', keydown)
    }
  })

  useEffect(() => {
    if (overlay === 'confirmAcceptAll' && reviewList.length === 0) {
      overlayTo(undefined)
    }
  }, [overlay, reviewList.length, overlayTo])

  useEffect(() => {
    if (overlay !== 'more' || !focusFirstMenuItemRef.current) return
    focusFirstMenuItemRef.current = false
    requestAnimationFrame(() => {
      canvas.current?.querySelector<HTMLButtonElement>('.chapter-commands button:not(:disabled)')?.focus()
    })
  }, [overlay])

  const commandGroups = useMemo(
    () =>
      buildChapterCommandGroups({
        mode,
        native,
        reviewing,
        conflict: props.conflict,
        pendingTasks,
        dismissedCount: chapter.dismissed.length,
        hasReturnOrigin: Boolean(localReturnOrigin || props.returnOrigin),
        canReadBook: canOpenFind && Boolean(bridge.reading),
        canRename: Boolean(bridge.planRename && bridge.executeRename),
        canUndoRename: Boolean(bridge.canUndoRename && bridge.undoRename),
        canRegisterForeshadowing: Boolean(bridge.registerForeshadowing),
        hasParallelSources: parallelSources.length > 0,
        canTakeSnapshot: Boolean(bridge.takeSnapshot),
        canOpenOutline: Boolean(props.openOutline),
        canOpenLedger: Boolean(props.openLedger),
        canOpenDataWorkbench: Boolean(props.openDataWorkbench),
        canOpenBookshelf: Boolean(props.openBookshelf),
        canSetup: Boolean(props.openSetup),
        canTickets: Boolean(bridge.openTickets),
        canCreateCard: Boolean(bridge.createCard),
        canRestoreViews: Boolean(bridge.restoreViews && bridge.author?.layout === 'focus'),
      }),
    [
      mode,
      native,
      reviewing,
      props.conflict,
      pendingTasks,
      chapter.dismissed.length,
      localReturnOrigin,
      props.returnOrigin,
      canOpenFind,
      bridge.reading,
      bridge.planRename,
      bridge.executeRename,
      bridge.canUndoRename,
      bridge.undoRename,
      bridge.registerForeshadowing,
      parallelSources.length,
      bridge.takeSnapshot,
      props.openOutline,
      props.openLedger,
      props.openDataWorkbench,
      props.openBookshelf,
      props.openSetup, bridge.openTickets, bridge.createCard, bridge.restoreViews, bridge.author?.layout,
    ],
  )

  function renderCommandIcon(icon: ChapterCommandIcon) {
    switch (icon) {
      case 'checklist': return <Checklist />
      case 'listTree': return <ListTree />
      case 'penLine': return <PenLine />
      case 'flag': return <Flag />
      case 'search': return <Search />
      case 'pencilLine': return <PencilLine />
      case 'scanText': return <ScanText />
      case 'formula': return <Formula />
      case 'arrowLeft': return <ArrowLeft />
      case 'arrowUpRight': return <ArrowUpRight />
      case 'undo': return <Undo2 />
      case 'difference': return <Difference />
      case 'history': return <History />
      case 'download': return <Download />
      case 'source': return <Source />
      case 'outline': return <Outline />
      case 'data': return <Data />
      case 'doc': return <Doc />
    }
  }

  async function runChapterCommandItem(id: ChapterCommandId) {
    switch (id) {
      case 'newTask': openAssistant(); break
      case 'chapterTasks': openChapterTasks(); break
      case 'addNote': openNewNote(); break
      case 'registerForeshadowing': openRegisterForeshadowing(); break
      case 'find': openFind(false); break
      case 'readBook': openReading(); break
      case 'traceEvidence': openSelection('evidence'); break
      case 'editMeta': openHeader(); break
      case 'smartFormat': {
        const cleaned = smartFormatChineseProse(chapter.paragraphs)
        if (!commitBlocks(cleaned)) return
        close()
        notify('已规整段首空格与省略号/破折号')
        break
      }
      case 'insertFormula': openNewFormula(); break
      case 'restoreDismissed':
        update({ ...chapter, dismissed: [] })
        close()
        notify('已恢复所有搁置的建议与提示')
        break
      case 'returnOrigin': close(); handleNavigateBack(); break
      case 'gotoDefinition': close(); resolveAndNavigate('definition'); break
      case 'findReferences': close(); resolveAndNavigate('references'); break
      case 'renameEntity': openRenameDialog(); break
      case 'undoRename': {
        close()
        const res = await bridge.undoRename?.()
        props.onRenameApplied?.()
        if (res?.message) notify(res.message)
        break
      }
      case 'parallel': go('parallel'); break
      case 'snapshot': close(); bridge.takeSnapshot?.(); break
      case 'export': overlayTo('export'); break
      case 'source': close(); bridge.openSource?.(); break
      case 'openOutline': close(); props.openOutline?.(); break
      case 'openLedger': close(); props.openLedger?.(); break
      case 'openDataWorkbench': close(); props.openDataWorkbench?.(); break
      case 'openBookshelf': close(); props.openBookshelf?.(); break
      case 'openSetup': close(); props.openSetup?.(); break
      case 'openTickets': close(); bridge.openTickets?.(); break
      case 'createCard': close(); bridge.createCard?.(); break
      case 'restoreViews': close(); bridge.restoreViews?.(); break
    }
  }

  const totalLines = Math.max(1, chapter.paragraphs.length)

  return (
    <DialogDrafts.Provider key={scope} value={dialogDrafts}>
    <main ref={canvas} className={'panel workspace' + (narrow ? ' narrow' : '')} aria-label="写作台">
      {!zen && !native && (
        <div className="mock-tabs">
          <button title="切换侧栏" onClick={props.toggle}>
            <PanelLeft />
          </button>
          <button aria-pressed={!source} onClick={() => go('write')}>
            <Doc />
            {chapter.id} {chapter.title}.md
          </button>
          <button aria-pressed={source} onClick={() => go('source')}>
            <Source />
            源码
          </button>
        </div>
      )}

      {props.conflict && (
        <div role="alert" className="sync-alert">
          {confirmReload ? (
            <>
              重新载入会放弃当前未同步的本地改动。
              <button onClick={() => setConfirmReload(false)}>取消</button>
              <button onClick={() => bridge.reload?.()}>确认重新载入</button>
            </>
          ) : bridge.retryWrite ? (
            <>
              同步失败，已保留本地结果。
              <button className="primary" onClick={bridge.retryWrite}>重试写入</button>
              <button onClick={() => overlayTo('export')}>导出本地稿</button>
              <button onClick={() => setConfirmReload(true)}>重新载入</button>
            </>
          ) : bridge.conflictState ? (
            <>
              <span>
                检测到 {bridge.conflictState.merge.conflicts.length} 处同段并发冲突（已保留改前基线、本地稿与外部新稿）。
              </span>
              <button className="primary" onClick={() => overlayTo('conflict')}>
                逐处解决冲突
              </button>
              <button onClick={() => overlayTo('export')}>导出本地稿</button>
              <button onClick={() => setConfirmReload(true)}>放弃本地并重载</button>
            </>
          ) : (
            <>
              同步中断，当前稿已暂停编辑。请先导出备份。
              <button onClick={() => overlayTo('export')}>导出</button>
              <button onClick={() => setConfirmReload(true)}>重新载入</button>
            </>
          )}
        </div>
      )}

      {!props.conflict && bridge.recovery && !dismissedRecovery && (
        <div role="status" className="sync-alert recovery-alert">
          {!collapsedRecovery && <span>检测到上次异常退出前的未保存草稿，磁盘原稿尚未被改动。</span>}
          <button className="primary" onClick={() => overlayTo('recovery')}>
            {collapsedRecovery ? "继续处理恢复草稿" : "预览并恢复"}
          </button>
          <button
            onClick={() =>
              bridge.download(`${chapter.id}-恢复草稿.md`, bridge.recovery!.draftText)
            }
          >
            导出恢复稿
          </button>
          {!collapsedRecovery && <button onClick={() => setCollapsedRecovery(true)}>稍后</button>}
        </div>
      )}

      {!props.conflict && bridge.canUndoRename && bridge.undoRename && (
        <div role="status" className="sync-alert recovery-alert">
          <span>当前剧情线有可撤销的改名记录。撤销前会检查后续改动。</span>
          <button
            className="primary"
            onClick={async () => {
              const res = await bridge.undoRename?.()
              props.onRenameApplied?.()
              if (res?.message) notify(res.message)
            }}
          >
            <Undo2 />
            撤销上次改名
          </button>
        </div>
      )}

      {!zen && !source && !props.conflict && (
        <div role="toolbar" aria-label="章节工具" className="toolbar">
          <div
            className="indicators"
            role="group"
            aria-label={parallel ? '对照选项' : '正文显示'}
            data-display={!parallel}
          >
            {parallel ? (
              <>
                {activeParallelSource ? (
                  <button
                    className="tool-toggle source-picker-btn"
                    title={`选择版本（当前：${activeParallelSource.label}）`}
                    aria-label={`选择版本（当前：${activeParallelSource.label}）`}
                    aria-expanded={overlay === 'sourcePick'}
                    onClick={() => overlayTo(overlay === 'sourcePick' ? undefined : 'sourcePick')}
                  >
                    <span className="source-picker-full">
                      {activeParallelSource.kind === 'variant'
                        ? activeParallelSource.label
                        : `对照 · ${activeParallelSource.label}`}
                    </span>
                    <span className="source-picker-short">选择版本</span>
                    <ChevronDown />
                  </button>
                ) : (
                  <button
                    className="tool-toggle source-picker-btn"
                    title="暂无可选版本"
                    aria-label="选择版本"
                    disabled
                  >
                    <span>选择版本</span>
                    <ChevronDown />
                  </button>
                )}
                <button
                  className="diff-filter-btn"
                  aria-pressed={onlyDiff}
                  title="仅看存在差异的段落"
                  onClick={() => setOnlyDiff(!onlyDiff)}
                >
                  <Filter />
                  <span>仅看差异 ({parallelDiffLines.length})</span>
                </button>
                {parallelDiffLines.length > 1 && (
                  <>
                    <button
                      title="上一处差异"
                      aria-label="上一处差异"
                      onClick={() =>
                        setDiffCursor(
                          (diffCursor - 1 + parallelDiffLines.length) % parallelDiffLines.length,
                        )
                      }
                    >
                      <ArrowUp />
                    </button>
                    <button
                      title="下一处差异"
                      aria-label="下一处差异"
                      onClick={() => setDiffCursor((diffCursor + 1) % parallelDiffLines.length)}
                    >
                      <ChevronDown />
                    </button>
                  </>
                )}
              </>
            ) : (
              <>
                <div className="preset-assistant-dock">
                  <div className="preset-segment" role="group" aria-label="三档正文标识">
                    {(['immerse', 'write', 'research'] as MarkPreset[]).map((presetKey) => (
                      <button
                        key={presetKey}
                        aria-pressed={prefs.markMode === presetKey}
                        title={`${markModes[presetKey].label}：${markModes[presetKey].desc}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          const prevScroll = scrollerRef.current?.scrollTop ?? 0
                          const previousDoc = editor && !editor.isDestroyed ? editor.state.doc : undefined
                          const hadFocus = previousDoc && editor?.view.hasFocus()
                          configure({
                            ...prefs,
                            markMode: presetKey,
                            marks: presetKey !== 'immerse',
                            notes: presetKey === 'research' ? true : prefs.notes,
                          })
                          // Mark changes only rebuild decorations. Reapplying sorted from/to
                          // would reverse a backward selection and move its active end.
                          if (editor && previousDoc) {
                            requestAnimationFrame(() => {
                              if (editor.isDestroyed || editor.state.doc !== previousDoc || editor.view.composing) return
                              if (hadFocus && !editor.view.hasFocus()) editor.view.focus()
                              if (scrollerRef.current) scrollerRef.current.scrollTop = prevScroll
                            })
                          }
                        }}
                      >
                        <span>{markModes[presetKey].label}</span>
                      </button>
                    ))}
                  </div>
                  {bridge.agentAvailable && <div className="assistant-peek-wrap">
                    <button
                      type="button"
                      className="assistant-btn"
                      title="继续 Gemini 对话"
                      aria-label="继续 Gemini 对话"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={revealAgent}
                    >
                      <span className="gemini-star-rotor">
                        <GeminiSparkle />
                      </span>
                      <span className="gemini-label-track">
                        <span className="gemini-label">Gemini</span>
                      </span>
                    </button>
                  </div>}
                </div>
                <button
                  className="number-toggle"
                  aria-pressed={prefs.numbers}
                  title="段落编号"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => configure({ ...prefs, numbers: !prefs.numbers })}
                >
                  <LineNum />
                  <span>段号</span>
                </button>
              </>
            )}
          </div>

          <div className="tools">
            {parallel ? (
              <button className="current" onClick={() => go('write')}>
                <X />
                退出对照
              </button>
            ) : (
              <>
                {reviewing && (
                  <>
                    <button
                      className="review-bulk-btn review-accept-all-btn"
                      aria-label="全部采纳"
                      title="采纳全部待审项（点击后确认）"
                      onClick={() => overlayTo('confirmAcceptAll')}
                    >
                      <Check />
                      <span>全部采纳</span>
                    </button>
                    {baseline && (
                      <button
                        className="review-bulk-btn review-restore-btn"
                        aria-label="还原基线"
                        title="放弃外部改动并还原至改前基线"
                        onClick={restoreBaselineAll}
                      >
                        <History />
                        <span>还原基线</span>
                      </button>
                    )}
                  </>
                )}
                {(reviewList.length > 0 || reviewing) && (
                  <button
                    className="review-toggle"
                    aria-label={reviewing ? '结束审稿' : `审稿 ${reviewList.length}`}
                    title={reviewing ? '结束审稿' : '审阅修改'}
                    aria-pressed={reviewing}
                    onClick={() => go(reviewing ? 'write' : 'review')}
                  >
                    {reviewing ? (
                      <>
                        <X />
                        结束审稿
                      </>
                    ) : (
                      <>
                        <ScanText />
                        审稿 <b>{reviewList.length}</b>
                      </>
                    )}
                  </button>
                )}
                {(localReturnOrigin || props.returnOrigin) && !reviewing && (
                  <button
                    className="return-origin-btn"
                    title="返回跳转前的原选区"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleNavigateBack}
                  >
                    <ArrowLeft />
                    <span>返回原选区</span>
                  </button>
                )}
                {canOpenFind && traceHint ? <button className="trace-hint" title={traceHint.text}
                  onMouseDown={e=>e.preventDefault()} onClick={()=>traceFromHint(traceHint)}>有依据待核</button> :
                  canOpenFind && bridge.reading && <button className="read-book-button" title="跨章对读"
                  onMouseDown={e => e.preventDefault()} onClick={() => openReading()}>查本书</button>}
                {!reviewing && (
                  <button className="find-button" title="章内查找与替换 (Ctrl+F / Ctrl+H)" aria-pressed={!!find}
                    onMouseDown={e => e.preventDefault()} onClick={() => find ? closeFind() : openFind(false)}>
                    <Search />
                  </button>
                )}
                {!reviewing && (
                  <button
                    className="formula-button"
                    title="可视化插入公式 (Alt+M)"
                    aria-pressed={Boolean(formulaTarget)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={openNewFormula}
                  >
                    <Formula />
                    <span>公式</span>
                  </button>
                )}
                {!native && (
                  <button className="parallel-button" title="平行对照（比较本章不同版本）" onClick={() => go('parallel')}>
                    <Difference />
                    <span>平行对照</span>
                  </button>
                )}
              </>
            )}
            <i />
            <button
              title="排版与纸面"
              className="tool-toggle type-button"
              aria-expanded={overlay === 'appearance'}
              onClick={() => overlayTo(overlay === 'appearance' ? undefined : 'appearance')}
            >
              Aa
            </button>
            {!parallel && (
              <button title="专注写作" onClick={focusMode}>
                <Maximize />
              </button>
            )}
            <div className="chapter-history" role="group" aria-label="本章编辑历史">
              <button
                title={canUndo ? '撤销 (Ctrl+Z)' : '暂无可撤销的改动'}
                aria-label="撤销"
                disabled={!canUndo}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editHistory('undo')}
              >
                <Undo2 />
                <span>撤销</span>
              </button>
              <button
                title={canRedo ? '重做 (Ctrl+Y)' : '暂无可重做的改动'}
                aria-label="重做"
                disabled={!canRedo}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editHistory('redo')}
              >
                <Redo2 />
                <span>重做</span>
              </button>
            </div>
            <button
              ref={moreButtonRef}
              title="更多操作"
              aria-haspopup="menu"
              aria-label="更多操作"
              aria-expanded={overlay === 'more'}
              className="tool-toggle chapter-more"
              onClick={() => overlayTo(overlay === 'more' ? undefined : 'more')}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' && !e.altKey && !e.ctrlKey && !e.metaKey) {
                  e.preventDefault()
                  focusFirstMenuItemRef.current = true
                  overlayTo('more')
                }
              }}
            >
              <Ellipsis />
            </button>
          </div>
        </div>
      )}

      {zen && (
        <button title="退出专注 (Esc)" className="leave-zen" onClick={focusMode}>
          <Minimize />
        </button>
      )}

      {floating && (
        <div className={'dropdown' + (overlay === 'sourcePick' ? ' dropdown-left' : '')}>
          {overlay === 'appearance' ? (
            <Appearance prefs={prefs} change={configure} />
          ) : overlay === 'sourcePick' ? (
            <div className="menu">
              {parallelSources.map((s, idx) => (
                <button
                  key={s.id}
                  aria-pressed={idx === parallelIdx}
                  onClick={() => {
                    setParallelIdx(idx)
                    setDiffCursor(0)
                    close()
                  }}
                >
                  <span>{s.kind === 'variant' ? `原典 · ${s.label}` : s.label}</span>
                  {idx === parallelIdx && <Check />}
                </button>
              ))}
            </div>
          ) : (
            <div
              className="menu chapter-commands"
              role="menu"
              aria-label="更多操作"
              onKeyDown={(e) => {
                if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return
                if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  close()
                  moreButtonRef.current?.focus()
                  return
                }
                const buttons = Array.from(
                  e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
                )
                if (!buttons.length) return
                const idx = buttons.indexOf(e.target as HTMLButtonElement)
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  buttons[(idx + 1) % buttons.length].focus()
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  buttons[(idx <= 0 ? buttons.length : idx) - 1].focus()
                } else if (e.key === 'Home') {
                  e.preventDefault()
                  buttons[0].focus()
                } else if (e.key === 'End') {
                  e.preventDefault()
                  buttons[buttons.length - 1].focus()
                }
              }}
            >
              {commandGroups.map((group) => (
                <div key={group.id} role="group" aria-label={group.title} className="chapter-command-group">
                  <strong>{group.title}</strong>
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      role="menuitem"
                      disabled={item.disabled}
                      onClick={() => void runChapterCommandItem(item.id)}
                    >
                      {renderCommandIcon(item.icon)}
                      {item.label}
                      {item.shortcut && <kbd>{item.shortcut}</kbd>}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {find && canFind && editor && <ChapterFind editor={editor} command={find}
        lines={chapter.paragraphs} commit={commitBlocks} close={closeFind} notify={notify} />}
      <div className={'workspace-main-row' + (assistantOpen ? ' has-assistant' : '')}>
      <SplitPane prefs={prefs} configure={configure} panel={(right, toggleDock) =>
        !zen && !source && !props.conflict && (tray || assistantOpen) && (
        <div className="tool-dock">
          {tray && assistantOpen && <div className="dock-switch" role="group" aria-label="切换辅助工具">
            <button aria-pressed={researchActive} onClick={() => setShowResearch(true)}>考据</button>
            <button aria-pressed={assistantActive} onClick={() => setShowResearch(false)}>改稿任务</button>
          </div>}
          {tray && <div className="dock-content" hidden={assistantActive}>
            <ReferenceTray right={right} toggleDock={toggleDock}
              entryIndex={tray.index}
              initialTab={tray.tab}
              initialVariantId={tray.variantId}
              chapters={referencesBook}
              currentChapter={chapter}
              currentChapterId={chapter.id}
              currentSourcePath={chapter.sourcePath}
              currentBranch={bridge.rawBranch ?? props.currentBranch ?? bridge.currentBranch}
              foreshadowingItems={bridge.foreshadowingItems}
              bridge={bridge}
              canReturn={Boolean(localReturnOrigin || props.returnOrigin)}
              onReturnOrigin={handleNavigateBack}
              onNavigateEntry={(idx) => setTray({ index: idx, tab: tray.tab })}
              onTabChange={(nextTab, nextVariantId) =>
                setTray({ index: tray.index, tab: nextTab, variantId: nextVariantId })
              }
              onJumpReference={handleJumpReference}
              onEditDefinition={(idx) => props.openDefinition(idx, trayOriginRef.current ?? captureOrigin())}
              onClose={closeTrayAndRestore}
              notify={notify}
            />
          </div>}
          {assistantOpen && <div className="dock-content" hidden={researchActive}>
            <AssistantPanel tab={taskTab} revealTask={revealTask} onCompose={openAssistant} onQueue={openChapterTasks} key={draftKey} drafts={drafts.current} draftKey={draftKey} right={right} toggleDock={toggleDock}
              onTrace={()=>openSelection('evidence')} initialTrace={initialTrace}
              onVisit={visitEvidence} precise={assistantTarget?.precise}
              chapter={chapter}
              selectionText={assistantTarget?.text ?? chapter.paragraphs[activeLine] ?? ''}
              line={assistantTarget?.line ?? activeLine}
              fromOffset={assistantTarget?.fromOffset ?? 0}
              toOffset={assistantTarget?.toOffset ?? 0}
              bridge={bridge}
              tasks={bridge.tasks ?? []}
              onTasksChanged={props.onTasksChanged}
              onReviewTask={task => { setAssistantOpen(false); openReading(task) }}
              onSimulateReview={(id,text) => {
                const result = bridge.importTaskResult?.(id,text,'模拟回执')
                const task = bridge.tasks?.find(t => t.id === id)
                if (!result?.ok || !task) return notify(result?.message ?? '未收到候选稿')
                props.onTasksChanged?.()
                setAssistantOpen(false)
                openReading(task)
              }}
              onClose={() => {
                setAssistantOpen(false)
                editor?.view.focus()
              }}
              notify={notify}
            />
          </div>}
        </div>
      )}>
      {source && <pre className="source">{markdown(chapter)}</pre>}

      <div className="scroller" ref={scrollerRef} hidden={parallel || source}>
        {reviewing && reviewList.length > 1 && (
          <div className="review-ruler" aria-label="全章改动定位标尺">
            {reviewList.map((item, idx) => (
              <button
                key={item.id}
                title={`第 ${idx + 1} 处（第 ${item.line + 1} 段）`}
                className={idx === cursor ? 'active' : ''}
                style={{ top: `${Math.min(96, Math.max(3, ((item.line + 0.5) / totalLines) * 100))}%` }}
                onClick={() => {
                  setStep(idx)
                  scrollToParagraph(editor, item.line)
                }}
              />
            ))}
          </div>
        )}

        <div className="paper" ref={page}>
          <article>
            {overlay === 'meta' && !props.conflict ? (
              <ChapterMetaEditor number={number} chapter={chapter} focusBeat={focusBeat} cancel={close}
                save={(nextTitle, nextBeat) => {
                  try {
                    update(renameChapterHeader(chapter, nextTitle, nextBeat))
                  } catch {
                    notify('页首格式复杂，请切换到源码修改标题与提要')
                    return
                  }
                  close()
                  notify('已更新章节标题与提要')
                }}
              />
            ) : <header className="title-block">
              <h1
                title="点击修改章节标题与提要"
                tabIndex={reviewing ? -1 : 0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) openHeader()
                }}
                onClick={() => openHeader()}
              >
                {number && <span>{number}</span>}
                {chapter.title}
              </h1>
              {chapter.beat && (
                <p className="chapter-beat" onClick={() => openHeader(true)}>
                  {chapter.beat}
                </p>
              )}
              {(chapter.storyTime !== undefined || chapter.storyTimeLabel || currentChapterTime.isFlashback) && (
                <div className="chapter-time-pill" title="故事时间与叙事顺序（可在全书大纲中调整）">
                  <span>
                    故事时间 {currentChapterTime.storyTime}
                    {chapter.storyTimeLabel ? ` · ${chapter.storyTimeLabel}` : ''}
                  </span>
                  {currentChapterTime.isFlashback && <em className="ref-tag ambiguous">倒叙/插叙</em>}
                </div>
              )}
            </header>}
            <EditorContent editor={editor} />
          </article>

          {hasMarginComments && (
            <aside className="margin-column" aria-label="页边校勘与批注">
              {!narrow && (currentReview ? (
                <div className="margin-slot revision" ref={note} aria-live="polite">
                  <Review
                    bridge={bridge} chapter={chapter}
                    item={currentReview}
                    step={cursor + 1}
                    total={reviewList.length}
                    takenOverCount={takenOverCount}
                    accept={() => acceptReview(currentReview)}
                    reject={() => dismissReview(currentReview)}
                    edit={() => overlayTo('edit')}
                    move={moveReview}
                  />
                </div>
              ) : showResearchRail ? (
                <ResearchRail
                  diagnostics={visibleDiagnostics}
                  activeLine={activeLine}
                  onJump={(line) => scrollToParagraph(editor, line)}
                  onSync={(d) => {
                    if (!editor || !d.replacement) return
                    const doc = editor.state.doc
                    const p = posForLineOffset(doc, d.line, d.start)
                    const e = posForLineOffset(doc, d.line, d.end)
                    if (replaceRangeText(editor, p, e, d.excerpt, d.replacement)) {
                      notify(`已更新为「${d.replacement}」`)
                    }
                  }}
                  onOpenTray={(entryIdx, tab) => openTray(entryIdx, tab)}
                  onOpenFile={bridge.openFile}
                />
              ) : (
                focusedDiagnostic && (
                  <div className={'warning sev-' + focusedDiagnostic.severity}>
                    <header>
                      <Issue />
                      <b>{focusedDiagnostic.title}</b>
                    </header>
                    <p>{focusedDiagnostic.message}</p>
                    <div className="actions">
                      {focusedDiagnostic.replacement && editor && (
                        <button
                          onClick={() => {
                            const doc = editor.state.doc
                            const p = posForLineOffset(
                              doc,
                              focusedDiagnostic.line,
                              focusedDiagnostic.start,
                            )
                            const e = posForLineOffset(
                              doc,
                              focusedDiagnostic.line,
                              focusedDiagnostic.end,
                            )
                            if (
                              replaceRangeText(
                                editor,
                                p,
                                e,
                                focusedDiagnostic.excerpt,
                                focusedDiagnostic.replacement!,
                              )
                            ) {
                              notify(`已更新为「${focusedDiagnostic.replacement}」`)
                            }
                          }}
                        >
                          {focusedDiagnostic.replacement.length <= 10
                            ? `同步为 ${focusedDiagnostic.replacement}`
                            : '采用建议改写'}
                        </button>
                      )}
                      {focusedDiagnostic.entryIndex !== undefined &&
                        bridge.entries[focusedDiagnostic.entryIndex] && (
                          <button
                            onClick={() =>
                              openTray(
                                focusedDiagnostic.entryIndex!,
                                focusedDiagnostic.kind === 'drift' ? 'data' : 'versions',
                              )
                            }
                          >
                            查看考据
                            <ArrowUpRight />
                          </button>
                        )}
                      {reviewList.length > 0 && (
                        <button title="进入审稿视图 (Alt+Enter)" onClick={() => go('review')}>
                          逐条审阅
                        </button>
                      )}
                    </div>
                  </div>
                )
              ))}
              <MarginComments
                notes={authorNotes}
                activeLine={activeLine}
                draft={noteDraft}
                onEdit={openNote}
                onChange={text => setNoteDraft(prev => prev && { ...prev, text })}
                onCancel={closeNote}
                onSave={saveNote}
                onDeleteNote={(targetNote) => {
                  const res = removeAuthorNote(chapter.paragraphs, targetNote)
                  if (!res.changed) return
                  if (!commitBlocks(res.paragraphs)) return
                  notify('已标记解决并移除批注（可按 Ctrl+Z 撤销）')
                }}
                onJumpLine={(line) => scrollToParagraph(editor, line)}
              />
            </aside>
          )}
          {(!hasMarginComments || narrow) &&
          (currentReview || focusedDiagnostic || showResearchRail) && !parallel && !source && !props.conflict && (
            <>
              {narrow && !reviewing && (
                <button
                  title={showResearchRail ? '查看考据校勘' : '查看随文校勘'}
                  className="note-pin"
                  style={{ top: Math.max(8, top - 5) }}
                  onClick={() => setPin(!pin)}
                  aria-expanded={pin}
                >
                  <span />
                </button>
              )}
              {expanded && (
                <div
                  className={
                    'margin-note' +
                    (reviewing ? ' revision' : '') +
                    (showResearchRail ? ' research-note' : '')
                  }
                  ref={note}
                  style={{
                    top: showResearchRail
                      ? narrow
                        ? Math.max(12, bottom + 12)
                        : 24
                      : narrow
                        ? bottom + 12
                        : top - 2,
                  }}
                  aria-live="polite"
                >
                  {currentReview ? (
                    <Review
                      bridge={bridge} chapter={chapter}
                      item={currentReview}
                      step={cursor + 1}
                      total={reviewList.length}
                      takenOverCount={takenOverCount}
                      accept={() => acceptReview(currentReview)}
                      reject={() => dismissReview(currentReview)}
                      edit={() => overlayTo('edit')}
                      move={moveReview}
                    />
                  ) : showResearchRail ? (
                    <ResearchRail
                      diagnostics={visibleDiagnostics}
                      activeLine={activeLine}
                      onJump={(line) => scrollToParagraph(editor, line)}
                      onSync={(d) => {
                        if (!editor || !d.replacement) return
                        const doc = editor.state.doc
                        const p = posForLineOffset(doc, d.line, d.start)
                        const e = posForLineOffset(doc, d.line, d.end)
                        if (replaceRangeText(editor, p, e, d.excerpt, d.replacement)) {
                          notify(`已更新为「${d.replacement}」`)
                        }
                      }}
                      onOpenTray={(entryIdx, tab) => openTray(entryIdx, tab)}
                      onOpenFile={bridge.openFile}
                    />
                  ) : (
                    focusedDiagnostic && (
                      <div className={'warning sev-' + focusedDiagnostic.severity}>
                        <header>
                          <Issue />
                          <b>{focusedDiagnostic.title}</b>
                          {narrow && (
                            <button title="关闭旁注" onClick={() => setPin(false)}>
                              <X />
                            </button>
                          )}
                        </header>
                        <p>{focusedDiagnostic.message}</p>
                        <div className="actions">
                          {focusedDiagnostic.replacement && editor && (
                            <button
                              onClick={() => {
                                const doc = editor.state.doc
                                const p = posForLineOffset(
                                  doc,
                                  focusedDiagnostic.line,
                                  focusedDiagnostic.start,
                                )
                                const e = posForLineOffset(
                                  doc,
                                  focusedDiagnostic.line,
                                  focusedDiagnostic.end,
                                )
                                if (
                                  replaceRangeText(
                                    editor,
                                    p,
                                    e,
                                    focusedDiagnostic.excerpt,
                                    focusedDiagnostic.replacement!,
                                  )
                                ) {
                                  notify(`已更新为「${focusedDiagnostic.replacement}」`)
                                }
                              }}
                            >
                              {focusedDiagnostic.replacement.length <= 10
                                ? `同步为 ${focusedDiagnostic.replacement}`
                                : '采用建议改写'}
                            </button>
                          )}
                          {focusedDiagnostic.entryIndex !== undefined &&
                            bridge.entries[focusedDiagnostic.entryIndex] && (
                              <button
                                onClick={() =>
                                  openTray(
                                    focusedDiagnostic.entryIndex!,
                                    focusedDiagnostic.kind === 'drift' ? 'data' : 'versions',
                                  )
                                }
                              >
                                查看考据
                                <ArrowUpRight />
                              </button>
                            )}
                          {focusedDiagnostic.sourceFile && bridge.openFile && (
                            <button onClick={() => bridge.openFile?.(focusedDiagnostic.sourceFile!)}>
                              打开数据
                              <ArrowUpRight />
                            </button>
                          )}
                          {focusedDiagnostic.originChapterId && (
                            <button
                              onClick={() =>
                                handleJumpReference({
                                  id: focusedDiagnostic.originChapterId!,
                                  sourcePath: focusedDiagnostic.originSourcePath,
                                  line: focusedDiagnostic.originLine ?? 0,
                                })
                              }
                            >
                              查看出处 ({focusedDiagnostic.originChapterId})
                              <ArrowUpRight />
                            </button>
                          )}
                          {reviewList.length > 0 && (
                            <button title="进入审稿视图 (Alt+Enter)" onClick={() => go('review')}>
                              逐条审阅
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {parallel && !props.conflict && (
        <Parallel
          chapter={chapter}
          source={activeParallelSource}
          onlyDiff={onlyDiff}
          activeDiffRow={parallelDiffLines[diffCursor]}
          adoptParagraph={(lineIdx, newText) => {
            const next = [...chapter.paragraphs]
            next[lineIdx] = newText
            if (!commitBlocks(next)) return
            notify('已采用对照段并写入当前稿，可撤销')
          }}
          copyQuote={async (text) => {
            await bridge.copy(text)
            notify('已复制此版引文')
          }}
          lookup={(entryIdx) => openTray(entryIdx, 'versions')}
        />
      )}

      {bottomReview && currentReview && (
        <aside className="bottom-review" aria-label="当前修订">
          <Review bridge={bridge} chapter={chapter} item={currentReview} step={cursor + 1} total={reviewList.length}
            takenOverCount={takenOverCount} accept={() => acceptReview(currentReview)}
            reject={() => dismissReview(currentReview)} edit={() => overlayTo('edit')} move={moveReview} />
        </aside>
      )}
      </SplitPane>
      </div>

      {editor && (
        <InlineReferences
          key={props.epoch}
          editor={editor}
          enabled={!parallel && !source}
          markMode={zen ? 'immerse' : prefs.markMode}
          reviewing={reviewing}
          pendingRanges={pendingRanges}
          diagnostics={visibleDiagnostics}
          refLinks={chapter.refLinks}
          native={native}
          currentChapter={chapter}
          allChapters={timelineChapters}
          currentBranch={bridge.rawBranch ?? props.currentBranch ?? bridge.currentBranch}
          foreshadowingItems={bridge.foreshadowingItems}
          openTray={(idx, tab, vId) => {
            trayOriginRef.current = captureOrigin()
            openTray(idx, tab, vId)
          }}
          openBeside={(idx) => props.openDefinition(idx, captureOrigin())}
          onAmbiguousPick={(candidates, matchedText, intent, variantId) => {
            savedOriginRef.current = captureOrigin()
            setAmbiguousPick({ candidates, matchedText, intent, variantId })
            overlayTo('ambiguous')
          }}
        />
      )}

      {editor && !zen && !props.conflict && (mode === 'write' || mode === 'review') && !overlay && !formulaTarget && !citeTarget && (
        <SelectionActions
          editor={editor}
          task={openAssistant}
          readBook={bridge.reading ? () => openReading() : undefined}
          traceEvidence={bridge.evidence ? () => openSelection('evidence') : undefined}
          lookup={(idx) => openTray(idx, 'versions')}
          addNote={openNewNote}
          registerThread={bridge.registerForeshadowing ? openRegisterForeshadowing : undefined}
        />
      )}

      {editor && formulaTarget && mode === 'write' && !props.conflict && (
        <FormulaEditor
          key={`${formulaTarget.from}:${formulaTarget.to}:${formulaTarget.isNew ? 'n' : 'e'}`}
          target={formulaTarget}
          onApply={(nextTex, nextDisplay) => {
            if (!tokenStillHere(formulaTarget)) return
            applyFormulaEdit(editor, formulaTarget, nextTex, nextDisplay)
            setFormulaTarget(null)
          }}
          onDelete={() => {
            if (!tokenStillHere(formulaTarget)) return
            deleteFormulaToken(editor, formulaTarget)
            setFormulaTarget(null)
          }}
          onCancel={() => {
            setFormulaTarget(null)
            editor.view.focus()
          }}
        />
      )}

      {editor && citeTarget && mode === 'write' && !props.conflict && (
        <CitationEditor
          key={`${citeTarget.from}:${citeTarget.to}`}
          target={citeTarget}
          entry={citeTarget.entryIndex >= 0 ? bridge.entries[citeTarget.entryIndex] : undefined}
          onApply={commitCitation}
          onDelete={() => commitCitation('')}
          onOpenTray={(vId) => {
            if (citeTarget.entryIndex >= 0) {
              openTray(citeTarget.entryIndex, 'versions', vId)
            }
          }}
          onCancel={() => {
            setCiteTarget(null)
            editor.view.focus()
          }}
        />
      )}

      {overlay === 'confirmAcceptAll' && reviewList.length > 0 && (
        <Dialog close={close} title="确认全部采纳">
          <ConfirmAcceptAll
            bridge={bridge} chapter={chapter}
            items={reviewList}
            baselineMode={Boolean(baseline)}
            takenOverCount={takenOverCount}
            cancel={close}
            confirm={() => {
              close()
              acceptAllReviews()
            }}
          />
        </Dialog>
      )}

      {overlay === 'edit' && currentReview && (
        <Dialog close={close} sheet="standard" title="微调句子" context={`第 ${currentReview.line + 1} 段`}>
          <EditChange bridge={bridge} chapter={chapter} cancel={close} item={currentReview} apply={(value) => acceptReview(currentReview, value)} />
        </Dialog>
      )}

      {overlay === 'export' && (
        <Dialog close={close} sheet="standard" title="导出本章" context={heading}>
          <Export cancel={close} chapter={chapter} heading={heading} bridge={bridge} />
        </Dialog>
      )}

      {overlay === 'task' && (
        <Dialog close={close} title="选段改稿与考据工单">
          <Task
            heading={heading}
            chapter={chapter}
            bridge={bridge}
            cancel={close}
            notify={(s) => {
              close()
              notify(s)
            }}
            source={task}
          />
        </Dialog>
      )}

      {overlay === 'conflict' && bridge.conflictState && (
        <Dialog close={close} sheet="wide" title="解决同段冲突" context={heading}>
          <ConflictResolver
            key={bridge.conflictState.external.version}
            conflict={bridge.conflictState}
            chapter={chapter}
            bridge={bridge}
            onClose={close}
            onApply={(resolvedLines, nextTitle, nextBeat) => {
              if (!bridge.resolveConflict) return
              bridge.resolveConflict(resolvedLines, nextTitle, nextBeat)
              close()
            }}
          />
        </Dialog>
      )}

      <ReadingSheet key={JSON.stringify([bridge.rawBranch,chapter.sourcePath])}
        start={overlay === 'reading' ? readingStart : undefined} bridge={bridge}
        changed={() => {
          if (!native) props.onRenameApplied?.()
          props.onTasksChanged?.()
        }}
        close={() => {
          const ret = readingReturnRef.current
          close()
          requestAnimationFrame(() => {
            if (editor && !editor.isDestroyed) {
              if (ret) restoreEditorAnchorHead(editor, ret.anchor, ret.head, true)
              else editor.view.focus()
            }
            if (ret && scrollerRef.current) scrollerRef.current.scrollTop = ret.scrollTop
          })
        }}/>
      {overlay === 'rename' && bridge.planRename && bridge.executeRename && (
        <Dialog close={close} sheet="wide" title="全书改名">
          <RenameModal
            entries={bridge.entries}
            initialEntryIndex={renameEntryIdx}
            planRename={bridge.planRename}
            executeRename={async (idx, nextName, selectedIds) => {
              const res = await bridge.executeRename!(idx, nextName, selectedIds)
              props.onRenameApplied?.()
              return res
            }}
            onClose={close}
            notify={notify}
          />
        </Dialog>
      )}

      {overlay === 'recovery' && recoveryResult && (
        <Dialog close={close} title={recoveryResult === 'restored' ? '草稿已恢复' : '恢复草稿已丢弃'}>
          <p>{recoveryResult === 'restored' ? '已恢复到编辑器，按 Ctrl + S 保存。' : '磁盘原稿保持不变。'}</p>
          <div className="actions">
            {recoveryResult === 'restored' && bridge.history && (
              <button disabled={!canUndo} onClick={() => {
                editHistory('undo')
                setRecoveryResult(undefined)
                setDismissedRecovery(false)
              }}>撤销恢复</button>
            )}
            <button className="primary" autoFocus onClick={close}>返回正文</button>
          </div>
        </Dialog>
      )}
      {overlay === 'recovery' && !recoveryResult && bridge.recovery && (
        <Dialog close={close} sheet="wide" title="恢复草稿" context={heading}>
          <RecoveryPreview
            key={JSON.stringify([bridge.recovery.savedAt,chapter.title,chapter.beat,chapter.paragraphs])}
            draft={bridge.recovery}
            currentChapter={chapter}
            bridge={bridge}
            onClose={close}
            onDiscard={() => {
              setRecoveryResult('discarded')
              setDismissedRecovery(true)
              bridge.clearRecovery?.()
              notify('已丢弃恢复草稿，磁盘原稿保持不变')
            }}
            onRestore={(recoveredParagraphs, nextTitle, nextBeat) => {
              if (!editor || editor.isDestroyed || editor.view.composing || props.conflict) {
                notify('正文正在变化，请稍后重试')
                return
              }
              if (
                (nextTitle && nextTitle !== chapter.title) ||
                (nextBeat !== undefined && nextBeat !== chapter.beat)
              ) {
                let renamed: Chapter
                try {
                  renamed = renameChapterHeader(chapter, nextTitle ?? chapter.title, nextBeat)
                } catch {
                  notify('页首格式复杂，请导出恢复稿后在源码中合并')
                  return
                }
                update({
                  ...renamed,
                  paragraphs: recoveredParagraphs,
                  refLinks: extractReferenceLinks(recoveredParagraphs),
                })
                if (editor && !editor.isDestroyed) {
                  replaceParagraphs(editor, recoveredParagraphs, 'host')
                }
              } else {
                if (!commitBlocks(recoveredParagraphs)) return
              }
              setRecoveryResult('restored')
              setDismissedRecovery(true)
            }}
          />
        </Dialog>
      )}

      {overlay === 'lookup' && (
        <Dialog
          close={() => {
            close()
            restoreOrigin(savedOriginRef.current)
            savedOriginRef.current = undefined
          }}
          sheet="standard" title={lookupIntentRef.current === 'references' ? '反查全书引用' : '查阅词条与设定'}
        >
          <EntityQuickPick
            queryReferences={bridge.queryReferences}
            references={lookupIntentRef.current === 'references'}
            chapter={chapter}
            activeLine={activeLine}
            onClose={() => {
              close()
              restoreOrigin(savedOriginRef.current)
              savedOriginRef.current = undefined
            }}
            onPick={(idx, tab) => {
              const origin = savedOriginRef.current
              const intent = lookupIntentRef.current
              savedOriginRef.current = undefined
              close()
              if (intent === 'definition') {
                props.openDefinition(idx, origin)
              } else if (intent === 'references') {
                trayOriginRef.current = origin
                openTray(idx, 'references')
              } else {
                trayOriginRef.current = origin
                openTray(idx, tab ?? 'versions')
              }
            }}
          />
        </Dialog>
      )}

      {overlay === 'foreshadowing' && foreshadowingSeed && (
        <Dialog close={close} sheet="standard" title="登记伏笔">
          <RegisterForeshadowingForm
            excerpt={foreshadowingSeed.text}
            chapterId={chapter.id}
            chapters={(bridge.allChapters?.() ?? props.allChapters).map((c) => ({
              id: c.id,
              order: c.order,
              title: c.title,
            }))}
            onCancel={close}
            onSubmit={(payload) => {
              const res = bridge.registerForeshadowing?.(payload)
              if (!res?.ok) { notify(res?.message ?? "登记失败，请重试"); return false }
              close()
              props.onLedgerChanged?.()
              notify(res.message)
              return true
            }}
          />
        </Dialog>
      )}

      {overlay === 'ambiguous' && ambiguousPick && (
        <Dialog
          close={() => {
            close()
            setAmbiguousPick(undefined)
            restoreOrigin(savedOriginRef.current)
            savedOriginRef.current = undefined
          }}
          sheet="standard" title={`“${ambiguousPick.matchedText}”指哪一个？`}
        >
          <AmbiguousEntityPicker
            queryReferences={bridge.queryReferences}
            matchedText={ambiguousPick.matchedText}
            candidates={ambiguousPick.candidates}
            intent={ambiguousPick.intent}
            onClose={() => {
              close()
              setAmbiguousPick(undefined)
              restoreOrigin(savedOriginRef.current)
              savedOriginRef.current = undefined
            }}
            onPick={(idx) => {
              const origin = savedOriginRef.current
              const { intent, variantId } = ambiguousPick
              savedOriginRef.current = undefined
              setAmbiguousPick(undefined)
              close()
              executeEntityIntent(idx, intent, variantId, origin)
            }}
          />
        </Dialog>
      )}
    </main>
    </DialogDrafts.Provider>
  )
}

const app = createRoot(document.getElementById('root')!)
connect((session) =>
  app.render(
    session.surface === 'setup' && session.setupBridge ? (
      <AuthorSetup bridge={session.setupBridge} notice={session.notice}/>
    ) : session.surface === 'entity' && session.entityBridge ? (
      <EntityShell
        key="entity-surface"
        entityBridge={session.entityBridge}
        epoch={session.epoch}
        notice={session.notice}
      />
    ) : session.surface === 'ledger' && session.ledgerBridge ? (
      <LedgerShell
        key="ledger-surface"
        ledgerBridge={session.ledgerBridge}
        epoch={session.epoch}
        notice={session.notice}
      />
    ) : session.surface === 'outline' && session.outlineBridge ? (
      <OutlineShell
        key="outline-surface"
        outlineBridge={session.outlineBridge}
        epoch={session.epoch}
        notice={session.notice}
      />
    ) : session.surface === 'data' && session.dataBridge ? (
      <DataShell
        key="data-surface"
        dataBridge={session.dataBridge}
        epoch={session.epoch}
        notice={session.notice}
      />
    ) : session.surface === 'bookshelf' && session.bookshelfBridge ? (
      <BookshelfShell
        key="bookshelf-surface"
        bookshelfBridge={session.bookshelfBridge}
        notice={session.notice}
      />
    ) : (
      <App key={session.bridge.preset ?? 'host'} {...session} />
    ),
  ),
)
