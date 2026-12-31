import { afterEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { activeBookPointerPath, readActiveBookPointer } from '../../core/src/agentBridge'
import { assembleContextPack, buildRevisionTaskMarkdown, chapterFromText, storyBranch } from '../../core/src'
import { initNovelProject } from '../../core/src/project'
import { hostState, installSharedVscodeMock, makeFakeUri, type FakeUri } from './vscodeMock'

const tempDirs: string[] = []
function makeTempDir(prefix = 'novelcraft-host090-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
    } catch {}
  }
})

function makeFakeContext(globalMap: Map<string, unknown>, workspaceMap = new Map<string, unknown>()) {
  return {
    extensionUri: makeFakeUri(path.resolve(import.meta.dir, '..', 'extension')),
    extensionPath: path.resolve(import.meta.dir, '..', 'extension'),
    subscriptions: [] as Array<{ dispose(): void }>,
    globalState: {
      get: (k: string) => globalMap.get(k),
      update: async (k: string, v: unknown) => {
        if (v === undefined) globalMap.delete(k)
        else globalMap.set(k, v)
      },
    },
    workspaceState: {
      get: (k: string) => workspaceMap.get(k),
      update: async (k: string, v: unknown) => {
        if (v === undefined) workspaceMap.delete(k)
        else workspaceMap.set(k, v)
      },
    },
  }
}

describe('0.9.0 宿主进程内集成验收（零 GUI 干扰）', () => {
  test('多书切换、侧栏 TreeItem 非 Uri openOutline、active-book 指针、防丢拦截与墨枢书架面板全链路', async () => {
    const shelfDir = makeTempDir()
    const bookA = path.join(shelfDir, '青云问道')
    const bookB = path.join(shelfDir, '先验考据')
    fs.mkdirSync(bookA, { recursive: true })
    fs.mkdirSync(bookB, { recursive: true })
    initNovelProject(bookA, '青云问道', { template: 'example' })
    initNovelProject(bookB, '先验考据', { template: 'academic' })

    const missingBookPath = path.join(shelfDir, '已移走的旧书')
    const registeredCommands = hostState.registeredCommands
    const statusItems = hostState.statusItems
    const treeViews = hostState.treeViews
    const createdPanels = hostState.createdPanels
    const executedCommands = hostState.executedCommands
    const customProviders = hostState.customProviders
    const warningCalls = hostState.warningCalls
    const folderEmitter = hostState.folderEmitter
    hostState.workspaceFolders = [{ uri: makeFakeUri(shelfDir), name: '书柜' }]
    hostState.tabGroups = [{ tabs: [{ label: 'keep-open' }] }]
    hostState.executedCommands.length = 0
    hostState.availableCommands = []
    hostState.dirtyTextDocs = []
    hostState.clipboardWrites = 0
    hostState.saveResult = async () => true
    hostState.warningCalls.length = 0
    hostState.nextWarningChoice = '在新窗口打开目标书稿（推荐）'
    hostState.statusItems.length = 0
    hostState.treeViews.clear()
    hostState.createdPanels.length = 0
    hostState.customProviders.clear()

    installSharedVscodeMock()
    const ext = hostState.extModule ?? (await import('../src/extension'))
    hostState.extModule = ext

    const globalMap = new Map<string, unknown>([
      [
        'novelcraft.bookRegistry.v1',
        [
          {
            bookKey: missingBookPath.toLowerCase(),
            rootPath: missingBookPath,
            title: '已移走的旧书',
            kind: 'novel',
            pinned: false,
            lastOpenedAt: 100,
          },
        ],
      ],
    ])
    const fakeContext = makeFakeContext(globalMap)

    ext.activate(fakeContext as unknown as import('vscode').ExtensionContext)
    await new Promise((r) => setTimeout(r, 30))

    // 1. 左下状态栏胶囊与侧栏动态副标题
    const bookStatus = statusItems.find((s) => s.alignment === 1)!
    expect(bookStatus.shown).toBe(true)
    expect(bookStatus.command).toBe('novelcraft.switchBook')
    expect(bookStatus.text).toMatch(/\$\(book\).+▾/)
    expect(treeViews.get('novelcraft.chapters')?.description).toContain('(1/2)')

    // 2. 侧栏 view/title 传入非 Uri TreeItem 时 novelcraft.openOutline 不再报错
    await registeredCommands.get('novelcraft.openOutline')!({ label: '卷一', id: 'vol-01' })
    expect(createdPanels.some((p) => p.viewType === 'novelcraft.outline')).toBe(true)

    // 3. 多书挂载严格按焦点书过滤卷章树与伏笔树 + 树顶切换项
    const chItemsInitial = await treeViews.get('novelcraft.chapters')!.provider.getChildren()
    expect(chItemsInitial[0].command?.command).toBe('novelcraft.switchBook')
    expect(chItemsInitial[0].description).toContain('同窗 2 部')
    const initialTitle = chItemsInitial[0].label

    const threadItemsInitial = await treeViews.get('novelcraft.threads')!.provider.getChildren()
    expect(Array.isArray(threadItemsInitial)).toBe(true)

    // 验证 active-book.json 指针已写入父级书柜
    expect(fs.existsSync(activeBookPointerPath(shelfDir))).toBe(true)
    const initialPtr = readActiveBookPointer(shelfDir)!
    expect(initialPtr.activeBookRoot).toBeDefined()

    // 4. 打开「墨枢书架」管理台并验证全链路状态同步
    await registeredCommands.get('novelcraft.openBookshelf')!()
    const shelfPanel = createdPanels.find((p) => p.viewType === 'novelcraft.bookshelf')!
    expect(shelfPanel).toBeDefined()
    expect(shelfPanel.webview.html).toContain('data-surface="bookshelf"')

    await shelfPanel.messageHandler!({ type: 'ready' })
    const firstState = (shelfPanel.posted.at(-1) as { type: string; state: { books: Array<{ bookKey: string; rootPath: string; title: string; accent: string; pinned: boolean; isActive: boolean }>; missingCount: number } }).state
    expect(firstState.books.length).toBe(3)
    expect(firstState.missingCount).toBe(1)

    // 切换焦点到另一本已挂载书
    const otherMounted = firstState.books.find((b) => !b.isActive && b.rootPath !== missingBookPath)!
    await shelfPanel.messageHandler!({
      type: 'bookshelfAction',
      action: 'focus',
      bookKey: otherMounted.bookKey,
      rootPath: otherMounted.rootPath,
    })
    await new Promise((r) => setTimeout(r, 20))
    const chItemsAfterSwitch = await treeViews.get('novelcraft.chapters')!.provider.getChildren()
    expect(chItemsAfterSwitch[0].label).not.toBe(initialTitle)
    expect(path.resolve(readActiveBookPointer(shelfDir)!.activeBookRoot)).toBe(path.resolve(otherMounted.rootPath))

    // 切换色标与置顶
    await shelfPanel.messageHandler!({
      type: 'bookshelfAction',
      action: 'cycleAccent',
      bookKey: otherMounted.bookKey,
      rootPath: otherMounted.rootPath,
    })
    await shelfPanel.messageHandler!({
      type: 'bookshelfAction',
      action: 'togglePin',
      bookKey: otherMounted.bookKey,
      rootPath: otherMounted.rootPath,
    })
    const afterStyle = (shelfPanel.posted.at(-1) as { state: { books: Array<{ bookKey: string; accent: string; pinned: boolean }> } }).state
    const styledBook = afterStyle.books.find((b) => b.bookKey === otherMounted.bookKey)!
    expect(styledBook.pinned).toBe(true)
    expect(styledBook.accent).not.toBe(otherMounted.accent)

    // 批量清理失效记录
    await shelfPanel.messageHandler!({ type: 'bookshelfAction', action: 'pruneMissing' })
    const afterPrune = (shelfPanel.posted.at(-1) as { state: { missingCount: number; books: unknown[] } }).state
    expect(afterPrune.missingCount).toBe(0)
    expect(afterPrune.books.length).toBe(2)

    // 5. 同窗切书遇到未保存文档时触发模态防丢保护并支持改在新窗口打开
    const extBookDir = makeTempDir('ext-book-')
    initNovelProject(extBookDir, '外部新书', { template: 'novel' })
    hostState.dirtyTextDocs = [{ isDirty: true, uri: makeFakeUri(path.join(bookA, 'chapters', 'vol-01', 'ch-001.md')) }]
    await shelfPanel.messageHandler!({
      type: 'bookshelfAction',
      action: 'openCurrent',
      rootPath: extBookDir,
    })
    expect(warningCalls.length).toBeGreaterThan(0)
    expect(warningCalls[0].msg).toContain('未保存')
    const openFolderCall = executedCommands.find((c) => c.cmd === 'vscode.openFolder')
    expect(openFolderCall?.args[1]).toBe(true)
    hostState.nextWarningChoice = '保存并在此窗口切换'
    const switchHere = () => shelfPanel.messageHandler!({
      type: 'bookshelfAction', action: 'openCurrent', rootPath: extBookDir,
    })
    const opened = () => executedCommands.filter(c => c.cmd === 'vscode.openFolder')
    for (const result of [false, true, 'throw']) {
      hostState.saveResult = async () => {
        if (result === 'throw') throw new Error('保存异常')
        return result === true
      }
      await switchHere()
      expect(opened()).toHaveLength(1)
    }
    hostState.saveResult = async () => { hostState.dirtyTextDocs = []; return true }
    await switchHere()
    expect(opened()).toHaveLength(2)
    expect(opened().at(-1)?.args[1]).toBe(false)

    // 6. 原生 Gemini 唤起：先展开侧栏再无参聚焦输入框；不可用时降级提示
    const chProvider = customProviders.get('novelcraft.chapterEditor')
    expect(chProvider).toBeDefined()
    const chFile = path.join(bookA, 'chapters', 'vol-01', 'ch-001.md')
    const chText = fs.readFileSync(chFile, 'utf8')
    const chLines = chText.split(/\r?\n/)
    const fakeDoc = {
      uri: makeFakeUri(chFile),
      isDirty: false,
      eol: 1,
      version: 1,
      lineCount: chLines.length,
      getText: () => chText,
      lineAt: (n: number) => ({ text: chLines[n] ?? '' }),
      positionAt: (offset: number) => {
        const prefix = chText.slice(0, offset).split(/\r?\n/)
        return { line: Math.max(0, prefix.length - 1), character: prefix.at(-1)?.length ?? 0 }
      },
    }
    const chPosted: unknown[] = []
    let chMessageHandler: ((msg: unknown) => Promise<void> | void) | undefined
    const chPanel = {
      active: true,
      visible: true,
      title: 'ch-001 断桥听雪.md',
      webview: {
        html: '',
        options: {},
        onDidReceiveMessage(fn: (msg: unknown) => Promise<void> | void) {
          chMessageHandler = fn
          return { dispose: () => {} }
        },
        async postMessage(m: unknown) {
          chPosted.push(m)
          return true
        },
      },
      reveal() {},
      onDidChangeViewState() { return { dispose: () => {} } },
      onDidDispose() { return { dispose: () => {} } },
    }
    await chProvider!.resolveCustomTextEditor(fakeDoc, chPanel, {})
    expect(chMessageHandler).toBeDefined()

    const execBefore = executedCommands.length
    const clipBefore = hostState.clipboardWrites
    const tasksDir = path.join(bookA, '.novel', 'tasks')
    const tasksExistedBefore = fs.existsSync(tasksDir)
    hostState.availableCommands = ['antigravity.panel.focus', 'antigravity.toggleChatFocus']
    await chMessageHandler!({ type: 'revealAgent' })
    const agentCalls = executedCommands.slice(execBefore)
    expect(agentCalls).toEqual([
      { cmd: 'antigravity.panel.focus', args: [] },
      { cmd: 'antigravity.toggleChatFocus', args: [] },
    ])
    expect(chPosted.some((m) => (m as { type?: string }).type === 'notice')).toBe(false)
    expect(hostState.clipboardWrites).toBe(clipBefore)
    expect(fs.existsSync(tasksDir)).toBe(tasksExistedBefore)

    // 仅创建任务时应落盘，不抢占剪贴板或唤起侧栏。
    const execBeforeCreate = executedCommands.length
    const chapter=chapterFromText(chText,'ch-001','\n','chapters/vol-01/ch-001.md')
    const selection={includeStyleGuide:false,includePrevTail:false,includeRecentSummaries:false,selectedEntryKeys:[],selectedForeshadowingIds:[]}
    const pack=assembleContextPack({chapter,entries:[],selectionText:'朔风',selection,currentBranch:storyBranch(bookA)})
    const markdown=buildRevisionTaskMarkdown({heading:chapter.title,chapter,entries:[],context:pack,sourceText:'朔风',instruction:'核对开头'})
    await chMessageHandler!({
      type: 'handoffAssistant', requestId: 7, version: fakeDoc.version,
      markdown, materials:{ selection, markdown:pack.markdown }, instruction: '核对开头', selectionText: '朔风',
      line: 0, fromOffset: 0, toOffset: 2, openSidebar: false, copy: false,
    })
    expect(chPosted).toContainEqual(expect.objectContaining({
      type: 'handoffResult', requestId: 7, ok: true, saved: true, sidebarOpened: false,
    }))
    expect(fs.readdirSync(path.join(tasksDir, 'records'))).toHaveLength(1)
    expect(executedCommands.slice(execBeforeCreate).filter(c => c.cmd.startsWith('antigravity.'))).toEqual([])
    expect(hostState.clipboardWrites).toBe(clipBefore)
    expect(fs.readFileSync(chFile, 'utf8')).toBe(chText)

    hostState.availableCommands = []
    await chMessageHandler!({ type: 'revealAgent' })
    expect(chPosted.at(-1)).toEqual({
      type: 'notice',
      text: '未能唤回 Gemini，请用 IDE 右上角的 Agent 按钮。',
    })
  }, 20_000) // Uses several real repositories. Allow the cleanup hook to run after the final assertion.

  test('新窗口打开书稿自动进入墨枢侧栏并直达章节正文（忽略 Welcome 与非正文标签）', async () => {
    const ext = hostState.extModule ?? (await import('../src/extension'))
    const bookDir = makeTempDir('new-win-book-')
    initNovelProject(bookDir, '新书直达测试', { template: 'academic' })
    const bookKey = path.resolve(bookDir).toLowerCase()
    const chFile = path.join(bookDir, 'chapters', 'sec-01', 'ch-001.md')

    // Case 1: 新窗口含 Welcome 与 ai_cliches.txt，且存在匹配的挂起恢复记录 → 直达墨枢侧栏 + 章节正文
    hostState.workspaceFolders = [{ uri: makeFakeUri(bookDir), name: '新书直达测试' }]
    hostState.tabGroups = [
      {
        tabs: [
          { label: 'Welcome' },
          { label: 'ai_cliches.txt', input: { uri: makeFakeUri(path.join(bookDir, '.novel', 'lexicon', 'ai_cliches.txt')) } },
        ],
      },
    ]
    hostState.executedCommands.length = 0
    hostState.dirtyTextDocs = []
    const g1 = new Map<string, unknown>([
      ['novelcraft.pendingResumeBook.v1', { bookKey, at: Date.now() }],
    ])
    ext.activate(makeFakeContext(g1) as unknown as import('vscode').ExtensionContext)
    await new Promise((r) => setTimeout(r, 40))

    expect(hostState.executedCommands[0]?.cmd).toBe('workbench.view.extension.novelcraft')
    const openCall1 = hostState.executedCommands.find((c) => c.cmd === 'vscode.openWith')
    expect(openCall1).toBeDefined()
    expect((openCall1?.args[0] as FakeUri).fsPath.toLowerCase()).toBe(path.resolve(chFile).toLowerCase())
    expect(openCall1?.args[1]).toBe('novelcraft.chapterEditor')
    expect(g1.has('novelcraft.pendingResumeBook.v1')).toBe(false)

    // Case 2: 已有本书章节编辑器标签 → 切入墨枢侧栏，但不重复 openWith
    hostState.tabGroups = [
      {
        tabs: [
          { label: 'ch-001.md', input: { viewType: 'novelcraft.chapterEditor', uri: makeFakeUri(chFile) } },
        ],
      },
    ]
    hostState.executedCommands.length = 0
    const g2 = new Map<string, unknown>([
      ['novelcraft.pendingResumeBook.v1', { bookKey, at: Date.now() }],
    ])
    ext.activate(makeFakeContext(g2) as unknown as import('vscode').ExtensionContext)
    await new Promise((r) => setTimeout(r, 40))

    expect(hostState.executedCommands.some((c) => c.cmd === 'workbench.view.extension.novelcraft')).toBe(true)
    expect(hostState.executedCommands.some((c) => c.cmd === 'vscode.openWith')).toBe(false)

    // Case 3: 无匹配挂起记录（存着另一本书未过期的记录）、纯单书目录仅 Welcome → 仍自动直达且不误删他书记录
    const otherKey = path.resolve(makeTempDir('other-book-')).toLowerCase()
    hostState.tabGroups = [{ tabs: [{ label: 'Welcome' }] }]
    hostState.executedCommands.length = 0
    const g3 = new Map<string, unknown>([
      ['novelcraft.pendingResumeBook.v1', { bookKey: otherKey, at: Date.now() }],
    ])
    ext.activate(makeFakeContext(g3) as unknown as import('vscode').ExtensionContext)
    await new Promise((r) => setTimeout(r, 40))

    expect(hostState.executedCommands[0]?.cmd).toBe('workbench.view.extension.novelcraft')
    expect(hostState.executedCommands.some((c) => c.cmd === 'vscode.openWith')).toBe(true)
    expect(g3.get('novelcraft.pendingResumeBook.v1')).toBeDefined()
  })
})
