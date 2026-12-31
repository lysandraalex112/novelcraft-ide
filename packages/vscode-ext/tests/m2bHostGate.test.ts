import { afterEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { writeActiveWritingContext } from '../../core/src/agentBridge'
import { assembleContextPack, buildModelPreview, buildRevisionTaskMarkdown, listContextCandidates } from '../../core/src/context'
import {
  createManagedRevisionTask,
  readRevisionTaskRecord,
  recordRevisionTaskResult,
} from '../../core/src/taskStore'
import { loadWorkspaceChapters, loadWorkspaceEntries } from '../../core/src/workspace'
import {
  FakePosition,
  FakeUriClass,
  hostState,
  installSharedVscodeMock,
  type FakeRange,
  type FakeUri,
  type FakeWorkspaceEdit,
} from './vscodeMock'

function offsetAt(text: string, pos: FakePosition): number {
  const parts = text.split('\n')
  let off = 0
  for (let i = 0; i < pos.line && i < parts.length; i++) {
    off += parts[i].length + 1
  }
  return Math.min(text.length, off + pos.character)
}

function positionAt(text: string, offset: number): FakePosition {
  const clamped = Math.max(0, Math.min(text.length, offset))
  const prefix = text.slice(0, clamped).split('\n')
  return new FakePosition(Math.max(0, prefix.length - 1), prefix.at(-1)?.length ?? 0)
}

class FakeTextDocument {
  uri: FakeUri
  isDirty = false
  isClosed = false
  eol = 1
  version = 1
  private text: string
  constructor(fsPath: string, text: string) {
    this.uri = FakeUriClass.file(fsPath)
    this.text = text
  }
  get lineCount(): number {
    return this.text.split('\n').length
  }
  getText(): string {
    return this.text
  }
  setText(next: string, opts?: { dirty?: boolean; bumpVersion?: boolean }) {
    this.text = next
    if (opts?.dirty !== undefined) this.isDirty = opts.dirty
    if (opts?.bumpVersion !== false) this.version++
  }
  lineAt(n: number) {
    const line = this.text.split('\n')[n] ?? ''
    return { text: line.replace(/\r$/, '') }
  }
  positionAt(offset: number): FakePosition {
    return positionAt(this.text, offset)
  }
  applyReplace(range: FakeRange, insert: string) {
    const s = offsetAt(this.text, range.start as FakePosition)
    const e = offsetAt(this.text, range.end as FakePosition)
    this.text = this.text.slice(0, s) + insert + this.text.slice(e)
    this.isDirty = true
    this.version++
  }
}

const tempDirs: string[] = []
function makeTempDir(prefix = 'nc-m2b-gate-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  hostState.openTextDocumentHandler = undefined
  hostState.applyEditHandler = undefined
  hostState.openDialogHandler = undefined
  hostState.quickPickHandler = undefined
  hostState.inputBoxHandler = undefined
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
    } catch {}
  }
})

function makeSealBook(root: string) {
  fs.mkdirSync(path.join(root, 'chapters'), { recursive: true })
  fs.mkdirSync(path.join(root, 'entities'), { recursive: true })
  fs.mkdirSync(path.join(root, 'results'), { recursive: true })
  fs.writeFileSync(path.join(root, 'book.yaml'), 'title: 私印测试\nkind: novel\n', 'utf8')
  const files = {
    'chapters/03.md': '---\nid: ch3\ntitle: 第三章\norder: 3\n---\n苏晴认出私印。\n',
    'chapters/07.md': '---\nid: ch7\ntitle: 第七章\norder: 7\n---\n果然是掌门的私印。\n',
    'chapters/12.md': '---\nid: ch12\ntitle: 第十二章\norder: 12\n---\n直到这时才知道私印。\n',
    'chapters/30.md': '---\nid: ch30\ntitle: 第三十章\norder: 30\n---\n她摸出私印。\n',
    'entities/ferry.md':
      '---\nid: ferry\nname: 渡口\ntype: data\ndataBindings:\n  - file: results/ferry.json\n    key: speed\n    unit: m/s\n---\n渡口流速参考。\n',
    'results/ferry.json': JSON.stringify({ speed: 1.2 }),
  }
  for (const [rel, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(root, ...rel.split('/')), content, 'utf8')
  }
}

function wireDefaultDocHandlers() {
  const docs = hostState.dirtyTextDocs as unknown as FakeTextDocument[]
  hostState.openTextDocumentHandler = async (uri: FakeUri) => {
    const existing = docs.find((d) => d.uri.fsPath.toLowerCase() === uri.fsPath.toLowerCase())
    if (existing) return existing
    const doc = new FakeTextDocument(uri.fsPath, fs.readFileSync(uri.fsPath, 'utf8').replace(/^\uFEFF/, ''))
    docs.push(doc)
    return doc
  }
  hostState.applyEditHandler = async (edit: FakeWorkspaceEdit) => {
    for (const op of edit.ops) {
      const doc = docs.find((d) => d.uri.fsPath.toLowerCase() === op.uri.fsPath.toLowerCase())
      if (!doc) return false
      doc.applyReplace(op.range, op.text)
    }
    return true
  }
  return docs
}

async function setupChapterPanel(
  ext: typeof import('../src/extension'),
  root: string,
  chapterRel: string,
  wsMap: Map<string, unknown>,
  onStateUpdate?: (key: string, value: unknown) => void,
  storage?: string,
) {
  const docs = hostState.dirtyTextDocs as unknown as FakeTextDocument[]
  const globalMap = new Map<string, unknown>()
  const fakeContext = {
    globalStorageUri: storage ? FakeUriClass.file(storage) : undefined,
    extensionUri: FakeUriClass.file(path.resolve(import.meta.dir, '..', 'extension')),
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
      get: (k: string) => wsMap.get(k),
      update: async (k: string, v: unknown) => {
        onStateUpdate?.(k, v)
        if (v === undefined) wsMap.delete(k)
        else wsMap.set(k, v)
      },
    },
  }
  ext.activate(fakeContext as unknown as import('vscode').ExtensionContext)

  const abs = path.join(root, ...chapterRel.split('/'))
  const doc =
    docs.find((d) => d.uri.fsPath.toLowerCase() === abs.toLowerCase()) ??
    new FakeTextDocument(abs, fs.readFileSync(abs, 'utf8'))
  if (!docs.includes(doc)) docs.push(doc)

  type Posted = { type: string; requestId?: number; result?: Record<string, unknown>; taskId?:string; ok?:boolean; ticket?:string }
  const posted: Posted[] = []
  let handler: ((msg: unknown) => Promise<void> | void) | undefined
  const panel = {
    active: true,
    visible: true,
    title: path.basename(abs),
    webview: {
      html: '',
      options: {},
      onDidReceiveMessage(fn: (msg: unknown) => Promise<void> | void) {
        handler = fn
        return { dispose: () => {} }
      },
      async postMessage(m: unknown) {
        posted.push(m as Posted)
        return true
      },
    },
    reveal() {},
    onDidChangeViewState() {
      return { dispose: () => {} }
    },
    onDidDispose() {
      return { dispose: () => {} }
    },
  }
  const provider = hostState.customProviders.get('novelcraft.chapterEditor')!
  await provider.resolveCustomTextEditor(doc, panel, {})
  let reqSeq = 0
  const sendReading = async (request: Record<string, unknown>) => {
    const requestId = ++reqSeq
    await handler!({ type: 'reading', requestId, request })
    const msg = posted.find((m) => m.type === 'readingResult' && m.requestId === requestId)
    return msg?.result as Record<string, unknown>
  }
  return { doc, sendReading, wsMap, sendMessage: (m: unknown) => handler!(m), posted,
    dispose: () => fakeContext.subscriptions.forEach(d => d.dispose()) }
}

test('后台委托在实际发送前重新拼装材料，同长替换也失效，回执只通知目标章', async () => {
  installSharedVscodeMock()
  const ext = hostState.extModule ??= await import('../src/extension')
  const root = makeTempDir('nc-queue-host-')
  makeSealBook(root)
  const guide = path.join(root, 'book', 'style_guide.md')
  fs.mkdirSync(path.dirname(guide))
  const original = '行文保持克制。'
  fs.writeFileSync(guide, original)
  hostState.workspaceFolders = [{ uri: FakeUriClass.file(root), name: '测试' }]
  hostState.dirtyTextDocs = []
  wireDefaultDocHandlers()
  const prevChoice = hostState.nextWarningChoice
  const prevKey = process.env.DEEPSEEK_API_KEY
  const prevFetch = globalThis.fetch
  const panel = await setupChapterPanel(ext, root, 'chapters/30.md', new Map(), undefined, makeTempDir('nc-author-'))
  try {
    await panel.sendMessage({type:'ready'})
    const until = async (check: () => boolean) => {
      const end = Date.now() + 2000
      while (!check() && Date.now() < end) await new Promise(resolve => setTimeout(resolve,15))
    }
    const bodies: string[] = []
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      bodies.push(String(init?.body))
      return Response.json({choices:[{finish_reason:'stop', message:{content:'她取出私印。'}}]})
    }) as unknown as typeof fetch
    process.env.DEEPSEEK_API_KEY = 'local-placeholder'
    await hostState.registeredCommands.get('novelcraft.useDeepSeekFlash')!()
    const chapters = loadWorkspaceChapters(root)
    const chapter = chapters.find(c => c.sourcePath === 'chapters/30.md')!
    const other = chapters.find(c => c.sourcePath === 'chapters/03.md')!
    createManagedRevisionTask(root, {
      sourcePath:other.sourcePath!, chapterId:other.id, chapterTitle:other.title,
      originalRaw:fs.readFileSync(path.join(root,'chapters','03.md'),'utf8'), baseParagraphs:other.paragraphs,
      line:0,fromOffset:0,toOffset:2,selectionText:'苏晴',instruction:'另章保留',markdown:'另章保留',isolated:true,
    })
    const selectionText = chapter.paragraphs[0]
    const selection = { includeStyleGuide:true,includePrevTail:false,includeRecentSummaries:false,
      selectedEntryKeys:[],selectedForeshadowingIds:[] }
    const pack = assembleContextPack({chapter,allChapters:chapters,entries:[],currentBranch:'main',
      selectionText,selection,styleGuide:original,budgetTokens:4800})
    expect(pack.markdown).toContain(original)
    const markdown = buildModelPreview('替换动词',selectionText,pack.markdown)
    async function send(requestId: number) {
      await panel.sendMessage({
        type:'handoffAssistant', requestId, version:panel.doc.version, background:'custom', copy:false,
        openSidebar:false, selectionText, line:0, fromOffset:0, toOffset:selectionText.length, markdown,
        instruction:'替换动词', materials:{selection,markdown:pack.markdown},
      })
      return panel.posted.find(m=>m.type==='handoffResult' && m.requestId===requestId)
    }
    hostState.nextWarningChoice = undefined
    expect((await send(91))?.ok).toBe(false)
    hostState.nextWarningChoice = '发送一次'
    const queued = await send(92)
    expect(queued?.ok).toBe(true)
    expect(bodies).toHaveLength(0)
    fs.writeFileSync(guide,'行文保持简练。')
    await until(() => readRevisionTaskRecord(root,queued!.taskId!)?.status==='failed')
    expect(readRevisionTaskRecord(root,queued!.taskId!)?.status).toBe('failed')
    expect(bodies).toHaveLength(0)
    fs.writeFileSync(guide,original)
    const untouched = panel.doc.getText()
    const stale = await send(94)
    panel.doc.setText(untouched.replace(selectionText, '原段已改。') + '\n\n' + selectionText, { dirty:true })
    await until(() => readRevisionTaskRecord(root,stale!.taskId!)?.status==='failed')
    expect(readRevisionTaskRecord(root,stale!.taskId!)?.status).toBe('failed')
    expect(bodies).toHaveLength(0)
    panel.doc.setText(untouched, { dirty:false })
    const accepted = await send(93)
    expect(accepted?.ok).toBe(true)
    panel.doc.setText(untouched + '\n\n作者继续写下后文。', { dirty:true })
    await until(() => panel.posted.some(m => m.type==='tasks' && JSON.stringify(m).includes('她取出私印。')))
    expect(bodies).toHaveLength(1)
    expect(JSON.parse(bodies[0]).messages[1].content).toBe(markdown)
    expect(readRevisionTaskRecord(root,accepted!.taskId!)?.status).toBe('pending_review')
    const receipt = panel.posted.filter(m => m.type==='tasks').at(-1)
    expect(JSON.stringify(receipt)).toContain('她取出私印。')
    expect(JSON.stringify(receipt)).not.toContain('另章保留')
    expect(JSON.stringify(receipt)).not.toContain('local-placeholder')
    expect(panel.doc.getText()).toBe(untouched + '\n\n作者继续写下后文。')
    expect(fs.readFileSync(path.join(root,'chapters','30.md'),'utf8')).toBe(untouched)
  } finally {
    panel.dispose()
    globalThis.fetch = prevFetch
    hostState.nextWarningChoice = prevChoice
    if (prevKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = prevKey
  }
})

describe('M2b 与 M1b 宿主进程内发布关卡（预览 12）', () => {
  test('提交瞬间 V3 竞态、写后崩溃/失联、未保存 vs 已保存、多份未保存并发、外部改数拦截与回执刷新', async () => {
    installSharedVscodeMock()
    const ext = hostState.extModule ?? (await import('../src/extension'))
    hostState.extModule = ext

    // 1. 提交瞬间 V3 竞态：写 reading-op: 时目标文档被改为 V3，不调用 applyEdit 且不留幽灵记录
    {
      const root = makeTempDir()
      makeSealBook(root)
      hostState.workspaceFolders = [{ uri: FakeUriClass.file(root), name: '私印测试' }]
      hostState.dirtyTextDocs = []
      const docs = wireDefaultDocHandlers()
      let editCalls = 0
      const baseApply = hostState.applyEditHandler!
      hostState.applyEditHandler = async (edit) => {
        editCalls++
        return baseApply(edit)
      }
      const wsMap = new Map<string, unknown>()
      let mutated = false
      const { sendReading } = await setupChapterPanel(ext, root, 'chapters/30.md', wsMap, (key) => {
        if (key.startsWith('reading-op:') && !mutated) {
          mutated = true
          const targetDoc = docs.find((d) => d.uri.fsPath.endsWith(path.join('chapters', '12.md')))
          targetDoc?.setText(targetDoc.getText() + 'V3外部插入。\n', { dirty: true })
        }
      })
      const found = await sendReading({ action: 'find', query: '私印' })
      expect(found.status).toBe('ready')
      const passages = found.passages as Array<{ source: string; text: string }>
      const idx12 = passages.findIndex((p) => p.source === 'chapters/12.md')
      const res = await sendReading({
        action: 'apply',
        session: found.session,
        index: idx12,
        replacement: '直到这时才敢确定私印。',
      })
      expect(res.status).toBe('stale')
      const userDraft = '直到这时才敢确定私印。'
      const pending = {session:found.session,index:idx12}
      expect((await sendReading({action:'stash', ...pending, draft:userDraft})).status).toBe('stashed')
      expect(await sendReading({action:'restore'})).toMatchObject({
        status:'restored', text:passages[idx12].text, source:'chapters/12.md', draft:userDraft,
      })
      // The one-shot permission must stay consumed. A different page also invalidates the draft handle.
      expect((await sendReading({action:'apply', ...pending, replacement:userDraft})).status).toBe('stale')
      await sendReading({action:'find', query:'私印'})
      expect((await sendReading({action:'stash', ...pending, draft:'未授权覆盖。'})).status).toBe('stale')
      expect((await sendReading({action:'restore'})).draft).toBe(userDraft)
      expect(editCalls).toBe(0)
      expect([...wsMap.keys()].filter((k) => k.startsWith('reading-op:'))).toEqual([])
    }

    // 2. 写后崩溃/失联注入：落地后抛错 -> unknown + check 内容一致来源未确认；未落地抛错 -> unknown + check 与操作前相同
    {
      const root = makeTempDir()
      makeSealBook(root)
      hostState.workspaceFolders = [{ uri: FakeUriClass.file(root), name: '私印测试' }]
      hostState.dirtyTextDocs = []
      const docs = wireDefaultDocHandlers()
      const wsMap = new Map<string, unknown>()
      const { sendReading } = await setupChapterPanel(ext, root, 'chapters/30.md', wsMap)

      // 落地后抛错
      hostState.applyEditHandler = async (edit) => {
        for (const op of edit.ops) {
          const doc = docs.find((d) => d.uri.fsPath.toLowerCase() === op.uri.fsPath.toLowerCase())
          doc?.applyReplace(op.range, op.text)
        }
        throw new Error('simulated crash after edit')
      }
      const f1 = await sendReading({ action: 'find', query: '私印' })
      const p1 = f1.passages as Array<{ source: string }>
      const i12 = p1.findIndex((p) => p.source === 'chapters/12.md')
      expect(
        (await sendReading({ action: 'apply', session: f1.session, index: i12, replacement: '直到这时才敢确定私印。' }))
          .status,
      ).toBe('unknown')
      const chk1 = await sendReading({ action: 'check' })
      expect(String(chk1.report)).toContain('内容已一致，来源未确认')

      // 未落地即抛错（另一章）
      hostState.applyEditHandler = async () => {
        throw new Error('simulated disconnect before edit')
      }
      const f2 = await sendReading({ action: 'find', query: '私印' })
      const p2 = f2.passages as Array<{ source: string }>
      const i7 = p2.findIndex((p) => p.source === 'chapters/07.md')
      expect(
        (await sendReading({ action: 'apply', session: f2.session, index: i7, replacement: '像是掌门的私印。' })).status,
      ).toBe('unknown')
      const chk2 = await sendReading({ action: 'check' })
      expect(String(chk2.report)).toContain('现稿与操作前相同')
    }

    // 3. 已应用未保存 vs 已保存精确区分
    {
      const root = makeTempDir()
      makeSealBook(root)
      hostState.workspaceFolders = [{ uri: FakeUriClass.file(root), name: '私印测试' }]
      hostState.dirtyTextDocs = []
      const docs = wireDefaultDocHandlers()
      const wsMap = new Map<string, unknown>()
      const { sendReading } = await setupChapterPanel(ext, root, 'chapters/30.md', wsMap)
      const found = await sendReading({ action: 'find', query: '私印' })
      const passages = found.passages as Array<{ source: string }>
      const idx12 = passages.findIndex((p) => p.source === 'chapters/12.md')
      const applyRes = await sendReading({
        action: 'apply',
        session: found.session,
        index: idx12,
        replacement: '直到这时才敢确定私印。',
      })
      expect(applyRes.status).toBe('applied')
      expect(String((await sendReading({ action: 'check' })).report)).toContain('已应用到编辑器，尚未保存')

      // 模拟主动保存落盘
      const doc12 = docs.find((d) => d.uri.fsPath.endsWith(path.join('chapters', '12.md')))!
      fs.writeFileSync(doc12.uri.fsPath, doc12.getText(), 'utf8')
      doc12.isDirty = false
      expect(String((await sendReading({ action: 'check' })).report)).toContain('已保存，磁盘与编辑器一致')
    }

    // 4. 多份未保存文档并发：4 章均有未保存续写，只改第 12 章 1 处，其余逐字节保留且未触发保存
    {
      const root = makeTempDir()
      makeSealBook(root)
      hostState.workspaceFolders = [{ uri: FakeUriClass.file(root), name: '私印测试' }]
      hostState.dirtyTextDocs = []
      const docs = wireDefaultDocHandlers()
      let saves = 0
      hostState.saveResult = async () => {
        saves++
        return true
      }
      const dirtyTexts = new Map<string, string>()
      for (const rel of ['chapters/03.md', 'chapters/07.md', 'chapters/12.md', 'chapters/30.md']) {
        const abs = path.join(root, ...rel.split('/'))
        const d = new FakeTextDocument(abs, fs.readFileSync(abs, 'utf8') + `\n未保存续写-${rel}。\n`)
        d.isDirty = true
        docs.push(d)
        dirtyTexts.set(rel, d.getText())
      }
      const wsMap = new Map<string, unknown>()
      const { sendReading } = await setupChapterPanel(ext, root, 'chapters/30.md', wsMap)
      const found = await sendReading({ action: 'find', query: '私印' })
      const passages = found.passages as Array<{ source: string }>
      const idx12 = passages.findIndex((p) => p.source === 'chapters/12.md')
      expect(
        (await sendReading({ action: 'apply', session: found.session, index: idx12, replacement: '直到这时才敢确定私印。' }))
          .status,
      ).toBe('applied')
      expect(saves).toBe(0)
      for (const rel of ['chapters/03.md', 'chapters/07.md', 'chapters/30.md']) {
        const abs = path.join(root, ...rel.split('/'))
        const d = docs.find((x) => x.uri.fsPath === path.resolve(abs))!
        expect(d.getText()).toBe(dirtyTexts.get(rel)!)
        expect(d.isDirty).toBe(true)
      }
      const d12 = docs.find((x) => x.uri.fsPath.endsWith(path.join('chapters', '12.md')))!
      expect(d12.getText()).toContain('直到这时才敢确定私印。')
      expect(d12.getText()).toContain('未保存续写-chapters/12.md。')
    }

    // 5. 外部修改 results/*.json（不触发 watcher）时 validMaterials 立即拦截；回执刷新也拦截
    {
      const root = makeTempDir()
      makeSealBook(root)
      hostState.workspaceFolders = [{ uri: FakeUriClass.file(root), name: '私印测试' }]
      hostState.dirtyTextDocs = []
      wireDefaultDocHandlers()
      const ch30Abs = path.join(root, 'chapters', '30.md')
      fs.writeFileSync(ch30Abs, '---\nid: ch30\ntitle: 第三十章\norder: 30\n---\n渡口流速需核对。\n', 'utf8')
      const allCh = loadWorkspaceChapters(root)
      const ch30 = allCh.find((c) => c.sourcePath === 'chapters/30.md')!
      const entries = loadWorkspaceEntries(root)
      const selection = {
        includeStyleGuide: false,
        includePrevTail: false,
        includeRecentSummaries: false,
        selectedEntryKeys: listContextCandidates({
          chapter: ch30,
          allChapters: allCh,
          entries,
          currentBranch: 'main',
          selectionText: ch30.paragraphs[0],
        })
          .items.filter((i) => i.category === 'entity')
          .map((i) => i.id),
        selectedForeshadowingIds: [],
      }
      const pack = assembleContextPack({
        chapter: ch30,
        allChapters: allCh,
        entries,
        currentBranch: 'main',
        selectionText: ch30.paragraphs[0],
        selection,
        budgetTokens: 4800,
      })
      const { record } = createManagedRevisionTask(root, {
        sourcePath: 'chapters/30.md',
        chapterId: 'ch30',
        chapterTitle: '第三十章',
        originalRaw: fs.readFileSync(ch30Abs, 'utf8'),
        baseParagraphs: ch30.paragraphs,
        line: 0,
        fromOffset: 0,
        toOffset: ch30.paragraphs[0].length,
        selectionText: ch30.paragraphs[0],
        instruction: '核对渡口',
        markdown: '核对',
        materials: { selection, markdown: pack.markdown },
      })
      const submitted = recordRevisionTaskResult(root, {
        taskId: record.id,
        receiptSource: 'mcp',
        resultParagraphs: ['渡口流速已确认。'],
      })
      expect(submitted.ok).toBe(true)
      const receipt = submitted.record!.receiptVersion ?? submitted.record!.receiptVerifiedAt

      const wsMap = new Map<string, unknown>()
      const { sendReading } = await setupChapterPanel(ext, root, 'chapters/30.md', wsMap)
      const found = await sendReading({ action: 'find', query: '', taskId: record.id, receipt })
      expect(found.status).toBe('ready')

      // 直接改写磁盘 results/ferry.json，不发 watcher 通知
      fs.writeFileSync(path.join(root, 'results', 'ferry.json'), JSON.stringify({ speed: 0.8 }), 'utf8')
      const resAfterDataChange = await sendReading({
        action: 'apply',
        session: found.session,
        index: 0,
        replacement: '渡口流速已确认。',
      })
      expect(resAfterDataChange.status).toBe('stale')

      // 恢复数据后，验证回执刷新同样阻止旧确认
      fs.writeFileSync(path.join(root, 'results', 'ferry.json'), JSON.stringify({ speed: 1.2 }), 'utf8')
      const found2 = await sendReading({ action: 'find', query: '', taskId: record.id, receipt })
      expect(found2.status).toBe('ready')
      recordRevisionTaskResult(root, {
        taskId: record.id,
        receiptSource: 'mcp',
        resultParagraphs: ['渡口流速第二版。'],
      })
      const resAfterReceiptBump = await sendReading({
        action: 'apply',
        session: found2.session,
        index: 0,
        replacement: '渡口流速已确认。',
      })
      expect(resAfterReceiptBump.status).toBe('stale')
    }
  })

  test('M1b 完整导入向导宿主验收：GB18030 分章生成新书副本、无 Git、原件不变，拒绝 README 与同名目录', async () => {
    installSharedVscodeMock()
    const ext = hostState.extModule ?? (await import('../src/extension'))
    hostState.extModule = ext
    const dir = makeTempDir('nc-import-host-')
    const src = path.join(dir, '旧稿.txt')
    const gbkBytes = Buffer.from('d6d0cec4', 'hex') // GB18030 "中文"
    fs.writeFileSync(src, gbkBytes)
    const readme = path.join(dir, 'README.md')
    fs.writeFileSync(readme, '# 说明', 'utf8')

    const globalMap = new Map<string, unknown>()
    const wsMap = new Map<string, unknown>()
    ext.activate({
      extensionUri: FakeUriClass.file(path.resolve(import.meta.dir, '..', 'extension')),
      extensionPath: path.resolve(import.meta.dir, '..', 'extension'),
      subscriptions: [],
      globalState: {
        get: (k: string) => globalMap.get(k),
        update: async (k: string, v: unknown) => {
          if (v === undefined) globalMap.delete(k)
          else globalMap.set(k, v)
        },
      },
      workspaceState: {
        get: (k: string) => wsMap.get(k),
        update: async (k: string, v: unknown) => {
          if (v === undefined) wsMap.delete(k)
          else wsMap.set(k, v)
        },
      },
    } as unknown as import('vscode').ExtensionContext)

    const importCmd = hostState.registeredCommands.get('novelcraft.importManuscript')!
    const dialogQueue: Array<FakeUri[] | undefined> = [[FakeUriClass.file(src)], [FakeUriClass.file(dir)]]
    const inputQueue: Array<string | undefined> = ['导入测试书']
    hostState.errorCalls = []
    hostState.openDialogHandler = async () => dialogQueue.shift()
    hostState.inputBoxHandler = async () => inputQueue.shift()
    hostState.quickPickHandler = async (items) => items[0]
    await importCmd()
    const createdRoot = path.join(dir, '导入测试书')
    expect(fs.existsSync(path.join(createdRoot, 'book.yaml'))).toBe(true)
    expect(fs.existsSync(path.join(createdRoot, 'chapters', 'vol-01', 'ch-0001.md'))).toBe(true)
    expect(fs.existsSync(path.join(createdRoot, '.git'))).toBe(false)
    expect(Buffer.compare(fs.readFileSync(src), gbkBytes)).toBe(0)

    // 拒绝 README
    hostState.errorCalls = []
    await importCmd(FakeUriClass.file(readme))
    expect(hostState.errorCalls.some((m) => m.includes('原件未改动'))).toBe(true)

    // 拒绝同名目录
    hostState.errorCalls = []
    dialogQueue.push([FakeUriClass.file(src)], [FakeUriClass.file(dir)])
    inputQueue.push('导入测试书')
    await importCmd()
    expect(hostState.errorCalls.some((m) => m.includes('已存在'))).toBe(true)

    // 多文件批量导入：自动跳过 README.md，无 .git，原件不变
    const f1 = path.join(dir, '第1章.md')
    const f2 = path.join(dir, '第2章.txt')
    fs.writeFileSync(f1, '第一章 启程\n出发。', 'utf8')
    fs.writeFileSync(f2, Buffer.from('d6d0cec4', 'hex'))
    hostState.errorCalls = []
    dialogQueue.push([FakeUriClass.file(f2), FakeUriClass.file(f1), FakeUriClass.file(readme)], [FakeUriClass.file(dir)])
    inputQueue.push('批量新书')
    await importCmd()
    const batchRoot = path.join(dir, '批量新书')
    expect(fs.existsSync(path.join(batchRoot, 'chapters', 'vol-01', 'ch-0001.md'))).toBe(true)
    expect(fs.existsSync(path.join(batchRoot, 'chapters', 'vol-01', 'ch-0002.md'))).toBe(true)
    expect(fs.existsSync(path.join(batchRoot, 'chapters', 'vol-01', 'ch-0003.md'))).toBe(false)
    expect(fs.existsSync(path.join(batchRoot, '.git'))).toBe(false)
  })

  test('C16 局部安全撤销、C15 外部直接改写与 M3 SecretStorage 授权撤销竞态', async () => {
    installSharedVscodeMock()
    const ext = hostState.extModule ?? (await import('../src/extension'))
    hostState.extModule = ext

    const root = makeTempDir('nc-c16-m3-')
    makeSealBook(root)
    hostState.workspaceFolders = [{ uri: FakeUriClass.file(root), name: '私印测试' }]
    hostState.dirtyTextDocs = []
    const docs = wireDefaultDocHandlers()
    const wsMap = new Map<string, unknown>()
    const globalMap = new Map<string, unknown>()
    const secretMap = new Map<string, string>()

    const ctx = {
      extensionUri: FakeUriClass.file(path.resolve(import.meta.dir, '..', 'extension')),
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
        get: (k: string) => wsMap.get(k),
        update: async (k: string, v: unknown) => {
          if (v === undefined) wsMap.delete(k)
          else wsMap.set(k, v)
        },
      },
      secrets: {
        get: async (k: string) => secretMap.get(k),
        store: async (k: string, v: string) => {
          secretMap.set(k, v)
        },
        delete: async (k: string) => {
          secretMap.delete(k)
        },
      },
    }
    ext.activate(ctx as unknown as import('vscode').ExtensionContext)

    const abs30 = path.join(root, 'chapters', '30.md')
    const doc30 = new FakeTextDocument(abs30, fs.readFileSync(abs30, 'utf8'))
    docs.push(doc30)
    const posted: Array<{ type: string; requestId?: number; result?: Record<string, unknown>; notice?: string; ok?: boolean }> = []
    let handler: ((msg: unknown) => Promise<void> | void) | undefined
    const panel = {
      active: true,
      visible: true,
      title: '30.md',
      webview: {
        html: '',
        options: {},
        onDidReceiveMessage(fn: (msg: unknown) => Promise<void> | void) {
          handler = fn
          return { dispose: () => {} }
        },
        async postMessage(m: unknown) {
          posted.push(m as (typeof posted)[number])
          return true
        },
      },
      reveal() {},
      onDidChangeViewState() {
        return { dispose: () => {} }
      },
      onDidDispose() {
        return { dispose: () => {} }
      },
    }
    await hostState.customProviders.get('novelcraft.chapterEditor')!.resolveCustomTextEditor(doc30, panel, {})
    let seq = 0
    const sendReading = async (request: Record<string, unknown>) => {
      const requestId = ++seq
      await handler!({ type: 'reading', requestId, request })
      return posted.find((m) => m.type === 'readingResult' && m.requestId === requestId)?.result as Record<string, unknown>
    }

    // 1. C16: 应用第 12 章后在末尾续写，局部撤销仅恢复该句且保留后续续写
    const found = await sendReading({ action: 'find', query: '私印' })
    const p12Idx = (found.passages as Array<{ source: string }>).findIndex((p) => p.source === 'chapters/12.md')
    expect(
      (await sendReading({ action: 'apply', session: found.session, index: p12Idx, replacement: '直到这时才敢确定私印。' })).status,
    ).toBe('applied')
    const doc12 = docs.find((d) => d.uri.fsPath.endsWith(path.join('chapters', '12.md')))!
    doc12.setText(doc12.getText() + '\n后续手写段落。\n', { dirty: true })
    expect((await sendReading({ action: 'undo', source: 'chapters/12.md', operation:found.session })).status).toBe('undone')
    expect(doc12.getText()).toContain('直到这时才知道私印。')
    expect(doc12.getText()).toContain('后续手写段落。')

    // 2. C16 冲突：目标段被再次修改后拒绝自动撤销，给出只读对照
    const found2 = await sendReading({ action: 'find', query: '私印' })
    const p7Idx = (found2.passages as Array<{ source: string }>).findIndex((p) => p.source === 'chapters/07.md')
    expect(
      (await sendReading({ action: 'apply', session: found2.session, index: p7Idx, replacement: '像是掌门的私印。' })).status,
    ).toBe('applied')
    const doc7 = docs.find((d) => d.uri.fsPath.endsWith(path.join('chapters', '07.md')))!
    doc7.setText(doc7.getText().replace('像是掌门的私印。', '像是掌门的私印，但有裂纹。'), { dirty: true })
    const undoConflict = await sendReading({ action: 'undo', source: 'chapters/07.md', operation:found2.session })
    expect(undoConflict.status).toBe('undo_conflict')
    expect((undoConflict.compare as { current: string }).current).toContain('裂纹')
    expect(doc7.getText()).toContain('裂纹')

    // 3. M3: SecretStorage 隔离 + 授权撤销中止在途请求 + 受控成功生成隔离任务
    const fakeKey = 'sk-host-secret-isolated-999'
    const inputs = ['https://example.invalid/v1/chat/completions', 'test-m3', fakeKey]
    hostState.inputBoxHandler = async () => inputs.shift()
    await hostState.registeredCommands.get('novelcraft.configureManualModel')!()
    expect(JSON.parse(secretMap.get('novelcraft.manualModel.connection.v2')!)).toEqual({
      url: 'https://example.invalid/v1/chat/completions', model: 'test-m3', key: fakeKey,
    })
    expect(secretMap.has('novelcraft.manualModel.apiKey.v1')).toBe(false)
    expect(JSON.stringify([...globalMap.entries()])).not.toContain('example.invalid')
    expect(JSON.stringify([...globalMap.entries()])).not.toContain(fakeKey)

    const origFetch = globalThis.fetch
    const origWarn = hostState.nextWarningChoice
    hostState.nextWarningChoice = '发送一次'
    try {
      let abortedSeen = false
      let releaseFetch!: () => void
      const fetchStarted = new Promise<void>((resolve) => {
        globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
          resolve()
          init?.signal?.addEventListener('abort', () => {
            abortedSeen = true
          })
          await new Promise<void>((r) => {
            releaseFetch = r
          })
          return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '迟到响应' } }] })
        }) as unknown as typeof fetch
      })

      const ch30 = loadWorkspaceChapters(root, { editorText: true }).find((c) => c.sourcePath === 'chapters/30.md')!
      const sel = {
        includeStyleGuide: false,
        includePrevTail: false,
        includeRecentSummaries: false,
        selectedEntryKeys: [],
        selectedForeshadowingIds: [],
      }
      const pack = assembleContextPack({
        chapter: ch30,
        allChapters: loadWorkspaceChapters(root, { editorText: true }),
        entries: [],
        currentBranch: 'main',
        selectionText: ch30.paragraphs[0],
        selection: sel,
        budgetTokens: 4800,
      })

      const beforeText = doc30.getText()
      const inflight = handler!({
        type: 'handoffAssistant',
        custom: true,
        materials: { selection: sel, markdown: pack.markdown },
        requestId: 901,
        version: doc30.version,
        instruction: '核对',
        markdown: buildModelPreview('核对', ch30.paragraphs[0], pack.markdown),
        selectionText: ch30.paragraphs[0],
        line: 0,
        fromOffset: 0,
        toOffset: ch30.paragraphs[0].length,
        openSidebar: false,
        copy: false,
      })
      await fetchStarted
      await hostState.registeredCommands.get('novelcraft.disableManualModel')!()
      expect(abortedSeen).toBe(true)
      expect(secretMap.has('novelcraft.manualModel.connection.v2')).toBe(false)
      expect(secretMap.has('novelcraft.manualModel.apiKey.v1')).toBe(false)
      releaseFetch()
      await inflight
      expect(doc30.getText()).toBe(beforeText)
      expect(posted.find((m) => m.type === 'handoffResult' && m.requestId === 901)?.ok).toBe(false)

      // 重新配置后正常放行一次，应生成隔离任务且不改写正文
      const inputs2 = ['https://example.invalid/v1/chat/completions', 'test-m3', fakeKey]
      hostState.inputBoxHandler = async () => inputs2.shift()
      await hostState.registeredCommands.get('novelcraft.configureManualModel')!()
      const sentBodies: string[] = []
      globalThis.fetch = (async (_url: string, init?: RequestInit) => {
        sentBodies.push(String(init?.body))
        return Response.json({
          choices: [{ finish_reason: 'stop', message: { content: '她低头握紧私印。' } }],
          usage: {prompt_tokens:127, completion_tokens:87, prompt_cache_hit_tokens:64},
        })
      }) as unknown as typeof fetch
      const request = {
        type: 'handoffAssistant',
        custom: true,
        materials: { selection: sel, markdown: pack.markdown },
        requestId: 902,
        version: doc30.version,
        instruction: '核对',
        markdown: buildModelPreview('核对', ch30.paragraphs[0], pack.markdown),
        selectionText: ch30.paragraphs[0],
        line: 0,
        fromOffset: 0,
        toOffset: ch30.paragraphs[0].length,
        openSidebar: false,
        copy: false,
      }
      await handler!({...request, requestId:903, markdown:request.markdown+'未经预览的后文'})
      expect(posted.find(m => m.requestId === 903)?.ok).toBe(false)
      expect(sentBodies.length).toBe(0)
      await handler!(request)
      expect(sentBodies).toHaveLength(1)
      expect(JSON.parse(sentBodies[0]).messages[1].content).toBe(request.markdown)
      expect(JSON.stringify(posted)).toContain('缓存命中 64 词元')
      expect(JSON.stringify(posted)).not.toContain(fakeKey)
      expect(posted.find((m) => m.type === 'handoffResult' && m.requestId === 902)?.ok).toBe(true)
      const oldEnv = [process.env.NOVELCRAFT_CHAT_URL,process.env.NOVELCRAFT_MODEL,process.env.NOVELCRAFT_API_KEY]
      try {
        process.env.NOVELCRAFT_CHAT_URL = 'https://example.invalid/v1/chat/completions'
        process.env.NOVELCRAFT_MODEL = 'env-model'
        process.env.NOVELCRAFT_API_KEY = fakeKey
        await hostState.registeredCommands.get('novelcraft.disableManualModel')!()
        await handler!({...request, requestId:904})
        expect(globalMap.get('novelcraft.manualModel.source.v1')).toBe('disabled')
        expect(posted.find(m=>m.requestId===904)?.ok).toBe(false)
        expect(sentBodies).toHaveLength(1)
      } finally {
        for(const [i,name] of ['NOVELCRAFT_CHAT_URL','NOVELCRAFT_MODEL','NOVELCRAFT_API_KEY'].entries()) {
          const old = oldEnv[i]
          if(old===undefined) delete process.env[name]
          else process.env[name]=old
        }
      }
      expect(doc30.getText()).toBe(beforeText)
      doc30.setText('灯灭了。<!-- @note: 不得误送 -->')
      for (const custom of [false,true]) {
        const requestId = custom ? 905 : 906
        await handler!({...request,custom,requestId,materials:undefined,version:doc30.version,
          selectionText:doc30.getText(),toOffset:doc30.getText().length})
        expect(posted.find(m=>m.requestId===requestId)?.notice).toContain('作者批注')
      }
      expect(sentBodies).toHaveLength(1)
    } finally {
      globalThis.fetch = origFetch
      hostState.nextWarningChoice = origWarn
    }
  })
})

test('扁平书稿对读使用其他章未保存文本，出现相同段落后拒绝挪位撤销', async () => {
  installSharedVscodeMock()
  const ext = hostState.extModule ?? (await import('../src/extension'))
  hostState.extModule = ext
  const root = makeTempDir()
  fs.writeFileSync(path.join(root,'book.yaml'), 'title: 纸伞')
  fs.writeFileSync(path.join(root,'30.md'), '书末。')
  fs.writeFileSync(path.join(root,'README.md'), '藏青纸伞。')
  const target = path.join(root,'12.markdown')
  fs.writeFileSync(target, '磁盘旧稿。')
  hostState.workspaceFolders = [{ uri: FakeUriClass.file(root), name:'纸伞' }]
  hostState.dirtyTextDocs = []
  const docs = wireDefaultDocHandlers()
  const open = new FakeTextDocument(target,'磁盘旧稿。')
  open.setText('藏青纸伞。\n\n灯亮了。',{dirty:true})
  docs.push(open)
  const {sendReading} = await setupChapterPanel(ext,root,'30.md',new Map())
  const old = await sendReading({action:'find',query:'磁盘旧稿'})
  expect(old.passages).toEqual([])
  const found = await sendReading({action:'find',query:'藏青纸伞'})
  expect(found.passages).toHaveLength(1)
  expect((await sendReading({action:'apply',session:found.session,index:0,replacement:'灯亮了。'})).status).toBe('applied')
  open.setText('作者续写。\n\n灯亮了。',{dirty:true})
  expect((await sendReading({action:'undo',source:'12.markdown',operation:found.session})).status).toBe('undo_conflict')
  expect(open.getText()).toBe('作者续写。\n\n灯亮了。')
  expect(fs.readFileSync(target,'utf8')).toBe('磁盘旧稿。')
})

test('工作台重读来源，拒绝过时预览，确认只改编辑器一处且不代存草稿', async () => {
  installSharedVscodeMock()
  const ext = hostState.extModule ?? (await import('../src/extension'))
  hostState.extModule = ext
  const root = makeTempDir()
  makeSealBook(root)
  const chapter = 'chapters/30.md'
  const file = path.join(root,chapter)
  const source = path.join(root,'results','ferry.json')
  const original = '流速 0.8 m/s [@ferry]。\n\n尾段。'
  fs.writeFileSync(file, original)
  hostState.workspaceFolders = [{ uri: FakeUriClass.file(root), name:'渡口' }]
  hostState.dirtyTextDocs = []
  wireDefaultDocHandlers()
  const {doc} = await setupChapterPanel(ext,root,chapter,new Map())
  const draft = original + '\n\n未保存草稿。'
  doc.setText(draft, {dirty:true})
  await hostState.registeredCommands.get('novelcraft.openDataWorkbench')!(FakeUriClass.file(file))
  const panel = hostState.createdPanels.filter(p=>p.viewType==='novelcraft.dataWorkbench').at(-1)!
  await panel.messageHandler!({type:'ready'})
  const latest = () => panel.posted.at(-1) as {state:{model:import('../../core/src').DataWorkbenchModel};notice?:string}
  const preview = () => latest().state.model.metrics.flatMap(m=>m.usages).find(u=>u.preview)?.preview
  const old = preview()
  expect(old?.replacement).toBe('1.2 m/s')
  fs.writeFileSync(source, JSON.stringify({speed:1.6}))
  await panel.messageHandler!({type:'syncDataUsage', ...old})
  expect(latest().notice).toContain('已变化')
  expect(doc.getText()).toBe(draft)
  const fresh = preview()
  expect(fresh?.replacement).toBe('1.6 m/s')
  const pendingSource = new FakeTextDocument(source, '{"speed":2}')
  pendingSource.isDirty = true
  hostState.dirtyTextDocs.push(pendingSource)
  await panel.messageHandler!({type:'syncDataUsage', ...fresh})
  expect(latest().notice).toContain('未保存')
  expect(doc.getText()).toBe(draft)
  hostState.dirtyTextDocs.pop()
  fs.writeFileSync(file, original + '\r\n')
  await panel.messageHandler!({type:'syncDataUsage', ...fresh})
  expect(latest().notice).toContain('换行格式')
  expect(doc.getText()).toBe(draft)
  fs.writeFileSync(file, original)
  await panel.messageHandler!({type:'syncDataUsage', ...fresh})
  expect(latest().notice).toContain('核对并保存')
  expect(doc.getText()).toBe(draft.replace('0.8 m/s','1.6 m/s'))
  expect(doc.isDirty).toBe(true)
  expect(fs.readFileSync(file,'utf8')).toBe(original)
  expect(latest().state.model.totalDrifts).toBe(0)
})

test('宿主统一换行时，应用与撤销检查磁盘字节，拒绝意外归一化', async () => {
  installSharedVscodeMock()
  const ext = hostState.extModule ?? (await import('../src/extension'))
  hostState.extModule = ext
  const root = makeTempDir()
  makeSealBook(root)
  const target = 'chapters/30.md'
  const file = path.join(root,target)
  const raw = '晚潮退了。\n\n她撑开纸伞。\r\n'
  const normal = raw.replace('\r\n','\n')
  fs.writeFileSync(file,raw)
  hostState.workspaceFolders = [{uri:FakeUriClass.file(root),name:'渡口'}]
  hostState.dirtyTextDocs = []
  wireDefaultDocHandlers()
  const {doc,sendReading} = await setupChapterPanel(ext,root,target,new Map())
  doc.setText(normal)
  const apply = async () => {
    const found = await sendReading({action:'find',query:'晚潮'})
    return sendReading({action:'apply',session:found.session,index:0,replacement:'夜潮退了。'})
  }
  expect((await apply()).status).toBe('line_endings')
  expect(doc.getText()).toBe(normal)
  expect(fs.readFileSync(file,'utf8')).toBe(raw)
  fs.writeFileSync(file,normal)
  expect((await apply()).status).toBe('applied')
  fs.writeFileSync(file,raw)
  const [candidate] = (await sendReading({action:'check'})).undoable as {operation:string}[]
  expect((await sendReading({action:'undo',source:target,operation:candidate.operation})).status).toBe('line_endings')
  expect(doc.getText()).toBe(normal.replace('晚潮','夜潮'))
})

test('预览 17 订阅通道全链路（宿主发单 → 真 Stdio MCP 读单/核对/交回执 → 宿主应用/撤销）、跨剧情线与双通道隔离', async () => {
  installSharedVscodeMock()
  const ext = hostState.extModule ?? (await import('../src/extension'))
  hostState.extModule = ext
  const root = makeTempDir('nc-sub-e2e-')
  const mcpScript = path.resolve(import.meta.dir, '..', '..', 'antigravity-plugin', 'src', 'mcp-server.ts')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' })
  const callMcp = (name: string, args: Record<string, unknown>) => {
    const req = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n'
    const out = execFileSync('bun', [mcpScript], { input: req, encoding: 'utf8', windowsHide: true })
    return {
      raw: out,
      data: JSON.parse(JSON.parse(out.trim()).result.content[0].text) as Record<string, unknown>,
    }
  }

  fs.mkdirSync(path.join(root, 'chapters'), { recursive: true })
  fs.mkdirSync(path.join(root, 'entities'), { recursive: true })
  fs.writeFileSync(path.join(root, 'book.yaml'), 'title: 双通道验收集\nkind: novel\n', 'utf8')
  const chRel = 'chapters/01.md'
  const chAbs = path.join(root, 'chapters', '01.md')
  const chRaw = '---\nid: ch-01\ntitle: 第一章 断桥\norder: 1\n---\n灯灭了。<!-- @note: 私人批注不得外泄 -->\n'
  fs.writeFileSync(chAbs, chRaw, 'utf8')
  fs.writeFileSync(
    path.join(root, 'entities', 'su-main.md'),
    '---\nid: char-su-main\nname: 苏晴-主线\ntype: character\nbranch: main\navailableFromChapter: ch-01\nsummary: 右手无伤\n---\n主线状态：右手无伤。\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(root, 'entities', 'su-unselected.md'),
    '---\nid: char-su-secret\nname: 未勾选秘密\ntype: character\nbranch: main\nsummary: 绝密背景\n---\n未勾选秘密：不得夹带到工单。\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(root, 'entities', 'su-alt.md'),
    '---\nid: char-su-alt\nname: 苏晴-支线\ntype: character\nbranch: story/alt\nsummary: 右手受伤\n---\n支线状态：右手受伤。\n',
    'utf8',
  )

  git('init', '-b', 'main')
  git('config', 'core.autocrlf', 'false')
  git('config', 'user.name', 'Test Author')
  git('config', 'user.email', 'test@example.invalid')
  git('add', '.')
  git('commit', '-m', 'init')
  git('branch', 'story/alt')

  hostState.workspaceFolders = [{ uri: FakeUriClass.file(root), name: '双通道验收集' }]
  hostState.dirtyTextDocs = []
  const docs = wireDefaultDocHandlers()
  const wsMap = new Map<string, unknown>()
  const { doc, sendReading, sendMessage, posted } = await setupChapterPanel(ext, root, chRel, wsMap)

  // 1. 宿主在 main 分支发起订阅通道工单，仅勾选主线人物
  const chapters = loadWorkspaceChapters(root, { editorText: true })
  const entries = loadWorkspaceEntries(root)
  const ch01 = chapters.find((c) => c.sourcePath === chRel)!
  const sel = {
    includeStyleGuide: false,
    includePrevTail: false,
    includeRecentSummaries: false,
    selectedEntryKeys: ['path:entities/su-main.md'],
    selectedForeshadowingIds: [],
  }
  const pack = assembleContextPack({
    chapter: ch01,
    allChapters: chapters,
    entries,
    currentBranch: 'main',
    selectionText: '灯灭了。',
    selection: sel,
    budgetTokens: 4800,
  })
  expect(pack.markdown).toContain('右手无伤')
  expect(pack.markdown).not.toContain('未勾选秘密')

  const request = {
    type: 'handoffAssistant',
    custom: false,
    requestId: 1701,
    version: doc.version,
    instruction: '精简动作',
    markdown: buildRevisionTaskMarkdown({heading:ch01.title,chapter:ch01,entries:[],sourceText:'灯灭了。',instruction:'精简动作',context:pack}),
    materials: { selection: sel, markdown: pack.markdown },
    selectionText: '灯灭了。',
    line: 0,
    fromOffset: 0,
    toOffset: 4,
    openSidebar: false,
    copy: false,
  }
  await sendMessage({...request, requestId:1699, markdown:request.markdown+'额外资料'})
  expect(posted.find(m => m.requestId === 1699)?.ok).toBe(false)
  expect(fs.existsSync(path.join(root,'.novel','tasks','active-task.md'))).toBe(false)
  await sendMessage({...request, requestId:1700})
  const canceled = posted.find(m => m.requestId === 1700)?.taskId
  expect(typeof canceled).toBe('string')
  const cancel = {type:'withdrawTask', taskId:canceled, expectedSourcePath:chRel, expectedBranch:'main',receiptVersion:''}
  await sendMessage({...cancel,expectedBranch:'story/alt'})
  expect(readRevisionTaskRecord(root,String(canceled))?.status).toBe('generated')
  await sendMessage(cancel)
  expect(readRevisionTaskRecord(root,String(canceled))?.status).toBe('withdrawn')
  expect(callMcp('novel_get_active_writing_context',{workspaceRoot:root}).data.found).toBe(false)
  expect(callMcp('novel_check_revision_task',{workspaceRoot:root,chapterPath:chRel,taskId:canceled}).data.ok).toBe(false)
  expect(callMcp('novel_submit_revision_result',{workspaceRoot:root,chapterPath:chRel,taskId:canceled,replacement:'不应收到。'}).data.ok).toBe(false)
  expect(fs.readFileSync(chAbs,'utf8')).toBe(chRaw)
  await sendMessage(request)
  const handoff = posted.find((m) => m.type === 'handoffResult' && m.requestId === 1701) as
    | { ok: boolean; taskId?: string }
    | undefined
  expect(handoff?.ok).toBe(true)
  const taskId = handoff!.taskId!

  // 2. 真 Stdio MCP 读取活动上下文与核对工单（只含勾选材料，不含未勾选秘密和私人批注）
  const activeRes = callMcp('novel_get_active_writing_context', { workspaceRoot: root })
  expect(activeRes.data.found).toBe(true)
  const activeMd = String((activeRes.data.contextPack as { markdown: string }).markdown)
  expect(activeMd).toContain('右手无伤')
  expect(activeMd).toStartWith(request.markdown)
  expect(activeMd).not.toContain('.novel/proposals')
  expect(posted.find(m => m.requestId === 1701)?.ticket).toBe(activeMd)
  expect(activeMd).not.toContain('未勾选秘密')
  expect(activeMd).not.toContain('私人批注')

  const checkOk = callMcp('novel_check_revision_task', { workspaceRoot: root, taskId, chapterPath: chRel })
  expect(checkOk.data.ok).toBe(true)
  expect(checkOk.raw).not.toContain('私人批注')

  // 3. 切到 story/alt 分支：MCP 全部跨线拦截
  git('checkout', 'story/alt')
  expect(callMcp('novel_get_active_writing_context', { workspaceRoot: root }).data.found).toBe(false)
  expect(callMcp('novel_check_revision_task', { workspaceRoot: root, taskId, chapterPath: chRel }).data.ok).toBe(false)
  expect(
    callMcp('novel_submit_revision_result', {
      workspaceRoot: root,
      taskId,
      chapterPath: chRel,
      replacement: '灯熄了。',
    }).data.ok,
  ).toBe(false)

  // 4. 切回 main 分支提交 MCP 回执（只写入工单记录，绝不改写磁盘原稿）
  git('checkout', 'main')
  const submitRes = callMcp('novel_submit_revision_result', {
    workspaceRoot: root,
    taskId,
    chapterPath: chRel,
    replacement: '灯熄了。',
    proposals: [{ from: '灯灭了。', to: '灯熄了。', why: '动词更克制' }],
    summary: '订阅助手已改写',
  })
  expect(submitRes.data.ok).toBe(true)
  expect(fs.readFileSync(chAbs, 'utf8')).toBe(chRaw)
  const recAfterSubmit = readRevisionTaskRecord(root, taskId)!
  await sendMessage({...cancel,taskId}) // A stale confirmation must not dismiss the new receipt.
  expect(readRevisionTaskRecord(root,taskId)?.status).toBe('pending_review')
  expect(recAfterSubmit.status).toBe('pending_review')
  expect(recAfterSubmit.receiptSource).toBe('mcp')

  // 5. 双通道隔离：自配工单拒绝被 MCP 读取、核对或提交回执（即使活动指针异常指向自配工单）
  const customTask = createManagedRevisionTask(root, {
    isolated: true,
    sourcePath: chRel,
    chapterId: 'ch-01',
    chapterTitle: '第一章 断桥',
    originalRaw: chRaw,
    baseParagraphs: ch01.paragraphs,
    line: 0,
    fromOffset: 0,
    toOffset: 4,
    selectionText: '灯灭了。',
    instruction: '自配试改',
    markdown: '# 自配隔离工单',
  }).record
  expect(
    callMcp('novel_check_revision_task', { workspaceRoot: root, taskId: customTask.id, chapterPath: chRel }).data.ok,
  ).toBe(false)
  expect(
    callMcp('novel_submit_revision_result', {
      workspaceRoot: root,
      taskId: customTask.id,
      chapterPath: chRel,
      replacement: '灯暗了。',
    }).data.ok,
  ).toBe(false)
  writeActiveWritingContext(root, {
    branch: 'main',
    chapterPath: chRel,
    chapterId: 'ch-01',
    chapterTitle: '第一章 断桥',
    line: 0,
    fromOffset: 0,
    toOffset: 4,
    selectionText: '灯灭了。',
    taskId: customTask.id,
    taskPath: customTask.taskPath,
  })
  expect(callMcp('novel_get_active_writing_context', { workspaceRoot: root }).data.found).toBe(false)

  // 6. 宿主对读：在 main 载入回执 -> 切到 story/alt 应用被拒 -> 切回 main 应用与撤销逐字节还原
  const receipt = recAfterSubmit.receiptVersion ?? recAfterSubmit.receiptVerifiedAt
  const foundOnMain = await sendReading({ action: 'find', query: '', taskId, receipt })
  expect(foundOnMain.status).toBe('ready')
  expect((foundOnMain.passages as Array<{ candidate?: string }>)[0]?.candidate).toContain('灯熄了。')

  git('checkout', 'story/alt')
  const blockedOnAlt = await sendReading({
    action: 'apply',
    session: foundOnMain.session,
    index: 0,
    replacement: (foundOnMain.passages as Array<{ candidate: string }>)[0].candidate,
  })
  expect(blockedOnAlt.status).toBe('stale')
  expect(doc.getText()).toBe(chRaw)

  git('checkout', 'main')
  // 切线后原面板已进入 branchPaused 保护态，切回主线需重开面板才能继续写入
  const reopened = await setupChapterPanel(ext, root, chRel, wsMap)
  const foundAgain = await reopened.sendReading({ action: 'find', query: '', taskId, receipt })
  expect(foundAgain.status).toBe('ready')
  const candText = (foundAgain.passages as Array<{ candidate: string }>)[0].candidate
  const applied = await reopened.sendReading({
    action: 'apply',
    session: foundAgain.session,
    index: 0,
    replacement: candText,
  })
  expect(applied.status).toBe('applied')
  expect(reopened.doc.getText()).toBe(chRaw.replace('灯灭了。', '灯熄了。'))
  expect(readRevisionTaskRecord(root, taskId)?.status).toBe('completed')

  // 确保撤销前文档在内存列表里且磁盘一致
  const doc01 = docs.find((d) => d.uri.fsPath.toLowerCase() === chAbs.toLowerCase())!
  expect(doc01.getText()).toBe(chRaw.replace('灯灭了。', '灯熄了。'))
  const undone = await reopened.sendReading({ action: 'undo', source: chRel, operation:foundAgain.session })
  expect(undone.status).toBe('undone')
  expect(doc01.getText()).toBe(chRaw)
  // 预览 21：撤销后 check 准确区分「已撤销到编辑器，尚未保存」与「已撤销并保存」
  expect(String((await reopened.sendReading({ action: 'check' })).report)).toContain('已撤销到编辑器，尚未保存')
  doc01.isDirty = false
  fs.writeFileSync(chAbs, doc01.getText(), 'utf8')
  expect(String((await reopened.sendReading({ action: 'check' })).report)).toContain('已撤销并保存，磁盘与编辑器一致')
}, 15000)

test('预览 17 异常退出 / 宿主重启恢复复验（未确认操作、已保存撤销、本机手改与未决回执）', async () => {
  installSharedVscodeMock()
  const ext = hostState.extModule ?? (await import('../src/extension'))
  hostState.extModule = ext
  const sha = (s: string) => createHash('sha256').update(s).digest('hex')

  // 共享模拟持久化 workspaceState，每次“重启”新建面板与空 dirtyTextDocs
  const restartPanel = async (root: string, chRel: string, wsMap: Map<string, unknown>) => {
    hostState.workspaceFolders = [{ uri: FakeUriClass.file(root), name: '恢复验收集' }]
    hostState.dirtyTextDocs = []
    const docs = wireDefaultDocHandlers()
    const res = await setupChapterPanel(ext, root, chRel, wsMap)
    return { ...res, docs }
  }

  // 核对后同章又有一笔新操作，旧面板与旧确认都不能误撤后来的一笔。
  {
    const root = makeTempDir('nc-recover-id-')
    makeSealBook(root)
    const wsMap = new Map<string, unknown>()
    const file = path.join(root,'chapters','12.md')
    const disk = fs.readFileSync(file,'utf8')
    const panel = await restartPanel(root,'chapters/30.md',wsMap)
    const revise = async (text:string) => {
      const f = await panel.sendReading({action:'find',query:'私印'})
      const index = (f.passages as Array<{source:string}>).findIndex(p=>p.source === 'chapters/12.md')
      expect((await panel.sendReading({action:'apply',session:f.session,index,replacement:text})).status).toBe('applied')
      return {source:'chapters/12.md',operation:f.session}
    }
    const first = await revise('那还是掌门的私印。')
    const preview = await panel.sendReading({...first,action:'inspectUndo'})
    expect(preview.status).toBe('undo_preview')
    const second = await revise('像是掌门的私印。')
    const doc = panel.docs.find(d=>d.uri.fsPath.toLowerCase()===file.toLowerCase())!
    const current = doc.getText()
    expect((await panel.sendReading({...first,action:'undo'})).status).toBe('stale')
    expect(doc.getText()).toBe(current)
    expect((await panel.sendReading({...second,action:'undo'})).status).toBe('undone')
    expect(doc.getText()).toContain('那还是掌门的私印。')
    expect(fs.readFileSync(file,'utf8')).toBe(disk)
  }

  // 1. applyEdit 前崩溃：重启后 check 报告现稿与操作前相同，undo 拒绝猜测（stale）
  {
    const root = makeTempDir('nc-recover-1-')
    makeSealBook(root)
    const wsMap = new Map<string, unknown>()
    const ch12 = path.join(root, 'chapters', '12.md')
    const before = fs.readFileSync(ch12, 'utf8')
    const s1 = await restartPanel(root, 'chapters/30.md', wsMap)
    hostState.applyEditHandler = async () => {
      throw new Error('crash before edit')
    }
    const f = await s1.sendReading({ action: 'find', query: '私印' })
    const idx12 = (f.passages as Array<{ source: string }>).findIndex((p) => p.source === 'chapters/12.md')
    expect(
      (await s1.sendReading({ action: 'apply', session: f.session, index: idx12, replacement: '直到这时才敢确定私印。' }))
        .status,
    ).toBe('unknown')

    // 模拟宿主重启
    const s2 = await restartPanel(root, 'chapters/30.md', wsMap)
    expect(String((await s2.sendReading({ action: 'check' })).report)).toContain('现稿与操作前相同')
    expect((await s2.sendReading({ action: 'undo', source: 'chapters/12.md', operation:f.session })).status).toBe('stale')
    expect(fs.readFileSync(ch12, 'utf8')).toBe(before)
  }

  // 2. applyEdit 落地落盘后、标 verified:true 前崩溃：重启后 check 报告内容已一致来源未确认，undo 返回 stale
  {
    const root = makeTempDir('nc-recover-2-')
    makeSealBook(root)
    const wsMap = new Map<string, unknown>()
    const ch12 = path.join(root, 'chapters', '12.md')
    const s1 = await restartPanel(root, 'chapters/30.md', wsMap)
    hostState.applyEditHandler = async (edit) => {
      for (const op of edit.ops) {
        const d = s1.docs.find((x) => x.uri.fsPath.toLowerCase() === op.uri.fsPath.toLowerCase())
        d?.applyReplace(op.range, op.text)
        if (d) fs.writeFileSync(d.uri.fsPath, d.getText(), 'utf8')
      }
      throw new Error('crash after edit landed')
    }
    const f = await s1.sendReading({ action: 'find', query: '私印' })
    const idx12 = (f.passages as Array<{ source: string }>).findIndex((p) => p.source === 'chapters/12.md')
    expect(
      (await s1.sendReading({ action: 'apply', session: f.session, index: idx12, replacement: '直到这时才敢确定私印。' }))
        .status,
    ).toBe('unknown')

    // 模拟宿主重启
    const s2 = await restartPanel(root, 'chapters/30.md', wsMap)
    expect(String((await s2.sendReading({ action: 'check' })).report)).toContain('内容已一致，来源未确认')
    expect((await s2.sendReading({ action: 'undo', source: 'chapters/12.md', operation:f.session })).status).toBe('stale')
  }

  // 3. 正常 apply + 保存落盘后重启：重启后 check 报告已保存一致，undo 成功精准还原
  {
    const root = makeTempDir('nc-recover-3-')
    makeSealBook(root)
    const wsMap = new Map<string, unknown>()
    const ch12 = path.join(root, 'chapters', '12.md')
    const original = fs.readFileSync(ch12, 'utf8')
    const s1 = await restartPanel(root, 'chapters/30.md', wsMap)
    const f = await s1.sendReading({ action: 'find', query: '私印' })
    const idx12 = (f.passages as Array<{ source: string }>).findIndex((p) => p.source === 'chapters/12.md')
    expect(
      (await s1.sendReading({ action: 'apply', session: f.session, index: idx12, replacement: '直到这时才敢确定私印。' }))
        .status,
    ).toBe('applied')
    const doc12 = s1.docs.find((d) => d.uri.fsPath.toLowerCase() === ch12.toLowerCase())!
    fs.writeFileSync(ch12, doc12.getText(), 'utf8')

    // 模拟宿主重启
    const s2 = await restartPanel(root, 'chapters/30.md', wsMap)
    const audit = await s2.sendReading({ action: 'check' })
    expect(String(audit.report)).toContain('已保存，磁盘与编辑器一致')
    const [item] = audit.undoable as {source:string;operation:string}[]
    expect(f.session).toBe(item.operation)
    const saved = fs.readFileSync(ch12,'utf8')
    const preview = await s2.sendReading({ ...item, action:'inspectUndo' })
    expect(preview.status).toBe('undo_preview')
    expect(preview.applied).toBe('直到这时才敢确定私印。')
    expect(fs.readFileSync(ch12,'utf8')).toBe(saved)
    const wrong = {...item, operation:'older'}
    expect((await s2.sendReading({...wrong,action:'inspectUndo'})).status).toBe('stale')
    expect((await s2.sendReading({...wrong,action:'undo'})).status).toBe('stale')
    expect((await s2.sendReading({...item,action:'undo'})).status).toBe('undone')
    expect((await s2.sendReading({...item,action:'undo'})).status).toBe('stale')
    expect((await s2.sendReading({ action:'check' })).undoable).toEqual([])
    const reopened12 = s2.docs.find((d) => d.uri.fsPath.toLowerCase() === ch12.toLowerCase())!
    expect(sha(reopened12.getText())).toBe(sha(original))
  }

  // 4. stash 本机手改后重启：restore 精确取回暂存
  {
    const root = makeTempDir('nc-recover-4-')
    makeSealBook(root)
    const wsMap = new Map<string, unknown>()
    const s1 = await restartPanel(root, 'chapters/30.md', wsMap)
    const f = await s1.sendReading({ action: 'find', query: '私印' })
    const idx12 = (f.passages as Array<{ source: string }>).findIndex((p) => p.source === 'chapters/12.md')
    const origText = (f.passages as Array<{ text: string }>)[idx12].text
    expect(
      (await s1.sendReading({ action: 'stash', session: f.session, index: idx12, draft: '暂存的手动润色句。' }))
        .status,
    ).toBe('stashed')

    // 模拟宿主重启
    const s2 = await restartPanel(root, 'chapters/30.md', wsMap)
    const restored = await s2.sendReading({ action: 'restore' })
    expect(restored.status).toBe('restored')
    expect(restored.source).toBe('chapters/12.md')
    expect(restored.text).toBe(origText)
    expect(restored.draft).toBe('暂存的手动润色句。')
  }

  // 5. pending_review 工单在重启后仍可载入并核对应用
  {
    const root = makeTempDir('nc-recover-5-')
    makeSealBook(root)
    const wsMap = new Map<string, unknown>()
    const ch12 = path.join(root, 'chapters', '12.md')
    const raw12 = fs.readFileSync(ch12, 'utf8')
    const chObj = loadWorkspaceChapters(root).find((c) => c.sourcePath === 'chapters/12.md')!
    const created = createManagedRevisionTask(root, {
      sourcePath: 'chapters/12.md',
      chapterId: chObj.id,
      chapterTitle: chObj.title,
      originalRaw: raw12,
      baseParagraphs: chObj.paragraphs,
      line: 0,
      fromOffset: 0,
      toOffset: chObj.paragraphs[0].length,
      selectionText: chObj.paragraphs[0],
      instruction: '更谨慎的语气',
      markdown: '# 重启恢复工单',
    }).record
    const recRes = recordRevisionTaskResult(root, {
      taskId: created.id,
      chapterPath: 'chapters/12.md',
      resultParagraphs: ['直到这时才隐约猜到私印。'],
      receiptSource: 'mcp',
    })
    expect(recRes.ok).toBe(true)

    // 模拟重启后重新打开第 12 章面板，核对并应用待审回执
    const s2 = await restartPanel(root, 'chapters/12.md', wsMap)
    const receipt = recRes.record!.receiptVersion ?? recRes.record!.receiptVerifiedAt
    const found = await s2.sendReading({ action: 'find', query: '', taskId: created.id, receipt })
    expect(found.status).toBe('ready')
    expect((found.passages as Array<{ candidate?: string }>)[0]?.candidate).toBe('直到这时才隐约猜到私印。')
    const applied = await s2.sendReading({
      action: 'apply',
      session: found.session,
      index: 0,
      replacement: '直到这时才隐约猜到私印。',
    })
    expect(applied.status).toBe('applied')
    expect(readRevisionTaskRecord(root, created.id)?.status).toBe('completed')
  }
})

test('预览 20 学术派生公式宿主工作台同步：台词排除、输入源/定义词条未保存拦截、单处精准替换不代存', async () => {
  installSharedVscodeMock()
  const ext = hostState.extModule ?? (await import('../src/extension'))
  hostState.extModule = ext
  const root = makeTempDir('nc-derived-host-')
  fs.mkdirSync(path.join(root, 'chapters'), { recursive: true })
  fs.mkdirSync(path.join(root, 'entities'), { recursive: true })
  fs.mkdirSync(path.join(root, 'results'), { recursive: true })
  fs.writeFileSync(path.join(root, 'book.yaml'), 'title: 渡口派生验收\nkind: academic\n', 'utf8')
  const jsonFile = path.join(root, 'results', 'ferry.json')
  const entityFile = path.join(root, 'entities', 'ferry.md')
  const chRel = 'chapters/02.md'
  const chFile = path.join(root, 'chapters', '02.md')
  fs.writeFileSync(jsonFile, JSON.stringify({ speed: 0.8 }), 'utf8')
  fs.writeFileSync(
    entityFile,
    [
      '---',
      'id: ferry',
      'name: 渡口',
      'type: data',
      'dataBindings:',
      '  - id: ferry-time',
      '    file: results/ferry.json',
      '    key: crossing_s',
      '    unit: 秒',
      '    formula: distance / speed',
      '    inputs:',
      '      distance: 360',
      '      speed:',
      '        file: results/ferry.json',
      '        key: speed',
      '---',
      '宽 360 米渡口横渡时长推导。',
    ].join('\n'),
    'utf8',
  )
  const original =
    '---\nid: ch-02\ntitle: 第二章 渡口\norder: 2\n---\n按新流速计算横渡用时 300 秒 [@ferry:ferry-time]。\n\n船夫说：“怕是要 300 秒才到。” [@ferry:ferry-time]\n'
  fs.writeFileSync(chFile, original, 'utf8')

  hostState.workspaceFolders = [{ uri: FakeUriClass.file(root), name: '渡口派生验收' }]
  hostState.dirtyTextDocs = []
  wireDefaultDocHandlers()
  const { doc } = await setupChapterPanel(ext, root, chRel, new Map())
  const draft = original + '\n未保存草稿续写。\n'
  doc.setText(draft, { dirty: true })

  await hostState.registeredCommands.get('novelcraft.openDataWorkbench')!(FakeUriClass.file(chFile))
  const panel = hostState.createdPanels.filter((p) => p.viewType === 'novelcraft.dataWorkbench').at(-1)!
  await panel.messageHandler!({ type: 'ready' })
  const latest = () => panel.posted.at(-1) as { state: { model: import('../../core/src').DataWorkbenchModel }; notice?: string }
  const model = latest().state.model
  const metric = model.metrics.find((m) => m.key === 'crossing_s')!
  expect(metric.liveValue).toBe(450)
  expect(metric.excludedUsages?.length).toBe(1)
  expect(metric.excludedUsages?.[0].reason).toBe('dialogue')
  const preview = metric.usages.find((u) => u.preview)?.preview
  expect(preview?.expectedText).toBe('300 秒')
  expect(preview?.replacement).toBe('450 秒')

  // 公式输入源文件有未保存修改时拒绝写入
  const dirtyJson = new FakeTextDocument(jsonFile, JSON.stringify({ speed: 0.6 }))
  dirtyJson.isDirty = true
  hostState.dirtyTextDocs.push(dirtyJson)
  await panel.messageHandler!({ type: 'syncDataUsage', ...preview })
  expect(latest().notice).toContain('未保存')
  expect(doc.getText()).toBe(draft)
  hostState.dirtyTextDocs.pop()

  // 公式定义词条有未保存修改时拒绝写入
  const dirtyEntity = new FakeTextDocument(entityFile, fs.readFileSync(entityFile, 'utf8') + '\n未保存备注')
  dirtyEntity.isDirty = true
  hostState.dirtyTextDocs.push(dirtyEntity)
  await panel.messageHandler!({ type: 'syncDataUsage', ...preview })
  expect(latest().notice).toContain('未保存')
  expect(doc.getText()).toBe(draft)
  hostState.dirtyTextDocs.pop()

  // 清除来源脏状态后仅更新显式绑定处，保留台词与未保存草稿且不代存
  await panel.messageHandler!({ type: 'syncDataUsage', ...preview })
  expect(latest().notice).toContain('核对并保存')
  expect(doc.getText()).toBe(
    draft.replace('横渡用时 300 秒 [@ferry:ferry-time]', '横渡用时 450 秒 [@ferry:ferry-time]'),
  )
  expect(doc.getText()).toContain('船夫说：“怕是要 300 秒才到。” [@ferry:ferry-time]')
  expect(doc.getText()).toContain('未保存草稿续写。')
  expect(doc.isDirty).toBe(true)
  expect(fs.readFileSync(chFile, 'utf8')).toBe(original)
  expect(latest().state.model.totalDrifts).toBe(0)
})
