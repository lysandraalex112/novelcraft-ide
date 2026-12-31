import { expect, test } from 'bun:test'
import { isViewEvent } from '../../shared/protocol'
import {
  chapterFromText,
  entryFromText,
  extractUriLike,
  foreshadowing,
  patch,
  renameChapterHeader,
  withLines,
} from '../src/document'

test('保存仅替换正文，保留注释、引号、空行、缩进及末尾换行', () => {
  for (const eol of ['\n', '\r\n'] as const) {
    const header = ['\uFEFF---', 'title: "桥上"  # 别改', 'meta: [甲, 乙]', 'order: 2', '---', ''].join(eol)
    const text = header + ['', '　　朔风。  ', '', '', String.raw`*雪* [檐下] C:\书稿`, ''].join(eol)
    const chapter = chapterFromText(text, '无题')
    expect(chapter.title).toBe('桥上')
    expect(chapter.header).toBe(header)
    expect(chapter.order).toBe(2)
    expect(withLines(chapter, chapter.paragraphs)).toBe(text)
    chapter.paragraphs[0] = '　　朔雪。  '
    expect(withLines(chapter, chapter.paragraphs)).toBe(text.replace('风', '雪'))
  }
})

test('空文件、未闭合的页首、无末尾换行的页首均可往返', () => {
  for (const text of [
    '',
    '\n\n',
    '\r\n',
    '---\n未闭合',
    '---\n...\n',
    '---\n---',
    '---\n---\n---\n原文\n---\n',
  ]) {
    const ch = chapterFromText(text, '无题')
    expect(withLines(ch, ch.paragraphs)).toEqual(text)
  }
  const ch = chapterFromText('---\r\n---', '无题')
  expect(withLines(ch, ['正文'])).toBe('---\r\n---\r\n正文')
})

test('最小替换不切开代理对和 Windows 换行', () => {
  const sample = [
    '',
    '桥',
    '𠮷',
    '🐈',
    '🐉',
    '\r\n',
    '\n',
    '雪\r\n夜',
    '雪\n夜',
    '雪\r\n\r\n夜',
    '\r\n夜',
    '\n夜',
  ]
  for (const a of sample)
    for (const b of sample) {
      const delta = patch(a, b)
      if (!delta) {
        expect(a).toBe(b)
        continue
      }
      const { start, end, text } = delta
      expect(a.slice(0, start) + text + a.slice(end)).toBe(b)
      for (const offset of [start, end]) {
        expect(a.slice(offset - 1, offset + 1)).not.toBe('\r\n')
        expect(/[\uDC00-\uDFFF]/.test(a[offset] ?? '')).toBe(false)
      }
    }
})

test('设定、别名、多版本章节和伏笔从本书文件读取', () => {
  const entry = entryFromText(
    '---\nname: 沈秋\ntype: character\naliases: [阿秋, 1, ""]\ncurrentState:\n  realm: 金丹\n---\n畏寒。',
    '回退',
  )
  expect(entry).toMatchObject({
    name: '沈秋',
    kind: '人物',
    aliases: ['阿秋'],
    summary: '金丹',
    detail: '畏寒。',
  })
  expect(
    foreshadowing('items:\n  - title: 雪夜\n    keyword: 玉简\n    status: resolved')[0],
  ).toMatchObject({ kind: '伏笔', aliases: ['玉简'], summary: '已回收' })
  expect(foreshadowing('items: [1, null, {}]')).toEqual([])

  const ch = chapterFromText('---\ntitle: "旧名" # 保留\n---\n正文', 'ch-01')
  const renamed = renameChapterHeader(ch, '新名', '核心节拍')
  expect(withLines(renamed, renamed.paragraphs)).toContain('title: "新名" # 保留')
})

test('唤回 Gemini 只接收无正文的独立动作', () => {
  expect(isViewEvent({ type: 'revealAgent' })).toBe(true)
  expect(isViewEvent({ type: 'revealAgent', selectionText: '原文' })).toBe(false)
})

test('校验 Webview 事件：允许逻辑段内软换行 \\n，拒绝非法消息与未归一化 \\r', () => {
  expect(isViewEvent({ type: 'update', version: 9, lines: ['一', '```py\nx=1\n```', ''] })).toBe(true)
  for (const lines of [[], ['一\r\n二'], [5], undefined])
    expect(isViewEvent({ type: 'update', version: 9, lines })).toBe(false)
  expect(isViewEvent({ type: 'update', version: '9', lines: ['一'] })).toBe(false)
  expect(isViewEvent({ type: 'openFile', path: '' })).toBe(false)
  expect(isViewEvent({ type: 'openFile', path: 'results/dos.json' })).toBe(true)
  expect(isViewEvent({ type: 'clearRecovery' })).toBe(true)
  expect(isViewEvent({ type: 'saveRecovery', lines: ['恢复稿'] })).toBe(true)
  expect(isViewEvent({ type: 'saveRecovery', lines: ['非法\r\n换行'] })).toBe(false)
  expect(
    isViewEvent({
      type: 'session',
      session: { line: 2, offset: 4, scrollTop: 120, updatedAt: Date.now(), tray: { entryKey: 'su-qing', tab: 'versions' } },
    }),
  ).toBe(true)
  expect(isViewEvent({ type: 'session', session: { line: -1, offset: 0, scrollTop: 0, updatedAt: 1 } })).toBe(false)
  expect(isViewEvent({ type: 'run' })).toBe(false)

  // 0.6.0 协议校验：引用反查、设定卡更新、原选区跳转与返回
  expect(isViewEvent({ type: 'queryReferences', requestId: 1, entryIndex: 0, entryKey: 'path:entities/林风.md' })).toBe(true)
  expect(isViewEvent({ type: 'queryReferences', requestId: 1, entryIndex: -1 })).toBe(false)
  expect(isViewEvent({ type: 'navigateBack' })).toBe(true)
  expect(
    isViewEvent({
      type: 'jump',
      id: 'ch-001',
      sourcePath: 'chapters/vol-01/ch-001.md',
      line: 2,
      fromOffset: 3,
      toOffset: 5,
      origin: { line: 0, fromOffset: 1, toOffset: 4, scrollTop: 80 },
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'jump',
      id: 'ch-001',
      line: 2,
      fromOffset: 8,
      toOffset: 4,
    }),
  ).toBe(false)
  expect(
    isViewEvent({
      type: 'entityUpdate',
      version: 2,
      draft: {
        id: 'char-lin',
        name: '林风',
        type: 'character',
        kind: '',
        originalTerm: '',
        summary: '外门剑修',
        status: '',
        availableFromChapter: '',
        aliases: ['林师兄'],
        explicit: false,
        excludePatterns: [],
        currentState: [{ key: 'realm', value: '筑基初期' }],
        relations: [{ kind: 'dependsOn', target: 'rule-3zhang', label: '门规' }],
        body: '正文',
        variantIntro: '',
        variants: [],
        useHeadingVariants: false,
      },
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'entityUpdate',
      version: 2,
      draft: {
        id: 'char-lin',
        name: '林风\r\n',
        type: 'character',
        kind: '',
        originalTerm: '',
        summary: '',
        status: '',
        availableFromChapter: '',
        aliases: [],
        explicit: false,
        excludePatterns: [],
        currentState: [],
        relations: [],
        body: '',
        variantIntro: '',
        variants: [],
        useHeadingVariants: false,
      },
    }),
  ).toBe(false)

  // 0.6.1 协议校验：原生助手交接、伏笔登记、台账保存与大纲回写
  expect(
    isViewEvent({
      type: 'handoffAssistant',
      requestId: 1,
      version: 3,
      markdown: '# 工单',
      selectionText: '断桥听雪',
      line: 0,
      fromOffset: 0,
      toOffset: 4,
      openSidebar: true,
      copy: true,
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'handoffAssistant',
      requestId: 1,
      version: 3,
      markdown: '',
      selectionText: '断桥',
      line: 0,
      fromOffset: 4,
      toOffset: 2,
      openSidebar: true,
      copy: true,
    }),
  ).toBe(false)
  expect(
    isViewEvent({
      type: 'registerForeshadowing',
      title: '玉简剑诀',
      keyword: '玉简',
      description: '残缺玉简暗藏剑招',
      plantedChapter: 'ch-001',
      expectedResolveChapter: 'ch-010',
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'registerForeshadowing',
      title: '',
      keyword: '',
      description: '',
      plantedChapter: 'ch-001',
      expectedResolveChapter: '',
    }),
  ).toBe(false)
  expect(
    isViewEvent({
      type: 'ledgerUpdate',
      version: 2,
      items: [
        {
          id: 'fs-001',
          title: '残缺玉简',
          keyword: '玉简',
          description: '说明',
          status: 'open',
          plantedChapter: 'ch-001',
          expectedResolveChapter: 'ch-005',
        },
      ],
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'ledgerUpdate',
      version: 2,
      items: [{ id: 'fs-001', title: '残缺玉简', status: 'invalid' }],
    }),
  ).toBe(false)
  expect(
    isViewEvent({
      type: 'outlineUpdateChapter',
      sourcePath: 'chapters/vol-01/ch-001.md',
      title: '新章名',
      beat: '节拍',
      pov: '林风',
      status: 'revising',
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'outlineUpdateChapter',
      sourcePath: '',
      title: '空路径',
    }),
  ).toBe(false)
  expect(isViewEvent({ type: 'openLedger' })).toBe(true)
  expect(isViewEvent({ type: 'openOutline' })).toBe(true)

  // 0.7.0 协议校验：动态时间线、故事时间、伏笔推进/支线与时点档案会话
  expect(
    isViewEvent({
      type: 'outlineUpdateChapter',
      sourcePath: 'chapters/vol-01/ch-004.md',
      storyTime: -30,
      storyTimeLabel: '一月前',
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'outlineUpdateChapter',
      sourcePath: 'chapters/vol-01/ch-004.md',
      storyTime: Number.NaN,
    }),
  ).toBe(false)
  expect(
    isViewEvent({
      type: 'ledgerUpdate',
      version: 3,
      items: [
        {
          id: 'fs-001',
          title: '残缺玉简',
          keyword: '玉简',
          description: '说明',
          status: 'open',
          plantedChapter: 'ch-001',
          progressChapters: ['ch-002'],
          expectedResolveChapter: 'ch-010',
          branch: 'main',
        },
      ],
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'session',
      session: {
        line: 0,
        offset: 0,
        scrollTop: 0,
        updatedAt: Date.now(),
        tray: { entryKey: 'lin-feng', tab: 'timeline' },
      },
    }),
  ).toBe(true)

  // 0.8.0 协议校验：多任务队列、安全改名预览与撤销、实验数据工作台同步
  expect(isViewEvent({ type: 'openDataWorkbench' })).toBe(true)
  expect(isViewEvent({ type: 'undoRename' })).toBe(true)
  expect(isViewEvent({ type: 'planRename', requestId: 1, entryIndex: 0, newName: '林云' })).toBe(true)
  expect(isViewEvent({ type: 'planRename', requestId: 1, entryIndex: -1, newName: '林云' })).toBe(false)
  expect(
    isViewEvent({
      type: 'executeRename',
      requestId: 2,
      entryIndex: 0,
      newName: '林云',
      selectedIds: ['def:entities/林风.md'],
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'executeRename',
      requestId: 2,
      entryIndex: 0,
      newName: '林云',
      selectedIds: ['bad\r\nid'],
    }),
  ).toBe(false)
  expect(
    isViewEvent({
      type: 'importTaskResult',
      taskId: 'task-01',
      importedText: '改后内容',
      note: '手动导入',
      expectedSourcePath: 'chapters/00验收.md',
      expectedBranch: 'main',
    }),
  ).toBe(true)
  expect(isViewEvent({ type: 'importTaskResult', taskId: '', importedText: 'x' })).toBe(false)
  expect(
    isViewEvent({
      type: 'completeTask',
      taskId: 'task-01',
      expectedSourcePath: 'chapters/00验收.md',
      expectedBranch: 'main',
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'failTask',
      taskId: 'task-01',
      errorMessage: '取消',
      expectedSourcePath: 'chapters/00验收.md',
      expectedBranch: 'main',
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'update',
      version: 5,
      lines: ['段落'],
      sourcePath: 'chapters/00验收.md',
      branch: 'main',
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'syncDataUsage',
      basis: '来源', paragraph: ' '.repeat(20) + '1.42 eV',
      sourcePath: 'chapters/ch-002.md',
      line: 1,
      start: 20,
      end: 27,
      expectedText: '1.42 eV',
      replacement: '1.38 eV',
    }),
  ).toBe(true)
  expect(
    isViewEvent({
      type: 'syncDataUsage',
      basis: '来源', paragraph: ' '.repeat(20) + '1.42 eV',
      sourcePath: 'chapters/ch-002.md',
      line: 1,
      start: 27,
      end: 20,
      expectedText: '1.42 eV',
      replacement: '1.38 eV',
    }),
  ).toBe(false)
})

test('extractUriLike 安全解包命令参数，拦截侧栏非 Uri 入参防止 openOutline 崩溃', () => {
  const validUri = { scheme: 'file', path: '/d:/books/a.md', fsPath: 'd:\\books\\a.md' }
  expect(extractUriLike(validUri)).toBe(validUri)
  expect(extractUriLike({ label: '卷一', resourceUri: validUri })).toBe(validUri)
  expect(extractUriLike({ label: '卷一', id: 'vol-01' })).toBeUndefined()
  expect(extractUriLike({})).toBeUndefined()
  expect(extractUriLike(undefined)).toBeUndefined()
  expect(extractUriLike('chapters/ch-001.md')).toBeUndefined()
})

test('isViewEvent 严格校验 openBookshelf 与 bookshelfAction 消息', () => {
  expect(isViewEvent({ type: 'openBookshelf' })).toBe(true)
  expect(isViewEvent({ type: 'bookshelfAction', action: 'togglePin', bookKey: 'd:\\books\\a', rootPath: 'D:\\Books\\A' })).toBe(true)
  expect(isViewEvent({ type: 'bookshelfAction', action: 'cycleAccent', bookKey: 'k' })).toBe(true)
  expect(isViewEvent({ type: 'bookshelfAction', action: 'pruneMissing' })).toBe(true)
  expect(isViewEvent({ type: 'bookshelfAction', action: 'deleteEverything' })).toBe(false)
  expect(isViewEvent({ type: 'bookshelfAction', action: 'focus', rootPath: 'D:\\bad\rpath' })).toBe(false)
})
