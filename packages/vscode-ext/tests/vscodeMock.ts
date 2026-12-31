import { mock } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'

export type FakeUri = {
  scheme: string
  path: string
  fsPath: string
  toString(): string
  with(change: { path?: string }): FakeUri
}

export class FakeUriClass {
  scheme = 'file'
  path: string
  fsPath: string
  constructor(fsPath: string) {
    const resolved = path.resolve(fsPath)
    this.fsPath = resolved
    this.path = '/' + resolved.replace(/\\/g, '/').replace(/^\/+/, '')
  }
  toString(): string {
    return `file://${this.path}`
  }
  with(change: { path?: string }): FakeUri {
    const nextPath = change.path ?? this.path
    const nextFs = path.resolve(nextPath.replace(/^\/([A-Za-z]:)/, '$1'))
    return new FakeUriClass(nextFs)
  }
  static file(fsPath: string): FakeUri {
    return new FakeUriClass(fsPath)
  }
  static joinPath(base: FakeUri, ...segs: string[]): FakeUri {
    return new FakeUriClass(path.join(base.fsPath, ...segs))
  }
}

export function makeFakeUri(fsPath: string): FakeUri {
  return new FakeUriClass(fsPath)
}

export class FakeEmitter<T = void> {
  private listeners: Array<(e: T) => void> = []
  event = (listener: (e: T) => void) => {
    this.listeners.push(listener)
    return {
      dispose: () => {
        this.listeners = this.listeners.filter((l) => l !== listener)
      },
    }
  }
  fire(data: T) {
    for (const l of this.listeners) l(data)
  }
  dispose() {
    this.listeners = []
  }
}

export class FakeTreeItem {
  label: string
  collapsibleState: number
  description?: string
  tooltip?: string
  iconPath?: unknown
  command?: { command: string; title: string; arguments?: unknown[] }
  resourceUri?: FakeUri
  constructor(label: string, collapsibleState = 0) {
    this.label = label
    this.collapsibleState = collapsibleState
  }
}

export class FakeThemeIcon {
  constructor(public id: string) {}
}

export class FakePosition {
  constructor(public line: number, public character: number) {}
}

export class FakeRange {
  constructor(public start: unknown, public end: unknown) {}
}

export type FakeEditOp = { uri: FakeUri; range: FakeRange; text: string }

export class FakeWorkspaceEdit {
  ops: FakeEditOp[] = []
  createFile() {}
  replace(uri: FakeUri, range: FakeRange, text: string) {
    this.ops.push({ uri, range, text })
  }
}

export type FakeTab = { label: string; input?: unknown }

export type FakePanel = {
  viewType: string
  title: string
  active: boolean
  visible: boolean
  posted: unknown[]
  messageHandler?: (msg: unknown) => Promise<void> | void
  webview: {
    html: string
    options: unknown
    onDidReceiveMessage(fn: (msg: unknown) => Promise<void> | void): { dispose(): void }
    postMessage(m: unknown): Promise<boolean>
  }
  reveal(): void
  onDidChangeViewState(): { dispose(): void }
  onDidDispose(fn: () => void): { dispose(): void }
  dispose(): void
}

export type SharedHostState = {
  workspaceFolders: Array<{ uri: FakeUri; name: string }>
  tabGroups: Array<{ tabs: FakeTab[] }>
  executedCommands: Array<{ cmd: string; args: unknown[] }>
  registeredCommands: Map<string, (...args: unknown[]) => unknown>
  availableCommands: string[]
  dirtyTextDocs: Array<{ isDirty: boolean; uri: FakeUri; getText?(): string; version?: number }>
  clipboardWrites: number
  saveResult: () => Promise<boolean>
  warningCalls: Array<{ msg: string; opts?: unknown; items: string[] }>
  errorCalls: string[]
  nextWarningChoice: string | undefined
  statusItems: Array<{
    alignment: number
    priority: number
    text: string
    tooltip?: string
    command?: string
    shown: boolean
    show(): void
    hide(): void
    dispose(): void
  }>
  treeViews: Map<
    string,
    { provider: { getChildren(p?: unknown): Promise<FakeTreeItem[]> }; description?: string; dispose(): void }
  >
  createdPanels: FakePanel[]
  customProviders: Map<
    string,
    { resolveCustomTextEditor(doc: unknown, panel: unknown, token: unknown): Promise<void> | void }
  >
  folderEmitter: FakeEmitter<void>
  openTextDocumentHandler?: (uri: FakeUri) => Promise<unknown>
  applyEditHandler?: (edit: FakeWorkspaceEdit) => Promise<boolean>
  openDialogHandler?: () => Promise<FakeUri[] | undefined>
  shownPicker?: { title: string; items: Array<{ label: string; action?: string }> }
  quickPickHandler?: (items: unknown[], opts?: unknown) => Promise<unknown>
  inputBoxHandler?: (opts?: unknown) => Promise<string | undefined>
  withProgressHandler?: <T>(opts: unknown, task: (progress: unknown, token: { onCancellationRequested(fn: () => void): { dispose(): void } }) => Promise<T>) => Promise<T>
  configValues: Map<string, unknown>
  configChanges?: FakeEmitter<{ affectsConfiguration(section: string): boolean }>
  extModule?: typeof import('../src/extension')
}

const KEY = Symbol.for('novelcraft.test.sharedHostState.v1')
const g = globalThis as Record<symbol, SharedHostState | undefined>

export const hostState: SharedHostState =
  g[KEY] ??
  (g[KEY] = {
    workspaceFolders: [],
    tabGroups: [{ tabs: [] }],
    executedCommands: [],
    registeredCommands: new Map(),
    availableCommands: [],
    dirtyTextDocs: [],
    clipboardWrites: 0,
    saveResult: async () => true,
    warningCalls: [],
    errorCalls: [],
    nextWarningChoice: '在新窗口打开目标书稿（推荐）',
    statusItems: [],
    treeViews: new Map(),
    createdPanels: [],
    customProviders: new Map(),
    folderEmitter: new FakeEmitter<void>(),
    configValues: new Map<string, unknown>(),
  })

let installed = false
export function installSharedVscodeMock() {
  if (installed) return
  installed = true
  mock.module('vscode', () => ({
    Uri: FakeUriClass,
    EventEmitter: FakeEmitter,
    TreeItem: FakeTreeItem,
    ThemeIcon: FakeThemeIcon,
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    ViewColumn: { Active: -1, Beside: -2 },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
    EndOfLine: { LF: 1, CRLF: 2 },
    ProgressLocation: { Notification: 15 },
    QuickPickItemKind: { Separator: -1, Default: 0 },
    TextDocumentChangeReason: { Undo: 1, Redo: 2 },
    FileSystemError: class extends Error {
      code = 'FileNotFound'
    },
    Position: FakePosition,
    Range: FakeRange,
    WorkspaceEdit: FakeWorkspaceEdit,
    env: {
      clipboard: {
        writeText: async () => {
          hostState.clipboardWrites++
        },
      },
    },
    commands: {
      registerCommand: (id: string, fn: (...args: unknown[]) => unknown) => {
        hostState.registeredCommands.set(id, fn)
        return { dispose: () => hostState.registeredCommands.delete(id) }
      },
      executeCommand: async (cmd: string, ...args: unknown[]) => {
        hostState.executedCommands.push({ cmd, args })
      },
      getCommands: async () => [...hostState.availableCommands],
    },
    extensions: {
      all: [
        {
          extensionPath: '',
          packageJSON: {
            contributes: {
              themes: [
                { id: 'Default Dark Modern', label: 'Default Dark Modern', uiTheme: 'vs-dark' },
                { id: 'Solarized Light', label: 'Solarized Light', uiTheme: 'vs' },
                { id: 'Tokyo Night', label: 'Tokyo Night', uiTheme: 'vs-dark' },
              ],
            },
          },
        },
      ],
    },
    workspace: {
      isTrusted: true,
      get onDidChangeConfiguration() { return hostState.configChanges?.event },
      getConfiguration: (section?: string) => ({
        inspect: hostState.configChanges && ((key: string) => ({
          globalValue: hostState.configValues.get(section ? `${section}.${key}` : key),
          defaultValue: key === 'backgroundTicketPolicy' ? 'askEveryTime' : undefined,
        })),
        get: (key: string) => hostState.configValues.get(section ? `${section}.${key}` : key),
        update: async (key: string, value: unknown) => {
          hostState.configValues.set(section ? `${section}.${key}` : key, value)
        },
      }),
      get workspaceFolders() {
        return hostState.workspaceFolders
      },
      get textDocuments() {
        return hostState.dirtyTextDocs
      },
      getWorkspaceFolder: (uri: FakeUri) => {
        if (!uri || typeof uri.scheme !== 'string' || typeof uri.path !== 'string') {
          throw new Error('Invalid Uri passed to getWorkspaceFolder')
        }
        return hostState.workspaceFolders.find((f) => uri.fsPath.toLowerCase().startsWith(f.uri.fsPath.toLowerCase()))
      },
      openTextDocument: async (uri: FakeUri) => {
        if (hostState.openTextDocumentHandler) return hostState.openTextDocumentHandler(uri)
        return hostState.dirtyTextDocs.find((d) => d.uri.fsPath.toLowerCase() === uri.fsPath.toLowerCase())
      },
      applyEdit: async (edit: FakeWorkspaceEdit) => {
        if (hostState.applyEditHandler) return hostState.applyEditHandler(edit)
        return false
      },
      findFiles: async (pattern: string | { baseUri?: FakeUri; base?: FakeUri; pattern: string }) => {
        const fallbackBase = hostState.workspaceFolders[0]?.uri.fsPath
        const base =
          typeof pattern === 'string' ? fallbackBase : pattern.baseUri?.fsPath ?? pattern.base?.fsPath ?? fallbackBase
        if (!base) return []
        const glob = typeof pattern === 'string' ? pattern : pattern.pattern
        const sub = glob.startsWith('entities/') ? 'entities' : glob.startsWith('sources/') ? 'sources' : 'chapters'
        const dir = path.join(base, sub)
        if (!fs.existsSync(dir)) return []
        const files: FakeUri[] = []
        const walk = (d: string) => {
          for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
            const full = path.join(d, ent.name)
            if (ent.isDirectory()) walk(full)
            else if (ent.name.toLowerCase().endsWith('.md')) files.push(makeFakeUri(full))
          }
        }
        walk(dir)
        return files
      },
      fs: {
        readFile: async (uri: FakeUri) => Buffer.from(fs.readFileSync(uri.fsPath, 'utf8'), 'utf8'),
        writeFile: async () => {},
        createDirectory: async () => {},
      },
      createFileSystemWatcher: () => ({
        onDidCreate: () => ({ dispose: () => {} }),
        onDidDelete: () => ({ dispose: () => {} }),
        onDidChange: () => ({ dispose: () => {} }),
        dispose: () => {},
      }),
      onDidChangeWorkspaceFolders: hostState.folderEmitter.event,
      onDidSaveTextDocument: () => ({ dispose: () => {} }),
      onDidChangeTextDocument: () => ({ dispose: () => {} }),
      onDidCloseTextDocument: () => ({ dispose: () => {} }),
      saveAll: () => hostState.saveResult(),
      updateWorkspaceFolders: () => true,
    },
    window: {
      activeTextEditor: undefined,
      tabGroups: {
        get all() {
          return hostState.tabGroups
        },
      },
      createTreeView: (
        id: string,
        opts: { treeDataProvider: { getChildren(p?: unknown): Promise<FakeTreeItem[]> } },
      ) => {
        const view = { provider: opts.treeDataProvider, description: undefined as string | undefined, dispose: () => {} }
        hostState.treeViews.set(id, view)
        return view
      },
      createStatusBarItem: (alignment: number, priority: number) => {
        const item = {
          alignment,
          priority,
          text: '',
          tooltip: undefined as string | undefined,
          command: undefined as string | undefined,
          shown: false,
          show() {
            item.shown = true
          },
          hide() {
            item.shown = false
          },
          dispose() {},
        }
        hostState.statusItems.push(item)
        return item
      },
      createWebviewPanel: (viewType: string, title: string) => {
        const posted: unknown[] = []
        const disposeHandlers: Array<() => void> = []
        const panelObj: FakePanel = {
          viewType,
          title,
          active: true,
          visible: true,
          posted,
          messageHandler: undefined,
          webview: {
            html: '',
            options: {},
            onDidReceiveMessage(fn: (msg: unknown) => Promise<void> | void) {
              panelObj.messageHandler = fn
              return { dispose: () => {} }
            },
            async postMessage(m: unknown) {
              posted.push(m)
              return true
            },
          },
          reveal() {},
          onDidChangeViewState() {
            return { dispose: () => {} }
          },
          onDidDispose(fn: () => void) {
            disposeHandlers.push(fn)
            return { dispose: () => {} }
          },
          dispose() {
            for (const fn of disposeHandlers) fn()
          },
        }
        hostState.createdPanels.push(panelObj)
        return panelObj
      },
      registerCustomEditorProvider: (
        viewType: string,
        provider: { resolveCustomTextEditor(doc: unknown, panel: unknown, token: unknown): Promise<void> | void },
      ) => {
        hostState.customProviders.set(viewType, provider)
        return { dispose: () => hostState.customProviders.delete(viewType) }
      },
      showInformationMessage: async () => undefined,
      showWarningMessage: async (msg: string, optsOrFirst: unknown, ...rest: string[]) => {
        const isOpts = typeof optsOrFirst === 'object' && optsOrFirst !== null
        const items = isOpts ? rest : [String(optsOrFirst), ...rest]
        hostState.warningCalls.push({ msg, opts: isOpts ? optsOrFirst : undefined, items })
        return hostState.nextWarningChoice
      },
      showErrorMessage: async (msg: string) => {
        hostState.errorCalls.push(msg)
        return undefined
      },
      showWorkspaceFolderPick: async () => hostState.workspaceFolders[0],
      createQuickPick: () => {
        const picker = {
          title: '', items: [],
          onDidAccept() {}, onDidTriggerItemButton() {}, onDidHide() {},
          show() { hostState.shownPicker = picker },
          hide() {}, dispose() {},
        }
        return picker
      },
      showQuickPick: async (items: unknown[], opts?: unknown) =>
        hostState.quickPickHandler ? hostState.quickPickHandler(items, opts) : undefined,
      showInputBox: async (opts?: unknown) => (hostState.inputBoxHandler ? hostState.inputBoxHandler(opts) : undefined),
      showOpenDialog: async () => (hostState.openDialogHandler ? hostState.openDialogHandler() : undefined),
      withProgress: async <T>(
        opts: unknown,
        task: (progress: unknown, token: { onCancellationRequested(fn: () => void): { dispose(): void } }) => Promise<T>,
      ) => {
        if (hostState.withProgressHandler) return hostState.withProgressHandler(opts, task)
        return task({}, { onCancellationRequested: () => ({ dispose: () => {} }) })
      },
    },
    RelativePattern: class {
      constructor(public baseUri: FakeUri, public pattern: string) {}
    },
  }))
}
