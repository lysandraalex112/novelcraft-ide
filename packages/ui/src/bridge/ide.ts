import { isSetupState } from '../../../shared/authorProfile'
import { isEvidenceResult, isStyleResult, isTraceRequest, type TraceHint } from '../../../shared/evidenceProtocol'
import {
  type ReadingRequest,
  type ReadingResult,
  entryUniqueKey,
  IncrementalChapterLinter,
  mergeThreeWayMeta,
  mergeThreeWayParagraphs,
  type EntityDraft,
  type EntryReferenceReport,
  type ForeshadowingItem,
  type RenamePlan,
} from '../../../core/src/browser'
import {
  isReadingResult,
  record,
  type BookshelfState,
  type ChapterCommand,
  type ChapterWorkspaceSnapshot,
  type DataWorkbenchState,
  type DocumentState,
  type EntityDocumentState,
  type HandoffResult,
  type HostEvent,
  type LedgerDocumentState,
  type OutlineState,
  type SurfaceKind,
  type ViewEvent,
} from '../../../shared/protocol'
import {
  createBrowserBridge,
  defaults,
  chapterPreferences,
  type SetupBridge,
  type BookshelfBridge,
  type ConflictState,
  type DataBridge,
  type DemoPreset,
  type EntityBridge,
  type HostBridge,
  type LedgerBridge,
  type OutlineBridge,
  type Preferences,
  type RenameExecuteOutcome,
  type TaskSubmitOutcome,
} from './hostBridge'

interface IDE {
  postMessage(event: ViewEvent): void
  getState(): Partial<Preferences> | undefined
  setState(prefs: Preferences): void
}
declare const acquireVsCodeApi: (() => IDE) | undefined

export type SessionJump = {
  chapterId: string
  reviseQuote?:string
  line: number
  fromOffset?: number
  toOffset?: number
}

export type Session = {
  surface?: SurfaceKind
  jump?: SessionJump
  bridge: HostBridge
  entityBridge?: EntityBridge
  ledgerBridge?: LedgerBridge
  outlineBridge?: OutlineBridge
  dataBridge?: DataBridge
  setupBridge?: SetupBridge
  bookshelfBridge?: BookshelfBridge
  epoch: number
  conflict: boolean
  notice?: string
}

function detectSurface(): SurfaceKind {
  if (typeof document === 'undefined') return 'chapter'
  const raw =
    document.getElementById('root')?.dataset.surface ??
    document.querySelector<HTMLMetaElement>('meta[name="novelcraft-surface"]')?.content
  if (
    raw === 'setup' ||
    raw === 'entity' ||
    raw === 'ledger' ||
    raw === 'outline' ||
    raw === 'data' ||
    raw === 'bookshelf'
  ) {
    return raw
  }
  return 'chapter'
}

function connectEntitySurface(ide: IDE, render: (session: Session) => void) {
  let state: EntityDocumentState | undefined
  let conflictMsg: string | undefined
  let epoch = 0
  let busy = false
  let pending: EntityDraft | undefined
  type EntityAction = 'save' | 'source' | 'undo' | 'redo' | 'entityRefreshReferences' | 'navigateBack' | 'undoRename'
  const actions: EntityAction[] = []
  let commandHandler: ((command: ChapterCommand) => void) | undefined
  let nextRenameReq = 0
  const pendingRenamePlans = new Map<number, (plan: RenamePlan) => void>()
  const pendingRenameExecs = new Map<number, (res: RenameExecuteOutcome) => void>()

  const flush = () => {
    if (busy || !state) return
    if (pending) {
      busy = true
      const draft = pending
      pending = undefined
      ide.postMessage({ type: 'entityUpdate', version: state.version, draft })
    } else {
      for (const action of actions.splice(0)) {
        ide.postMessage({ type: action })
      }
    }
  }

  const dummyBridge = createBrowserBridge('novel')

  const refresh = (notice?: string) => {
    if (!state) return
    const cur = state
    const entityBridge: EntityBridge = {
      native: true,
      document: cur.document,
      entries: cur.entries,
      report: cur.report,
      canUndoRename: cur.canUndoRename,
      returnOrigin: cur.returnOrigin,
      conflict: conflictMsg,
      saveDraft(draft) {
        conflictMsg = undefined
        pending = draft
        flush()
        return true
      },
      saveFile() {
        actions.push('save')
        flush()
      },
      reload() {
        conflictMsg = undefined
        busy = false
        pending = undefined
        actions.length = 0
        ide.postMessage({ type: 'reload' })
      },
      refreshReferences() {
        actions.push('entityRefreshReferences')
        flush()
      },
      openSource() {
        actions.push('source')
        flush()
      },
      openFile(filePath) {
        ide.postMessage({ type: 'openFile', path: filePath })
      },
      openDefinition(index) {
        const item = cur.entries[index]
        if (item) {
          ide.postMessage({
            type: 'definition',
            index,
            name: item.name,
            sourcePath: item.sourcePath,
          })
        }
      },
      jump(target) {
        ide.postMessage({
          type: 'jump',
          id: target.id,
          sourcePath: target.sourcePath,
          line: target.line,
          fromOffset: target.fromOffset,
          toOffset: target.toOffset,
        })
      },
      navigateBack() {
        actions.push('navigateBack')
        flush()
      },
      history(op) {
        actions.push(op)
        flush()
      },
      planRename(entryIndex, newName) {
        return new Promise<RenamePlan>((resolve) => {
          const requestId = ++nextRenameReq
          pendingRenamePlans.set(requestId, resolve)
          ide.postMessage({ type: 'planRename', requestId, entryIndex, newName })
        })
      },
      executeRename(entryIndex, newName, selectedIds) {
        return new Promise<RenameExecuteOutcome>((resolve) => {
          const requestId = ++nextRenameReq
          pendingRenameExecs.set(requestId, resolve)
          ide.postMessage({ type: 'executeRename', requestId, entryIndex, newName, selectedIds })
        })
      },
      undoRename() {
        actions.push('undoRename')
        flush()
        return { ok: true, message: '正在撤销上次全书改名…', canUndo: false }
      },
      copy: async (text) => ide.postMessage({ type: 'copy', text }),
      onCommand(handler) {
        commandHandler = handler
        return () => {
          if (commandHandler === handler) commandHandler = undefined
        }
      },
    }

    render({
      surface: 'entity',
      bridge: dummyBridge,
      entityBridge,
      epoch,
      conflict: Boolean(conflictMsg),
      notice,
    })
  }

  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (!record(event.data) || typeof event.data.type !== 'string') return
    const data = event.data as HostEvent
    switch (data.type) {
      case 'entityDocument':
        state = data.state
        conflictMsg = undefined
        busy = false
        pending = undefined
        epoch++
        refresh(data.notice)
        break
      case 'entityAck':
        if (!state) return
        state = {
          ...state,
          version: data.version,
          document: data.document,
          report: data.report,
        }
        conflictMsg = undefined
        busy = false
        flush()
        if (!busy && !pending) refresh()
        break
      case 'entityConflict':
        busy = false
        pending = undefined
        if (data.state) {
          state = data.state
          epoch++
        }
        conflictMsg = data.notice ?? '当前页首格式复杂或文件已变更，请切换到源码核对。'
        refresh(conflictMsg)
        break
      case 'returnOrigin':
        if (state) {
          state = { ...state, returnOrigin: data.origin }
          refresh()
        }
        break
      case 'renamePlan': {
        const resolve = pendingRenamePlans.get(data.requestId)
        if (resolve) {
          pendingRenamePlans.delete(data.requestId)
          resolve(data.plan)
        }
        break
      }
      case 'renameResult': {
        const resolve = pendingRenameExecs.get(data.requestId)
        if (state) state = { ...state, canUndoRename: data.canUndo }
        if (resolve) {
          pendingRenameExecs.delete(data.requestId)
          resolve({ ok: data.ok, message: data.message, canUndo: data.canUndo })
        }
        refresh(data.message)
        break
      }
      case 'undoRenameResult':
        if (state) state = { ...state, canUndoRename: data.canUndo }
        refresh(data.message)
        break
      case 'chapterCommand':
        commandHandler?.(data.command)
        break
      case 'notice':
        refresh(data.text)
        break
    }
  })

  window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      actions.push('save')
      flush()
    }
  })

  ide.postMessage({ type: 'ready' })
}

function connectLedgerSurface(ide: IDE, render: (session: Session) => void) {
  let state: LedgerDocumentState | undefined
  let conflictMsg: string | undefined
  let epoch = 0
  let busy = false
  let pending: ForeshadowingItem[] | undefined
  type LedgerAction = 'save' | 'source' | 'undo' | 'redo' | 'openOutline'
  const actions: LedgerAction[] = []
  let commandHandler: ((command: ChapterCommand) => void) | undefined

  const flush = () => {
    if (busy || !state) return
    if (pending) {
      busy = true
      const items = pending
      pending = undefined
      ide.postMessage({ type: 'ledgerUpdate', version: state.version, items })
    } else {
      for (const action of actions.splice(0)) {
        ide.postMessage({ type: action })
      }
    }
  }

  const dummyBridge = createBrowserBridge('novel')

  const refresh = (notice?: string) => {
    if (!state) return
    const cur = state
    const ledgerBridge: LedgerBridge = {
      native: true,
      document: cur.document,
      chapters: cur.chapters,
      conflict: conflictMsg,
      saveItems(items) {
        conflictMsg = undefined
        pending = items
        flush()
        return true
      },
      saveFile() {
        actions.push('save')
        flush()
      },
      reload() {
        conflictMsg = undefined
        busy = false
        pending = undefined
        actions.length = 0
        ide.postMessage({ type: 'reload' })
      },
      openSource() {
        actions.push('source')
        flush()
      },
      openOutline() {
        actions.push('openOutline')
        flush()
      },
      jump(target) {
        ide.postMessage({
          type: 'jump',
          id: target.id,
          sourcePath: target.sourcePath,
          line: target.line,
          fromOffset: target.fromOffset,
          toOffset: target.toOffset,
        })
      },
      onCommand(handler) {
        commandHandler = handler
        return () => {
          if (commandHandler === handler) commandHandler = undefined
        }
      },
    }

    render({
      surface: 'ledger',
      bridge: dummyBridge,
      ledgerBridge,
      epoch,
      conflict: Boolean(conflictMsg),
      notice,
    })
  }

  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (!record(event.data) || typeof event.data.type !== 'string') return
    const data = event.data as HostEvent
    switch (data.type) {
      case 'ledgerDocument':
        state = data.state
        conflictMsg = undefined
        busy = false
        pending = undefined
        epoch++
        refresh(data.notice)
        break
      case 'ledgerAck':
        if (!state) return
        state = { ...state, version: data.version, document: data.document }
        conflictMsg = undefined
        busy = false
        flush()
        if (!busy && !pending) refresh()
        break
      case 'ledgerConflict':
        busy = false
        pending = undefined
        if (data.state) {
          state = data.state
          epoch++
        }
        conflictMsg = data.notice ?? '当前伏笔台账格式复杂或已在外部变动，请切换到源码核对。'
        refresh(conflictMsg)
        break
      case 'chapterCommand':
        commandHandler?.(data.command)
        break
      case 'notice':
        refresh(data.text)
        break
    }
  })

  window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      actions.push('save')
      flush()
    }
  })

  ide.postMessage({ type: 'ready' })
}

function connectOutlineSurface(ide: IDE, render: (session: Session) => void) {
  let state: OutlineState | undefined
  let epoch = 0
  const dummyBridge = createBrowserBridge('novel')

  const refresh = (notice?: string) => {
    if (!state) return
    const cur = state
    const outlineBridge: OutlineBridge = {
      native: true,
      bookTitle: cur.bookTitle,
      rows: cur.rows,
      entriesCount: cur.entriesCount,
      reload() {
        ide.postMessage({ type: 'reload' })
      },
      openLedger() {
        ide.postMessage({ type: 'openLedger' })
      },
      jump(target) {
        ide.postMessage({
          type: 'jump',
          id: target.id,
          sourcePath: target.sourcePath,
          line: target.line,
          fromOffset: target.fromOffset,
          toOffset: target.toOffset,
        })
      },
      updateChapter(patchMeta) {
        ide.postMessage({ type: 'outlineUpdateChapter', ...patchMeta })
        return true
      },
    }

    render({
      surface: 'outline',
      bridge: dummyBridge,
      outlineBridge,
      epoch,
      conflict: false,
      notice,
    })
  }

  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (!record(event.data) || typeof event.data.type !== 'string') return
    const data = event.data as HostEvent
    if (data.type === 'outlineState') {
      state = data.state
      epoch++
      refresh(data.notice)
    } else if (data.type === 'notice') {
      refresh(data.text)
    }
  })

  ide.postMessage({ type: 'ready' })
}

function connectDataSurface(ide: IDE, render: (session: Session) => void) {
  let state: DataWorkbenchState | undefined
  let epoch = 0
  const dummyBridge = createBrowserBridge('scholarly')

  const refresh = (notice?: string) => {
    if (!state) return
    const cur = state
    const dataBridge: DataBridge = {
      native: true,
      model: cur.model,
      filterFile: cur.filterFile,
      reload() {
        ide.postMessage({ type: 'reload' })
      },
      openSource: cur.filterFile
        ? () => {
            ide.postMessage({ type: 'source' })
          }
        : undefined,
      openAllData: cur.filterFile
        ? () => {
            ide.postMessage({ type: 'openDataWorkbench' })
          }
        : undefined,
      openOutline() {
        ide.postMessage({ type: 'openOutline' })
      },
      openLedger() {
        ide.postMessage({ type: 'openLedger' })
      },
      openFile(filePath) {
        ide.postMessage({ type: 'openFile', path: filePath })
      },
      jump(target) {
        ide.postMessage({
          type: 'jump',
          id: target.id,
          sourcePath: target.sourcePath,
          line: target.line,
          fromOffset: target.fromOffset,
          toOffset: target.toOffset,
        })
      },
      syncUsage(usage) {
        ide.postMessage({ type: 'syncDataUsage', ...usage })
        return { ok: true, message: '正在同步正文数值…' }
      },
    }
    render({
      surface: 'data',
      bridge: dummyBridge,
      dataBridge,
      epoch,
      conflict: false,
      notice,
    })
  }

  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (!record(event.data) || typeof event.data.type !== 'string') return
    const data = event.data as HostEvent
    if (data.type === 'dataWorkbenchState') {
      state = data.state
      epoch++
      refresh(data.notice)
    } else if (data.type === 'notice') {
      refresh(data.text)
    }
  })

  ide.postMessage({ type: 'ready' })
}

function connectSetupSurface(ide: IDE, render: (session: Session) => void) {
  const bridge = createBrowserBridge('novel')
  let epoch = 0
  // A host welcome page can open its assistant over the initial setup. Stop
  // observing as soon as the author uses this page, even before the first resize.
  const entry = new AbortController()
  const options = { signal: entry.signal, capture: true }
  for (const event of ['pointerdown', 'keydown', 'wheel', 'focusin', 'pagehide']) {
    window.addEventListener(event, () => entry.abort(), options)
  }
  let width = window.innerWidth
  window.addEventListener('resize', () => {
    if (window.innerWidth < width) {
      entry.abort()
      ide.postMessage({ type: 'setupNarrowed' })
    }
    width = window.innerWidth
  }, options)
  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    const data = event.data
    if (!record(data) || data.type !== 'setupState' || !isSetupState(data.state)) return
    render({
      bridge, surface: 'setup', conflict: false, epoch: ++epoch,
      setupBridge: { native: true, state: data.state, send: m => ide.postMessage(m) },
      notice: typeof data.notice === 'string' ? data.notice : undefined,
    })
  })
  ide.postMessage({ type: 'ready' })
}

function connectBookshelfSurface(ide: IDE, render: (session: Session) => void) {
  let state: BookshelfState | undefined
  let epoch = 0
  const dummyBridge = createBrowserBridge('novel')

  const refresh = (notice?: string) => {
    if (!state) return
    const bookshelfBridge: BookshelfBridge = {
      openSetup() { ide.postMessage({ type: 'openSetup' }) },
      native: true,
      state,
      reload() {
        ide.postMessage({ type: 'reload' })
      },
      perform(action, target) {
        ide.postMessage({
          type: 'bookshelfAction',
          action,
          bookKey: target?.bookKey,
          rootPath: target?.rootPath,
        })
      },
    }
    render({
      surface: 'bookshelf',
      bridge: dummyBridge,
      bookshelfBridge,
      epoch,
      conflict: false,
      notice,
    })
  }

  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (!record(event.data) || typeof event.data.type !== 'string') return
    const data = event.data as HostEvent
    if (data.type === 'bookshelfState') {
      state = data.state
      epoch++
      refresh(data.notice)
    } else if (data.type === 'notice') {
      refresh(data.text)
    }
  })

  ide.postMessage({ type: 'ready' })
}

export function historyShortcut(event: Pick<KeyboardEvent,'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>) {
  if ((!event.ctrlKey && !event.metaKey) || event.altKey) return
  const key = event.key.toLowerCase()
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo'
  if (key === 'y' && !event.shiftKey) return 'redo'
}

// The host also forwards bubbling webview shortcuts to the text document. Preserve
// native field undo, without dispatching the same keystroke to the manuscript.
function keepFieldHistoryLocal(event: KeyboardEvent) {
  if (!historyShortcut(event) || !(event.target instanceof Element)) return
  const target = event.target
  if (target.closest('.ProseMirror')) return
  if (target.closest('input,textarea,select,[contenteditable="true"]')) {
    event.stopPropagation()
  } else if (target.closest('dialog,.assistant-pane,.chapter-find')) {
    event.stopPropagation()
    event.preventDefault()
  }
}

export function connect(render: (session: Session) => void) {
  if (typeof acquireVsCodeApi !== 'function') {
    let preset: DemoPreset = 'novel'
    let epoch = 0
    const mountPreview = (next: DemoPreset, notice?: string) => {
      preset = next
      epoch++
      const bridge = createBrowserBridge(preset, (target) => {
        mountPreview(
          target,
          target === 'scholarly'
            ? '已切换至学术考据示例（康德原典多版本 + 钙钛矿模拟实盘校验）'
            : '已切换至长篇小说示例（青云问道）',
        )
      })
      render({ surface: 'chapter', bridge, epoch, conflict: false, notice })
    }
    mountPreview('novel')
    return
  }

  const ide = acquireVsCodeApi()
  window.addEventListener('keydown', keepFieldHistoryLocal, true)
  const surface = detectSurface()
  if (surface === 'setup') {
    connectSetupSurface(ide, render)
    return
  }
  if (surface === 'entity') {
    connectEntitySurface(ide, render)
    return
  }
  if (surface === 'ledger') {
    connectLedgerSurface(ide, render)
    return
  }
  if (surface === 'outline') {
    connectOutlineSurface(ide, render)
    return
  }
  if (surface === 'data') {
    connectDataSurface(ide, render)
    return
  }
  if (surface === 'bookshelf') {
    connectBookshelfSurface(ide, render)
    return
  }

  const localLinter = new IncrementalChapterLinter()
  let state: DocumentState | undefined
  let syncedBaseline: { lines: string[]; title: string; beat: string; version: number } | undefined
  let localDraft: { lines: string[]; title: string; beat: string } | undefined
  let conflictState: ConflictState | undefined
  let writeFailed = false
  let epoch = 0
  let conflict = false
  let busy = false
  let pending: { lines: string[]; title?: string; beat?: string; manual?:boolean } | undefined
  let recoveryTimer = 0
  let sessionTimer = 0
  type Action =
    | 'save'
    | 'source'
    | 'undo'
    | 'redo'
    | 'snapshot'
    | 'clearBaseline'
    | 'clearRecovery'
    | 'navigateBack'
    | 'openLedger'
    | 'openOutline'
    | 'openDataWorkbench'
    | 'openBookshelf'
    | 'openSetup'
    | 'openTickets'
    | 'createCard'
    | 'restoreViews'
    | 'undoRename'
  const actions: (
    | Action
    | Extract<ViewEvent, { type: 'task' }>
    | Extract<ViewEvent, { type: 'handoffAssistant' }>
    | Extract<ViewEvent, { type: 'completeTask' }>
  )[] = []
  let nextTask = 0
  let task: { requestId: number; resolve(outcome: TaskSubmitOutcome): void; reject(): void } | undefined
  let nextHandoff = 0
  const readings = new Map<
    number,
    {
      action: ReadingRequest['action']
      resolve: (result: ReadingResult) => void
      timer: ReturnType<typeof setTimeout>
    }
  >()
  let nextReading = 0
  let traceHint:((hint?:TraceHint)=>void)|undefined
  let nextInsight=0
  const insights=new Map<number,{kind:'evidence'|'style'; finish(value?:unknown):void}>()
  const askInsight=(kind:'evidence'|'style',version:number,request:Extract<ViewEvent,{type:'evidence'|'style'}>['request'])=>
    new Promise<unknown>(resolve=>{
      if (request.action!=='cancel' && (conflict || busy || pending || writeFailed)) return resolve(undefined)
      const requestId=++nextInsight
      const timer=setTimeout(()=>{
        insights.delete(requestId)
        if (request.action==='audit') {
          ide.postMessage({type:'evidence',requestId:++nextInsight,version,request:{action:'cancel',session:request.session}})
        }
        resolve(undefined)
      },request.action==='audit'?1200000:30000)
      insights.set(requestId,{kind,finish(value) {
        clearTimeout(timer)
        insights.delete(requestId)
        resolve(state?.version===version && !conflict && !writeFailed && !pending && !busy?value:undefined)
      }})
      if (kind==='evidence' && 'action' in request && !('location' in request)) {
        ide.postMessage({type:'evidence',requestId,version,request})
      } else if ('location' in request) ide.postMessage({type:'style',requestId,version,request})
    })
  const settleReadings = () => {
    for(const item of insights.values()) item.finish()
    traceHint?.()
    for (const [id, entry] of readings) {
      clearTimeout(entry.timer)
      readings.delete(id)
      entry.resolve({ status: entry.action === 'apply' || entry.action === 'undo' ? 'unknown' : 'offline' })
    }
  }
  let handoff: { requestId: number; resolve(outcome: HandoffResult): void; reject(): void } | undefined
  let nextRefQuery = 0
  const pendingRefQueries = new Map<number, (report: EntryReferenceReport) => void>()
  let nextRenameReq = 0
  const pendingRenamePlans = new Map<number, (plan: RenamePlan) => void>()
  const pendingRenameExecs = new Map<number, (res: RenameExecuteOutcome) => void>()

  const abortTask = () => {
    for (let i = actions.length - 1; i >= 0; i--) {
      const action = actions[i]
      if (typeof action === 'object' && action.type !== 'completeTask') actions.splice(i, 1)
    }
    task?.reject()
    task = undefined
    handoff?.reject()
    handoff = undefined
  }

  const scheduleRecoverySave = (draft: { lines: string[]; title: string; beat: string }) => {
    clearTimeout(recoveryTimer)
    recoveryTimer = window.setTimeout(() => {
      ide.postMessage({
        type: 'saveRecovery',
        lines: draft.lines,
        title: draft.title,
        beat: draft.beat,
      })
    }, 350)
  }

  const flush = () => {
    if (busy || !state || conflict) return
    if (pending) {
      busy = true
      ide.postMessage({
        type: 'update',
        version: state.version,
        manual:pending.manual,
        lines: pending.lines,
        title: pending.title,
        beat: pending.beat,
        sourcePath: state.chapter.sourcePath,
        branch: state.rawBranch,
      })
      pending = undefined
    } else {
      for (const action of actions.splice(0)) {
        if (typeof action === 'string') ide.postMessage({ type: action })
        else if (action.type === 'completeTask') ide.postMessage(action)
        else ide.postMessage({ ...action, version: state.version })
      }
    }
  }

  function handleConcurrentExternal(incoming: DocumentState) {
    clearTimeout(recoveryTimer)
    if (!state) {
      state = incoming
      syncedBaseline = {
        lines: [...incoming.chapter.paragraphs],
        title: incoming.chapter.title,
        beat: incoming.chapter.beat,
        version: incoming.version,
      }
      epoch++
      refresh()
      return
    }

    if (incoming.chapter.sourcePath !== state.chapter.sourcePath || incoming.rawBranch !== state.rawBranch) {
      busy = false
      conflict = true
      writeFailed = false
      conflictState = undefined
      pending = undefined
      actions.length = 0
      refresh('章节或剧情线已切换，请导出本地稿并重新载入')
      return
    }
    writeFailed = false
    const base = syncedBaseline ?? {
      lines: [...state.chapter.paragraphs],
      title: state.chapter.title,
      beat: state.chapter.beat,
      version: state.version,
    }
    const local = localDraft ?? {
      lines: [...state.chapter.paragraphs],
      title: state.chapter.title,
      beat: state.chapter.beat,
    }
    const external = incoming

    const merge = mergeThreeWayParagraphs(base.lines, local.lines, external.chapter.paragraphs)
    const metaMerge = mergeThreeWayMeta(base, local, {
      title: external.chapter.title,
      beat: external.chapter.beat,
    })

    if (merge.conflicts.length === 0 && !metaMerge.titleConflict && !metaMerge.beatConflict) {
      state = {
        ...external,
        chapter: {
          ...external.chapter,
          paragraphs: merge.mergedParagraphs,
          title: metaMerge.title,
          beat: metaMerge.beat,
        },
      }
      syncedBaseline = {
        lines: [...external.chapter.paragraphs],
        title: external.chapter.title,
        beat: external.chapter.beat,
        version: external.version,
      }
      localDraft = {
        lines: merge.mergedParagraphs,
        title: metaMerge.title,
        beat: metaMerge.beat,
      }
      conflict = false
      conflictState = undefined
      busy = false
      pending = {
        lines: merge.mergedParagraphs,
        title: metaMerge.title !== external.chapter.title ? metaMerge.title : undefined,
        beat: metaMerge.beat !== external.chapter.beat ? metaMerge.beat : undefined,
      }
      epoch++
      flush()
      refresh('检测到外部并行修改，已自动无冲突合并（本地与外部改动均已保留）')
      return
    }

    conflict = true
    busy = false
    pending = undefined
    conflictState = { base, local, external, merge, metaMerge }
    ide.postMessage({
      type: 'saveRecovery',
      lines: local.lines,
      title: local.title,
      beat: local.beat,
    })
    refresh(`检测到 ${merge.conflicts.length} 处同段并发冲突，已保留基线、本地稿与外部新稿`)
  }

  let loadingBook = false
  let chapterCommand: ((command: ChapterCommand, taskId?: string) => void) | undefined
  let pendingTaskId: string | undefined
  let onTaskData: (() => void) | undefined
  for (const kind of ['compositionstart', 'compositionend'] as const) {
    window.addEventListener(kind, event => {
      if (event.target instanceof Element && event.target.closest('.ProseMirror')) {
        ide.postMessage({ type: 'composition', active: kind === 'compositionstart' })
      }
    }, true)
  }
  let pendingJump: SessionJump | undefined

  function refresh(notice?: string) {
    if (!state) return
    const doc = state
    const bridge: HostBridge = {
      native: true,
      example: doc.example,
      currentBranch: doc.currentBranch ?? '主线',
      agentAvailable:doc.agentAvailable,
      modelAvailable:doc.modelAvailable,
      author: doc.author,
      subscriptionAvailable: doc.subscriptionAvailable,
      openSetup() { actions.push('openSetup'); flush() },
      openBookshelf() { actions.push('openBookshelf'); flush() },
      openTickets() { actions.push('openTickets'); flush() },
      createCard() { actions.push('createCard'); flush() },
      restoreViews() { actions.push('restoreViews'); flush() },
      rawBranch: doc.rawBranch,
      styleGuide: doc.styleGuide,
      entries: doc.entries,
      foreshadowingItems: doc.foreshadowingItems,
      chapterTimes: doc.chapterTimes,
      activeTask: doc.activeTask,
      get tasks() { return doc.tasks ?? [] },
      onTaskData(handler) {
        onTaskData = handler
        return () => { if (onTaskData === handler) onTaskData = undefined }
      },
      canUndoRename: doc.canUndoRename,
      canUndo: doc.canUndo,
      canRedo: doc.canRedo,
      agentActivity: doc.agentActivity,
      recovery: doc.recovery,
      returnOrigin: doc.returnOrigin,
      conflictState,
      retryWrite: writeFailed ? () => {
        if (!writeFailed || !localDraft || state !== doc) return
        pending = { ...localDraft }
        writeFailed = false
        conflict = false
        flush()
        refresh('正在重新同步本地稿')
      } : undefined,
      resolveConflict(lines, title, beat) {
        if (!conflictState) return
        const ext = conflictState.external
        const nextTitle = title ?? ext.chapter.title
        const nextBeat = beat ?? ext.chapter.beat
        state = {
          ...ext,
          chapter: {
            ...ext.chapter,
            paragraphs: lines,
            title: nextTitle,
            beat: nextBeat,
          },
        }
        syncedBaseline = {
          lines: [...ext.chapter.paragraphs],
          title: ext.chapter.title,
          beat: ext.chapter.beat,
          version: ext.version,
        }
        localDraft = { lines: [...lines], title: nextTitle, beat: nextBeat }
        conflict = false
        conflictState = undefined
        busy = false
        pending = {
          lines,
          title: nextTitle !== ext.chapter.title ? nextTitle : undefined,
          beat: nextBeat !== ext.chapter.beat ? nextBeat : undefined,
        }
        epoch++
        flush()
        refresh('已应用冲突合并结果，保留未改动元数据与格式')
      },
      clearRecovery() {
        clearTimeout(recoveryTimer)
        doc.recovery = undefined
        actions.push('clearRecovery')
        flush()
        refresh()
      },
      loadSession(chapterId) {
        return doc.chapter.id === chapterId ? doc.session : undefined
      },
      saveSession(chapterId, snapshot: ChapterWorkspaceSnapshot) {
        if (doc.chapter.id !== chapterId) return
        doc.session = snapshot
        clearTimeout(sessionTimer)
        sessionTimer = window.setTimeout(() => {
          ide.postMessage({ type: 'session', session: snapshot })
        }, 200)
      },
      diagnostics: (ch) =>
        ch.paragraphs === doc.chapter.paragraphs && doc.diagnostics
          ? doc.diagnostics
          : localLinter.lint(ch, doc.entries),
      baseline: () => doc.baseline,
      parallelSources: () => doc.parallelSources ?? [],
      allChapters: () =>
        doc.allChapters?.map((ch) => (ch.sourcePath === doc.chapter.sourcePath && ch.id === doc.chapter.id ? doc.chapter : ch)) ?? [doc.chapter],
      queryReferences(entryIndex) {
        return new Promise<EntryReferenceReport>((resolve) => {
          const requestId = ++nextRefQuery
          const item = doc.entries[entryIndex]
          pendingRefQueries.set(requestId, resolve)
          ide.postMessage({
            type: 'queryReferences',
            requestId,
            entryIndex,
            entryKey: item ? entryUniqueKey(item, entryIndex) : undefined,
          })
        })
      },
      registerForeshadowing(payload) {
        ide.postMessage({ type: 'registerForeshadowing', ...payload })
        return { ok: true, message: '正在写入伏笔台账…' }
      },
      openLedger() {
        actions.push('openLedger')
        flush()
      },
      openOutline() {
        actions.push('openOutline')
        flush()
      },
      openDataWorkbench() {
        actions.push('openDataWorkbench')
        flush()
      },
      planRename(entryIndex, newName) {
        return new Promise<RenamePlan>((resolve) => {
          const requestId = ++nextRenameReq
          pendingRenamePlans.set(requestId, resolve)
          ide.postMessage({ type: 'planRename', requestId, entryIndex, newName })
        })
      },
      executeRename(entryIndex, newName, selectedIds) {
        return new Promise<RenameExecuteOutcome>((resolve) => {
          const requestId = ++nextRenameReq
          pendingRenameExecs.set(requestId, resolve)
          ide.postMessage({ type: 'executeRename', requestId, entryIndex, newName, selectedIds })
        })
      },
      undoRename() {
        actions.push('undoRename')
        flush()
        return { ok: true, message: '正在撤销上次全书改名…', canUndo: false }
      },
      importTaskResult(taskId, importedText, note) {
        ide.postMessage({
          type: 'importTaskResult',
          taskId,
          importedText,
          note,
          expectedSourcePath: doc.chapter.sourcePath,
          expectedBranch: doc.rawBranch,
        })
        return { ok: true, message: '正在登记工单回执…' }
      },
      completeTask(taskId, receiptVersion) {
        actions.push({
          type: 'completeTask',
          receiptVersion,
          taskId,
          expectedSourcePath: doc.chapter.sourcePath,
          expectedBranch: doc.rawBranch,
        })
        flush()
      },
      withdrawTask(taskId, receiptVersion) {
        if (!doc.chapter.sourcePath || !doc.rawBranch) return
        ide.postMessage({
          type:'withdrawTask', taskId, receiptVersion,
          expectedSourcePath:doc.chapter.sourcePath, expectedBranch:doc.rawBranch,
        })
      },
      failTask(taskId, errorMessage) {
        ide.postMessage({
          type: 'failTask',
          taskId,
          errorMessage,
          expectedSourcePath: doc.chapter.sourcePath,
          expectedBranch: doc.rawBranch,
        })
      },
      loadingBook,
      loadBook() {
        if (!loadingBook) {
          loadingBook = true
          refresh()
          ide.postMessage({ type: 'book' })
        }
      },
      jump(target, origin) {
        ide.postMessage({
          type: 'jump',
          reviseQuote:target.reviseQuote,
          id: target.id,
          sourcePath: target.sourcePath,
          line: target.line,
          fromOffset: target.fromOffset,
          toOffset: target.toOffset,
          origin,
        })
      },
      navigateBack() {
        actions.push('navigateBack')
        flush()
      },
      chapters: () => [doc.chapter],
      save(ch,origin) {
        if (conflict) return false
        const linesChanged = ch.paragraphs !== doc.chapter.paragraphs
        const metaChanged = ch.title !== doc.chapter.title || ch.beat !== doc.chapter.beat
        doc.chapter = ch
        if (linesChanged || metaChanged) {
          doc.canUndo = true
          doc.canRedo = false
          localDraft = { lines: [...ch.paragraphs], title: ch.title, beat: ch.beat }
          scheduleRecoverySave(localDraft)
          pending = {
            lines: ch.paragraphs,
            manual:origin==='manual' && (!pending || pending.manual===true),
            title: metaChanged ? ch.title : pending?.title,
            beat: metaChanged ? ch.beat : pending?.beat,
          }
          flush()
        }
        return true
      },
      onChapterCommand(handler) {
        chapterCommand = handler
        if (pendingTaskId) {
          const id = pendingTaskId
          pendingTaskId = undefined
          handler('chapterTasks', id)
        }
        return () => {
          if (chapterCommand === handler) chapterCommand = undefined
        }
      },
      openSource() {
        actions.push('source')
        flush()
      },
      openDefinition(index, origin) {
        const item = doc.entries[index]
        if (item) {
          ide.postMessage({
            type: 'definition',
            index,
            name: item.name,
            sourcePath: item.sourcePath,
            origin,
          })
        }
      },
      openFile(filePath) {
        ide.postMessage({ type: 'openFile', path: filePath })
      },
      takeSnapshot() {
        actions.push('snapshot')
        flush()
      },
      clearBaseline() {
        doc.baseline = undefined
        actions.push('clearBaseline')
        flush()
      },
      submitTask(markdownText, copy) {
        return new Promise<TaskSubmitOutcome>((resolve, reject) => {
          if (conflict || task) {
            reject()
            return
          }
          const requestId = ++nextTask
          task = { requestId, resolve, reject }
          actions.push({ type: 'task', requestId, version: doc.version, markdown: markdownText, copy })
          flush()
        })
      },
      revealAgent() {
        ide.postMessage({ type: 'revealAgent' })
        return true
      },
      async evidence(request) {
        const result=await askInsight('evidence',doc.version,request)
        return isEvidenceResult(result)?result:{status:'stale',message:'原文正在同步或核对已中断，请稍后重新查找。'}
      },
      async style(request) {
        const result=await askInsight('style',doc.version,request)
        return isStyleResult(result)?result:undefined
      },
      onTraceHint(handler) {
        traceHint=handler
        return ()=>{if(traceHint===handler) traceHint=undefined}
      },
      reading(request) {
        return new Promise<ReadingResult>(resolve => {
          if (conflict || busy || pending || writeFailed) return resolve({ status:'stale' })
          const requestId = ++nextReading
          const timer = setTimeout(() => {
            readings.delete(requestId)
            resolve({ status:request.action === 'apply' || request.action === 'undo' ? 'unknown' : 'offline' })
          },15000)
          readings.set(requestId, {
            action: request.action,
            timer,
            resolve: (result) => {
              clearTimeout(timer)
              resolve(result)
            },
          })
          ide.postMessage({ type:'reading', requestId, request })
        })
      },
      handoffAssistant(req) {
        return new Promise<HandoffResult>((resolve, reject) => {
          if (conflict || handoff) {
            reject()
            return
          }
          const requestId = ++nextHandoff
          handoff = { requestId, resolve, reject }
          actions.push({
            type: 'handoffAssistant',
            requestId,
            version: doc.version,
            ...req,
          })
          flush()
        })
      },
      history(op) {
        actions.push(op)
        flush()
      },
      reload() {
        abortTask()
        settleReadings()
        writeFailed = false
        clearTimeout(recoveryTimer)
        busy = false
        pending = undefined
        localDraft = undefined
        conflict = false
        conflictState = undefined
        actions.length = 0
        ide.postMessage({ type: 'reload' })
      },
      configure(prefs) {
        ide.setState(prefs)
        return true
      },
      preferences() {
        return chapterPreferences(doc.author, ide.getState())
      },
      copy: async (text) => ide.postMessage({ type: 'copy', text }),
      download: (name, text) => ide.postMessage({ type: 'download', name, text }),
    }
    if (conflict) abortTask()
    render({ surface: 'chapter', bridge, epoch, conflict, notice, jump: pendingJump })
    pendingJump = undefined
  }

  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (!record(event.data) || typeof event.data.type !== 'string') return
    const data = event.data as HostEvent
    switch (data.type) {
      case 'authorDefaults':
        if (state) {
          state.author = data.author
          refresh()
        }
        break
      case 'evidenceResult':
      case 'styleResult': {
        const item=insights.get(data.requestId)
        if(item && item.kind+'Result'===data.type) item.finish(data.result)
        break
      }
      case 'traceHint':
        if (!data.hint) traceHint?.()
        else if (state && !busy && !pending && !conflict && data.hint.version===state.version &&
          typeof data.hint.text==='string' && isTraceRequest(data.hint.request)) traceHint?.(data.hint)
        break
      case 'readingResult':
        if (isReadingResult(data.result)) {
          const entry = readings.get(data.requestId)
          if (entry) {
            readings.delete(data.requestId)
            entry.resolve(data.result)
          }
        }
        break
      case 'book':
        loadingBook = false
        if (state) {
          state.allChapters = data.chapters
          refresh()
        }
        break
      case 'references': {
        const resolve = pendingRefQueries.get(data.requestId)
        if (resolve) {
          pendingRefQueries.delete(data.requestId)
          resolve(data.report)
        }
        break
      }
      case 'chapterCommand':
        if (!chapterCommand && data.command === 'chapterTasks') pendingTaskId = data.taskId
        else chapterCommand?.(data.command, data.taskId)
        break
      case 'jump':
        if (state) {
          if ('returnOrigin' in data) state.returnOrigin = data.returnOrigin
          pendingJump = {
            chapterId: state.chapter.id,
            line: data.line,
            reviseQuote:data.reviseQuote,
            fromOffset: data.fromOffset,
            toOffset: data.toOffset,
          }
          refresh()
        }
        break
      case 'returnOrigin':
        if (state) {
          state.returnOrigin = data.origin
          refresh()
        }
        break
      case 'agentActivity':
        if (state) {
          state.agentActivity = data.activity
          refresh()
        }
        break
      case 'tasks':
        if (state) {
          state.tasks = data.tasks
          // A receipt changes no document state. Keep the current editor,
          // pending input and navigation handlers alive across the update.
          if (onTaskData) onTaskData()
          else refresh()
        }
        break
      case 'renamePlan': {
        const resolve = pendingRenamePlans.get(data.requestId)
        if (resolve) {
          pendingRenamePlans.delete(data.requestId)
          resolve(data.plan)
        }
        break
      }
      case 'renameResult': {
        const resolve = pendingRenameExecs.get(data.requestId)
        if (state) state.canUndoRename = data.canUndo
        if (resolve) {
          pendingRenameExecs.delete(data.requestId)
          resolve({ ok: data.ok, message: data.message, canUndo: data.canUndo })
        }
        refresh(data.message)
        break
      }
      case 'undoRenameResult':
        if (state) state.canUndoRename = data.canUndo
        refresh(data.message)
        break
      case 'taskResult':
        if (!task || task.requestId !== data.requestId) return
        if (state && data.activeTask) state.activeTask = data.activeTask
        if (data.ok)
          task.resolve({
            saved: data.saved,
            archivedPath: data.archivedPath,
            taskPath: data.taskPath,
            copyFailed: data.copyFailed,
          })
        else task?.reject()
        task = undefined
        if (state && data.activeTask) refresh()
        break
      case 'handoffResult':
        if (!handoff || handoff.requestId !== data.requestId) return
        if (state && data.activeTask) state.activeTask = data.activeTask
        if (data.ok || data.notice) {
          handoff.resolve({
            ok: data.ok,
            notice:data.notice,
            saved: data.saved,
            taskId: data.taskId,
            ticket: data.ticket,
            taskPath: data.taskPath,
            command: data.command,
            sidebarOpened: data.sidebarOpened,
            sidebarCommand: data.sidebarCommand,
            copyFailed: data.copyFailed,
            archivedPath: data.archivedPath,
            activeTask: data.activeTask,
          })
        } else {
          handoff.reject()
        }
        handoff = undefined
        if (state && data.activeTask) refresh()
        break
      case 'document':
        clearTimeout(recoveryTimer)
        if (busy || pending || conflict) {
          handleConcurrentExternal(data.state)
          return
        }
        loadingBook = false
        state = data.state
        syncedBaseline = {
          lines: [...data.state.chapter.paragraphs],
          title: data.state.chapter.title,
          beat: data.state.chapter.beat,
          version: data.state.version,
        }
        localDraft = undefined
        conflictState = undefined
        epoch++
        refresh(data.notice)
        break
      case 'ack':
        if (!state || !busy) return
        state.version = data.version
        if (data.diagnostics) state.diagnostics = data.diagnostics
        if (data.canUndo !== undefined) state.canUndo = data.canUndo
        if (data.canRedo !== undefined) state.canRedo = data.canRedo
        busy = false
        if (!pending) {
          clearTimeout(recoveryTimer)
          syncedBaseline = {
            lines: [...state.chapter.paragraphs],
            title: state.chapter.title,
            beat: state.chapter.beat,
            version: data.version,
          }
          localDraft = undefined
        }
        flush()
        if (!busy && !pending) refresh()
        break
      case 'historyState':
        if (state) {
          state.canUndo = data.canUndo
          state.canRedo = data.canRedo
          refresh()
        }
        break
      case 'entries':
        if (state) {
          state.entries = data.entries
          if (data.diagnostics) state.diagnostics = data.diagnostics
          refresh()
        }
        break
      case 'conflict':
        // A rejected edit with an unchanged document must not trigger an automatic merge/write loop.
        if (busy && localDraft && state && data.state && data.state.version === state.version &&
            data.state.chapter.sourcePath === state.chapter.sourcePath && data.state.rawBranch === state.rawBranch) {
          busy = false
          conflict = true
          writeFailed = true
          pending = undefined
          scheduleRecoverySave(localDraft)
          refresh('写入失败，已保留合并结果，请重试')
        } else if (data.state) {
          handleConcurrentExternal(data.state)
        } else {
          clearTimeout(recoveryTimer)
          actions.length = 0
          settleReadings()
          writeFailed = false
          conflictState = undefined
          conflict = true
          busy = false
          pending = undefined
          refresh()
        }
        break
      case 'notice':
        refresh(data.text)
        break
    }
  })

  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && state?.session) {
      clearTimeout(sessionTimer)
      ide.postMessage({ type: 'session', session: state.session })
    }
  })

  window.addEventListener('pagehide', () => {
    if (state?.session) {
      clearTimeout(sessionTimer)
      ide.postMessage({ type: 'session', session: state.session })
    }
  })

  window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      actions.push('save')
      flush()
    }
  })

  ide.postMessage({ type: 'ready' })
}
